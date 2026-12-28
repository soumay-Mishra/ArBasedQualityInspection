import numpy as np
from typing import Dict, Any, Tuple, Optional
from scipy.spatial import cKDTree

class PointCloudProcessor:
    """
    Acquires, filters, downsamples, and estimates surface normals for real 3D point cloud scans.
    """
    def __init__(self, voxel_size_mm: float = 1.0):
        self.voxel_size_mm = voxel_size_mm

    def depth_to_point_cloud(
        self,
        depth_map_mm: np.ndarray,
        intrinsics: Dict[str, float]
    ) -> np.ndarray:
        """
        Converts a 2D depth map into a 3D point cloud [N, 3] in Camera coordinates.
        """
        fx, fy = intrinsics["fx"], intrinsics["fy"]
        cx, cy = intrinsics["cx"], intrinsics["cy"]

        h, w = depth_map_mm.shape
        u_coords, v_coords = np.meshgrid(np.arange(w), np.arange(h))

        valid_mask = (depth_map_mm > 0) & (~np.isnan(depth_map_mm))
        z = depth_map_mm[valid_mask].astype(np.float64)
        u = u_coords[valid_mask].astype(np.float64)
        v = v_coords[valid_mask].astype(np.float64)

        x = (u - cx) * z / fx
        y = (v - cy) * z / fy

        points = np.stack([x, y, z], axis=-1)
        return points

    def remove_statistical_outliers(
        self,
        points: np.ndarray,
        nb_neighbors: int = 16,
        std_ratio: float = 2.0
    ) -> np.ndarray:
        """
        Filters sensor noise and stray reflections using k-NN mean distance thresholding.
        """
        if len(points) <= nb_neighbors:
            return points

        tree = cKDTree(points)
        # Query k nearest neighbors
        dists, _ = tree.query(points, k=nb_neighbors + 1)
        # Exclude self-distance at column 0
        mean_dists = np.mean(dists[:, 1:], axis=1)

        mean_global = np.mean(mean_dists)
        std_global = np.std(mean_dists)

        inlier_mask = mean_dists < (mean_global + std_ratio * std_global)
        return points[inlier_mask]

    def estimate_surface_normals(
        self,
        points: np.ndarray,
        k_neighbors: int = 12
    ) -> Tuple[np.ndarray, np.ndarray]:
        """
        Estimates local surface normal vectors using PCA on local k-NN neighborhoods.
        Returns (points, normals).
        """
        if len(points) < k_neighbors:
            normals = np.zeros_like(points)
            normals[:, 2] = 1.0
            return points, normals

        tree = cKDTree(points)
        _, indices = tree.query(points, k=k_neighbors)

        normals = np.zeros_like(points)
        for i, idx_group in enumerate(indices):
            neighbors = points[idx_group]
            centroid = np.mean(neighbors, axis=0)
            cov = np.cov((neighbors - centroid).T)
            eigenvalues, eigenvectors = np.linalg.eigh(cov)
            # Eigenvector corresponding to smallest eigenvalue is the normal
            normal = eigenvectors[:, 0]
            # Ensure normal points toward viewpoint (Z < 0 in standard camera frame)
            if normal[2] > 0:
                normal = -normal
            normals[i] = normal

        return points, normals
