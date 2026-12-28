import re
from typing import List, Dict, Any, Optional
from backend.app.models.product import FeatureType
from backend.app.schemas.cad import ExtractedDimension

class DimensionOCRExtractor:
    """
    Parses dimension strings, GD&T callouts, and tolerance notations
    from engineering drawings according to ISO 1101 / ASME Y14.5.
    """
    # Regex patterns for engineering dimensions
    # Matches: "120.0 ± 0.05", "Ø 50.0 +/- 0.02", "R 15.5 +0.1/-0.05", "50.8 +0.02 -0.01", "4x Ø 8.5"
    PATTERNS = [
        # Pattern with explicit diameter/radius symbol and bilateral tolerance
        r"(?P<multiplier>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)?\s*(?P<nominal>\d+\.?\d*)\s*(?:[±\u00b1]|\+/-)\s*(?P<tol>\d+\.?\d*)",
        # Pattern with unilateral limit tolerances (+tol/-tol)
        r"(?P<multiplier>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)?\s*(?P<nominal>\d+\.?\d*)\s*\+\s*(?P<utol>\d+\.?\d*)\s*/?\s*-\s*(?P<ltol>\d+\.?\d*)",
        # Pattern with standalone diameter/radius
        r"(?P<multiplier>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)\s*(?P<nominal>\d+\.?\d*)",
        # Pattern with standalone linear dimension
        r"^(?P<nominal>\d+\.?\d*)\s*(?:mm)?$"
    ]

    def parse_annotation(self, text: str, view: str = "FRONT", feature_name_prefix: str = "DIM") -> Optional[ExtractedDimension]:
        cleaned = text.strip().replace(" ", " ")
        
        # 1. Bilateral tolerance: e.g. "Ø 50.0 ± 0.05"
        m1 = re.search(r"(?P<mult>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)?\s*(?P<nom>\d+\.?\d*)\s*(?:[±\u00b1]|\+/-)\s*(?P<tol>\d+\.?\d*)", cleaned, re.IGNORECASE)
        if m1:
            nominal = float(m1.group("nom"))
            tol = float(m1.group("tol"))
            prefix = (m1.group("prefix") or "").upper()
            feat_type = FeatureType.DIAMETER if ("Ø" in prefix or "DIA" in prefix) else (
                FeatureType.RADIUS if ("R" in prefix or "RAD" in prefix) else FeatureType.LINEAR
            )
            return ExtractedDimension(
                feature_name=f"{feature_name_prefix}_{feat_type.value}_{int(nominal)}",
                nominal_value_mm=nominal,
                upper_tolerance_mm=tol,
                lower_tolerance_mm=-tol,
                feature_type=feat_type,
                view=view,
                raw_ocr_text=text,
                confidence=0.96
            )

        # 2. Unilateral tolerance: e.g. "120.0 +0.1/-0.05"
        m2 = re.search(r"(?P<mult>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)?\s*(?P<nom>\d+\.?\d*)\s*\+\s*(?P<utol>\d+\.?\d*)\s*/?\s*-\s*(?P<ltol>\d+\.?\d*)", cleaned, re.IGNORECASE)
        if m2:
            nominal = float(m2.group("nom"))
            utol = float(m2.group("utol"))
            ltol = -float(m2.group("ltol"))
            prefix = (m2.group("prefix") or "").upper()
            feat_type = FeatureType.DIAMETER if ("Ø" in prefix or "DIA" in prefix) else FeatureType.LINEAR
            return ExtractedDimension(
                feature_name=f"{feature_name_prefix}_{feat_type.value}_{int(nominal)}",
                nominal_value_mm=nominal,
                upper_tolerance_mm=utol,
                lower_tolerance_mm=ltol,
                feature_type=feat_type,
                view=view,
                raw_ocr_text=text,
                confidence=0.95
            )

        # 3. Simple diameter: e.g. "Ø 25.4" (applies standard ISO general tolerance +/- 0.1 mm)
        m3 = re.search(r"(?P<mult>\d+x\s*)?(?P<prefix>[ØR\u00d8]|DIA|RAD)\s*(?P<nom>\d+\.?\d*)", cleaned, re.IGNORECASE)
        if m3:
            nominal = float(m3.group("nom"))
            prefix = m3.group("prefix").upper()
            feat_type = FeatureType.DIAMETER if ("Ø" in prefix or "DIA" in prefix) else FeatureType.RADIUS
            return ExtractedDimension(
                feature_name=f"{feature_name_prefix}_{feat_type.value}_{int(nominal)}",
                nominal_value_mm=nominal,
                upper_tolerance_mm=0.1,  # ISO 2768-m default
                lower_tolerance_mm=-0.1,
                feature_type=feat_type,
                view=view,
                raw_ocr_text=text,
                confidence=0.92
            )

        # 4. Simple numeric linear: e.g. "75.0"
        m4 = re.search(r"^(?P<nom>\d+\.?\d*)$", cleaned)
        if m4:
            nominal = float(m4.group("nom"))
            return ExtractedDimension(
                feature_name=f"{feature_name_prefix}_LINEAR_{int(nominal)}",
                nominal_value_mm=nominal,
                upper_tolerance_mm=0.1,
                lower_tolerance_mm=-0.1,
                feature_type=FeatureType.LINEAR,
                view=view,
                raw_ocr_text=text,
                confidence=0.90
            )

        return None

    def extract_from_ocr_stream(self, ocr_results: List[Dict[str, Any]]) -> List[ExtractedDimension]:
        """
        Processes a list of detected text boxes from EasyOCR / OCR pipeline.
        ocr_results format: [{"text": "...", "bbox": [...], "confidence": 0.9}]
        """
        extracted = []
        for idx, item in enumerate(ocr_results):
            text = item.get("text", "")
            view = item.get("view", "FRONT")
            dim = self.parse_annotation(text, view=view, feature_name_prefix=f"FEATURE_{idx+1}")
            if dim:
                extracted.append(dim)
        return extracted
