from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, JSON, ForeignKey
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class Tenant(Base):
    __tablename__ = "tenants"

    id = Column(Integer, primary_key=True, index=True)
    slug = Column(String(50), unique=True, index=True, nullable=False) # e.g. aerospace-corp-us
    name = Column(String(120), nullable=False) # e.g. Aerospace Dynamics Global
    tier = Column(String(50), default="ENTERPRISE", nullable=False) # ENTERPRISE, PRO, PILOT
    is_active = Column(Boolean, default=True, nullable=False)
    settings = Column(JSON, nullable=True) # Custom ISO tolerances, retention, security policies
    created_at = Column(DateTime, default=datetime.utcnow)

    sites = relationship("OrganizationSite", back_populates="tenant", cascade="all, delete-orphan")

class OrganizationSite(Base):
    __tablename__ = "organization_sites"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=False)
    site_code = Column(String(50), nullable=False) # e.g. PLANT-04-AUSTIN
    site_name = Column(String(100), nullable=False)
    location = Column(String(200), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    tenant = relationship("Tenant", back_populates="sites")
