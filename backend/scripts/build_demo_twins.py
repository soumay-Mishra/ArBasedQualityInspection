"""
Demo twins for the generic pipeline (no CAD files needed): builds them through the same importers and builder as
an upload, and creates their published inspection projects.

  python -m backend.scripts.build_demo_twins                       # A5 book 210 x 20 x 148 + 500 ml water bottle
  python -m backend.scripts.build_demo_twins --book 234 32 156     # your own book: length height(thickness) depth, mm
  python -m backend.scripts.build_demo_twins --bottle 65 205       # your own bottle: diameter, height, mm

The twin must match the real object's size to lock: measure it with a ruler and pass the values.
"""
import argparse
import tempfile
from pathlib import Path

import ezdxf

from backend.app.core.database import Base, SessionLocal, engine
from backend.app.twin import repository as twin
from backend.app.twin.builder import BuildRequest, ImportOptions, build_box, build_from_file


def bottle_dxf(path: Path, diameter: float, height: float) -> None:
    """Half profile of a plain water bottle (X = radius, Y = height): body, shoulder, neck, cap."""
    r, h = diameter / 2, height
    neck_r, cap_r = min(14.0, 0.4 * r), min(15.5, 0.45 * r)
    shoulder, neck, cap = 0.70 * h, 0.86 * h, 0.90 * h
    pts = [(0, 0), (r - 3, 0), (r, 3), (r, shoulder), (neck_r, neck), (neck_r, cap), (cap_r, cap), (cap_r, h), (0, h)]
    doc = ezdxf.new()
    doc.header["$INSUNITS"] = 4
    doc.modelspace().add_lwpolyline(pts, close=True)
    doc.saveas(path)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--book", nargs=3, type=float, metavar=("LENGTH", "HEIGHT", "DEPTH"), default=[210.0, 20.0, 148.0])
    ap.add_argument("--bottle", nargs=2, type=float, metavar=("DIAMETER", "HEIGHT"), default=[65.0, 205.0])
    a = ap.parse_args()
    import backend.app.models  # noqa: F401  (register tables)
    from backend.app.api.v1.ar import create_project_for_twin
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        made = [build_box(twin.TWINS_ROOT, a.book, BuildRequest(name=f"Book {a.book[0]:g} x {a.book[2]:g} mm", part_class="Box",
                                                                 description=f"Demo book {a.book[0]:g} x {a.book[1]:g} x {a.book[2]:g} mm"))]
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "bottle.dxf"
            bottle_dxf(p, *a.bottle)
            made.append(build_from_file(twin.TWINS_ROOT, p, ImportOptions(dxf_mode="revolve"),
                                        BuildRequest(name=f"Water bottle {a.bottle[0]:g} x {a.bottle[1]:g} mm", part_class="Bottle",
                                                     description="Demo bottle from a 2D DXF half-profile (revolved)")))
        for m in made:
            twin.repo.invalidate(m["product_code"])
            prj = create_project_for_twin(db, m)
            print(f"{m['product_code']}: {m['name']}  size {m['bbox_mm']['size']} mm  -> project {prj.uid}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
