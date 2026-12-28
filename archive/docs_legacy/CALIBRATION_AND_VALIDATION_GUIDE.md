# AR VisionInspect AI - Calibration & Validation Guide

## 1. Camera Intrinsics Calibration (OpenCV ChArUco)

To certify measurement uncertainty according to **ISO 17025**, the camera sensor intrinsics must be calibrated before shop-floor deployment:
1. Print a high-precision **9x6 ChArUco calibration board** mounted on a float-glass or carbon-fiber datum plane (checker square size: $30.0 \text{ mm}$, marker size: $22.5 \text{ mm}$).
2. Capture at least 25 calibration frames across diverse orientations, covering center and corners of the sensor frame.
3. Solve for intrinsic camera matrix $\mathbf{K}$ and Brown-Conrady distortion coefficients:
   $$\mathbf{K} = \begin{bmatrix} f_x & 0 & c_x \\ 0 & f_y & c_y \\ 0 & 0 & 1 \end{bmatrix}, \quad \mathbf{D} = [k_1, k_2, p_1, p_2, k_3]$$
4. Mean reprojection error must be **$\le 0.25 \text{ pixels}$**. Enter calibrated parameters into `/api/v1/settings` or Web Admin Dashboard Screen 11.

---

## 2. 6DoF CAD-to-Physical Object Registration Validation

Two operational modes are supported:
- **Mode A (Marker-Assisted)**: Place calibrated ArUco/AprilTag marker at known datum coordinate $[X_m, Y_m, Z_m]$ relative to CAD origin. Rigid offset:
  $$\mathbf{T}_{\text{cad} \leftarrow \text{cam}} = \mathbf{T}_{\text{cad} \leftarrow \text{marker}} \cdot \mathbf{T}_{\text{marker} \leftarrow \text{cam}}$$
- **Mode B (Markerless Edge/Primitive PnP)**: Extract physical silhouette edges, corners, and circular bore features via OpenCV. Align to CAD wireframe model via RANSAC PnP + fine-point ICP.
- **Quality Gates**:
  - Minimum ICP Fitness: **$\ge 0.85$** (fraction of points within $2.0 \text{ mm}$ of CAD surface).
  - Maximum Inlier RMSE: **$\le 0.15 \text{ mm}$**.

---

## 3. Dimensional Metrology Guard-Band Protocol (ISO 14253-1)

Every measurement feature $X$ with nominal $X_0$, upper tolerance limit $USL$, and lower tolerance limit $LSL$ is evaluated factoring in combined standard uncertainty $u_c$ and expanded uncertainty $U = 2 \cdot u_c$ ($95.45\%$ coverage):
- **CONFORMING / PASS**:
  $$X_m - U \ge LSL \quad \text{AND} \quad X_m + U \le USL$$
- **NON-CONFORMING / FAIL**:
  $$X_m + U < LSL \quad \text{OR} \quad X_m - U > USL$$
- **UNCERTAIN**:
  $$[X_m - U, X_m + U] \cap \{LSL, USL\} \neq \emptyset$$
  *(If the uncertainty interval overlaps either tolerance boundary, the system returns UNCERTAIN rather than fabricating a false PASS).*
