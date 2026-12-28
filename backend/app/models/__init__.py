from backend.app.core.database import Base, engine
from backend.app.models.tenant import Tenant, OrganizationSite
from backend.app.models.user import User, UserRole
from backend.app.models.product import (
    Product,
    CADRevision,
    InspectionFeature,
    VerificationStatus,
    FeatureType
)
from backend.app.models.inspection import (
    InspectionSession,
    DefectDetection,
    DimensionalMeasurement,
    InspectionEvidence,
    InspectionReport,
    AuditLog,
    DefectClass,
    InspectionDecision,
    RegistrationMode,
    SpatialAnnotation
)
from backend.app.models.qms import (
    NonConformanceReport,
    CAPA,
    NCRSeverity,
    NCRStatus,
    DispositionType,
    CAPAType,
    CAPAStatus
)
from backend.app.models.planning import (
    InspectionPlan,
    InspectionChecklistItem,
    PlanStatus,
    SamplingStandard
)
from backend.app.models.spc import (
    SPCControlChart,
    SPCDataPoint,
    ChartType
)
from backend.app.models.supplier import (
    Supplier,
    SupplierLot,
    SupplierTier,
    SupplierStatus
)

from backend.app.models.ar_inspection import ARProject, ARStep, ARSession, ARPoint, ARCapture, ARKeyframe


def init_db():
    Base.metadata.create_all(bind=engine)
