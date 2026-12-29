# VisionInspect ERC — Root Cause & Bug Fix Log (`VisionInspect_Bug_Fixes_and_Implementation.pdf`)

Date: 2026-12-22

## Why Things Were Not Working (Root Causes Observed)

1. **R01 — Twin Misalignment & World Anchor Drift (`registration.ts`, `SessionScreen.tsx`)**
   - `RegistrationController.update()` returned `state: 'TRACKING_GOOD'` even on weak `softBad` frames without exposing whether the current frame actually passed the geometric gate (`fitAccepted`).
   - `SessionScreen.tsx` fed `DEGRADED` observations (`weight: 0.3`) and `softBad` frames into `fuserRef.current.add(...)`, which shifted `worldObjRef.current` away from the true physical rail clip.
   - Worker errors could leave `busyRef.current = true`, stalling tracking.

2. **Q01 / Q02 / M01 — Screening Session Saving False `OK` & $\sqrt{n}$ Uncertainty Shrink (`ar.py`, `twin_measurement.py`)**
   - `twin_measurement.aggregate_keyframes()` used inverse-variance weighting across repeated keyframes, shrinking uncertainty by $\sqrt{n}$ (`±0.12 mm` → `±0.03 mm` after 16 identical POSTs) and flipping `UNCERTAIN` to `PASS` (`OK`) even in `SCREENING` (uncalibrated) sessions.
   - `ar.py` defaulted missing `rmsPx` to `0.5` instead of conservative `1.0`, and did not enforce server-side `verified_cam` / `approved_tol` gating before writing `OK`/`NOK` points.

3. **Q03 — Missing Persistent Capture Receipt & Client `capture_id` (`ar_inspection.py`, `ar.py`, `arApi.ts`, `SessionScreen.tsx`)**
   - `arApi.addKeyframe` did not send `capture_id`, and `ar.py` stored receipts only in an in-memory dictionary (`_CAPTURE_RECEIPTS`), which was lost across restarts and unsafe under multi-worker concurrency.

4. **Q04 — Metrology Rule Edge Cases (`rule.py`)**
   - `decide()` accepted `u_expanded == 0` as `PASS` and raised `InvalidOperation` on `NaN`.
   - `disposition()` returned `AWAITING_APPROVAL` for empty `required_keys` and allowed insertion order (`REVIEW` before `FAIL` or missing key before `FAIL`) to hide `FAIL` / `HOLD`.

5. **T01 / T02 / T03 — Stale Capture Gate & Unbounded `firstBank` (`gates.ts`, `SessionScreen.tsx`)**
   - `createCaptureGate` did not reset streak in `ready()` on expiry, accepted future timestamps (`f.t > now`) and non-advancing exposures (`f.t <= last`), and was not wired into `SessionScreen.tsx`.
   - `firstBank` waited indefinitely when a loader ignored `AbortSignal` and did not validate the `buildLocal` fallback output.

6. **A01 / A02 / A03 / A04 / S01 — Android Native Bridge & Security (`nativeAr.ts`, `SessionScreen.tsx`)**
   - `NativeArSession.grab()` posted `{ cmd: 'frame' }` before registering `pending` and had no timeout, risking an indefinite hang on lost native replies.
   - `startXr` had no `startingXrRef` guard against double-taps, did not wire `xr.onStatus` errors, and `registerFrozenFrame` had no registration timeout.
   - Field diagnostic uploads (`/diag`, up to 150 frames) ran automatically instead of being opt-in (`visioninspect_diag === '1'`).

7. **C01 / C02 — OpenCV 5.1.0 Array-Shape Unpacking (`drawing_processor.py`, `phase1_pdf.py`)**
   - `line[0]` and `lines[:, 0]` unpacked scalar integers instead of 4-element coordinates under OpenCV 5.1.0.

## Files Modified
- `backend/app/metrology/rule.py`
- `backend/app/metrology/twin_measurement.py`
- `backend/app/models/ar_inspection.py`
- `backend/app/api/v1/ar.py`
- `backend/app/cad/drawing_processor.py`
- `backend/cad/phase1_pdf.py`
- `backend/tests/unit/test_guide_v2_logic.py`
- `frontend/src/tracking/gates.ts`
- `frontend/src/tracking/gates.test.ts`
- `frontend/src/tracking/nativeAr.ts`
- `frontend/src/tracking/registration.ts`
- `frontend/src/services/arApi.ts`
- `frontend/src/screens/session/SessionScreen.tsx`

## 2026-12-24 — Update 3 PDF (VisionInspect_Bug_Fixes_and_Implementation.pdf) pass

| ID | Status | Evidence |
|---|---|---|
| Q01/Q02 false OK | already fixed in tree | `aggregate_keyframes` picks one best observation, no sqrt(n) shrink; unverified cam / provisional tol -> UNCERTAIN |
| Q03 capture_id | already fixed | SessionScreen sends `crypto.randomUUID()`; DB `ARCaptureReceipt` + digest conflict 409 |
| Q04 rule helpers | already fixed | `rule.decide/disposition` refuse zero/NaN U, empty plan INCOMPLETE, FAIL order-independent |
| T01 capture gate | already fixed | `gates.ts` createCaptureGate resets streak on expiry, blocks future/same exposure |
| T03 firstBank | already fixed | Promise.race deadline + validation of local build |
| A01 grab deadline | already fixed | `nativeAr.grab` pending set before post, 5 s timeout |
| A03 double start | already fixed | `startingXrRef` guard |
| C01/C02 OpenCV | already fixed | no `line[0]` / `lines[:, 0]` left |
| **NEW: tracker stall** | FIXED | Phone CDP: last tracker result 309 s old while UI showed "Searching" (image mode). Cause: result-driven loop; after leaving AR or a lost worker reply `busyRef` stayed true -> no frames sent -> twin never aligns. Fix: restart submit after `startCamera()` on AR end / AR start failure + 2.5 s busy watchdog (`window.__stallCount`, console `[VisionInspectAR] tracker reply lost`). |
| **NEW: "3D looks 2D"** | FIXED | TwinOverlay hid body mesh for dim guide -> white outline only. Restored `bodyMesh.visible = style !== 'EDGES'`. Verified on phone screenshot (3D translucent guide). |

Checks: tsc OK; vitest 83 passed / 4 skipped; real-video replay 224 frames, first lock #1, tracked 220, degraded 3, lost 1; stills 2 & 7 lock (1, 3 not — far/cut-off views, unchanged).
Open: phone not connected (adb: no devices) -> watchdog not yet verified on device. Next on reconnect: CDP `__trackLog` lastT vs now, `__stallCount`.
- Replayed phone diag SES-F74EE331C9 (Dec 22, 120 search frames, before the stall fix): 0 false locks. Overlay sheet shows the cause of no-lock in that session: very dark frames (clip ≈ background), clip too close (frames fill the view, twin scale wrong), and the silhouette init picking cable/shadow blobs (sil 0.6–0.8 but edge agreement 0.1–0.36, so correctly rejected). Needs fresh post-fix phone frames: reconnect USB, open session, and `__trackLog` / `/diag` frames get compared.
- Coaching added: 'Move back (30-50 cm)' when the tracker's fit extent > 1.25 of the view (works without depth sensor), 'Too dark: turn on more light or the flashlight' when low light. tsc OK. Device check pending (phone not connected).
- 2026-12-24 desktop e2e (tests/e2e/session_e2e.py, synthetic camera): load 4.5 s, LOCKED 8.5 s (91 %, 0.28 px), stays 'Alignment Verified' while moving, lock/freeze/resume OK, clipping 3 modes + chip, report 6 pages, manual NOK point persisted in CSV, no page errors.
- 2026-12-24 ToF/depth removed: ARCore DepthMode.DISABLED, no depth grid sent, WebXR depth-sensing not requested, nativeAr depth=undefined, UI chips 'Depth Sensor Active'/'No depth' + 4 s no-depth toast removed, debug depth % removed. Depth gates in registration/frameProcessor are inert (only run when depth present). tsc OK, APK built (frontend/public/VisionInspectAR.apk), video replay 220/224 tracked, e2e locked 9.3 s, no errors.
- 2026-12-24 live test on OnePlus CPH2487 (Android 16, ARCore, landscape): app + AR start OK (ARCore TRACKING, autofocus, auto-cal f 874 px). 262 tracker frames, all NOT_TRACKED. USB link dropped twice (adb device vanished after ~12 s and ~20 s) -> 180-shot capture aborted at 12 and 2 shots. Diag frames (40, opt-in enabled on test phone) show the phone ~5 cm from the clip: blurred single leg, no full part in view -> no lock is correct. Found bug: a stored pose drifted to z = 7284 mm (extent 0.02) and was retried as candidate for ~4 s (tiny twin "matches" noise, inl 0.5-0.83). Fix: registration.update rejects z < 60 / > 1500 mm or extent < 0.06 and drops the candidate. 11/11 registration+gate tests pass.
- CONFLICT 2026-12-24: a second agent (own servers :3100/:8010, notes REALTIME_PHONE_TEST_NOTES.md) edited frameProcessor.ts 14:28, arApi.ts 14:46, SessionScreen.tsx 15:00. Video replay fell from 220 to 215 tracked (degraded 3 -> 8) with and without my guard -> regression comes from those edits. Phone app is pointed at :3100. Waiting for user decision on which agent owns the code.

## 2026-12-28 — calibration, speed, moving object, conflict resolution
- CALIBRATION BUG (AR mode): the focal auto-refiner ran in AR mode and called ctrl.rescaleDepth() on every correction although ARCore supplies factory-calibrated per-frame intrinsics (phone showed "AUTO_REFINED · f 875" in AR) -> twin distance rescaled -> misalignment. Fix: no focal probe / rescale in AR mode; image-only mode keeps auto-calibration.
- SPEED: slow-device mode — when the median tracker time over 8–12 frames exceeds 450 ms (OnePlus field data: 1093–2110 ms), tracking images drop to 320 px (search) / 448 px (locked). Native JPEG quality 88 -> 80 (smaller bridge payload). APK rebuilt.
- MOVING OBJECT: world fuser now detects orientation change (>12° in 2 views) and follows a turned/revolved part at once (position change already handled). Controller accepts a big jump (>60 mm / 35°) while locked when the fit is strong (edges ≥ 0.7, silhouette ≥ 0.75, coverage ≥ 0.6) = the part itself moved. New test worldFusionMotion.test.ts (rotate 40°, move 60 mm, static noise) passes.
- Runaway-pose guard relaxed to on-screen size only (extent < 0.06 or z < 30 mm): the 1.5 m cap broke the large twins (bogie, sleeper).
- CONFLICT: the other agent's frameProcessor edits — top-2 candidate cut + skip fallback search when over budget — cost locks (video 220 -> 215, railpad all-angle test failed). Reverted those two; kept its 180 ms search budget and offCentre 0.45. Result: video 220/224 tracked, railpad passes.
- Checks: tsc OK; vitest 86 passed / 4 skipped (22 files); e2e lock 7.8 s warm, no page errors; ToF/depth fully off (DepthMode.DISABLED).

## 2026-12-28 / 29 — live phone test (OnePlus CPH2487, Wi-Fi adb) + Engineering Guide v4 pass

Measured on the phone (180-snapshot run, diag uploads, live tracker log):
- AR mode tracked at ~0.55 frames/s vs ~2.3 frames/s image-only; search frames ~0.65 s worker time on the phone.
- Locks occurred but dropped to DEGRADED within 5-10 s.
- ARCore world pose jumped 0.25-4 m between consecutive poses (white desk, few features): the world-anchored twin
  flew off the clip / behind the camera. Root cause of "twin not attached after lock".
- Segmentation picked the cable coil at the frame edge, a laptop screen, or nothing when the clip touched the black
  bag (merged blob reaching the top border was discarded as background).
- After a lost worker reply AR tracking stopped for good (the busy watchdog lived only in the camera-mode path);
  with ARCore not tracking (dark/plain view) the image tracker never started (it waited for ARCore intrinsics).
- Rotation does NOT end AR (reproduced with adb rotation). AR restart after the drop failed with "no camera frame
  within 6 s" (native camera retry loop outlasts the 6 s web timeout) - open.

Fixed:
- worldFusion.vioJump + SessionScreen: impossible ARCore motion (> 40 mm + 0.6 mm/ms, > 10 deg + 0.1 deg/ms) is not
  applied: anchor rebased on the camera-relative pose, fusion reset, 5 s of image tracking with ARCore rotation only;
  anchor dropped when it ends up behind / > 3 m from the camera. Tests: worldFusionMotion.test.ts (6).
- silhouetteInit: blob choice prefers the centre of the view, down-weights blobs entering from the side border and
  solid rectangles (fill > 80 % of the bbox: screens, monitors, boxes); new splitThick removes the thick mass of a
  dark bag (< 40 % of the frame) the clip leans on. Field frames: clip found in 13 more frames of 20 (fit 0.69 -> 0.78).
  A strand-trim step was tried and removed (video replay 220 -> 211).
- tracker.worker: every job is answered (exception -> "nothing found" reply with the error); SessionScreen: busy
  watchdog also in the AR frame request path; intrinsics taken from the first native frame when ARCore has no pose.
- Guide v4 ch.15: stale tracker replies (id != newest job) are dropped (window.__staleReplies counts them).
- Guide v4 ch.21: precise fitting of lower-ranked candidates stops once a lockable fit with outline overlap >= 0.8
  exists. Phone frames replay: locked 98 -> 101 of 120, search frame time ~1.7 s -> ~1.1 s (loaded PC);
  kit video 221/2/1 (was 220/3/1).
- Guide v4 ch.25: rule.decide returns HOLD for non-finite / U <= 0 / inverted limits, feature() returns UNMEASURED
  for no observation (test_guide_v2_logic.py +1 test, 7 pass).
- Diag: locked frames are uploaded every 3 s with the world anchor (overlay-vs-image alignment check).

Not done / why:
- Blur gate (guide ch.17 step 1): p98-gradient/std score does not separate blurred (0.27) from sharp (0.22-0.95)
  phone frames: no validated threshold, not shipped.
- Timing on the PC is unreliable: CPU 100 %, ~650 MB free (CrossDeviceService, Brave, VS Code).

## 2026-12-29 — lag, shape, any-angle
- AR lag root cause: native sent the FULL 1280x720 frame as JPEG+Base64 through evaluateJavascript, the page then
  shrank it to 320-560 px (0.55 tracked frames/s in AR vs 2.3/s with the page camera). MainActivity.toNv21Scaled now
  scales to the requested short side (2x2 luma average) before JPEG; FRAME log line every 20 frames (size, copy ms,
  jpeg+b64 ms, kB). APK rebuilt and installed; phone USB dropped ~1 min after start: not yet measured on the phone.
- AR start wait 6 s -> 10 s (native busy-camera retries take up to ~6.3 s).
- Shape: on locked phone frames the arch / front leg fit, the toe end sat turned about the centre leg (edge fit
  dominated by the arch). Tried region-balanced IRLS weights: no gain (overlap 0.582 -> 0.564), reverted. Added
  refineByOverlap (silhouette overlap coordinate search, 48 evals) every 4th locked frame, kept only when overlap and
  edges agree: worst-decile overlap 0.38 -> 0.55, mean 0.58 -> 0.60, locked frames 101 -> 98 of 120, +5 % time;
  kit video unchanged 221/2/1.
- Lighter tracking mesh (4k faces) for the fine fit: not faster on replay -> not used (mesh size is not the cost).
- Any angle: the 45-degree "look down" hint removed; "hold still" now only above 30 cm/s or 60 deg/s (was 8 cm/s,
  16 deg/s, and fired on ARCore jumps). Tracking never required either; the bank covers the whole view sphere.
