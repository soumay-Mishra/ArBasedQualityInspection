# Progress log

- 2026-12-10: Chrome AR mode (WebXR / ARCore) with room anchoring; tap-to-select; strong-evidence lock.
- 2026-12-14: ARCore depth check (ToF); auto-refreshing product list; Android file picker fix; session delete.
- 2026-12-15: Twyn-style guide-aligned lock (no silhouette needed: any background); fixed the fit-sharpness value
  never reaching the lock logic (Lot mode could not lock on the phone); 2-frame lock on strong evidence;
  automatic lighting compensation + auto flashlight; coloured-part segmentation; Grid overlay replaces Solid
  (22 % default); tracking states Searching / Object detected / Registering / Tracking / Degraded / Re-localizing;
  live stats panel (fps, latency, confidence, pose, registration error); session recording.

- 2026-12-15 (later): iPhone ARKit shell (ios/VisionInspectAR, not yet compiled: no Mac) + nativeAr.ts bridge;
  tracker 37 % faster while locked (visibility reused within a frame), real video 194/222 tracked (was 185).
- 2026-12-16: phone test (Chrome AR): gap at other angles -> multi-view room fusion; far part not found -> region-of-interest
  zoom (2x crop at native resolution); stuck search candidate dropped after 6 misses; Android app with autofocus (APK).

Resume point: see TASKS.md "Open".
