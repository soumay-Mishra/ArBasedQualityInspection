"""
AR inspection workflow data model (plan.md section 3, Phases 4b / 8 / 10 / 10b / 11 / 12).

Project -> Steps                    (authored in Twin Studio: initial viewpoint, matching threshold, steps)
Project -> Sessions -> Points -> Captures   (inspection sessions on the tablet, Twyn View style)
Session -> Measurements             (per-feature results fused from registered keyframes)
"""
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import relationship

from backend.app.core.database import Base


def _now():
    return datetime.now(timezone.utc)


class ARProject(Base):
    __tablename__ = "ar_projects"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    product_code = Column(String(50), nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    part_class = Column(String(80), nullable=True)
    # camera pose relative to the twin used as the init guide: azimuth/elevation/distance/roll + target (mm)
    initial_viewpoint = Column(JSON, nullable=True)
    matching_threshold = Column(Float, default=0.45, nullable=False)   # Twyn "Global Matching Threshold" 0.40..0.80
    overlay_color = Column(String(16), default="#2f6fe0", nullable=False)
    revision = Column(Integer, default=0, nullable=False)
    published = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), default=_now)
    updated_at = Column(DateTime(timezone=True), default=_now, onupdate=_now)

    steps = relationship("ARStep", back_populates="project", cascade="all, delete-orphan", order_by="ARStep.order")
    sessions = relationship("ARSession", back_populates="project", cascade="all, delete-orphan")


class ARStep(Base):
    __tablename__ = "ar_steps"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    project_id = Column(Integer, ForeignKey("ar_projects.id"), nullable=False)
    order = Column(Integer, nullable=False)
    name = Column(String(120), nullable=False)
    description = Column(Text, nullable=True)
    feature_refs = Column(JSON, default=list)          # feature ids from features.json measured in this step

    project = relationship("ARProject", back_populates="steps")


class ARSession(Base):
    __tablename__ = "ar_sessions"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    project_id = Column(Integer, ForeignKey("ar_projects.id"), nullable=False)
    name = Column(String(120), nullable=False)
    author = Column(String(100), nullable=True)
    inspector = Column(String(100), nullable=True)
    status = Column(String(16), default="OPEN", nullable=False)        # OPEN | PAUSED | FINISHED
    project_revision = Column(Integer, nullable=False, default=0)
    current_step = Column(Integer, default=0, nullable=False)
    completed_steps = Column(JSON, default=list)
    calibration_key = Column(String(160), nullable=True)
    metrology_grade = Column(String(16), default="SCREENING", nullable=False)
    started_at = Column(DateTime(timezone=True), default=_now)
    last_resumed_at = Column(DateTime(timezone=True), default=_now)
    active_seconds = Column(Float, default=0.0, nullable=False)
    ended_at = Column(DateTime(timezone=True), nullable=True)

    project = relationship("ARProject", back_populates="sessions")
    points = relationship("ARPoint", back_populates="session", cascade="all, delete-orphan", order_by="ARPoint.id")
    keyframes = relationship("ARKeyframe", back_populates="session", cascade="all, delete-orphan")


class ARPoint(Base):
    """Inspection point (Twyn 'Inspection Point' / observation)."""
    __tablename__ = "ar_points"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    session_id = Column(Integer, ForeignKey("ar_sessions.id"), nullable=False)
    step_index = Column(Integer, nullable=True)
    title = Column(String(160), nullable=False)
    part_reference = Column(String(120), nullable=True)
    notes = Column(Text, nullable=True)
    classification = Column(String(8), default="NEUTRAL", nullable=False)   # NEUTRAL | NOK | OK
    deviation_characteristic = Column(String(40), nullable=True)
    deviation_xyz_mm = Column(JSON, nullable=True)
    anchor_mm = Column(JSON, nullable=True)            # canonical twin coordinates of the pinned point
    normal = Column(JSON, nullable=True)
    source = Column(String(20), default="MANUAL", nullable=False)             # MANUAL | AUTO_MEASUREMENT
    measurement = Column(JSON, nullable=True)          # fused per-feature result for AUTO_MEASUREMENT points
    created_at = Column(DateTime(timezone=True), default=_now)
    updated_at = Column(DateTime(timezone=True), default=_now, onupdate=_now)

    session = relationship("ARSession", back_populates="points")
    captures = relationship("ARCapture", back_populates="point", cascade="all, delete-orphan", order_by="ARCapture.id")


class ARCapture(Base):
    """Observation capture: AR composite screenshot + operator sketch layer."""
    __tablename__ = "ar_captures"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    point_id = Column(Integer, ForeignKey("ar_points.id"), nullable=False)
    merged_path = Column(String(255), nullable=False)  # composite + sketch (what the report shows)
    composite_path = Column(String(255), nullable=True)
    sketch_path = Column(String(255), nullable=True)
    notes = Column(Text, nullable=True)
    pose = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_now)

    point = relationship("ARPoint", back_populates="captures")


class ARKeyframe(Base):
    """Registered keyframe used for dimensional measurement (image + pose + intrinsics + per-feature results)."""
    __tablename__ = "ar_keyframes"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    session_id = Column(Integer, ForeignKey("ar_sessions.id"), nullable=False)
    image_path = Column(String(255), nullable=False)
    pose = Column(JSON, nullable=False)
    intrinsics = Column(JSON, nullable=False)
    tracking_quality = Column(JSON, nullable=True)
    results = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_now)

    session = relationship("ARSession", back_populates="keyframes")


class ARCaptureReceipt(Base):
    """Persistent idempotency receipt for keyframe uploads (survives worker restarts)."""
    __tablename__ = "ar_capture_receipts"
    __table_args__ = (UniqueConstraint("session_uid", "capture_id", name="uq_session_capture"),)
    id = Column(Integer, primary_key=True)
    session_uid = Column(String(32), index=True, nullable=False)
    capture_id = Column(String(64), nullable=False)
    digest = Column(String(64), nullable=False)
    state = Column(String(16), default="COMPLETE", nullable=False)
    keyframe_uid = Column(String(32), nullable=True)
    response_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), default=_now)


class ARRecording(Base):
    """Session video recording uploaded from the mobile app for proof and replay."""
    __tablename__ = "ar_recordings"
    id = Column(Integer, primary_key=True)
    uid = Column(String(32), unique=True, index=True, nullable=False)
    session_id = Column(Integer, ForeignKey("ar_sessions.id"), nullable=False)
    video_path = Column(String(255), nullable=False)
    mime_type = Column(String(64), default="video/webm", nullable=False)
    size_bytes = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=_now)
