import unittest
import tempfile
import struct
from pathlib import Path

from backend.app.cad import (
    DimensionOCRExtractor,
    ParametricReconstructor,
    StepGlbExporter,
    CADValidator
)
from backend.app.models.product import FeatureType, VerificationStatus
from backend.app.schemas.cad import ExtractedDimension

class TestCADEngine(unittest.TestCase):
    def setUp(self):
        self.ocr = DimensionOCRExtractor()
        self.reconstructor = ParametricReconstructor()
        self.temp_dir = tempfile.TemporaryDirectory()
        self.exporter = StepGlbExporter(Path(self.temp_dir.name))
        self.validator = CADValidator()

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_dimension_ocr_parsing(self):
        # 1. Bilateral tolerance with diameter
        dim1 = self.ocr.parse_annotation("Ø 50.0 ± 0.05", view="FRONT")
        self.assertIsNotNone(dim1)
        self.assertEqual(dim1.feature_type, FeatureType.DIAMETER)
        self.assertEqual(dim1.nominal_value_mm, 50.0)
        self.assertEqual(dim1.upper_tolerance_mm, 0.05)
        self.assertEqual(dim1.lower_tolerance_mm, -0.05)

        # 2. Unilateral tolerance
        dim2 = self.ocr.parse_annotation("120.0 +0.1 / -0.02", view="TOP")
        self.assertIsNotNone(dim2)
        self.assertEqual(dim2.nominal_value_mm, 120.0)
        self.assertEqual(dim2.upper_tolerance_mm, 0.1)
        self.assertEqual(dim2.lower_tolerance_mm, -0.02)

        # 3. Radius
        dim3 = self.ocr.parse_annotation("R 15.0", view="SIDE")
        self.assertIsNotNone(dim3)
        self.assertEqual(dim3.feature_type, FeatureType.RADIUS)
        self.assertEqual(dim3.nominal_value_mm, 15.0)

    def test_reconstruction_completeness_and_missing_constraints(self):
        # Complete dimensions: Length (120), Height (60), Depth (25), Hole (Ø 30)
        complete_dims = [
            ExtractedDimension(
                feature_name="Dim_Length",
                nominal_value_mm=120.0,
                upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1,
                feature_type=FeatureType.LINEAR,
                view="FRONT",
                raw_ocr_text="120.0",
                confidence=0.98
            ),
            ExtractedDimension(
                feature_name="Dim_Height",
                nominal_value_mm=60.0,
                upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1,
                feature_type=FeatureType.LINEAR,
                view="FRONT",
                raw_ocr_text="60.0",
                confidence=0.98
            ),
            ExtractedDimension(
                feature_name="Dim_Depth",
                nominal_value_mm=25.0,
                upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1,
                feature_type=FeatureType.LINEAR,
                view="SIDE",
                raw_ocr_text="25.0",
                confidence=0.98
            ),
            ExtractedDimension(
                feature_name="Dim_Hole_Dia",
                nominal_value_mm=30.0,
                upper_tolerance_mm=0.05,
                lower_tolerance_mm=-0.05,
                feature_type=FeatureType.DIAMETER,
                view="FRONT",
                raw_ocr_text="Ø 30.0 ± 0.05",
                confidence=0.99
            )
        ]

        result = self.reconstructor.reconstruct_from_views(
            dimensions=complete_dims,
            primitives={},
            drawing_path="mock_drawing.png"
        )
        self.assertTrue(result["is_complete"])
        self.assertEqual(len(result["missing_constraints"]), 0)
        self.assertEqual(result["bounding_box"]["length_x_mm"], 120.0)
        self.assertEqual(result["bounding_box"]["height_y_mm"], 60.0)
        self.assertEqual(result["bounding_box"]["depth_z_mm"], 25.0)
        self.assertGreater(result["mesh"]["vertex_count"], 8)

        # Incomplete dimensions: Only length provided
        incomplete_dims = [complete_dims[0]]
        inc_result = self.reconstructor.reconstruct_from_views(
            dimensions=incomplete_dims,
            primitives={},
            drawing_path="mock_drawing.png"
        )
        self.assertFalse(inc_result["is_complete"])
        self.assertGreater(len(inc_result["missing_constraints"]), 0)

    def test_step_and_glb_export(self):
        dims = [
            ExtractedDimension(
                feature_name="L", nominal_value_mm=80.0, upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1, feature_type=FeatureType.LINEAR, view="FRONT",
                raw_ocr_text="80.0", confidence=0.99
            ),
            ExtractedDimension(
                feature_name="H", nominal_value_mm=40.0, upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1, feature_type=FeatureType.LINEAR, view="FRONT",
                raw_ocr_text="40.0", confidence=0.99
            ),
            ExtractedDimension(
                feature_name="D", nominal_value_mm=20.0, upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1, feature_type=FeatureType.LINEAR, view="SIDE",
                raw_ocr_text="20.0", confidence=0.99
            )
        ]
        result = self.reconstructor.reconstruct_from_views(dims, {}, "drawing.png")
        mesh_data = result["mesh"]

        # 1. Export STEP
        step_path = self.exporter.export_step(mesh_data, "test_part", "PRD-TEST-01")
        self.assertTrue(Path(step_path).exists())
        with open(step_path, "r", encoding="utf-8") as f:
            content = f.read()
            self.assertIn("ISO-10303-21;", content)
            self.assertIn("PRODUCT('PRD-TEST-01'", content)
            self.assertIn("END-ISO-10303-21;", content)

        # 2. Export GLB
        glb_path = self.exporter.export_glb(mesh_data, "test_part")
        self.assertTrue(Path(glb_path).exists())
        with open(glb_path, "rb") as f:
            magic, version, length = struct.unpack("<4sII", f.read(12))
            self.assertEqual(magic, b"glTF")
            self.assertEqual(version, 2)
            self.assertGreater(length, 100)

    def test_cad_validation_report(self):
        dims = [
            ExtractedDimension(
                feature_name="Length", nominal_value_mm=100.0, upper_tolerance_mm=0.05,
                lower_tolerance_mm=-0.05, feature_type=FeatureType.LINEAR, view="FRONT",
                raw_ocr_text="100.0 ± 0.05", confidence=0.99
            )
        ]
        mock_result = {
            "is_complete": True,
            "bounding_box": {"length_x_mm": 100.02, "height_y_mm": 50.0, "depth_z_mm": 20.0},
            "holes": []
        }
        report = self.validator.validate_geometry(mock_result, dims)
        self.assertEqual(report.status, VerificationStatus.VERIFIED)
        self.assertTrue(report.all_tolerances_satisfied)
        self.assertFalse(report.requires_engineer_approval)

if __name__ == "__main__":
    unittest.main()
