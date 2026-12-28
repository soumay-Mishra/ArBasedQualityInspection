import pytest
from backend.app.planning.inspection_planner import (
    IntelligentInspectionPlanner,
    SamplingPlanType
)

def test_sampling_calculations():
    # 1. ISO 2859-1 Normal Single Sampling
    res_normal = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=100,
        plan_type=SamplingPlanType.ISO_2859_1_NORMAL,
        aql=1.0
    )
    assert res_normal.sample_size == 20
    assert res_normal.acceptance_number_ac == 0
    assert res_normal.rejection_number_re == 1

    # 2. ISO 2859-1 Large Lot
    res_large = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=1000,
        plan_type=SamplingPlanType.ISO_2859_1_NORMAL,
        aql=1.0
    )
    assert res_large.sample_size == 80
    assert res_large.acceptance_number_ac == 2
    assert res_large.rejection_number_re == 3

    # 3. Zero-Acceptance C=0
    res_c0 = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=200,
        plan_type=SamplingPlanType.ZERO_ACCEPTANCE_C0
    )
    assert res_c0.acceptance_number_ac == 0
    assert res_c0.rejection_number_re == 1

    # 4. 100% full inspection
    res_100 = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=45,
        plan_type=SamplingPlanType.FULL_100_PERCENT
    )
    assert res_100.sample_size == 45
    assert res_100.acceptance_number_ac == 0

    # 5. Invalid lot size
    with pytest.raises(ValueError):
        IntelligentInspectionPlanner.calculate_sampling(0)

def test_generate_plan_from_cad():
    cad_features = [
        {
            "feature_name": "Outer_Bore_Dia",
            "feature_type": "DIAMETER",
            "nominal_value_mm": 50.000,
            "upper_tolerance_mm": 0.015,
            "lower_tolerance_mm": -0.015,
            "cad_anchor_point": [0.0, 0.0, 10.0]
        },
        {
            "feature_name": "Flange_Thickness",
            "feature_type": "LINEAR",
            "nominal_value_mm": 12.500,
            "upper_tolerance_mm": 0.080,
            "lower_tolerance_mm": -0.080,
            "cad_anchor_point": [25.0, 0.0, 5.0]
        }
    ]

    plan = IntelligentInspectionPlanner.generate_plan_from_cad(
        product_code="PRD-VALVE-01",
        cad_features=cad_features,
        lot_size=250,
        plan_type=SamplingPlanType.ISO_2859_1_NORMAL
    )

    assert plan.plan_code == "PLAN-PRD-VALVE-01-REV-A"
    assert plan.status == "DRAFT"
    # 1 visual inspection + 2 dimensional features = 3 steps
    assert len(plan.checklist_items) == 3

    # Step 1 must be visual surface check
    assert plan.checklist_items[0].feature_name == "SURFACE_INTEGRITY_CHECK"
    assert plan.checklist_items[0].is_mandatory is True

    # Check tight tolerance feature received laser/high-precision tool
    bore_item = plan.checklist_items[1]
    assert bore_item.feature_name == "Outer_Bore_Dia"
    assert "Laser" in bore_item.required_tool or "Precision" in bore_item.required_tool
