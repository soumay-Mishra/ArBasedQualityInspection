"""
Railway demo twins (nominal geometry from published dimensions, NOT drawing-verified):
  railpad (grooved rubber sole plate), PSC sleeper (BG), ICF-type bogie, LHB-type coach.
Built through the same importer and builder as a CAD upload, each with a published inspection project.

  python -m backend.scripts.build_railway_twins            # all four
  python -m backend.scripts.build_railway_twins railpad    # one of: railpad sleeper bogie coach

For inspection use, upload the official drawing-based CAD (STEP) of the exact product instead: these models are
simplified and their dimensions are nominal (status stays pending until checked against the drawing).
"""
import sys
import tempfile
from pathlib import Path

import cadquery as cq

from backend.app.core.database import Base, SessionLocal, engine
from backend.app.twin import repository as twin
from backend.app.twin.builder import BuildRequest, ImportOptions, build_from_file

NOTE = "Nominal geometry from published dimensions, simplified; NOT drawing-verified. Upload the official CAD for inspection."


def railpad() -> cq.Workplane:
    """Grooved rubber sole plate (60 kg rail, PSC sleeper), nominal 180 x 140 x 10 mm, transverse grooves on top."""
    L, W, T = 180.0, 140.0, 10.0
    pad = cq.Workplane("XY").box(L, W, T).translate((0, 0, T / 2)).edges("|Z").fillet(4)
    for i in range(-3, 4):                                   # 7 grooves across the rail axis, 6 wide x 3 deep
        pad = pad.cut(cq.Workplane("XY").box(6, W - 30, 3).translate((i * 20.0, 0, T - 1.5)))
    for s in (-1, 1):                                        # locating lugs at the sleeper edges
        pad = pad.union(cq.Workplane("XY").box(30, 12, T + 6).translate((0, s * (W / 2 + 6), (T + 6) / 2)))
    return pad


def sleeper() -> cq.Workplane:
    """PSC broad-gauge sleeper, nominal: 2750 long, base 250, top 150, 210 high at the rail seats, 180 at the centre."""
    L, B, Tw, Hs, Hc = 2750.0, 250.0, 150.0, 210.0, 180.0
    seat = 0.8 * 1676 / 2 + 280                              # rail-seat zone half-length (beyond the centre zone)

    def section(h):
        return [(-B / 2, 0), (B / 2, 0), (Tw / 2, h), (-Tw / 2, h)]
    body = cq.Workplane("YZ").polyline(section(Hs)).close().extrude(L / 2, both=True)
    # lower centre zone (180 high) between the rail seats
    cut_len = 2 * (seat - 450)
    body = body.cut(cq.Workplane("XY").box(cut_len, B + 10, Hs - Hc).translate((0, 0, Hc + (Hs - Hc) / 2)))
    # four insert shoulders (two per rail seat), 60 x 40 x 25 mm
    for x in (-(1676 / 2 + 750 / 2) + 375, (1676 / 2 + 750 / 2) - 375):
        for dy in (-1, 1):
            body = body.union(cq.Workplane("XY").box(60, 40, 25).translate((x, dy * (Tw / 2 - 20) * 0.9, Hs + 12.5)))
    return body


def bogie() -> cq.Workplane:
    """ICF-type bogie, simplified: wheelbase 2896, BG wheelsets (wheel dia 915), side frames, transoms, bolster, springs.
    Origin on the rail head plane, centre of the bogie; X along the track."""
    wb, gauge, D, wheel_w = 2896.0, 1676.0, 915.0, 127.0
    zc = D / 2
    g = None

    def add(a):
        nonlocal g
        g = a if g is None else g.union(a)
    for x in (-wb / 2, wb / 2):
        add(cq.Workplane("XZ").circle(80).extrude(gauge / 2 + 220, both=True).translate((x, 0, zc)))           # axle
        for s in (-1, 1):
            add(cq.Workplane("XZ").circle(D / 2).circle(140).extrude(wheel_w / 2, both=True)
                .translate((x, s * (gauge / 2 + wheel_w / 2), zc)))                                             # wheel
            add(cq.Workplane("XY").box(300, 220, 260).translate((x, s * (gauge / 2 + 260), zc)))             # axle box
            add(cq.Workplane("XY").circle(110).extrude(260).translate((x, s * (gauge / 2 + 260), zc + 130)))  # spring
    for s in (-1, 1):
        add(cq.Workplane("XY").box(wb + 900, 160, 260).translate((0, s * (gauge / 2 + 260), zc + 520)))      # side frame
    for x in (-500, 500):
        add(cq.Workplane("XY").box(200, gauge + 520, 200).translate((x, 0, zc + 520)))                        # transoms
    add(cq.Workplane("XY").box(400, gauge + 300, 240).translate((0, 0, zc + 760)))                            # bolster
    return g


def coach() -> cq.Workplane:
    """LHB-type coach, simplified: body 23540 x 3240, roof at 4040 above rail, windows, doors, two bogies (14900 apart)."""
    L, W, z0, z1 = 23540.0, 3240.0, 1150.0, 4040.0
    body = cq.Workplane("XY").box(L, W, z1 - z0).translate((0, 0, (z0 + z1) / 2)).edges("|X and >Z").fillet(450)
    win_w, win_h, zw = 1180.0, 760.0, 2650.0
    for i in range(-6, 7):                                   # 13 windows per side, recessed 40 mm
        for s in (-1, 1):
            body = body.cut(cq.Workplane("XY").box(win_w, 80, win_h).translate((i * 1450.0, s * W / 2, zw)))
    for x in (-L / 2 + 900, L / 2 - 900):                    # end doors, recessed
        for s in (-1, 1):
            body = body.cut(cq.Workplane("XY").box(850, 80, 2000).translate((x, s * W / 2, z0 + 1150)))
    bg = bogie()
    for x in (-7450.0, 7450.0):
        body = body.union(bg.translate((x, 0, 0)))
    return body


MODELS = {
    "railpad": (railpad, "Railpad GRSP 180 x 140 x 10 mm (nominal)", "Railpad"),
    "sleeper": (sleeper, "PSC sleeper BG 2750 mm (nominal)", "Sleeper"),
    "bogie": (bogie, "ICF-type bogie (nominal, simplified)", "Bogie"),
    "coach": (coach, "LHB-type coach (nominal, simplified)", "Coach"),
}


def main() -> None:
    names = sys.argv[1:] or list(MODELS)
    import backend.app.models  # noqa: F401  (register tables)
    from backend.app.api.v1.ar import create_project_for_twin
    Base.metadata.create_all(engine)
    db = SessionLocal()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            for n in names:
                fn, name, cls = MODELS[n]
                p = Path(tmp) / f"{n}.step"
                cq.exporters.export(fn(), str(p))
                m = build_from_file(twin.TWINS_ROOT, p, ImportOptions(), BuildRequest(name=name, part_class=cls, description=NOTE))
                twin.repo.invalidate(m["product_code"])
                prj = create_project_for_twin(db, m)
                print(f"{m['product_code']}: {m['name']}  size {m['bbox_mm']['size']} mm  -> project {prj.uid}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
