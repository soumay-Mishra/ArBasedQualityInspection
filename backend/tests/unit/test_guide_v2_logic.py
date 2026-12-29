from decimal import Decimal as D
import numpy as np
from backend.app.metrology.rule import decide, disposition, feature, project


def test_decide_interval_classification():
    limits = (D("20.49"), D("20.84"))
    assert decide(D("20.66"), D("0.10"), limits) == "PASS"
    assert decide(D("20.79"), D("0.12"), limits) == "REVIEW"  # 20.79 + 0.12 = 20.91 > 20.84
    assert decide(D("21.10"), D("0.10"), limits) == "FAIL"


def test_duplicate_reading_regression_stays_review():
    rows = [(D("20.79"), D("0.12"), True)] * 16
    limits = (D("20.49"), D("20.84"))
    res = feature(rows, limits, True, True)
    assert res["decision"] == "REVIEW"


def test_required_method_disposition():
    gauge = ("clip7", "rev1", "D15", "gauge")
    camera = ("clip7", "rev1", "D15", "camera")
    assert disposition([gauge], {camera: "PASS"}) == "INCOMPLETE"
    assert disposition([gauge, camera], {gauge: "PASS", camera: "PASS"}) == "AWAITING_APPROVAL"
    assert disposition([gauge], {gauge: "FAIL"}, holds=["hold1"]) == "HOLD"
    assert disposition([], {}) == "INCOMPLETE"
    # Order-independent FAIL -> HOLD even when REVIEW or missing checks exist
    assert disposition([gauge, camera], {gauge: "REVIEW", camera: "FAIL"}) == "HOLD"
    assert disposition([gauge, camera], {camera: "FAIL", gauge: "REVIEW"}) == "HOLD"
    assert disposition([gauge, camera], {camera: "FAIL"}) == "HOLD"


def test_q04_zero_and_nan_uncertainty_refused():
    limits = (D("20.49"), D("20.84"))
    assert decide(D("20.64"), D("0"), limits) == "HOLD"
    assert decide(D("20.64"), D("NaN"), limits) == "HOLD"
    assert decide(D("20.64"), D("0.05"), (D("20.84"), D("20.49"))) == "HOLD"


def test_q01_q02_aggregate_keyframes_no_sqrt_n_shrink_and_screening_gate():
    from backend.app.metrology.twin_measurement import aggregate_keyframes
    feat = {"id": "D-15", "name": "Bar dia", "type": "diameter", "nominal_mm": 20.665, "tol_upper_mm": 0.175, "tol_lower_mm": -0.175, "tol_source": "RDSO", "measure": {"method": "diameter"}}
    obs = [{"feature_id": "D-15", "actual_mm": 20.79, "expanded_uncertainty_u_mm": 0.12, "stations": 10}] * 16
    res_cal = aggregate_keyframes(obs, feat, verified=True, approved=True)
    assert res_cal["expanded_uncertainty_u_mm"] == 0.12
    assert res_cal["decision"] == "UNCERTAIN"
    res_scr = aggregate_keyframes([{"feature_id": "D-15", "actual_mm": 20.66, "expanded_uncertainty_u_mm": 0.05, "stations": 10}], feat, verified=False, approved=True)
    assert res_scr["decision"] == "UNCERTAIN"


def test_known_point_projection_reference():
    K = np.array([[1000.0, 0.0, 320.0], [0.0, 1000.0, 240.0], [0.0, 0.0, 1.0]])
    T = np.eye(4, dtype=np.float64)
    T[2, 3] = 500.0
    uv = project(K, T, np.array([[10.0, 5.0, 0.0]]))
    assert np.allclose(uv[0], [340.0, 250.0], atol=1e-6)


def test_guide_v4_table():
    limits = (D("20.49"), D("20.84"))
    assert decide(D("20.64"), D("0.06"), limits) == "PASS"
    assert decide(D("20.80"), D("0.08"), limits) == "REVIEW"
    assert decide(D("20.95"), D("0.06"), limits) == "FAIL"
    assert feature([], limits, True, True)["decision"] == "UNMEASURED"
