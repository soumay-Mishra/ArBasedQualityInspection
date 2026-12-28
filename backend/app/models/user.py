import enum
from datetime import datetime
from sqlalchemy import Column, Integer, String, Boolean, DateTime, Enum, ForeignKey
from backend.app.core.database import Base

class UserRole(str, enum.Enum):
    ENTERPRISE_OWNER = "ENTERPRISE_OWNER"
    ADMIN = "ADMIN"
    QUALITY_ADMIN = "QUALITY_ADMIN"
    LEAD_METROLOGIST = "LEAD_METROLOGIST"
    QUALITY_ENGINEER = "QUALITY_ENGINEER"
    METROLOGIST = "METROLOGIST"
    OPERATOR = "OPERATOR"
    AUDITOR = "AUDITOR"
    SUPPLIER = "SUPPLIER"

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    tenant_id = Column(Integer, ForeignKey("tenants.id"), nullable=True, default=1)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(100), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(100), nullable=False)
    role = Column(Enum(UserRole), default=UserRole.OPERATOR, nullable=False)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)
