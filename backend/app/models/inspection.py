import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Text, Float, Boolean, DateTime, Enum, ForeignKey, JSON
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class DefectClass(str, enum.Enum):
    SCRATCH = "SCRATCH"
    CRACK = "CRACK"
    DENT = "DENT"
    CORROSION = "CORROSION"
    CHIPPING = "CHIPPING"
    MISSING_MATERIAL = "MISSING_MATERIAL"
    SURFACE_DEFORMATION = "SURFACE_DEFORMATION"
    DISCOLORATION = "DISCOLORATION"
    UNKNOWN_ANOMALY = "UNKNOWN_ANOMALY"

class InspectionDecision(str, enum.Enum):
    PASS = "PASS"
    FAIL = "FAIL"
    UNCERTAIN = "UNCERTAIN"

class RegistrationMode(str, enum.Enum):
    MARKER_ARUCO = "MARKER_ARUCO"
    MARKER_APRILTAG = "MARKER_APRILTAG"
    MARKERLESS_CAD_EDGE = "MARKERLESS_CAD_EDGE"

class InspectionSession(Base):
    __tablename__ = "inspection_sessions"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    session_uid = Column(String(64), unique=True, index=True, nullable=False) # e.g. SESS-20261112-9842
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    operator_name = Column(String(100), nullable=False)
    device_model = Column(String(100), nullable=True) # e.g. Samsung Galaxy Tab S9 / Google Pixel 8 Pro
    
    # Registration & Calibration Tracking
    registration_mode = Column(Enum(RegistrationMode), default=RegistrationMode.MARKER_ARUCO, nullable=False)
    registration_confidence = Column(Float, nullable=True) # 0..100 from a validated pose; NULL = not registered
    reprojection_error_px = Column(Float, nullable=True)
    camera_intrinsics_calibrated = Column(Boolean, default=False)
    depth_sensor_type = Column(String(60), default="ARCore_Depth")
    
    # Optical 0.5 mm Resolvability Metric
    optical_resolution_mm_per_px = Column(Float, nullable=True) # from calibrated K and pose depth; NULL = unknown
    resolves_target_defect_0_5mm = Column(Boolean, default=False) # Checked vs Nyquist once resolution is known
    
    # Final Synthesis
    overall_decision = Column(Enum(InspectionDecision), default=InspectionDecision.UNCERTAIN, nullable=False)
    decision_rationale = Column(Text, nullable=True)
    
    created_at = Column(DateTime, default=datetime.utcnow)
    completed_at = Column(DateTime, nullable=True)

    # Relationships
    product = relationship("Product", back_populates="inspection_sessions")
    defects = relationship("DefectDetection", back_populates="session", cascade="all, delete-orphan")
    measurements = relationship("DimensionalMeasurement", back_populates="session", cascade="all, delete-orphan")
    evidence = relationship("InspectionEvidence", back_populates="session", cascade="all, delete-orphan")
    reports = relationship("InspectionReport", back_populates="session", cascade="all, delete-orphan")

class DefectDetection(Base):
    __tablename__ = "defect_detections"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=False)
    defect_class = Column(Enum(DefectClass), nullable=False)
    confidence = Column(Float, nullable=False)
    
    # Physical metric dimensions
    length_mm = Column(Float, nullable=False)
    width_mm = Column(Float, nullable=False)
    depth_mm = Column(Float, nullable=True)
    is_target_spec_violation = Column(Boolean, default=False) # True if >= 0.5 mm or exceeds tolerance
    
    # 2D and 3D Coordinates
    pixel_polygon = Column(JSON, nullable=True) # [[u1, v1], [u2, v2], ...]
    camera_coords_3d = Column(JSON, nullable=True) # [xc, yc, zc] in mm
    cad_surface_coords_3d = Column(JSON, nullable=True) # [x, y, z] on CAD mesh
    cad_surface_name = Column(String(100), nullable=True) # Associated CAD surface/feature
    
    evidence_image_path = Column(String(255), nullable=True)
    severity = Column(String(20), default="CRITICAL") # CRITICAL, MAJOR, MINOR

    session = relationship("InspectionSession", back_populates="defects")

class DimensionalMeasurement(Base):
    __tablename__ = "dimensional_measurements"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=False)
    feature_name = Column(String(100), nullable=False)
    feature_type = Column(String(50), nullable=False) # LINEAR, DIAMETER, etc.
    
    nominal_mm = Column(Float, nullable=False)
    actual_mm = Column(Float, nullable=False)
    deviation_mm = Column(Float, nullable=False) # actual - nominal
    upper_tolerance_mm = Column(Float, nullable=False)
    lower_tolerance_mm = Column(Float, nullable=False)
    
    # Metrological Uncertainty Traceability
    expanded_uncertainty_u_mm = Column(Float, nullable=False) # U = k * u_c (k=2)
    coverage_factor_k = Column(Float, default=2.0)
    decision = Column(Enum(InspectionDecision), nullable=False) # ISO 14253-1 guard-banded result
    
    measurement_source = Column(String(80), default="Calibrated_Point_Cloud_ICP")
    timestamp = Column(DateTime, default=datetime.utcnow)

    session = relationship("InspectionSession", back_populates="measurements")

class InspectionEvidence(Base):
    __tablename__ = "inspection_evidence"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=False)
    evidence_type = Column(String(50), nullable=False) # RGB_RAW, OVERLAY_AR, HEATMAP_DEVIATION, SEGMENTATION_MASK
    file_path = Column(String(255), nullable=False)
    caption = Column(String(255), nullable=True)
    metadata_info = Column(JSON, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    session = relationship("InspectionSession", back_populates="evidence")

class InspectionReport(Base):
    __tablename__ = "inspection_reports"

    id = Column(Integer, primary_key=True, index=True)
    report_uid = Column(String(64), unique=True, index=True, nullable=False)
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=False)
    pdf_file_path = Column(String(255), nullable=False)
    overall_status = Column(Enum(InspectionDecision), nullable=False)
    summary = Column(Text, nullable=True)
    generated_at = Column(DateTime, default=datetime.utcnow)

    session = relationship("InspectionSession", back_populates="reports")

class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    action = Column(String(100), nullable=False) # CAD_VERIFICATION, TOLERANCE_CHANGE, INSPECTION_COMPLETED
    entity = Column(String(50), nullable=False) # Product, CADRevision, InspectionSession
    entity_id = Column(String(50), nullable=False)
    actor = Column(String(100), nullable=False)
    details = Column(JSON, nullable=True)
    timestamp = Column(DateTime, default=datetime.utcnow)


class SpatialAnnotation(Base):
    __tablename__ = "spatial_annotations"

    id = Column(Integer, primary_key=True, index=True)
    annotation_uid = Column(String(64), unique=True, index=True, nullable=False)
    product_code = Column(String(64), index=True, nullable=False)
    defect_class = Column(String(64), nullable=False)
    severity = Column(String(32), default="MEDIUM") # CRITICAL, MAJOR, MINOR
    description = Column(Text, nullable=True)
    inspector_id = Column(String(64), default="Lead Metrologist")
    cad_point_x = Column(Float, nullable=False)
    cad_point_y = Column(Float, nullable=False)
    cad_point_z = Column(Float, nullable=False)
    normal_x = Column(Float, default=0.0)
    normal_y = Column(Float, default=0.0)
    normal_z = Column(Float, default=1.0)
    mesh_component_id = Column(String(64), nullable=True)
    face_index = Column(Integer, nullable=True)
    image_evidence_url = Column(String(256), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

