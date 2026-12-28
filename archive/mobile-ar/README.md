# AR VisionInspect AI - Android AR Inspection Module

## Architecture Overview
The Android mobile AR module is engineered with Unity 2022.3+ LTS, Unity AR Foundation 5.1+, and Google ARCore XR Plugin. It delivers real-time 6DoF CAD-to-real-world registration, on-device AI surface defect segmentation, and millimeter-accurate dimensional AR visualization.

### Key Scripts (`Assets/Scripts/`)
- `ARRegistrationManager.cs`: Handles Mode A (ArUco / AprilTag marker-assisted) and Mode B (Markerless CAD-Edge feature matching & PnP) registration. Anchors CAD models with persistent ARAnchors.
- `OpticalResolutionValidator.cs`: Validates Nyquist spatial sampling for the 0.5 mm physical defect target. Warns the operator if working distance or lens focus cannot resolve 0.5 mm.
- `CADOverlayRenderer.cs`: Renders the CAD model in Blueprint Wireframe, Semi-Transparent PBR, or Deviation Heatmap mode.
- `DefectAnnotationManager.cs`: Projects 2D defect segmentation masks into 3D CAD surface coordinates and locks persistent 3D spatial pins over physical component surfaces.
- `DimensionalAnnotationManager.cs`: Renders 3D dimensional caliper arrows and ISO 14253-1 tolerance status callouts.
- `InspectionSessionController.cs`: State machine controlling the complete inspection workflow from product selection to telemetry upload.
- `MobileInferenceBridge.cs`: ONNX Runtime / NNAPI bridge for high-speed edge AI inference (< 35 ms per frame).

### Prerequisites for Android APK Build
1. Unity 2022.3 LTS or newer with Android Build Support (OpenJDK, Android SDK & NDK).
2. Minimum Android API Level: 28 (Android 9.0 Pie) or higher.
3. Target Architecture: ARM64 (`IL2CPP` scripting backend).
4. Google ARCore-supported device (e.g. Samsung Galaxy Tab S8/S9, Google Pixel 7/8/9 Pro).

### Build & Deployment Steps
1. Open Unity Hub and add `mobile-ar` as an existing project.
2. Go to **File -> Build Settings...**
3. Select **Android** platform and click **Switch Platform**.
4. In **Project Settings -> XR Plug-in Management**, enable **Google ARCore**.
5. Set **Scripting Backend** to **IL2CPP** and check **ARM64**.
6. Connect device via USB with USB Debugging enabled.
7. Click **Build and Run** to deploy `ARVisionInspect.apk`.
