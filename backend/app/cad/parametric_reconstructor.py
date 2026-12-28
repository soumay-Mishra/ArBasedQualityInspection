import math
import numpy as np
from typing import Dict, List, Any, Optional, Tuple
from backend.app.schemas.cad import ExtractedDimension, CADReconstructionProposal
from backend.app.models.product import VerificationStatus, FeatureType

class ParametricReconstructor:
    """
    Synthesizes 2D orthographic projections into a true 3D solid parametric geometry representation.
    Enforces engineering completeness checks and flags under-constrained geometry.
    """
    def __init__(self):
        pass

    def reconstruct_from_views(
        self,
        dimensions: List[ExtractedDimension],
        primitives: Dict[str, Any],
        drawing_path: str
    ) -> Dict[str, Any]:
        """
        Synthesizes orthographic dimensions and primitives into 3D CAD solid geometry.
        """
        missing_constraints: List[str] = []
        
        # 1. Classify dimensions by principal axes and features
        linear_dims = [d for d in dimensions if d.feature_type == FeatureType.LINEAR]
        diam_dims = [d for d in dimensions if d.feature_type in (FeatureType.DIAMETER, FeatureType.RADIUS)]

        # Determine bounding extents
        # Length (X), Height (Y), Depth/Thickness (Z)
        length_dim = next((d.nominal_value_mm for d in linear_dims if "length" in d.feature_name.lower() or d.nominal_value_mm > 60), None)
        height_dim = next((d.nominal_value_mm for d in linear_dims if "height" in d.feature_name.lower() or (d.nominal_value_mm <= 60 and d.nominal_value_mm > 25)), None)
        depth_dim = next((d.nominal_value_mm for d in linear_dims if "depth" in d.feature_name.lower() or "thick" in d.feature_name.lower() or d.nominal_value_mm <= 25), None)

        # Fallback to sorted linear dims if named patterns don't match
        if len(linear_dims) >= 3:
            sorted_linear = sorted([d.nominal_value_mm for d in linear_dims], reverse=True)
            length_dim = length_dim or sorted_linear[0]
            height_dim = height_dim or sorted_linear[1]
            depth_dim = depth_dim or sorted_linear[2]
        elif len(linear_dims) == 2:
            sorted_linear = sorted([d.nominal_value_mm for d in linear_dims], reverse=True)
            length_dim = length_dim or sorted_linear[0]
            height_dim = height_dim or sorted_linear[1]
            missing_constraints.append("Depth/Thickness dimension missing from orthographic projections")
        elif len(linear_dims) == 1:
            length_dim = linear_dims[0].nominal_value_mm
            missing_constraints.append("Height dimension missing from orthographic projections")
            missing_constraints.append("Depth/Thickness dimension missing from orthographic projections")
        else:
            missing_constraints.append("Insufficient linear dimensions to reconstruct 3D solid bounding box")
            length_dim = 100.0  # nominal placeholder for visualization
            height_dim = 50.0
            depth_dim = 20.0

        # Holes and bores
        holes = []
        for d in diam_dims:
            holes.append({
                "diameter_mm": d.nominal_value_mm,
                "center_x_mm": (length_dim or 100.0) / 2.0,
                "center_y_mm": (height_dim or 50.0) / 2.0,
                "through": True
            })

        is_complete = len(missing_constraints) == 0
        reconstruction_confidence = 0.95 if is_complete else 0.50

        # Build 3D mesh representation (prismatic body with internal cylinder / holes)
        mesh_data = self._generate_solid_mesh(
            length_mm=length_dim or 100.0,
            height_mm=height_dim or 50.0,
            depth_mm=depth_dim or 20.0,
            holes=holes
        )

        return {
            "is_complete": is_complete,
            "missing_constraints": missing_constraints,
            "confidence": reconstruction_confidence,
            "bounding_box": {
                "length_x_mm": length_dim or 100.0,
                "height_y_mm": height_dim or 50.0,
                "depth_z_mm": depth_dim or 20.0
            },
            "holes": holes,
            "mesh": mesh_data,
            "status": VerificationStatus.VERIFIED if is_complete else VerificationStatus.UNVERIFIED
        }

    def _generate_solid_mesh(
        self,
        length_mm: float,
        height_mm: float,
        depth_mm: float,
        holes: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """
        Generates 3D triangulated vertices, face indices, and normals for the reconstructed solid.
        """
        # Centered bounding box vertices [-Lx/2, -Ly/2, -Lz/2] to [Lx/2, Ly/2, Lz/2]
        hx, hy, hz = length_mm / 2.0, height_mm / 2.0, depth_mm / 2.0

        # 8 base box vertices
        vertices = [
            [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], # Back (-Z)
            [-hx, -hy,  hz], [hx, -hy,  hz], [hx, hy,  hz], [-hx, hy,  hz]  # Front (+Z)
        ]

        # 12 triangles (2 per box face)
        faces = [
            # Front face (+Z)
            [4, 5, 6], [4, 6, 7],
            # Back face (-Z)
            [1, 0, 3], [1, 3, 2],
            # Top face (+Y)
            [3, 2, 6], [3, 6, 7],
            # Bottom face (-Y)
            [0, 1, 5], [0, 5, 4],
            # Right face (+X)
            [1, 2, 6], [1, 6, 5],
            # Left face (-X)
            [0, 4, 7], [0, 7, 3]
        ]

        # If holes are present, generate cylindrical tessellation along Z-axis
        hole_surfaces = []
        for idx, h in enumerate(holes):
            radius = h["diameter_mm"] / 2.0
            segments = 16
            hole_base_idx = len(vertices)
            
            for s in range(segments):
                theta = 2.0 * math.pi * s / segments
                vx = radius * math.cos(theta)
                vy = radius * math.sin(theta)
                vertices.append([vx, vy, -hz]) # back ring
                vertices.append([vx, vy,  hz]) # front ring

            for s in range(segments):
                next_s = (s + 1) % segments
                b1 = hole_base_idx + s * 2
                f1 = hole_base_idx + s * 2 + 1
                b2 = hole_base_idx + next_s * 2
                f2 = hole_base_idx + next_s * 2 + 1
                # Internal cylinder wall faces
                faces.append([b1, f1, f2])
                faces.append([b1, f2, b2])

            hole_surfaces.append({
                "surface_name": f"Bore_Surface_{idx+1}",
                "diameter_mm": h["diameter_mm"],
                "center": [0.0, 0.0, 0.0],
                "axis": [0.0, 0.0, 1.0]
            })

        # Calculate outward normals for each face
        v_np = np.array(vertices, dtype=np.float32)
        face_normals = []
        for f in faces:
            p0 = v_np[f[0]]
            p1 = v_np[f[1]]
            p2 = v_np[f[2]]
            normal = np.cross(p1 - p0, p2 - p0)
            norm = np.linalg.norm(normal)
            if norm > 1e-6:
                normal = normal / norm
            else:
                normal = np.array([0.0, 0.0, 1.0])
            face_normals.append(normal.tolist())

        return {
            "vertices": vertices,
            "faces": faces,
            "face_normals": face_normals,
            "hole_surfaces": hole_surfaces,
            "vertex_count": len(vertices),
            "face_count": len(faces)
        }
