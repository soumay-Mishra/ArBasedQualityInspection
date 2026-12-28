"""
Export mesh of the authoritative B-Rep twin (spec §4.3 / §6.8 / §6.9).

The exact CadQuery/OCC solid is the single source of truth; the mesh is only a controlled triangulation of it
(no subdivision, no smoothing). The triangle count is steered into [MESH_MIN, MESH_MAX] (target MESH_TARGET) by
choosing the tessellation chord tolerance, and the result is validated: watertight, consistent outward normals,
single component, no degenerate or duplicate faces, no self-intersections (exact triangle-triangle test), valid
manifold (manifold3d), and volume / bounding box against the exact B-Rep.
"""
from __future__ import annotations

from typing import Any, Dict, Tuple

import numpy as np
import trimesh

MESH_MIN_TRIANGLES = 50_000
MESH_MAX_TRIANGLES = 100_000
MESH_TARGET_TRIANGLES = 75_000
ANGULAR_TOL_RAD = 0.07


def tessellate(shape, tol: float, ang: float = ANGULAR_TOL_RAD) -> trimesh.Trimesh:
    # OCC keeps the triangulation on the shape and reuses a finer existing one: clear it so every call is a
    # clean tessellation at exactly this tolerance (mixing meshes of different tolerances breaks watertightness)
    from OCP.BRepTools import BRepTools
    BRepTools.Clean_s(shape.wrapped)
    verts, tris = shape.tessellate(tol, ang)
    m = trimesh.Trimesh(np.array([v.toTuple() for v in verts]), np.array(tris), process=True)
    m.merge_vertices()
    m, _ = weld_slivers(m)
    trimesh.repair.fix_normals(m)          # orientation only: never moves vertices
    return m


def weld_slivers(mesh: trimesh.Trimesh, tol_mm: float = 0.02) -> Tuple[trimesh.Trimesh, int]:
    """Merge vertices closer than `tol_mm` (below the tessellation chord tolerance, so the surface does not
    move) and drop the triangles that collapse. OCC occasionally samples a face boundary extremely densely
    (~0.01 mm spacing) and fans of sliver triangles there overlap their neighbours numerically."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    from scipy.spatial import cKDTree
    v = np.asarray(mesh.vertices)
    pairs = cKDTree(v).query_pairs(tol_mm, output_type="ndarray")
    if len(pairs) == 0:
        return mesh, 0
    g = coo_matrix((np.ones(len(pairs)), (pairs[:, 0], pairs[:, 1])), shape=(len(v), len(v)))
    _, label = connected_components(g, directed=False)
    # representative of each cluster: its first vertex (keeps an original surface point)
    rep = np.full(label.max() + 1, -1)
    for i, l in enumerate(label):
        if rep[l] < 0:
            rep[l] = i
    f = rep[label][mesh.faces]
    keep = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
    out = trimesh.Trimesh(v, f[keep], process=False)
    out.remove_unreferenced_vertices()
    out.merge_vertices()
    return out, int((~keep).sum())


def mesh_with_target_count(shape, target: int = MESH_TARGET_TRIANGLES, lo: int = MESH_MIN_TRIANGLES,
                           hi: int = MESH_MAX_TRIANGLES) -> Tuple[trimesh.Trimesh, float]:
    """Bisect the chord tolerance (log scale) until the triangle count is within [lo, hi], closest to target."""
    t_lo, t_hi = 0.004, 0.05                # fine (many triangles) .. coarse (few)
    best = None
    for _ in range(10):
        t = float(np.sqrt(t_lo * t_hi))
        m = tessellate(shape, t)
        n = len(m.faces)
        if lo <= n <= hi and (best is None or abs(n - target) < abs(len(best[0].faces) - target)):
            best = (m, t)
        if abs(n - target) <= 0.03 * target and lo <= n <= hi:
            break
        if n > target:
            t_lo = t
        else:
            t_hi = t
    if best is None:
        raise RuntimeError(f"no tessellation of the B-Rep within {lo}..{hi} triangles")
    return best


# ---------------------------------------------------------------- self-intersection (exact SAT tri-tri test)

def _tri_tri_overlap(A: np.ndarray, B: np.ndarray, min_depth_mm: float = 1e-6) -> np.ndarray:
    """Separating-axis test for triangle pairs A[i], B[i] (N x 3 x 3). True where no axis separates them, with a
    tolerance: pairs that only touch (e.g. coplanar neighbours on a planar face meeting within floating-point
    precision, ~1e-14 mm, or at a T-junction) are not intersections; a real crossing by more than
    `min_depth_mm` is."""
    ea = np.stack([A[:, 1] - A[:, 0], A[:, 2] - A[:, 1], A[:, 0] - A[:, 2]], 1)
    eb = np.stack([B[:, 1] - B[:, 0], B[:, 2] - B[:, 1], B[:, 0] - B[:, 2]], 1)
    axes = [np.cross(ea[:, 0], ea[:, 1]), np.cross(eb[:, 0], eb[:, 1])]
    for i in range(3):
        for j in range(3):
            axes.append(np.cross(ea[:, i], eb[:, j]))
    separated = np.zeros(len(A), bool)
    for ax in axes:
        nrm = np.linalg.norm(ax, axis=1)
        ok = nrm > 1e-12
        u = ax / np.maximum(nrm, 1e-30)[:, None]
        pa = np.einsum("nkd,nd->nk", A, u)
        pb = np.einsum("nkd,nd->nk", B, u)
        # strict overlap of the projected intervals by more than the tolerance on both sides; for a triangle's
        # own normal its interval is a point, so the other triangle must cross that plane by > tol each way
        strict = (pa.min(1) < pb.max(1) - min_depth_mm) & (pb.min(1) < pa.max(1) - min_depth_mm)
        separated |= ok & ~strict
    return ~separated


def self_intersections(mesh: trimesh.Trimesh, max_report: int = 20) -> Tuple[int, list]:
    """Count intersecting pairs of non-adjacent triangles (sharing no vertex), using a uniform grid broad phase."""
    tri = mesh.triangles
    F = mesh.faces
    lo, hi = tri.min(1), tri.max(1)
    cell = float(np.median(np.linalg.norm(tri[:, 1] - tri[:, 0], axis=1))) * 2.0
    org = lo.min(0)
    c0 = np.floor((lo - org) / cell).astype(np.int64)
    c1 = np.floor((hi - org) / cell).astype(np.int64)
    keys, owners = [], []
    for dx in range(int((c1 - c0)[:, 0].max()) + 1):
        for dy in range(int((c1 - c0)[:, 1].max()) + 1):
            for dz in range(int((c1 - c0)[:, 2].max()) + 1):
                c = c0 + [dx, dy, dz]
                sel = np.all(c <= c1, axis=1)
                k = (c[sel, 0] * 73856093) ^ (c[sel, 1] * 19349663) ^ (c[sel, 2] * 83492791)
                keys.append(k)
                owners.append(np.flatnonzero(sel))
    keys, owners = np.concatenate(keys), np.concatenate(owners)
    order = np.argsort(keys, kind="stable")
    keys, owners = keys[order], owners[order]
    bounds = np.flatnonzero(np.r_[True, keys[1:] != keys[:-1], True])
    pa, pb = [], []
    for s, e in zip(bounds[:-1], bounds[1:]):
        if e - s < 2:
            continue
        o = owners[s:e]
        ii, jj = np.triu_indices(len(o), 1)
        pa.append(o[ii]); pb.append(o[jj])
    if not pa:
        return 0, []
    pa, pb = np.concatenate(pa), np.concatenate(pb)
    pair = np.unique(np.stack([np.minimum(pa, pb), np.maximum(pa, pb)], 1), axis=0)
    pa, pb = pair[:, 0], pair[:, 1]
    # adjacent (sharing a vertex) triangles touch by construction: excluded
    share = (F[pa][:, :, None] == F[pb][:, None, :]).any(axis=(1, 2))
    pa, pb = pa[~share], pb[~share]
    # bbox overlap filter, then exact test in chunks
    ov = np.all((lo[pa] <= hi[pb]) & (lo[pb] <= hi[pa]), axis=1)
    pa, pb = pa[ov], pb[ov]
    hits = []
    for s in range(0, len(pa), 200_000):
        a, b = pa[s:s + 200_000], pb[s:s + 200_000]
        m = _tri_tri_overlap(tri[a], tri[b])
        hits.extend(zip(a[m].tolist(), b[m].tolist()))
    return len(hits), hits[:max_report]


def validate_mesh(mesh: trimesh.Trimesh, brep_volume: float, brep_bbox: Tuple[np.ndarray, np.ndarray],
                  lo: int = MESH_MIN_TRIANGLES, hi: int = MESH_MAX_TRIANGLES) -> Dict[str, Any]:
    import manifold3d
    n = len(mesh.faces)
    degenerate = int((mesh.area_faces < 1e-10).sum())
    duplicate = int(len(mesh.faces) - len(np.unique(np.sort(mesh.faces, axis=1), axis=0)))
    comps = len(mesh.split(only_watertight=False))
    n_si, si_examples = self_intersections(mesh)
    man = manifold3d.Manifold(manifold3d.Mesh(vert_properties=np.asarray(mesh.vertices, np.float32),
                                              tri_verts=np.asarray(mesh.faces, np.uint32)))
    man_status = str(man.status()).split(".")[-1]
    bb_min, bb_max = brep_bbox
    bbox_dev = float(max(np.abs(mesh.bounds[0] - bb_min).max(), np.abs(mesh.bounds[1] - bb_max).max()))
    vol_dev_rel = float(abs(mesh.volume - brep_volume) / brep_volume)
    checks = {
        "triangle_count_in_range": lo <= n <= hi,
        "watertight": bool(mesh.is_watertight),
        "winding_consistent": bool(mesh.is_winding_consistent),
        "outward_normals": bool(mesh.volume > 0),
        "single_component": comps == 1,
        "no_degenerate_faces": degenerate == 0,
        "no_duplicate_faces": duplicate == 0,
        "no_self_intersections": n_si == 0,
        "manifold3d_valid": man_status == "NoError",
        "bbox_within_0_05mm_of_brep": bbox_dev <= 0.05,
        "volume_within_0_5pct_of_brep": vol_dev_rel <= 0.005,
    }
    return {
        "triangles": n, "vertices": int(len(mesh.vertices)), "triangle_range": [lo, hi],
        "surface_area_mm2": round(float(mesh.area), 2), "volume_mm3": round(float(mesh.volume), 2),
        "brep_volume_mm3": round(float(brep_volume), 2), "volume_deviation_rel": round(vol_dev_rel, 6),
        "bbox_mm": {"min": np.round(mesh.bounds[0], 4).tolist(), "max": np.round(mesh.bounds[1], 4).tolist()},
        "bbox_max_deviation_from_brep_mm": round(bbox_dev, 4),
        "connected_components": comps, "degenerate_faces": degenerate, "duplicate_faces": duplicate,
        "self_intersecting_pairs": n_si, "self_intersection_examples": si_examples,
        "manifold3d_status": man_status,
        "checks": checks, "all_pass": all(checks.values()),
    }
