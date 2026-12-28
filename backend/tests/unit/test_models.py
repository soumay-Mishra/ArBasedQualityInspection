import unittest
import os
import tempfile
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.database import Base
from backend.app.models.user import User, UserRole
from backend.app.models.product import Product, VerificationStatus, FeatureType, InspectionFeature
from backend.app.models.inspection import (
    InspectionSession,
    DefectDetection,
    DimensionalMeasurement,
    DefectClass,
    InspectionDecision,
    RegistrationMode
)

class TestDatabaseModels(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:", echo=False)
        Base.metadata.create_all(bind=self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.db = self.Session()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(bind=self.engine)

    def test_user_creation(self):
        user = User(
            username="metrologist_01",
            email="lead@visioninspect.ai",
            hashed_password="hashed_pw_dummy",
            full_name="Lead Metrologist",
            role=UserRole.METROLOGIST
        )
        self.db.add(user)
        self.db.commit()
        retrieved = self.db.query(User).filter_by(username="metrologist_01").first()
        self.assertIsNotNone(retrieved)
        self.assertEqual(retrieved.role, UserRole.METROLOGIST)

    def test_product_and_features_cascade(self):
        product = Product(
            product_code="PRD-FLANGE-100",
            name="Aero Precision Flange",
            category="Aerospace",
            verification_status=VerificationStatus.VERIFIED
        )
        self.db.add(product)
        self.db.commit()

        feature = InspectionFeature(
            product_id=product.id,
            feature_name="Pitch_Circle_Dia",
            feature_type=FeatureType.DIAMETER,
            nominal_value_mm=120.0,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            cad_datum="Datum [A]"
        )
        self.db.add(feature)
        self.db.commit()

        retrieved_prod = self.db.query(Product).filter_by(product_code="PRD-FLANGE-100").first()
        self.assertEqual(len(retrieved_prod.inspection_features), 1)
        self.assertEqual(retrieved_prod.inspection_features[0].nominal_value_mm, 120.0)

    def test_inspection_session_and_measurements(self):
        product = Product(
            product_code="PRD-BLOCK-50",
            name="Datum Test Block",
            category="Metrology Tooling",
            verification_status=VerificationStatus.VERIFIED
        )
        self.db.add(product)
        self.db.commit()

        session = InspectionSession(
            session_uid="SESS-20261112-001",
            product_id=product.id,
            operator_name="Operator Sarah",
            device_model="Pixel 8 Pro",
            registration_mode=RegistrationMode.MARKERLESS_CAD_EDGE,
            registration_confidence=0.96,
            optical_resolution_mm_per_px=0.065,
            resolves_target_defect_0_5mm=True,
            overall_decision=InspectionDecision.PASS
        )
        self.db.add(session)
        self.db.commit()

        measurement = DimensionalMeasurement(
            session_id=session.id,
            feature_name="Height_Step",
            feature_type="LINEAR",
            nominal_mm=50.0,
            actual_mm=50.012,
            deviation_mm=0.012,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            expanded_uncertainty_u_mm=0.008,
            decision=InspectionDecision.PASS
        )
        self.db.add(measurement)

        defect = DefectDetection(
            session_id=session.id,
            defect_class=DefectClass.SCRATCH,
            confidence=0.94,
            length_mm=1.2,
            width_mm=0.55,
            is_target_spec_violation=True,
            severity="CRITICAL"
        )
        self.db.add(defect)
        self.db.commit()

        retrieved_sess = self.db.query(InspectionSession).filter_by(session_uid="SESS-20261112-001").first()
        self.assertEqual(len(retrieved_sess.measurements), 1)
        self.assertEqual(len(retrieved_sess.defects), 1)
        self.assertEqual(retrieved_sess.defects[0].defect_class, DefectClass.SCRATCH)

if __name__ == "__main__":
    unittest.main()
