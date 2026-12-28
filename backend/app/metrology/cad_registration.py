import numpy as np
from typing import Dict, Any, Tuple, Optional
from scipy.spatial import cKDTree

class CADRegistrationEngine:
    """
    Performs rigid 6DoF geometric registration between acquired scan point clouds
    and reference 3D CAD models using robust Iterative Closest Point (ICP).
    """
    def __init__(
        self,
        max_iterations: int = 50,
        convergence_tolerance: float = 1e-5,
        max_correspondence_distance_mm: float = 8.0,
        min_acceptable_fitness: float = 0.70,
        max_acceptable_rmse_mm: float = 1.50
    ):
        self.max_iterations = max_iterations
        self.convergence_tolerance = convergence_tolerance
        self.max_correspondence_distance_mm = max_correspondence_distance_mm
        self.min_acceptable_fitness = min_acceptable_fitness
        self.max_acceptable_rmse_mm = max_acceptable_rmse_mm

    def register_scan_to_cad(
        self,
        source_scan_points: np.ndarray,
        target_cad_points: np.ndarray,
        initial_transform_4x4: Optional[np.ndarray] = None
    ) -> Dict[str, Any]:
        """
        Executes ICP registration.
        Returns:
            transformation_4x4: 4x4 rigid transformation matrix
            aligned_points: scan points transformed into CAD frame
            fitness: inlier ratio (0.0 to 1.0)
            inlier_rmse_mm: root mean square distance error
            is_valid_registration: boolean quality gate
        """
        current_transform = initial_transform_4x4.copy() if initial_transform_4x4 is not None else np.eye(4)
        
        # Homogeneous coordinates for scan points
        src_homo = np.hstack([source_scan_points, np.ones((len(source_scan_points), 1))])
        transformed_src = (current_transform @ src_homo.T).T[:, :3]

        target_tree = cKDTree(target_cad_points)
        prev_error = float("inf")

        for iteration in range(self.max_iterations):
            # Find nearest CAD neighbors
            distances, indices = target_tree.query(transformed_src, k=1)
            
            # Filter inlier correspondences
            inlier_mask = distances < self.max_correspondence_distance_mm
            inlier_count = int(np.sum(inlier_mask))

            if inlier_count < 10:
                break

            current_src = transformed_src[inlier_mask]
            current_target = target_cad_points[indices[inlier_mask]]

            # Compute optimal rigid transformation via SVD (Kabsch algorithm)
            centroid_src = np.mean(current_src, axis=0)
            centroid_target = np.mean(current_target, axis=0)

            centered_src = current_src - centroid_src
            centered_target = current_target - centroid_target

            H = centered_src.T @ centered_target
            U, S, Vt = np.linalg.svd(H)
            R = Vt.T @ U.T

            # Ensure proper rotation (det(R) == +1)
            if np.linalg.det(R) < 0:
                Vt[2, :] *= -1
                R = Vt.T @ U.T

            t = centroid_target - R @ centroid_src

            delta_t = np.eye(4)
            delta_t[:3, :3] = R
            delta_t[:3, 3] = t

            current_transform = delta_t @ current_transform
            transformed_src = (delta_t @ np.hstack([transformed_src, np.ones((len(transformed_src), 1))]).T).T[:, :3]

            mean_error = float(np.mean(distances[inlier_mask]))
            if abs(prev_error - mean_error) < self.convergence_tolerance:
                break
            prev_error = mean_error

        # Final quality metrics
        final_dists, _ = target_tree.query(transformed_src, k=1)
        final_inliers = final_dists < self.max_correspondence_distance_mm
        fitness = float(np.mean(final_inliers))
        inlier_rmse = float(np.sqrt(np.mean(final_dists[final_inliers] ** 2))) if np.any(final_inliers) else float("inf")

        is_valid = (fitness >= self.min_acceptable_fitness) and (inlier_rmse <= self.max_acceptable_rmse_mm)

        return {
            "transformation_4x4": current_transform.tolist(),
            "fitness": round(fitness, 4),
            "inlier_rmse_mm": round(inlier_rmse, 4),
            "is_valid_registration": is_valid,
            "registration_status": "ALIGNED_OK" if is_valid else "UNRELIABLE_REGISTRATION",
            "aligned_points_sample": transformed_src[:50].tolist()
        }
