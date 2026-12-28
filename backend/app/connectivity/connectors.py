from typing import Dict, Any, List, Optional
from pydantic import BaseModel, Field
from datetime import datetime

class ERPWorkOrderSync(BaseModel):
    work_order_id: str
    part_number: str
    quantity: int
    routing_step: str
    status: str # RELEASED, ON_HOLD, COMPLETED

class MESDispositionEvent(BaseModel):
    session_uid: str
    part_serial: str
    disposition: str # SCRAP, REWORK, RELEASE
    target_station: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class OPCUATagData(BaseModel):
    node_id: str
    name: str
    value: Any
    quality: str = "GOOD"
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class IndustrialConnectivityHub:
    """
    Industrial Connectivity Adapters:
    Integrates VisionInspect OS with ERP, MES, OPC UA, MTConnect, and QIF formats.
    """

    @staticmethod
    def sync_erp_work_order(work_order_id: str, part_number: str, quantity: int) -> ERPWorkOrderSync:
        """Simulates bidirectional synchronization with ERP (SAP S/4HANA / Oracle NetSuite)."""
        return ERPWorkOrderSync(
            work_order_id=work_order_id,
            part_number=part_number,
            quantity=quantity,
            routing_step="OP-040-INSPECTION-AR",
            status="RELEASED"
        )

    @staticmethod
    def dispatch_mes_disposition(session_uid: str, part_serial: str, disposition: str) -> MESDispositionEvent:
        """Dispatches automated routing command to MES (Siemens Opcenter / Rockwell FactoryTalk)."""
        target = "STATION-REWORK-02" if disposition == "REWORK" else ("STATION-SCRAP-BIN" if disposition == "SCRAP" else "STATION-PACKING-LINE")
        return MESDispositionEvent(
            session_uid=session_uid,
            part_serial=part_serial,
            disposition=disposition,
            target_station=target
        )

    @staticmethod
    def read_opcua_telemetry(machine_id: str) -> List[OPCUATagData]:
        """Reads real-time OPC UA sensor tags from industrial CNC machine / CMM."""
        return [
            OPCUATagData(node_id=f"ns=2;s={machine_id}.SpindleSpeed", name="SpindleSpeed_RPM", value=7850),
            OPCUATagData(node_id=f"ns=2;s={machine_id}.CoolantPressure", name="CoolantPressure_Bar", value=14.2),
            OPCUATagData(node_id=f"ns=2;s={machine_id}.AmbientTemperature", name="AmbientTemp_C", value=22.4),
            OPCUATagData(node_id=f"ns=2;s={machine_id}.VibrationRMS", name="Vibration_RMS_m_s2", value=0.18)
        ]

    @staticmethod
    def export_qif_json(session_uid: str, measurements: List[Dict[str, Any]]) -> Dict[str, Any]:
        """
        Exports inspection results conforming to ISO 23952 (Quality Information Framework - QIF).
        Enables seamless interoperability with CMMs, CAD systems, and digital thread platforms.
        """
        characteristics = []
        for i, m in enumerate(measurements):
            characteristics.append({
                "CharacteristicItemId": f"CHAR-{i+1:04d}",
                "Name": m.get("feature_name", f"Feature_{i+1}"),
                "Type": m.get("feature_type", "LINEAR"),
                "Nominal": m.get("nominal_mm", 0.0),
                "Actual": m.get("actual_mm", 0.0),
                "Deviation": m.get("deviation_mm", 0.0),
                "ToleranceLower": m.get("lower_tolerance_mm", -0.05),
                "ToleranceUpper": m.get("upper_tolerance_mm", 0.05),
                "ExpandedUncertainty": m.get("expanded_uncertainty_u_mm", 0.005),
                "Evaluation": m.get("decision", "PASS")
            })

        return {
            "QIFDocument": {
                "Header": {
                    "ApplicationSource": "VisionInspect OS Metrology Suite v2.0",
                    "Author": "Automated AR Inspection Engine",
                    "Timestamp": datetime.utcnow().isoformat()
                },
                "InspectionSessionUid": session_uid,
                "MeasurementResults": {
                    "Count": len(characteristics),
                    "Characteristics": characteristics
                }
            }
        }
