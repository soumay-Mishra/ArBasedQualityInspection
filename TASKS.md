# Tasks (reference: Twyn, https://youtu.be/Ks7ZWoO4elc)

## Done (verified on PC, see TEST_REPORT.md)
- Edge-based 6DoF model tracker, silhouette bank (any-angle init), guide-aligned lock (Twyn init viewpoint), tap-to-select
- Chrome AR mode (WebXR + ARCore): room-anchored twin, exact camera motion, ARCore depth check
- Automatic lighting compensation, auto flashlight, coloured / rusty part segmentation
- Grid overlay (default, 22 %), Twin / Edges / X-ray styles, clipping, deviation colours, measurement
- Inspection points (OK / NOK / Neutral), sketch captures, steps, leave / resume, report PDF / XLS / CSV
- CAD upload (STEP, IGES, STL, OBJ, GLB, PLY, DXF) from any device, auto-refresh of the product list
- Session delete (single, all finished), live stats panel, session recording
- ERC twin: all 20 drawing dimensions within 0.1 mm

## Open
- [ ] Install + test the native Android app (android/, APK served at /VisionInspectAR.apk)
- [ ] Phone test on Android + ARCore (AR mode, depth, latency)
- [ ] Native iPhone app (ARKit) for room-anchored AR on iPhone (needs Mac + Xcode + Apple developer account)
- [ ] Admin website with login + RBAC (roles to be decided)
- [ ] Engineering sign-off of the ERC twin (human)
- [ ] 20-30 fps tracking: native / GPU tracker (FoundationPose needs an NVIDIA GPU; none on this PC)

- [ ] Phase 2 learned detector (CAD-trained 6-DoF, GPU server or NPU) — see DEPLOYMENT.md
- [x] Device check in app (depth / no depth / image-only)
