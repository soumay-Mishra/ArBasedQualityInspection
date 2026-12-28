import base64
import io
import tempfile
import unittest
from pathlib import Path
from fastapi import HTTPException
from fastapi import UploadFile
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from unittest.mock import patch

from backend.app.core.database import Base
from backend.app.models.user import User, UserRole
from backend.app.models.product import Product, InspectionFeature, FeatureType, VerificationStatus
from backend.app.schemas.product import ProductCreate, InspectionFeatureCreate
from backend.app.api.v1.products import create_product, add_inspection_feature, get_product
from backend.app.main import health_check

class TestDirectAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite:///:memory:", echo=False)
        Base.metadata.create_all(bind=cls.engine)
        cls.Session = sessionmaker(bind=cls.engine)

    @classmethod
    def tearDownClass(cls):
        Base.metadata.drop_all(bind=cls.engine)

    def setUp(self):
        self.db = self.Session()

    def tearDown(self):
        self.db.close()

    def test_01_health_check(self):
        h = health_check()
        self.assertEqual(h["status"], "HEALTHY")
        self.assertEqual(h["target_defect_size_mm"], 0.5)

    def test_02_product_lifecycle(self):
        # 1. Create Product
        p_in = ProductCreate(
            product_code="PRD-DISC-002",
            name="Turbine Blisk Hub",
            category="Aero Rotating Parts",
            description="Integral bladed disk in nickel superalloy"
        )
        p = create_product(p_in, db=self.db)
        self.assertEqual(p.product_code, "PRD-DISC-002")

        # 2. Add Inspection Feature
        f_in = InspectionFeatureCreate(
            feature_name="Bore_Inner_Dia",
            feature_type=FeatureType.DIAMETER,
            nominal_value_mm=90.0,
            upper_tolerance_mm=0.04,
            lower_tolerance_mm=-0.04,
            is_critical=True
        )
        f = add_inspection_feature("PRD-DISC-002", f_in, db=self.db)
        self.assertEqual(f.nominal_value_mm, 90.0)

        # 3. Retrieve Product
        retrieved = get_product("PRD-DISC-002", db=self.db)
        self.assertEqual(len(retrieved.inspection_features), 1)

if __name__ == "__main__":
    unittest.main()
