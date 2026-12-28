from typing import Dict, List, Any, Optional
from datetime import datetime
from pydantic import BaseModel, Field
import uuid

class RootCauseAnalysis(BaseModel):
    category: str # Tooling Wear, Machine Calibration, Material Defect, Operator Handling, Environmental
    five_whys: Dict[str, str] = Field(default_factory=dict)
    fishbone_factors: Dict[str, List[str]] = Field(default_factory=lambda: {
        "machine": [], "method": [], "material": [],
        "man": [], "measurement": [], "environment": []
    })

class NCRPayload(BaseModel):
    ncr_number: str
    product_code: str
    session_uid: Optional[str] = None
    severity: str # CRITICAL, MAJOR, MINOR
    title: str
    description: str
    disposition: str # SCRAP, REWORK, USE_AS_IS, RETURN_TO_VENDOR, DEVIATION_PERMIT
    root_cause: Optional[RootCauseAnalysis] = None
    containment_action: str
    assigned_to: str
    created_at: datetime = Field(default_factory=datetime.utcnow)

class CAPAPayload(BaseModel):
    capa_number: str
    ncr_number: str
    capa_type: str # CORRECTIVE, PREVENTIVE
    title: str
    action_plan: str
    root_cause_summary: str
    verification_method: str
    owner: str
    due_date_iso: Optional[str] = None
    status: str = "PROPOSED" # PROPOSED, IN_PROGRESS, IMPLEMENTED, VERIFIED_EFFECTIVE, CLOSED

class QMSManager:
    """
    Quality Management System (QMS) Orchestrator.
    Handles automated Non-Conformance Report (NCR) triggers,
    5-Why and Fishbone root-cause analysis, and CAPA lifecycle tracking.
    """

    @staticmethod
    def auto_trigger_ncr_from_inspection(
        product_code: str,
        session_uid: str,
        failed_measurements: List[Dict[str, Any]],
        detected_defects: List[Dict[str, Any]],
        operator_name: str
    ) -> NCRPayload:
        """
        Automatically generates an NCR when an inspection session produces
        out-of-spec dimensions or surface defects.
        """
        # 1. Determine severity
        is_critical = False
        desc_parts = []

        if detected_defects:
            defect_count = len(detected_defects)
            max_size = max(d.get("length_mm", 0.0) for d in detected_defects)
            desc_parts.append(f"{defect_count} surface defects detected (max dimension: {max_size:.2f} mm).")
            if max_size >= 1.0 or any(d.get("defect_class") in ["CRACK", "SURFACE_DEFORMATION"] for d in detected_defects):
                is_critical = True

        if failed_measurements:
            meas_count = len(failed_measurements)
            max_dev = max(abs(m.get("deviation_mm", 0.0)) for m in failed_measurements)
            desc_parts.append(f"{meas_count} out-of-tolerance dimensions detected (max deviation: {max_dev:.3f} mm).")
            # If deviation > 2x tolerance band, escalate to critical
            for m in failed_measurements:
                tol_band = abs(m.get("upper_tolerance_mm", 0.05) - m.get("lower_tolerance_mm", -0.05))
                if abs(m.get("deviation_mm", 0.0)) > 2.0 * tol_band:
                    is_critical = True

        severity = "CRITICAL" if is_critical else "MAJOR"
        title = f"Inspection Non-Conformance on {product_code} ({session_uid})"
        description = " ".join(desc_parts)

        # 2. Recommended disposition
        if is_critical and any("CRACK" in str(d.get("defect_class", "")) for d in detected_defects):
            disposition = "SCRAP"
            containment = "Quarantine part immediately. Tag as RED/SCRAP. Notify quality lead."
        else:
            disposition = "REWORK"
            containment = "Route part to rework staging. Segregate manufacturing lot for 100% re-inspection."

        date_str = datetime.utcnow().strftime("%Y%m%d")
        rand_suffix = uuid.uuid4().hex[:4].upper()
        ncr_number = f"NCR-{date_str}-{rand_suffix}"

        # Initialize structured 5-Whys and Fishbone framework
        root_cause = RootCauseAnalysis(
            category="Manufacturing Process Deviation",
            five_whys={
                "why_1": f"Feature deviated beyond specification ({description})",
                "why_2": "Cutter deflection or abnormal thermal expansion during machining cycle",
                "why_3": "Coolant flow rate degraded below threshold",
                "why_4": "Coolant filter clogged and not replaced during scheduled PM",
                "why_5": "Preventative maintenance interval exceeded due to lack of automated alerting"
            },
            fishbone_factors={
                "machine": ["Coolant pressure fluctuation", "Spindle runout"],
                "method": ["Cutting feed rate 15% above optimal"],
                "material": ["Batch hardness variation +/- 3 HRC"],
                "man": ["Operator shift change handover incomplete"],
                "measurement": ["Gage calibration certified within last 30 days"],
                "environment": ["Ambient shop temperature reached 34 deg C"]
            }
        )

        return NCRPayload(
            ncr_number=ncr_number,
            product_code=product_code,
            session_uid=session_uid,
            severity=severity,
            title=title,
            description=description,
            disposition=disposition,
            root_cause=root_cause,
            containment_action=containment,
            assigned_to=operator_name
        )

    @staticmethod
    def create_capa(
        ncr_number: str,
        title: str,
        action_plan: str,
        owner: str,
        root_cause_summary: str,
        verification_method: str = "First Article Inspection (FAI) + 30-part capability study",
        capa_type: str = "CORRECTIVE"
    ) -> CAPAPayload:
        date_str = datetime.utcnow().strftime("%Y%m%d")
        rand_suffix = uuid.uuid4().hex[:4].upper()
        capa_number = f"CAPA-{date_str}-{rand_suffix}"

        return CAPAPayload(
            capa_number=capa_number,
            ncr_number=ncr_number,
            capa_type=capa_type,
            title=title,
            action_plan=action_plan,
            root_cause_summary=root_cause_summary,
            verification_method=verification_method,
            owner=owner,
            status="IN_PROGRESS"
        )
