import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, DateTime, Enum, ForeignKey, JSON
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class NCRSeverity(str, enum.Enum):
    CRITICAL = "CRITICAL"
    MAJOR = "MAJOR"
    MINOR = "MINOR"

class NCRStatus(str, enum.Enum):
    OPEN = "OPEN"
    UNDER_INVESTIGATION = "UNDER_INVESTIGATION"
    CONTAINMENT_ACTIVE = "CONTAINMENT_ACTIVE"
    PENDING_APPROVAL = "PENDING_APPROVAL"
    CLOSED = "CLOSED"

class DispositionType(str, enum.Enum):
    SCRAP = "SCRAP"
    REWORK = "REWORK"
    USE_AS_IS = "USE_AS_IS"
    RETURN_TO_VENDOR = "RETURN_TO_VENDOR"
    DEVIATION_PERMIT = "DEVIATION_PERMIT"

class CAPAType(str, enum.Enum):
    CORRECTIVE = "CORRECTIVE"
    PREVENTIVE = "PREVENTIVE"

class CAPAStatus(str, enum.Enum):
    PROPOSED = "PROPOSED"
    IN_PROGRESS = "IN_PROGRESS"
    IMPLEMENTED = "IMPLEMENTED"
    VERIFIED_EFFECTIVE = "VERIFIED_EFFECTIVE"
    CLOSED = "CLOSED"

class NonConformanceReport(Base):
    __tablename__ = "non_conformance_reports"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    ncr_number = Column(String(50), unique=True, index=True, nullable=False) # e.g. NCR-2026-0042
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    severity = Column(Enum(NCRSeverity), default=NCRSeverity.MAJOR, nullable=False)
    status = Column(Enum(NCRStatus), default=NCRStatus.OPEN, nullable=False)
    disposition = Column(Enum(DispositionType), default=DispositionType.REWORK, nullable=False)
    
    root_cause_category = Column(String(80), nullable=True) # e.g. Tooling Wear, Machine Calibration, Material Batch
    five_whys = Column(JSON, nullable=True) # {"why_1": "...", "why_2": "...", ...}
    fishbone_factors = Column(JSON, nullable=True) # {"machine": [], "method": [], "material": [], "man": [], "measurement": [], "environment": []}
    
    containment_notes = Column(Text, nullable=True)
    created_by = Column(String(100), nullable=False)
    assigned_to = Column(String(100), nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    closed_at = Column(DateTime, nullable=True)

    capas = relationship("CAPA", back_populates="ncr", cascade="all, delete-orphan")

class CAPA(Base):
    __tablename__ = "capas"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    capa_number = Column(String(50), unique=True, index=True, nullable=False) # e.g. CAPA-2026-0019
    ncr_id = Column(Integer, ForeignKey("non_conformance_reports.id"), nullable=False)
    
    capa_type = Column(Enum(CAPAType), default=CAPAType.CORRECTIVE, nullable=False)
    title = Column(String(200), nullable=False)
    action_plan = Column(Text, nullable=False)
    root_cause_summary = Column(Text, nullable=True)
    verification_method = Column(Text, nullable=True)
    effectiveness_review = Column(Text, nullable=True)
    
    status = Column(Enum(CAPAStatus), default=CAPAStatus.PROPOSED, nullable=False)
    owner = Column(String(100), nullable=False)
    due_date = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    ncr = relationship("NonConformanceReport", back_populates="capas")
