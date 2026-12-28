# VisionInspect OS — AR Recognition & Tracking Validation

## 1. Markerless Recognition Pipeline

- **Methodology**: CAD-Derived Multi-Scale Feature Matching + Fast Radial Symmetry Transform (FRST).
- **Target Geometry**: RDSO Elastic Rail Clip MK-V (RDSO/T-5919).
- **Geometric Signatures**:
  1. Spatial C-Arch with outer radius search range: $[10, 12, 14, 16, 18, 20, 22]\text{ pixels}$ at downsampled resolution ($160 \times 120$).
  2. Plan Aspect Ratio: $110.0\text{ mm} / 90.0\text{ mm} \approx 1.22$.
  3. Straight Leg (Section C-D) linear gradient profile.
  4. Flat toe contact profile.

## 2. 6DoF Pose Estimation & Registration

- **Algorithm**: Perspective-n-Point (PnP) with RANSAC outlier rejection ($3D \rightarrow 2D$ feature points).
- **Intrinsic Parameters**: Calibrated virtual/tablet camera matrix ($f_x = 1000\text{ px}, f_y = 1000\text{ px}, c_x = 640\text{ px}, c_y = 360\text{ px}$).
- **Reprojection Error Threshold**: $< 3.5\text{ pixels}$.
- **Tracking States**:
  - `IDLE` $\rightarrow$ `CAD_SELECTED` $\rightarrow$ `SEARCHING` $\rightarrow$ `ALIGNED` $\rightarrow$ `TRACKING` $\rightarrow$ `LOST` / `RELOCALIZING`.

## 3. Spatial Defect Localization

- Defect coordinates are mapped to physical 3D surface locations on the CAD mesh.
- Rendered in Three.js WebGL and Unity as **Red Circular 3D Annotations** matching the reference video (`WhatsApp_Video_2026-11-17_at_12.51.58_PM.mp4`).
- Annotations maintain spatial position relative to the object coordinate frame during tablet orbit and camera movements.
