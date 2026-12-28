# VisionInspect OS — Android Tablet Build & Deployment Guide

## 1. Prerequisites
- **Android Studio / Android SDK**: Platform API 34 (Android 14) or API 33 (Android 13).
- **Build Tools**: Gradle 8.x+, JDK 17+.
- **Device Requirements**:
  - Tablet or smartphone running Android 10.0+ (API 29+).
  - Rear camera with autofocus support.
  - WebGL 2.0 capable GPU (Adreno 600+, Mali G70+, PowerVR).
  - Landscape screen resolution: $1920 \times 1200$ or $1280 \times 800$ recommended.

---

## 2. Architecture of the Android Application
The Android app is located in `android/`:
- **Shell**: `com.dkg.visioninspect.MainActivity`
- **Immersive Mode**: Fullscreen sticky landscape with hardware acceleration enabled.
- **WebRTC Camera Bridge**: Automatically grants `android.permission.CAMERA` to the AR inspection viewport via `WebChromeClient.onPermissionRequest`.
- **SSL Support**: Built-in development SSL certificate bypass (`WebViewClient.onReceivedSslError`) for seamless connection to local Wi-Fi inspection servers (`https://<IP>:3000`).

---

## 3. Building the Android APK
From the project root on Windows:
```powershell
cd android
./gradlew assembleDebug
```
The output APK is generated at:
`android/app/build/outputs/apk/debug/app-debug.apk`

---

## 4. Installing on Physical Tablet via ADB
Connect the Android tablet via USB with Developer Mode and USB Debugging enabled:
```powershell
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

---

## 5. Live Operation on Tablet
1. Start the FastAPI backend on your workstation:
   ```powershell
   python -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000 --reload
   ```
2. Start the Vite HTTPS frontend:
   ```powershell
   cd frontend
   npm run dev
   ```
3. Open the Android application on the tablet:
   - The app launches directly into fullscreen AR inspection.
   - Point the rear camera at the physical RDSO Elastic Rail Clip MK-V.
   - The application automatically locks the cyan 3D CAD digital twin over the physical component and displays 3D defect pins and the DKG Labs quality dashboard.
