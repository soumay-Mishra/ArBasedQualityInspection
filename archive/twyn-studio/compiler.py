"""
Twyn Studio - CAD Mesh Optimizer & .twynproj Package Compiler
Equivalent to RapidPipeline + Twyn Authoring Pipeline
"""

import os
import sys
import json
import zipfile
import hashlib
from pathlib import Path
from typing import Dict, Any, List, Tuple
import numpy as np

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent

class TwynPackageCompiler:
    def __init__(self, output_dir: Path = None):
        self.output_dir = output_dir or (WORKSPACE_ROOT / "storage" / "twyn_packages")
        self.output_dir.mkdir(parents=True, exist_ok=True)

    def extract_crease_edges(self, vertices: np.ndarray, faces: np.ndarray, threshold_deg: float = 30.0) -> List[Tuple[int, int]]:
        """
        Extracts sharp crease edges where the dihedral angle between adjacent triangles exceeds threshold_deg.
        """
        threshold_rad = np.radians(threshold_deg)
        # Compute face normals
        v0 = vertices[faces[:, 0]]
        v1 = vertices[faces[:, 1]]
        v2 = vertices[faces[:, 2]]
        face_normals = np.cross(v1 - v0, v2 - v0)
        norm_lengths = np.linalg.norm(face_normals, axis=1, keepdims=True)
        norm_lengths[norm_lengths == 0] = 1.0
        face_normals = face_normals / norm_lengths

        # Map edges to faces
        edge_to_faces: Dict[Tuple[int, int], List[int]] = {}
        for f_idx, face in enumerate(faces):
            edges = [
                (min(face[0], face[1]), max(face[0], face[1])),
                (min(face[1], face[2]), max(face[1], face[2])),
                (min(face[2], face[0]), max(face[2], face[0]))
            ]
            for edge in edges:
                if edge not in edge_to_faces:
                    edge_to_faces[edge] = []
                edge_to_faces[edge].append(f_idx)

        crease_edges = []
        for edge, f_indices in edge_to_faces.items():
            if len(f_indices) == 1:
                # Boundary edge: sharp silhouette
                crease_edges.append(edge)
            elif len(f_indices) == 2:
                n1 = face_normals[f_indices[0]]
                n2 = face_normals[f_indices[1]]
                cos_angle = np.clip(np.dot(n1, n2), -1.0, 1.0)
                angle = np.arccos(cos_angle)
                if angle > threshold_rad:
                    crease_edges.append(edge)

        return crease_edges

    def compile_erc_mkv_project(self) -> Path:
        """
        Compiles the production-grade ERC-MKV inspection package for offline mobile AR.
        """
        project_id = "ERC-MKV"
        part_name = "RDSO Elastic Rail Clip MK-V"
        drawing_no = "RDSO/T-5919"

        # Model source
        glb_source = WORKSPACE_ROOT / "frontend" / "public" / "storage" / "cad_models" / "RDSO_Elastic_Rail_Clip_MK_V_CAD_Package" / "RDSO_Elastic_Rail_Clip_MK_V.glb"
        obj_source = WORKSPACE_ROOT / "frontend" / "public" / "storage" / "cad_models" / "RDSO_Elastic_Rail_Clip_MK_V_CAD_Package" / "RDSO_Elastic_Rail_Clip_MK_V.obj"

        if not glb_source.exists():
            raise FileNotFoundError(f"Missing GLB asset: {glb_source}")

        glb_bytes = glb_source.read_bytes()
        file_sha256 = hashlib.sha256(glb_bytes).hexdigest()

        # Parse OBJ to extract crease edges
        vertices = []
        faces = []
        with open(obj_source, "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("v "):
                    vertices.append([float(x) for x in line.strip().split()[1:4]])
                elif line.startswith("f "):
                    parts = line.strip().split()[1:4]
                    faces.append([int(p.split("/")[0]) - 1 for p in parts])

        vert_arr = np.array(vertices, dtype=np.float32)
        face_arr = np.array(faces, dtype=np.int32)
        crease_edges = self.extract_crease_edges(vert_arr, face_arr, threshold_deg=28.0)

        # 3D Contour points for mobile Fast-Snap PnP matcher
        contour_segments = []
        for e0, e1 in crease_edges:
            contour_segments.append({
                "start": vert_arr[e0].tolist(),
                "end": vert_arr[e1].tolist()
            })

        min_bound = vert_arr.min(axis=0)
        max_bound = vert_arr.max(axis=0)
        bbox = (max_bound - min_bound).tolist()

        # Standardized Viewpoints
        viewpoints = [
            {
                "id": "VP-01",
                "name": "Isometric Inspection Angle",
                "camera_position": [180.0, 140.0, 220.0],
                "camera_target": [0.0, 0.0, 35.0],
                "silhouette_guide_id": "SIL-ISO-01",
                "recommended_lighting": "Overhead Diffused 5000K"
            },
            {
                "id": "VP-02",
                "name": "Top Plan View (Toe Span & Width)",
                "camera_position": [0.0, 0.0, 320.0],
                "camera_target": [0.0, 0.0, 0.0],
                "silhouette_guide_id": "SIL-PLAN-01",
                "recommended_lighting": "Cross-polarised ring light"
            },
            {
                "id": "VP-03",
                "name": "Side Arch Elevation (Arch Height & Bar Profile)",
                "camera_position": [280.0, 0.0, 45.0],
                "camera_target": [0.0, 0.0, 35.0],
                "silhouette_guide_id": "SIL-ELEV-01",
                "recommended_lighting": "Backlit contrast shadowless"
            }
        ]

        # 7 RDSO Inspection Checkpoints
        checkpoints = [
            {
                "id": "CP-01",
                "feature_name": "Section A-B Bar Diameter",
                "type": "DIAMETER",
                "nominal_value": 23.00,
                "upper_tolerance": 0.30,
                "lower_tolerance": -0.30,
                "unit": "mm",
                "position_3d": [20.0, 25.0, 10.0],
                "cad_datum": "Datum [A]",
                "is_critical": True
            },
            {
                "id": "CP-02",
                "feature_name": "Section C-D Bar Diameter",
                "type": "DIAMETER",
                "nominal_value": 20.64,
                "upper_tolerance": 0.20,
                "lower_tolerance": -0.15,
                "unit": "mm",
                "position_3d": [-20.0, -25.0, 5.0],
                "cad_datum": "Datum [B]",
                "is_critical": True
            },
            {
                "id": "CP-03",
                "feature_name": "Side Elevation Arch Height",
                "type": "LINEAR",
                "nominal_value": 68.00,
                "upper_tolerance": 1.00,
                "lower_tolerance": -1.00,
                "unit": "mm",
                "position_3d": [0.0, 0.0, 32.0],
                "cad_datum": "Datum [C]",
                "is_critical": True
            },
            {
                "id": "CP-04",
                "feature_name": "Overall Elevation Length",
                "type": "LINEAR",
                "nominal_value": 110.00,
                "upper_tolerance": 1.50,
                "lower_tolerance": -1.50,
                "unit": "mm",
                "position_3d": [42.0, 0.0, -20.0],
                "cad_datum": "Datum [D]",
                "is_critical": True
            },
            {
                "id": "CP-05",
                "feature_name": "Plan Toe Span Width",
                "type": "LINEAR",
                "nominal_value": 90.00,
                "upper_tolerance": 1.20,
                "lower_tolerance": -1.20,
                "unit": "mm",
                "position_3d": [-38.0, -15.0, -20.0],
                "is_critical": True
            },
            {
                "id": "CP-06",
                "feature_name": "Flat Toe Section Width",
                "type": "LINEAR",
                "nominal_value": 35.00,
                "upper_tolerance": 2.00,
                "lower_tolerance": -2.00,
                "unit": "mm",
                "position_3d": [35.0, 30.0, -20.0],
                "is_critical": False
            },
            {
                "id": "CP-07",
                "feature_name": "Flat Toe Thickness",
                "type": "LINEAR",
                "nominal_value": 12.00,
                "upper_tolerance": 2.00,
                "lower_tolerance": -2.00,
                "unit": "mm",
                "position_3d": [35.0, 30.0, -14.0],
                "is_critical": False
            }
        ]

        manifest = {
            "schema_version": "1.0.0",
            "project_id": project_id,
            "part_name": part_name,
            "drawing_number": drawing_no,
            "units": "mm",
            "bounding_box_mm": [round(b, 2) for b in bbox],
            "cad_model": {
                "glb_filename": "model.glb",
                "triangle_count": len(face_arr),
                "vertex_count": len(vert_arr),
                "coordinate_convention": "Z_UP",
                "file_hash_sha256": file_sha256
            },
            "edge_signature": {
                "wireframe_glb": "model.glb",
                "dihedral_threshold_deg": 28.0,
                "edge_segments_count": len(crease_edges),
                "contour_points_json": "edges.json"
            },
            "viewpoints": viewpoints,
            "checkpoints": checkpoints,
            "inspection_criteria": {
                "max_allowable_surface_defect_mm": 0.50,
                "confidence_threshold": 0.85,
                "require_all_viewpoints": True
            }
        }

        # Package into .twynproj ZIP bundle
        package_path = self.output_dir / f"{project_id}.twynproj"
        with zipfile.ZipFile(package_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))
            zf.writestr("edges.json", json.dumps(contour_segments, indent=2))
            zf.writestr("checkpoints.json", json.dumps(checkpoints, indent=2))
            zf.writestr("model.glb", glb_bytes)

        # Also write to public storage so web client can fetch / download .twynproj directly
        web_storage_dir = WORKSPACE_ROOT / "frontend" / "public" / "storage" / "twyn_packages"
        web_storage_dir.mkdir(parents=True, exist_ok=True)
        (web_storage_dir / f"{project_id}.twynproj").write_bytes(package_path.read_bytes())
        
        print(f"[TwynStudio] Successfully compiled {package_path} ({package_path.stat().st_size:,} bytes)")
        return package_path

if __name__ == "__main__":
    compiler = TwynPackageCompiler()
    compiled_pkg = compiler.compile_erc_mkv_project()
    print(f"Compilation Complete: {compiled_pkg}")
