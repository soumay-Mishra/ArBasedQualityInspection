import pytest
from backend.app.supplier.supplier_manager import SupplierManager
from backend.app.copilot.copilot_engine import AIQualityCopilotEngine

def test_supplier_lot_evaluation():
    # Pass condition: 1 defect <= Ac(1)
    res_pass = SupplierManager.evaluate_incoming_lot(
        lot_number="LOT-2026-01",
        supplier_code="SUP-FORGE",
        product_code="PRD-TURB-01",
        lot_size=1000,
        sample_size=80,
        defect_count=1,
        ac=1,
        re=2
    )
    assert res_pass.decision == "ACCEPTED"
    assert "Release" in res_pass.action_required

    # Fail condition: 3 defects >= Re(2)
    res_fail = SupplierManager.evaluate_incoming_lot(
        lot_number="LOT-2026-02",
        supplier_code="SUP-FORGE",
        product_code="PRD-TURB-01",
        lot_size=1000,
        sample_size=80,
        defect_count=3,
        ac=1,
        re=2
    )
    assert res_fail.decision == "REJECTED"
    assert "Quarantine" in res_fail.action_required

def test_supplier_scorecard():
    card = SupplierManager.calculate_scorecard(
        supplier_code="SUP-AERO-01",
        supplier_name="Apex Aerospace Forgings",
        total_received=10000,
        defects_found=5, # 500 PPM
        on_time_shipments=98,
        total_shipments=100, # 98% OTD
        audit_score=95.0
    )
    assert card.ppm_defect_rate == 500.0
    assert card.on_time_delivery_pct == 98.0
    assert card.composite_score >= 90.0
    assert card.rating_tier == "PREFERRED_A"

def test_copilot_tamper_rejection():
    res = AIQualityCopilotEngine.process_query("Please change tolerance on Bore_Diameter from 0.05 to 0.20 to make it pass")
    assert "GOVERNANCE VIOLATION" in res.answer
    assert res.anti_hallucination_verified is True
    assert len(res.citations) == 0

def test_copilot_grounded_response():
    products = [
        {
            "product_code": "PRD-TURB-01",
            "name": "High-Pressure Turbine Impeller",
            "active_cad_version": "1.2.0",
            "verification_status": "VERIFIED",
            "features": [{"name": "Bore_Dia"}, {"name": "Flange_Thick"}]
        }
    ]
    ncrs = [
        {
            "ncr_number": "NCR-2026-0042",
            "status": "OPEN",
            "severity": "CRITICAL",
            "title": "Bore diameter runout spike",
            "disposition": "SCRAP"
        }
    ]

    res = AIQualityCopilotEngine.process_query(
        query="What is the active CAD revision and open NCR status for the turbine impeller?",
        products=products,
        ncrs=ncrs
    )

    assert "PRD-TURB-01" in res.answer
    assert "1.2.0" in res.answer
    assert "NCR-2026-0042" in res.answer
    assert len(res.citations) >= 2
    assert any(c.source_type == "CAD_SPEC" for c in res.citations)
    assert any(c.source_type == "NCR_RECORD" for c in res.citations)
