# VisionInspect OS — Technical Decisions & Rationales

## Decision 1: Full-Stack Hybrid WebAR with Native Android Wrapper
- **Context**: Operator requires a tablet-based AR experience matching the reference video.
- **Alternatives Considered**:
  1. Pure Native Android (Java/Kotlin + Sceneform).
  2. Pure Unity standalone app (Android APK via Unity AR Foundation).
  3. React 18 + Three.js WebGL application inside an Android Native WebView wrapper (`MainActivity.java`).
- **Decision**: Hybrid React 18 + Three.js WebGL with Native Android WebView wrapper and Unity AR Foundation backend.
- **Rationale**:
  - Provides sub-second update cycles, cross-platform tablet & desktop accessibility, native WebGL hardware acceleration, and seamless integration with FastAPI backend.
  - Native `MainActivity.java` enables hardware acceleration, automatic camera permission approval, full-screen immersive mode, and offline operation on physical Android tablets.

## Decision 2: Markerless CAD-Guided Object Recognition & Tracking Strategy
- **Context**: Physical objects must be detected automatically without printed QR/ArUco markers or manual dragging.
- **Alternatives Considered**:
  1. Deep learning YOLO detection alone.
  2. Pure point cloud ICP matching (requires real-time LiDAR/depth sensor on every device).
  3. Hybrid Fast Radial Symmetry Transform (FRST) + Sobel edge gradient + 2D-3D PnP with RANSAC.
- **Decision**: Hybrid FRST + Edge Gradient + 2D-3D PnP with RANSAC outlier rejection.
- **Rationale**:
  - Complies with Rule 2 & 10 ("Never declare AR alignment based only on object detection; object identity and pose must be geometrically verified against the selected CAD").
  - FRST detects circular arcs and hubs (flange faces, rail clip arches, camera dials) regardless of surface finish or cluttered backgrounds.
  - 2D-3D PnP verifies geometric consistency and computes true 6DoF translation $(X, Y, Z)$ and rotation $(R_x, R_y, R_z)$.

## Decision 3: Strict Metrology Guard Banding (ISO 14253-1)
- **Context**: Inspection decisions must distinguish conforming parts from non-conforming or uncertain parts.
- **Alternatives Considered**: Simple binary thresholding ($nominal \pm tolerance$).
- **Decision**: ISO 14253-1 guard-banded tolerance evaluation with coverage factor $k=2.0$ ($95\%$ confidence).
- **Rationale**:
  - Metrology Rule 7 & 8: "Never report PASS without valid evidence. Never claim metrology accuracy without calibration."
  - When measurement uncertainty overlaps the tolerance limit, the feature is classified as `REVIEW REQUIRED` rather than false `PASS`.
