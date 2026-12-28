from typing import Dict, Any, List
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func

from backend.app.core.database import get_db
from backend.app.models.product import Product, VerificationStatus
from backend.app.models.inspection import (
    InspectionSession,
    DefectDetection,
    DimensionalMeasurement,
    InspectionDecision,
    DefectClass
)

router = APIRouter(prefix="/analytics", tags=["Analytics & KPIs"])

@router.get("/dashboard-kpis")
def get_dashboard_kpis(db: Session = Depends(get_db)):
    total_products = db.query(func.count(Product.id)).scalar() or 0
    verified_products = db.query(func.count(Product.id)).filter(Product.verification_status == VerificationStatus.VERIFIED).scalar() or 0
    
    total_inspections = db.query(func.count(InspectionSession.id)).scalar() or 0
    passed_inspections = db.query(func.count(InspectionSession.id)).filter(InspectionSession.overall_decision == InspectionDecision.PASS).scalar() or 0
    failed_inspections = db.query(func.count(InspectionSession.id)).filter(InspectionSession.overall_decision == InspectionDecision.FAIL).scalar() or 0
    uncertain_inspections = db.query(func.count(InspectionSession.id)).filter(InspectionSession.overall_decision == InspectionDecision.UNCERTAIN).scalar() or 0
    
    pass_rate = round((passed_inspections / total_inspections * 100.0), 1) if total_inspections > 0 else 100.0

    # Defect distribution count
    defect_counts: Dict[str, int] = {}
    for cls in DefectClass:
        cnt = db.query(func.count(DefectDetection.id)).filter(DefectDetection.defect_class == cls).scalar() or 0
        defect_counts[cls.value] = cnt

    # Recent inspections
    recent_sessions = (
        db.query(InspectionSession)
        .order_by(InspectionSession.created_at.desc())
        .limit(5)
        .all()
    )
    recent_activity = [
        {
            "session_uid": s.session_uid,
            "product_code": s.product.product_code if s.product else "N/A",
            "operator_name": s.operator_name,
            "decision": s.overall_decision.value,
            "created_at": s.created_at.isoformat() if s.created_at else None,
            "defects_count": len(s.defects),
            "measurements_count": len(s.measurements)
        }
        for s in recent_sessions
    ]

    return {
        "total_products": total_products,
        "verified_products": verified_products,
        "total_inspections": total_inspections,
        "passed_inspections": passed_inspections,
        "failed_inspections": failed_inspections,
        "uncertain_inspections": uncertain_inspections,
        "pass_rate_percentage": pass_rate,
        "defect_distribution": defect_counts,
        "recent_activity": recent_activity
    }
