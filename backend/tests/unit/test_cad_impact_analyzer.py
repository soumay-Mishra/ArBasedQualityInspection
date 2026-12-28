import pytest
from backend.app.cad.impact_analyzer import CADChangeImpactAnalyzer

def test_cad_impact_analyzer_nominal_and_risk():
    prev_metadata = {
        "version": "1.0.0",
        "bounding_box_mm": [120.0, 80.0, 45.0],
        "features": [
            {"name": "Bore_Diameter", "nominal": 50.0, "upper_tol": 0.05, "lower_tol": -0.05},
            {"name": "Flange_Width", "nominal": 12.0, "upper_tol": 0.1, "lower_tol": -0.1},
            {"name": "Obsolete_Keyway", "nominal": 8.0, "upper_tol": 0.05, "lower_tol": -0.05}
        ]
    }

    new_metadata = {
        "version": "1.1.0",
        "bounding_box_mm": [125.0, 80.0, 45.0], # +5mm on X
        "features": [
            # Bore_Diameter tolerance tightened from 0.10 total to 0.04 total
            {"name": "Bore_Diameter", "nominal": 50.0, "upper_tol": 0.02, "lower_tol": -0.02},
            # Flange_Width nominal changed from 12.0 to 12.8 mm (+0.8mm)
            {"name": "Flange_Width", "nominal": 12.8, "upper_tol": 0.1, "lower_tol": -0.1},
            # Obsolete_Keyway is removed!
            # New cooling hole added
            {"name": "Cooling_Passage_D", "nominal": 4.5, "upper_tol": 0.05, "lower_tol": -0.05}
        ]
    }

    active_plans = [
        {"plan_code": "PLAN-AERO-01", "features": ["Bore_Diameter", "Flange_Width"]},
        {"plan_code": "PLAN-AERO-LEGACY", "features": ["Obsolete_Keyway"]}
    ]

    report = CADChangeImpactAnalyzer.analyze_revisions(
        product_code="PRD-TURB-01",
        product_name="High-Pressure Turbine Impeller",
        prev_cad_metadata=prev_metadata,
        new_cad_metadata=new_metadata,
        active_inspection_plans=active_plans,
        historical_session_count=14
    )

    # 1. Overall risk should be CRITICAL because a feature was removed & large nominal shift
    assert report.overall_risk == "CRITICAL"
    assert report.engineering_approval_required is True

    # 2. Geometric delta
    assert report.geometric_delta.delta_dimensions_mm == [5.0, 0.0, 0.0]
    assert report.geometric_delta.volume_change_percentage > 0

    # 3. Categorized features
    assert "Cooling_Passage_D" in report.added_features
    assert "Obsolete_Keyway" in report.removed_features
    assert "Bore_Diameter" in report.modified_features
    assert "Flange_Width" in report.modified_features

    # 4. Bore tolerance tightened check
    bore_delta = next(f for f in report.feature_deltas if f.feature_name == "Bore_Diameter")
    assert bore_delta.tolerance_tightened is True
    assert bore_delta.new_tolerance_band_mm == 0.04

    # 5. Affected plans
    assert "PLAN-AERO-01" in report.affected_inspection_plans
    assert "PLAN-AERO-LEGACY" in report.affected_inspection_plans
    assert report.historical_sessions_flagged_count == 14
