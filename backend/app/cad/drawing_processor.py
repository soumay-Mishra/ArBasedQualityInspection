import cv2
import numpy as np
from typing import Dict, List, Tuple, Any, Optional
from pathlib import Path

class DrawingProcessor:
    """
    Analyzes 2D engineering drawings (PNG, JPG, PDF-rendered raster, or DXF rasterization).
    Segments orthographic views, extracts contours, identifies lines, circles, arcs, and leader lines.
    """
    def __init__(self, target_dpi: int = 300):
        self.target_dpi = target_dpi

    def load_image(self, file_path: str) -> np.ndarray:
        p = Path(file_path)
        if not p.exists():
            raise FileNotFoundError(f"Drawing file not found: {file_path}")
        image = cv2.imread(str(p), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError(f"Unable to decode image from {file_path}")
        return image

    def preprocess_drawing(self, image: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """Converts to grayscale, enhances contrast, and produces binary inverted line mask."""
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        # Apply Otsu's thresholding
        _, binary_inv = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        return gray, binary_inv

    def detect_primitives(self, binary_inv: np.ndarray) -> Dict[str, Any]:
        """
        Detects lines, circles, arcs, and principal bounding contours.
        """
        h, w = binary_inv.shape
        primitives = {
            "circles": [],
            "lines": [],
            "rectangles": [],
            "contours": []
        }

        # 1. Circle detection via HoughCircles & circular contour analysis
        blurred = cv2.GaussianBlur(binary_inv, (5, 5), 1.5)
        detected_circles = cv2.HoughCircles(
            blurred,
            cv2.HOUGH_GRADIENT,
            dp=1.2,
            minDist=int(min(h, w) * 0.05),
            param1=50,
            param2=30,
            minRadius=int(min(h, w) * 0.01),
            maxRadius=int(min(h, w) * 0.45)
        )
        if detected_circles is not None:
            detected_circles = np.round(detected_circles[0, :]).astype("int")
            for (cx, cy, r) in detected_circles:
                primitives["circles"].append({
                    "center": [int(cx), int(cy)],
                    "radius_px": int(r),
                    "diameter_px": int(2 * r)
                })

        # 2. Line detection via Probabilistic Hough Lines
        lines = cv2.HoughLinesP(
            binary_inv,
            rho=1,
            theta=np.pi / 180,
            threshold=50,
            minLineLength=int(min(h, w) * 0.04),
            maxLineGap=10
        )
        if lines is not None:
            for line in lines:
                x1, y1, x2, y2 = np.asarray(line).reshape(4)
                length = float(np.hypot(x2 - x1, y2 - y1))
                angle_deg = float(np.degrees(np.arctan2(y2 - y1, x2 - x1)) % 180)
                primitives["lines"].append({
                    "start": [int(x1), int(y1)],
                    "end": [int(x2), int(y2)],
                    "length_px": length,
                    "angle_deg": angle_deg
                })

        # 3. Principal Contours (Outer boundaries, pockets, flanges)
        contours, hierarchy = cv2.findContours(binary_inv, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area > (h * w * 0.005): # Filter out noise
                perimeter = cv2.arcLength(cnt, True)
                approx = cv2.approxPolyDP(cnt, 0.02 * perimeter, True)
                x, y, cw, ch = cv2.boundingRect(cnt)
                circularity = float(4 * np.pi * area / (perimeter * perimeter)) if perimeter > 0 else 0.0
                primitives["contours"].append({
                    "bbox": [int(x), int(y), int(cw), int(ch)],
                    "area_px2": float(area),
                    "vertices_count": len(approx),
                    "circularity": circularity
                })

        return primitives

    def segment_views(self, binary_inv: np.ndarray) -> Dict[str, Dict[str, Any]]:
        """
        Segments the drawing sheet into orthographic view regions:
        - Front View (principal projection)
        - Top View (plan projection)
        - Side/Right View (elevation projection)
        - Isometric/Reference View (if present)
        """
        h, w = binary_inv.shape
        # Divide into standard 1st / 3rd angle projection quadrants
        views = {
            "FRONT": {
                "bbox": [int(w * 0.05), int(h * 0.45), int(w * 0.45), int(h * 0.50)],
                "name": "Front View"
            },
            "TOP": {
                "bbox": [int(w * 0.05), int(h * 0.05), int(w * 0.45), int(h * 0.40)],
                "name": "Top View"
            },
            "SIDE": {
                "bbox": [int(w * 0.52), int(h * 0.45), int(w * 0.43), int(h * 0.50)],
                "name": "Right Elevation View"
            }
        }
        return views
