import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, Enum, ForeignKey
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class ChartType(str, enum.Enum):
    X_BAR_R = "X_BAR_R"
    X_BAR_S = "X_BAR_S"
    I_MR = "I_MR"
    P_CHART = "P_CHART"
    C_CHART = "C_CHART"

class SPCControlChart(Base):
    __tablename__ = "spc_control_charts"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    feature_id = Column(Integer, ForeignKey("inspection_features.id"), nullable=False)
    
    chart_type = Column(Enum(ChartType), default=ChartType.X_BAR_R, nullable=False)
    sample_size = Column(Integer, default=5, nullable=False)
    
    # Control Limits
    ucl = Column(Float, nullable=False) # Upper Control Limit
    lcl = Column(Float, nullable=False) # Lower Control Limit
    cl = Column(Float, nullable=False)  # Center Line (Mean)
    
    # Process Capability Indices
    cp = Column(Float, nullable=True)
    cpk = Column(Float, nullable=True)
    pp = Column(Float, nullable=True)
    ppk = Column(Float, nullable=True)
    
    # Predictive Drift & Alarms
    drift_slope = Column(Float, default=0.0) # mm/part trend
    is_out_of_control = Column(Boolean, default=False)
    
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    points = relationship("SPCDataPoint", back_populates="chart", cascade="all, delete-orphan")

class SPCDataPoint(Base):
    __tablename__ = "spc_data_points"

    id = Column(Integer, primary_key=True, index=True)
    chart_id = Column(Integer, ForeignKey("spc_control_charts.id"), nullable=False)
    session_id = Column(Integer, ForeignKey("inspection_sessions.id"), nullable=True)
    
    sample_mean = Column(Float, nullable=False)
    sample_range = Column(Float, nullable=True)
    sample_std = Column(Float, nullable=True)
    
    is_anomaly = Column(Boolean, default=False)
    rule_violated = Column(String(100), nullable=True) # e.g. "Western Electric Rule 1: Point Beyond 3-Sigma"
    recorded_at = Column(DateTime, default=datetime.utcnow)

    chart = relationship("SPCControlChart", back_populates="points")
