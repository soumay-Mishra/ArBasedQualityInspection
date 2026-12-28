# Test Report: AR Digital-Twin Inspection (VisionInspect AR)

## Update 2026-12-15: tracking, AR mode, lighting, overlay

All on the development PC (Windows, CPU only, no NVIDIA GPU). **Not yet run on a phone.**

| Check | Result |
|---|---|
| Frontend unit + integration (vitest) | 61 passed, 3 skipped (env-gated real-data tests) |
| Real ERC video (`erc_real_video.mp4`, 222 frames, `VIDEO_DIR`) | first lock frame 1; **194 tracked**, 27 degraded, 1 not tracked; 127-212 ms/frame while locked across 3 runs (PC load varies; was ~200) |
| Demo background photos, automatic (`PHOTO_DIR`) | correct locks 11, 12, 13, 16, 19 (frames 1-2); 15 locks on a cable unless the clip is tapped; 9, 10, 14, 17, 18 no lock |
| Same photos, tap-to-select (`PHOTO_TAPS`) | 15: no wrong lock; 18: correct lock |
| Guide-aligned lock without silhouette (`guideLock.test.ts`) | 5/5 real clips lock in 3-4 frames; guide on the cable: no lock |
| Low light: photos at 25 % gain + noise + auto-levels (`PHOTO_GAIN=0.25`) | all previous correct locks kept, photo 14 additionally locks correctly |
| Depth check (synthetic ARCore depth) | true pose 0.68, 4-8 cm off <= 0.17 (gate 0.4 / keep 0.2) |
| AR-mode geometry (`xrSession.test.ts`) | room anchoring exact (1e-6) under phone motion |
| Browser end-to-end (Playwright, fake camera) | loaded 4.6 s, locked 10.0 s, modes, measurement, deviation, sketch, report, NOK point persisted; 0 console errors |
| Multi-view room fusion (`worldFusion.test.ts`) | 1 view: 10 mm depth error (4 %); +4 views from other angles: < 3 mm; moved part: restarts at the new place |
| Far part, 2x distance (`PHOTO_FAR`) | without zoomed search: 3 photos lock (13, 15, 19); with region-of-interest zoom (`PHOTO_ZOOM`): 6 lock (11, 12, 13, 15, 16, 19) = same as at normal distance |
| Close part with zoom on (`PHOTO_W=320 PHOTO_ZOOM`) | same locks as without zoom (no harm) |
| Generic CAD upload (`backend/tests/integration/test_generic_twin.py`) | 3 passed |
| Session delete endpoints (temporary DB) | single + bulk-finished delete, image folder removed, open sessions kept |

Performance vs. targets (measured, PC): tracking ~5-8 fps (127-212 ms/frame while locked, load-dependent) in Node, 0.8 s/frame while searching in
a headless browser; the 20-30 fps / <100 ms targets are **not met** on CPU. Phone numbers: not yet measured.

---

## Earlier report (RDSO Elastic Rail Clip MK-V, T-5919)

Date: 2026-12-08 (real-footage update) · Plan reference: `plan.md` Phase 13 · Build: `master` (see git log)

All results below come from automated runs on the development PC. **No physical clip has been measured yet**
(see §8). Synthetic tests render the twin itself as the "real" part, so they prove the algorithms and the
flow, not the real-world accuracy.

---

## 1. Test suites

| Suite | Command | Result |
|---|---|---|
| Backend unit + integration (pytest) | `python -m pytest backend/tests -q` | **73 passed**, 0 failed |
| Frontend unit (vitest) | `cd frontend && npm test` | **35 passed** (7 files; the real-video test runs only with `VIDEO_DIR`) |
| Real-footage regression (`erc_real_video.mp4`, 222 frames) | see §3a | **pass**: first lock at frame 4, 208/222 frames overlaid, no wrong-scale lock |
| Frontend type check | `cd frontend && npx tsc --noEmit` | clean |
| Browser end-to-end, session flow (Playwright, fake camera), two clips: near the guide, and about 125° away from it | `python tests/e2e/session_e2e.py <dir> https://127.0.0.1:3000` | **both pass, 0 console errors** |
| Browser end-to-end, calibration (Playwright, fake camera showing the ChArUco board) | scratch script (see §4) | **pass, 0 page errors** |

## 2. Digital twin vs. drawing RDSO/T-5919 (Phase 3)

Source: `backend/storage/twins/ERC-SOLIDWORKS-ECLIP/validation_report.json`, measured on the exact B-Rep
(OCC optimal bounding box and sections perpendicular to the centreline). Acceptance: ±0.05 mm (toe flat ±0.10 mm).

| Check | Drawing | Twin | Dev. |
|---|---|---|---|
| D-01 overall length | 110.00 | 110.000 | 0.000 |
| D-05 overall height | 68.00 | 68.000 | 0.000 |
| D-06 heel arch top | 50.50 | 50.495 | −0.005 |
| D-07 toe flat height | 21.20 | 21.200 | 0.000 |
| D-08 end-A underside | 4.90 | 4.920 | +0.020 |
| D-09 toe axis / end-A axis offset | 48.70 / 34.70 | 48.700 / 34.700 | 0.000 |
| D→B / D→C / taper B–C | 90 / 82 / 8 | 90.000 / 82.000 / 8.000 | 0.000 |
| Ø A–B / Ø C–D (and at C) | 23.00 / 20.64 | 22.961 / 20.636 | −0.039 / −0.004 |
| Flat toe length / width | 35 / 12 | 34.982 / 11.989 | −0.018 / −0.011 |
| Rear-most surface (D-03 reference) | −0.70 | −0.700 | 0.000 |
| D-02 toe ℄ from D (centre of the flat face) | 41.80 | 41.799 | −0.001 |
| D-03 rear of outer arch → toe ℄ | 42.50 | 42.499 | −0.001 |
| D-04 end-A cut (54 + 15) | 69.00 | 69.000 | 0.000 |

**All 19 checks pass.** D-02, D-03 and D-04 were added on 2026-12-07, after the toe ℄ was found 0.54 mm off and corrected (see `CAD_VALIDATION.md`). Manufacturability: minimum bend radius 15.16 mm (≥ 13.5), bar-to-bar axis 37.85 mm
(≥ 23), bar-to-leg 35.22 mm (≥ 21.82). Mesh watertight, 54 198 faces, 141 814 mm³. The 20 000-face tracking
model differs from the B-Rep extents by at most 0.022 mm.

**Export mesh** (`output/meshes/part_model.{glb,stl}` = `twin.{glb,stl}`; `output/diagnostics/geometry_validation.json`):
- It is an analytic triangulation of the same centreline, radii and cut planes as the B-Rep (`backend/cad/tube_mesh.py`;
  the two planar cuts are exact manifold3d booleans).
- **75,114 triangles** (spec range 50,000–100,000, target 75,000).
- Watertight, consistent outward normals, one component, no degenerate or duplicate faces.
- **0 self-intersecting triangle pairs**, from an exact separating-axis test that was checked on positive and negative
  controls.
- manifold3d reports it valid.
- Bounding box within **0.0025 mm** and volume within **0.13 %** of the exact B-Rep.
- All 21 drawing checks pass when measured on this mesh.
- An earlier OCC re-tessellation of the swept B-spline face had sliver fans with real crossings of up to 0.1 mm, and was
  replaced.

**Reconstructed drawing** (`output/cad/reconstructed.dxf`, mm):
- Hidden-line projections of the exact B-Rep in the sheet's three views (elevation, side elevation, plan).
- Layers: PART_OUTLINE, HIDDEN_LINES, CENTERLINES, DIMENSION_LINES and TEXT.
- 14 true DXF dimensions measured on the twin: 110.0 / 41.8 / 42.5 / 54 + 15 / 68 / 50.5 / 21.2 / 4.9 / 34.7 / 48.7 / 82 /
  90 / 8.

Undimensioned curves vs. the scanned drawing views (informative only; drawing is NOT TO SCALE), median
outline-to-ink distance: elevation 0.62 mm, side 0.75 mm, plan 1.89 mm (`docs/twin_validation/`).

## 3. Tracking and registration (Phases 5–6)

**Unit tests (synthetic frames rendered from the twin, 1280×720):**

| Start offset from true pose | Final rot. error | Final trans. error | Inliers | RMS | Time / frame (Node) |
|---|---|---|---|---|---|
| translation 6/−5/15 mm | 0.39° | 0.23 mm | 84.0 % | 0.25 px | 260 ms |
| rotation ≈4° about the part | 0.39° | 0.23 mm | 84.0 % | 0.25 px | 169 ms |
| rotation ≈8° about the part | 0.39° | 0.23 mm | 84.0 % | 0.25 px | 345 ms |
| 5° + 8 mm combined | 0.39° | 0.23 mm | 84.0 % | 0.25 px | 198 ms |

All starts converge to the same pose. The residual 0.39° is the limit set by the synthetic renderer's
anti-aliasing, not by the tracker. (Times are from a loaded PC running several test files in parallel.)

Two tracker changes come from the hard-scene work (below):
- **Occlusion-aware control points:** edges hidden behind another part of the clip are no longer searched.
  - A coarse z-buffer is used; a point is culled only when its whole 3×3 cell neighbourhood is more than
    8 mm in front of it.
  - At the true pose, 0–1 of the 20–55 culled points have an image edge.
  - Inliers at the true pose rose from 78.6 % to 84 %.
  - Convergence from 6° off for views from below rose from 1/6 to 3/6.
- **Adaptive edge threshold:** min(8, max(4, 0.75 × the image's 98th-percentile gradient)). Normal scenes
  keep 8, so a dark clip's weak outline still counts. Registration tests check four things: a lock within 4–10 frames from a
6°/10 mm offset guide; never locking on an empty scene; degrading and falling back to the guide when the part
leaves the view; and respecting the matching threshold.

**Global auto-initialization** (no need to match the guide; `globalSearch.ts`):
- A template search runs over 216 viewpoints × 3 distances × all image positions, on smoothed,
  orientation-consistent gradients.
- The best hypotheses are refined by the edge tracker.
- Each search takes about 0.6–1.5 s in the worker.

| Scene (single frame, unit tests) | Result |
|---|---|
| 3 viewpoints far from the guide, off-centre, plain background | 3/3 found; 0.07–0.36°, 0.3–1.1 mm |
| 10 random viewpoints with 14 strong clutter lines (some across the part) | **10/10** found; ≤ 1.03°, ≤ 2.3 mm |
| 5 viewpoints on a concrete-like textured background | **5/5** found; 0.18–0.89°, 1.0–1.6 mm, RMS 0.32–0.55 px |
| Textured background **without** the part, 32 frames through the lock state machine (both banks) | **never locks** (max 2 % inliers) |
| **Clip lying upside down** (3 views from below, lower template bank) | **3/3** found; 0.05–0.42°, 62–88 % inliers |
| **Dark / oiled clip** (grey 55–100) on a dark textured table (32 ± 9) | **4/4** found; 0.15–0.77°, 81–84 % inliers (44–51 % before the adaptive threshold, so it would not have locked) |
| **Glare** (strong specular highlights) | **4/4** found; 0.18–0.40°, 81–87 % inliers |
| **Two clips in view** | **3/3** lock onto one clip (0.24–0.28°); whatever passes the gate is always a real clip, never a blend |

A pass in these hard-scene rows also requires a lockable result: inliers ≥ 55 % and RMS ≤ 1.2 px.
For the upside-down clip, successive searches alternate between the upper and lower template banks. If the
first pass finds nothing lockable, the two best hypotheses are restarted rotated ±10°.
| Lock state machine with the guide about 150° from the truth | locks at frame 9 after 1 global search; < 1° |

**Lock gate:**
- To **acquire** a lock, 5 consecutive frames must pass all of: inliers ≥ the matching threshold, coverage,
  and RMS ≤ **1.2 px**.
- An existing lock is **kept** while RMS ≤ 2 px.
- Why the stricter acquire limit: during development, a textured background let a pose 64° off reach 82 %
  inliers at 1.87 px. A correct lock runs at 0.22–0.55 px.

**Browser e2e (fake camera fed with a 220-frame synthetic video on a textured table, hand-held motion):**

| Clip | Load | Lock after load | Lock quality | While moving | Avg. tracking time |
|---|---|---|---|---|---|
| Near the guide (6°/10 mm off), run 1 | 10.2 s (cold Vite compile) | 2.9 s | 77 %, 0.27 px | 10/10 samples "Tracking Quality Good" | 389 ms/frame |
| Near the guide, run 2 | 10.7 s | 3.7 s | 78 %, 0.26 px | 10/10 good | 536 ms/frame |
| Near the guide, with occlusion and the adaptive threshold | 6.0 s | **2.5 s** | 82 %, 0.27 px | 10/10 good | 251 ms/frame |
| **Far: az 160° / el 62° / off-centre** (about 125° from the guide), same build | 1.9 s | **7.7 s** (global search) | 83 %, 0.23 px | 10/10 good | 642 ms/frame |

Lock times scale with the frame time on this PC (about 0.5 s per frame in headless Chromium).

Re-run on 2026-12-08 with the silhouette initialisation and the separate bank worker (§3a), on a heavily loaded
PC (about 70 % CPU from other applications, 1.2–1.6 s per frame): near clip locks after 4 frames (9.7–12.6 s
including load), far clip after 52–65 frames (the far synthetic clip is found by the time-sliced template
search, whose budget is wall-clock, so it slows down with CPU load). Both: all modes, measurement, report and
inspection points pass, 0 console errors.

Tracking runs in a Web Worker; the frame times above are for a headless Chromium on this PC. A device-level
frame rate has **not** been measured yet (§8).

### 3a. Real footage: `erc_real_video.mp4` (phone video of a real MK-V clip turned in the hand)

The app's own per-frame code (`frameProcessor.ts` + `RegistrationController` + `PoseFilter`) runs offline on
the video's frames (640 px wide, every 3rd frame, default 67° intrinsics, no calibration):

```
python tests/e2e/prepare_real_video.py erc_real_video.mp4 <dir>
set VIDEO_DIR=<dir> && cd frontend && npx vitest run src/tracking/realVideo.test.ts
python tests/e2e/render_real_video.py <dir> output/diagnostics/real_video_tracking.mp4
```

| Metric | Result | Acceptance in the test |
|---|---|---|
| First lock | processed frame **4** (≈ 0.4 s of video) | ≤ 10 |
| Frames with the twin overlaid | **208 / 222** (187 tracking good, 21 degraded) | ≥ 85 % |
| Not tracked | 14 / 222 | ≤ 10 % |
| Wrong-scale or wrong-pose locks (checked per frame against the raw pose and the frame's silhouette area) | **0** | — |

Deliverables: `output/diagnostics/real_video_tracking.mp4` (overlay on every frame; green = tracking good,
amber = degraded, grey = guide) and `real_video_tracking_contact.png`.

How it works on real footage:
- **Any-angle initialisation by silhouette:** the clip is segmented (dark, low-colour steel, with a light-clip
  fallback). It is matched against a bank of 648 twin views with roll-invariant polar-Fourier descriptors.
  Roll comes from circular correlation, depth and position in closed form, then the edge tracker refines it.
- **Bank on its own core:** the bank (about 6 s of compute) is built by `silhouetteBank.worker.ts` while the
  session loads, so tracking frames never pay for it.
- **Fused lock gate:** edge inliers and RMS in mm (acquire ≤ 1.3 mm, keep ≤ 1.5 mm), region contrast, and
  silhouette IoU ≥ 0.35. The IoU check rejects a too-small twin whose edges line up with contours inside the
  real clip.
- **Fixes on 2026-12-08** (each one a real failure seen on footage or e2e):
  - A light component ringed by dark pixels (the table seen through the bow of the clip) is no longer taken
    as a light clip. This caused a wrong-scale lock at frames 378–396.
  - When segmentation finds no component covering the pose being verified, the IoU is reported as unknown,
    not 0. This blocked a correct far-clip lock.
  - A precise result (≤ 1.3 mm) always outranks a coarse one when choosing between initialisation and
    tracking.
  - The pose filter restarts on an accepted re-initialisation instead of lagging 2–3 frames behind it.

This is offline replay of one real video, not yet a live tablet trial (§8 item 1).

## 4. Camera calibration (Phase 4)

The ChArUco board is 9×6, 28/21 mm, DICT_5X5_100, captured through the calibration screen (`#/calibration`) at
1280×720 with auto-capture. Result: **17 views, RMS 0.254 px, CALIBRATED; fx 1010.6 / fy 1010.5 px** (synthetic truth ≈ 1012 px).
An earlier run gave fx 1013.6 with RMS 0.185 px. Backend unit tests also cover the solver on rendered boards.

## 5. Dimensional measurement (Phase 8)

**Nominal clip** (synthetic frames, exact intrinsics, 2 keyframes); value ± U (k = 2):

| Feature | Nominal (tol.) | Measured | U | Decision |
|---|---|---|---|---|
| D-01 overall length | 110 ±1 (prov.) | 109.939 | 0.246 | PASS |
| D-05 overall height | 68 ±1 (prov.) | 67.964 | 0.202 | PASS |
| D-06 heel arch top | 50.5 ±1 (prov.) | 50.455 | 0.273 | PASS |
| D-07 toe flat height | 21.2 ±1 (prov.) | 21.151 | 0.190 | PASS |
| D-08 end-A underside | 4.9 ±1 (prov.) | 4.925 | 0.134 | PASS |
| D-09T toe offset | 48.7 ±1 (prov.) | 48.704 | 0.199 | PASS |
| D-09A end-A offset | 34.7 ±1 (prov.) | 34.614 | 0.221 | PASS |
| D-03 rear arch → toe CL | 42.5 ±1 (prov.) | 42.444 | 0.173 | PASS |
| D-13 Ø A–B | 23.0 ±0.3 (prov.) | 22.973 | 0.223 | PASS |
| D-14 Ø at B | 23.0 ±0.3 (prov.) | 22.872 | 0.158 | PASS |
| D-15 Ø C–D | 20.64 +0.20/−0.15 (Note 3) | 20.528 | 0.226 | **UNCERTAIN** |
| D-02, D-16, D-17 | — | not measured | — | NOT OPTICALLY OBSERVABLE (underside) |

All errors are < 0.12 mm. D-15 is correctly reported UNCERTAIN: its −0.15 mm tolerance is smaller than the
optical uncertainty, so ISO 14253-1 guard-banding refuses a PASS. That diameter needs a gauge or a closer view.

**Deformed clip** (heel moved +1.6 mm): D-01 = **111.53 ± 0.36 mm → FAIL** (truth 111.6). The deviation is detected.

**In the browser** (uncalibrated, screening grade): "Measure step" registers 3/3 features of step 1 and writes them
as auto Inspection Points (e2e run: D-01 110.088 ± 0.586, D-05 67.744 ± 0.566, D-03 42.036 ± 0.621 → PASS).
U is larger there because the camera is uncalibrated.

**Measurement Tool, real-edge mode** (`measure_edge_deviation`):
- Tap the twin near its outline. The tool reports how far the real edge lies from the twin edge there
  (+ = material outside the CAD).
- It uses 9 parallel probes and the same GUM budget as the feature measurement.

| Case (heel's outermost point, view az 35 / el 48) | Truth along the probe | Reading |
|---|---|---|
| Nominal clip | 0 | −0.06 ± 0.18 mm |
| Heel pushed out 1.6 mm | ≈ +1.55 | +1.49 ± 0.19 mm |
| Heel pulled in 1.2 mm | ≈ −1.16 | −1.21 ± 0.19 mm |
| Browser e2e, nominal clip, uncalibrated (near / far clip) | 0 | +0.07 ± 0.26 / −0.32 ± 0.28 mm |

## 6. Workflow e2e (Phases 7, 10, 10b, 11)

The e2e run walks through the full video sequence:

1. Home.
2. Start Session (inspector name).
3. Loading Progress.
4. Not Tracked with the guide shown.
5. Auto lock: Tracking Quality Good.
6. Tools → Assisted Deviation Detection (green/red edges and chip).
7. Measure step.
8. Measurement Tool → Twin → Real edge, tap near the heel outline.
9. New Inspection Point: NOK, part ref "Heel", add capture, then a freehand sketch in Observation Capture, Save.
10. Home → Leave Inspection dialog → Leave.
11. Report viewer: 6 pages with bookmarks Introduction / Summary / Step 1–4.

The CSV export is checked to contain the manual point as NOK with part ref "Heel" and 1 capture.

Defects found and fixed during this phase:
- The report viewer showed "Worker was destroyed" after a superseded pdf.js load.
- Inspection-point edits made before "add capture" were lost.
- The tracking-outline shader failed to compile.
- Calibration lookups returned 404 noise.
- On the far-viewpoint clip, the first global-search version locked onto a **wrong** pose (texture matches at
  1.17 px). The orientation-consistent scoring and the stricter acquire gate fixed it; the same clip now locks
  correctly and measures 3/3.

## 7. Video parity (R1–R22)

| R | Requirement | Status | Evidence / gap |
|---|---|---|---|
| R1 | Twin Studio: viewpoint, matching threshold 40–80 %, steps, publish | ✅ | `#/studio/:uid`; default project az 35° / el 48° / 300 mm, 55 % |
| R2 | Home project list, search, details | ✅ | `HomeScreen.tsx` |
| R3 | Sessions list, resume, Start Session | ✅ | integration test `test_ar_workflow.py` (resume) |
| R4 | Loading Progress dialog | ✅ | e2e |
| R5 | Dimmed twin guide at the initial viewpoint, "Not Tracked" pill | ✅ | e2e screenshot s2 |
| R6 | Marker-less auto lock → "Tracking Quality Good" | ✅ | Guide hypotheses plus global auto-initialization from any upper-hemisphere view (§3). Browser: 2.5 s near the guide, 7.7 s from about 125° away. An upside-down clip is found via the lower template bank (3/3 synthetic). |
| R7 | Continuous tracking, re-initialize | ✅ | e2e 10/10 while moving; re-init button |
| R8 | Translucent solid + bright green edges | ✅ | screenshot s3 |
| R9 | Pill + tool chips, left Home / tree, right toolbar, bottom step bar | ✅ | screenshots |
| R10 | Tools menu (6 entries) | ✅ | |
| R11 | Clipping Tool 2D V / 2D H / 3D plane, slider, flip, reset, handle | ✅ | |
| R12 | Assisted Deviation Detection green / red | ✅ | screenshot s4 / s7 |
| R13 | Measurement Tool | ✅ | Twin ↔ Twin (two taps on the CAD) and Twin → Real edge (deviation ± U at a tap, §5); saveable as an inspection point |
| R14 | Flashlight, Lens | ✅ | Torch only where the camera exposes `torch` (Android Chrome; not iOS Safari) |
| R15 | Steps + step bar | ✅ | 4 default steps |
| R16 | Inspection Point panel (all fields, toast) | ✅ | e2e |
| R17 | Observation Capture sketch editor | ✅ | e2e |
| R18 | Leave Inspection dialog / continue later | ✅ | e2e |
| R19 | Report viewer, Detailed / NOK-only, XLS / CSV / PDF, rates, duration, bookmarks | ✅ | e2e, `test_ar_workflow.py` |
| R20 | Tablet landscape first | ✅ in layout | PWA manifest landscape; **not yet tried on a physical tablet** |
| R21 EXT | Dimensional inspection with U and ISO 14253-1 | ✅ synthetic | §5. Tolerances are mostly PROVISIONAL (T-5920 needed) |
| R22 | Single part (e-Clip) | ✅ | one product, one twin; others archived |

## 8. Not yet validated (needs the physical part / hardware)

Intake is ready for each item ([inputs/README.md](inputs/README.md)):
- `apply_tolerances` validates and records official tolerances; they survive a CAD rebuild.
- `compare_clip_measurements` writes `docs/PHYSICAL_VALIDATION.md` (clips vs drawing vs app).
- `release_twin` records the engineer's sign-off and refuses if any drawing check fails.


1. **Live real-camera tracking** on a tablet or phone over HTTPS: lock rate and time, robustness to lighting,
   rust and clutter, and device frame rate. Plan target: lock in < 3 s in ≥ 90 % of trials. One real phone
   video is validated offline (§3a); a live device trial is still needed.
2. **Physical accuracy** against 2–3 real MK-V clips measured with calipers or the T-5920 gauge, then a
   Gauge R&R study (10 parts × 3 operators × 3 repeats).
3. **Tolerances:** 10 of 14 features use PROVISIONAL tolerances until drawing RDSO/T-5920 and the IRS T-31
   general tolerances are supplied.
4. **Twin sign-off:** `manifest.json` status stays `DRAWING_CONFORMANT_PENDING_ENGINEERING_SIGNOFF` until an engineer approves it (`CAD_VALIDATION.md`).
5. **Hard scenes on real hardware.** Synthetic tests now cover a dark clip on a dark table, glare, two clips
   and an upside-down clip (§3), all passing. Real rust, oil films, motion blur and auto-exposure have not
   been tested, and need the tablet trial.

### 2026-12-16 — iPhone test fixes (lock beside the part)
- New `centroidSnap` (silhouetteInit.ts) + `FrameProcessor.snap`: a fit with partial silhouette overlap is shifted onto the segmented clip and re-fitted (kept only if IoU +0.08 and edge support kept).
- Guide lock needs silhouette IoU ≥ 0.5 (0.3 in Lot/heap mode).
- Unlocked guide drawn with white edges (was same green as a lock); calibration chip hidden on phones (overlapped the hint).
- Results: vitest 61 pass / 3 skipped; real ERC video tracked 206/222 (was 194), degraded 15, not tracked 1; photos: same locks (11,12,13,15,16,19).

### 2026-12-16 (evening) — busy background via depth, defect circles, text overlap, focus
- depthSegment.ts: table plane (RANSAC) from ARCore depth → parts above it feed the silhouette initialiser (any background). Android app now sends ARCore depth (DepthMode.AUTOMATIC, 96-wide grid) with each frame.
- busyDepth.test.ts: busy desk, guide NOT aligned, depth present → 3/3 locked (92.5 / 99.1 / 96.9 % overlap); empty busy background never locks.
- Red circles: every NOK point on the twin; clusters of CAD edges not found in the image (fit otherwise good) on the view.
- One message at a time at the top; point list collapsible; hidden while a panel / verdict / capture is open.
- Camera mode: focus follows the locked part and the tap point; Android Chrome offers the app (autofocus AR) first.
- vitest 64 passed / 3 skipped; vite build OK; APK rebuilt (contains depth code). Not run on a real phone here.

### 2026-12-17 — anchored defect circles, depth background blur
- Defects: CAD edges persistently missing in the image (rest of the fit good) grouped on the twin; marked only after ≥ 2 s stable lock, latched in twin coordinates (stay on the part from every angle); circle 70 % smaller (~5 mm).
- Depth background blur (tracker image only): everything > part distance + 120 mm blurred; busy room behind the table → lock at frame 1, 97.2 % overlap.
- vitest 64 passed / 3 skipped; real ERC video 206/222 tracked, 142 ms/frame median. Web-only change: no APK rebuild needed.

### 2026-12-17 — start-up latency
- Browser e2e (fake camera, PC): CAD locked 4.0–5.2 s after opening a session on a quiet PC (6.5–8.9 s at 76 % CPU load from other programs); before: ~10 s. After the camera is ready: lock in ~2.6–3.4 s.
- Changes: gzip + revalidation caching of twin files (tracking model 833 → 252 KB, bank 6.0 → 2.5 MB); tracking model and bank downloaded in parallel; search ranks candidates by a coarse fit first and stops searching further blobs after 320 ms; a candidate that passed once is confirmed by plain tracking (no new search); worker warm-up at start.
- start_all.bat picks a free backend port (8000 was occupied by another program: the app could not load).
- vitest 72 passed / 3 skipped; real ERC video 206/222 tracked; photos: same locks (11,12,13,15,16,19).
