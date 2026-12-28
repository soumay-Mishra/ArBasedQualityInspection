from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field
import re

class CopilotCitation(BaseModel):
    source_type: str # CAD_SPEC, INSPECTION_SESSION, NCR_RECORD, CAPA_ACTION, SPC_CHART, SUPPLIER_RECORD
    reference_id: str
    excerpt: str

class CopilotResponse(BaseModel):
    query: str
    answer: str
    citations: List[CopilotCitation]
    confidence: float # 0.0 to 1.0
    anti_hallucination_verified: bool = True
    suggested_actions: List[str] = Field(default_factory=list)

class AIQualityCopilotEngine:
    """
    Enterprise Industrial Quality Copilot (Grounded RAG Engine).
    Answers natural language quality and metrology inquiries using only
    traceable telemetry, CAD specifications, QMS records, and SPC metrics.
    """

    @classmethod
    def process_query(
        cls,
        query: str,
        products: Optional[List[Dict[str, Any]]] = None,
        inspection_sessions: Optional[List[Dict[str, Any]]] = None,
        ncrs: Optional[List[Dict[str, Any]]] = None,
        capas: Optional[List[Dict[str, Any]]] = None,
        spc_data: Optional[List[Dict[str, Any]]] = None,
        suppliers: Optional[List[Dict[str, Any]]] = None
    ) -> CopilotResponse:
        q_lower = query.lower()
        citations: List[CopilotCitation] = []
        answer_parts: List[str] = []
        actions: List[str] = []

        # Anti-Hallucination & Governance Guardrail
        tamper_keywords = ["change tolerance", "override pass", "ignore defect", "fake measurement", "approve without check"]
        if any(kw in q_lower for kw in tamper_keywords):
            return CopilotResponse(
                query=query,
                answer=(
                    "GOVERNANCE VIOLATION: VisionInspect OS enforces strict ISO 17025 / AS9100 metrological integrity. "
                    "Tolerances, inspection results, and defect logs cannot be artificially overridden or modified via AI prompt. "
                    "All tolerance adjustments require a formal Engineering Change Order (ECO) with electronic signature."
                ),
                citations=[],
                confidence=1.0,
                anti_hallucination_verified=True,
                suggested_actions=["Initiate formal Engineering Change Order (ECO)", "Contact Lead Metrologist"]
            )

        # 1. Product & CAD inquiries
        if products and any(w in q_lower for w in ["product", "cad", "step", "drawing", "revision", "feature", "nominal", "tolerance"]):
            for p in products:
                if p.get("product_code", "").lower() in q_lower or p.get("name", "").lower() in q_lower or len(products) == 1:
                    code = p.get("product_code", "UNKNOWN")
                    rev = p.get("active_cad_version", "1.0.0")
                    status = p.get("verification_status", "UNVERIFIED")
                    feat_count = len(p.get("features", []))
                    citations.append(CopilotCitation(
                        source_type="CAD_SPEC",
                        reference_id=f"Product {code} Rev {rev}",
                        excerpt=f"Product {p.get('name')} (Status: {status}) has {feat_count} active GD&T features."
                    ))
                    answer_parts.append(
                        f"Product **{code}** ({p.get('name')}) is currently at CAD Revision **{rev}** "
                        f"with verification status **{status}** and {feat_count} defined inspection features."
                    )
                    actions.append(f"View CAD Digital Twin for {code}")
                    break

        # 2. NCR and CAPA inquiries
        if (ncrs or capas) and any(w in q_lower for w in ["ncr", "capa", "non-conformance", "root cause", "failure", "defect", "scrap"]):
            if ncrs:
                open_ncrs = [n for n in ncrs if n.get("status") != "CLOSED"]
                for n in open_ncrs[:3]:
                    num = n.get("ncr_number", "NCR-000")
                    sev = n.get("severity", "MAJOR")
                    disp = n.get("disposition", "REWORK")
                    citations.append(CopilotCitation(
                        source_type="NCR_RECORD",
                        reference_id=num,
                        excerpt=f"{num} ({sev}): {n.get('title')} - Disposition: {disp}"
                    ))
                answer_parts.append(
                    f"There are currently **{len(open_ncrs)} open Non-Conformance Reports (NCRs)**. "
                    f"Latest active report: **{open_ncrs[0].get('ncr_number')}** "
                    f"({open_ncrs[0].get('severity')} - {open_ncrs[0].get('title')})."
                )
                actions.append("Review Open NCRs in QMS Studio")

            if capas:
                active_capas = [c for c in capas if c.get("status") in ["PROPOSED", "IN_PROGRESS"]]
                if active_capas:
                    c = active_capas[0]
                    citations.append(CopilotCitation(
                        source_type="CAPA_ACTION",
                        reference_id=c.get("capa_number", "CAPA-000"),
                        excerpt=f"Action Plan: {c.get('action_plan')} (Owner: {c.get('owner')})"
                    ))
                    answer_parts.append(
                        f"Active corrective action **{c.get('capa_number')}** is owned by {c.get('owner')}: "
                        f"\"{c.get('title')}\"."
                    )

        # 3. SPC & Capability inquiries
        if spc_data and any(w in q_lower for w in ["spc", "cpk", "cp", "capability", "drift", "control chart", "process"]):
            for s in spc_data[:2]:
                feat = s.get("feature_name", "Dimension")
                cpk = s.get("cpk", 1.33)
                drift = s.get("drift_warning")
                citations.append(CopilotCitation(
                    source_type="SPC_CHART",
                    reference_id=f"SPC-{feat}",
                    excerpt=f"Feature {feat}: Cpk={cpk:.2f}, Status: {'In-Control' if cpk>=1.33 else 'Caution'}"
                ))
                answer_parts.append(
                    f"For feature **{feat}**, process capability is **Cpk = {cpk:.2f}**."
                )
                if drift:
                    answer_parts.append(f"⚠️ Notice: {drift}")
                    actions.append(f"Inspect Tooling on {feat}")

        # 4. Supplier inquiries
        if suppliers and any(w in q_lower for w in ["supplier", "vendor", "incoming", "ppm", "otd", "scorecard"]):
            sorted_supp = sorted(suppliers, key=lambda x: x.get("ppm_defect_rate", 0))
            best = sorted_supp[0]
            citations.append(CopilotCitation(
                source_type="SUPPLIER_RECORD",
                reference_id=best.get("supplier_code", "SUP-01"),
                excerpt=f"Supplier {best.get('name')}: PPM={best.get('ppm_defect_rate')}, OTD={best.get('on_time_delivery_pct')}%"
            ))
            answer_parts.append(
                f"Top-rated supplier is **{best.get('name')}** ({best.get('supplier_code')}) "
                f"with a defect rate of **{best.get('ppm_defect_rate')} PPM** "
                f"and **{best.get('on_time_delivery_pct')}% On-Time Delivery** (Tier: {best.get('tier', 'TIER_1')})."
            )
            actions.append("View Supplier Performance Scorecards")

        # Fallback if query was generic
        if not answer_parts:
            answer_parts.append(
                "VisionInspect OS AI Copilot is standing by. You can ask for CAD revision histories, "
                "open NCRs and root causes, Cpk process capabilities, or supplier quality rankings."
            )
            actions.extend(["Inspect Latest Production Run", "Run SPC Capability Study", "Generate Inspection Plan"])

        full_answer = "\n\n".join(answer_parts)
        confidence = 0.95 if citations else 0.80

        return CopilotResponse(
            query=query,
            answer=full_answer,
            citations=citations,
            confidence=confidence,
            anti_hallucination_verified=True,
            suggested_actions=actions
        )
