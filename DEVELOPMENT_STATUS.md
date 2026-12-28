# VisionInspect AR: Development Status (2026-12-05)

Plan: [plan.md](plan.md) · Measured results: [TEST_REPORT.md](TEST_REPORT.md). This file reports only what exists
and has been verified.

## Scope
One part: **RDSO Elastic Rail Clip MK-V**, with a digital twin built from drawing **RDSO/T-5919** (`erc_cad.pdf`).
The product code is `ERC-SOLIDWORKS-ECLIP`, kept for continuity. All other CAD models and side projects were
removed or archived.

## Phase status

| Phase | Status | Evidence |
|---|---|---|
| 0 Safety net | ✅ | Git baseline `271b429`; backup outside the repo |
| 1 Single part | ✅ | One product + 14 drawing features; other assets archived |
| 2 Critical bug fixes | ✅ | Fabricated metrology removed; per-session state; hard errors instead of silent fallbacks |
| 3 Twin from T-5919 | ✅ built, **pending engineering sign-off** | All 19 drawing checks pass (every dimension on the sheet; the toe ℄ was corrected on 2026-12-07) ([CAD_VALIDATION.md](CAD_VALIDATION.md)) |
| 4 Calibration | ✅ | ChArUco capture UI and solve; calibrated projection; e2e RMS 0.254 px |
| 4b Twin Studio | ✅ | `#/studio/<project>`: viewpoint, threshold, steps, publish |
| 5 Registration | ✅ | Init guide + **any-angle silhouette initialization** (648-view bank built on its own worker) with the edge-template search as fallback. **Real phone video `erc_real_video.mp4`: lock at frame 4, twin overlaid on 208/222 frames, no wrong-scale lock** (TEST_REPORT §3a). Fused lock gate: inliers, RMS in mm (acquire ≤ 1.3, keep ≤ 1.5), region contrast, silhouette IoU |
| 6 Edge tracking | ✅ | Model tracker 0.39° / 0.23 mm on synthetic frames; occlusion-aware, adaptive edge threshold; stays locked while moving; synthetic hard scenes (dark clip, glare, two clips, upside down) pass |
| 7 Twyn View UI | ✅ | Pill and tool chips, toolbars, tools menu, clipping, flashlight, lens, advanced configuration |
| 8 Dimensional engine | ✅ synthetic | Errors < 0.12 mm on nominal frames; detects a +1.6 mm heel deviation. Measurement Tool: Twin ↔ Twin and Twin → Real edge (±0.1 mm on ±1.2–1.6 mm heel offsets) |
| 9 Deviation detection | ✅ | Green/red edges from the tracker's per-point match flags |
| 10 Points + captures | ✅ | Panel, sketch editor, steps |
| 10b Home / sessions | ✅ | Project list, sessions, resume, Leave Inspection |
| 11 Report | ✅ | Viewer, bookmarks, filters, PDF / XLS / CSV |
| 12 Backend restructuring | ✅ | `/ar` workflow API; legacy ORB registration, AI defect and old inspection routers removed |
| 13 Validation | 🟡 synthetic + one real video (offline) complete; **live device trial and physical measurements pending** | [TEST_REPORT.md](TEST_REPORT.md) |
| 14 Packaging and docs | ✅ | README, ARCHITECTURE, operator guide, PWA manifest (fullscreen, landscape), docker-compose (one SQLite DB, one storage), `start_all.bat` |

## Verified on 2026-12-08
- `pytest backend/tests`: 73 passed. `vitest`: 35 passed (+ the real-video regression with `VIDEO_DIR`). `tsc --noEmit`: clean.
- Real-footage regression on `erc_real_video.mp4`: first lock at frame 4, 208/222 overlaid; render in `output/diagnostics/real_video_tracking.mp4`.
- Browser e2e (near and far synthetic clips): full flow passes, 0 console errors.
- Spec deliverables: `output/cad/reconstructed.dxf` (mm, `$INSUNITS` 4), `output/meshes/part_model.{glb,stl}` (75,114 triangles, watertight, no self-intersections).

## Verified on 2026-12-05
- `pytest backend/tests`: 54 passed. `vitest`: 29 passed. `tsc --noEmit`: clean. `vite build`: OK.
- Browser e2e (Playwright, fake camera, synthetic clip videos near the guide and about 125° away from it): full flow, 0 console errors.
  - Automatic lock 4.5 s after load near the guide, 7.6 s from about 125° away (global search).
  - Stays locked while moving.
  - Measure step: 3/3.
  - Real-edge measurement at the heel.
  - NOK point with a sketch capture.
  - Leave, then a 6-page report.
  - The CSV contains the NOK point.
- Calibration e2e through `#/calibration`: CALIBRATED, RMS 0.254 px.
- `start_all.bat` picks the first free frontend port (3000, 3100, 3200, 5173) and prints it; on this PC 3000 is held by another program.

## Open items (need input or hardware)
Each item has a ready intake: see [inputs/README.md](inputs/README.md) (templates + `apply_tolerances`,
`compare_clip_measurements`, `release_twin`, all tested).

1. **Physical validation:** live real-camera tracking on a tablet or phone (lock rate and time, lighting, frame
   rate; one recorded phone video already passes offline);
   measurements against 2–3 real clips; Gauge R&R.
2. **Tolerances:** RDSO/T-5920 (inspection gauge) and IRS T-31 general tolerances. Until then, 10 of 14
   features use PROVISIONAL tolerances.
3. **Twin sign-off** by an engineer. After that, set `manifest.json` → `status: RELEASED`.
4. **Hard scenes on real hardware:** real rust, oil, motion blur and auto-exposure. The synthetic versions (dark
   clip, glare, two clips, upside down) pass.
5. Flashlight works only where the browser exposes `torch` (Android Chrome; not iOS Safari).
