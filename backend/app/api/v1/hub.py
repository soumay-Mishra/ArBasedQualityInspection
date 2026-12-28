from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from typing import Dict, Any, Optional, List
from backend.app.planning.inspection_planner import IntelligentInspectionPlanner, SamplingPlanType

router = APIRouter(prefix="/hub", tags=["Public Engineering Hub"])

class ToleranceCalcRequest(BaseModel):
    nominal_mm: float
    iso_fit_class: Optional[str] = "H7" # e.g. H7, h6, js6
    custom_upper_mm: Optional[float] = None
    custom_lower_mm: Optional[float] = None

class ToleranceCalcResponse(BaseModel):
    nominal_mm: float
    tolerance_band_mm: float
    upper_limit_mm: float
    lower_limit_mm: float
    tolerance_type: str # BILATERAL, UNILATERAL_UPPER, UNILATERAL_LOWER
    recommended_gage: str
    target_0_5mm_resolvability_ratio: float

class AQLCalcRequest(BaseModel):
    lot_size: int
    sampling_plan: str = "ISO_2859_1_NORMAL"
    aql: float = 1.0

# ISO 286-1 standard tolerance grades (approx for standard engineering spans 30-50mm)
ISO_286_TOLERANCES = {
    "H7": (0.025, 0.000),
    "H8": (0.039, 0.000),
    "h6": (0.000, -0.016),
    "h7": (0.000, -0.025),
    "js6": (0.008, -0.008),
    "k6": (0.018, 0.002),
    "g6": (-0.009, -0.025)
}

@router.post("/tolerance-calculator", response_model=ToleranceCalcResponse)
def calculate_tolerance(req: ToleranceCalcRequest):
    """
    Public Engineering Hub: Calculates ISO 286 limits, tolerance bands,
    and recommended inspection instrumentation capability.
    """
    if req.custom_upper_mm is not None and req.custom_lower_mm is not None:
        utol = req.custom_upper_mm
        ltol = req.custom_lower_mm
    else:
        fit = (req.iso_fit_class or "H7").strip()
        utol, ltol = ISO_286_TOLERANCES.get(fit, (0.025, -0.025))

    band = round(utol - ltol, 4)
    upper_lim = round(req.nominal_mm + utol, 4)
    lower_lim = round(req.nominal_mm + ltol, 4)

    if utol > 0 and ltol < 0:
        t_type = "BILATERAL"
    elif utol > 0 and ltol >= 0:
        t_type = "UNILATERAL_UPPER"
    else:
        t_type = "UNILATERAL_LOWER"

    # Gage R&R 10:1 rule of thumb
    if band <= 0.020:
        gage = "Laser Interferometer / CMM High-Precision Probe"
    elif band <= 0.060:
        gage = "Calibrated Optical AR Point Cloud / Bore Gauge"
    else:
        gage = "Digital Micrometer / Caliper"

    # Ratio of 0.5mm target defect relative to tolerance band
    resolvability_ratio = round(0.5 / max(band, 0.001), 2)

    return ToleranceCalcResponse(
        nominal_mm=req.nominal_mm,
        tolerance_band_mm=band,
        upper_limit_mm=upper_lim,
        lower_limit_mm=lower_lim,
        tolerance_type=t_type,
        recommended_gage=gage,
        target_0_5mm_resolvability_ratio=resolvability_ratio
    )

@router.post("/aql-calculator")
def calculate_aql(req: AQLCalcRequest):
    """
    Public Engineering Hub: Calculates sample size and acceptance/rejection numbers
    under ISO 2859-1 or C=0 standard.
    """
    try:
        plan_enum = SamplingPlanType[req.sampling_plan]
    except KeyError:
        plan_enum = SamplingPlanType.ISO_2859_1_NORMAL

    res = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=req.lot_size,
        plan_type=plan_enum,
        aql=req.aql
    )
    return res
