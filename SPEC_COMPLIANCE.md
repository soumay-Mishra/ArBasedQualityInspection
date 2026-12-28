# Spec compliance: "Scanned 2D PDF → parametric 3D CAD → markerless 6-DoF AR → inspection → PDF report"

Status as of 2026-12-08, for the single part in scope: the RDSO Elastic Rail Clip MK-V (`erc_cad.pdf`, RDSO/T-5919).

Every result below comes from the automated tests (`pytest backend/tests`, `npm test`, `tests/e2e`). Anything that needs
hardware or data that isn't available is marked as such.

## Architecture decisions that differ from the spec's layout

| Spec | This repository | Why |
|---|---|---|
| `ar_quality_inspector/` with `phase*.py`, `static/*.js` | `backend/` (FastAPI, Python) + `frontend/` (React/TypeScript, three.js); the phase modules live in `backend/cad/` | Keeps the existing, tested application. One authoritative implementation per function; no duplicated geometry or maths. |
| Backend pose engine over WebSocket (< 25 ms) | Pose tracking runs in the browser (Web Worker, `frontend/src/tracking/`) | No frame upload, so no network latency or bandwidth. Same algorithms, same coordinate conventions. |
| 9×6 checkerboard | 9×6 ChArUco board (`backend/app/calibration/charuco.py`) | Still works with partial views and gives a lower RMS. Used only for **camera** calibration, never for object registration. |
| Sheet-metal / revolve / prismatic modes | Swept-tube mode (the e-clip is a bent Ø23 bar) | The only part in scope is a bent round bar. The other modes have no input part. |

## Acceptance criteria

| ID | Requirement | Status | Evidence / gap |
|---|---|---|---|
| A01 | PDF processing | ✅ | `backend/cad/phase1_pdf.py`:<br>• rasterises at 600 DPI with PyMuPDF; deskews by the median Hough angle (−0.92°);<br>• finds the frame, title block and the three views automatically;<br>• `output/diagnostics/phase1_report.json` and `phase1_preview.png` |
| A02 | Scale calibration | ✅ (as the spec requires: no reliable scale exists) | Per-view px/mm in X and Y, fitted by chamfer matching, compared with each view's own dimension lines. The views disagree with each other and with their dimension lines by up to about 12 %, which confirms NOT TO SCALE. Following spec §5.5, the raster is **not** used metrically (`metric_tracing_allowed: false`), and the twin is built from the dimensions. |
| A03 | OCR | ❌ not available | The Tesseract engine is not installed (only the `pytesseract` wrapper is), and EasyOCR is not installed. The pipeline runs OCR automatically once it is. Until then the dimension table is the manual transcription in `backend/cad/t5919_params.json`, each value checked against the twin (21 checks). |
| A04 | Vector reconstruction (DXF) | ✅ | `output/cad/reconstructed.dxf`: hidden-line projections of the exact B-Rep in the sheet's three views, with layers PART_OUTLINE, HIDDEN_LINES, CENTERLINES, DIMENSION_LINES and TEXT, and 14 true dimensions. The traced scan is in `output/cad/scan_trace.dxf`. |
| A05 | Curve reconstruction | ✅ | Spline centreline with continuous curvature and tangency; heel arc R16.5 (axis) from C; circle fits (Taubin with outlier rejection) recover the Ø23 bar sections from the scan. |
| A06 | Sheet-metal | n/a | Not applicable to this part (see above). |
| A07 | Multi-view consistency | ✅ | One centreline satisfies all three views' dimensions. Overlay residuals: elevation 0.6, side 0.8 and plan 1.9 mm (`docs/twin_validation`). |
| A08 | Solid generation | ✅ | CadQuery/OCC B-Rep `T5919_twin.step`: valid, no self-interference, all 21 drawing checks within 0.05 mm (0.10 mm for flat faces). |
| A09 | Mesh validation | ✅ | Watertight, consistent outward normals, one component, no degenerate or duplicate faces, **0 self-intersections** (exact separating-axis test, checked on positive and negative controls), manifold3d valid. |
| A10 | Mesh 50k–100k | ✅ | **75,114 triangles.** Bounding box within 0.0025 mm and volume within 0.13 % of the B-Rep. Analytic triangulation with no subdivision or smoothing. |
| A11 | GLB / STL export | ✅ | `output/meshes/part_model.{glb,stl}` (= `twin.{glb,stl}`), in mm. |
| A12 | Camera calibration | ✅ | ChArUco solve: RMS 0.254 px in the e2e test, profiles stored per device. Without a calibration, a field-of-view assumption is applied to the sensor's long side (portrait fix), and results are marked *screening*. |
| A13 | Initial registration | ✅ synthetic / 🟡 real | Two ways to lock: a global template search (any view, both hemispheres, time-sliced) and the Studio guide, which you can turn with your fingers. Synthetic: 10/10 cluttered, 5/5 textured, 4/4 dark, 4/4 glare, 3/3 upside-down, and no false lock without the part. Real photos: correct lock on 1 of 4 automatically; the others need the guide turned by hand. Real tablet trials are pending. |
| A14 | 6-DoF tracking | ✅ synthetic | Edge-based IRLS with occlusion culling, millimetre tolerances, polarity check and region consistency. Accuracy 0.09–0.16° and 0.1–0.2 mm. Browser e2e: stays locked while moving. |
| A15 | Pose filtering | ✅ | Error-state EKF on position and quaternion with velocities; rejects implausible jumps. Jitter −31 % rotation and −28 % translation without lag (`poseFilter.test.ts`). |
| A16 | Angle lock | ✅ | **LOCK ANGLE** holds R (camera←part) and keeps following t. e2e: mode state checked. |
| A17 | Full pose freeze | ✅ | **FREEZE** holds R and t; pressing again resumes. e2e: checked. |
| A18 | AR rendering | ✅ | three.js projection taken exactly from K (principal point, fx ≠ fy, cover crop); translucent overlay plus edges. |
| A19 | Deviation inspection | ✅ | Feature measurement as value ± U (k = 2) with ISO 14253-1 decisions; real-edge deviation tool; never shows mm without calibration and depth. Synthetic errors < 0.12 mm. |
| A20 | Snapshot | ✅ | Same-frame composite of camera image and overlay; keyframes register the frozen frame itself. |
| A21 | Annotation | ✅ | Pen, marker, eraser, colours, sizes, undo/redo, notes. |
| A22 | Inspection metadata | ✅ | Session, inspector, points, captures, poses, calibration grade. |
| A23 | PDF report | ✅ | PDF (bookmarks), XLSX and CSV, with detailed and NOK-only filters. |
| A24 | Mobile operation | 🟡 | The phone loads the app over LAN HTTPS (your screenshot). A full real-clip inspection on a phone is pending. |
| A25 | Integration | ✅ synthetic | Browser e2e, PDF → twin → app → report: lock, modes, measurement, point, capture, report; 0 errors. |

## Missing engineering inputs

These are not fabricated:
- RDSO/T-5920 and IRS T-31 tolerances: 10 of 14 features are PROVISIONAL (intake: `inputs/README.md`).
- Physical clip measurements: the undimensioned curves are traced from the views. The real clips in your photos deviate
  by about 1–2 mm.
- Engineering sign-off: the twin status is `DRAWING_CONFORMANT_PENDING_ENGINEERING_SIGNOFF`.
- An OCR engine (Tesseract) for automatic dimension reading.
