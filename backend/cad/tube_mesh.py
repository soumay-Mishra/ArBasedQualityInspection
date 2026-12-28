"""
Analytic export mesh of the T-5919 twin (spec §6.8): a controlled triangulation built from the SAME definitions
as the B-Rep (centreline edge, drawing radii, flat-toe and oblique end-A cut planes), instead of re-meshing the
approximated sweep surface.

Every surface of the clip is a circular tube along one centreline - leg D-C (Ø20.64, straight), taper C-B
(Ø20.64 -> Ø23 over the first 8 mm of the heel arc) and bar B-A (Ø23) - closed by the flat D face, then cut by two
planes: the flat toe (Y = 21.2, inside the toe box) and the oblique end-A cut. The tube is meshed as rings in
rotation-minimising frames; ring spacing adapts to the local bend so the chord error stays below the spec's
tolerances (around: R(1-cos(pi/N)) <= 0.01 mm; along the inside of a bend: ds^2/(8 (Ra - r)) <= 0.02 mm). The
tube cannot self-intersect because the tightest axis bend (~15 mm) exceeds the bar radius (11.5 mm). The two cuts
are exact manifold3d booleans, so the output is a valid, watertight, self-intersection-free manifold.
"""
from __future__ import annotations

from typing import Tuple

import numpy as np
import trimesh

N_AROUND_DEFAULT = 112


def _resample(c: np.ndarray, ds_fn) -> np.ndarray:
    """Pick stations along a dense, arc-length-uniform polyline with spacing ds_fn(i) (mm)."""
    seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(seg)]
    out, cur = [0], 0.0
    while True:
        i = out[-1]
        cur = s[i] + ds_fn(i)
        if cur >= s[-1]:
            break
        j = int(np.searchsorted(s, cur))
        out.append(max(j, i + 1))
    if out[-1] != len(c) - 1:
        out.append(len(c) - 1)
    return np.asarray(out)


def tube_mesh(leg_len: float, y_leg: float, r_leg: float, r_bar: float, taper_len: float,
              centreline: np.ndarray, n_around: int = N_AROUND_DEFAULT, chord_along: float = 0.02,
              max_ds: float = 1.6) -> trimesh.Trimesh:
    """Closed tube: straight leg from X=0 to X=leg_len, then the dense centreline (starting at C)."""
    # --- stations along the path, with the radius at each
    leg = np.c_[np.linspace(0.0, leg_len, max(2, int(np.ceil(leg_len / max_ds)) + 1)),
                np.full(max(2, int(np.ceil(leg_len / max_ds)) + 1), y_leg), np.zeros(max(2, int(np.ceil(leg_len / max_ds)) + 1))]
    c = centreline
    d1 = np.gradient(c, axis=0)
    d2 = np.gradient(d1, axis=0)
    k = np.linalg.norm(np.cross(d1, d2), axis=1) / np.maximum(np.linalg.norm(d1, axis=1) ** 3, 1e-12)
    seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
    s = np.r_[0.0, np.cumsum(seg)]

    def radius_at(si: float) -> float:
        return r_leg + (r_bar - r_leg) * min(1.0, si / taper_len) if si < taper_len else r_bar

    def ds_fn(i: int) -> float:
        ra = 1.0 / k[i] if k[i] > 1e-9 else np.inf                    # axis bend radius
        inner = max(ra - radius_at(s[i]), 1.0)                         # surface bend radius on the inside
        ds = np.sqrt(8.0 * chord_along * inner) if np.isfinite(inner) else max_ds
        if s[i] < taper_len + 1.0:
            ds = min(ds, 0.5)                                         # resolve the taper
        return float(min(max_ds, max(0.15, ds)))

    idx = _resample(c, ds_fn)
    P = np.vstack([leg[:-1], c[idx]])
    radii = np.r_[np.full(len(leg) - 1, r_leg), [radius_at(s[i]) for i in idx]]
    # --- rotation-minimising frames (double reflection, Wang et al. 2008)
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    T[: len(leg) - 1] = [1.0, 0.0, 0.0]
    N = np.zeros_like(P)
    N[0] = [0.0, 1.0, 0.0]
    for i in range(len(P) - 1):
        v1 = P[i + 1] - P[i]
        c1 = v1 @ v1
        rL = N[i] - (2.0 / c1) * (v1 @ N[i]) * v1
        tL = T[i] - (2.0 / c1) * (v1 @ T[i]) * v1
        v2 = T[i + 1] - tL
        c2 = v2 @ v2
        N[i + 1] = rL - (2.0 / c2) * (v2 @ rL) * v2 if c2 > 1e-18 else rL
        N[i + 1] /= np.linalg.norm(N[i + 1])
    B = np.cross(T, N)
    th = np.linspace(0.0, 2 * np.pi, n_around, endpoint=False)
    ring = (np.cos(th)[None, :, None] * N[:, None, :] + np.sin(th)[None, :, None] * B[:, None, :])
    V = (P[:, None, :] + radii[:, None, None] * ring).reshape(-1, 3)
    m = len(P)
    faces = []
    a = np.arange(n_around)
    b = (a + 1) % n_around
    for i in range(m - 1):
        o0, o1 = i * n_around, (i + 1) * n_around
        faces.append(np.c_[o0 + a, o1 + a, o1 + b])
        faces.append(np.c_[o0 + a, o1 + b, o0 + b])
    # end caps (fans around the axis point)
    c0, c1 = len(V), len(V) + 1
    V = np.vstack([V, P[0], P[-1]])
    # cap winding is opposite to the adjacent ring edges (each edge used once in each direction)
    faces.append(np.c_[np.full(n_around, c0), a, b])
    last = (m - 1) * n_around
    faces.append(np.c_[np.full(n_around, c1), last + b, last + a])
    mesh = trimesh.Trimesh(V, np.vstack(faces), process=False)
    if mesh.volume < 0:
        mesh.invert()
    return mesh


def to_manifold(mesh: trimesh.Trimesh):
    import manifold3d
    return manifold3d.Manifold(manifold3d.Mesh(vert_properties=np.asarray(mesh.vertices, np.float32),
                                               tri_verts=np.asarray(mesh.faces, np.uint32)))


def from_manifold(man) -> trimesh.Trimesh:
    mm = man.to_mesh()
    return trimesh.Trimesh(np.asarray(mm.vert_properties)[:, :3], np.asarray(mm.tri_verts), process=True)


def box_manifold(size: Tuple[float, float, float], frame: np.ndarray):
    """Axis-aligned box of `size` centred at the origin, placed by the 4x4 `frame`."""
    import manifold3d
    box = manifold3d.Manifold.cube(size, center=True)
    return box.transform(np.asarray(frame, float)[:3, :4])


def clip_mesh(tube: trimesh.Trimesh, toe_box: Tuple[Tuple[float, float, float], np.ndarray],
              end_box: Tuple[Tuple[float, float, float], np.ndarray]) -> trimesh.Trimesh:
    man = to_manifold(tube)
    if str(man.status()).split(".")[-1] != "NoError":
        raise RuntimeError(f"tube mesh is not a valid manifold: {man.status()}")
    man = man - box_manifold(*toe_box) - box_manifold(*end_box)
    out = from_manifold(man)
    out.merge_vertices()
    return out
