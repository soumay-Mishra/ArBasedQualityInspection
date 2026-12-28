from typing import Dict, Any, List
from backend.app.models.inspection import InspectionDecision

class ToleranceEvaluator:
    """
    Implements ISO 14253-1 / ASME B89.7.3.1 Guard-Banded Decision Rules:
    Evaluates measured geometric dimensions against nominals and tolerances,
    factoring in expanded measurement uncertainty U = k * u_c (k=2).
    """
    def __init__(self, coverage_factor_k: float = 2.0):
        self.k = coverage_factor_k

    def evaluate_feature(
        self,
        feature_name: str,
        feature_type: str,
        nominal_mm: float,
        actual_mm: float,
        upper_tolerance_mm: float,
        lower_tolerance_mm: float,
        combined_std_uncertainty_mm: float = 0.005,
        registration_fitness: float = 0.95
    ) -> Dict[str, Any]:
        """
        Evaluates conformance according to ISO 14253-1:
        - Expanded uncertainty: U = k * u_c
        - PASS: (Actual - U >= LSL) and (Actual + U <= USL)
        - FAIL: (Actual + U < LSL) or (Actual - U > USL)
        - UNCERTAIN: Interval spans tolerance limit or registration fitness < 0.80
        """
        deviation_mm = actual_mm - nominal_mm
        usl = nominal_mm + upper_tolerance_mm
        lsl = nominal_mm + lower_tolerance_mm
        
        expanded_uncertainty = self.k * combined_std_uncertainty_mm

        # Interval bounds
        meas_lower = actual_mm - expanded_uncertainty
        meas_upper = actual_mm + expanded_uncertainty

        # Check registration quality gate first
        if registration_fitness < 0.80:
            decision = InspectionDecision.UNCERTAIN
            rationale = (
                f"Registration fitness ({registration_fitness:.2f}) below confidence threshold (0.80). "
                f"Dimensional accuracy cannot be certified."
            )
        elif (meas_lower >= lsl) and (meas_upper <= usl):
            decision = InspectionDecision.PASS
            rationale = (
                f"Measurement {actual_mm:.4f} mm with expanded uncertainty ±{expanded_uncertainty:.4f} mm "
                f"satisfies tolerance interval [{lsl:.4f}, {usl:.4f}] mm with 95% confidence."
            )
        elif (meas_upper < lsl) or (meas_lower > usl):
            decision = InspectionDecision.FAIL
            out_by = (meas_lower - usl) if meas_lower > usl else (lsl - meas_upper)
            rationale = (
                f"Measurement {actual_mm:.4f} mm exceeds tolerance limits [{lsl:.4f}, {usl:.4f}] mm "
                f"by {out_by:.4f} mm factoring uncertainty."
            )
        else:
            decision = InspectionDecision.UNCERTAIN
            rationale = (
                f"Measurement confidence interval [{meas_lower:.4f}, {meas_upper:.4f}] mm overlaps specification boundary. "
                f"Result is UNCERTAIN per ISO 14253-1 guard-band rules."
            )

        return {
            "feature_name": feature_name,
            "feature_type": feature_type,
            "nominal_mm": round(nominal_mm, 4),
            "actual_mm": round(actual_mm, 4),
            "deviation_mm": round(deviation_mm, 4),
            "upper_tolerance_mm": round(upper_tolerance_mm, 4),
            "lower_tolerance_mm": round(lower_tolerance_mm, 4),
            "expanded_uncertainty_u_mm": round(expanded_uncertainty, 4),
            "coverage_factor_k": self.k,
            "decision": decision,
            "rationale": rationale
        }
