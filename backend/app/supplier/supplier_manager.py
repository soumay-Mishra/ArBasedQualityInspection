from typing import List, Dict, Any, Optional
from pydantic import BaseModel, Field
from datetime import datetime

class SupplierScorecard(BaseModel):
    supplier_code: str
    supplier_name: str
    total_parts_received: int
    total_defects: int
    ppm_defect_rate: float
    on_time_delivery_pct: float
    audit_score: float
    composite_score: float
    rating_tier: str # PREFERRED_A, APPROVED_B, CONDITIONAL_C, DISQUALIFIED_D
    recommendation: str

class LotInspectionDecision(BaseModel):
    lot_number: str
    supplier_code: str
    product_code: str
    lot_size: int
    sample_size: int
    defect_count: int
    acceptance_number_ac: int
    rejection_number_re: int
    decision: str # ACCEPTED, REJECTED
    action_required: str

class SupplierManager:
    """
    Supplier Quality Management (SQM) Engine.
    Evaluates incoming supplier lots and computes ISO/IATF 16949 supplier scorecards.
    """

    @staticmethod
    def evaluate_incoming_lot(
        lot_number: str,
        supplier_code: str,
        product_code: str,
        lot_size: int,
        sample_size: int,
        defect_count: int,
        ac: int = 1,
        re: int = 2
    ) -> LotInspectionDecision:
        if defect_count <= ac:
            decision = "ACCEPTED"
            action = "Release lot to manufacturing stock."
        else:
            decision = "REJECTED"
            action = f"Quarantine lot {lot_number}. Issue Supplier Corrective Action Request (SCAR) to {supplier_code}."

        return LotInspectionDecision(
            lot_number=lot_number,
            supplier_code=supplier_code,
            product_code=product_code,
            lot_size=lot_size,
            sample_size=sample_size,
            defect_count=defect_count,
            acceptance_number_ac=ac,
            rejection_number_re=re,
            decision=decision,
            action_required=action
        )

    @staticmethod
    def calculate_scorecard(
        supplier_code: str,
        supplier_name: str,
        total_received: int,
        defects_found: int,
        on_time_shipments: int,
        total_shipments: int,
        audit_score: float
    ) -> SupplierScorecard:
        total_received = max(total_received, 1)
        total_shipments = max(total_shipments, 1)

        ppm = round((defects_found / total_received) * 1_000_000, 1)
        otd = round((on_time_shipments / total_shipments) * 100.0, 1)

        # Composite score weighting: 50% Quality (PPM), 30% Delivery (OTD), 20% Audit
        # Quality score: 100 at 0 PPM, decreases linearly to 0 at 50,000 PPM
        quality_score = max(0.0, 100.0 - (ppm / 500.0))
        composite = round((0.50 * quality_score) + (0.30 * otd) + (0.20 * audit_score), 1)

        if composite >= 90.0 and ppm <= 1000:
            tier = "PREFERRED_A"
            recom = "Top-tier supplier. Eligible for dock-to-stock skip-lot inspection."
        elif composite >= 80.0:
            tier = "APPROVED_B"
            recom = "Standard approved vendor. Maintain normal incoming inspection sampling."
        elif composite >= 70.0:
            tier = "CONDITIONAL_C"
            recom = "Probationary status. Tightened sampling inspection and supplier audit required."
        else:
            tier = "DISQUALIFIED_D"
            recom = "Disqualified for critical aerospace/automotive assemblies. Suspend procurement."

        return SupplierScorecard(
            supplier_code=supplier_code,
            supplier_name=supplier_name,
            total_parts_received=total_received,
            total_defects=defects_found,
            ppm_defect_rate=ppm,
            on_time_delivery_pct=otd,
            audit_score=audit_score,
            composite_score=composite,
            rating_tier=tier,
            recommendation=recom
        )
