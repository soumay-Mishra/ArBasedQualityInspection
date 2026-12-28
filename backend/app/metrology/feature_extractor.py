import math
import numpy as np
from typing import Dict, Any, List, Tuple, Optional

class FeatureExtractor:
    """
    Extracts geometric dimensions and GD&T characteristics from 3D point cloud clusters:
    - Linear extents (Length, Width, Height)
    - Cylindrical Hole Diameter, Center, and Circularity
    - Flatness, Parallelism, and Perpendicularity
    """
    def measure_linear_extent(
        self,
        points: np.ndarray,
        axis: str = "X"
    ) -> float:
        """
        Calculates span along the designated coordinate axis or datum vector.
        """
        axis_idx = {"X": 0, "Y": 1, "Z": 2}.get(axis.upper(), 0)
        span = float(np.max(points[:, axis_idx]) - np.min(points[:, axis_idx]))
        return round(span, 4)

    def fit_circle_2d(
        self,
        points_2d: np.ndarray
    ) -> Dict[str, float]:
        """
        Algebraic least-squares circle fit (Kåsa method):
        Fits (x - xc)^2 + (y - yc)^2 = R^2
        """
        x = points_2d[:, 0]
        y = points_2d[:, 1]
        
        # Linear system: [2x, 2y, 1] * [xc, yc, C]^T = [x^2 + y^2]
        A = np.column_stack([2 * x, 2 * y, np.ones(len(x))])
        b = x**2 + y**2
        c, residuals, _, _ = np.linalg.lstsq(A, b, rcond=None)
        
        xc, yc = c[0], c[1]
        r = math.sqrt(max(1e-6, c[2] + xc**2 + yc**2))
        
        # Radial deviations for circularity calculation
        radial_distances = np.hypot(x - xc, y - yc)
        circularity = float(np.max(radial_distances) - np.min(radial_distances))

        return {
            "center_x": round(float(xc), 4),
            "center_y": round(float(yc), 4),
            "radius_mm": round(r, 4),
            "diameter_mm": round(2 * r, 4),
            "circularity_mm": round(circularity, 4)
        }

    def measure_flatness(
        self,
        surface_points: np.ndarray
    ) -> float:
        """
        GD&T Flatness: Distance between two parallel planes enclosing all surface points.
        Computed by fitting least-squares plane and taking peak-to-valley residual.
        """
        if len(surface_points) < 4:
            return 0.0

        centroid = np.mean(surface_points, axis=0)
        # SVD on centered points
        _, _, vh = np.linalg.svd(surface_points - centroid)
        plane_normal = vh[2, :] # Normal vector to fitted plane
        plane_normal = plane_normal / np.linalg.norm(plane_normal)

        # Distances from fitted plane
        distances = np.dot(surface_points - centroid, plane_normal)
        flatness = float(np.max(distances) - np.min(distances))
        return round(flatness, 4)

    def measure_perpendicularity(
        self,
        plane_a_normals: np.ndarray,
        plane_b_normals: np.ndarray
    ) -> float:
        """
        GD&T Perpendicularity: Deviation from exact 90 degrees (pi/2 radians) between two planes.
        Returns angular deviation in degrees.
        """
        n_a = np.mean(plane_a_normals, axis=0)
        n_b = np.mean(plane_b_normals, axis=0)
        n_a = n_a / np.linalg.norm(n_a)
        n_b = n_b / np.linalg.norm(n_b)

        dot = np.clip(np.abs(np.dot(n_a, n_b)), -1.0, 1.0)
        # For perpendicular planes, dot product should be 0 (angle = 90 deg)
        angle_deg = math.degrees(math.acos(dot))
        dev_from_90 = abs(90.0 - angle_deg)
        return round(dev_from_90, 4)

    def measure_parallelism(
        self,
        plane_a_normals: np.ndarray,
        plane_b_normals: np.ndarray
    ) -> float:
        """
        GD&T Parallelism: Deviation from 0 or 180 degrees between two planes.
        Returns angular deviation in degrees.
        """
        n_a = np.mean(plane_a_normals, axis=0)
        n_b = np.mean(plane_b_normals, axis=0)
        n_a = n_a / np.linalg.norm(n_a)
        n_b = n_b / np.linalg.norm(n_b)

        dot = np.clip(np.abs(np.dot(n_a, n_b)), -1.0, 1.0)
        # For parallel planes, dot product should be 1.0 (angle = 0 deg)
        angle_deg = math.degrees(math.acos(dot))
        return round(angle_deg, 4)
