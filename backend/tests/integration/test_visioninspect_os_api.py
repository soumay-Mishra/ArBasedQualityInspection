import pytest
from backend.app.api.v1.hub import calculate_tolerance, ToleranceCalcRequest, calculate_aql, AQLCalcRequest
from backend.app.api.v1.enterprise import (
    analyze_cad_impact, CADImpactRequest,
    generate_inspection_plan, PlanGenerationRequest,
    trigger_ncr, list_ncrs, create_capa, list_capas,
    run_spc_analysis, SPCRequest,
    list_suppliers, evaluate_supplier_lot,
    query_ai_copilot, CopilotQueryRequest,
    get_opcua_telemetry, export_qif
)

def test_hub_tolerance_calculator_api():
    req = ToleranceCalcRequest(nominal_mm=50.0, iso_fit_class="H7")
    resp = calculate_tolerance(req)
    assert resp.nominal_mm == 50.0
    assert resp.tolerance_band_mm > 0
    assert resp.upper_limit_mm > resp.lower_limit_mm
    assert resp.recommended_gage != ""

def test_hub_aql_calculator_api():
    req = AQLCalcRequest(lot_size=500, sampling_plan="ISO_2859_1_NORMAL", aql=1.0)
    resp = calculate_aql(req)
    assert resp.sample_size == 50
    assert resp.acceptance_number_ac == 1
    assert resp.rejection_number_re == 2

def test_enterprise_cad_impact_api():
    req = CADImpactRequest(
        product_code="PRD-TURB-01",
        product_name="Turbine Impeller",
        prev_cad_metadata={"version": "1.0", "bounding_box_mm": [100, 100, 50], "features": [{"name": "F1", "nominal": 10.0}]},
        new_cad_metadata={"version": "1.1", "bounding_box_mm": [100, 100, 52], "features": [{"name": "F1", "nominal": 10.2}, {"name": "F2", "nominal": 5.0}]}
    )
    resp = analyze_cad_impact(req)
    assert resp.product_code == "PRD-TURB-01"
    assert resp.new_version == "1.1"
    assert "F2" in resp.added_features
    assert "F1" in resp.modified_features

def test_enterprise_planning_and_qms_api():
    # 1. Inspection Planning
    plan_req = PlanGenerationRequest(
        product_code="PRD-TURB-01",
        cad_features=[{"name": "Bore_Dia", "nominal": 50.0, "upper_tol": 0.02, "lower_tol": -0.02}],
        lot_size=150
    )
    plan_resp = generate_inspection_plan(plan_req)
    assert plan_resp.plan_code.startswith("PLAN-")
    assert len(plan_resp.checklist_items) >= 2

    # 2. NCR Trigger
    ncr_resp = trigger_ncr({
        "product_code": "PRD-TURB-01",
        "session_uid": "SESS-20261112-9988",
        "failed_measurements": [{"feature_name": "Bore_Dia", "deviation_mm": 0.08, "upper_tolerance_mm": 0.02, "lower_tolerance_mm": -0.02}],
        "detected_defects": [],
        "operator_name": "Operator Alpha"
    })
    assert ncr_resp.ncr_number.startswith("NCR-")
    assert len(list_ncrs()) >= 1

    # 3. CAPA Creation
    capa_resp = create_capa({
        "ncr_number": ncr_resp.ncr_number,
        "title": "Machine Calibration Off-Schedule",
        "action_plan": "Recalibrate axis and check tool holder runout.",
        "owner": "Metrologist Dave"
    })
    assert capa_resp.capa_number.startswith("CAPA-")
    assert len(list_capas()) >= 1

def test_enterprise_spc_and_copilot_api():
    # 1. SPC
    subgroups = [
        [50.01, 50.02, 49.99, 50.00, 50.01],
        [50.02, 50.01, 50.00, 49.98, 50.01],
        [49.99, 50.00, 50.01, 50.02, 50.00]
    ]
    spc_req = SPCRequest(feature_name="Bore_Dia", subgroups=subgroups, usl=50.05, lsl=49.95)
    spc_resp = run_spc_analysis(spc_req)
    assert spc_resp.sample_size == 5
    assert spc_resp.limits.ucl > spc_resp.limits.lcl

    # 2. Copilot Query
    copilot_resp = query_ai_copilot(CopilotQueryRequest(query="What is the open NCR status?"))
    assert copilot_resp.anti_hallucination_verified is True
    assert len(copilot_resp.citations) >= 1

def test_enterprise_connectivity_api():
    telemetry = get_opcua_telemetry("CNC_CELL_04")
    assert len(telemetry) == 4
    assert any(t.name == "SpindleSpeed_RPM" for t in telemetry)

    qif = export_qif("SESS-20261112-01", [{"feature_name": "Bore", "nominal_mm": 50.0, "actual_mm": 50.01, "deviation_mm": 0.01}])
    assert "QIFDocument" in qif
    assert qif["QIFDocument"]["MeasurementResults"]["Count"] == 1
