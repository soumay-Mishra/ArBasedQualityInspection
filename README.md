# VisionInspect AR: Markerless Digital-Twin Inspection (any product)

## Quick start (2026-12-15)

1. PC: run `start_all.bat` (backend :8000 + web app; the LAN address is printed).
2. **Android** (recommended today): open the address in Chrome, install "Google Play Services for AR",
   open an inspection and tap **Start AR**: ARCore anchors the twin in the room (+ depth / ToF where available).
3. **iPhone / iPad**: build the ARKit shell in `ios/VisionInspectAR` (needs a Mac, see its README). In Safari the
   app works without room anchoring.
4. Lock: hold the dimmed CAD over the part for ~1 s (or tap the part). Grid overlay at 22 % by default.
5. Status, open tasks and limits: [TASKS.md](TASKS.md), [PROGRESS.md](PROGRESS.md), [TEST_REPORT.md](TEST_REPORT.md),
   [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

Marker-less AR quality inspection of the **RDSO Elastic Rail Clip MK-V** against a 3D digital twin built exactly
from drawing **RDSO/T-5919** (`erc_cad.pdf`). The workflow mirrors Visometry Twyn (Studio → View → Report) as
shown in the reference videos. It adds a dimensional inspection layer: measured value ± uncertainty against the
drawing tolerance.

It runs in the browser of a tablet (landscape) or phone. No app install and no markers are needed.

| Document                                         | Contents                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| [docs/OPERATOR_GUIDE.md](docs/OPERATOR_GUIDE.md) | Shop-floor quick guide (calibrate, inspect, report)                                         |
| [ARCHITECTURE.md](ARCHITECTURE.md)               | Components, data flow, coordinate frames, API                                               |
| [CAD_VALIDATION.md](CAD_VALIDATION.md)           | How the twin was built from T-5919 and how it is checked                                    |
| [TEST_REPORT.md](TEST_REPORT.md)                 | Measured validation results and video-parity table                                          |
| [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md)   | What is done and what still needs real-world validation                                     |
| [plan.md](plan.md)                               | The phase-by-phase plan                                                                     |
| [SPEC_COMPLIANCE.md](SPEC_COMPLIANCE.md)         | Engineering spec (PDF → CAD → AR → report) acceptance criteria A01–A25: status and evidence |
| [inputs/README.md](inputs/README.md)             | How to supply official tolerances, real clip measurements, tablet results and the sign-off  |

---

## 1. What it does

1. **Twin Studio** (`#/studio/<project>`, desktop): set the initial viewpoint, the matching threshold (40–80 %,
   default 55 %) and the inspection steps, then publish.
2. **Inspection session** (tablet):
   - The twin appears dimmed at the initial viewpoint ("Not Tracked").
   - Point the device at the clip. The app finds it automatically from any view from above, even without
     matching the guide (global auto-initialization). It then locks ("Tracking Quality Good") and keeps the
     twin superimposed while you move.
   - Tools: Assisted Deviation Detection (edges green when found in the image, red when not), Clipping
     (2D V / 2D H / 3D plane), Measurement Tool (Twin ↔ Twin distance, or Twin → Real edge deviation ± U),
     Flashlight, Lens, Advanced Configuration.
3. **Measure step**: measures the step's drawing features on registered keyframes. Each feature reports actual ± U
   (k = 2) and PASS / FAIL / UNCERTAIN under ISO 14253-1, and is stored as an Inspection Point.
4. **Inspection Points**: Neutral / NOK / OK, part reference, notes, deviation characteristic, XYZ mm note, and
   captures with a freehand sketch editor.
5. **Leave → Report**: viewer with bookmarks, Detailed and NOK-only filters, and **PDF / XLS / CSV** export.

## 1a. Any product: from CAD file to a locked digital twin

1. **Home → New Digital Twin.** Choose one of:
   - **CAD file:** a 3D file (STEP, IGES, STL, OBJ, GLB, PLY), or a 2D **DXF** profile. A DXF is **extruded**
     (flat parts: give the thickness) or **revolved** (round parts such as bottles and shafts: the profile's
     left edge is the axis). Set the units if the file doesn't declare them.
   - **Box / book:** type the real object's length, height and depth in mm.

   The backend (`backend/app/twin/builder.py`) builds the twin. It normalises the part to mm, Y up, resting on
   Y = 0, then writes the render and analysis meshes, the tracking model (edges plus a light silhouette mesh),
   and overall length, height and depth features. It also creates a published inspection project.

2. **Start Session** on the new project and point the camera at the real object. Markerless 6-DoF registration
   (silhouette view bank plus edge tracker) locks the twin from any angle and keeps it superimposed while you
   move.
3. **Automatic camera calibration** runs every time the camera opens (`utils/autoCalibration.ts`), in this order:
   - a board calibration of this device, if there is one;
   - else the focal length this device refined in an earlier session;
   - else a 67° field-of-view prior.

   While the twin is locked, the focal length is refined from the fit and saved for the device. The session
   chip shows the state.

Demo twins without any CAD file (measure your object and pass its size):

```bat
python -m backend.scripts.build_demo_twins                                  :: book 210 x 20 x 148, bottle 65 x 205
python -m backend.scripts.build_demo_twins --book 234 32 156 --bottle 70 220
```

The twin must match the real object's size. Objects with distinct edges (a book, a box, a mug) lock best; a
plain cylinder cannot show its rotation about its own axis.

## 2. Requirements

- Python 3.12, Node 20+ (tested with Node 24).
- A device whose browser has camera access: Chrome on Android, Safari on iPadOS, or desktop Chrome.
  **Camera access needs HTTPS** (or `localhost`).
- Optional for rebuilding the twin: `cadquery`, `trimesh` (see [CAD_VALIDATION.md](CAD_VALIDATION.md)).
  Keep `numpy==1.26.4`, because installing CadQuery may upgrade numpy and break SciPy.

## 3. Install and run (development, LAN)

```bat
pip install -r backend\requirements.txt
cd frontend && npm ci && cd ..
start_all.bat
```

`start_all.bat` starts:

- the backend on `http://0.0.0.0:8000`
- the frontend (Vite) on port 3000 (or the first free one of 3100, 3200, 5173; the script prints it), over **HTTPS** when `frontend/cert.pem` and `key.pem` exist (or certs in
  `%LOCALAPPDATA%\VisionInspect\dev-certs`)

It prints the LAN URL for the tablet. Open it on the same Wi-Fi network and accept the development certificate.
Vite proxies `/api` and `/storage` to the backend.

Manual start:

```bat
python -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
cd frontend && npx vite --host 0.0.0.0 --port 3000
```

Fresh database (optional; it backs up the current one first): `python -m backend.scripts.reset_db_single_product`.

## 4. Run with Docker

```bat
echo SECRET_KEY=change-me > .env
docker compose up --build
```

This gives one backend with a SQLite database on a named volume, and `backend/storage` mounted for the twin,
captures and calibrations. It also gives nginx on port 3000, which serves the built app and proxies the API.
For tablets, put a TLS-terminating proxy in front of port 3000, because browsers block the camera on plain HTTP.

## 5. First use on a new device

1. Print the ChArUco board (`/api/v1/calibration/board.pdf`) at **100 % scale** and check the 100 mm bar with
   a ruler.
2. Open **Camera Calibration** (`#/calibration`) and auto-capture about 15 views from different angles, then
   **Compute**. It needs RMS < 0.5 px (CALIBRATED).
3. Without a calibration the app still tracks. Measurements are then marked **screening grade**, with a larger U.

## 5b. Drawing → CAD deliverables

```bat
python -m backend.cad.phase1_pdf            :: scanned PDF: 600 DPI, deskew, views, calibration, trace  -> output/cad/scan_trace.dxf
python -m backend.cad.build_twin_t5919      :: B-Rep twin + 75k-triangle validated mesh + reconstructed DXF -> output/
```

Outputs:

- `output/cad/reconstructed.dxf`
- `output/meshes/part_model.{glb,stl}`
- `output/diagnostics/geometry_validation.json`, `geometry_preview.png`, `phase1_report.json`

## 6. Tests

```bat
python -m pytest backend\tests -q                 :: 73 tests
cd frontend && npm test && npx tsc --noEmit       :: 35 tests + type check
:: real-footage regression on your own phone video of the clip (TEST_REPORT section 3a)
python tests\e2e\prepare_real_video.py erc_real_video.mp4 C:\tmp\rv
set VIDEO_DIR=C:\tmp\rv && cd frontend && npx vitest run src/tracking/realVideo.test.ts
python tests\e2e\render_real_video.py C:\tmp\rv output\diagnostics\real_video_tracking.mp4
python tests\e2e\make_clip_video.py C:\tmp\e2e\clip.mjpeg          :: add --far for a view ~125 deg from the guide
python tests\e2e\session_e2e.py C:\tmp\e2e https://127.0.0.1:3000   :: Playwright, fake camera
```

## 7. Repository layout

```
backend/
  app/api/v1/        ar.py (projects, steps, sessions, points, captures, keyframes, reports)
                     twin.py, calibration.py, products.py (+ legacy enterprise routers)
  app/twin/          twin repository + sensor-exact renderer
  app/calibration/   ChArUco detection and solve
  app/metrology/     twin_measurement.py (model-guided measurement), tolerance_evaluator.py (ISO 14253-1)
  app/reporting/     ar_report.py (PDF with bookmarks, XLSX, CSV)
  cad/               build_twin_t5919.py, t5919_params.json, t5919_features.py, overlay_t5919.py
  storage/twins/ERC-SOLIDWORKS-ECLIP/   STEP, GLB, STL, edges, tracking model, features, validation reports
frontend/src/
  screens/           HomeScreen, StudioScreen, session/ (SessionScreen, InspectionPointPanel,
                     ObservationCapture), ReportViewer, ScreenCalibration, Screen3_CADLibrary (twin viewer)
  tracking/          modelTracker.ts (edge-based 6DoF tracker), globalSearch.ts (global auto-initialization),
                     registration.ts (lock state machine), worker
  components/        TwinOverlay.tsx (calibrated AR overlay), TwinPreview.tsx
tests/e2e/           synthetic camera video + Playwright session flow
drawings/T-5919/     scanned drawing views used for the overlay check
archive/             earlier prototypes and superseded docs (not used)
```

## 8. Limitations

See [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md). The main ones:

- Accuracy has so far been proven on synthetic images only. Tests against physical clips and a Gauge R&R
  study are pending.
- Most tolerances are **provisional** until RDSO/T-5920 is supplied.
- Robustness to a dark clip, glare, several clips and an upside-down clip is proven on synthetic images only,
  until the tablet trial.

See [DEPLOYMENT.md](DEPLOYMENT.md) for the recommended devices, inspection station and pipeline.
