import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, Enum, ForeignKey
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class PlanStatus(str, enum.Enum):
    DRAFT = "DRAFT"
    PENDING_APPROVAL = "PENDING_APPROVAL"
    APPROVED = "APPROVED"
    REVISED = "REVISED"
    ARCHIVED = "ARCHIVED"

class SamplingStandard(str, enum.Enum):
    ISO_2859_1_NORMAL = "ISO_2859_1_NORMAL"
    ISO_2859_1_TIGHTENED = "ISO_2859_1_TIGHTENED"
    ISO_2859_1_REDUCED = "ISO_2859_1_REDUCED"
    ZERO_ACCEPTANCE_C0 = "ZERO_ACCEPTANCE_C0"
    FULL_100_PERCENT = "FULL_100_PERCENT"

class InspectionPlan(Base):
    __tablename__ = "inspection_plans"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    
    plan_code = Column(String(50), unique=True, index=True, nullable=False) # e.g. PLAN-TURB-01-V2
    revision = Column(String(20), default="A", nullable=False)
    title = Column(String(150), nullable=False)
    
    sampling_standard = Column(Enum(SamplingStandard), default=SamplingStandard.ISO_2859_1_NORMAL, nullable=False)
    aql_level = Column(String(20), default="AQL_1.0_GENERAL_II", nullable=False)
    status = Column(Enum(PlanStatus), default=PlanStatus.DRAFT, nullable=False)
    
    created_by = Column(String(100), nullable=False)
    approved_by = Column(String(100), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    items = relationship("InspectionChecklistItem", back_populates="plan", cascade="all, delete-orphan")

class InspectionChecklistItem(Base):
    __tablename__ = "inspection_checklist_items"

    id = Column(Integer, primary_key=True, index=True)
    plan_id = Column(Integer, ForeignKey("inspection_plans.id"), nullable=False)
    feature_id = Column(Integer, ForeignKey("inspection_features.id"), nullable=True)
    
    step_order = Column(Integer, default=1, nullable=False)
    instruction = Column(String(255), nullable=False) # e.g. "Measure outer flange diameter with laser micrometer"
    acceptance_criteria = Column(String(255), nullable=False) # e.g. "50.00 mm +/- 0.05 mm"
    required_tool = Column(String(100), default="AR_Optical_Metrology", nullable=False)
    is_mandatory = Column(Boolean, default=True, nullable=False)

    plan = relationship("InspectionPlan", back_populates="items")
