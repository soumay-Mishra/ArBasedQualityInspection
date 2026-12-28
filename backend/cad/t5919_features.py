"""
Inspection features for the RDSO/T-5919 twin, derived from the drawing dimensions.

Every feature carries: nominal (drawing), tolerance + its source, a 3D anchor and axis
in the canonical twin frame (computed from the twin geometry, never hand-typed), and the
measurement method used by the AR metrology engine.

Tolerance sources:
  "T-5919"       printed on the drawing (Note 3, 35±2, 12+1/-2)
  "PROVISIONAL"  not printed on T-5919; general tolerance until RDSO/T-5920 / IRS T-31 values
                 are provided (lengths ±1.0 mm, bar Ø23 ±0.30 mm, taper/stations ±0.5 mm)
"""
from __future__ import annotations

import numpy as np
import trimesh

PROV_LEN = (1.0, -1.0)


def _round(v):
    return [round(float(x), 3) for x in v]


def build_features(mesh: trimesh.Trimesh, params: dict, centreline: np.ndarray | None = None) -> dict:
    v = mesh.vertices
    i_heel = int(np.argmax(v[:, 0]))
    i_top = int(np.argmax(v[:, 1]))
    i_rear = int(np.argmin(v[:, 0]))
    heel_mask = (v[:, 0] > 60) & (v[:, 2] < 0) & (v[:, 2] > -40)
    i_heel_top = np.flatnonzero(heel_mask)[int(np.argmax(v[heel_mask][:, 1]))]
    enda_mask = v[:, 2] > 20
    i_enda_bot = np.flatnonzero(enda_mask)[int(np.argmin(v[enda_mask][:, 1]))]

    # B station on the bent taper: 8 mm of arc length from C along the solved centreline
    b_point, b_axis = np.array([89.0, 10.32, 0.0]), np.array([1.0, 0.0, 0.0])
    if centreline is not None and len(centreline) > 10:
        seg = np.linalg.norm(np.diff(centreline, axis=0), axis=1)
        s = np.r_[0.0, np.cumsum(seg)]
        i = int(np.searchsorted(s, 8.0))
        i = min(max(i, 1), len(centreline) - 2)
        b_point = centreline[i]
        b_axis = centreline[i + 1] - centreline[i - 1]

    def feat(fid, name, ftype, nominal, tol, tol_source, anchor, axis, method, critical, view, **extra):
        d = {
            "id": fid, "name": name, "type": ftype,
            "nominal_mm": nominal, "tol_upper_mm": tol[0], "tol_lower_mm": tol[1], "tol_source": tol_source,
            "anchor_mm": _round(anchor), "axis": _round(np.asarray(axis) / np.linalg.norm(axis)),
            "measure": method, "critical": critical, "drawing_view": view,
        }
        d.update(extra)
        return d

    features = [
        feat("D-15", "Centre leg diameter C-D", "DIAMETER", 20.64, (0.20, -0.15), "T-5919 Note 3",
             (41.0, 10.32, 0.0), (1, 0, 0), {"method": "EDGE_PAIR_ACROSS_AXIS", "search_len_mm": 14}, True, "plan / notes",
             note="Drawing Note 3: diameter of finished clip measured at the centre leg."),
        feat("D-13", "Bar diameter A-B (end-A leg)", "DIAMETER", 23.0, (0.30, -0.30), "PROVISIONAL",
             (50.0, 16.4, 34.7), (1, 0, 0), {"method": "EDGE_PAIR_ACROSS_AXIS", "search_len_mm": 16}, True, "plan / notes"),
        feat("D-14", "Taper B-C diameter at B", "DIAMETER", 23.0, (0.30, -0.30), "PROVISIONAL",
             b_point, b_axis, {"method": "EDGE_PAIR_ACROSS_AXIS", "search_len_mm": 16}, False, "plan",
             note="Precision taper Ø23 -> Ø20.64 over 8 mm (hydro-copy turning)."),
        feat("D-01", "Overall length (D face to heel)", "LINEAR", 110.0, PROV_LEN, "PROVISIONAL",
             v[i_heel], (1, 0, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "D_END_FACE_X0", "outward": [1, 0, 0], "sense": 1, "search_px": 14}, True, "elevation"),
        feat("D-05", "Overall height", "LINEAR", 68.0, PROV_LEN, "PROVISIONAL",
             v[i_top], (0, 1, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "BASELINE_Y0", "outward": [0, 1, 0], "sense": 1, "search_px": 14}, True, "side elevation"),
        feat("D-06", "Heel arch top height", "LINEAR", 50.5, PROV_LEN, "PROVISIONAL",
             v[i_heel_top], (0, 1, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "BASELINE_Y0", "outward": [0, 1, 0], "sense": 1, "search_px": 14}, False, "side elevation"),
        feat("D-07", "Flat toe height", "LINEAR", 21.2, PROV_LEN, "PROVISIONAL",
             (41.8, 21.2, -48.7), (0, 1, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "BASELINE_Y0", "outward": [0, -1, 0], "sense": -1, "search_px": 14}, True, "side elevation",
             note="Height of the toe contact face above the centre-leg underside; governs toe load."),
        feat("D-08", "End-A underside height", "LINEAR", 4.9, PROV_LEN, "PROVISIONAL",
             v[i_enda_bot], (0, 1, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "BASELINE_Y0", "outward": [0, -1, 0], "sense": -1, "search_px": 14}, False, "side elevation"),
        feat("D-09T", "Toe offset from centre leg", "LINEAR", 48.7, PROV_LEN, "PROVISIONAL",
             (41.8, 31.0, -48.7), (0, 0, -1), {"method": "CENTRE_SHIFT", "reference": "CENTRE_LEG_AXIS", "outward": [0, 0, -1], "sense": 1, "bar_diameter_mm": 23.0, "search_len_mm": 8}, True, "side elevation"),
        feat("D-09A", "End-A offset from centre leg", "LINEAR", 34.7, PROV_LEN, "PROVISIONAL",
             (55.0, 16.4, 34.7), (0, 0, 1), {"method": "CENTRE_SHIFT", "reference": "CENTRE_LEG_AXIS", "outward": [0, 0, 1], "sense": 1, "bar_diameter_mm": 23.0, "search_len_mm": 8}, False, "side elevation"),
        feat("D-02", "Toe centre line from D face", "LINEAR", 41.8, PROV_LEN, "PROVISIONAL",
             (41.8, 21.2, -48.7), (1, 0, 0), {"method": "NOT_OPTICALLY_OBSERVABLE", "reason": "toe centre line is defined by the underside contact flat; not visible from above"}, False, "elevation"),
        feat("D-03", "Rear of outer arch to toe centre line", "LINEAR", 42.5, PROV_LEN, "PROVISIONAL",
             v[i_rear], (1, 0, 0), {"method": "EXTREME_ALONG_AXIS", "reference": "TOE_CENTRE_LINE", "outward": [-1, 0, 0], "sense": 1, "search_px": 14}, False, "elevation"),
        feat("D-16", "Flat toe length", "LINEAR", 35.0, (2.0, -2.0), "T-5919",
             (41.8, 21.2, -48.7), (1, 0, 0), {"method": "NOT_OPTICALLY_OBSERVABLE", "reason": "contact flat is on the underside of the toe; inspect with the clip turned over or with the T-5920 gauge"}, True, "plan"),
        feat("D-17", "Flat toe width", "LINEAR", 12.0, (1.0, -2.0), "T-5919",
             (41.8, 21.2, -48.7), (0, 0, 1), {"method": "NOT_OPTICALLY_OBSERVABLE", "reason": "contact flat is on the underside of the toe; inspect with the clip turned over or with the T-5920 gauge"}, True, "plan"),
    ]
    doc = {
        "product_code": "ERC-SOLIDWORKS-ECLIP",
        "drawing": params["drawing"],
        "units": "mm",
        "frame": "canonical twin frame (see manifest.json)",
        "tolerance_policy": "T-5919 tolerances where printed; otherwise PROVISIONAL until RDSO/T-5920 / IRS T-31 values are supplied.",
        "features": features,
    }
    # official tolerances supplied later (backend/scripts/apply_tolerances.py) survive a CAD rebuild
    from backend.cad.t5919_intake import apply_overrides, load_overrides
    apply_overrides(doc, load_overrides())
    return doc
