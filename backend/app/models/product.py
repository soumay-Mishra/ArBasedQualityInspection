import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Float, Boolean, DateTime, Enum, ForeignKey, JSON
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class VerificationStatus(str, enum.Enum):
    UNVERIFIED = "UNVERIFIED"
    ENGINEER_CORRECTED = "ENGINEER_CORRECTED"
    VERIFIED = "VERIFIED"

class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    product_code = Column(String(50), unique=True, index=True, nullable=False) # e.g. PRD-TURB-01
    name = Column(String(120), nullable=False)
    category = Column(String(80), nullable=False) # e.g. Aerospace, Automotive, Precision Machining
    description = Column(Text, nullable=True)
    
    # Active CAD Model References
    active_cad_version = Column(String(20), default="1.0.0")
    step_file_path = Column(String(255), nullable=True)
    glb_file_path = Column(String(255), nullable=True)
    drawing_file_path = Column(String(255), nullable=True)
    
    # Metrology & Verification
    verification_status = Column(Enum(VerificationStatus), default=VerificationStatus.UNVERIFIED, nullable=False)
    verified_by = Column(String(100), nullable=True)
    verified_at = Column(DateTime, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    # Relationships
    inspection_features = relationship("InspectionFeature", back_populates="product", cascade="all, delete-orphan")
    inspection_sessions = relationship("InspectionSession", back_populates="product", cascade="all, delete-orphan")
    cad_revisions = relationship("CADRevision", back_populates="product", cascade="all, delete-orphan")

class CADRevision(Base):
    __tablename__ = "cad_revisions"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    version = Column(String(20), nullable=False) # e.g. 1.0.0, 1.1.0
    step_path = Column(String(255), nullable=False)
    glb_path = Column(String(255), nullable=False)
    source_drawing = Column(String(255), nullable=True)
    reconstruction_metadata = Column(JSON, nullable=True) # views, OCR tokens, reconstruction confidence
    status = Column(Enum(VerificationStatus), default=VerificationStatus.UNVERIFIED)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    product = relationship("Product", back_populates="cad_revisions")

class FeatureType(str, enum.Enum):
    LINEAR = "LINEAR"
    DIAMETER = "DIAMETER"
    RADIUS = "RADIUS"
    PITCH = "PITCH"
    FLATNESS = "FLATNESS"
    PARALLELISM = "PARALLELISM"
    PERPENDICULARITY = "PERPENDICULARITY"
    CIRCULARITY = "CIRCULARITY"

class InspectionFeature(Base):
    __tablename__ = "inspection_features"

    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    feature_name = Column(String(100), nullable=False) # e.g. Bore_Diameter_A
    feature_type = Column(Enum(FeatureType), default=FeatureType.LINEAR, nullable=False)
    
    nominal_value_mm = Column(Float, nullable=False)
    upper_tolerance_mm = Column(Float, nullable=False) # e.g. +0.05
    lower_tolerance_mm = Column(Float, nullable=False) # e.g. -0.05
    
    cad_datum = Column(String(50), nullable=True) # e.g. Datum [A]
    cad_anchor_point = Column(JSON, nullable=True) # [x, y, z] nominal CAD coordinates
    direction_vector = Column(JSON, nullable=True) # [dx, dy, dz]
    is_critical = Column(Boolean, default=False)

    product = relationship("Product", back_populates="inspection_features")
