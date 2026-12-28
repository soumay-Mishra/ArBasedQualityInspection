from typing import Dict, List, Any, Optional
from pydantic import BaseModel, Field
from datetime import datetime

class FeatureDelta(BaseModel):
    feature_name: str
    change_type: str # ADDED, REMOVED, MODIFIED, UNCHANGED
    old_nominal: Optional[float] = None
    new_nominal: Optional[float] = None
    delta_nominal_mm: Optional[float] = None
    old_tolerance_band_mm: Optional[float] = None
    new_tolerance_band_mm: Optional[float] = None
    tolerance_tightened: bool = False
    risk_level: str = "LOW" # LOW, MEDIUM, HIGH, CRITICAL

class GeometricDelta(BaseModel):
    old_bounding_box_mm: List[float] = Field(default_factory=list) # [dx, dy, dz]
    new_bounding_box_mm: List[float] = Field(default_factory=list)
    delta_dimensions_mm: List[float] = Field(default_factory=list) # [ddx, ddy, ddz]
    volume_change_percentage: float = 0.0

class CADRevisionImpactReport(BaseModel):
    product_code: str
    product_name: str
    previous_version: str
    new_version: str
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    
    overall_risk: str = "LOW" # LOW, MEDIUM, HIGH, CRITICAL
    engineering_approval_required: bool = True
    
    geometric_delta: GeometricDelta
    feature_deltas: List[FeatureDelta]
    
    affected_feature_count: int = 0
    added_features: List[str] = Field(default_factory=list)
    removed_features: List[str] = Field(default_factory=list)
    modified_features: List[str] = Field(default_factory=list)
    
    affected_inspection_plans: List[str] = Field(default_factory=list)
    historical_sessions_flagged_count: int = 0
    
    recommendation: str
    audit_notes: str

class CADChangeImpactAnalyzer:
    """
    Analyzes differences between two CAD revisions (N-1 vs N) to determine
    the impact on dimensional metrology, GD&T tolerances, and active inspection plans.
    Strictly enforces ISO 9001 / AS9100 engineering change traceability.
    """

    @staticmethod
    def analyze_revisions(
        product_code: str,
        product_name: str,
        prev_cad_metadata: Dict[str, Any],
        new_cad_metadata: Dict[str, Any],
        active_inspection_plans: Optional[List[Dict[str, Any]]] = None,
        historical_session_count: int = 0
    ) -> CADRevisionImpactReport:
        active_inspection_plans = active_inspection_plans or []
        
        # 1. Geometric Bounding Box Delta
        prev_bbox = prev_cad_metadata.get("bounding_box_mm", [100.0, 100.0, 100.0])
        new_bbox = new_cad_metadata.get("bounding_box_mm", [100.0, 100.0, 100.0])
        
        ddx = round(new_bbox[0] - prev_bbox[0], 4)
        ddy = round(new_bbox[1] - prev_bbox[1], 4)
        ddz = round(new_bbox[2] - prev_bbox[2], 4)
        
        prev_vol = prev_bbox[0] * prev_bbox[1] * prev_bbox[2]
        new_vol = new_bbox[0] * new_bbox[1] * new_bbox[2]
        vol_pct = round(((new_vol - prev_vol) / max(prev_vol, 1e-6)) * 100.0, 2)
        
        geom_delta = GeometricDelta(
            old_bounding_box_mm=prev_bbox,
            new_bounding_box_mm=new_bbox,
            delta_dimensions_mm=[ddx, ddy, ddz],
            volume_change_percentage=vol_pct
        )

        # 2. Feature-Level Comparison
        prev_features: Dict[str, Dict[str, Any]] = {
            f["name"]: f for f in prev_cad_metadata.get("features", [])
        }
        new_features: Dict[str, Dict[str, Any]] = {
            f["name"]: f for f in new_cad_metadata.get("features", [])
        }

        all_names = set(prev_features.keys()).union(set(new_features.keys()))
        feature_deltas: List[FeatureDelta] = []
        added_list = []
        removed_list = []
        modified_list = []
        
        max_risk_score = 0 # 0=LOW, 1=MEDIUM, 2=HIGH, 3=CRITICAL

        for name in sorted(all_names):
            if name not in prev_features:
                # ADDED feature
                nf = new_features[name]
                band = (nf.get("upper_tol", 0.05) - nf.get("lower_tol", -0.05))
                feature_deltas.append(FeatureDelta(
                    feature_name=name,
                    change_type="ADDED",
                    new_nominal=nf.get("nominal", 0.0),
                    new_tolerance_band_mm=round(band, 4),
                    risk_level="MEDIUM"
                ))
                added_list.append(name)
                max_risk_score = max(max_risk_score, 1)

            elif name not in new_features:
                # REMOVED feature - High/Critical risk for existing inspection plans
                pf = prev_features[name]
                band = (pf.get("upper_tol", 0.05) - pf.get("lower_tol", -0.05))
                feature_deltas.append(FeatureDelta(
                    feature_name=name,
                    change_type="REMOVED",
                    old_nominal=pf.get("nominal", 0.0),
                    old_tolerance_band_mm=round(band, 4),
                    risk_level="CRITICAL"
                ))
                removed_list.append(name)
                max_risk_score = max(max_risk_score, 3)

            else:
                # Both exist - check nominal and tolerances
                pf = prev_features[name]
                nf = new_features[name]
                p_nom = pf.get("nominal", 0.0)
                n_nom = nf.get("nominal", 0.0)
                d_nom = round(n_nom - p_nom, 4)
                
                p_band = round(pf.get("upper_tol", 0.05) - pf.get("lower_tol", -0.05), 4)
                n_band = round(nf.get("upper_tol", 0.05) - nf.get("lower_tol", -0.05), 4)
                
                tightened = n_band < p_band
                
                if abs(d_nom) > 1e-4 or abs(n_band - p_band) > 1e-4:
                    risk = "LOW"
                    if tightened:
                        risk = "HIGH"
                        max_risk_score = max(max_risk_score, 2)
                    elif abs(d_nom) > 0.5:
                        risk = "CRITICAL"
                        max_risk_score = max(max_risk_score, 3)
                    elif abs(d_nom) > 0.05:
                        risk = "MEDIUM"
                        max_risk_score = max(max_risk_score, 1)
                        
                    feature_deltas.append(FeatureDelta(
                        feature_name=name,
                        change_type="MODIFIED",
                        old_nominal=p_nom,
                        new_nominal=n_nom,
                        delta_nominal_mm=d_nom,
                        old_tolerance_band_mm=p_band,
                        new_tolerance_band_mm=n_band,
                        tolerance_tightened=tightened,
                        risk_level=risk
                    ))
                    modified_list.append(name)
                else:
                    feature_deltas.append(FeatureDelta(
                        feature_name=name,
                        change_type="UNCHANGED",
                        old_nominal=p_nom,
                        new_nominal=n_nom,
                        delta_nominal_mm=0.0,
                        old_tolerance_band_mm=p_band,
                        new_tolerance_band_mm=n_band,
                        tolerance_tightened=False,
                        risk_level="LOW"
                    ))

        # 3. Affected Inspection Plans Identification
        changed_or_removed = set(removed_list).union(set(modified_list))
        affected_plans = []
        for plan in active_inspection_plans:
            plan_features = set(plan.get("features", []))
            if plan_features.intersection(changed_or_removed):
                affected_plans.append(plan.get("plan_code", "UNKNOWN_PLAN"))

        # 4. Overall Risk Categorization
        risk_map = {0: "LOW", 1: "MEDIUM", 2: "HIGH", 3: "CRITICAL"}
        overall_risk = risk_map[max_risk_score]

        # 5. Recommendation Synthesis
        if overall_risk == "CRITICAL":
            recom = (
                f"MANDATORY ACTION: Engineering review required. {len(removed_list)} features removed and/or "
                f"major nominal shifts detected. Suspend active production runs on {product_code}. "
                f"Update affected inspection plans ({', '.join(affected_plans) if affected_plans else 'None'}) "
                "and execute complete First Article Inspection (FAI) per AS9102."
            )
        elif overall_risk == "HIGH":
            recom = (
                f"TOLERANCE TIGHTENING DETECTED: Review metrology tool capability (Gage R&R) for modified features. "
                f"Update {len(affected_plans)} affected inspection plans before releasing CAD revision."
            )
        elif overall_risk == "MEDIUM":
            recom = (
                f"Feature additions or minor modifications detected ({len(added_list)} added, {len(modified_list)} modified). "
                "Review inspection checklists and update AR guidance anchors."
            )
        else:
            recom = "Minor or cosmetic CAD revision. No critical GD&T or tolerance impact detected."

        audit = (
            f"Automated CAD Impact Analysis completed for {product_code}: "
            f"Rev {prev_cad_metadata.get('version', '1.0')} -> Rev {new_cad_metadata.get('version', '2.0')}. "
            f"Flagged {historical_session_count} historical inspection sessions referencing superseded revision."
        )

        return CADRevisionImpactReport(
            product_code=product_code,
            product_name=product_name,
            previous_version=prev_cad_metadata.get("version", "1.0.0"),
            new_version=new_cad_metadata.get("version", "2.0.0"),
            overall_risk=overall_risk,
            engineering_approval_required=True,
            geometric_delta=geom_delta,
            feature_deltas=feature_deltas,
            affected_feature_count=len(added_list) + len(removed_list) + len(modified_list),
            added_features=added_list,
            removed_features=removed_list,
            modified_features=modified_list,
            affected_inspection_plans=affected_plans,
            historical_sessions_flagged_count=historical_session_count,
            recommendation=recom,
            audit_notes=audit
        )
