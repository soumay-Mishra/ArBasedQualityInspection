# AR VisionInspect AI - End-to-End System Workflow & Architecture

```mermaid
flowchart TD
    subgraph CAD_Reconstruction ["1. 2D CAD to 3D CAD Reconstruction Pipeline"]
        D1[Engineering Drawing: DXF / PDF / PNG] --> D2[View Segmentation & Primitive Detection]
        D2 --> D3[OCR Dimension & GD&T Extraction]
        D3 --> D4[Geometric Constraint Solver & Orthographic Synthesis]
        D4 --> D5[Parametric 3D Solid Model Generation]
        D5 --> D6[Nominal Dimension Validation & Flagging]
        D6 --> D7{Verified by Engineer?}
        D7 -- Yes --> D8[Export STEP + GLB + Inspection Metadata JSON]
        D7 -- No --> D9[Manual Constraint Editor Workspace]
        D9 --> D6
    end

    subgraph Repository ["2. Centralized Model & Inspection Repository"]
        D8 --> R1[(Product & CAD DB / Object Storage)]
        R1 --> R2[Product Profile: Nominals, Tolerances, Datums, Features]
    end

    subgraph Mobile_AR ["3. Android AR Inspection Application (Unity + ARCore)"]
        R2 --> M1[Select Product & Sync Inspection Profile]
        M1 --> M2[Camera Live Feed & Intrinsics Calibration]
        M2 --> M3[Registration Mode: Marker ArUco/AprilTag OR Markerless CAD-Edge PnP]
        M3 --> M4[Pose Tracking & Co-ordinate Alignment: Camera -> CAD]
        M4 --> M5[Optical Resolution & Nyquist Check: 0.5 mm Physical Resolvability]
        M5 --> M6{Resolution & Tracking OK?}
        M6 -- No --> M7[UI Warning: INSUFFICIENT RESOLUTION / TRACKING UNCERTAIN]
        M6 -- Yes --> M8[Capture Inspection Multimodal Frame: RGB + Depth]
    end

    subgraph AI_Defect ["4. AI Surface Defect Engine"]
        M8 --> A1[Surface Defect Segmentation YOLO]
        M8 --> A2[Surface Quality Classifier MobileNetV3]
        M8 --> A3[PatchCore Anomaly Detector Heatmap]
        A1 & A2 & A3 --> A4[Defect Classification & Metric Geometry: Width, Length, Depth]
        A4 --> A5[Backproject 2D Pixels -> 3D Camera -> 3D CAD Surface Coordinates]
    end

    subgraph Metrology ["5. Dimensional Metrology & GD&T Engine"]
        M8 --> P1[Point Cloud Filtering & Outlier Removal]
        P1 --> P2[Surface Normal Estimation & ICP CAD Fine-Alignment]
        P2 --> P3[Signed Deviation Computation: Real vs CAD Mesh]
        P3 --> P4[Feature Extraction: Length, Width, Hole Diams, Centers, Flatness]
        P4 --> P5[Tolerance Guard-Banding Evaluation: ISO 14253-1]
        P5 --> P6[Decision: PASS / FAIL / UNCERTAIN with Expanded Uncertainty U]
    end

    subgraph AR_Viz ["6. AR Real-Time Visualization & Feedback"]
        A5 & P3 & P6 --> V1[Render 3D Overlays: Wireframe, Heatmap, Callouts, Tolerances]
        V1 --> V2[Real-time Operator HUD & Freeze Frame Evidence Capture]
    end

    subgraph Dashboard_Reporting ["7. Web Admin Dashboard & Compliance Reports"]
        V2 --> S1[Upload Session Telemetry & Artifacts]
        S1 --> S2[PostgreSQL DB Storage]
        S2 --> S3[Interactive Glassmorphic Web Dashboard]
        S2 --> S4[Automated Traceable PDF Metrology Certificate]
    end
```

## Detailed Execution Flows

### Flow 1: 2D Drawing Ingestion to Inspection-Ready CAD
1. **File Input**: Ingestion of multi-view engineering drawings (PDF/DXF/PNG/JPG).
2. **Feature Extraction**:
   - OpenCV contour analysis detects boundary lines, concentric circles (holes), fillets, chamfers.
   - OCR reads nominal text, tolerance notations (e.g., $50 \pm 0.05 \text{ mm}$), datums $[A|B|C]$, surface roughness.
3. **Parametric Reconstruction**:
   - Maps orthographic projections (Front, Top, Side) to 3D bounding geometry.
   - Extrudes base profiles, cuts internal cylindrical voids (holes), applies boolean operations.
4. **Validation**: Compares extracted solid geometry against OCR dimensions. If dimensions are missing, marks as `UNVERIFIED_PENDING_ENGINEER_CONFIRMATION`.
5. **Asset Output**: Produces `.step` (B-Rep master), `.glb` (optimized mobile mesh), and `inspection_profile.json` (features, nominals, tolerances).

### Flow 2: Metrology & Tolerance Decision Protocol (ISO 14253-1)
For any measured feature $X$ with nominal $X_0$ and upper/lower specification limits $USL, LSL$:
- Deviation: $\Delta = X_{\text{meas}} - X_0$
- Uncertainty: $U = k \cdot u_c$ (where $k=2$ for 95% confidence).
- Decision Rules:
  - **PASS**: $[X_{\text{meas}} - U \ge LSL]$ AND $[X_{\text{meas}} + U \le USL]$.
  - **FAIL**: $[X_{\text{meas}} + U < LSL]$ OR $[X_{\text{meas}} - U > USL]$.
  - **UNCERTAIN**: Measurement interval spans specification boundary, or tracking confidence $< 85\%$, or optical resolution $> 0.25 \text{ mm/pixel}$ (Nyquist violated for 0.5 mm target).

### Flow 3: Physical Defect Localization in 3D
1. Mask pixel $(u, v)$ with depth $Z$.
2. Deproject to Camera frame:
   $$X_c = \frac{(u - c_x) Z}{f_x}, \quad Y_c = \frac{(v - c_y) Z}{f_y}, \quad Z_c = Z$$
3. Transform to CAD reference coordinate system:
   $$\mathbf{P}_{\text{cad}} = \mathbf{T}_{\text{cad} \leftarrow \text{cam}} \cdot \begin{bmatrix} X_c \\ Y_c \\ Z_c \\ 1 \end{bmatrix}$$
4. Project to nearest surface mesh polygon in CAD model.
5. Create persistent AR anchor with 3D defect bounding box, category label, and severity score.


## 8. VisionInspect OS Enterprise Data & Intelligence Architecture

```mermaid
flowchart TD
    subgraph CAD_Lifecycle ["1. Engineering Intelligence & Digital Twin"]
        C1[2D Drawings & 3D STEP] --> C2[CAD Revision Manager]
        C2 --> C3[CAD Change Impact Analyzer]
        C3 --> C4[Digital Twin Repository & Assemblies]
    end

    subgraph Inspection_Planning ["2. Intelligent Inspection Planning"]
        C4 --> IP1[Auto Plan Generator from GD&T]
        IP1 --> IP2[AQL Sampling & Checklists]
        IP2 --> IP3[Engineer Review & Approval]
    end

    subgraph Mobile_Edge ["3. Advanced AR Studio & Connectivity"]
        IP3 --> AR1[Mobile AR Terminal: ARCore + Unity]
        AR1 --> AR2[6DoF Tracking & Optical 0.5mm Check]
        AR2 --> AR3[AI Defect & Point Cloud Metrology]
        AR3 --> AR4[Remote AR Collaboration Stream]
    end

    subgraph Quality_Ecosystem ["4. Enterprise QMS & Analytics"]
        AR3 -- PASS --> Q1[Closed Inspection Record]
        AR3 -- FAIL --> Q2[Auto-Trigger NCR Non-Conformance]
        Q2 --> Q3[Root Cause: 5-Why & Fishbone Analysis]
        Q3 --> Q4[CAPA Action & Closure Verification]
        Q1 & Q2 --> SPC1[SPC Engine: X-bar/R, Cp/Cpk, Process Drift]
        SPC1 --> SQM1[Supplier Quality Management & Scorecards]
    end

    subgraph Intelligence_Hub ["5. Copilot & Enterprise Hub"]
        Q1 & Q2 & C4 --> COP1[AI Quality Copilot RAG Grounded Engine]
        COP1 --> PUB1[Engineering Hub & OpenAPI Connectors: ERP/MES/PLM]
    end
```
