# Visometry Twyn AR Quality Inspection Clone (`artwinclone`)

Exact production clone of the industrial augmented reality inspection system demonstrated in:
**Reference Video**: [https://youtu.be/IMc9LbTM_is](https://youtu.be/IMc9LbTM_is)

---

## 1. Core Workflow (Matching Video Reference)
1. **Model Selection**: Switch between industrial CAD digital twins (Realme 14 Pro+ Flagship Chassis with signature Ø54mm luxury watch dial island, Pandrol e-Clip Heavy Rail Fastener, DN50 PN16 Flanged 90° Pipe Elbow).
2. **Markerless Auto-Snap Object Recognition**:
   - Point your camera towards the manufactured object.
   - Continuous real-time edge contour & circular feature detection automatically recognizes the physical workpiece, calculates 6DoF position, orientation angle (including 180° upside-down inversion detection), scale, and working distance.
   - Superimposes the 3D CAD model directly onto the physical object without manual dragging or physical markers.
3. **Interactive Twyn Split Comparison Slider**:
   - Draggable horizontal touch/pointer slider divider directly comparing live camera reality vs nominal 3D CAD twin.
4. **False-Color Deviation Heatmap**:
   - Color-coded surface deviation shader (Emerald Green `<0.15mm Nominal`, Amber `0.15-0.40mm Warning`, Crimson `>0.40mm Defect`).
5. **3D GD&T Checkpoints**:
   - Floating measurement pins anchored to CAD geometry showing nominal specifications, measured deviations, and real-time PASS/FAIL status.
6. **1-Tap Direct Pin / Manual Anchor**:
   - Tapping anywhere on the camera viewport instantly snaps and locks the CAD model to that exact object location.
7. **Instant Metrology Audit Report**:
   - Generates audit-ready ISO-compliant inspection certificates with timestamps, part ID, RMS deviation, and exportable JSON/print options.

---

## 2. Strict OOP Architecture

Built following strict Object-Oriented Programming (OOP) and SOLID design principles:

- **`BaseConfig`** (`src/core/base.ts`): Immutable parent configuration containing units, default tolerances, optical thresholds, and camera focal parameters.
- **`BaseCADModel`** (`src/core/base.ts`): Abstract base class defining model geometry, nominal dimensions, bounding dimensions, and GD&T checkpoint contracts.
  - `RealmePhoneCADModel`, `RailClipCADModel`, `FlangedElbowCADModel` (`src/models/cadModels.ts`).
  - `CADModelFactory`: Factory pattern instantiating models dynamically.
- **`BaseTrackingProvider`** (`src/core/base.ts`): Abstract tracking provider interface.
  - `TwynFastSnapTracker` (`src/core/tracker.ts`): Model-based edge contour, multi-scale circular dial detection, 4-way luminance extent orientation estimation, and background clutter rejection.
- **`BaseInspectionEngine`** (`src/core/base.ts`): Metrology comparison engine.
  - `TwynMetrologyEngine` (`src/core/metrology.ts`): Evaluates geometric deviations, RMS deviation, and tolerance thresholds.
- **`BaseReportGenerator`** (`src/core/base.ts`): Abstract reporting engine.
  - `TwynAuditReportGenerator` (`src/core/report.ts`): ISO 10360-8 compliant report creation.

---

## 3. How to Run

### Method 1: Double-click Batch File
Double-click `run_twyn.bat` in the root workspace or in `artwinclone/run_twyn.bat`.

### Method 2: Command Line
```bash
cd "e:\dkg labs\ARbaseddetection\frontend"
npx vite ../artwinclone --host 0.0.0.0 --port 3050
```

### Access URLs:
- **On this PC**: `http://localhost:3050`
- **On Phone / Tablet**: `http://10.166.238.189:3050`
