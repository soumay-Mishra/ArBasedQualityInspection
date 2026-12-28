"""
Inspection Session Report (plan.md Phase 11; structure of the Twyn reports in the reference videos).

  1. Introduction        project, part class, drawing, twin revision, session, author, inspector, device
                         calibration, 3D render of the twin
  2. Inspection Summary  author, inspector, inspection points, positive / negative / neutral rates,
                         duration, date; table Nr / Inspection point / Part ref / Result / Notes;
                         dimensional results (nominal, tolerance, actual, deviation, U, decision)
  3. Inspection Step n   points of the step with classification, deviation note, measurement and
                         annotated captures

Options: detailed (False = Introduction + Summary only), nok_only. Exports: PDF, XLSX, CSV.
Every number comes from stored session data; nothing is computed or substituted here.
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Any, Dict, List

import numpy as np

from backend.app.models.ar_inspection import ARPoint, ARSession
from backend.app.twin import repository as twin


def _duration(s: ARSession) -> float:
    secs = s.active_seconds or 0.0
    if s.status == "OPEN" and s.last_resumed_at:
        last = s.last_resumed_at if s.last_resumed_at.tzinfo else s.last_resumed_at.replace(tzinfo=timezone.utc)
        secs += (datetime.now(timezone.utc) - last).total_seconds()
    return secs


def _hms(secs: float) -> str:
    secs = int(round(secs))
    return f"{secs // 3600:02d}:{secs % 3600 // 60:02d}:{secs % 60:02d}"


def report_data(session: ARSession, nok_only: bool = False) -> Dict[str, Any]:
    pts: List[ARPoint] = list(session.points)
    n = len(pts)
    counts = {c: sum(1 for p in pts if p.classification == c) for c in ("OK", "NOK", "NEUTRAL")}
    rate = lambda c: f"{counts[c]}/{n} ({(100.0 * counts[c] / n) if n else 0:.0f} %)"
    shown = [p for p in pts if p.classification == "NOK"] if nok_only else pts
    steps = list(session.project.steps)
    m = twin.manifest(session.project.product_code)
    return {
        "project": session.project, "session": session, "steps": steps, "points": shown, "all_points": pts,
        "counts": counts, "rates": {"positive": rate("OK"), "negative": rate("NOK"), "neutral": rate("NEUTRAL")},
        "duration": _hms(_duration(session)), "manifest": m,
        "measurements": [p.measurement for p in pts if p.source == "AUTO_MEASUREMENT" and p.measurement],
        "generated": datetime.now(timezone.utc),
    }


def _twin_render_png(product_code: Optional[str] = None) -> bytes:
    """3D render of the twin for the Introduction page and the library thumbnail (cached next to the twin)."""
    path = twin.twin_dir(product_code) / "report_render.png"
    if not path.exists():
        import cv2
        from backend.app.twin.render import pose_from_viewpoint, render_shaded
        v, f = twin.mesh(product_code)
        vp = twin.manifest(product_code).get("recommended_viewpoint")
        lo, hi = v.min(axis=0), v.max(axis=0)
        target = vp["target_mm"] if vp else ((lo + hi) / 2).tolist()
        dist = 1.9 * float(np.linalg.norm(hi - lo)) if vp else 420.0
        K = np.array([[1300.0, 0, 640], [0, 1300.0, 420], [0, 0, 1]])
        img = render_shaded(v.astype(float), f, pose_from_viewpoint(35, 35, dist, target), K, 1280, 840,
                            background=255, color=(224, 111, 47), ss=3)
        cv2.imwrite(str(path), img)
    return path.read_bytes()


def build_pdf(session: ARSession, storage_root: Path, detailed: bool = True, nok_only: bool = False) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Flowable, Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    class Bookmark(Flowable):
        """Outline entry (PDF bookmark) at the current position."""
        def __init__(self, title: str, key: str):
            super().__init__()
            self.title, self.key = title, key

        def wrap(self, *_):
            return 0, 0

        def draw(self):
            self.canv.bookmarkPage(self.key)
            self.canv.addOutlineEntry(self.title, self.key, level=0)

    d = report_data(session, nok_only)
    st = getSampleStyleSheet()
    H1, H2, B = st["Heading1"], st["Heading2"], st["BodyText"]
    small = st["BodyText"].clone("small", fontSize=8, leading=10)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title=f"Inspection Session Report {session.name}")
    story: List[Any] = []
    s, p, m = d["session"], d["project"], d["manifest"]

    # 1. Introduction
    story += [Bookmark("1. Introduction", "intro"), Paragraph("Inspection Session Report", H1), Paragraph("1. Introduction", H2)]
    intro = [
        ["Project", p.name], ["Part", m.get("name") or p.name], ["Drawing", m.get("drawing") or "Not set"], ["Part class", p.part_class or "Not set"],
        ["Twin", f"rev {m.get('revision', 'n/a')} ({m.get('status', 'status not set')})"], ["Session", s.name], ["Author", s.author or "Not set"],
        ["Inspector", s.inspector or "Not set"], ["Created on", s.started_at.strftime("%d-%m-%Y %H:%M") if s.started_at else ""],
        ["Camera", f"{s.metrology_grade} ({s.calibration_key or 'no calibration key'})"],
        ["Count of observations", str(len(d["all_points"]))],
    ]
    t = Table([[k, Paragraph(str(v), small)] for k, v in intro], colWidths=[40 * mm, 135 * mm])
    t.setStyle(TableStyle([("FONTSIZE", (0, 0), (-1, -1), 9), ("TEXTCOLOR", (0, 0), (0, -1), colors.grey)]))
    story += [t, Spacer(1, 6 * mm), Image(io.BytesIO(_twin_render_png(s.project.product_code)), width=150 * mm, height=98 * mm)]

    # 2. Inspection Summary
    story += [PageBreak(), Bookmark("2. Inspection Summary", "summary"), Paragraph("2. Inspection Summary", H2)]
    summ = [["Author:", s.author or "Not set", "Positive rate:", d["rates"]["positive"], "Duration:", d["duration"]],
            ["Inspector:", s.inspector or "Not set", "Negative rate:", d["rates"]["negative"], "Date:", d["generated"].strftime("%d.%m.%Y %H:%M")],
            ["Inspection points:", str(len(d["all_points"])), "Neutral rate:", d["rates"]["neutral"], "Status:", s.status]]
    t = Table(summ)
    t.setStyle(TableStyle([("FONTSIZE", (0, 0), (-1, -1), 8.5)]))
    story += [t, Spacer(1, 4 * mm)]
    rows = [["Nr.", "Inspection Point", "Part Ref.", "Result", "Notes"]]
    for i, pt in enumerate(d["points"], 1):
        rows.append([str(i), Paragraph(f"Title: {pt.title}", small), pt.part_reference or "Not set", pt.classification,
                     Paragraph((pt.notes or "")[:300], small)])
    t = Table(rows, colWidths=[10 * mm, 60 * mm, 28 * mm, 20 * mm, 60 * mm], repeatRows=1)
    style = [("GRID", (0, 0), (-1, -1), 0.4, colors.grey), ("FONTSIZE", (0, 0), (-1, -1), 8),
             ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f7")), ("VALIGN", (0, 0), (-1, -1), "TOP")]
    for i, pt in enumerate(d["points"], 1):
        if pt.classification == "NOK":
            style.append(("BACKGROUND", (3, i), (3, i), colors.HexColor("#fde2e2")))
        elif pt.classification == "OK":
            style.append(("BACKGROUND", (3, i), (3, i), colors.HexColor("#dcfce7")))
    t.setStyle(TableStyle(style))
    story.append(t)

    if d["measurements"]:
        story += [Spacer(1, 6 * mm), Paragraph("Dimensional results (registered keyframes, ISO 14253-1, k = 2)", st["Heading3"])]
        mr = [["Feature", "Nominal", "Tolerance", "Actual", "Dev.", "U", "Decision", "Views"]]
        for r in d["measurements"]:
            mr.append([Paragraph(r["feature_name"], small), f"{r['nominal_mm']:.2f}",
                       f"+{r['tol_upper_mm']:.2f}/{r['tol_lower_mm']:.2f}" + (" (prov.)" if r.get("tol_source") == "PROVISIONAL" else ""),
                       "--" if r.get("actual_mm") is None else f"{r['actual_mm']:.3f}",
                       "--" if r.get("deviation_mm") is None else f"{r['deviation_mm']:+.3f}",
                       "--" if r.get("expanded_uncertainty_u_mm") is None else f"±{r['expanded_uncertainty_u_mm']:.3f}",
                       r["decision"], str(r.get("keyframes", ""))])
        t = Table(mr, colWidths=[50 * mm, 15 * mm, 27 * mm, 17 * mm, 15 * mm, 15 * mm, 22 * mm, 12 * mm], repeatRows=1)
        t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.4, colors.grey), ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                               ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#eef2f7"))]))
        story.append(t)

    # 3. Inspection Steps
    if detailed:
        steps = d["steps"] or []
        groups = [(i, st_.name) for i, st_ in enumerate(steps)] or [(None, "Step 1")]
        for idx, (si, sname) in enumerate(groups, 1):
            pts = [pt for pt in d["points"] if (pt.step_index == si) or (si is None)]
            if si is not None and idx == 1:
                pts += [pt for pt in d["points"] if pt.step_index is None]
            story += [PageBreak(), Bookmark(f"3.{idx} Inspection Step: {sname}", f"step{idx}"), Paragraph(f"3.{idx} Inspection Step: {sname}", H2)]
            if not pts:
                story.append(Paragraph("No inspection points in this step.", B))
            for pt in pts:
                story.append(Paragraph(f"<b>{pt.title}</b> — {pt.classification}", B))
                info = f"Part ref: {pt.part_reference or 'Not set'}"
                if pt.deviation_characteristic:
                    info += f" · Deviation: {pt.deviation_characteristic}"
                if pt.deviation_xyz_mm:
                    info += " · Position deviation (mm): X {0} Y {1} Z {2}".format(*[("--" if v is None else v) for v in pt.deviation_xyz_mm])
                story.append(Paragraph(info, small))
                if pt.notes:
                    story.append(Paragraph(f"Notes: {pt.notes}", small))
                if pt.measurement and pt.measurement.get("actual_mm") is not None:
                    r = pt.measurement
                    story.append(Paragraph(f"Measured {r['actual_mm']:.3f} ± {r['expanded_uncertainty_u_mm']:.3f} mm "
                                           f"(nominal {r['nominal_mm']:.2f}, {r['decision']})", small))
                for cap in pt.captures:
                    f = storage_root / cap.merged_path
                    if f.exists():
                        story.append(Image(str(f), width=150 * mm, height=84 * mm, kind="proportional"))
                story.append(Spacer(1, 5 * mm))

    def _footer(canvas, _doc):
        canvas.setFont("Helvetica", 7)
        label = s.name if s.name.startswith(p.name) else f"{p.name} · {s.name}"
        canvas.drawString(16 * mm, 9 * mm, f"Inspection Report · {label}")
        canvas.drawRightString(194 * mm, 9 * mm, f"Page {_doc.page}")

    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return buf.getvalue()


def build_rows(session: ARSession, nok_only: bool = False) -> List[Dict[str, Any]]:
    d = report_data(session, nok_only)
    steps = d["steps"]
    rows = []
    for i, pt in enumerate(d["points"], 1):
        r = pt.measurement or {}
        rows.append({
            "Nr": i, "Step": steps[pt.step_index].name if pt.step_index is not None and pt.step_index < len(steps) else "",
            "Inspection point": pt.title, "Part ref": pt.part_reference or "", "Result": pt.classification,
            "Deviation characteristic": pt.deviation_characteristic or "",
            "Deviation X/Y/Z (mm)": " / ".join("" if v is None else str(v) for v in (pt.deviation_xyz_mm or [])),
            "Notes": pt.notes or "", "Source": pt.source,
            "Nominal (mm)": r.get("nominal_mm", ""), "Actual (mm)": r.get("actual_mm", ""), "U (mm)": r.get("expanded_uncertainty_u_mm", ""),
            "Decision": r.get("decision", ""), "Captures": len(pt.captures),
            "Created": pt.created_at.strftime("%Y-%m-%d %H:%M:%S") if pt.created_at else "",
        })
    return rows


def build_csv(session: ARSession, nok_only: bool = False) -> bytes:
    rows = build_rows(session, nok_only)
    buf = io.StringIO()
    fields = list(rows[0].keys()) if rows else ["Nr", "Inspection point", "Result", "Notes"]
    w = csv.DictWriter(buf, fieldnames=fields)
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue().encode("utf-8-sig")


def build_xlsx(session: ARSession, nok_only: bool = False) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill

    d = report_data(session, nok_only)
    wb = Workbook()
    ws = wb.active
    ws.title = "Summary"
    for row in [("Project", d["project"].name), ("Part", d["manifest"]["name"]), ("Drawing", d["manifest"]["drawing"]),
                ("Session", d["session"].name), ("Author", d["session"].author or "Not set"),
                ("Inspector", d["session"].inspector or "Not set"), ("Inspection points", len(d["all_points"])),
                ("Positive rate", d["rates"]["positive"]), ("Negative rate", d["rates"]["negative"]),
                ("Neutral rate", d["rates"]["neutral"]), ("Duration", d["duration"]),
                ("Generated", d["generated"].strftime("%Y-%m-%d %H:%M UTC"))]:
        ws.append(row)
    for c in ws["A"]:
        c.font = Font(bold=True)
    ws2 = wb.create_sheet("Points")
    rows = build_rows(session, nok_only)
    if rows:
        ws2.append(list(rows[0].keys()))
        for c in ws2[1]:
            c.font = Font(bold=True)
        for r in rows:
            ws2.append(list(r.values()))
            res = ws2.cell(row=ws2.max_row, column=5)
            if r["Result"] == "NOK":
                res.fill = PatternFill("solid", fgColor="FDE2E2")
            elif r["Result"] == "OK":
                res.fill = PatternFill("solid", fgColor="DCFCE7")
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
