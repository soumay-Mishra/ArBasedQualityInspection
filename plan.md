# plan.md: AR Digital-Twin Dimensional Quality Inspection (RDSO Elastic Rail Clip, e-Clip)

**Scope:** turn VisionInspect OS into a Twyn-style AR quality-inspection tool for **one** component: the **RDSO Elastic Rail Clip (e-Clip from erc/)**, product code `ERC-SOLIDWORKS-ECLIP`. Every other CAD model is removed (Phase 1).

**Status of this document:** plan only. No code or asset has been changed or deleted yet.

**Revision 2 (2026-12-03):** checked against the three reference videos frame by frame. All three show Visometry Twyn (Studio + View). Requirements, architecture and Phases 4b–14 were rewritten for screen-level parity (§1.2).

## Progress (updated 2026-12-05)
- **Done (synthetic validation):** Phases 0–12 and 14. The twin passes all 19 T-5919 checks (toe centre line corrected on 2026-12-07).
  - Calibration UI and calibrated projection.
  - Twin Studio.
  - Init guide with automatic lock.
  - Edge-based model tracking.
  - Twyn View UI and tools.
  - Model-guided dimensional measurement (ISO 14253-1).
  - Assisted Deviation Detection.
  - Inspection points, captures and sketching.
  - Home and sessions.
  - Report viewer with PDF / XLS / CSV.
  - `/ar` API; legacy registration and AI code removed.
  - Docs and packaging.
- **Phase 13:** the synthetic part is complete (`TEST_REPORT.md`, with the R1–R22 parity table). **Physical
  validation is pending:** real tablet, real clips, Gauge R&R.
- **Video gaps closed on 2026-12-05:**
  - Global auto-initialization: lock from any view from above, with a stricter acquire gate.
  - The Measurement Tool's Twin → Real edge mode.
  - `start_all.bat` picks a free port.
- **Needed from the client:** RDSO/T-5920 and IRS T-31 tolerances, 2–3 physical clips (or their measurements),
  and engineering sign-off of the twin.
- Detailed status: `DEVELOPMENT_STATUS.md`.

---

## 0. How to read this plan

| Part | Content |
|---|---|
| §1 | What the three reference videos show (frame-verified), requirements R1–R22, UI spec, gap vs. current code, auto-superimpose/lock check (§1.5) |
| §2 | Audit: every bug found in the current code, with file and line |
| §3 | Target architecture |
| §4 | Phase-by-phase implementation plan (Phases 0–14, plus 4b and 10b) |
| §5 | Acceptance criteria / definition of done |
| §6 | Open decisions that need an answer before or during implementation |

Paths are relative to the project root `ARbaseddetection/`.

---

## 1. Reference videos → required behaviour (frame-verified)

| # | Video | Length | Product actually shown |
|---|---|---|---|
| V1 | *Showcase: Visual Quality Inspection with AR & Digital Twins – Twyn* (https://youtu.be/IMc9LbTM_is) | 14 s | **Twyn View** (Visometry) on iPad: overlay → circle an issue → observation form → *Inspection Session Report* |
| V2 | *Incoming Goods Inspection: AR Quality Control with Twyn at Krone* (https://youtu.be/Ks7ZWoO4elc) | 64 s | **Twyn View** on iPad Pro outdoors: welded beam on a pallet, overlay locks while walking around, sketch + OK/NOK observation, report |
| V3 | *Easy Check by Steel Projects (FICEP)* (https://youtu.be/SRUpJ4F3GMY) | 5:55 | **Twyn Studio 2.5.2** (desktop authoring) + **Twyn View 2.5.2** (iPad): full end-to-end flow, from CAD export to report |

**All three videos show the same product, Visometry Twyn.** "Easy Check" is Twyn branded for FICEP. The target is therefore one consistent workflow, which this plan reproduces in our web stack. Verification method: all three videos were downloaded and inspected frame by frame (V1 every 1 s, V2 every 2 s, V3 every 6 s, plus full-resolution stills of each UI state).

### 1.1 Requirements (each one is visible in the videos unless marked EXT)

| ID | Requirement | Seen at | Phase |
|---|---|---|---|
| R1 | **Authoring ("Twin Studio"):** create a project, load the CAD, show its model tree, set **part class**, set the **Initial Viewpoint**, set the **Global Matching Threshold (40–80 %, default 55)**, define **Steps**, then **Export/Publish** to the inspection app. Info bar shows dimensions and suggested distance | V3 1:00–1:48 | 4b |
| R2 | **Home / project list:** table with status, preview thumbnail, last used, name, type "Inspection"; search; **Project Details** (name, description, created on, size) | V3 2:00 | 10b |
| R3 | **Inspection Sessions:** list per project with **resume**, plus a **Start Session** button | V3 2:00 | 10b |
| R4 | **Loading dialog** "Loading Progress – Loading models…" | V3 2:06 | 7 |
| R5 | **Init guide:** the whole twin is shown **dimmed at the Initial Viewpoint**; the user moves the device until it matches; status pill **"Not Tracked"** (red) | V3 2:06 | 5 |
| R6 | **Marker-less auto-registration:** snaps within seconds; the pill turns **"Tracking Quality Good"** (green ✓). No markers or QR codes | V1 0:01–0:03, V3 2:12 | 5 |
| R7 | **Continuous tracking** while walking around the part; **re-initialize tracking** button | V2 0:12–0:31, V3 2:12–4:12 | 6 |
| R8 | **Overlay style:** semi-transparent **solid colour** (blue/magenta) **plus bright green/cyan CAD edge lines** | V1 0:04, V2 0:13, V3 2:18 | 7 |
| R9 | **AR screen layout:** top-centre status pill plus **active-tool chips** ("Clipping Active", "Assisted Deviation Detection Active"); left: **Home**, **model tree**; right toolbar: snapshot, settings, capture, **inspection point** (teal), flag, re-init, **tools**; bottom: **step bar** | V2 0:13, V3 2:54 | 7 |
| R10 | **Tools menu:** Assisted Deviation Detection, Advanced Configuration, Flashlight, Lens, Measurement Tool, Clipping Tool | V3 2:54 | 7, 8, 9 |
| R11 | **Clipping Tool:** panel "Clipping – 2D Vertical"; modes 2D vertical / 2D horizontal / 3D plane; slider; flip; reset; **on-screen drag handle**. Wipes virtual vs. real on the same pixels | V3 2:54–4:00 | 7 |
| R12 | **Assisted Deviation Detection:** CAD edges coloured **green = found in the image**, **red = not found**, so missing or misplaced geometry stands out | V3 4:18–4:24 | 9 |
| R13 | **Measurement Tool** (point-to-point distance) | V3 2:54 (menu) | 8 |
| R14 | **Flashlight** (torch) and **Lens** (camera/zoom choice) | V3 2:54 (menu) | 7 |
| R15 | **Steps:** the inspection is divided into steps; the bottom step bar shows the step name, observation count and step x/y, with prev/next | V2 0:13, V3 2:12 | 10 |
| R16 | **Inspection Point panel:** *Information* (Title, Part Reference, Notes); *Observation* (**Classification Neutral / NOK / OK**); **Captures** (count, thumbnails, add); *Deviation* (**Deviation characteristic**, **Position deviation note in mm, X/Y/Z**); Discard / Save; toast "Success – New Inspection Point created". Krone variant: Project description, Part class, Part identification, Project notes, Task Not set/NOK/OK, Task description, Task notes | V3 4:30–4:54, V2 0:20–0:36 | 10 |
| R17 | **Observation Capture:** frozen AR screenshot with **freehand sketch**: colours red/green/yellow/white; tools pen / marker / eraser; 3 pen sizes; undo / redo; clear; notes; Cancel / Save | V3 4:36, V2 0:34, V1 0:08 | 10 |
| R18 | **Leave Inspection** dialog: "You completed n out of m steps…", **Continue session later**, **Session name**, Continue / Leave | V3 5:00 | 10b |
| R19 | **Inspection Session Report viewer:** pages, zoom, search, bookmarks (Introduction / Inspection Summary / Inspection Step n), **Detailed report on/off**, **NOK Obs. only**, export **XLS / CSV / PDF**. Summary: Author, Inspector, Inspection points x/y, **Positive / Negative / Neutral rate**, **Duration**, Date; table Nr / Inspection point / Part ref / Result (NOK highlighted) / Notes; per-step pages with annotated photos; Introduction with a **3D render of the twin** | V3 5:24–5:36, V1 0:09–0:12 | 11 |
| R20 | **Tablet landscape first** (iPad in every video); phone secondary | all | 7 |
| R21 EXT | **Dimensional inspection:** per-feature measured value vs. nominal ± tolerance with uncertainty, PASS / FAIL / UNCERTAIN. **Not shown in the videos** (they show visual target/actual only). This is the user's added "dimensional level" requirement. Results appear as auto-generated Inspection Points | — | 8 |
| R22 | **Single part only:** RDSO Elastic Rail Clip (e-Clip) | user requirement | 1, 3 |

### 1.2 UI specification (copy of the reference screens, adapted to the e-Clip)

**A. Twin Studio (admin route `/studio`; desktop or tablet)**
- Header: "Twin Studio | <project name>". Left tabs: **Models** (tree: `Elastic Rail Clip (e-Clip)`, with visibility eye) and **Steps** (list; add, rename, reorder; step x/y navigation).
- Centre: 3D viewer (orbit, axis gizmo top-right, bounding box), info bar "Dimens.: 88.12 × 55.38 × 90.95 mm • Dist.: ~300 mm".
- Right: *General Settings / Step Settings* tabs. **Project Settings:** Part class. **Tracking Settings:** Initial Viewpoint (⚠ when not set; "set from current view" button; preview), **Global Matching Threshold** slider 40–80 % (default 55). Overlay colour.
- Bottom-right: **Publish Project** (replaces "Export Project").

**B. Home (`/`)**
- Header: app logo, "VisionInspect View vX.Y", icons settings / info / account.
- Project table: Status · Preview · Last used ↑ · Name · Type; search; list/grid toggle; item count and storage footer.
- Right panel **Project Details:** Name, Description, Created On, Project Information (size, file count); **Inspection Sessions (n)** list (expand to resume or open its report); **Start Session** (teal, bottom).

**C. AR Inspection (`/session/:id`)**
- Loading dialog → init guide (dimmed twin at the Initial Viewpoint).
- **Top-centre pill:** `● Not Tracked` (red) / `✓ Tracking Quality Good` (green) / `Tracking Degraded` (amber), followed by chips for each active tool.
- **Left column:** Home (asks "Leave Inspection?"), Model tree (show or hide sub-geometry; trivial for a single part but kept for parity).
- **Right column (top → bottom):** Snapshot (screenshot to gallery), Settings (Advanced Configuration), **Capture** (opens Observation Capture), **Inspection Point** (teal; add a point, optionally anchored to the tapped twin surface), Flag (mark step done), **Re-initialize tracking**, **Tools** (menu: Assisted Deviation Detection, Advanced Configuration, Flashlight, Lens, Measurement Tool, Clipping Tool).
- **Bottom step bar:** `Step n – <name>` · observations count · `n/m` · ‹ ›.
- Tool panels open bottom-right (e.g. Clipping: title, mode segmented control, slider, flip, reset, close ✕).

**D. Inspection Point panel (right sheet)** and **E. Observation Capture (full screen):** exactly as R16 / R17.

**F. Leave Inspection dialog** and **G. Report viewer:** exactly as R18 / R19.

### 1.3 What "work exactly like the video" means, and its limits
- Twyn uses **VisionLib model tracking**: edge- and silhouette-based tracking of the CAD model against the camera image, run natively and fused with ARKit/ARCore SLAM, on an iPad Pro. This project is a **browser app** (React + Three.js + FastAPI). The plan reproduces the **same screens, workflow and behaviour (R1–R20)** with an equivalent web algorithm stack: edge-based model tracking in a Web Worker / WASM, with backend refinement. Visual parity is achievable. Tracking robustness and accuracy depend on device and lighting, and are **measured** in Phase 13, not claimed.
- **The videos show visual target/actual comparison only** (overlay, clipping, green/red edge detection, manual mm deviation notes). The **numeric dimensional inspection (R21)** is this project's extension. For a ~90 mm clip seen through a phone or tablet RGB camera at 250–350 mm, expect roughly **0.3–1.0 mm** per edge-based dimension with good tracking. Tolerances tighter than that come out **UNCERTAIN** under ISO 14253-1 guard-banding, and the UI must show that honestly. If tighter tolerances must be decided automatically, see D1 (native app / LiDAR).

### 1.4 Current codebase vs. the videos (gap summary)

| Video element | Current code | Reuse | Plan |
|---|---|---|---|
| Studio authoring (R1) | none | `Screen3_CADLibrary.tsx` viewer shell, `/registration/select-cad` | Phase 4b |
| Home, projects, sessions, resume (R2, R3, R18) | `Screen9_InspectionHistory.tsx` lists sessions, no resume | `InspectionSession` model, `Screen9` table | Phase 10b |
| Loading / init guide / pill states (R4–R6) | "SEARCHING GEOMETRY" pill, fake locks, 2-D bbox snapping | Screen6 status pill markup (`:1955-1978`) | Phases 5, 7 |
| Real registration and tracking (R6, R7) | ORB-on-wireframe + synthetic contour pose; does not work (§2 C7) | `pose_validator.py` logic, `arWorldAnchor.ts` gating idea | Phases 5, 6 |
| Overlay style (R8) | GHOST / WIREFRAME / SOLID / HEATMAP; scene rebuilt on each change | `ThreeCADViewer.tsx` materials (`:802-913`), `__edgeLine` edges | Phase 7 |
| Clipping Tool (R11) | split slider (CSS) + model-space clip plane | `clipPlaneRef` / `clipPlanePercent` (`ThreeCADViewer.tsx:1278-1304`) | Phase 7 |
| Assisted Deviation Detection (R12) | none (HEATMAP is a flat colour) | — | Phase 9 |
| Measurement / Flashlight / Lens (R13, R14) | 2-D tap caliper in % of screen; camera flip | Screen6 `pointMeasureActive`, `toggleFacingMode` | Phases 7, 8 |
| Steps + step bar (R15) | none | — | Phase 10 |
| Inspection Point panel (R16) | 3-D defect tags (class, severity, description) | annotation CRUD `registration.py:311-490`, `api.updateSpatialAnnotation`, raycast in `ThreeCADViewer.tsx` (~`:640`) | Phase 10 |
| Observation Capture sketch (R17) | evidence capture without sketching; misregistered overlay (§2 M8) | `captureAndSaveEvidence` (Screen6 `:1276-1386`) | Phase 10 |
| Report viewer + XLS/CSV/PDF (R19) | PDF only, fabricated numbers | `reporting/pdf_generator.py`, `/finalize`, `report.pdf` | Phase 11 |
| Tablet landscape first (R20) | phone-first, cluttered toolbar | — | Phase 7 |

### 1.5 Automatic superimposition and lock: video vs. current code vs. plan

This is the core "Visometry / digital twin" behaviour. Every video shows it: the 3D CAD **superimposes itself on the real object and locks on**, with no markers, then **stays locked** while the person walks around.

| Step | What the video shows | Current code (verified) | Plan |
|---|---|---|---|
| 1. Load twin | "Loading Progress – Loading models…" (V3 2:06) | GLB loads; if it fails, a **fake procedural clip** is shown (§2 M3) | Phase 7 loading dialog; a load failure is a hard error |
| 2. Init guide | Whole twin **dimmed at the authored Initial Viewpoint**, pill "Not Tracked" (V3 2:06) | No init viewpoint; the model floats at screen centre | Phase 4b authors the viewpoint; Phase 5 shows the dimmed twin there |
| 3. Detect and register | User aims the tablet roughly; within ~1–3 s the twin **snaps onto the real part** (V1 0:00→0:03, V3 2:06→2:12) | **Does not work.** The client uses a 2-D brightness/symmetry blob detector that only moves and scales a billboard; the backend ORB-on-wireframe matcher finds no matches on a plain steel clip, and its fallback **invents** a pose (§2 C1, C3, C7, M7). "6DoF LOCKED" is never truthful | Phase 5: edge/silhouette **model-based registration** from the guide pose (VisionLib-style), plus chamfer-template auto-init; lock only when the edge match ≥ Studio threshold (default 55 %) for 10 frames |
| 4. Locked | Pill "Tracking Quality Good"; overlay = translucent colour + bright edges hugging the real edges (V2 0:13, V3 2:18) | Wrong frame and projection: STL vs. GLB rotated 90°, origin offset unused, principal point and video crop ignored (§2 C6, C8). Even a correct pose would be misdrawn | Phase 3 single canonical frame (twin built from T-5919); Phase 4 projection from calibrated K, crop-aware; Phase 7 Twyn-style overlay |
| 5. Stay locked while moving | Twin stays glued to the part through a walk-around, close-ups and far views (V2 0:12–0:31, V3 2:12–4:12) | No 3-D tracking; the overlay re-centres on a 2-D blob every frame; tracking drops when the part is steady (§2 C1) | Phase 6: per-frame edge-based model tracker (IRLS on SE(3)), gyro / WebXR fusion, ≥ 20 fps |
| 6. Loss and recovery | Re-init button; tracking regained when back on the part | Resets to a fake "SEARCHING" state | Phase 5/6: DEGRADED → Not Tracked → automatic re-init from last pose + guide; re-init button |
| 7. Deviation visible | Mismatched real/virtual edges visible; green/red edge colouring (V3 4:18) | None | Phase 9 Assisted Deviation Detection |

**Why edge/silhouette tracking is the right method for this clip:** the RDSO clip is a **smooth, round, textureless steel bar**. It has almost no sharp crease edges and no texture for feature points. Its image is dominated by the **view-dependent silhouette** of the bar. Twyn/VisionLib model tracking aligns the CAD's predicted contours with image edges, and the plan's Phase 6 tracker does the same, explicitly computing **silhouette edges per frame** from the twin mesh (not just crease edges). Feature matching (ORB/SIFT, the current approach) cannot work on this part.

**Verdict:** the current codebase does **not** auto-superimpose or lock on the real object. What it shows is a 2-D approximation with fabricated confidence values. The plan replaces it with the same principle Twyn uses (CAD model tracking with an authored init viewpoint). Acceptance is measured in Phase 13: lock < 3 s in ≥ 90 % of trials from the guide, auto-init ≥ 60 % within 5 s, overlay ≤ 2 px RMS against real edges, ≥ 20 fps, stays locked through a ±60° orbit. A side-by-side video-parity recording proves it.

---

## 2. Audit: bugs and defects found

Verified on the current tree: `tsc --noEmit` passes (0 type errors); backend `pytest` gives **77 passed, 2 failed**.

### 2.1 Critical (wrong results or a broken core flow)

| # | Location | Defect | Effect |
|---|---|---|---|
| C1 | `frontend/src/screens/Screen6_ARInspectionWorkspace.tsx:574-654` | Duplicated, mis-nested `if` blocks in the detector loop: `if (dist > 1.2)` and `if (Math.abs(dAngle) > 4.5)` each appear twice, and the `else` that handles tracking loss binds to the **angle** `if`, not to `if (detection.detected)`. | When the part is detected and steady (angle change < 4.5°), each frame counts as a **miss**, and after 10 frames tracking resets to SEARCHING and the pose is cleared. When the part really disappears, nothing happens. Bbox/scale/angle only update when position moved > 1.2 % **and** angle moved > 4.5°. Smoothing is applied twice (scale `+= dScale*0.12` twice). |
| C2 | `backend/app/api/v1/inspection.py:365` | Reads `eval_res["expanded_uncertainty_mm"]`, but `ToleranceEvaluator` returns `expanded_uncertainty_u_mm` (`metrology/tolerance_evaluator.py:76`). | **HTTP 500 on every `/process-frame` that finds a workpiece**, so INSPECT and evidence capture fail. Test `test_process_inspection_frame_requires_operator_disposition` fails on this. |
| C3 | Screen6 `:1389-1641` (`dynamicCheckpoints`) | "Actual" values are synthesized: `actual = nominal × (bboxSpan / nominalSpan)` or `nominal + (ratio-1)×0.04`. Bbox width is clamped to 24–46 % of the screen (`workpieceDetector.ts:421`). | Displayed "measurements" are not measurements. They always sit near nominal, and live status is never FAIL. |
| C4 | `backend/app/api/v1/inspection.py:226-315` | Circular metrology: `scale_mm_px = nominal_110mm / bbox_px`, so overall length always equals nominal. Other features are formulas offset from nominal (`23.00 + (l-110)*0.05`). `registration_confidence=98.5` and `camera_intrinsics_calibrated=True` are hardcoded, and `measurement_source="Optical_Subpixel_Contour_Metrology"` is a false label. | Reports and DB rows contain fabricated dimensions. |
| C5 | e-Clip nominals | The e-Clip CAD (`erc/Elastic Rail Clip (e-Clip).IGS`, from a SolidWorks thesis model) has extents **88.12 × 55.38 × 90.95 mm**, but checkpoints and backend use **MK-V / RDSO T-5919** nominals (Ø23, Ø20.64, 110 length, 68 arch, 90 toe span, 35×12 toe). | The 3D model and the nominals belong to different parts (see C11). Phase 3 rebuilds the twin from T-5919, so the T-5919 nominals become correct. |
| C6 | CAD coordinate frames | The **STL used for PnP** (backend) and the **GLB that is rendered** (frontend) are in different frames: `GLB = Rx(-90°)·STL` (GLB Y = STL Z, GLB Z = −STL Y). The frontend re-centres the GLB on its **bbox centre** (4.94, −16.49, −18.58), while the backend reports `model_origin_offset_mm` as **−(vertex mean)** in the **STL** frame, and `ThreeCADViewer` **never uses** that prop (it is only a hook dependency). | Even a correct 6DoF pose would draw the clip rotated 90° and offset by ~15–30 mm. |
| C7 | `backend/app/registration/*` | Registration matches **ORB features of wireframe renders** of the CAD against **real photos** of a textureless, shiny steel clip. These domains have no common keypoints, so valid correspondences are essentially never found. The fallback `_solve_contour_pose` **invents** a pose (bbox projected at an assumed pose, then PnP on those same points, depth clamped to 340–850 mm, in-plane rotation only). | No real 6DoF registration exists. "6DoF LOCKED" is unreachable or meaningless. |
| C8 | `frontend/src/components/ThreeCADViewer.tsx:1116-1125` | Only `fy` is used for the projection. Principal point `cx, cy` and the `object-cover` crop between video and viewport are ignored. | The overlay cannot align with the video, even with a correct pose. |
| C9 | `backend/app/api/v1/registration.py:26` | A single global `_pipeline` is shared by all clients and threads (sync FastAPI endpoints run in a threadpool). | Race conditions; one user's CAD selection or tracking state overwrites another's. |
| C11 | 3D models vs. drawing | **None of the 3D models matches the only 2D drawing provided (RDSO/T-5919).** e-Clip IGS 88.12×55.38×90.95; MK-V v2 190×90×58 (misread: 190 instead of 110, 58 instead of 68; no taper); Latest 130×90×108; MKV_approx 106.6×85.7×97.2. Drawing: 110.0 long, 68 high, 90 plan span, Ø23→Ø20.64 taper. | The twin overlays a different shape than the real clip; registration and any measurement are invalid. Fixed by Phase 3. |
| C10 | `App.tsx:87`, Screen6 `:121`, `applyIdentifiedProduct :855` | Default and auto-identified product is `ERC-MKV-USER`, not the e-Clip. | The wrong model loads by default. |

### 2.2 Major

| # | Location | Defect |
|---|---|---|
| M1 | `ThreeCADViewer.tsx:1414` | The whole scene (renderer, GLB download, materials, edges) is rebuilt whenever `renderStyle`, `opacity`, `isInteractive`, `isRearView` or `modelOriginOffsetMm` changes. Geometries, materials and textures are never disposed, and the WebGL context is never released, so changing modes leaks memory and loses the context on mobile. |
| M2 | `ThreeCADViewer.tsx:1017-1022` | Async load race: a model that finishes loading after cleanup is still processed and reports `onModelLoaded` for the old model. |
| M3 | `ThreeCADViewer.tsx:1003-1011` | When the CAD fails to load, a **procedural fake clip** is shown. For an inspection tool this must be a hard error. |
| M4 | `ThreeCADViewer.tsx:1153-1156` | `alignmentScale` is multiplied into the metric 6DoF matrix, which breaks metric scale. Nudges are scaled by an arbitrary `0.4`. |
| M5 | `ThreeCADViewer.tsx:732`, `utils/webxrSession.ts` | `renderer.xr.enabled = true`, but the session is never bound (`renderer.xr.setSession`) and the loop uses `requestAnimationFrame`, not `setAnimationLoop`. The WebXR button therefore never renders. The capability check reports hit-test, anchors and depth as available without testing them. |
| M6 | `ThreeCADViewer.tsx:1306-1388` | Defect tags are only projected when checkpoint pins are shown and non-empty. There is no occlusion test, and `setState` runs about 30×/s, re-rendering the whole viewer. |
| M7 | Screen6 `:1031-1058` | Tapping the screen sets `lockConfidence = 82.5` and `TRACKING`: a fake lock. |
| M8 | Screen6 `:1276-1316` | The evidence image draws the video with *contain* fit while the screen uses *cover*, and stretches the CAD canvas to full size, so the overlay in the evidence photo is misregistered. |
| M9 | Screen6 `:476-486` | Focal length is assumed from a fixed 64° HFOV. There is no calibration, so all mm values are uncalibrated. |
| M10 | Screen6 `:633-636` | `executePoseEstimation` is called from inside a `requestAnimationFrame` effect, with a stale closure over `uploadedBlob` and other state. |
| M11 | `backend/app/api/v1/registration.py:158-240` | `identify-object` uses hardcoded baseline confidences (clip 88 %) and returns `ERC-MKV`. Test `test_identify_object_rail_clip` fails (returns `PRD-ELBOW-01`). |
| M12 | `backend/app/api/v1/inspection.py:215` | Segmentation is `threshold(gray, 235)`, which only works on a near-white background. |
| M13 | `measurementCheckpoints` (Screen6 `:1693-1719`) | Uses only `upper_tolerance` (asymmetric tolerances ignored); default tolerance is 0.05. |
| M14 | Screen6 `:1159-1163` | `preventDefault()` in a React wheel handler, which React registers as passive, so the call has no effect and logs a warning. |
| M15 | `workpieceDetector.ts` | Detection uses hard-coded heuristics (FRST radial symmetry, forced aspect ratio) and cannot measure anything. It is only usable as a coarse ROI hint. |

### 2.3 Minor, hygiene and security
- **S1** Private keys are committed: `key.pem`, `cert.pem` (root) and `frontend/key.pem`, `frontend/cert.pem`. Default `SECRET_KEY` in `backend/app/core/config.py:28`. `allow_origins=["*"]`.
- **S2** Two databases: `visioninspect.db` (0 bytes, root) and `backend/visioninspect.db`. The live DB contains ~40 junk `PRD-DWG-*` test products.
- **S3** Duplicate asset trees: `frontend/public/storage/cad_models` (44 MB), `backend/storage/cad_models` (53 MB), `static/models`, `cad_input`, `frontend/dist`, a stray `backend/frontend/public/storage` (2.3 MB), and `PRD-LOCK-SEC50.glb.glb`.
- **S4** Junk files: `hs_err_pid25468.log`, empty `backend_*.log`, `__pycache__`, `.pytest_cache`.
- **S5** `DEVELOPMENT_STATUS.md` repeats Phases 10–14 and describes files that do not exist (`backend/app/inspection/metrology_engine.py`) and behaviour that the code does not have.
- **S6** `datetime.utcnow()` is deprecated in many places. FastAPI `on_event` is deprecated.
- **S7** Blob URLs (`URL.createObjectURL`) for uploaded photos and custom CAD are never revoked.
- **S8** `LineBasicMaterial.linewidth: 2` is ignored by WebGL (always 1 px). Use `LineSegments2`/`LineMaterial` for thick edges.
- **S9** The e-Clip reference photo is `rail_clip.jpg`, which shows an MK-V clip.
- **S10** The project is not a git repository, so there is no history or rollback.

---

## 3. Target architecture

```
┌──────────────── Twin Studio (/studio, admin) ────────────────┐
│ Project · Models tree · Steps · Part class                    │
│ Initial Viewpoint · Global Matching Threshold · Overlay colour│──► Publish ──┐
└───────────────────────────────────────────────────────────────┘             │
                                                                              ▼
┌──────────────────────── Inspection app (tablet landscape first) ─────────────────────────┐
│ HOME (projects, details, sessions) ─► START/RESUME SESSION                               │
│                                                                                          │
│ CameraService (getUserMedia, torch, lens) ─► TrackingWorker (Web Worker + WASM)          │
│      • init from Initial Viewpoint (guide)  • auto-init (silhouette templates)           │
│      • edge-based model tracker (IRLS on SE(3))  • per-edge match flags                  │
│                                                                                          │
│ TwinOverlay (Three.js, K-based projection, crop-aware)                                   │
│      • Twyn style: translucent colour + green edges  • Clipping Tool                     │
│      • Assisted Deviation Detection (green/red edges)  • point pins, measure tool        │
│                                                                                          │
│ InspectionController: LOAD → NOT_TRACKED → TRACKING_GOOD ⇄ DEGRADED → … → LEAVE → REPORT │
│      Steps → Inspection Points → Captures (sketch)                                       │
└──────────────┬───────────────────────────────────────────────────────────────────────────┘
               │ REST (session-scoped)
┌──────────────▼──────────────────────── FastAPI backend ─────────────────────────────────┐
│ /projects  /projects/{id}/steps  /twin (manifest)  /calibration                          │
│ /sessions (create, resume, leave)  /sessions/{id}/points  /points/{id}/captures          │
│ /sessions/{id}/keyframes  /sessions/{id}/measure                                         │
│ /reports/{session}.pdf | .xlsx | .csv                                                    │
│ SQLite (one DB, Alembic) • storage/twins/ERC-SOLIDWORKS-ECLIP/ • storage/sessions/{id}/  │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

**Data model**
- `Project` (1 per twin: name, description, part_class, twin_revision, initial_viewpoint, matching_threshold, overlay_colour)
- `Step` (project_id, order, name, description, feature_refs[])
- `InspectionSession` (project_id, name, author, inspector, started_at, ended_at, duration_s, status OPEN/PAUSED/FINISHED, calibration_id, metrology_grade)
- `InspectionPoint` (session_id, step_id, title, part_reference, notes, classification NEUTRAL/NOK/OK, deviation_characteristic, deviation_xyz_mm, cad_anchor_xyz?, cad_normal?, source MANUAL/AUTO_MEASUREMENT, measurement_id?)
- `Capture` (point_id, image_path (AR composite), sketch_path (PNG layer), merged_path, notes, pose_json, created_at)
- `DimensionalMeasurement` (session_id, feature_id, actual_mm, u_mm, decision, n_keyframes, evidence_path, method)

**Design rules**
1. **One canonical CAD frame** (mm, Y-up) shared by backend, renderer, features, points and measurements, generated once (Phase 3).
2. **No synthetic numbers.** A value is either measured with a stated uncertainty, or shown as `--` / `UNMEASURED`.
3. **Tracking on the client** (latency). Calibration, high-res measurement, persistence and reports run on the backend.
4. **Session-scoped state.** No module-level mutable singletons.
5. **UI parity:** every screen element in §1.2 exists, with the same labels unless the e-Clip context requires otherwise.

---

## 4. Phase-by-phase plan

Each phase lists **Goal → Steps → Files → Done when**.

### Phase 0: Safety net and baseline (½ day)
**Goal:** be able to roll back any change.
1. `git init`, add a `.gitignore` (node_modules, dist, `__pycache__`, `.pytest_cache`, `*.db`, `*.pem`, `storage/inspections`, `*.log`, `android/.gradle`, `android/build`), and make an initial commit of the current state.
2. Make a full zip backup of `frontend/public/storage`, `backend/storage`, `static`, `cad_input`, `erc` and `backend/visioninspect.db`, kept outside the repo.
3. Record the baseline: `npx tsc --noEmit` (0 errors), `pytest backend/tests` (77 pass / 2 fail), and `npm run build` size.
4. Move secrets out of the repo: delete the committed `*.pem` files, generate dev certs into `%LOCALAPPDATA%\VisionInspect\dev-certs` (already supported by `vite.config.ts`), and make `SECRET_KEY` required from `.env`.

**Done when:** the repo is under git, a backup exists, no keys are tracked, and the baseline numbers are written in `TEST_REPORT.md`.

---

### Phase 1: Remove every CAD model except "RDSO Elastic Rail Clip (e-Clip from erc/)" (1 day)
**Goal:** the product dropdown, code, DB, assets, tests and docs contain only `ERC-SOLIDWORKS-ECLIP`.

**1.1 Assets: delete**
- `frontend/public/storage/cad_models/`: everything **except** `RDSO_Elastic_Rail_Clip_eClip/` (keep `Elastic Rail Clip (e-Clip).IGS`, `.SLDPRT`, `Elastic_Rail_Clip_e_Clip.stl`, `_twin.glb`, `_edges.glb`). Delete `Elastic_Rail_Clip_e_Clip/` and the root-level `Elastic_Rail_Clip_e_Clip_*.glb` duplicates, `ERC_From_IGES_Raw_*` (both locations), `ERC_MKV_*`, `ERC-MKV.glb`, `Elastic_Rail_Clip_MKV_approx_*`, `ERC_MKV_CAD_Package/`, `ERC_MKV_Latest_Reconstruction/`, `ERC_MKV_reconstructed_v2/`, `RDSO_Elastic_Rail_Clip_MK_V_CAD_Package/`, `PRD-ELBOW-01.*`, `PRD-LOCK-SEC50.*` (including `.glb.glb` and `.step.step`), and `PRD-RAIL-CLIP-01.*`. Rebuild `catalog.json` with the single e-Clip entry.
- `frontend/public/storage/drawings/`: delete `elbow_page_*.png` and `rail_clip.jpg` (MK-V photo). Replace with an e-Clip reference photo taken in Phase 13.
- `backend/storage/cad_models/`: same rule, plus `rebuild_elbow.py` and `ERC_MKV_CAD_Package/`. Delete `backend/storage/cad_cache/*` (it is regenerated) and `backend/storage/test_cad_cache`.
- `static/models/`: keep only `Elastic_Rail_Clip_e_Clip_*` and rebuild `catalog.json`.
- `storage/cad_models/ERC-MKV.glb`: delete.
- `cad_input/`: keep only `Elastic_Rail_Clip_e_Clip.stl`. Delete the `ERC_*`, `Elastic_Rail_Clip_MKV_approx.*` and `.mtl` files. **Keep `erc_cad.pdf` (the master 2D drawing RDSO/T-5919)**; move it to `drawings/RDSO_T-5919.pdf` and delete the byte-identical duplicate `cad_input/RDSO_T5919_Drawing.pdf`.
- Root `Elbow.pdf`: delete. `backend/frontend/` (stray tree with `PROP-*` assets): delete entirely.
- `frontend/dist/`: delete (it is regenerated by the build).
- **Keep `erc/` untouched:** it is the master source (IGS + SLDPRT).

**1.2 Frontend code**
- `Screen6_ARInspectionWorkspace.tsx`: reduce `WORKPIECE_CAD_SPECS` to the e-Clip entry only. Delete the `userErc` product and the `baseProds` merge (`:322-368`). Replace the `<select>` (`:1931-1939`) with a single fixed label, or a selector fed only by the API. Delete the padlock and elbow branches of `dynamicCheckpoints` (`:1396-1527`) and the elbow and lock entries of `FEATURE_POSITIONS`. Delete `componentVisibility` (elbow-only). Delete the `isPadlock` / `isElbow` detector flags. Remove `getProductDrawingUrl` branches. Set the default `initialProductCode = 'ERC-SOLIDWORKS-ECLIP'`. Make `applyIdentifiedProduct` stop mapping to `ERC-MKV-USER`.
- `ThreeCADViewer.tsx`: delete the `isLock`, `isElbow`, `isGearShaft`, `isErcUser` and `isErcPackage` branches, the per-product PBR materials, `updateComponentVisibility`, the elbow sub-assembly name matching, and the procedural fallback.
- `CADCanvas3D.tsx`, `utils/workpieceDetector.ts` (classifier branches), `services/api.ts`, `Screen3_CADLibrary.tsx`, `Screen4_CADReconstruction.tsx`, `Screen7_DimensionalInspection.tsx`, `Screen8_DefectAnalysis.tsx`, `Screen9_InspectionHistory.tsx`, `Screen10_ReportsAnalytics.tsx`, `App.tsx:87`: remove every hard-coded reference to `ERC-MKV*`, `PRD-ELBOW-01`, `PRD-LOCK-SEC50`, `PRD-DRV-405`, `PRD-RAIL-CLIP-01`, `RDSO-ERC-MK5` and `T001687`.
- Verify with `grep -rnE "ERC-MKV|ELBOW|LOCK-SEC50|DRV-405|RAIL-CLIP-01|RDSO-ERC-MK5|T001687|MKV_approx" frontend/src` → **0 hits**.

**1.3 Backend code and DB**
- `api/v1/registration.py`: delete the MK-V, elbow and lock branches in `select_cad_reference` and the auto-provisioning of unknown codes. Return 404 for anything other than the e-Clip. Delete the elbow and lock logic in `identify-object` (or the whole endpoint; see Phase 5).
- `api/v1/inspection.py`: delete the elbow, lock and turbine branches.
- `oop/orchestrator.py`, `oop/cad/models.py`, root `cad_processor.py`, `twyn-studio/compiler.py`: remove references to other products.
- Scripts: delete `reconstruct_elbow.py`, `inspect_db_elbow.py`, `update_elbow_db_tolerances.py`, `register_industrial_lock.py`, `reconstruct_rail_clip.py` (MK-V), `get_yt*.py`, `test_pipeline_output.py`. Rewrite `seed_database.py` and `update_rdso_rail_clip.py` into one script, `seed_eclip.py`, that seeds only the e-Clip.
- DB migration script `backend/scripts/migrate_single_product.py`: delete all `products` rows except `ERC-SOLIDWORKS-ECLIP` (including all `PRD-DWG-*`, `T001687`, `PRD-TURB-01`, `PRD-AERO-701`), with their cascading features, sessions, measurements and annotations. Back up first. Delete the empty root `visioninspect.db` and point `DATABASE_URL` at one file.
- Tests: delete or rewrite `test_erc_mkv_stl_asset.py`, `test_rail_clip_reconstruction.py`, `test_identify_object.py`, and the elbow and lock parts of `test_direct_api.py`, `test_strict_oop_architecture.py`, `test_markerless_cad_registration.py`, `test_spatial_annotations.py` and `test_frame_and_drawing_upload.py` so that they use the e-Clip.

**1.4 Out-of-scope side projects:** `artwinclone/`, `twyn-view-android/`, `mobile-ar/` (Unity) and `android/` (WebView wrapper) reference other models. Decide in §6 (D4) whether to delete them or move them to `archive/`. Default plan: move to `archive/`.

**1.5 Docs:** rewrite the `README.md` dropdown section and repository tree, `DEVELOPMENT_STATUS.md` (remove the duplicated or false phases; restart the log from this plan), `CAD_VALIDATION.md` and `ARCHITECTURE.md`.

**Done when:** the grep in 1.2 is clean on frontend and backend, the DB has 1 product, the app boots and shows only the e-Clip, and the build and tests pass.

---

### Phase 2: Fix critical bugs in the existing flow (1–2 days)
These fixes stabilise the app before the large rework. Some code is replaced later, but the app must stay correct in between.
1. **C1:** rewrite the detector-loop block as a flat structure: `if (detected) { reset misses; smooth once; update state } else { misses++; if (misses > N) lost }`. Add a unit test for the smoothing function (extract it into `utils/trackingSmoother.ts`).
2. **C2:** use `eval_res["expanded_uncertainty_u_mm"]`, and add a regression test that calls `/process-frame` with a real e-Clip photo.
3. **C3 / C4:** delete all synthetic "actual" formulas (frontend `dynamicCheckpoints`, backend `feature_specs`). Until Phase 8, show `UNMEASURED`. Stop writing fabricated `DimensionalMeasurement` rows. Set `registration_confidence` and `camera_intrinsics_calibrated` from real data or leave them NULL.
4. **C5:** temporarily replace the nominals with values derived from the e-Clip CAD (Phase 3 makes this formal).
5. **C9:** replace `_pipeline` with a `SessionRegistry` keyed by `session_id` (dict + lock + TTL eviction).
6. **C10:** make the default product the e-Clip everywhere.
7. **M7:** tap-to-anchor must not claim TRACKING or a confidence value. It becomes a "manual placement hint" state.
8. **M3:** CAD load failure shows a blocking error ("Digital twin could not be loaded") and no fake geometry.
9. **M11:** remove `identify-object` (only one product remains) and its failing test.
10. **M14 / S7:** register a native non-passive wheel listener; revoke blob URLs in cleanup.

**Done when:** `pytest` passes fully, `tsc` is clean, no screen shows a number that was not measured, and tracking no longer drops while the part is steady.

---

### Phase 3: Build the 3D digital twin exactly from the 2D drawing RDSO/T-5919 (4–5 days)
**Goal:** the 3D CAD used as the digital twin must be **exactly the part in the 2D drawing provided**: `erc_cad.pdf` (identical copy: `cad_input/RDSO_T5919_Drawing.pdf`), *RDSO/T-5919, Elastic Rail Clip MK-V with flat toe for 60 kg UIC / 52 kg rail sections, IRS T-31-1992*. That single drawing is the **master reference** for geometry, nominals and tolerances. It also gives one coordinate frame for backend, renderer, features and measurements (fixes §2 C5, C6, C11).

**Finding (2026-12-03): no existing 3D model matches the drawing.**

| Model in the repo | Extents (mm) | Drawing says | Verdict |
|---|---|---|---|
| `erc/Elastic Rail Clip (e-Clip).IGS` / `.stl` (current dropdown item 1) | 88.12 × 55.38 × 90.95 | elevation length **110.0**, height **68**, plan span **90** | ✗ different clip (generic thesis model) |
| `ERC_MKV_reconstructed_v2` (`erc_mkv_build_v2.py`) | 189.99 × 89.99 × 58.0 | 110.0 / 90 / 68 | ✗ drawing misread (190 instead of 110, 58 instead of 68); constant Ø23, no taper |
| `ERC_MKV_Latest_Reconstruction` | 130.22 × 90.22 × 108.22 | 110.0 / 90 / 68 | ✗ |
| `Elastic_Rail_Clip_MKV_approx` | 106.58 × 85.67 × 97.24 | 110.0 / 68 / 90 | ✗ approximate |

**Decision applied:** the dropdown keeps **one** product, the first entry (`ERC-SOLIDWORKS-ECLIP`, "RDSO Elastic Rail Clip"). Its 3D geometry is **regenerated from T-5919** by this phase. The `erc/` IGS/SLDPRT stay untouched in `erc/` as archived reference only; they are never used as the twin.

#### 3.1 Every dimension on the drawing (the acceptance table)
| ID | View | Drawing annotation | Nominal | Tolerance (source) |
|---|---|---|---|---|
| D-01 | Elevation | overall length `110.0` | 110.0 | general (IRS T-31) |
| D-02 | Elevation | toe ℄ to heel end `54` | 54.0 | general |
| D-03 | Elevation | `15` (toe ℄ to toe tip offset) | 15.0 | general |
| D-04 | Elevation | top `42.5` / `41.8` (outer / inner to toe ℄) | 42.5 / 41.8 | general |
| D-05 | Side elevation | overall height `68` | 68.0 | general |
| D-06 | Side elevation | toe top height `50.5` (rail seat → top of toe bar) | 50.5 | general |
| D-07 | Side elevation | flat-toe underside height `21.2` (rail seat → toe contact face) | 21.2 | general |
| D-08 | Side elevation | heel bar offset `4.9` below the rail-seat line | 4.9 | general |
| D-09 | Side elevation | bar centre spacing heel→centre leg `34.7`, centre leg→toe `48.7` | 34.7 / 48.7 | general |
| D-10 | Plan | `90` (leg end D to heel bend) | 90.0 | general |
| D-11 | Plan | `82` (D to taper start C) | 82.0 | general |
| D-12 | Plan | taper length `8` (C–B) | 8.0 | general |
| D-13 | Plan / notes | Ø A–B `23 mm` | 23.00 | general |
| D-14 | Plan / notes | Ø B–C taper 23 → 20.64 (hydro-copy turning) | 23 → 20.64 | general |
| D-15 | Plan / notes | Ø C–D uniform `20.64` | 20.64 | **+0.20 / −0.15 (Note 3, measured at the centre leg)** |
| D-16 | Plan | flat toe width `35 ± 2` | 35.0 | **±2 (drawing)** |
| D-17 | Plan | flat toe thickness `12 +1/−2` | 12.0 | **+1 / −2 (drawing; CAD_VALIDATION.md wrongly says ±2)** |
| D-18 | Plan | marking zone near A (manufacturer initial / year / lot) | — | informative |

"General" tolerances are not printed on T-5919. They come from IRS T-31-1992 or the inspection gauge drawing **RDSO/T-5920** (referenced in Note 2, **not in the repo**). Until it is provided, use ±1.0 mm (lengths) and ±0.30 mm (Ø A–B), and mark them "provisional" in the UI and reports. Re-read every annotation from a **300–600 dpi re-scan** of the original sheet before freezing this table (the PDF scan is low resolution; the 400-dpi zoom already shows toe thickness is `12 +1/−2`, not the `12±2` in CAD_VALIDATION.md).

#### 3.2 Reconstruction method (drawing → 3D, script `backend/scripts/build_twin_t5919.py`)
1. **Digitise the three views.** Render the PDF at ≥ 300 dpi. Crop *Elevation*, *Side elevation* and *Plan*. Per view, compute the px→mm scale from **two or more dimension lines** in that view (Elevation: 110.0 and 54; Side: 68 and 34.7+48.7; Plan: 90 and 82) and check that the scales agree within 1 %. The sheet says NOT TO SCALE, so a separate scale per view is mandatory.
2. **Trace the rod.** Vectorise each view's outline (Canny, contour following, manual clean-up in an SVG editor where hidden/dashed lines confuse it). Extract the **rod centreline** per view as the medial axis between the two outline curves, with the dashed circles giving bar end centres (side elevation: the 3 bar sections at 34.7 / 48.7 spacing, base at 4.9, toe at 21.2).
3. **Combine views into one 3D centreline.** Axes: X = elevation length (110), Y = height (side elevation, 68), Z = plan depth (90). For stations along the rod, take X from Plan ∩ Elevation, Y from Elevation ∩ Side, Z from Plan ∩ Side (standard orthographic reconstruction). Resolve ambiguity at crossings using hidden-line (dashed) information. Fit a smooth **B-spline** (curvature continuous) through the stations.
4. **Hard-constrain every dimensioned value** (D-01 … D-17) with a small least-squares adjustment of the spline control points: drawing dimensions are exact constraints; traced geometry is the soft prior.
5. **Sweep the section** along the centreline with OCCT (CadQuery / pythonOCC):
   - Ø23 from end A to B; **linear taper** Ø23 → Ø20.64 over 8 mm (B–C); **Ø20.64** C–D (82 mm straight leg from D).
   - **Flat toe:** transition from round to a flattened section **35 × 12 mm** at the toe (plan view ellipse / dashed outline), blended over the length shown in the plan.
   - End faces: planar, as drawn (A, D).
6. **Export:** `T5919_twin.step` (B-Rep solid; this is the master), `twin.glb` (mesh, linear deflection ≤ 0.05 mm, canonical frame), `edges.glb`, a decimated `tracking_model.json`, `silhouette_templates.npz` (Phase 5), `features.json`, `manifest.json`.

#### 3.3 Proving the 3D model equals the drawing (must pass before any AR work uses it)
1. **Dimension check:** measure every D-xx on the STEP solid with OCCT (distances between the defined stations, section diameters by planar sections, toe width/thickness by section). Each must equal the drawing within **±0.05 mm** (hard constraint). An automated test `tests/unit/test_twin_matches_t5919.py` fails the build otherwise.
2. **Overlay check:** render orthographic **Elevation, Side elevation and Plan** projections (visible + hidden lines) of the 3D model at each view's scale, and overlay them on the scanned drawing views. Report: outline deviation (Hausdorff and RMS in mm) per view. Target RMS ≤ 0.5 mm, max ≤ 1.0 mm on undimensioned curves. Save the overlays as `docs/twin_validation/*.png` for engineering sign-off.
3. **Physical check (strongly recommended):** the drawing does not dimension the bend radii, so the undimensioned curves are drawing-traced. Measure 2–3 real MK-V clips (caliper; ideally a 3D scan or CMM) at the D-xx points and 10+ extra centreline points. If a production clip differs systematically from the traced curves, adjust the soft prior (never the dimensioned values) and record it in `CAD_VALIDATION.md`.
4. **Engineering sign-off** of the dimension table, overlays and physical check. Sign-off fixes the twin revision hash in `manifest.json`.

#### 3.4 Canonical frame and features
- Units mm, right-handed, **Y-up**. Origin = the rail-seat contact plane under the toe (the "4.9" datum line in the side elevation is y = 0), +X along the 110.0 elevation length, +Z along the 90 plan span. Store `T_drawing→canonical` in the manifest.
- **`features.json`** is generated from §3.1: each inspectable dimension gets an ID, nominal, tolerance (with source: drawing / IRS T-31 / provisional), the 3D anchor and axis on the twin, and the measurement method, e.g.
  ```json
  { "id": "D-15", "name": "Centre leg diameter C–D", "type": "DIAMETER",
    "nominal_mm": 20.64, "tol_upper_mm": 0.20, "tol_lower_mm": -0.15, "tol_source": "T-5919 Note 3",
    "anchor_mm": [x,y,z], "axis": [ax,ay,az],
    "measure": { "method": "EDGE_PAIR_ACROSS_AXIS", "search_len_mm": 12 }, "critical": true }
  ```
- Delete all hand-typed checkpoint coordinates (`FEATURE_POSITIONS`, `cp1…cp7` in Screen6, `CP-01…07` in `ThreeCADViewer.tsx`, `catalog.json` "Key Dimension A/B/C"). Every pin position comes from `features.json`.

#### 3.5 Wiring
- Backend `TwinRepository` loads only from the manifest; `select-cad` stops computing origin offsets and stops loading STLs.
- `ThreeCADViewer` / `TwinOverlay` load `twin.glb` and `edges.glb` **without** re-centring or rotating. Delete `modelOriginOffsetMm`, the metre guess `sourceScale`, and the `assetFrame.rotation.x` hacks.
- Remove the old generators that encode wrong dimensions: `erc_mkv_build_v2.py` (190/58), `reconstruct_rail_clip.py`, the MK-V branches of `parametric_reconstructor.py`, `cad_processor.py` catalogue output.
- **Projection-consistency test:** project known twin points with a synthetic K and pose in Python (OpenCV) and in TS (Three.js with the Phase 4 projection). They must agree within 0.1 px (guards C6/C8).

**Done when:** the D-xx table passes at ±0.05 mm, the three view overlays pass, engineering has signed off, the manifest exists, and both backend and frontend load the same frame.

---

### Phase 4: Camera calibration and metric foundation (2 days), prerequisite for R6, R7, R13, R21
1. **Calibration screen** ("Calibrate device", once per device and resolution): show the user a printable **ChArUco board** (A4 PDF generated by the backend). The user captures 15–25 views with on-screen coverage guidance; the backend runs `cv2.aruco.calibrateCameraCharuco` and returns `fx, fy, cx, cy, k1, k2, p1, p2, k3` and the RMS error. Accept when RMS < 0.5 px.
2. Store it per device fingerprint (UA + `track.getSettings()` resolution + deviceId) in the DB and `localStorage`. Reload it automatically. Show a "Calibrated ✓ (RMS 0.32 px)" badge.
3. **Auto-calibration fallback** for users who skip it (Easy Check "automatic calibration"): estimate intrinsics from a lookup of the device's camera FOV, then **refine focal length online** from tracking (the known CAD size constrains depth and focal length). Mark such sessions `metrology_grade = SCREENING` (no PASS/FAIL, only visual).
4. **Lock the camera stream:** request 1280×720 (or 1920×1080 on tablets); apply `focusMode: 'manual'` / `focusDistance` and `exposureMode` via `applyConstraints` when supported; record actual `getSettings()` and reject resolution changes mid-session.
5. **Renderer projection from K (fixes C8):** build the Three.js projection matrix directly from `fx, fy, cx, cy`, near and far, and account for the `object-cover` crop. Compute the visible sub-rectangle of the video, and use `camera.setViewOffset` or a custom projection so that video pixels and rendered pixels coincide. Undistort control points in the tracker instead of warping video.
6. Delete `workingDistanceMm`, `opticalResolutionMmPx`, the 64° HFOV guess (`:483`) and `focalLength` / `working_distance` form fields in `/process-frame`.

**Done when:** a calibrated device reprojects ChArUco corners onto live video with < 1.5 px error in the overlay test page.

---

### Phase 4b: Twin Studio, the authoring step (2 days), R1
**Goal:** reproduce the Twyn Studio step (V3 1:00–1:48) as an admin route in the same web app.
1. Route `/studio` (hidden behind an "Admin" login role; reuse `api/v1/auth.py`). Layout as in §1.2 A.
2. **Models tab:** tree from the twin manifest (single node for the e-Clip), visibility toggle.
3. **Initial Viewpoint:** the user orbits the twin in the viewer and presses "Set initial viewpoint". This stores the camera pose relative to the twin (`initial_viewpoint`: rotation, distance in mm, suggested ~300 mm for the clip) and a thumbnail. A ⚠ warning shows until it is set. Allow 1–4 viewpoints (e.g., top-front, side) for different approach directions.
4. **Global Matching Threshold** slider 40–80 %, default 55 %. Phase 5 uses it as the edge-match ratio needed to lock.
5. **Steps tab:** create, rename, reorder steps (e.g. "Step 1 – Overall geometry", "Step 2 – Toe region", "Step 3 – Heel & legs"). Attach feature refs from `features.json` to each step, plus free inspection-point templates (title, part reference).
6. **Project settings:** name, description, part class, overlay colour.
7. **Publish Project:** validates (viewpoint set, ≥ 1 step), writes `project.json` and `steps.json` next to `manifest.json`, and bumps the project revision.
8. Backend: `POST/GET/PUT /projects`, `/projects/{id}/steps`, `POST /projects/{id}/publish`.

**Done when:** an admin can author the e-Clip project from scratch, and the Inspection app reads the published viewpoint, threshold and steps.

---

### Phase 5: Marker-less registration (initialization), R4–R6 (5–7 days)
Two paths, as in Twyn: the **init guide** (always works) and **auto-init** (faster when it succeeds).
1. **Loading dialog** "Loading Progress – Loading models…" while the twin, tracking model and templates load (R4).
2. **Init guide (primary, R5):**
   - Render the **whole twin dimmed** (≈ 30 % opacity, edges visible) at the **Initial Viewpoint from Studio**, fixed on screen. The pill shows `● Not Tracked`. Hint: "Move the device until the model matches the part".
   - While the user moves the device, the tracker (Phase 6) runs from the guide pose every frame. When the edge-match ratio is at or above the project's **Global Matching Threshold** for N = 10 consecutive frames, the twin snaps: full overlay, pill `✓ Tracking Quality Good`, haptic vibration.
   - If several viewpoints are authored, a small selector lets the user switch the guide.
3. **Auto-init (secondary, "captures the object in seconds"):**
   - In the worker, compute gradient/Canny maps and run **oriented chamfer matching** against `silhouette_templates.npz` (image pyramid). The existing `workpieceDetector` is repurposed as a coarse ROI only.
   - Refine the top-K hypotheses with 5–10 tracker iterations; accept the best one if it passes the threshold. Otherwise keep showing the guide.
   - Optional backend assist: `/sessions/{id}/register` runs the same matching at full resolution and returns hypotheses.
4. **Re-initialize tracking** button (right toolbar) returns to the guide at any time.
5. Delete the ORB-on-wireframe matcher (`cad_feature_extractor.py` ORB path, `cad_image_matcher.py`, `object_correspondence_estimator.py`) and `_solve_contour_pose` (§2 C7). Keep `pose_validator.py` logic, adapted to edge-fit metrics.
6. **Pose ambiguity:** for symmetric views of the clip, keep two hypotheses and keep the one that stays consistent over 15 frames of motion.
7. Pill states: `Not Tracked` (red) → `Tracking Quality Good` (green) ⇄ `Tracking Degraded` (amber) → back to `Not Tracked` after 0.5 s of loss. Engineer mode shows the real metrics (edge-match %, residual px, coverage).

**Done when:** on 3 test devices with the clip on a neutral table, the guide lock takes < 3 s from a correct start in ≥ 90 % of 50 trials, and auto-init succeeds in ≥ 60 % within 5 s.

---

### Phase 6: Continuous edge-based model tracking, R7 (5–7 days)
1. **Tracker core** (`frontend/src/tracking/edgeTracker.ts` in `tracking.worker.ts`; OpenCV.js or TS + WASM SIMD):
   - Per frame, project the visible model edges (crease + silhouette) at the predicted pose. Silhouette edges come from the decimated mesh via the sign of adjacent face normals; visibility via a low-res depth pre-render or back-face tests.
   - Sample control points every 4–6 px along the projected edges. For each point, run a **1-D search along the normal (±15 px)** for the strongest gradient with matching orientation (multi-hypothesis).
   - Solve the pose on SE(3) with **IRLS Gauss-Newton** (Tukey weights) over 2–3 pyramid levels.
   - Outputs: pose, edge-match ratio, RMS residual (px), coverage, and **per-edge-segment match flags and residuals**, which feed Assisted Deviation Detection (Phase 9).
2. **Prediction / fusion:** constant-velocity model plus the gyroscope (`DeviceOrientation` / Generic Sensor API). Where WebXR `immersive-ar` exists (Android Chrome + ARCore), use the XR camera pose as a world prior and the edge tracker as the object correction (Twyn + SLAM pattern). Fix §2 M5: `renderer.xr.setSession` + `setAnimationLoop`.
3. **Quality gate:** GOOD when edge-match ≥ project threshold, residual ≤ 2.0 px and coverage ≥ 50 %. Otherwise DEGRADED, then NOT TRACKED after 0.5 s, with automatic re-init from the last pose plus the guide.
4. **Smoothing:** a One-Euro filter on the **displayed** pose only. Measurement uses the raw pose.
5. **Budget:** ≤ 25 ms per frame on a mid-range Android tablet at 640×360 tracking resolution. The UI thread only renders.
6. Delete the old 2-D placement pipeline in Screen6 (`smoothCentroidRef`, `detectedCentroid`, `autoDetectedScale`, `targetCenterX/Y`, `overlayScale`, `arRotX/Y`, `scenePan`, perspective presets, tap-to-anchor). Keep a small **6DoF fine-nudge** (mm / degrees, never scale) in Advanced Configuration; it seeds the tracker.

**Done when:** the twin stays on the part while orbiting ±60° at 20–40 cm, with drift < 1 mm at rest over 30 s, recovery after occlusion < 1 s, and ≥ 20 fps.

---

### Phase 7: AR screen, overlay and tools: Twyn View parity, R4, R8–R11, R14, R20 (5–6 days)
1. **Split `Screen6_ARInspectionWorkspace.tsx`** (3,579 lines) into `screens/session/`: `SessionScreen.tsx` (state machine), `CameraView.tsx`, `TwinOverlay.tsx`, `InitGuide.tsx`, `StatusPill.tsx` (+ tool chips), `LeftRail.tsx` (Home, Model tree), `RightToolbar.tsx`, `ToolsMenu.tsx`, `ClippingPanel.tsx`, `AdvancedConfigPanel.tsx`, `StepBar.tsx`, `LoadingDialog.tsx`; hooks `useCamera`, `useCalibration`, `useTracker`, `useSession`.
2. **Renderer rewrite** (`TwinOverlay.tsx`): create the renderer once; load the twin once per manifest; change modes via material and uniform swaps (no reload); dispose everything on unmount (§2 M1, M2). Projection from calibrated K with crop awareness (Phase 4).
3. **Default overlay "Twyn style" (R8):** translucent solid (default blue `#2f6fe0` at 55 % opacity, colour from Studio) plus **thick green edge lines** (`LineSegments2` / `LineMaterial`, 2–3 px, `#39ff6a`). Edges render on top with a slight depth offset. Alternative styles (Edges only, Solid, X-ray) live in Advanced Configuration.
4. **Layout (R9), tablet landscape first:** as §1.2 C. Large touch targets (≥ 48 px). Phone portrait fallback: toolbar moves to the bottom and panels become bottom sheets.
5. **Tools menu (R10):** a pop-up list anchored to the Tools button with the 6 entries. Each active tool adds a chip to the top pill.
6. **Clipping Tool (R11):** replaces the CSS split slider. Modes: **2D Vertical** (screen-space vertical plane: twin drawn only left of the handle), **2D Horizontal**, **3D Plane** (plane fixed in twin coordinates, along a principal CAD axis, moved by the slider). Panel: "Clipping – <mode>", segmented control, slider, **flip**, **reset**, close. Plus an **on-screen yellow drag handle**. Implementation: 2D modes via a camera-facing clip plane recomputed each frame; 3D mode reuses the existing `clipPlaneRef` / material `clippingPlanes` code (`ThreeCADViewer.tsx:1278-1304`).
7. **Flashlight (R14):** `track.applyConstraints({ advanced: [{ torch: true }] })` when `getCapabilities().torch` is available; otherwise hidden. **Lens:** pick among the back cameras (`enumerateDevices`) and zoom (`zoom` constraint) when supported; re-calibration is required per lens (Phase 4 stores intrinsics per lens).
8. **Advanced Configuration:** overlay colour, opacity, edge thickness, style; matching threshold override (session only); fine-nudge; Engineer mode (diagnostics).
9. **Snapshot** saves the composited AR image to the session gallery or the device (Web Share), with correct cover-crop compositing (§2 M8).
10. Remove the developer clutter from the operator UI (WebXR toggle, Diag, Sample, Auto-Fetch, Photo upload, perspective presets, scene pan).

**Done when:** every element of §1.2 C exists and works; mode switches are instant (< 16 ms, no reload); there is no WebGL context loss after 100 switches; 3 first-time users finish a session without help.

---

### Phase 8: Dimensional inspection engine and Measurement Tool, R13, R21 (6–8 days)
**Goal:** real measurements with uncertainty, evaluated per ISO 14253-1. This is the project's extension beyond the videos (§1.3).
1. **Keyframe capture:** when tracking is GOOD and steady (angular velocity < 5°/s, residual < 1.5 px), capture **full-resolution** frames with the pose and K. A step lists its features; the step bar guides the user to 3–5 viewpoints per feature ("view the toe from the side").
2. **Per-feature measurement** (backend `backend/app/metrology/edge_measurement.py`):
   - Project the feature anchor and axis with the keyframe pose; build ~20 **scanlines** perpendicular to the feature.
   - Find **sub-pixel edge pairs** (gradient peak with parabolic fit); reject outliers (MAD).
   - **Back-project** onto the feature's measurement plane (CAD anchor/axis × pose) to get mm; fuse across keyframes (weighted median).
3. **Uncertainty (GUM):** calibration, pose covariance, edge localisation, depth and keyframe dispersion → `u_c`, `U = 2·u_c`.
4. **Decision** via the existing `ToleranceEvaluator` (`backend/app/metrology/tolerance_evaluator.py`, after the §2 C2 key fix), with asymmetric tolerances honoured. PASS / FAIL / UNCERTAIN.
5. **Results become Inspection Points automatically** (source `AUTO_MEASUREMENT`): title = feature name, part reference = feature ID, classification OK (PASS) / NOK (FAIL) / Neutral (UNCERTAIN), notes = "actual 88.31 mm, nominal 88.12 ± 1.00, U ±0.42", plus the evidence crop (with scanlines drawn) as a Capture. They appear in the step and in the report like manual points.
6. **Measurement Tool (R13):** tap two points on the twin surface (raycast); show a 3D dimension line with the CAD distance. Also an **actual mode**: tap a twin point, then a real edge in the image; the tool finds the nearest image edge along the screen direction and reports the distance in mm with U from the pose. "Add to inspection point" copies the value into the deviation XYZ mm note.
7. API: `POST /sessions/{id}/keyframes`, `POST /sessions/{id}/measure` → `[{feature_id, actual_mm, deviation_mm, U_mm, decision, n_scanlines, n_keyframes, evidence_url, point_id}]`.

**Done when:** on reference clips measured with a caliper or CMM (Phase 13), length/width features show bias ≤ 0.5 mm and σ ≤ 0.3 mm at 300 mm working distance, and diameters are reported with honest U.

---

### Phase 9: Assisted Deviation Detection and deviation colouring, R12 (2–3 days)
1. **Mode A, Assisted Deviation Detection (the video behaviour):** use the Phase 6 per-edge match flags, averaged over ~15 frames. **Green** = CAD edge found in the image within the search band; **red** = not found (missing, bent or misplaced geometry, e.g. a leg out of position); **grey** = not observable from this view (occluded or grazing). Toggled from the Tools menu; chip "Assisted Deviation Detection Active". Each edge needs ≥ 10 observations before it is coloured.
2. **Mode B, tolerance colouring (extension):** colour edge segments by local residual in mm (px residual × depth / f): green ≤ ½ tolerance, amber ≤ tolerance, red > tolerance. Selected in Advanced Configuration.
3. Captures taken while a mode is active keep the colours, so the report shows them.

**Done when:** with a deliberately deformed clip (or a 3D-printed clip with one leg offset by 3 mm), the affected leg shows red and the rest green, consistently over 10 trials.

---

### Phase 10: Steps, Inspection Points and Observation Capture, R15–R17 (4–5 days)
1. **Step bar (R15):** bottom centre, `Step n – <name>`, observation count, `n/m`, ‹ ›. Steps come from Studio. The Flag button marks a step done; the next step opens.
2. **Inspection Point panel (R16)**, opened from the teal Inspection Point button. If the user taps the twin first, the point is **anchored** at the raycast hit and shows as a pin that stays on the part (reuse the raycast and projection code in `ThreeCADViewer.tsx`; anchor in canonical CAD coordinates). Fields, exactly as in V3:
   - *Information:* Title (default "New Inspection Point n"), Part Reference, Notes.
   - *Observation:* **Classification** segmented control **Neutral / NOK 👎 / OK 👍**.
   - **Captures:** count, thumbnails (open / delete / re-annotate), **add capture** (camera icon) → Observation Capture.
   - *Deviation:* **Deviation characteristic** (picker: Missing part, Wrong position, Wrong dimension, Deformation, Surface defect, Other) and **Position deviation note (mm)** X / Y / Z inputs (pre-filled by the Measurement Tool).
   - Discard / Save → toast "Success – New Inspection Point created".
   - The Krone-variant fields (project description, part class, part identification, task description/notes) are shown read-only from Project/Step in a collapsible header.
3. **Observation Capture (R17):** full-screen editor over the frozen AR composite (video + twin + active-tool colours, cover-crop correct). Toolbar: **Colour** red / green / yellow / white; **Tool** pen / marker (semi-transparent, wide) / eraser; **Pen size** 3 sizes; **Actions** undo / redo / clear (trash); **Notes** field; Cancel / Save. Implementation: an `<canvas>` sketch layer with a stroke list (for undo/redo), Pointer Events with pressure, stored as a separate PNG plus a merged JPEG.
4. **Backend:** replace the annotation model with `InspectionPoint` + `Capture` (keep data migration from `spatial_annotations`); endpoints `POST/GET/PUT/DELETE /sessions/{id}/points`, `POST/DELETE /points/{id}/captures` (multipart: composite, sketch, merged, notes, pose). Reuse the CRUD patterns in `api/v1/registration.py:311-490`.
5. **Offline tolerance:** queue point and capture uploads in IndexedDB and retry.

**Done when:** a point can be created, anchored, captured, sketched, classified, edited and deleted; anchored pins stay on the physical spot (≤ 3 mm visual error) while moving; counts in the step bar update.

---

### Phase 10b: Home, Projects and Sessions, R2, R3, R18 (2–3 days)
1. **Home screen** per §1.2 B: project table (status dot, preview thumbnail rendered from the Studio viewpoint, last used, name, type "Inspection"), search, Project Details panel, Inspection Sessions list (resume a paused session, open the report of a finished one), **Start Session** (asks for an optional session name). Reuse the table code in `Screen9_InspectionHistory.tsx` and the card patterns in `Screen3_CADLibrary.tsx`.
2. **Session lifecycle:** `OPEN → PAUSED (continue later) → OPEN → FINISHED`. Track the duration across pauses.
3. **Leave Inspection dialog (R18)**, from Home or the last step's Flag: "You completed n out of m steps. …"; **Continue session later** checkbox; **Session name**; Continue session / Leave. Leaving a FINISHED session opens the report viewer.
4. **Navigation:** the app opens on Home. The old 18-screen sidebar is hidden from the inspection flow (see D6).

**Done when:** a session can be started, paused, resumed on another day with all points intact, and finished.

---

### Phase 11: Report viewer and exports (PDF / XLS / CSV), R19 (3 days)
1. **Report content** (rewrite `backend/app/reporting/pdf_generator.py`, ReportLab):
   - **1. Introduction:** project name, description, part class, twin revision, author, inspector/user, session name, created on, **3D render of the twin** (from the Studio viewpoint; optional highlight of the steps' features), device and calibration, `metrology_grade`.
   - **2. Inspection Summary:** Author, Inspector, Inspection points x/y, **Positive rate** (OK), **Negative rate** (NOK), **Neutral rate**, **Duration** (hh:mm:ss), Date. Table: Nr · Inspection Point (title, details) · Part Ref · Result (NOK highlighted pink, OK green) · Notes. When dimensional results exist, a second table: feature · nominal · tolerance · actual · Δ · U · decision.
   - **3. Inspection Step n** (one section per step): its inspection points, each with merged annotated captures, classification, deviation characteristic and XYZ note, and measurement evidence crops.
   - Options: **Detailed report** on/off (off = summary only) and **NOK observations only**.
2. **Exports:** `GET /reports/{session}.pdf | .xlsx | .csv?detailed=1&nok_only=0`. XLS via `openpyxl` (sheet "Summary" and sheet "Points" with embedded thumbnails); CSV = one row per inspection point.
3. **Report viewer** in the app (`ReportViewer.tsx`): render the PDF with `pdf.js`; page ‹ › and "Page n / N"; zoom − / +; search; **Bookmarks / Thumbnails** sidebar; toggles Detailed report / NOK Obs. only (re-request); export buttons **XLS / CSV / PDF**; close ✕. Share via the Web Share API on tablets.
4. Every number in a report must trace to a stored row and an evidence image; no fabricated values.

**Done when:** the report for a finished session opens in < 5 s, matches the V3 structure (Introduction / Summary / Steps), and all three exports download correctly with filters applied.

---

### Phase 12: Backend restructuring and API contract (3 days, in parallel with Phases 5–11)
1. Routers: `projects.py` (+ steps, publish), `twin.py`, `calibration.py`, `sessions.py` (create, resume, pause, leave, keyframes, measure), `points.py` (points + captures), `reports.py`. Remove the old `registration/estimate-pose`, `inspection/process-frame`, `identify-object` and `map-defects`.
2. Per-session state in a `SessionRegistry` (§2 C9); persist session status and duration in the DB.
3. Models per §3; Alembic migrations instead of `create_all`; migrate `spatial_annotations` into `inspection_points`.
4. Unify storage under `backend/storage/` (twins, projects, calibrations, `sessions/{id}/captures`, reports). Serve through `/storage`. Remove `static/` and the `frontend/public/storage` copy (Vite proxies `/storage`).
5. Security: CORS limited to the dev origins, `SECRET_KEY` from env, upload validation (images only, ≤ 8 MB), safe file names, admin role for `/studio` endpoints.
6. Replace `datetime.utcnow()` with `datetime.now(timezone.utc)` and FastAPI `on_event` with lifespan; add `openpyxl` to `requirements.txt`.
7. `services/api.ts`: generate types from the OpenAPI schema (`openapi-typescript`).

**Done when:** the OpenAPI schema lists only the new endpoints and every endpoint has tests.

---

### Phase 13: Validation, accuracy study, video-parity check and tests (5–6 days)
1. **Ground truth:** measure 3 physical e-Clips (one out of tolerance or deliberately deformed if possible) with a calibrated caliper / micrometer or a CMM, for every feature in `features.json`.
2. **Accuracy study:** 3 operators × 3 devices × 3 clips × 3 repeats → bias, repeatability, reproducibility (**Gauge R&R**, %GRR vs. tolerance), and OK/NOK agreement. Write the results to `TEST_REPORT.md`. Features with %GRR > 30 % are marked visual-only (never auto-classified).
3. **Tracking tests:** lock time and success rate, drift, recovery; lighting (office, shop floor, outdoor sun as in V2, backlight); backgrounds (plain, cluttered, pallet, rail sleeper).
4. **Video-parity walkthrough:** replay the V3 sequence on our app: Studio authoring → publish → Home → Start Session → loading → Not Tracked guide → Tracking Quality Good → walk around → Clipping Tool → Assisted Deviation Detection → Inspection Point (NOK, "Missing parts x2"-style note) → Observation Capture with red circle → step done → Leave Inspection → report viewer → XLS/CSV/PDF. Then V2 (outdoor, walk-around, OK/NOK capture) and V1 (circle issue → report). Record our own demo video and tick **R1–R22** in a table, with timestamps side by side with the reference.
5. **Automated tests:**
   - Python: projection consistency (Phase 3), calibration on synthetic ChArUco, edge measurement on synthetic renders (error < 0.05 mm), tolerance evaluator, projects/steps/sessions/points/captures CRUD, session pause/resume/duration, report PDF/XLSX/CSV contents (rates, filters).
   - TS (Vitest, added to `package.json`): edge tracker on recorded sequences with ground-truth poses, One-Euro filter, K-projection and crop math, sketch editor undo/redo, clipping plane math.
   - E2E (Playwright with a fake camera fed from a recorded video): Home → session → point + capture → leave → report export.

**Done when:** all §5 criteria are met and documented, including the R1–R22 parity table.

---

### Phase 14: Packaging, deployment and documentation (2 days)
1. `start_all.bat` and `docker-compose.yml` updated to one storage path and one DB; HTTPS dev certs generated, never committed.
2. PWA manifest: installable, fullscreen, **landscape on tablets**, camera permission hints.
3. Optional: the Android WebView wrapper (`android/`) updated for camera + torch + HTTPS, if kept (D4).
4. Docs: `README.md` (single part, Studio + inspection flow, calibration with the printable board), `ARCHITECTURE.md` (frames, pipeline, data model, API), `DEVELOPMENT_STATUS.md` (honest per-phase status), and a 1-page operator quick guide with screenshots of each §1.2 screen.

---

## 5. Acceptance criteria (definition of done)

| Area | Criterion |
|---|---|
| Scope | Only `ERC-SOLIDWORKS-ECLIP` exists in UI, API, DB, assets and tests (grep-verified). |
| Twin = drawing | Every T-5919 dimension D-01…D-17 holds on the 3D twin within ±0.05 mm (automated test); view overlays on the scanned Elevation / Side / Plan have RMS ≤ 0.5 mm; engineering sign-off recorded. |
| Auto-superimpose & lock | The twin snaps onto the real clip without markers and stays locked while walking around (§1.5 criteria), shown side by side with the reference videos. |
| Video parity | Every requirement R1–R20 is demonstrable in the Phase 13 walkthrough, with screen elements and labels as in §1.2. |
| Integrity | No synthetic or hard-coded measurement, confidence or calibration value anywhere (code review + grep for literals like `98.5`, `82.5`, `99.`). |
| Registration | Init-guide lock < 3 s in ≥ 90 % of trials; auto-init ≥ 60 % within 5 s; pill states correct. |
| Tracking | ≥ 20 fps on a mid-range Android tablet; stays locked through ±60° orbit; drift < 1 mm over 30 s at rest. |
| Overlay | When tracking is GOOD, twin edges coincide with real edges within ≤ 2 px RMS (from recordings). Clipping Tool works in all 3 modes. |
| Deviation detection | A 3 mm leg offset shows red; an intact clip is ≥ 90 % green on observable edges. |
| Metrology (EXT) | Length/width: bias ≤ 0.5 mm, σ ≤ 0.3 mm at 300 mm. Every value has U; decisions follow ISO 14253-1. |
| Inspection points | Create, anchor, capture, sketch, classify, edit, delete; pins stay on the physical spot (≤ 3 mm). |
| Sessions | Start, pause ("continue later"), resume, finish; duration correct. |
| Reporting | Viewer with Introduction / Summary / Steps; Detailed and NOK-only filters; **PDF, XLS and CSV** exports; generated in < 5 s; every number traceable. |
| Quality | `tsc` clean, `pytest` green, Vitest green, Playwright E2E green; no WebGL leaks after 100 mode switches. |
| Security | No private keys or default secrets in the repo; CORS restricted; `/studio` requires an admin role. |

---

## 6. Open decisions (need an answer)

| ID | Decision | Default if no answer |
|---|---|---|
| D1 | **Platform:** stay browser-based (this plan), or build a native app (Unity + VisionLib SDK, which is the engine Twyn itself uses, or ARKit/ARCore, iPad Pro LiDAR) for a closer technical match and tighter accuracy? | Browser-based; revisit after the Phase 13 accuracy study. |
| D2 | **Resolved:** the master drawing is RDSO/T-5919 (`erc_cad.pdf`); the twin is rebuilt from it (Phase 3). Still needed: inspection gauge drawing **RDSO/T-5920** and IRS T-31 general tolerances for undimensioned tolerances; a high-resolution re-scan of the original sheet. | Provisional ±1.0 mm (lengths), ±0.30 mm (Ø A–B). |
| D3 | Canonical origin/datum for the clip (toe contact plane centre proposed). | As proposed. |
| D4 | Side projects `artwinclone/`, `mobile-ar/` (Unity), `twyn-view-android/`, `twyn-studio/`, `android/`: delete, or move to `archive/`? | Move to `archive/`. |
| D5 | Target devices for validation. The videos use an iPad Pro. | 1 Android tablet, 1 iPad (Safari), 1 mid-range Android phone. |
| D6 | The other screens (SPC, QMS/CAPA, Supplier, Copilot, Planning, Engineering Hub, Remote Collaboration) are unrelated to the reference workflow. Keep or hide? | Hide from the inspection flow (Home is the entry point); review them in a separate plan. |
| D7 | Twin Studio as a separate desktop app (as in V3), or an admin route in the same web app? | Admin route `/studio` in the same app. |
| D8 | Overlay default colour: Twyn uses translucent blue (V3/V1) or magenta (V2) plus green edges. | Translucent blue + green edges; configurable per project. |
| D9 | Naming/branding of the app screens (the reference app is "Twyn View"). We must not copy Visometry's name or logo. | "VisionInspect View" / "VisionInspect Studio", own logo. |

---

## 7. Effort summary

| Phase | Days (1 dev) |
|---|---|
| 0 Safety net | 0.5 |
| 1 Remove other models | 1 |
| 2 Critical bug fixes | 1–2 |
| 3 Build twin from T-5919 drawing + validation | 4–5 |
| 4 Calibration | 2 |
| 4b Twin Studio (authoring) | 2 |
| 5 Registration (init guide + auto-init) | 5–7 |
| 6 Edge tracking | 5–7 |
| 7 AR screen, overlay, tools (Twyn View parity) | 5–6 |
| 8 Dimensional engine + Measurement Tool | 6–8 |
| 9 Assisted Deviation Detection | 2–3 |
| 10 Steps, Inspection Points, Observation Capture | 4–5 |
| 10b Home, Projects, Sessions | 2–3 |
| 11 Report viewer + PDF/XLS/CSV | 3 |
| 12 Backend restructure | 3 (parallel) |
| 13 Validation + video parity | 5–6 |
| 14 Packaging & docs | 2 |
| **Total** | **≈ 52–65 dev-days** |

Critical path: 0 → 1 → 2 → 3 → 4 → 4b → 5/6 → 7 → 10 → 11 → 13. Phases 8, 9, 10b and 12 can overlap once Phase 6 has a working tracker.
