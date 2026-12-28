import numpy as np
from typing import Dict, Any, List, Tuple
from scipy.spatial import cKDTree

class SignedDeviationEngine:
    """
    Computes signed Euclidean distances between registered physical scan points
    and the reference CAD surface mesh to evaluate 3D profile deviations.
    """
    def __init__(self, tolerance_band_mm: float = 0.05):
        self.tolerance_band_mm = tolerance_band_mm

    def compute_signed_deviation(
        self,
        aligned_scan_points: np.ndarray,
        cad_vertices: np.ndarray,
        cad_normals: np.ndarray
    ) -> Dict[str, Any]:
        """
        Calculates signed deviations:
        Deviation = (P_scan - P_cad_nearest) . N_cad
        """
        cad_tree = cKDTree(cad_vertices)
        distances, indices = cad_tree.query(aligned_scan_points, k=1)

        nearest_cad_pts = cad_vertices[indices]
        nearest_normals = cad_normals[indices]

        diff_vectors = aligned_scan_points - nearest_cad_pts
        # Dot product with CAD outward normal determines sign
        signs = np.sign(np.sum(diff_vectors * nearest_normals, axis=1))
        signs[signs == 0] = 1.0

        signed_deviations = distances * signs

        # Statistical metrics
        mean_dev = float(np.mean(signed_deviations))
        std_dev = float(np.std(signed_deviations))
        max_pos = float(np.max(signed_deviations))
        max_neg = float(np.min(signed_deviations))

        within_tolerance = np.abs(signed_deviations) <= self.tolerance_band_mm
        in_spec_pct = float(np.mean(within_tolerance) * 100.0)

        # Generate AR Heatmap RGB colors
        heatmap_colors = self._map_to_colormap(signed_deviations)

        return {
            "mean_deviation_mm": round(mean_dev, 4),
            "std_deviation_mm": round(std_dev, 4),
            "max_positive_deviation_mm": round(max_pos, 4),
            "max_negative_deviation_mm": round(max_neg, 4),
            "in_tolerance_percentage": round(in_spec_pct, 2),
            "points_count": len(signed_deviations),
            "sample_signed_deviations": signed_deviations[:100].tolist(),
            "sample_heatmap_rgb": heatmap_colors[:100]
        }

    def _map_to_colormap(self, deviations: np.ndarray, max_range: float = 0.3) -> List[List[float]]:
        """
        Maps deviation (mm) to normalized RGB [0.0 - 1.0]:
        - Negative (< -0.05 mm): Blue to Cyan
        - In-tolerance (-0.05 to +0.05 mm): Pure Green [0.0, 1.0, 0.0]
        - Positive (> +0.05 mm): Yellow to Red
        """
        colors = []
        for d in deviations:
            val = float(np.clip(d, -max_range, max_range) / max_range) # -1.0 to +1.0
            if abs(d) <= self.tolerance_band_mm:
                # In tolerance: Industrial Green
                colors.append([0.15, 0.79, 0.54])
            elif val > 0:
                # Positive deviation: Yellow to Red
                t = val
                colors.append([1.0, 1.0 - 0.7 * t, 0.1])
            else:
                # Negative deviation: Cyan to Blue
                t = abs(val)
                colors.append([0.2, 0.4 + 0.5 * (1 - t), 1.0])
        return colors
