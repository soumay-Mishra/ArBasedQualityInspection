from datetime import datetime
from pathlib import Path
from typing import Dict, Any, List, Optional
from xml.sax.saxutils import escape

from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepTogether, Image as ReportImage

class InspectionReportGenerator:
    """
    Generates traceable, ISO 17025-aligned industrial PDF inspection reports.
    """
    def __init__(self, output_dir: Path):
        self.output_dir = Path(output_dir)
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def generate_pdf_report(
        self,
        session_data: Dict[str, Any],
        measurements: List[Dict[str, Any]],
        defects: List[Dict[str, Any]],
        filename: str,
        evidence: Optional[List[Dict[str, Any]]] = None
    ) -> str:
        pdf_path = self.output_dir / f"{filename}.pdf"
        doc = SimpleDocTemplate(
            str(pdf_path),
            pagesize=letter,
            rightMargin=36,
            leftMargin=36,
            topMargin=36,
            bottomMargin=36
        )

        styles = getSampleStyleSheet()
        title_style = ParagraphStyle(
            "DocTitle",
            parent=styles["Normal"],
            fontName="Helvetica-Bold",
            fontSize=18,
            leading=22,
            textColor=colors.HexColor("#080D18")
        )
        h2_style = ParagraphStyle(
            "H2",
            parent=styles["Normal"],
            fontName="Helvetica-Bold",
            fontSize=12,
            leading=16,
            textColor=colors.HexColor("#101A2A")
        )
        body_style = ParagraphStyle(
            "Body",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=12,
            textColor=colors.HexColor("#333333")
        )

        story = []

        # 1. Header Banner
        header_table = Table([
            [
                Paragraph("<b>AR VISIONINSPECT PROTOTYPE</b><br/><font size=8 color='#666'>VISUAL INSPECTION REPORT</font>", title_style),
                Paragraph(f"<b>SESSION:</b> {session_data.get('session_uid', 'SESS-001')}<br/><b>DATE:</b> {datetime.utcnow().strftime('%Y-%m-%d %H:%M UTC')}", body_style)
            ]
        ], colWidths=[360, 180])
        header_table.setStyle(TableStyle([
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
            ('LINEBELOW', (0, 0), (-1, -1), 1.5, colors.HexColor("#6C8CFF")),
        ]))
        story.append(header_table)
        story.append(Spacer(1, 10))

        # 2. Overall Inspection Status Banner
        overall_status = session_data.get("overall_decision", "UNCERTAIN")
        if overall_status == "PASS":
            status_bg = colors.HexColor("#27C98A")
            status_text = "OPERATOR DISPOSITION: PASS"
        elif overall_status == "FAIL":
            status_bg = colors.HexColor("#FF5964")
            status_text = "OPERATOR DISPOSITION: FAIL"
        else:
            status_bg = colors.HexColor("#F4B942")
            status_text = "DISPOSITION: NEEDS REVIEW"

        status_table = Table([[Paragraph(f"<font size=11 color='white'><b>{status_text}</b></font>", body_style)]], colWidths=[540])
        status_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), status_bg),
            ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
            ('TOPPADDING', (0, 0), (-1, -1), 6),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ]))
        story.append(status_table)
        story.append(Spacer(1, 12))
        rationale = session_data.get("decision_rationale")
        if rationale:
            story.append(Paragraph(escape(str(rationale)), body_style))
            story.append(Spacer(1, 8))

        # 3. Provenance & Calibration Metadata
        story.append(Paragraph("1. INSPECTION PROVENANCE & CALIBRATION", h2_style))
        story.append(Spacer(1, 4))
        
        meta_data = [
            [
                Paragraph(f"<b>Product Code:</b> {session_data.get('product_code', 'N/A')}", body_style),
                Paragraph(f"<b>Product Name:</b> {session_data.get('product_name', 'N/A')}", body_style),
                Paragraph(f"<b>CAD Revision:</b> {session_data.get('cad_version', '1.0.0')}", body_style)
            ],
            [
                Paragraph(f"<b>Operator:</b> {session_data.get('operator_name', 'N/A')}", body_style),
                Paragraph(f"<b>Device:</b> {session_data.get('device_model', 'Standard AR Terminal')}", body_style),
                Paragraph(f"<b>Registration:</b> {session_data.get('registration_mode', 'MARKERLESS')} ({session_data.get('registration_confidence', 0.95)*100:.1f}%)", body_style)
            ],
            [
                Paragraph(f"<b>Estimated Optical Resolution:</b> {session_data.get('optical_resolution_mm_per_px', 0.0):.4f} mm/px", body_style),
                Paragraph("<b>0.5mm Resolvability:</b> NOT CALIBRATED", body_style),
                Paragraph(f"<b>Intrinsics Calibrated:</b> {'YES' if session_data.get('camera_intrinsics_calibrated', True) else 'NO'}", body_style)
            ]
        ]
        meta_table = Table(meta_data, colWidths=[180, 180, 180])
        meta_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor("#F4F6FB")),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor("#D8E0EE")),
            ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#E5EAF3")),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ]))
        story.append(meta_table)
        story.append(Spacer(1, 12))

        # 4. Dimensional Metrology Table
        story.append(Paragraph("2. DIMENSIONAL RESULTS", h2_style))
        story.append(Spacer(1, 4))

        if measurements:
            meas_rows = [
                ["Feature", "Nominal (mm)", "Actual (mm)", "Dev (mm)", "Tol Limits (mm)", "Uncertainty U", "Decision"]
            ]
            for m in measurements:
                meas_rows.append([
                    Paragraph(escape(m["feature_name"]), body_style),
                    f"{m['nominal_mm']:.3f}",
                    f"{m['actual_mm']:.3f}",
                    f"{m['deviation_mm']:+.3f}",
                    f"[{m['lower_tolerance_mm']:+.2f}, {m['upper_tolerance_mm']:+.2f}]",
                    f"±{m.get('expanded_uncertainty_u_mm', 0.010):.3f}",
                    m["decision"]
                ])

            meas_table = Table(meas_rows, colWidths=[130, 65, 65, 60, 80, 75, 65])
            meas_table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#101A2A")),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                ('ALIGN', (1, 0), (-1, -1), 'CENTER'),
                ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#D8E0EE")),
                ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
                ('FONTSIZE', (0, 0), (-1, -1), 8),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
            ]))
            story.append(meas_table)
        else:
            story.append(Paragraph(
                "No traceable dimensional measurements were produced by this camera-only prototype.",
                body_style
            ))
        story.append(Spacer(1, 12))

        # 5. Surface Defects Table
        story.append(Paragraph("3. AI SURFACE DEFECT DETECTIONS (0.5 MM TARGET THRESHOLD)", h2_style))
        story.append(Spacer(1, 4))

        defect_rows = [
            ["Defect Class", "Length (mm)", "Width (mm)", "Depth (mm)", "Severity", "Target 0.5mm Violation", "Confidence"]
        ]
        if defects:
            for d in defects:
                defect_rows.append([
                    d["defect_class"],
                    f"{d['length_mm']:.2f}",
                    f"{d['width_mm']:.2f}",
                    f"{d['depth_mm']:.2f}" if d.get("depth_mm") is not None else "N/A",
                    d.get("severity", "MAJOR"),
                    "YES (REJECT)" if d.get("is_target_spec_violation") else "NO",
                    f"{d['confidence']*100:.1f}%"
                ])
        else:
            defect_rows.append(["No defect disposition was produced by automated camera screening.", "-", "-", "-", "N/A", "NOT ASSESSED", "N/A"])

        defect_table = Table(defect_rows, colWidths=[100, 65, 65, 65, 75, 105, 65])
        defect_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#101A2A")),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
            ('ALIGN', (1, 0), (-1, -1), 'CENTER'),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#D8E0EE")),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('FONTSIZE', (0, 0), (-1, -1), 8),
            ('TOPPADDING', (0, 0), (-1, -1), 4),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        ]))
        story.append(defect_table)
        story.append(Spacer(1, 16))

        if evidence:
            story.append(Paragraph("4. OPERATOR EVIDENCE & DISPOSITION", h2_style))
            story.append(Spacer(1, 6))
            for item in evidence:
                decision = escape(str(item.get("decision") or "UNSPECIFIED"))
                caption = escape(str(item.get("caption") or "AR inspection capture"))
                timestamp = escape(str(item.get("timestamp") or ""))
                image = ReportImage(str(item["file_path"]), width=520, height=360, kind="proportional")
                story.append(KeepTogether([
                    Paragraph(f"<b>{decision}</b> {caption}<br/><font size=8 color='#666'>{timestamp}</font>", body_style),
                    Spacer(1, 4),
                    image,
                    Spacer(1, 12)
                ]))

        # 5. Operator Sign-off
        sign_block = Table([
            [
                Paragraph("<b>Lead Metrologist / Quality Engineer:</b><br/><br/>_____________________________________<br/>Signature & Stamp", body_style),
                Paragraph(
                    "<b>Prototype notice:</b> Visual evidence and operator disposition only.<br/>"
                    "This report is not a certified metrology result or acceptance certificate.",
                    body_style
                )
            ]
        ], colWidths=[270, 270])
        sign_block.setStyle(TableStyle([
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('LINEABOVE', (0, 0), (-1, -1), 1, colors.HexColor("#AAB6C8")),
            ('TOPPADDING', (0, 0), (-1, -1), 6),
        ]))
        story.append(sign_block)

        doc.build(story)
        return str(pdf_path)
