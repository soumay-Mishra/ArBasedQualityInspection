import unittest
import tempfile
import base64
from pathlib import Path
from backend.app.reporting import InspectionReportGenerator

class TestReportingEngine(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.generator = InspectionReportGenerator(Path(self.temp_dir.name))

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_pdf_report_generation(self):
        session_data = {
            "session_uid": "SESS-20261112-9842",
            "product_code": "PRD-AERO-701",
            "product_name": "Titanium Compressor Disc",
            "cad_version": "2.1.0",
            "operator_name": "Elena Rostova",
            "device_model": "Galaxy Tab S9 Active",
            "registration_mode": "MARKERLESS_CAD_EDGE",
            "registration_confidence": 0.985,
            "optical_resolution_mm_per_px": 0.065,
            "resolves_target_defect_0_5mm": True,
            "camera_intrinsics_calibrated": True,
            "overall_decision": "PASS"
        }

        measurements = [
            {
                "feature_name": "Outer_Bore_Dia",
                "nominal_mm": 125.0,
                "actual_mm": 125.015,
                "deviation_mm": 0.015,
                "upper_tolerance_mm": 0.05,
                "lower_tolerance_mm": -0.05,
                "expanded_uncertainty_u_mm": 0.008,
                "decision": "PASS"
            },
            {
                "feature_name": "Flange_Thickness",
                "nominal_mm": 18.0,
                "actual_mm": 17.985,
                "deviation_mm": -0.015,
                "upper_tolerance_mm": 0.05,
                "lower_tolerance_mm": -0.05,
                "expanded_uncertainty_u_mm": 0.008,
                "decision": "PASS"
            }
        ]

        defects = [
            {
                "defect_class": "SCRATCH",
                "length_mm": 0.85,
                "width_mm": 0.22,
                "depth_mm": 0.04,
                "severity": "MINOR",
                "is_target_spec_violation": False,
                "confidence": 0.94
            }
        ]
        evidence_path = Path(self.temp_dir.name) / "evidence.png"
        evidence_path.write_bytes(base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII="
        ))

        pdf_path = self.generator.generate_pdf_report(
            session_data=session_data,
            measurements=measurements,
            defects=defects,
            filename="inspection_report_aero701",
            evidence=[{
                "file_path": str(evidence_path),
                "caption": "Operator inspection note",
                "decision": "FAIL",
                "timestamp": "2026-03-19 10:00 UTC"
            }]
        )

        p = Path(pdf_path)
        self.assertTrue(p.exists())
        self.assertGreater(p.stat().st_size, 1000)

        # Check PDF header magic bytes
        with open(pdf_path, "rb") as f:
            header = f.read(5)
            self.assertEqual(header, b"%PDF-")

if __name__ == "__main__":
    unittest.main()
