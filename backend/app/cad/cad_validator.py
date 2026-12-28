from typing import Dict, Any, List
import numpy as np
from backend.app.schemas.cad import ExtractedDimension, CADValidationReport, ValidationCheck
from backend.app.models.product import VerificationStatus, FeatureType

class CADValidator:
    """
    Validates reconstructed 3D geometry against source drawing dimensions.
    Enforces tolerance consistency and flags missing/ambiguous features.
    """
    def validate_geometry(
        self,
        reconstruction_result: Dict[str, Any],
        dimensions: List[ExtractedDimension]
    ) -> CADValidationReport:
        checks: List[ValidationCheck] = []
        all_passed = True
        
        bbox = reconstruction_result.get("bounding_box", {})
        lx = bbox.get("length_x_mm", 0.0)
        ly = bbox.get("height_y_mm", 0.0)
        lz = bbox.get("depth_z_mm", 0.0)

        holes = reconstruction_result.get("holes", [])
        
        for dim in dimensions:
            expected = dim.nominal_value_mm
            measured = 0.0
            check_name = dim.feature_name

            if dim.feature_type == FeatureType.LINEAR:
                # Compare against the closest bounding box dimension
                candidates = [lx, ly, lz]
                measured = min(candidates, key=lambda c: abs(c - expected))
            elif dim.feature_type in (FeatureType.DIAMETER, FeatureType.RADIUS):
                if holes:
                    measured = min([h["diameter_mm"] for h in holes], key=lambda h: abs(h - expected))
                else:
                    measured = 0.0

            discrepancy = measured - expected
            is_ok = (dim.lower_tolerance_mm <= discrepancy <= dim.upper_tolerance_mm)
            if not is_ok:
                all_passed = False

            checks.append(ValidationCheck(
                check_name=check_name,
                nominal_expected_mm=expected,
                model_measured_mm=measured,
                discrepancy_mm=round(discrepancy, 4),
                is_within_tolerance=is_ok
            ))

        is_complete = reconstruction_result.get("is_complete", False)
        requires_approval = not (is_complete and all_passed)
        
        if is_complete and all_passed:
            status = VerificationStatus.VERIFIED
            summary = "All geometric features reconstructed within drawing tolerances. Verified ready for AR inspection."
        elif not is_complete:
            status = VerificationStatus.UNVERIFIED
            summary = f"Reconstruction incomplete: {', '.join(reconstruction_result.get('missing_constraints', []))}. Requires engineering input."
        else:
            status = VerificationStatus.ENGINEER_CORRECTED
            summary = "Dimensional discrepancies detected against drawing tolerances. Engineer review and adjustment required."

        return CADValidationReport(
            status=status,
            checks=checks,
            all_tolerances_satisfied=all_passed,
            requires_engineer_approval=requires_approval,
            summary_message=summary
        )
