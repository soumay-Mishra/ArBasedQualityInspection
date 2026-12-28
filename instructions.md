# AR VisionInspect AI - Operating & Engineering Instructions

## 1. Core Operating Mandates
1. **Execution Duration Constraint**: Every subtask, command, build step, or test run must be designed to execute within 10 seconds. Heavy builds, multi-module tests, or data pipelines must be decomposed into granular, decoupled stages that conform to this timing budget.
2. **Four-Tier Testing Discipline**:
   - **Tier 1: Unit Testing**: Every function, algorithm, mathematical transform, parser, and component must have isolated unit tests verifying both nominal behavior and boundary/error conditions.
   - **Tier 2: Integration Testing**: Validate inter-module communication, API contracts, serialization/deserialization, CAD-to-mesh converters, and service boundary exchanges.
   - **Tier 3: System Testing**: Test end-to-end workflows (e.g., Drawing Ingestion -> Reconstruction -> Verification -> Repository -> Inspection Profile -> Metrology Analysis -> PDF Report Generation).
   - **Tier 4: Full-Fledged / End-to-End Validation**: Execute full synthetic and real-world test fixtures verifying physical accuracy, tolerance guard bands, uncertainty estimations, and UI visual/interactive fidelity.
3. **Engineering Integrity & Anti-Hallucination Rules**:
   - Never fabricate AI detections, mock confidence scores without real models/heuristics, or invent sensor measurements.
   - Never return `PASS` when depth, registration, or optical resolution is insufficient. Always flag `UNCERTAIN` or `INSUFFICIENT_RESOLUTION`.
   - The 0.5 mm defect threshold must be calculated from physical optical resolution ($\text{FOV}, \text{sensor resolution}, \text{working distance}, \text{Nyquist criterion}$), never inferred from pixel counts alone.
   - Always maintain full traceability: raw sensor data, calibration matrix, CAD reference version, operator ID, and timestamp.
4. **Synchronized Documentation**:
   - `log.md` must be updated after every task chunk with exact changes, tests run, test outcomes, and status.
   - `flow.md` must reflect active and implemented data flow pipelines, state transitions, and component topologies.

## 2. Architecture Breakdown
- **Frontend Dashboard (`frontend/`)**: React 18+, TypeScript, Vite, Tailwind CSS, Lucide icons, Three.js / @react-three/fiber for 3D inspection visualization, Glassmorphic Industrial Design System.
- **Backend API & Processing Engines (`backend/`)**:
  - FastAPI modular async backend.
  - SQLAlchemy 2.0 ORM with PostgreSQL (and robust SQLite fallback for zero-dependency local testing).
  - Metrology Engine: Open3D / SciPy point cloud registration, signed surface deviation, GD&T algorithms, tolerance decision rules (ISO 14253-1).
  - CAD Engine: 2D drawing parser (DXF/SVG/PDF/PNG), contour/primitive detector, parametric solid model builder, STEP/GLB exporter, dimension extraction & tolerance association.
  - AI Engine: Defect segmentation (YOLO format), anomaly detection (PatchCore architecture), optical resolution validator (0.5 mm capability check).
  - Reporting Engine: ReportLab / WeasyPrint industrial PDF generator with traceable metrology certificates.
- **Android AR Inspection Application (`mobile-ar/`)**:
  - Unity C# project structure with AR Foundation & ARCore XR Plugin.
  - Coordinate transform pipelines (ARCamera $\to$ Marker/Object Frame $\to$ CAD Model Frame).
  - Pose estimation via PnP / ArUco markers and edge/feature matching.
  - 3D defect projection and annotation overlay shaders.

## 3. Step-by-Step Chunk Execution Protocol
1. Create or modify files in focused increments.
2. Run unit tests immediately (< 5s).
3. If unit tests pass, run integration tests (< 7s).
4. Append detailed entry to `log.md`.
5. Proceed to next architectural block.
