import unittest
from backend.app.models.product import VerificationStatus, FeatureType
from backend.app.models.inspection import DefectClass, InspectionDecision, RegistrationMode
from backend.app.schemas import (
    ProductCreate,
    InspectionFeatureCreate,
    InspectionSessionCreate,
    DefectDetectionCreate,
    DimensionalMeasurementCreate,
    CADReconstructionProposal,
    ExtractedDimension
)

class TestSchemas(unittest.TestCase):
    def test_product_and_feature_schema(self):
        prod = ProductCreate(
            product_code="PRD-VLV-200",
            name="Cryogenic Valve Housing",
            category="Pressure Systems"
        )
        self.assertEqual(prod.product_code, "PRD-VLV-200")

        feat = InspectionFeatureCreate(
            feature_name="Throat_Diameter",
            feature_type=FeatureType.DIAMETER,
            nominal_value_mm=85.0,
            upper_tolerance_mm=0.03,
            lower_tolerance_mm=-0.03,
            is_critical=True
        )
        self.assertEqual(feat.nominal_value_mm, 85.0)

    def test_inspection_session_schema(self):
        sess = InspectionSessionCreate(
            product_code="PRD-VLV-200",
            operator_name="Inspector Dave",
            registration_mode=RegistrationMode.MARKER_ARUCO,
            registration_confidence=0.98,
            optical_resolution_mm_per_px=0.075
        )
        self.assertEqual(sess.registration_confidence, 0.98)

    def test_cad_proposal_schema(self):
        dim = ExtractedDimension(
            feature_name="Base_Width",
            nominal_value_mm=100.0,
            upper_tolerance_mm=0.1,
            lower_tolerance_mm=-0.1,
            feature_type=FeatureType.LINEAR,
            view="FRONT",
            raw_ocr_text="100.0 +/- 0.1",
            confidence=0.99
        )
        proposal = CADReconstructionProposal(
            proposal_uid="PROP-9912",
            source_drawing_path="storage/drawings/dwg_01.png",
            extracted_views=["FRONT", "TOP", "SIDE"],
            detected_primitives_count=42,
            extracted_dimensions=[dim],
            missing_constraints=[],
            is_complete=True,
            reconstruction_confidence=0.95,
            verification_status=VerificationStatus.UNVERIFIED
        )
        self.assertTrue(proposal.is_complete)
        self.assertEqual(len(proposal.extracted_dimensions), 1)

if __name__ == "__main__":
    unittest.main()
