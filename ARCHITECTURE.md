# Architecture: VisionInspect AR (e-Clip, RDSO/T-5919)

The whole system has one part, one twin, one database and one storage folder. Tracking runs in the browser.
The backend holds the twin, calibration, the measurement engine, the workflow records and the reports.

```
 Tablet browser (React + three.js)                               Backend (FastAPI, SQLite, backend/storage)
 ┌──────────────────────────────────────────────┐                ┌───────────────────────────────────────────┐
 │ HomeScreen  → projects, sessions, resume     │  /api/v1/ar    │ ar.py: projects, steps, sessions, points, │
 │ StudioScreen→ viewpoint, threshold, steps    │◄──────────────►│        captures, keyframes, reports        │
 │ SessionScreen                                │                │ ar_report.py: PDF (bookmarks) / XLSX / CSV │
 │   camera (getUserMedia 1280×720)             │                │                                           │
 │   tracker.worker ─ modelTracker (edge IRLS)  │                │ twin_measurement.py: depth-render the twin │
 │        └ RegistrationController (lock FSM)   │  keyframe +    │   at the pose, predict edges, find real    │
 │   TwinOverlay (calibrated projection,        │  pose ───────► │   edges, GUM U, ISO 14253-1 decision       │
 │     Twyn style, clipping, deviation colours) │                │                                           │
 │   InspectionPointPanel, ObservationCapture   │  /api/v1/twin  │ twin/repository.py: manifest, features,    │
 │ ReportViewer (pdf.js)                        │◄──────────────►│   validation, mesh; render.py              │
 │ ScreenCalibration (ChArUco capture)          │ /api/v1/calib. │ calibration/charuco.py: detect, solve      │
 └──────────────────────────────────────────────┘                └───────────────────────────────────────────┘
                                                                  storage/twins/ERC-SOLIDWORKS-ECLIP/  (built offline
                                                                  by backend/cad/build_twin_t5919.py from T-5919)
```

## 1. Digital twin (offline)

`backend/cad/build_twin_t5919.py` builds the B-Rep with CadQuery/OCC from the dimensions in `t5919_params.json`:
- a constrained spline centreline
- a leg cylinder, a B–C taper swept on the heel arc, a constant Ø23 sweep, and the flat toe cut

The solver iterates until every drawing dimension is met. Outputs:

| File | Use |
|---|---|
| `T5919_twin.step` | Master B-Rep (engineering) |
| `twin.glb` | AR overlay mesh |
| `twin.stl` | Measurement depth renders (backend) |
| `edges.json` | Crease edges for the overlay outline |
| `tracking_model.json` | 20 000-face mesh for the tracker (≤ 0.022 mm from the B-Rep extents) |
| `features.json` | 14 drawing features: nominal, tolerance and its source, measure method, anchor, axis |
| `manifest.json` | Product, units, frame, files, release status |
| `validation_report.json` | 19 drawing checks, manufacturability, mesh stats |

**Canonical frame (mm):**
- X runs along the centre leg, from the D face.
- Y points up; Y = 0 is the leg underside.
- Z = X × Y, so the toe is at Z = −48.7 and end A at Z = +34.7.

The browser, the tracker, the measurement engine and the reports all use this frame.

## 2. Camera model

- `ScreenCalibration` captures ChArUco views (9×6, 28/21 mm, DICT_5X5_100) at the AR stream resolution.
  `charuco.solve` runs `cv2.calibrateCamera`. The result is stored per device key in
  `storage/calibrations/<key>.json`. RMS < 0.5 px → CALIBRATED.
- Without a calibration the app uses assumed intrinsics (67° horizontal FOV) and labels results *screening*.
- `applyCalibratedProjection` builds the three.js projection from K exactly: the principal point, fx ≠ fy, and
  the CSS `object-fit: cover` crop via `setViewOffset`. Rendered twin pixels therefore line up with video pixels.
- OpenCV → three.js pose: `C = diag(1, −1, −1)`.

## 3. Registration and tracking (browser, Web Worker)

- **modelTracker.ts:**
  - Per frame, picks silhouette and crease control points of the tracking model at the current pose.
  - Runs a 1-D search along the projected normal for the strongest gradient (≥ 8).
  - Runs IRLS Gauss-Newton with Tukey weights on se(3) (left perturbation), with 2 pyramid levels and
    6 iterations.
  - Outputs the pose, inlier ratio, RMS (px), coverage and per-point found flags. The found flags drive
    Assisted Deviation Detection.
- **registration.ts (RegistrationController):** NOT_TRACKED → TRACKING_GOOD ↔ DEGRADED → NOT_TRACKED.
  - While not tracked, it shows the Studio guide pose. It tries the guide and nearby hypotheses (roll and
    depth variants, round-robin).
  - It locks after 5 consecutive frames that all pass three tests: inliers ≥ the project's matching threshold,
    RMS ≤ 2 px, and enough edge coverage.
  - **Global auto-initialization** (`globalSearch.ts`). It runs after 5 failed guide frames, so the
    operator need not match the guide:
    1. Templates of the twin's silhouette from 2 × 216 viewpoints (azimuth 20° steps × elevation ±20–80°
       × roll ±20°) are scanned over the half-resolution image at 3 distances. The upper bank covers the clip
       lying normally, the lower bank the clip upside down; successive searches alternate between them.
    2. The score is smoothed gradient across each template edge minus gradient along it, which suppresses
       background texture.
    3. A fine scan follows, then non-maximum suppression, then the edge tracker refines the best 6 hypotheses.
       If none is lockable, the best 2 are restarted rotated ±10°.
    4. A search takes about 1 s in the worker.
  - Lock gate: acquiring a lock needs RMS ≤ 1.2 px (keeping it, ≤ 2 px), so texture matches cannot lock.
  - Control points are occlusion-aware: a coarse z-buffer drops edges hidden behind another part of the clip.
  - The edge threshold adapts to scene contrast: min(8, max(4, 0.75 × the 98th-percentile gradient)), for dark
    or rusty clips.
  - It drops to the guide after 500 ms of loss. The re-init button resets it.

## 4. Dimensional measurement (backend)

`POST /ar/sessions/{uid}/keyframes` uploads the frozen frame, the locked pose, K and the registration RMS.
`twin_measurement.measure_keyframe` then measures each feature of the step:
1. Renders the twin depth at 2× resolution at that pose, to predict where each feature's edges are visible and
   unoccluded.
2. Searches ±6 px around each prediction for the real image edge (sub-pixel).
3. Back-projects onto the twin's surface plane to get mm. Methods: edge pair across the axis (diameters),
   extreme along an axis (lengths and heights), and centre shift (offsets).
4. Computes the GUM uncertainty from edge noise, registration RMS and calibration grade, with U = 2·u.
5. Applies the `ToleranceEvaluator` (ISO 14253-1 guard band): PASS / FAIL / UNCERTAIN. Features on the underside
   are reported NOT_OPTICALLY_OBSERVABLE.

When several keyframes are taken they are fused with inverse-variance weights. Results become auto Inspection
Points.

## 5. Workflow data model (SQLite, `models/ar_inspection.py`)

`ARProject` (viewpoint, threshold, overlay style, published) → `ARStep` (name, feature ids) → `ARSession`
(inspector, status, duration, completed steps) → `ARPoint` (title, part ref, notes, Neutral/NOK/OK, deviation
characteristic, XYZ note, 3D anchor, measurement) → `ARCapture` (merged image, sketch layer, notes, pose);
`ARKeyframe` (frame, pose, K, results). Images live in `storage/ar_sessions/<session>/`.

## 6. API (prefix `/api/v1`)

| Area | Endpoints |
|---|---|
| Twin | `GET /twin/manifest`, `/twin/features`, `/twin/validation`, `/twin/preview.png` |
| Calibration | `GET /calibration/board.pdf`, `/board.png`, `/board`; `POST /calibration/sessions`, `/sessions/{id}/frames`, `/sessions/{id}/solve`; `GET /calibration/lookup/{key}`, `/calibration/{key}` |
| Projects | `GET /ar/projects`, `GET/PUT /ar/projects/{uid}`, `PUT /ar/projects/{uid}/steps`, `POST /ar/projects/{uid}/publish` |
| Sessions | `POST/GET /ar/projects/{uid}/sessions`, `GET /ar/sessions/{uid}`, `POST /ar/sessions/{uid}/leave`, `/resume`, `/step` |
| Points | `POST /ar/sessions/{uid}/points`, `PUT/DELETE /ar/points/{uid}`, `POST /ar/points/{uid}/captures`, `DELETE /ar/captures/{uid}` |
| Measurement | `POST /ar/sessions/{uid}/keyframes`, `POST /ar/sessions/{uid}/edge-deviation` (Measurement Tool, real-edge mode; stateless) |
| Reports | `GET /ar/sessions/{uid}/report.{pdf,xlsx,csv}?detailed=&nok_only=` |

Legacy enterprise routers (auth, products, reconstruction, analytics, hub, enterprise) are still mounted. The AR
workflow does not use them. The earlier ORB registration, the AI defect detector and the old inspection routers
were removed.

## 7. Frontend routes

`#/` home · `#/studio/<project>` · `#/session/<session>` · `#/report/<session>` · `#/calibration` ·
`#/twin` (twin viewer and drawing conformance).
