from datetime import datetime
from typing import Optional, List, Any
from pydantic import BaseModel
from backend.app.models.product import VerificationStatus, FeatureType

class InspectionFeatureBase(BaseModel):
    feature_name: str
    feature_type: FeatureType
    nominal_value_mm: float
    upper_tolerance_mm: float
    lower_tolerance_mm: float
    cad_datum: Optional[str] = None
    cad_anchor_point: Optional[List[float]] = None
    direction_vector: Optional[List[float]] = None
    is_critical: bool = False

class InspectionFeatureCreate(InspectionFeatureBase):
    pass

class InspectionFeatureResponse(InspectionFeatureBase):
    id: int
    product_id: int

    class Config:
        from_attributes = True

class ProductBase(BaseModel):
    product_code: str
    name: str
    category: str
    description: Optional[str] = None
    active_cad_version: str = "1.0.0"

class ProductCreate(ProductBase):
    pass

class ProductUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    description: Optional[str] = None
    verification_status: Optional[VerificationStatus] = None
    verified_by: Optional[str] = None

class ProductResponse(ProductBase):
    id: int
    step_file_path: Optional[str] = None
    glb_file_path: Optional[str] = None
    drawing_file_path: Optional[str] = None
    verification_status: VerificationStatus
    verified_by: Optional[str] = None
    verified_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    inspection_features: List[InspectionFeatureResponse] = []

    class Config:
        from_attributes = True

class CADRevisionResponse(BaseModel):
    id: int
    product_id: int
    version: str
    step_path: str
    glb_path: str
    source_drawing: Optional[str] = None
    reconstruction_metadata: Optional[Any] = None
    status: VerificationStatus
    notes: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True
