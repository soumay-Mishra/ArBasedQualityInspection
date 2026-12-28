import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from backend.app.core.database import Base
from backend.app.models.tenant import Tenant, OrganizationSite
from backend.app.models.user import User, UserRole
from backend.app.models.product import Product, CADRevision, InspectionFeature, VerificationStatus, FeatureType
from backend.app.models.inspection import (
    InspectionSession, DefectDetection, DimensionalMeasurement,
    DefectClass, InspectionDecision, RegistrationMode
)
from backend.app.models.qms import (
    NonConformanceReport, CAPA, NCRSeverity, NCRStatus, DispositionType, CAPAType, CAPAStatus
)
from backend.app.models.planning import InspectionPlan, InspectionChecklistItem, PlanStatus, SamplingStandard
from backend.app.models.spc import SPCControlChart, SPCDataPoint, ChartType
from backend.app.models.supplier import Supplier, SupplierLot, SupplierTier, SupplierStatus

def test_enterprise_models_schema():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    session = Session()

    # 1. Tenant & Site
    tenant = Tenant(slug="aero-dyn-01", name="Aerospace Dynamics Global", tier="ENTERPRISE")
    session.add(tenant)
    session.commit()
    assert tenant.id is not None

    site = OrganizationSite(tenant_id=tenant.id, site_code="AUSTIN-PLANT-01", site_name="Austin Advanced Machining")
    session.add(site)
    session.commit()
    assert site.id is not None

    # 2. Enterprise User
    user = User(
        tenant_id=tenant.id,
        username="lead_metrologist",
        email="lead@aerodyn.com",
        hashed_password="hash",
        full_name="Dr. Eleanor Vance",
        role=UserRole.LEAD_METROLOGIST
    )
    session.add(user)
    session.commit()
    assert user.role == UserRole.LEAD_METROLOGIST

    # 3. Product & Feature
    prod = Product(
        tenant_id=tenant.id,
        product_code="PRD-TURB-X",
        name="High-Pressure Turbine Impeller",
        category="Aerospace",
        verification_status=VerificationStatus.VERIFIED
    )
    session.add(prod)
    session.commit()

    feat = InspectionFeature(
        product_id=prod.id,
        feature_name="Bore_Diameter",
        feature_type=FeatureType.DIAMETER,
        nominal_value_mm=50.0,
        upper_tolerance_mm=0.05,
        lower_tolerance_mm=-0.05
    )
    session.add(feat)
    session.commit()

    # 4. QMS: NCR & CAPA
    ncr = NonConformanceReport(
        tenant_id=tenant.id,
        ncr_number="NCR-2026-0001",
        product_id=prod.id,
        title="Excess Bore Runout Detected",
        description="Bore diameter exceeded upper specification limit by +0.072 mm",
        severity=NCRSeverity.CRITICAL,
        status=NCRStatus.OPEN,
        disposition=DispositionType.REWORK,
        five_whys={"why_1": "Tool deflected", "why_2": "Spindle bearing worn"},
        fishbone_factors={"machine": ["Spindle bearing wear"], "method": ["Feed rate 10% high"]},
        created_by="lead_metrologist"
    )
    session.add(ncr)
    session.commit()
    assert ncr.id is not None

    capa = CAPA(
        tenant_id=tenant.id,
        capa_number="CAPA-2026-0001",
        ncr_id=ncr.id,
        capa_type=CAPAType.CORRECTIVE,
        title="Spindle Bearing Replacement & Feed Rate Recalibration",
        action_plan="Replace spindle bearings and calibrate CNC machine 4",
        owner="lead_metrologist"
    )
    session.add(capa)
    session.commit()
    assert capa.id is not None
    assert len(ncr.capas) == 1

    # 5. Planning
    plan = InspectionPlan(
        tenant_id=tenant.id,
        product_id=prod.id,
        plan_code="PLAN-TURB-01",
        title="Turbine Impeller Production Inspection Plan",
        sampling_standard=SamplingStandard.ISO_2859_1_NORMAL,
        created_by="lead_metrologist"
    )
    session.add(plan)
    session.commit()

    item = InspectionChecklistItem(
        plan_id=plan.id,
        feature_id=feat.id,
        step_order=1,
        instruction="Verify bore diameter with optical laser gauge",
        acceptance_criteria="50.00 mm +/- 0.05 mm"
    )
    session.add(item)
    session.commit()
    assert len(plan.items) == 1

    # 6. SPC
    spc_chart = SPCControlChart(
        tenant_id=tenant.id,
        product_id=prod.id,
        feature_id=feat.id,
        chart_type=ChartType.X_BAR_R,
        ucl=50.045,
        lcl=49.955,
        cl=50.000,
        cp=1.67,
        cpk=1.58
    )
    session.add(spc_chart)
    session.commit()

    dp = SPCDataPoint(
        chart_id=spc_chart.id,
        sample_mean=50.012,
        sample_range=0.015,
        sample_std=0.004,
        is_anomaly=False
    )
    session.add(dp)
    session.commit()
    assert len(spc_chart.points) == 1

    # 7. Supplier
    supp = Supplier(
        tenant_id=tenant.id,
        supplier_code="SUP-FORGE-01",
        name="Precision Forgings LLC",
        category="Forgings",
        contact_email="quality@precisionforgings.com",
        tier=SupplierTier.TIER_1,
        status=SupplierStatus.ACTIVE
    )
    session.add(supp)
    session.commit()

    lot = SupplierLot(
        tenant_id=tenant.id,
        supplier_id=supp.id,
        product_id=prod.id,
        lot_number="LOT-2026-FORGE-77",
        lot_size=500,
        sample_size=50,
        accepted_units=50,
        rejected_units=0,
        inspection_decision="ACCEPTED"
    )
    session.add(lot)
    session.commit()
    assert len(supp.lots) == 1
    session.close()
