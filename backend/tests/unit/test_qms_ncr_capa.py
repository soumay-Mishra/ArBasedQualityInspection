import pytest
from backend.app.qms.ncr_capa_manager import QMSManager

def test_auto_trigger_ncr_critical_crack():
    detected_defects = [
        {"defect_class": "CRACK", "length_mm": 1.25, "width_mm": 0.08}
    ]
    failed_measurements = [
        {
            "feature_name": "Bore_Dia",
            "nominal_mm": 50.0,
            "actual_mm": 50.150,
            "deviation_mm": 0.150,
            "upper_tolerance_mm": 0.030,
            "lower_tolerance_mm": -0.030
        }
    ]

    ncr = QMSManager.auto_trigger_ncr_from_inspection(
        product_code="PRD-TURB-01",
        session_uid="SESS-20261112-9901",
        failed_measurements=failed_measurements,
        detected_defects=detected_defects,
        operator_name="John Doe"
    )

    assert ncr.severity == "CRITICAL"
    assert ncr.disposition == "SCRAP"
    assert ncr.ncr_number.startswith("NCR-")
    assert "Quarantine" in ncr.containment_action
    assert ncr.root_cause is not None
    assert "why_1" in ncr.root_cause.five_whys
    assert "machine" in ncr.root_cause.fishbone_factors

def test_auto_trigger_ncr_major_rework():
    detected_defects = []
    failed_measurements = [
        {
            "feature_name": "Flange_Thickness",
            "nominal_mm": 12.0,
            "actual_mm": 12.06,
            "deviation_mm": 0.06, # Out of +/-0.05 tol, but within 2x band
            "upper_tolerance_mm": 0.05,
            "lower_tolerance_mm": -0.05
        }
    ]

    ncr = QMSManager.auto_trigger_ncr_from_inspection(
        product_code="PRD-FLANGE-X",
        session_uid="SESS-20261112-9902",
        failed_measurements=failed_measurements,
        detected_defects=detected_defects,
        operator_name="Jane Smith"
    )

    assert ncr.severity == "MAJOR"
    assert ncr.disposition == "REWORK"
    assert "rework" in ncr.containment_action.lower()

def test_create_capa_linked_to_ncr():
    capa = QMSManager.create_capa(
        ncr_number="NCR-20261112-0042",
        title="Spindle Regrind & Automated Tool Wear Compensation",
        action_plan="Install Marposs in-process acoustic tool wear sensor and regrind main spindle.",
        owner="lead_metrologist",
        root_cause_summary="Bearing wear causing dynamic chatter at > 8000 RPM."
    )

    assert capa.capa_number.startswith("CAPA-")
    assert capa.ncr_number == "NCR-20261112-0042"
    assert capa.status == "IN_PROGRESS"
    assert capa.capa_type == "CORRECTIVE"
