import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, DateTime, Enum, ForeignKey
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class SupplierTier(str, enum.Enum):
    TIER_1 = "TIER_1"
    TIER_2 = "TIER_2"
    STRATEGIC = "STRATEGIC"
    APPROVED = "APPROVED"
    PROBATION = "PROBATION"

class SupplierStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    RESTRICTED = "RESTRICTED"
    DISQUALIFIED = "DISQUALIFIED"

class Supplier(Base):
    __tablename__ = "suppliers"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    supplier_code = Column(String(50), unique=True, index=True, nullable=False) # e.g. SUP-TITAN-09
    name = Column(String(120), nullable=False)
    category = Column(String(80), nullable=False) # e.g. Precision Castings, Fasteners, CNC Machined Parts
    contact_email = Column(String(100), nullable=False)
    
    tier = Column(Enum(SupplierTier), default=SupplierTier.APPROVED, nullable=False)
    status = Column(Enum(SupplierStatus), default=SupplierStatus.ACTIVE, nullable=False)
    
    # Supplier Scorecard KPIs
    ppm_defect_rate = Column(Float, default=0.0) # Parts Per Million defects
    on_time_delivery_rate = Column(Float, default=100.0) # percentage 0-100%
    audit_score = Column(Float, default=95.0) # score 0-100
    
    created_at = Column(DateTime, default=datetime.utcnow)

    lots = relationship("SupplierLot", back_populates="supplier", cascade="all, delete-orphan")

class SupplierLot(Base):
    __tablename__ = "supplier_lots"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    supplier_id = Column(Integer, ForeignKey("suppliers.id"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    
    lot_number = Column(String(60), index=True, nullable=False) # e.g. LOT-2026-X88
    lot_size = Column(Integer, nullable=False)
    received_date = Column(DateTime, default=datetime.utcnow)
    
    aql_level = Column(String(30), default="AQL_1.0_NORMAL", nullable=False)
    sample_size = Column(Integer, nullable=False)
    accepted_units = Column(Integer, default=0)
    rejected_units = Column(Integer, default=0)
    
    inspection_decision = Column(String(20), default="PENDING") # ACCEPTED, REJECTED, PENDING
    created_at = Column(DateTime, default=datetime.utcnow)

    supplier = relationship("Supplier", back_populates="lots")
