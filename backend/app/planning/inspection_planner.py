from typing import Dict, List, Any, Optional
from pydantic import BaseModel, Field
from datetime import datetime
import enum

class SamplingPlanType(str, enum.Enum):
    ISO_2859_1_NORMAL = "ISO_2859_1_NORMAL"
    ISO_2859_1_TIGHTENED = "ISO_2859_1_TIGHTENED"
    ZERO_ACCEPTANCE_C0 = "ZERO_ACCEPTANCE_C0"
    FULL_100_PERCENT = "FULL_100_PERCENT"

class SamplingResult(BaseModel):
    lot_size: int
    sampling_type: SamplingPlanType
    sample_size: int
    acceptance_number_ac: int
    rejection_number_re: int
    rationale: str

class InspectionPlanItem(BaseModel):
    step_order: int
    feature_name: str
    feature_type: str
    nominal_mm: float
    upper_tolerance_mm: float
    lower_tolerance_mm: float
    required_tool: str
    is_mandatory: bool = True
    instruction: str
    surface_anchor_cad: Optional[List[float]] = None

class GeneratedInspectionPlan(BaseModel):
    plan_code: str
    product_code: str
    revision: str = "A"
    sampling_plan: SamplingResult
    checklist_items: List[InspectionPlanItem]
    status: str = "DRAFT" # DRAFT, PENDING_APPROVAL, APPROVED
    created_at: datetime = Field(default_factory=datetime.utcnow)
    approval_metadata: Optional[Dict[str, Any]] = None

class IntelligentInspectionPlanner:
    """
    Intelligent Inspection Planning Engine.
    Derives step-by-step metrology and visual defect checklists from CAD features
    and computes ISO 2859-1 or C=0 statistical sampling requirements.
    """

    @staticmethod
    def calculate_sampling(
        lot_size: int,
        plan_type: SamplingPlanType = SamplingPlanType.ISO_2859_1_NORMAL,
        aql: float = 1.0
    ) -> SamplingResult:
        if lot_size <= 0:
            raise ValueError("Lot size must be greater than 0")

        if plan_type == SamplingPlanType.FULL_100_PERCENT:
            return SamplingResult(
                lot_size=lot_size,
                sampling_type=plan_type,
                sample_size=lot_size,
                acceptance_number_ac=0,
                rejection_number_re=1,
                rationale="Critical aerospace/medical tier requiring 100% full inspection."
            )

        if plan_type == SamplingPlanType.ZERO_ACCEPTANCE_C0:
            # Squeglia C=0 sampling table approximation
            if lot_size <= 8:
                n = lot_size
            elif lot_size <= 25:
                n = min(lot_size, 5)
            elif lot_size <= 150:
                n = min(lot_size, 13)
            elif lot_size <= 500:
                n = min(lot_size, 29)
            elif lot_size <= 1200:
                n = min(lot_size, 34)
            else:
                n = min(lot_size, 50)
            return SamplingResult(
                lot_size=lot_size,
                sampling_type=plan_type,
                sample_size=n,
                acceptance_number_ac=0,
                rejection_number_re=1,
                rationale=f"Zero-Acceptance (C=0) sampling. Accept lot only if 0 defects in {n} parts."
            )

        # Standard ISO 2859-1 General Inspection Level II (Normal Single Sampling)
        if lot_size <= 8:
            code_letter = "A"
            n = min(lot_size, 2)
        elif lot_size <= 15:
            code_letter = "B"
            n = min(lot_size, 3)
        elif lot_size <= 25:
            code_letter = "C"
            n = min(lot_size, 5)
        elif lot_size <= 50:
            code_letter = "D"
            n = min(lot_size, 8)
        elif lot_size <= 90:
            code_letter = "E"
            n = min(lot_size, 13)
        elif lot_size <= 150:
            code_letter = "F"
            n = min(lot_size, 20)
        elif lot_size <= 280:
            code_letter = "G"
            n = min(lot_size, 32)
        elif lot_size <= 500:
            code_letter = "H"
            n = min(lot_size, 50)
        elif lot_size <= 1200:
            code_letter = "J"
            n = min(lot_size, 80)
        elif lot_size <= 3200:
            code_letter = "K"
            n = min(lot_size, 125)
        else:
            code_letter = "L"
            n = min(lot_size, 200)

        # For AQL 1.0 Level II:
        ac_re_table = {
            "A": (0, 1), "B": (0, 1), "C": (0, 1), "D": (0, 1),
            "E": (0, 1), "F": (0, 1), "G": (1, 2), "H": (1, 2),
            "J": (2, 3), "K": (3, 4), "L": (5, 6)
        }
        ac, re = ac_re_table.get(code_letter, (1, 2))

        if plan_type == SamplingPlanType.ISO_2859_1_TIGHTENED:
            ac = max(0, ac - 1)
            re = ac + 1

        return SamplingResult(
            lot_size=lot_size,
            sampling_type=plan_type,
            sample_size=n,
            acceptance_number_ac=ac,
            rejection_number_re=re,
            rationale=f"ISO 2859-1 Level II (Code {code_letter}), AQL {aql}. Sample {n} parts; Accept <= {ac}, Reject >= {re}."
        )

    @classmethod
    def generate_plan_from_cad(
        cls,
        product_code: str,
        cad_features: List[Dict[str, Any]],
        lot_size: int = 100,
        plan_type: SamplingPlanType = SamplingPlanType.ISO_2859_1_NORMAL
    ) -> GeneratedInspectionPlan:
        sampling = cls.calculate_sampling(lot_size=lot_size, plan_type=plan_type)
        items: List[InspectionPlanItem] = []

        step = 1
        # Step 0: Surface defect visual inspection
        items.append(InspectionPlanItem(
            step_order=step,
            feature_name="SURFACE_INTEGRITY_CHECK",
            feature_type="VISUAL_DEFECT",
            nominal_mm=0.0,
            upper_tolerance_mm=0.5, # target defect max 0.5 mm
            lower_tolerance_mm=0.0,
            required_tool="AR_VisionInspect_AI_Segmentation",
            is_mandatory=True,
            instruction="Execute 360-degree AR scan of all critical surfaces to detect scratches, cracks, or pitting >= 0.5 mm."
        ))

        # Dimensional checkpoints derived from CAD features
        for f in cad_features:
            step += 1
            f_name = f.get("feature_name", f.get("name", f"Feature_{step}"))
            f_type = f.get("feature_type", f.get("type", "LINEAR"))
            nominal = float(f.get("nominal_value_mm", f.get("nominal", 0.0)))
            utol = float(f.get("upper_tolerance_mm", f.get("upper_tol", 0.05)))
            ltol = float(f.get("lower_tolerance_mm", f.get("lower_tol", -0.05)))
            anchor = f.get("cad_anchor_point")

            # Determine appropriate metrology tool based on tolerance tightness
            tol_span = utol - ltol
            if tol_span <= 0.03:
                tool = "High-Precision Laser Micrometer"
            elif tol_span <= 0.1:
                tool = "AR Calibrated Point Cloud Metrology"
            else:
                tool = "Digital Vernier Caliper / AR Optical"

            instr = f"Measure {f_name} ({f_type}). Ensure value is {nominal:.3f} mm [{ltol:+.3f} / {utol:+.3f} mm]."

            items.append(InspectionPlanItem(
                step_order=step,
                feature_name=f_name,
                feature_type=f_type,
                nominal_mm=nominal,
                upper_tolerance_mm=utol,
                lower_tolerance_mm=ltol,
                required_tool=tool,
                is_mandatory=True,
                instruction=instr,
                surface_anchor_cad=anchor
            ))

        plan_code = f"PLAN-{product_code}-REV-A"

        return GeneratedInspectionPlan(
            plan_code=plan_code,
            product_code=product_code,
            revision="A",
            sampling_plan=sampling,
            checklist_items=items,
            status="DRAFT"
        )
