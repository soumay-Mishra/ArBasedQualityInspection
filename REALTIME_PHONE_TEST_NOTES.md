# Real-Time Phone Test Notes (OnePlus 11R — `CPH2487`, `1240x2772`)

Date: 2026-12-24 13:39–13:45 IST
Device: `c9903daa` (`CPH2487`, OnePlus 11R, `192.168.1.19`)
Connected Server: `https://192.168.1.3:3100` (Backend `:8010`) — Note: duplicate servers were also running on `:3000` / `:8000`.

## Observed Issues & Measurements

1. **White Camera Screen Before `Start AR` (`phone_live_1.png`)**
   - On initial view (`Image-only mode`), `Start AR (recommended)` was displayed over a **solid white background** (`#ffffff`), even though the green camera dot was active.
   - `adb logcat` showed `VisionInspectAR: tracking PAUSED NONE` / `TRACKING NONE` still firing from ARCore (`CameraId = 4`, `640x480`) while the WebView was in `Image-only mode`.

2. **AR Mode Exited Back to `Image-only mode` (`phone_live_2.png` → `phone_live_3.png`)**
   - Tapping `Start AR (recommended)` activated `AR Mode (ARCore · autofocus)` with a sharp live feed (`phone_live_2.png`), but the guide CAD overlay was **smaller and rotated ~90°–120°** relative to the upright physical clip.
   - Within ~4 seconds (`phone_live_3.png`), the session reverted to **`Image-only mode`** (`CameraId = 2`, `1280x720`, `FOV_PRIOR · f 967 px`).

3. **Slow Tracking FPS & High Latency (`phone_live_3.png`)**
   - Live `FPS` HUD measured:
     - **`tracking 1.5 fps`**
     - **`latency 2829 ms`**
     - **`compute 1093 ms`** per frame
   - Even with **`edges 77% · coverage 77% · silhouette 89% · registration error 6.32 px · 1.02 mm`**, state remained **`NOT_TRACKED`** (`SEARCHING`) until tapping directly on the part.

4. **Overlay Misalignment & `TRACKING DEGRADED` (`phone_live_4.png`)**
   - After tapping the clip, it locked and ran auto-inspection (`CHECK: UNCERTAIN` for `D-01`, `D-05`, `D-03`, correctly refusing `OK` due to `Uncalibrated camera`).
   - However, the green CAD wireframe was **shifted downward/left and tilted** relative to the physical clip's top arch and left toe, and tracking dropped to **`TRACKING DEGRADED`** (`edges 28% · coverage 29% · error 3.90 px · 0.84 mm`).

5. **Mobile HUD / UI Overlap (`phone_live_3.png`, `phone_live_4.png`)**
   - The `FPS` telemetry box overlaps behind `LOCK ANGLE`, `FREEZE`, and `Still searching? TAP the part on the screen`.
   - The `CHECK: UNCERTAIN` card covers the top telemetry, status bar, and top-right metrics (`28% / 3.90` clipped).

6. **AR Mode Performance & ARCore VIO Findings (`phone_live_5.png`, `adb_logcat_5.txt`)**
   - Re-entering `AR Mode (ARCore · autofocus)` (`camera AUTO_REFINED · f 875 px · 720x1280 · ARCore`) dropped tracking rate to **`0.5 fps`** (`latency 4360 ms · compute 2110 ms`) with `edges 0% · coverage 0% · silhouette - %`.
   - `adb logcat` (`adb_logcat_5.txt`) recorded:
     - `[VioFaultDetector] Insufficient inliers or feature ratio ( 0 / 0)` on the low-texture white desk.
     - `Event: FeatureExtraction is taking too long, it took 116.548ms`.
     - `[FEATURE_DSP_CAM_IMU_DESYNC] Camera to IMU clock offset (-34.16433625ms) exceeds threshold (5ms)`.

7. **Lot Mode + Tap-on-Clip in AR Mode (`phone_live_6.png`)**
   - Enabling `Lot ON` and tapping near the base of the clip switched status to **`Aligning Model | OBJECT DETECTED | AR Mode (ARCore · autofocus)`**, but the translucent guide CAD remained positioned on the **desk below the clip** and rotated sideways, still showing `Still searching? TAP the part on the screen`.

