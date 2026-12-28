import unittest
import numpy as np
from backend.app.metrology import (
    PointCloudProcessor,
    CADRegistrationEngine,
    SignedDeviationEngine,
    FeatureExtractor,
    ToleranceEvaluator
)
from backend.app.models.inspection import InspectionDecision

class TestMetrologyEngine(unittest.TestCase):
    def setUp(self):
        self.pcd_proc = PointCloudProcessor()
        self.registration = CADRegistrationEngine()
        self.signed_dev = SignedDeviationEngine(tolerance_band_mm=0.05)
        self.features = FeatureExtractor()
        self.evaluator = ToleranceEvaluator(coverage_factor_k=2.0)

    def test_point_cloud_and_outlier_removal(self):
        depth = np.full((100, 100), 150.0, dtype=np.float32)
        intrinsics = {"fx": 500.0, "fy": 500.0, "cx": 50.0, "cy": 50.0}
        pts = self.pcd_proc.depth_to_point_cloud(depth, intrinsics)
        self.assertEqual(len(pts), 10000)

        # Add 5 severe outlier points far away
        noisy_pts = np.vstack([pts, np.array([[1000.0, 1000.0, 2000.0]] * 5)])
        cleaned = self.pcd_proc.remove_statistical_outliers(noisy_pts, nb_neighbors=16, std_ratio=2.0)
        self.assertLess(len(cleaned), len(noisy_pts))

    def test_cad_registration_icp(self):
        # Ground truth CAD points (cube grid)
        x = np.linspace(-50, 50, 15)
        y = np.linspace(-25, 25, 10)
        z = np.zeros((15, 10))
        xx, yy = np.meshgrid(x, y)
        cad_pts = np.column_stack([xx.ravel(), yy.ravel(), z.ravel()])

        # Scan points shifted by dx=1.2 mm, dy=0.8 mm
        scan_pts = cad_pts + np.array([1.2, 0.8, 0.0])

        reg_result = self.registration.register_scan_to_cad(scan_pts, cad_pts)
        self.assertTrue(reg_result["is_valid_registration"])
        self.assertGreater(reg_result["fitness"], 0.85)
        self.assertLess(reg_result["inlier_rmse_mm"], 0.20)

    def test_signed_deviation_positive_and_negative(self):
        cad_vertices = np.array([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], dtype=np.float64)
        cad_normals = np.array([[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]], dtype=np.float64)

        # Scan point shifted +0.08 mm along normal (positive excess material)
        scan_pts = cad_vertices + np.array([0.0, 0.0, 0.08])
        res = self.signed_dev.compute_signed_deviation(scan_pts, cad_vertices, cad_normals)
        self.assertAlmostEqual(res["mean_deviation_mm"], 0.08, places=2)

    def test_feature_extraction_circle_fit_and_flatness(self):
        # Generate 2D circle with R = 25.0 mm (Dia = 50.0 mm)
        theta = np.linspace(0, 2 * np.pi, 36, endpoint=False)
        r_nominal = 25.0
        x = r_nominal * np.cos(theta)
        y = r_nominal * np.sin(theta)
        circle_pts = np.column_stack([x, y])

        fit_res = self.features.fit_circle_2d(circle_pts)
        self.assertAlmostEqual(fit_res["diameter_mm"], 50.0, places=2)
        self.assertAlmostEqual(fit_res["circularity_mm"], 0.0, places=2)

        # Flatness of planar points
        pts_plane = np.column_stack([x, y, np.zeros_like(x)])
        flatness = self.features.measure_flatness(pts_plane)
        self.assertAlmostEqual(flatness, 0.0, places=2)

    def test_tolerance_evaluator_iso14253(self):
        # 1. Clear PASS: Actual 50.01 mm vs 50.00 +/- 0.05 mm, uncertainty U = 0.01 mm
        # Interval [50.00, 50.02] is strictly inside [49.95, 50.05]
        res_pass = self.evaluator.evaluate_feature(
            feature_name="Bore_Dia",
            feature_type="DIAMETER",
            nominal_mm=50.0,
            actual_mm=50.01,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            combined_std_uncertainty_mm=0.005 # U = 2 * 0.005 = 0.01 mm
        )
        self.assertEqual(res_pass["decision"], InspectionDecision.PASS)

        # 2. Clear FAIL: Actual 50.08 mm vs 50.00 +/- 0.05 mm
        res_fail = self.evaluator.evaluate_feature(
            feature_name="Bore_Dia",
            feature_type="DIAMETER",
            nominal_mm=50.0,
            actual_mm=50.08,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            combined_std_uncertainty_mm=0.005
        )
        self.assertEqual(res_fail["decision"], InspectionDecision.FAIL)

        # 3. UNCERTAIN due to tolerance interval boundary span:
        # Actual 50.045 mm, U = 0.01 mm -> interval [50.035, 50.055] mm spans USL 50.050 mm!
        res_uncertain = self.evaluator.evaluate_feature(
            feature_name="Bore_Dia",
            feature_type="DIAMETER",
            nominal_mm=50.0,
            actual_mm=50.045,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            combined_std_uncertainty_mm=0.005
        )
        self.assertEqual(res_uncertain["decision"], InspectionDecision.UNCERTAIN)

        # 4. UNCERTAIN due to poor registration fitness (< 0.80)
        res_reg_fail = self.evaluator.evaluate_feature(
            feature_name="Bore_Dia",
            feature_type="DIAMETER",
            nominal_mm=50.0,
            actual_mm=50.01,
            upper_tolerance_mm=0.05,
            lower_tolerance_mm=-0.05,
            combined_std_uncertainty_mm=0.005,
            registration_fitness=0.65
        )
        self.assertEqual(res_reg_fail["decision"], InspectionDecision.UNCERTAIN)

if __name__ == "__main__":
    unittest.main()
