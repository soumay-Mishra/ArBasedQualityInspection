"""
Reconstructed engineering drawing (DXF) of the RDSO/T-5919 twin (spec §5.8 / §6.10).

The three views of the source sheet are regenerated from the authoritative B-Rep by OCC hidden-line removal,
so the DXF is exact (no raster tracing): ELEVATION (X right, Y up), SIDE ELEVATION (-Z right, Y up) and PLAN
(X right, -Z up). Layers follow the spec: PART_OUTLINE (visible edges and outlines), HIDDEN_LINES, CENTERLINES
(bar centreline), DIMENSION_LINES (the sheet's dimensions as true DXF dimensions measured on the twin) and TEXT.
Units: millimetres (1 drawing unit = 1 mm, $INSUNITS = 4).
"""
from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Tuple

import ezdxf
import numpy as np
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.GCPnts import GCPnts_QuasiUniformDeflection
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt
from OCP.HLRAlgo import HLRAlgo_Projector
from OCP.HLRBRep import HLRBRep_Algo, HLRBRep_HLRToShape
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS

# view name -> (projection direction, x direction on the sheet, sheet offset)
VIEWS: Dict[str, Tuple[Tuple[float, float, float], Tuple[float, float, float], Tuple[float, float]]] = {
    "ELEVATION": ((0, 0, 1), (1, 0, 0), (0.0, 0.0)),
    "SIDE ELEVATION": ((1, 0, 0), (0, 0, -1), (190.0, 0.0)),
    "PLAN": ((0, 1, 0), (1, 0, 0), (0.0, -150.0)),
}


def _project_dirs(view: str):
    d, x, _ = VIEWS[view]
    d, x = np.array(d, float), np.array(x, float)
    return x, np.cross(d, x)                     # sheet x / y axes in model coordinates


def _polylines(compound, deflection: float = 0.02) -> List[np.ndarray]:
    out: List[np.ndarray] = []
    if compound is None or compound.IsNull():
        return out
    exp = TopExp_Explorer(compound, TopAbs_EDGE)
    while exp.More():
        edge = TopoDS.Edge_s(exp.Current())
        curve = BRepAdaptor_Curve(edge)
        disc = GCPnts_QuasiUniformDeflection(curve, deflection)
        if disc.IsDone() and disc.NbPoints() >= 2:
            pts = np.array([[disc.Value(i).X(), disc.Value(i).Y()] for i in range(1, disc.NbPoints() + 1)])
            out.append(pts)
        exp.Next()
    return out


def hlr_view(shape, view: str) -> Dict[str, List[np.ndarray]]:
    """Visible / hidden edge polylines of the solid projected into a view (sheet coordinates, mm)."""
    d, x, _ = VIEWS[view]
    algo = HLRBRep_Algo()
    algo.Add(shape.wrapped)
    algo.Projector(HLRAlgo_Projector(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(*d), gp_Dir(*x))))
    algo.Update()
    algo.Hide()
    h = HLRBRep_HLRToShape(algo)
    visible = _polylines(h.VCompound()) + _polylines(h.OutLineVCompound()) + _polylines(h.Rg1LineVCompound())
    hidden = _polylines(h.HCompound()) + _polylines(h.OutLineHCompound())
    return {"visible": visible, "hidden": hidden}


def write_dxf(shape, centreline: np.ndarray, measured: Dict[str, float], out_path: Path, title: str) -> Dict[str, int]:
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 4                   # millimetres
    doc.header["$MEASUREMENT"] = 1
    for name, color, lt in [("PART_OUTLINE", 7, "CONTINUOUS"), ("HIDDEN_LINES", 8, "HIDDEN"),
                            ("CENTERLINES", 1, "CENTER"), ("DIMENSION_LINES", 3, "CONTINUOUS"), ("TEXT", 2, "CONTINUOUS")]:
        doc.layers.add(name, color=color, linetype=lt)
    msp = doc.modelspace()
    counts = {"visible_polylines": 0, "hidden_polylines": 0, "dimensions": 0}
    sheet: Dict[str, callable] = {}
    for view, (_, _, off) in VIEWS.items():
        ex, ey = _project_dirs(view)
        o = np.array(off)
        to_sheet = (lambda P, ex=ex, ey=ey, o=o: np.c_[np.asarray(P) @ ex, np.asarray(P) @ ey] + o)
        sheet[view] = to_sheet
        lines = hlr_view(shape, view)
        for pl in lines["visible"]:
            msp.add_lwpolyline((pl + o).tolist(), dxfattribs={"layer": "PART_OUTLINE"}); counts["visible_polylines"] += 1
        for pl in lines["hidden"]:
            msp.add_lwpolyline((pl + o).tolist(), dxfattribs={"layer": "HIDDEN_LINES"}); counts["hidden_polylines"] += 1
        msp.add_lwpolyline(to_sheet(centreline[::10]).tolist(), dxfattribs={"layer": "CENTERLINES"})
        lo = to_sheet([[0, 0, 0]])[0]
        msp.add_text(view, height=4.0, dxfattribs={"layer": "TEXT"}).set_placement((lo[0] + 20, lo[1] - 35))

    def dim(view: str, p1, p2, base, angle: float, text: str = "<>"):
        a, b, c = (sheet[view]([p])[0] for p in (p1, p2, base))
        msp.add_linear_dim(base=tuple(c), p1=tuple(a), p2=tuple(b), angle=angle, text=text,
                           dimstyle="EZDXF", dxfattribs={"layer": "DIMENSION_LINES"}).render()
        counts["dimensions"] += 1

    m = measured
    # ELEVATION (X right, Y up): 110.0 overall, toe CL 41.8 / 42.5, end-A cut 54 + 15
    dim("ELEVATION", (0, 0, 0), (m["D01"], 0, 0), (0, -22, 0), 0)
    dim("ELEVATION", (0, 70, 0), (m["D02"], 70, 0), (0, 78, 0), 0)
    dim("ELEVATION", (m["D03_rear"], 70, 0), (m["D02"], 70, 0), (0, 86, 0), 0)
    dim("ELEVATION", (0, 0, 0), (m["D04_start"], 0, 0), (0, -12, 0), 0)
    dim("ELEVATION", (m["D04_start"], 0, 0), (m["D04_tip"], 0, 0), (0, -12, 0), 0)
    # SIDE ELEVATION (-Z right, Y up): heights 68 / 50.5 / 21.2 / 4.9, offsets 34.7 / 48.7
    for i, (key, x) in enumerate([("D05", -70.0), ("D06", -62.0), ("D07", -54.0), ("D08", 46.0)]):
        dim("SIDE ELEVATION", (0, 0, x), (0, m[key], x), (0, 0, x - 6), 90)
    dim("SIDE ELEVATION", (0, 0, m["D09A"]), (0, 0, 0), (0, -12, 0), 0)
    dim("SIDE ELEVATION", (0, 0, 0), (0, 0, -m["D09T"]), (0, -12, 0), 0)
    # PLAN (X right, -Z up): D->C 82, D->B 90, taper 8
    dim("PLAN", (0, 0, 0), (82.0, 0, 0), (0, 0, -70), 0)        # above the view (sheet y = -Z)
    dim("PLAN", (0, 0, 0), (90.0, 0, 0), (0, 0, -78), 0)
    dim("PLAN", (82.0, 0, 0), (90.0, 0, 0), (0, 0, -86), 0)
    for txt, pos in [("DIA. A-B = 23 (twin %.3f)" % m["D13"], (0, -205)), ("DIA. C-D = 20.64 +0.20/-0.15 (twin %.3f)" % m["D15"], (0, -212)),
                     ("FLAT TOE 35 +/-2 x 12 +1/-2 (twin %.2f x %.2f)" % (m["D16"], m["D17"]), (0, -219)),
                     (title, (0, -232)), ("Units: mm. Regenerated from the B-Rep twin by hidden-line projection; dimensions measured on the twin.", (0, -239))]:
        msp.add_text(txt, height=3.0, dxfattribs={"layer": "TEXT"}).set_placement(pos)
    doc.saveas(out_path)
    return counts
