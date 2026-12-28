from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel
from typing import Dict, Any, List, Optional
from datetime import datetime

from backend.app.cad.impact_analyzer import CADChangeImpactAnalyzer, CADRevisionImpactReport
from backend.app.planning.inspection_planner import IntelligentInspectionPlanner, SamplingPlanType, GeneratedInspectionPlan
from backend.app.qms.ncr_capa_manager import QMSManager, NCRPayload, CAPAPayload
from backend.app.spc.spc_engine import SPCEngine, SPCAnalysisReport
from backend.app.supplier.supplier_manager import SupplierManager, SupplierScorecard, LotInspectionDecision
from backend.app.copilot.copilot_engine import AIQualityCopilotEngine, CopilotResponse
from backend.app.connectivity.connectors import IndustrialConnectivityHub

router = APIRouter(prefix="/enterprise", tags=["Enterprise Quality Intelligence"])

# In-memory stores for enterprise test/demo states
DEMO_NCRS: List[Dict[str, Any]] = [
    {
        "ncr_number": "NCR-20261112-0042",
        "product_code": "PRD-TURB-01",
        "session_uid": "SESS-20261112-9842",
        "severity": "CRITICAL",
        "title": "Bore Diameter Spindle Deflection Violation",
        "description": "Bore diameter measured +0.072 mm over USL. Surface micro-crack detected at fillet root.",
        "disposition": "SCRAP",
        "status": "OPEN",
        "containment_action": "Quarantined part into red bin. Segregated batch LOT-2026-X88.",
        "assigned_to": "Lead Metrologist",
        "created_at": datetime.utcnow().isoformat()
    }
]

DEMO_CAPAS: List[Dict[str, Any]] = [
    {
        "capa_number": "CAPA-20261112-0019",
        "ncr_number": "NCR-20261112-0042",
        "capa_type": "CORRECTIVE",
        "title": "CNC Spindle Bearing Replacement & Hydraulic Clamp Recalibration",
        "action_plan": "Replace front spindle bearing assembly, re-calibrate zero offsets, and perform 30-part capability study.",
        "owner": "Chief Maintenance Engineer",
        "status": "IN_PROGRESS",
        "due_date_iso": "2026-12-01T00:00:00Z"
    }
]

DEMO_SUPPLIERS: List[Dict[str, Any]] = [
    {
        "supplier_code": "SUP-TITAN-01",
        "supplier_name": "Titanium Forgings Global",
        "category": "Raw Forgings",
        "tier": "TIER_1",
        "ppm_defect_rate": 320.0,
        "on_time_delivery_pct": 98.5,
        "audit_score": 96.0,
        "composite_score": 94.2,
        "rating_tier": "PREFERRED_A"
    },
    {
        "supplier_code": "SUP-PREC-02",
        "supplier_name": "Precision Fasteners Corp",
        "category": "Hardware & Bushings",
        "tier": "TIER_2",
        "ppm_defect_rate": 1850.0,
        "on_time_delivery_pct": 92.0,
        "audit_score": 84.0,
        "composite_score": 83.1,
        "rating_tier": "APPROVED_B"
    }
]

# ----------------- CAD IMPACT ANALYZER -----------------
class CADImpactRequest(BaseModel):
    product_code: str
    product_name: str
    prev_cad_metadata: Dict[str, Any]
    new_cad_metadata: Dict[str, Any]
    active_plans: Optional[List[Dict[str, Any]]] = None

@router.post("/cad/impact-analysis", response_model=CADRevisionImpactReport)
def analyze_cad_impact(req: CADImpactRequest):
    return CADChangeImpactAnalyzer.analyze_revisions(
        product_code=req.product_code,
        product_name=req.product_name,
        prev_cad_metadata=req.prev_cad_metadata,
        new_cad_metadata=req.new_cad_metadata,
        active_inspection_plans=req.active_plans or [],
        historical_session_count=12
    )

# ----------------- INSPECTION PLANNING -----------------
class PlanGenerationRequest(BaseModel):
    product_code: str
    cad_features: List[Dict[str, Any]]
    lot_size: int = 100
    plan_type: str = "ISO_2859_1_NORMAL"

@router.post("/planning/generate", response_model=GeneratedInspectionPlan)
def generate_inspection_plan(req: PlanGenerationRequest):
    try:
        p_type = SamplingPlanType[req.plan_type]
    except KeyError:
        p_type = SamplingPlanType.ISO_2859_1_NORMAL

    return IntelligentInspectionPlanner.generate_plan_from_cad(
        product_code=req.product_code,
        cad_features=req.cad_features,
        lot_size=req.lot_size,
        plan_type=p_type
    )

# ----------------- QMS: NCR & CAPA -----------------
@router.get("/qms/ncrs")
def list_ncrs():
    return DEMO_NCRS

@router.post("/qms/ncrs/auto-trigger", response_model=NCRPayload)
def trigger_ncr(req: Dict[str, Any]):
    ncr = QMSManager.auto_trigger_ncr_from_inspection(
        product_code=req.get("product_code", "PRD-SAMPLE"),
        session_uid=req.get("session_uid", "SESS-000"),
        failed_measurements=req.get("failed_measurements", []),
        detected_defects=req.get("detected_defects", []),
        operator_name=req.get("operator_name", "Quality Operator")
    )
    DEMO_NCRS.insert(0, ncr.model_dump())
    return ncr

@router.get("/qms/capas")
def list_capas():
    return DEMO_CAPAS

@router.post("/qms/capas", response_model=CAPAPayload)
def create_capa(req: Dict[str, Any]):
    capa = QMSManager.create_capa(
        ncr_number=req["ncr_number"],
        title=req["title"],
        action_plan=req["action_plan"],
        owner=req["owner"],
        root_cause_summary=req.get("root_cause_summary", "Unspecified root cause")
    )
    DEMO_CAPAS.insert(0, capa.model_dump())
    return capa

# ----------------- SPC ANALYTICS -----------------
class SPCRequest(BaseModel):
    feature_name: str = "Bore_Diameter"
    subgroups: List[List[float]]
    usl: float
    lsl: float

@router.post("/spc/analyze", response_model=SPCAnalysisReport)
def run_spc_analysis(req: SPCRequest):
    return SPCEngine.calculate_xbar_r(
        subgroups=req.subgroups,
        usl=req.usl,
        lsl=req.lsl,
        feature_name=req.feature_name
    )

# ----------------- SUPPLIER QUALITY -----------------
@router.get("/suppliers", response_model=List[Dict[str, Any]])
def list_suppliers():
    return DEMO_SUPPLIERS

@router.post("/suppliers/evaluate-lot", response_model=LotInspectionDecision)
def evaluate_supplier_lot(req: Dict[str, Any]):
    return SupplierManager.evaluate_incoming_lot(
        lot_number=req["lot_number"],
        supplier_code=req["supplier_code"],
        product_code=req["product_code"],
        lot_size=req["lot_size"],
        sample_size=req["sample_size"],
        defect_count=req["defect_count"]
    )

# ----------------- AI QUALITY COPILOT -----------------
class CopilotQueryRequest(BaseModel):
    query: str

@router.post("/copilot/query", response_model=CopilotResponse)
def query_ai_copilot(req: CopilotQueryRequest):
    return AIQualityCopilotEngine.process_query(
        query=req.query,
        products=[{"product_code": "PRD-TURB-01", "name": "Turbine Impeller", "active_cad_version": "1.0.0", "verification_status": "VERIFIED"}],
        ncrs=DEMO_NCRS,
        capas=DEMO_CAPAS,
        suppliers=DEMO_SUPPLIERS
    )

# ----------------- INDUSTRIAL CONNECTIVITY -----------------
@router.get("/connectivity/opcua/{machine_id}")
def get_opcua_telemetry(machine_id: str):
    return IndustrialConnectivityHub.read_opcua_telemetry(machine_id)

@router.post("/connectivity/qif-export/{session_uid}")
def export_qif(session_uid: str, measurements: List[Dict[str, Any]]):
    return IndustrialConnectivityHub.export_qif_json(session_uid, measurements)
