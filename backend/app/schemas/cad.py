from typing import Optional, List, Dict, Any
from pydantic import BaseModel, ConfigDict
from backend.app.models.product import VerificationStatus, FeatureType

class ExtractedPrimitive(BaseModel):
    primitive_type: str # LINE, CIRCLE, ARC, RECTANGLE, CONTOUR
    view: str # FRONT, TOP, SIDE, ISOMETRIC
    coordinates: List[float]
    radius_or_length: Optional[float] = None
    confidence: float

class ExtractedDimension(BaseModel):
    feature_name: str
    nominal_value_mm: float
    upper_tolerance_mm: float
    lower_tolerance_mm: float
    feature_type: FeatureType
    view: str
    raw_ocr_text: str
    confidence: float
    is_ambiguous: bool = False
    ambiguity_reason: Optional[str] = None

class CADReconstructionProposal(BaseModel):
    proposal_uid: str
    source_drawing_path: str
    extracted_views: List[str] # ["FRONT", "TOP", "SIDE"]
    detected_primitives_count: int
    extracted_dimensions: List[ExtractedDimension]
    missing_constraints: List[str]
    is_complete: bool
    reconstruction_confidence: float
    proposed_step_path: Optional[str] = None
    proposed_glb_path: Optional[str] = None
    verification_status: VerificationStatus

class ManualConstraintCorrection(BaseModel):
    feature_index: int
    corrected_nominal_mm: float
    corrected_upper_tolerance_mm: float
    corrected_lower_tolerance_mm: float
    engineer_notes: str

class ValidationCheck(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    
    check_name: str
    nominal_expected_mm: float
    model_measured_mm: float
    discrepancy_mm: float
    is_within_tolerance: bool

class CADValidationReport(BaseModel):
    status: VerificationStatus
    checks: List[ValidationCheck]
    all_tolerances_satisfied: bool
    requires_engineer_approval: bool
    summary_message: str
