from typing import List, Dict, Any, Optional, Tuple
import math
import numpy as np
from pydantic import BaseModel, Field

# Standard ASTM / AIAG SPC Constants for Subgroup Sizes n=2 to 10
# (A2, D3, D4, d2)
SPC_FACTORS = {
    2: {"A2": 1.880, "D3": 0.000, "D4": 3.267, "d2": 1.128},
    3: {"A2": 1.023, "D3": 0.000, "D4": 2.574, "d2": 1.693},
    4: {"A2": 0.729, "D3": 0.000, "D4": 2.282, "d2": 2.059},
    5: {"A2": 0.577, "D3": 0.000, "D4": 2.114, "d2": 2.326},
    6: {"A2": 0.483, "D3": 0.000, "D4": 2.004, "d2": 2.534},
    7: {"A2": 0.419, "D3": 0.076, "D4": 1.924, "d2": 2.704},
    8: {"A2": 0.373, "D3": 0.136, "D4": 1.864, "d2": 2.847},
    9: {"A2": 0.337, "D3": 0.184, "D4": 1.816, "d2": 2.970},
    10: {"A2": 0.308, "D3": 0.223, "D4": 1.777, "d2": 3.078},
}

class SPCLimits(BaseModel):
    ucl: float
    lcl: float
    cl: float
    ucl_r: Optional[float] = None
    lcl_r: Optional[float] = None
    cl_r: Optional[float] = None

class ProcessCapability(BaseModel):
    cp: float
    cpk: float
    pp: float
    ppk: float
    sigma_within: float
    sigma_overall: float
    status: str # CAPABLE (Cpk >= 1.33), MARGINAL (1.0 <= Cpk < 1.33), INCAPABLE (Cpk < 1.0)

class SPCViolation(BaseModel):
    subgroup_index: int
    rule: str
    description: str

class PredictiveDriftAlert(BaseModel):
    drift_detected: bool
    slope_mm_per_part: float
    r_squared: float
    parts_until_spec_violation: Optional[int] = None
    forecast_warning: Optional[str] = None

class SPCAnalysisReport(BaseModel):
    feature_name: str
    chart_type: str
    sample_size: int
    subgroup_count: int
    limits: SPCLimits
    capability: ProcessCapability
    subgroup_means: List[float]
    subgroup_ranges: List[float]
    violations: List[SPCViolation]
    predictive_drift: PredictiveDriftAlert

class SPCEngine:
    """
    Industrial Statistical Process Control (SPC) & Predictive Analytics Engine.
    Implements ISO 22514 / AIAG SPC 2nd Ed. formulas and Western Electric rules.
    """

    @classmethod
    def calculate_xbar_r(
        cls,
        subgroups: List[List[float]],
        usl: float,
        lsl: float,
        feature_name: str = "Dimension"
    ) -> SPCAnalysisReport:
        if not subgroups or len(subgroups) < 2:
            raise ValueError("At least 2 subgroups are required for SPC analysis.")

        n = len(subgroups[0])
        if n not in SPC_FACTORS:
            n = 5 # default fallback

        factors = SPC_FACTORS[n]
        means = [float(np.mean(sub)) for sub in subgroups]
        ranges = [float(np.ptp(sub)) for sub in subgroups]

        x_double_bar = float(np.mean(means))
        r_bar = float(np.mean(ranges))

        # Control Limits for X-bar
        ucl_x = x_double_bar + factors["A2"] * r_bar
        lcl_x = x_double_bar - factors["A2"] * r_bar
        cl_x = x_double_bar

        # Control Limits for Range
        ucl_r = factors["D4"] * r_bar
        lcl_r = factors["D3"] * r_bar
        cl_r = r_bar

        limits = SPCLimits(
            ucl=round(ucl_x, 4),
            lcl=round(lcl_x, 4),
            cl=round(cl_x, 4),
            ucl_r=round(ucl_r, 4),
            lcl_r=round(lcl_r, 4),
            cl_r=round(cl_r, 4)
        )

        # Standard deviations
        sigma_within = max(r_bar / factors["d2"], 1e-6)
        all_vals = [val for sub in subgroups for val in sub]
        sigma_overall = max(float(np.std(all_vals, ddof=1)), 1e-6)

        # Capability Indices
        tol_span = usl - lsl
        cp = tol_span / (6.0 * sigma_within)
        cpu = (usl - x_double_bar) / (3.0 * sigma_within)
        cpl = (x_double_bar - lsl) / (3.0 * sigma_within)
        cpk = min(cpu, cpl)

        pp = tol_span / (6.0 * sigma_overall)
        ppu = (usl - x_double_bar) / (3.0 * sigma_overall)
        ppl = (x_double_bar - lsl) / (3.0 * sigma_overall)
        ppk = min(ppu, ppl)

        if cpk >= 1.33:
            cap_status = "CAPABLE (Production Ready)"
        elif cpk >= 1.0:
            cap_status = "MARGINAL (Close Monitoring Required)"
        else:
            cap_status = "INCAPABLE (Process Optimization Mandatory)"

        capability = ProcessCapability(
            cp=round(cp, 3),
            cpk=round(cpk, 3),
            pp=round(pp, 3),
            ppk=round(ppk, 3),
            sigma_within=round(sigma_within, 5),
            sigma_overall=round(sigma_overall, 5),
            status=cap_status
        )

        # Check Western Electric / Nelson Rules
        violations: List[SPCViolation] = []
        for i, m in enumerate(means):
            # Rule 1: Point beyond 3-sigma control limits
            if m > ucl_x or m < lcl_x:
                violations.append(SPCViolation(
                    subgroup_index=i,
                    rule="Rule 1 (Beyond Control Limits)",
                    description=f"Subgroup {i+1} mean ({m:.4f}) is outside control limits [{lcl_x:.4f}, {ucl_x:.4f}]."
                ))

        # Rule 2: 7 consecutive points on one side of center line
        side = None
        consecutive = 0
        for i, m in enumerate(means):
            curr_side = 1 if m > cl_x else -1
            if curr_side == side:
                consecutive += 1
            else:
                side = curr_side
                consecutive = 1
            if consecutive >= 7:
                violations.append(SPCViolation(
                    subgroup_index=i,
                    rule="Rule 2 (Process Shift)",
                    description=f"Subgroup {i+1}: 7 consecutive points on {'upper' if side == 1 else 'lower'} side of centerline."
                ))

        # Predictive Drift Analysis (Linear Regression over all parts)
        x_indices = np.arange(len(all_vals))
        y_vals = np.array(all_vals)
        if len(x_indices) >= 5:
            poly = np.polyfit(x_indices, y_vals, 1)
            slope = float(poly[0])
            intercept = float(poly[1])
            y_pred = slope * x_indices + intercept
            ss_tot = np.sum((y_vals - np.mean(y_vals)) ** 2)
            ss_res = np.sum((y_vals - y_pred) ** 2)
            r2 = float(1.0 - (ss_res / max(ss_tot, 1e-6)))

            drift_detected = abs(slope) > 0.0001 and r2 > 0.3
            parts_left = None
            warning = None

            if drift_detected:
                target_limit = usl if slope > 0 else lsl
                parts_to_limit = (target_limit - y_vals[-1]) / slope
                if parts_to_limit > 0:
                    parts_left = int(math.floor(parts_to_limit))
                    if parts_left <= 50:
                        warning = (
                            f"CRITICAL DRIFT ALERT: Process trend ({slope:+.5f} mm/part, R²={r2:.2f}) "
                            f"will exceed {'USL' if slope > 0 else 'LSL'} in approximately {parts_left} cycles. "
                            "Recommend tool wear inspection."
                        )
                    else:
                        warning = f"Moderate drift detected: {slope:+.5f} mm/part (projected {parts_left} cycles to limit)."
        else:
            slope = 0.0
            r2 = 0.0
            drift_detected = False
            parts_left = None
            warning = None

        drift = PredictiveDriftAlert(
            drift_detected=drift_detected,
            slope_mm_per_part=round(slope, 6),
            r_squared=round(r2, 3),
            parts_until_spec_violation=parts_left,
            forecast_warning=warning
        )

        return SPCAnalysisReport(
            feature_name=feature_name,
            chart_type="X_BAR_R",
            sample_size=n,
            subgroup_count=len(subgroups),
            limits=limits,
            capability=capability,
            subgroup_means=[round(m, 4) for m in means],
            subgroup_ranges=[round(r, 4) for r in ranges],
            violations=violations,
            predictive_drift=drift
        )
