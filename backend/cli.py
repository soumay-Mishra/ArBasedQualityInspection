import argparse
import sys
import json
from pathlib import Path

# Add project root to sys.path
BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

from backend.app.core.config import settings
from backend.app.core.database import SessionLocal
from backend.app.models import Product, InspectionFeature, InspectionSession, NonConformanceReport, CAPA
from backend.app.planning.inspection_planner import IntelligentInspectionPlanner, SamplingPlanType
from backend.app.spc.spc_engine import SPCEngine
from backend.app.copilot.copilot_engine import AIQualityCopilotEngine
from backend.app.cad.impact_analyzer import CADChangeImpactAnalyzer

def cmd_status(args):
    print("=" * 60)
    print("VISIONINSPECT OS • INDUSTRIAL METROLOGY CLI")
    print("=" * 60)
    db = SessionLocal()
    products = db.query(Product).all()
    sessions = db.query(InspectionSession).all()
    ncrs = db.query(NonConformanceReport).all()
    capas = db.query(CAPA).all()

    print(f"System Version: {settings.VERSION}")
    print(f"Database URL:   {settings.DATABASE_URL}")
    print(f"Storage Root:   {settings.STORAGE_PATH}")
    print("-" * 60)
    print(f"Registered Products:           {len(products)}")
    for p in products:
        feats = db.query(InspectionFeature).filter_by(product_id=p.id).count()
        print(f"  • {p.product_code}: {p.name} (Rev {p.active_cad_version}, {feats} features)")
    print(f"Total Inspection Sessions:     {len(sessions)}")
    print(f"Active Non-Conformance (NCR):  {len(ncrs)}")
    print(f"Tracked CAPA Actions:          {len(capas)}")
    db.close()
    print("=" * 60)

def cmd_reconstruct(args):
    from backend.scripts.reconstruct_rail_clip import process_image_and_reconstruct_cad
    img_path = args.image
    if not Path(img_path).exists():
        print(f"Error: Image not found at {img_path}")
        sys.exit(1)
    process_image_and_reconstruct_cad(img_path)

def cmd_plan(args):
    plan = IntelligentInspectionPlanner.calculate_sampling(
        lot_size=args.lot,
        plan_type=SamplingPlanType[args.type],
        aql=args.aql
    )
    print("=" * 60)
    print(f"SAMPLING MANDATE FOR LOT SIZE: {args.lot}")
    print(f"Standard: {args.type} (AQL {args.aql})")
    print("-" * 60)
    print(f"Sample Size (n):        {plan.sample_size} units")
    print(f"Acceptance Number (Ac): <= {plan.acceptance_number_ac} defects")
    print(f"Rejection Number (Re):  >= {plan.rejection_number_re} defects")
    print(f"Rationale: {plan.rationale}")
    print("=" * 60)

def cmd_spc(args):
    import numpy as np
    np.random.seed(42)
    # Generate 10 subgroups of 5 around nominal
    subgroups = [(args.nominal + np.random.normal(0, args.std, 5)).tolist() for _ in range(10)]
    report = SPCEngine.calculate_xbar_r(subgroups, usl=args.usl, lsl=args.lsl, feature_name=args.feature)
    print("=" * 60)
    print(f"SPC ANALYSIS FOR FEATURE: {args.feature}")
    print("=" * 60)
    print(f"Upper Control Limit (UCL): {report.limits.ucl:.4f} mm")
    print(f"Center Line (CL):          {report.limits.cl:.4f} mm")
    print(f"Lower Control Limit (LCL): {report.limits.lcl:.4f} mm")
    print("-" * 60)
    print(f"Process Capability (Cpk):  {report.capability.cpk:.2f}")
    print(f"Potential Capability (Cp): {report.capability.cp:.2f}")
    print(f"Status:                    {report.capability.status}")
    if report.predictive_drift.drift_detected:
        print(f"Predictive Drift:          {report.predictive_drift.forecast_warning}")
    print("=" * 60)

def cmd_copilot(args):
    db = SessionLocal()
    products = [{"product_code": p.product_code, "name": p.name, "active_cad_version": p.active_cad_version} for p in db.query(Product).all()]
    db.close()
    resp = AIQualityCopilotEngine.process_query(query=args.query, products=products)
    print("=" * 60)
    print("AI QUALITY COPILOT (GROUNDED RAG)")
    print("=" * 60)
    print(f"Query: {args.query}\n")
    print(f"Answer:\n{resp.answer}\n")
    print("-" * 60)
    print(f"Verified Citations ({len(resp.citations)}):")
    for c in resp.citations:
        print(f"  [{c.source_type}] {c.reference_id}: {c.excerpt}")
    print("=" * 60)

def main():
    parser = argparse.ArgumentParser(description="VisionInspect OS — Enterprise Industrial Metrology CLI")
    subparsers = parser.add_subparsers(dest="command", help="Available commands")

    # Status
    subparsers.add_parser("status", help="Display system status and asset counts")

    # Reconstruct
    p_recon = subparsers.add_parser("reconstruct", help="Reconstruct 3D CAD model from 2D drawing / image")
    p_recon.add_argument("--image", required=True, help="Path to input image/drawing")

    # Plan
    p_plan = subparsers.add_parser("plan", help="Compute ISO 2859-1 or C=0 sampling plan")
    p_plan.add_argument("--lot", type=int, default=1000, help="Production lot size")
    p_plan.add_argument("--type", default="ISO_2859_1_NORMAL", choices=["ISO_2859_1_NORMAL", "ISO_2859_1_TIGHTENED", "ZERO_ACCEPTANCE_C0", "FULL_100_PERCENT"])
    p_plan.add_argument("--aql", type=float, default=1.0, help="AQL percentage threshold")

    # SPC
    p_spc = subparsers.add_parser("spc", help="Run Statistical Process Control analysis")
    p_spc.add_argument("--feature", default="Bore_Diameter", help="Feature name")
    p_spc.add_argument("--nominal", type=float, default=50.0, help="Nominal dimension mm")
    p_spc.add_argument("--usl", type=float, default=50.05, help="Upper spec limit mm")
    p_spc.add_argument("--lsl", type=float, default=49.95, help="Lower spec limit mm")
    p_spc.add_argument("--std", type=float, default=0.005, help="Process std dev mm")

    # Copilot
    p_copilot = subparsers.add_parser("copilot", help="Query Grounded AI Quality Copilot")
    p_copilot.add_argument("--query", required=True, help="Natural language query")

    args = parser.parse_args()
    if args.command == "status":
        cmd_status(args)
    elif args.command == "reconstruct":
        cmd_reconstruct(args)
    elif args.command == "plan":
        cmd_plan(args)
    elif args.command == "spc":
        cmd_spc(args)
    elif args.command == "copilot":
        cmd_copilot(args)
    else:
        parser.print_help()

if __name__ == "__main__":
    main()
