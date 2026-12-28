import pytest
import numpy as np
from backend.app.spc.spc_engine import SPCEngine

def test_spc_in_control_process():
    # 10 subgroups of size 5 centered around nominal 50.000 mm, std ~ 0.005
    np.random.seed(42)
    subgroups = [
        (50.000 + np.random.normal(0, 0.004, 5)).tolist()
        for _ in range(10)
    ]

    report = SPCEngine.calculate_xbar_r(
        subgroups=subgroups,
        usl=50.050,
        lsl=49.950,
        feature_name="Bore_Dia"
    )

    assert report.chart_type == "X_BAR_R"
    assert report.sample_size == 5
    assert report.subgroup_count == 10
    assert report.limits.ucl > report.limits.cl > report.limits.lcl
    assert report.capability.cpk > 1.33
    assert "CAPABLE" in report.capability.status
    assert len(report.violations) == 0

def test_spc_out_of_control_violation():
    np.random.seed(42)
    subgroups = [
        (50.000 + np.random.normal(0, 0.004, 5)).tolist()
        for _ in range(8)
    ]
    # Add a runaway spike in subgroup 9
    subgroups.append([50.080, 50.085, 50.082, 50.079, 50.081])

    report = SPCEngine.calculate_xbar_r(
        subgroups=subgroups,
        usl=50.050,
        lsl=49.950,
        feature_name="Bore_Dia"
    )

    assert len(report.violations) > 0
    v = report.violations[0]
    assert "Rule 1" in v.rule

def test_spc_predictive_drift_detection():
    # Simulate steady upward tool wear drift (+0.0015 mm per part)
    parts = []
    for i in range(25):
        val = 50.000 + (i * 0.0015) + np.random.normal(0, 0.001)
        parts.append(val)

    # Group into 5 subgroups of 5
    subgroups = [parts[i:i+5] for i in range(0, 25, 5)]

    report = SPCEngine.calculate_xbar_r(
        subgroups=subgroups,
        usl=50.050,
        lsl=49.950,
        feature_name="Shaft_OD"
    )

    assert report.predictive_drift.drift_detected is True
    assert report.predictive_drift.slope_mm_per_part > 0
    assert report.predictive_drift.parts_until_spec_violation is not None
    assert report.predictive_drift.parts_until_spec_violation < 50
    assert "CRITICAL DRIFT ALERT" in report.predictive_drift.forecast_warning
