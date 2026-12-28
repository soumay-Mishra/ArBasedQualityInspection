n"""
Build the RDSO/T-5919 Elastic Rail Clip MK-V digital twin from the 2D drawing (erc_cad.pdf).

Method (plan.md Phase 3):
  * Every dimension printed on the drawing is a HARD constraint (t5919_params.json).
  * The undimensioned shape (bend paths) is traced from the three orthographic views
    (Elevation / Side elevation / Plan) as a soft prior: the CENTRELINE_STATIONS below.
  * An iterative solver moves groups of stations until every dimensioned extreme of the
    swept solid equals the drawing value (tolerance 0.01 mm on the centreline).
  * The solid is a B-Rep built with OpenCascade (CadQuery):
        centre leg C-D  Ø20.64 cylinder (X 0..82)
        taper   B-C     cone Ø20.64 -> Ø23 (X 82..90)
        bar     A-B     Ø23 circle swept along the 3D centreline spline
        flat toe        planar cut at Y = 21.2 under the toe (35 x 12 contact face)

Canonical frame (identical for backend, renderer, features, measurements):
  X along the centre leg from the D end face (X=0) to B; Y up, Y=0 = underside of leg C-D
  (rail-seat baseline of the side elevation); Z = X x Y (right-handed): toe at Z=-48.7,
  end A at Z=+34.7. Units: millimetres.

Usage:  python -m backend.cad.build_twin_t5919   (from the project root)
Outputs: backend/storage/twins/ERC-SOLIDWORKS-ECLIP/
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import cadquery as cq
import trimesh

ROOT = Path(__file__).resolve().parents[2]
PARAMS_PATH = Path(__file__).with_name("t5919_params.json")
OUT_DIR = ROOT / "backend" / "storage" / "twins" / "ERC-SOLIDWORKS-ECLIP"
PRODUCT_CODE = "ERC-SOLIDWORKS-ECLIP"
DRAWING_PDF = ROOT / "erc_cad.pdf"

# ---------------------------------------------------------------- drawing values
R_BAR = 23.0 / 2.0            # Ø23 bar A-B
R_LEG = 20.64 / 2.0           # Ø20.64 centre leg C-D
X_C, X_B = 82.0, 90.0         # stations C and B from the D face
Y_LEG = R_LEG                 # leg axis height (leg underside = baseline Y=0)
Z_TOE, Z_A = -48.7, 34.7      # side elevation offsets (toe / end A) from the leg axis
X_TOE = 41.8                  # toe centre line from the D face
TOE_FLAT_Y = 21.2             # flat toe contact face height
TOE_FLAT_WIDTH = 12.0         # flat width across the bar (plan "12 +1/-2")
TOE_FLAT_LENGTH = 35.0        # flat length along the bar (plan "35 +/-2")
# End A is cut obliquely (plan: the end face is seen as an ellipse; elevation: a slanted end line; real clips
# confirm it). Elevation "54 + 15": the cut face runs from X = 54 (top of the bar) to X = 69 (bottom tip), i.e.
# 15 mm along the axis across the Ø23 bar -> cut plane tilted atan(15/23) = 33.1 deg from a square cut.
END_A_CUT_START_X, END_A_CUT_TIP_X = 54.0, 69.0
END_A_CUT_TILT = float(np.arctan((END_A_CUT_TIP_X - END_A_CUT_START_X) / 23.0))
END_A_ADJ = {"start": 0.0, "tip": 0.0}   # outer-loop corrections (residual measured on the built mesh)

# depth of the planar cut that gives a 12 mm wide flat on a Ø23 bar
TOE_CUT_DEPTH = R_BAR - float(np.sqrt(R_BAR**2 - (TOE_FLAT_WIDTH / 2.0) ** 2))
Y_TOE_AXIS = TOE_FLAT_Y - TOE_CUT_DEPTH + R_BAR          # bar axis height at the toe
# radius of the bar axis in the X-Y plane at the toe so the flat is 35 mm long:
# chord 2*sqrt(2*Rb*h) = 35  ->  Rb = (35/2)^2 / (2h);  axis radius = Rb + r
TOE_AXIS_RADIUS = (TOE_FLAT_LENGTH / 2.0) ** 2 / (2.0 * TOE_CUT_DEPTH) + R_BAR

# Hard extreme targets on the bar centreline (surface value -/+ bar radius)
TARGETS = {
    "heel_max_x": 110.0 - R_BAR,           # D01: outermost heel surface at X = 110.0
    "outer_arch_max_y": 68.0 - R_BAR,      # D05: overall height 68
    "outer_arch_min_x": (X_TOE - 42.5) + R_BAR,  # D02/D03: rearmost surface at X = -0.7
    "heel_arch_max_y": 50.5 - R_BAR,       # D06: heel arch top 50.5
    "end_a_min_y": 4.9 + R_BAR,            # D08: end-A underside 4.9
    "toe_flat_length": TOE_FLAT_LENGTH,     # D16: 35
    "toe_flat_width": TOE_FLAT_WIDTH,       # D17: 12
    "toe_flat_center_x": X_TOE,             # D02: toe centre line (centre of the flat face) at X = 41.8
}


def toe_y(x: float) -> float:
    """Bar axis height along the toe: circular arc (in X-Y) with its lowest point at the toe centre line."""
    return Y_TOE_AXIS + TOE_AXIS_RADIUS - float(np.sqrt(TOE_AXIS_RADIUS**2 - (x - X_TOE) ** 2))


HEEL = {"radius": 16.5, "tilt_deg": 35.0}   # heel bend: circular arc from C, plane tilted from +Y towards -Z


def heel_arc_points(radius: float, tilt_deg: float) -> list[list[float]]:
    """Constant-radius forged heel bend starting at C, tangent to the leg (+X), turning in the plane
    spanned by +X and u = (0, cos(tilt), -sin(tilt)) (up and towards the toe side)."""
    phi = np.radians(tilt_deg)
    u = np.array([0.0, np.cos(phi), -np.sin(phi)])
    c = np.array([X_C, Y_LEG, 0.0])
    pts = []
    for th in np.radians([30.0, 60.0, 90.0, 120.0]):
        p = c + radius * np.sin(th) * np.array([1.0, 0, 0]) + radius * (1 - np.cos(th)) * u
        pts.append(p.tolist())
    return pts


TOE = {"yc": Y_TOE_AXIS, "side_dy": 0.0, "dx": 0.0}   # toe axis height at the centre line, side-station lift, X shift


def toe_stations() -> list[list[float]]:
    # the toe bend is asymmetric (it joins the outer arch on one side and the heel arch on the other), so the
    # stations are shifted along X (TOE["dx"]) until the centre of the flat face lies on the toe centre line
    d, dx = TOE["yc"] - Y_TOE_AXIS, TOE["dx"]
    return [[60.0 + dx, toe_y(60.0) + d + TOE["side_dy"], -46.8], [X_TOE + dx, TOE["yc"], Z_TOE],
            [28.0 + dx, toe_y(28.0) + d + TOE["side_dy"], -47.6]]


def toe_flat_from_centreline(c: np.ndarray) -> dict[str, float]:
    """Flat toe size predicted from the centreline.

    For each centreline point the lowest point of the round bar section (perpendicular to the axis) is
    p_low = c + r * v, v = unit(-Y projected onto the section plane); y_low = y_c - r*sqrt(1 - t_y^2).
    The flat face is the set of p_low below the cut plane Y = 21.2: its extent along the bar is the flat
    length, and the deepest penetration d gives the width 2*sqrt(r^2 - (r - d)^2)."""
    sel = (c[:, 2] < -35.0) & (c[:, 0] > 5.0) & (c[:, 0] < 80.0)
    cc = c[sel]
    tg = np.gradient(cc, axis=0)
    tg /= np.linalg.norm(tg, axis=1)[:, None]
    down = np.array([0.0, -1.0, 0.0])
    v = down - (tg @ down)[:, None] * tg
    v /= np.linalg.norm(v, axis=1)[:, None]
    low = cc + R_BAR * v
    depth = TOE_FLAT_Y - low[:, 1]
    inside = depth > 0
    if inside.sum() < 2:
        return {"toe_flat_length": 0.0, "toe_flat_width": 0.0, "toe_flat_center_x": 0.0}
    idx = np.flatnonzero(inside)
    i0, i1 = int(idx[0]), int(idx[-1])
    pts = [low[i] for i in idx]
    # sub-sample accuracy: linear interpolation of the depth zero-crossing at both ends
    if i0 > 0:
        f = depth[i0] / (depth[i0] - depth[i0 - 1])
        pts.insert(0, low[i0] + f * (low[i0 - 1] - low[i0]))
    if i1 < len(depth) - 1:
        f = depth[i1] / (depth[i1] - depth[i1 + 1])
        pts.append(low[i1] + f * (low[i1 + 1] - low[i1]))
    fp = np.asarray(pts)[:, [0, 2]]
    mean = fp.mean(axis=0)
    fp = fp - mean
    _, _, vt = np.linalg.svd(fp, full_matrices=False)
    proj = fp @ vt[0]
    length = float(np.ptp(proj))
    center_x = float(mean[0] + 0.5 * (proj.max() + proj.min()) * vt[0][0])
    dmax = float(depth.max())
    width = 2.0 * float(np.sqrt(max(0.0, R_BAR**2 - (R_BAR - min(dmax, R_BAR)) ** 2)))
    return {"toe_flat_length": length, "toe_flat_width": width, "toe_flat_center_x": center_x}


def base_stations() -> dict[str, list[list[float]]]:
    """Centreline stations traced from the three views (C -> taper/heel -> toe -> outer arch -> A).

    The straight centre leg is D-C (82 mm). The heel bend starts at C: the drawing's 110.0 overall
    length with a Ø23 bar leaves only 8.5 mm of axis travel beyond B, which is less than the bar radius,
    so a bend starting at B is physically impossible. The B-C taper is turned on the straight bar
    stock before hot forming (hydro-copy turning), so it lies on the first 8 mm of the heel arc.
    Groups are moved rigidly by the solver to satisfy the hard extremes."""
    return {
        "start": [[X_C, Y_LEG, 0.0]],
        "heel": heel_arc_points(HEEL["radius"], HEEL["tilt_deg"]),
        "heel_top": [[86.0, 38.6, -22.0], [74.0, 38.2, -33.0]],
        "toe": toe_stations(),
        "outer_rise": [[14.0, 44.0, -38.0]],
        "outer_top": [[10.8, 53.0, -25.0], [10.8, 56.5, -9.0], [11.5, 50.5, 10.0]],
        "outer_fall": [[14.5, 37.0, 25.5]],
        # the bar runs on past the cut tip (X=69) so the oblique cut is clean; see END_A_CUT_*
        "end_a": [[25.0, 24.5, 33.5], [42.0, 18.0, Z_A], [61.0, 16.4, Z_A], [69.0, 17.4, Z_A], [76.9, 18.35, Z_A]],
    }


END_TANGENT = (1.0, 0.12, 0.0)


def make_spline(stations: dict[str, list[list[float]]]) -> cq.Edge:
    """C2 interpolating spline, chord-length parameterised so unit end tangents have natural magnitude."""
    arr = np.array([p for grp in stations.values() for p in grp], float)
    params = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(arr, axis=0), axis=1))]
    pts = [cq.Vector(*p) for p in arr]
    t1 = cq.Vector(*END_TANGENT).normalized()
    return cq.Edge.makeSpline(pts, tangents=[cq.Vector(1, 0, 0), t1], parameters=params.tolist(), scale=False)


def geometry_checks(c: np.ndarray) -> dict[str, float]:
    """Physical feasibility of the swept bar: bend radius of the axis and clearances."""
    d1 = np.gradient(c, axis=0)
    d2 = np.gradient(d1, axis=0)
    k = np.linalg.norm(np.cross(d1, d2), axis=1) / np.linalg.norm(d1, axis=1) ** 3
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
    step = max(1, len(c) // 800)
    cs, ss = c[::step], s[::step]
    dist = np.linalg.norm(cs[:, None] - cs[None], axis=2)
    far = np.abs(ss[:, None] - ss[None]) > 60.0
    clear = float(np.where(far, dist, np.inf).min())
    leg = np.where(c[:, 0] <= X_C, np.hypot(c[:, 1] - Y_LEG, c[:, 2]), np.inf)
    leg_clear = float(leg[s > 40.0].min())
    return {
        "min_axis_bend_radius_mm": float(1.0 / k[5:-5].max()),
        "min_bar_to_bar_axis_distance_mm": clear,
        "min_bar_to_leg_axis_distance_mm": leg_clear,
    }


def sample(edge: cq.Edge, n: int = 4000) -> np.ndarray:
    # positions at uniform fractions of arc length (mode "length")
    return np.array([p.toTuple() for p in edge.positions(np.linspace(0.0, 1.0, n).tolist())])


def measure_centreline(c: np.ndarray) -> dict[str, float]:
    heel = c[(c[:, 0] > 60) & (c[:, 2] < 0) & (c[:, 2] > -40)]
    outer = c[c[:, 0] < 30]
    end_a = c[c[:, 2] > 20]
    return {
        "heel_max_x": float(c[:, 0].max()),
        "outer_arch_max_y": float(outer[:, 1].max()),
        "outer_arch_min_x": float(outer[:, 0].min()),
        "heel_arch_max_y": float(heel[:, 1].max()),
        "end_a_min_y": float(end_a[:, 1].min()),
        **toe_flat_from_centreline(c),
    }


def solve_stations(max_iter: int = 120, tol: float = 0.01):
    """Rigidly move station groups until all centreline extremes hit the drawing values."""
    st = base_stations()
    # which group/axis each constraint drives
    drive = {
        "outer_arch_max_y": (["outer_top"], 1),
        "outer_arch_min_x": (["outer_rise", "outer_top", "outer_fall"], 0),
        "heel_arch_max_y": (["heel_top"], 1),
        "end_a_min_y": (["end_a"], 1),
    }
    for it in range(max_iter):
        edge = make_spline(st)
        m = measure_centreline(sample(edge))
        err = {k: TARGETS[k] - m[k] for k in TARGETS}
        if max(abs(v) for v in err.values()) < tol:
            return st, edge, m, it
        # heel: adjust the bend radius so the outermost heel axis point is at X = 98.5
        HEEL["radius"] += 0.9 * err["heel_max_x"]
        st["heel"] = heel_arc_points(HEEL["radius"], HEEL["tilt_deg"])
        for k, (groups, axis) in drive.items():
            for g in groups:
                for p in st[g]:
                    p[axis] += 0.8 * err[k]
        # toe: width is set by the cut depth (axis height), length by the toe curvature (side lift)
        TOE["yc"] += -err["toe_flat_width"] / 3.3 * 0.8
        TOE["side_dy"] += -err["toe_flat_length"] * 0.12
        TOE["dx"] += 0.8 * err["toe_flat_center_x"]
        st["toe"] = toe_stations()
    raise RuntimeError(f"Station solver did not converge: {err}")


def build_solid(edge: cq.Edge) -> cq.Workplane:
    """Leg D-C (straight Ø20.64 cylinder) + taper C-B (two-section sweep over the first 8 mm of the
    heel arc, Ø20.64 -> Ø23) + bar B-A (constant Ø23 circle swept along the centreline) + flat toe cut."""
    leg = cq.Workplane("YZ", origin=(0, Y_LEG, 0)).circle(R_LEG).extrude(X_C)
    p0, p1 = edge.paramAt(0.0), edge.paramAt(1.0)
    pb = edge.paramAt((X_B - X_C) / edge.Length())
    e_taper = edge.trim(p0, pb)
    taper = cq.Solid.sweep_multi(
        [cq.Wire.makeCircle(R_LEG, e_taper.startPoint(), e_taper.tangentAt(0)),
         cq.Wire.makeCircle(R_BAR, e_taper.endPoint(), e_taper.tangentAt(1))],
        cq.Wire.assembleEdges([e_taper]), makeSolid=True, isFrenet=False)
    # Bar B-A in two sweeps: OCC booleans on the long swept bar fail near its end, so end A (from X = 48, just
    # before the oblique cut) is swept separately, cut obliquely on its own, and fused back.
    c = sample(edge)
    idx = np.flatnonzero((c[:, 2] > 20.0) & (c[:, 0] > 40.0))
    ps = edge.paramAt(int(idx[np.argmin(np.abs(c[idx, 0] - 48.0))]) / (len(c) - 1))

    def sweep_bar(e: cq.Edge) -> cq.Solid:
        return cq.Solid.sweep(cq.Wire.makeCircle(R_BAR, e.startPoint(), e.tangentAt(0)), [], cq.Wire.assembleEdges([e]),
                              makeSolid=True, isFrenet=False, transitionMode="round")

    bar_main, bar_end = sweep_bar(edge.trim(pb, ps)), sweep_bar(edge.trim(ps, p1))
    # end A: oblique cut (54 -> 69, see end_a_cut_plane)
    P, n, _ = end_a_cut_plane(edge)
    xdir = np.cross(n, [0.0, 0.0, 1.0])
    plane = cq.Plane(origin=tuple(float(x) for x in P), xDir=tuple(float(x) for x in xdir / np.linalg.norm(xdir)),
                     normal=tuple(float(x) for x in n))
    for size in (40.0, 38.0, 42.0, 36.0):         # OCC occasionally fails for one cutter size: try another
        cut_end = bar_end.cut(cq.Workplane(plane).rect(size, size).extrude(30.0).val())
        if cut_end.isValid() and 0.3 * bar_end.Volume() < cut_end.Volume() < bar_end.Volume():
            break
    else:
        raise RuntimeError("oblique end-A cut failed")
    bar_end = cut_end
    bar_wp = cq.Workplane().add(bar_main.fuse(bar_end).clean())
    solid = leg.union(cq.Workplane().add(taper)).union(bar_wp)
    # flat toe: planar cut under the toe only (box below Y = 21.2 around the toe bar)
    cutter = cq.Workplane().box(70.0, 40.0, 26.0, centered=(True, False, True)).translate((X_TOE, TOE_FLAT_Y - 40.0, Z_TOE))
    return solid.cut(cutter).clean()


def end_a_cut_plane(edge: cq.Edge):
    """Oblique end-A cut: a point on the end-A axis and the plane normal (axis tangent tilted towards +Y, so
    the top of the bar ends first). Position and tilt are solved on the real (slightly curved) swept tube so the
    cut face runs from X = 54 (start) to X = 69 (tip), the elevation's 54 + 15."""
    c = sample(edge)
    sel = np.flatnonzero((c[:, 2] > 20.0) & (c[:, 0] > 40.0))
    # tube surface point cloud around end A: rings of radius R_BAR perpendicular to the local axis
    tang = np.gradient(c, axis=0)
    tang /= np.linalg.norm(tang, axis=1)[:, None]
    phi = np.linspace(0.0, 2 * np.pi, 360, endpoint=False)
    ring_pts = []
    for i in sel:
        t = tang[i]
        u = np.array([0.0, 1.0, 0.0]) - t[1] * t
        u /= np.linalg.norm(u)
        w = np.cross(t, u)
        ring_pts.append(c[i] + R_BAR * (np.cos(phi)[:, None] * u + np.sin(phi)[:, None] * w))
    tube = np.concatenate(ring_pts)

    def plane(xm: float, tilt: float):
        i = int(sel[np.argmin(np.abs(c[sel, 0] - xm))])
        P, t = c[i], tang[i]
        up = np.array([0.0, 1.0, 0.0]) - t[1] * t
        up /= np.linalg.norm(up)
        n = np.cos(tilt) * t + np.sin(tilt) * up
        n /= np.linalg.norm(n)
        on = tube[np.abs((tube - P) @ n) < 0.08]                  # tube surface points on the cut plane
        return P, n, t, float(on[:, 0].min()), float(on[:, 0].max())

    lo_t, hi_t = END_A_CUT_START_X + END_A_ADJ["start"], END_A_CUT_TIP_X + END_A_ADJ["tip"]
    xm, tilt = 0.5 * (lo_t + hi_t), END_A_CUT_TILT
    for _ in range(40):
        P, n, t, lo, hi = plane(xm, tilt)
        e_mid = 0.5 * (lo + hi) - 0.5 * (lo_t + hi_t)
        e_len = (hi - lo) - (hi_t - lo_t)
        if abs(e_mid) < 0.01 and abs(e_len) < 0.01:
            break
        xm -= e_mid
        tilt -= e_len / (2 * R_BAR) * 0.8
    return P, n, t


def mesh_from_solid(solid: cq.Workplane, tol: float = 0.02, ang: float = 0.1) -> trimesh.Trimesh:
    verts, tris = solid.val().tessellate(tol, ang)
    m = trimesh.Trimesh(np.array([v.toTuple() for v in verts]), np.array(tris), process=True)
    m.merge_vertices()
    trimesh.repair.fix_normals(m)
    return m


def flat_toe_face(mesh: trimesh.Trimesh) -> tuple[float, float, float]:
    """Length, width and centre X of the planar contact face at Y = 21.2 (along the face's principal axes;
    the centre is the midpoint of its extent along the length axis = the toe centre line)."""
    n = mesh.face_normals
    cen = mesh.triangles_center
    sel = (n[:, 1] < -0.999) & (np.abs(cen[:, 1] - TOE_FLAT_Y) < 1e-3) & (cen[:, 2] < -30)
    pts = mesh.triangles[sel].reshape(-1, 3)[:, [0, 2]]
    mean = pts.mean(axis=0)
    pts = pts - mean
    _, _, vt = np.linalg.svd(pts, full_matrices=False)
    proj = pts @ vt.T
    cx = float(mean[0] + 0.5 * (proj[:, 0].max() + proj[:, 0].min()) * vt[0][0]
               + 0.5 * (proj[:, 1].max() + proj[:, 1].min()) * vt[1][0])
    return float(np.ptp(proj[:, 0])), float(np.ptp(proj[:, 1])), cx


def flat_toe_size(mesh: trimesh.Trimesh) -> tuple[float, float]:
    length, width, _ = flat_toe_face(mesh)
    return length, width


def end_a_cut_extent_x(mesh: trimesh.Trimesh, normal) -> tuple[float, float]:
    """X extent of the planar oblique end-A cut face (elevation: starts at 54, tip at 54 + 15 = 69)."""
    n = mesh.face_normals
    cen = mesh.triangles_center
    sel = (cen[:, 2] > 20) & (cen[:, 0] > 45) & (n @ np.asarray(normal) > 0.999)
    v = mesh.triangles[sel].reshape(-1, 3)
    return float(v[:, 0].min()), float(v[:, 0].max())


def section_diameter(mesh: trimesh.Trimesh, centreline: np.ndarray, near_point) -> float:
    """Area-equivalent diameter of the bar section perpendicular to the centreline nearest near_point."""
    i = int(np.argmin(np.linalg.norm(centreline - np.asarray(near_point), axis=1)))
    i = min(max(i, 1), len(centreline) - 2)
    origin = centreline[i]
    normal = centreline[i + 1] - centreline[i - 1]
    normal /= np.linalg.norm(normal)
    sec = mesh.section(plane_origin=origin, plane_normal=normal)
    if sec is None:
        return float("nan")
    # orthonormal basis of the section plane
    a = np.cross(normal, [0.0, 1.0, 0.0] if abs(normal[1]) < 0.9 else [1.0, 0.0, 0.0])
    a /= np.linalg.norm(a)
    b = np.cross(normal, a)
    best = None
    for loop in sec.discrete:                      # closed 3D polylines
        loop = np.asarray(loop)
        d = np.linalg.norm(loop.mean(axis=0) - origin)
        uv = np.column_stack([(loop - origin) @ a, (loop - origin) @ b])
        area = 0.5 * abs(np.dot(uv[:-1, 0], uv[1:, 1]) - np.dot(uv[1:, 0], uv[:-1, 1]))
        if best is None or d < best[0]:
            best = (d, area)
    return float(2.0 * np.sqrt(best[1] / np.pi))


def crease_edges(mesh: trimesh.Trimesh, angle_deg: float = 30.0) -> np.ndarray:
    """Sharp CAD edges (end faces, flat-toe boundary) as line segments (N, 2, 3)."""
    adj = mesh.face_adjacency
    ang = mesh.face_adjacency_angles
    sharp = mesh.face_adjacency_edges[ang > np.radians(angle_deg)]
    return mesh.vertices[sharp]


def exact_bbox(shape) -> "cq.BoundBox":
    """Tight B-Rep bounding box (exact surfaces, no tolerance enlargement)."""
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape.wrapped, box, False, False)
    return cq.BoundBox(box)


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def silhouette_model(mesh: trimesh.Trimesh, faces: int = 4000) -> dict:
    """Light mesh for the app's silhouette view bank (global initialisation): ~4k faces keep the outline within a
    few tenths of a mm, ample for initialisation, and make the bank ~5x cheaper to build on a phone."""
    light = mesh.simplify_quadric_decimation(face_count=faces)
    return {"vertices": np.round(light.vertices, 3).tolist(), "faces": light.faces.tolist(),
            "extent_deviation_mm": round(float(np.abs(light.bounds - mesh.bounds).max()), 4)}


def export_mesh(edge: cq.Edge, shape, target: int = 75_000) -> tuple:
    """Export mesh (spec §4.3/§6.8): analytic tube triangulation of the same centreline, radii and cut planes as
    the B-Rep (backend/cad/tube_mesh.py), steered to ~`target` triangles (50k..100k) and validated against the
    exact B-Rep (backend/cad/mesh_export.py). Raises if any mesh check fails."""
    from backend.cad import mesh_export as me, tube_mesh as tm
    c = sample(edge, 40000)
    toe = np.eye(4); toe[:3, 3] = [X_TOE, TOE_FLAT_Y - 20.0, Z_TOE]                 # same box as build_solid
    P, n, _ = end_a_cut_plane(edge)
    x = np.cross(n, [0.0, 0.0, 1.0]); x /= np.linalg.norm(x)
    end = np.eye(4); end[:3, 0], end[:3, 1], end[:3, 2] = x, np.cross(n, x), n; end[:3, 3] = P + n * 15.0

    def make(n_around: int) -> trimesh.Trimesh:
        tube = tm.tube_mesh(X_C, Y_LEG, R_LEG, R_BAR, X_B - X_C, c, n_around=n_around)
        return tm.clip_mesh(tube, ((70.0, 40.0, 26.0), toe), ((40.0, 40.0, 30.0), end))

    n_around = 112
    mesh = make(n_around)
    n_around = int(round(n_around * target / len(mesh.faces) / 2) * 2)         # count ~ linear in n_around
    mesh = make(n_around)
    bb = exact_bbox(shape)
    rep = me.validate_mesh(mesh, shape.Volume(), (np.array([bb.xmin, bb.ymin, bb.zmin]), np.array([bb.xmax, bb.ymax, bb.zmax])))
    rep["method"] = f"analytic tube triangulation, {n_around} segments around the bar, adaptive ring spacing (chord <= 0.01 mm around, <= 0.02 mm along)"
    if not rep["all_pass"]:
        raise RuntimeError(f"export mesh failed validation: {[k for k, v in rep['checks'].items() if not v]}")
    return mesh, rep


def write_spec_outputs(shape, edge, mesh: trimesh.Trimesh, mesh_rep: dict, checks: dict, feasibility: dict) -> dict:
    """Deliverables in the spec's layout: output/cad/reconstructed.dxf, output/meshes/part_model.{glb,stl},
    output/diagnostics/geometry_validation.json and geometry_preview.png."""
    from backend.cad.dxf_export import write_dxf
    out = ROOT / "output"
    for sub in ("cad", "meshes", "diagnostics", "reports", "snapshots"):
        (out / sub).mkdir(parents=True, exist_ok=True)
    g = lambda k: checks[k]["measured"]
    measured = {"D01": g("D01_overall_length_110"), "D02": g("D02_toe_cl_from_D_41_8"), "D03_rear": g("D03_rearmost_surface_x"),
                "D04_start": g("D04_end_A_cut_start_54"), "D04_tip": g("D04_end_A_cut_tip_54_plus_15"), "D05": g("D05_overall_height_68"),
                "D06": g("D06_heel_arch_top_50_5"), "D07": g("D07_toe_flat_21_2"), "D08": g("D08_end_A_underside_4_9"),
                "D09A": g("D09_end_A_axis_z"), "D09T": -g("D09_toe_axis_z"), "D13": g("D13_dia_AB_23"), "D15": g("D15_dia_CD_20_64"),
                "D16": g("D16_flat_toe_length_35"), "D17": g("D17_flat_toe_width_12")}
    dxf_counts = write_dxf(shape, sample(edge), measured, out / "cad" / "reconstructed.dxf",
                           "RDSO/T-5919 ELASTIC RAIL CLIP MK-V - reconstructed digital twin")
    mesh.export(out / "meshes" / "part_model.stl")
    g_mesh = mesh.copy()
    g_mesh.visual = trimesh.visual.ColorVisuals(g_mesh, face_colors=[47, 111, 224, 255])
    (out / "meshes" / "part_model.glb").write_bytes(trimesh.exchange.gltf.export_glb(trimesh.Scene(g_mesh), include_normals=True))
    bb = exact_bbox(shape)
    validation = {
        "source_drawing": "erc_cad.pdf (RDSO/T-5919, NOT TO SCALE)",
        "units": "mm",
        "authoritative_geometry": "backend/storage/twins/ERC-SOLIDWORKS-ECLIP/T5919_twin.step (exact B-Rep)",
        "dimensions_mm": {"X": round(bb.xmax - bb.xmin, 4), "Y": round(bb.ymax - bb.ymin, 4), "Z": round(bb.zmax - bb.zmin, 4)},
        "brep_bbox": {"min": [bb.xmin, bb.ymin, bb.zmin], "max": [bb.xmax, bb.ymax, bb.zmax]},
        "brep_volume_mm3": round(float(shape.Volume()), 2),
        "brep_surface_area_mm2": round(float(shape.Area()), 2),
        "mesh": mesh_rep,
        "drawing_checks": checks,
        "feasibility": feasibility,
        "dxf": {"file": "output/cad/reconstructed.dxf", **dxf_counts},
        "unresolved_drawing_constraints": [
            "Undimensioned bend shapes (outer arch, heel loop, toe bend, end-A run) are traced from the NOT-TO-SCALE views; extremes are fixed by the dimensions.",
            "Tolerances not printed on T-5919 are PROVISIONAL until RDSO/T-5920 / IRS T-31 are supplied.",
            "Interpretations (heel bend starts at C; end-A oblique cut 54 -> 69) need engineering confirmation.",
        ],
        "all_pass": bool(mesh_rep["all_pass"] and all(c["pass"] for c in checks.values()) and all(f["pass"] for f in feasibility.values())),
    }
    (out / "diagnostics" / "geometry_validation.json").write_text(json.dumps(validation, indent=2), encoding="utf-8")
    _preview(mesh, out / "cad" / "reconstructed.dxf", out / "diagnostics" / "geometry_preview.png")
    return validation


def _preview(mesh: trimesh.Trimesh, dxf_path: Path, png_path: Path) -> None:
    """Isometric shaded render of the export mesh next to the reconstructed DXF sheet."""
    import cv2
    import ezdxf
    from ezdxf.addons.drawing import matplotlib as dm
    from backend.app.twin.render import pose_from_viewpoint, render_shaded
    K = np.array([[900.0, 0, 400], [0, 900.0, 300], [0, 0, 1]])
    iso = render_shaded(np.asarray(mesh.vertices, float), np.asarray(mesh.faces), pose_from_viewpoint(35, 30, 300), K, 800, 600, noise_sigma=0.0)
    iso = cv2.cvtColor(np.asarray(iso, np.uint8), cv2.COLOR_GRAY2BGR) if iso.ndim == 2 else iso
    tmp = png_path.with_name("_dxf_preview.png")
    dm.qsave(ezdxf.readfile(dxf_path).modelspace(), str(tmp), dpi=150, bg="#FFFFFF")
    sheet = cv2.imread(str(tmp))
    tmp.unlink(missing_ok=True)
    sheet = cv2.resize(sheet, (int(sheet.shape[1] * 600 / sheet.shape[0]), 600))
    cv2.putText(iso, f"export mesh: {len(mesh.faces)} triangles", (12, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (235, 235, 235), 2)
    cv2.imwrite(str(png_path), np.hstack([iso, sheet]))


def main(reuse_step: bool = False) -> dict:
    params = json.loads(PARAMS_PATH.read_text(encoding="utf-8"))
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    step_path = OUT_DIR / "T5919_twin.step"
    state_path = OUT_DIR / "solver_state.json"
    if reuse_step and step_path.exists() and state_path.exists():
        # post-processing only: the B-Rep sweep/boolean is the slow part of the build
        state = json.loads(state_path.read_text(encoding="utf-8"))
        TARGETS.update(state["targets"]); HEEL.update(state["heel"]); TOE.update(state["toe"])
        END_A_ADJ.update(state.get("end_a", {}))
        stations, edge, cl, iters = solve_stations()
        solid = cq.importers.importStep(str(step_path))
    else:
        # outer loop: the centreline predicts the flat toe to ~0.3 mm; correct the solver targets by the
        # residual measured on the real solid until the flat face is within 0.05 mm of 35 x 12
        for outer in range(6):
            stations, edge, cl, iters = solve_stations()
            solid = build_solid(edge)
            m_out = mesh_from_solid(solid)
            flen, fwid, fcx = flat_toe_face(m_out)
            a_lo, a_hi = end_a_cut_extent_x(m_out, end_a_cut_plane(edge)[1])
            r_len, r_wid, r_cx = flen - TOE_FLAT_LENGTH, fwid - TOE_FLAT_WIDTH, fcx - X_TOE
            r_lo, r_hi = a_lo - END_A_CUT_START_X, a_hi - END_A_CUT_TIP_X
            print(f"build {outer}: flat toe {flen:.3f} x {fwid:.3f}, centre X {fcx:.3f}; end-A cut {a_lo:.3f}..{a_hi:.3f}")
            # tessellated-face extremes jitter by ~0.05 mm: stop inside that band, damp the end-A correction
            if max(abs(r_len), abs(r_wid), abs(r_cx)) <= 0.05 and max(abs(r_lo), abs(r_hi)) <= 0.06:
                break
            END_A_ADJ["start"] -= 0.6 * r_lo
            END_A_ADJ["tip"] -= 0.6 * r_hi
            TARGETS["toe_flat_length"] -= r_len
            TARGETS["toe_flat_width"] -= r_wid
            TARGETS["toe_flat_center_x"] -= r_cx
        cq.exporters.export(solid, str(step_path))
        state_path.write_text(json.dumps({"targets": TARGETS, "heel": HEEL, "toe": TOE, "end_a": END_A_ADJ}, indent=2), encoding="utf-8")
    shape = solid.val()
    assert shape.isValid(), "B-Rep solid is not valid"

    mesh, mesh_rep = export_mesh(edge, shape)
    stl_path = OUT_DIR / "twin.stl"
    mesh.export(stl_path)

    glb_mesh = mesh.copy()
    glb_mesh.visual = trimesh.visual.ColorVisuals(glb_mesh, face_colors=[47, 111, 224, 255])
    glb_path = OUT_DIR / "twin.glb"
    glb_path.write_bytes(trimesh.exchange.gltf.export_glb(trimesh.Scene(glb_mesh), include_normals=True))

    edges = crease_edges(mesh)
    (OUT_DIR / "edges.json").write_text(json.dumps({"units": "mm", "segments": np.round(edges, 4).tolist()}), encoding="utf-8")

    # decimated tracking model (for the edge tracker): keep it light
    # Tracking model: 20k faces keeps the silhouette within ~0.02 mm of the exact twin (3k faces moved
    # silhouette vertices by up to 4.5 mm, which would bias registration). Verified below.
    track = mesh.simplify_quadric_decimation(face_count=20000) if len(mesh.faces) > 20000 else mesh
    track_dev = float(np.abs(track.bounds - mesh.bounds).max())
    assert track_dev < 0.1, f"tracking model extents deviate {track_dev:.3f} mm from the twin"
    (OUT_DIR / "tracking_model.json").write_text(json.dumps({
        "units": "mm",
        "vertices": np.round(track.vertices, 4).tolist(),
        "faces": track.faces.tolist(),
        "crease_segments": np.round(edges, 4).tolist(),
        "silhouette": silhouette_model(mesh),
    }), encoding="utf-8")
    # server-side silhouette view bank for the app's any-angle initialisation (default project target)
    from backend.app.twin.silhouette_bank import write_bank
    write_bank(OUT_DIR, [54.6, 34.0, -7.0])

    # ------------------------------------------------------------ verification
    bb = exact_bbox(shape)
    vb = mesh.bounds
    toe_len, toe_wid, toe_cx = flat_toe_face(mesh)
    bar_cl = sample(edge)
    leg_cl = np.column_stack([np.linspace(0.0, X_C, 400), np.full(400, Y_LEG), np.zeros(400)])
    heel_mask = (mesh.vertices[:, 0] > 60) & (mesh.vertices[:, 2] < 0) & (mesh.vertices[:, 2] > -40)
    enda_mask = mesh.vertices[:, 2] > 20
    measured = {
        "D01_overall_length_110": bb.xmax,
        "D02_toe_cl_from_D_41_8": toe_cx,
        "D03_rearmost_surface_x": bb.xmin,
        "D03_rear_of_arch_to_toe_cl_42_5": toe_cx - bb.xmin,
        "D04_end_A_cut_start_54": end_a_cut_extent_x(mesh, end_a_cut_plane(edge)[1])[0],
        "D04_end_A_cut_tip_54_plus_15": end_a_cut_extent_x(mesh, end_a_cut_plane(edge)[1])[1],
        "D05_overall_height_68": bb.ymax,
        "D06_heel_arch_top_50_5": float(mesh.vertices[heel_mask][:, 1].max()),
        "D07_toe_flat_21_2": TOE_FLAT_Y,
        "D08_end_A_underside_4_9": float(mesh.vertices[enda_mask][:, 1].min()),
        "D09_toe_axis_z": Z_TOE,
        "D09_end_A_axis_z": Z_A,
        "D10_D_to_B_90": X_B,
        "D11_D_to_C_82": X_C,
        "D12_taper_length_8": X_B - X_C,
        "D14_dia_at_C": section_diameter(mesh, leg_cl, (X_C - 0.5, Y_LEG, 0.0)),
        # Ø23 on the outer arch: clear of the flat toe, the end-A joint (X = 48) and the oblique cut
        "D13_dia_AB_23": section_diameter(mesh, bar_cl, tuple(stations["outer_top"][1])),
        "D15_dia_CD_20_64": section_diameter(mesh, leg_cl, (41.0, Y_LEG, 0.0)),
        "D16_flat_toe_length_35": toe_len,
        "D17_flat_toe_width_12": toe_wid,
    }
    expected = {
        "D01_overall_length_110": 110.0, "D02_toe_cl_from_D_41_8": 41.8, "D03_rearmost_surface_x": -0.7,
        "D03_rear_of_arch_to_toe_cl_42_5": 42.5, "D04_end_A_cut_start_54": 54.0, "D04_end_A_cut_tip_54_plus_15": 69.0, "D05_overall_height_68": 68.0,
        "D06_heel_arch_top_50_5": 50.5, "D07_toe_flat_21_2": 21.2, "D08_end_A_underside_4_9": 4.9,
        "D09_toe_axis_z": -48.7, "D09_end_A_axis_z": 34.7, "D10_D_to_B_90": 90.0, "D11_D_to_C_82": 82.0,
        "D12_taper_length_8": 8.0, "D14_dia_at_C": 20.64, "D13_dia_AB_23": 23.0, "D15_dia_CD_20_64": 20.64,
        "D16_flat_toe_length_35": 35.0, "D17_flat_toe_width_12": 12.0,
    }
    # B-Rep vs mesh tolerances: B-Rep extremes exact, mesh sections within tessellation tolerance
    tol = {k: 0.05 for k in expected}
    tol.update({"D14_dia_at_C": 0.05, "D13_dia_AB_23": 0.05, "D15_dia_CD_20_64": 0.05,
                "D06_heel_arch_top_50_5": 0.05, "D08_end_A_underside_4_9": 0.05,
                "D16_flat_toe_length_35": 0.10, "D17_flat_toe_width_12": 0.10,
                "D02_toe_cl_from_D_41_8": 0.10, "D03_rear_of_arch_to_toe_cl_42_5": 0.10,
                "D04_end_A_cut_start_54": 0.10, "D04_end_A_cut_tip_54_plus_15": 0.10})
    checks = {k: {"expected": expected[k], "measured": round(float(measured[k]), 3),
                  "deviation": round(float(measured[k]) - expected[k], 3),
                  "tolerance": tol[k], "pass": abs(float(measured[k]) - expected[k]) <= tol[k]} for k in expected}
    geo = geometry_checks(sample(edge))
    feasibility = {
        "min_axis_bend_radius_mm": {"measured": round(geo["min_axis_bend_radius_mm"], 2), "required_min": R_BAR + 2.0},
        "min_bar_to_bar_axis_distance_mm": {"measured": round(geo["min_bar_to_bar_axis_distance_mm"], 2), "required_min": 2 * R_BAR},
        "min_bar_to_leg_axis_distance_mm": {"measured": round(geo["min_bar_to_leg_axis_distance_mm"], 2), "required_min": R_BAR + R_LEG},
    }
    for f in feasibility.values():
        f["pass"] = f["measured"] >= f["required_min"]
    report = {
        "feasibility": feasibility,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "solver_iterations": iters,
        "centreline_extremes": {k: round(v, 4) for k, v in cl.items()},
        "brep_bbox": {"min": [bb.xmin, bb.ymin, bb.zmin], "max": [bb.xmax, bb.ymax, bb.zmax]},
        "tracking_model": {"faces": int(len(track.faces)), "max_extent_deviation_mm": round(track_dev, 4)},
        "mesh": {"vertices": int(len(mesh.vertices)), "faces": int(len(mesh.faces)), "watertight": bool(mesh.is_watertight),
                 "volume_mm3": round(float(mesh.volume), 1), "validation": mesh_rep},
        "checks": checks,
        "all_pass": all(c["pass"] for c in checks.values()) and all(f["pass"] for f in feasibility.values()),
    }
    (OUT_DIR / "validation_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    spec = write_spec_outputs(shape, edge, mesh, mesh_rep, checks, feasibility)
    print(f"spec outputs: output/ (mesh {mesh_rep['triangles']} triangles, all checks pass: {spec['all_pass']})")

    stations_flat = [p for g in stations.values() for p in g]
    manifest = {
        "product_code": PRODUCT_CODE,
        "name": "RDSO Elastic Rail Clip MK-V (RDSO/T-5919)",
        "drawing": params["drawing"],
        "drawing_file": "erc_cad.pdf",
        "drawing_sha256": sha256(DRAWING_PDF) if DRAWING_PDF.exists() else None,
        "units": "mm",
        "coordinate_system": "right_handed_y_up",
        "frame": params["frame"]["description"].replace("+Z towards the toe (side-elevation +48.7 direction), -Z towards end A (-34.7)",
                                                         "Z = X x Y: toe at Z=-48.7, end A at Z=+34.7"),
        "t_source_to_canonical": np.eye(4).tolist(),
        "files": {
            "step": "T5919_twin.step", "glb": "twin.glb", "stl": "twin.stl",
            "edges": "edges.json", "tracking_model": "tracking_model.json",
            "features": "features.json", "validation": "validation_report.json",
        },
        "urls": {
            "glb": f"/storage/twins/{PRODUCT_CODE}/twin.glb",
            "edges": f"/storage/twins/{PRODUCT_CODE}/edges.json",
            "tracking_model": f"/storage/twins/{PRODUCT_CODE}/tracking_model.json",
        },
        "bbox_mm": {"min": [round(bb.xmin, 3), round(bb.ymin, 3), round(bb.zmin, 3)],
                    "max": [round(bb.xmax, 3), round(bb.ymax, 3), round(bb.zmax, 3)],
                    "extents": [round(bb.xlen, 3), round(bb.ylen, 3), round(bb.zlen, 3)],
                    "source": "exact B-Rep bounding box"},
        "bar_diameter_mm": 23.0, "leg_diameter_mm": 20.64,
        "centreline_stations_mm": np.round(np.array(stations_flat), 4).tolist(),
        "sha256": {"step": sha256(step_path), "glb": sha256(glb_path)},
        "revision": "2.0.0",
        "status": "DRAWING_CONFORMANT_PENDING_ENGINEERING_SIGNOFF" if report["all_pass"] else "FAILED_VALIDATION",
        "generated_at": report["generated_at"],
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    from backend.cad.t5919_features import build_features
    features = build_features(mesh, params, sample(edge))
    (OUT_DIR / "features.json").write_text(json.dumps(features, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    import sys
    rep = main(reuse_step="--reuse-step" in sys.argv)
    for k, c in rep["checks"].items():
        print(f"{'PASS' if c['pass'] else 'FAIL'}  {k:28s} expected {c['expected']:8.3f}  measured {c['measured']:8.3f}  dev {c['deviation']:+.3f}")
    for k, f in rep["feasibility"].items():
        print(f"{'PASS' if f['pass'] else 'FAIL'}  {k:34s} measured {f['measured']:8.2f}  required >= {f['required_min']:.2f}")
    print("ALL PASS" if rep["all_pass"] else "VALIDATION FAILED")
