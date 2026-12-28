"""
Scanned 2D Engineering PDF -> Calibrated DXF & Watertight Mesh Validator.
Uses PyMuPDF (fitz) at 600 DPI, OpenCV adaptive thresholding & Hough skew,
ezdxf vector export, and trimesh watertight/triangle-budget (50k-100k) checks.
"""

from pathlib import Path
from typing import Dict, Any
import cv2
import ezdxf
import fitz
import numpy as np
import trimesh


def pdf_to_dxf(pdf_path: Path, out_dxf_path: Path, dpi: int = 600, mm_per_px: float = 25.4 / 600.0) -> Dict[str, Any]:
    doc = fitz.open(str(pdf_path))
    page = doc.load_page(0)
    scale = dpi / 72.0
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csGRAY)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)

    # Adaptive Gaussian thresholding + Canny edges
    blur = cv2.GaussianBlur(img, (5, 5), 0)
    thresh = cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 10)
    edges = cv2.Canny(thresh, 50, 150)

    lines = cv2.HoughLinesP(edges, 1, np.pi / 180.0, threshold=80, minLineLength=40, maxLineGap=10)
    dxf_doc = ezdxf.new("R2010")
    msp = dxf_doc.modelspace()
    dxf_doc.layers.add("PART_OUTLINE", color=7)

    line_count = 0
    if lines is not None:
        for seg in lines[:1500]:
            x1, y1, x2, y2 = seg[0]
            msp.add_line(
                (float(x1) * mm_per_px, float(pix.height - y1) * mm_per_px),
                (float(x2) * mm_per_px, float(pix.height - y2) * mm_per_px),
                dxfattribs={"layer": "PART_OUTLINE"},
            )
            line_count += 1

    out_dxf_path.parent.mkdir(parents=True, exist_ok=True)
    dxf_doc.saveas(str(out_dxf_path))
    return {"pages": len(doc), "width_px": pix.width, "height_px": pix.height, "dxf_lines": line_count}


def validate_mesh_budget(mesh_path: Path, min_tris: int = 50000, max_tris: int = 100000) -> Dict[str, Any]:
    mesh = trimesh.load(str(mesh_path), force="mesh")
    tris = int(len(mesh.faces))
    return {
        "path": str(mesh_path),
        "triangles": tris,
        "within_budget": min_tris <= tris <= max_tris,
        "is_watertight": bool(mesh.is_watertight),
        "extents_mm": [round(float(x), 3) for x in mesh.extents],
        "volume_mm3": round(float(abs(mesh.volume)), 2) if mesh.is_watertight else None,
    }
