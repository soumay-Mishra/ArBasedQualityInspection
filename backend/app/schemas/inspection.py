from datetime import datetime
from typing import Optional, List, Any
from pydantic import BaseModel
from backend.app.models.inspection import (
    DefectClass,
    InspectionDecision,
    RegistrationMode
)

class DefectDetectionBase(BaseModel):
    defect_class: DefectClass
    confidence: float
    length_mm: float
    width_mm: float
    depth_mm: Optional[float] = None
    is_target_spec_violation: bool = False
    pixel_polygon: Optional[List[List[float]]] = None
    camera_coords_3d: Optional[List[float]] = None
    cad_surface_coords_3d: Optional[List[float]] = None
    cad_surface_name: Optional[str] = None
    evidence_image_path: Optional[str] = None
    severity: str = "CRITICAL"

class DefectDetectionCreate(DefectDetectionBase):
    pass

class DefectDetectionResponse(DefectDetectionBase):
    id: int
    session_id: int

    class Config:
        from_attributes = True

class DimensionalMeasurementBase(BaseModel):
    feature_name: str
    feature_type: str
    nominal_mm: float
    actual_mm: float
    deviation_mm: float
    upper_tolerance_mm: float
    lower_tolerance_mm: float
    expanded_uncertainty_u_mm: float
    coverage_factor_k: float = 2.0
    decision: InspectionDecision
    measurement_source: str = "Calibrated_Point_Cloud_ICP"

class DimensionalMeasurementCreate(DimensionalMeasurementBase):
    pass

class DimensionalMeasurementResponse(DimensionalMeasurementBase):
    id: int
    session_id: int
    timestamp: datetime

    class Config:
        from_attributes = True

class InspectionEvidenceResponse(BaseModel):
    id: int
    session_id: int
    evidence_type: str
    file_path: str
    caption: Optional[str] = None
    metadata_info: Optional[Any] = None
    created_at: datetime

    class Config:
        from_attributes = True

class InspectionReportResponse(BaseModel):
    id: int
    report_uid: str
    session_id: int
    pdf_file_path: str
    overall_status: InspectionDecision
    summary: Optional[str] = None
    generated_at: datetime

    class Config:
        from_attributes = True

class InspectionSessionCreate(BaseModel):
    product_code: str
    operator_name: str
    device_model: Optional[str] = None
    registration_mode: RegistrationMode = RegistrationMode.MARKER_ARUCO
    registration_confidence: float
    reprojection_error_px: Optional[float] = None
    optical_resolution_mm_per_px: float
    camera_intrinsics_calibrated: bool = True
    depth_sensor_type: str = "ARCore_Depth"

class InspectionSessionResponse(BaseModel):
    id: int
    session_uid: str
    product_id: int
    operator_name: str
    device_model: Optional[str] = None
    registration_mode: RegistrationMode
    registration_confidence: float
    reprojection_error_px: Optional[float] = None
    optical_resolution_mm_per_px: float
    resolves_target_defect_0_5mm: bool
    overall_decision: InspectionDecision
    decision_rationale: Optional[str] = None
    created_at: datetime
    completed_at: Optional[datetime] = None
    defects: List[DefectDetectionResponse] = []
    measurements: List[DimensionalMeasurementResponse] = []
    reports: List[InspectionReportResponse] = []

    class Config:
        from_attributes = True
