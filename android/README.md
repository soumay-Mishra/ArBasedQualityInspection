# VisionInspect AR for Android (ARCore shell, autofocus)

Why: in Chrome's AR mode (WebXR) the page cannot control the camera focus; ARCore keeps it focused far away, so a
part 15-50 cm from the phone is blurred and locking is slow. This app runs ARCore with **autofocus** and the same
VisionInspect web app on top (same tracking, tagging, reports). Once registered, the twin is anchored in the room.

## Install
1. PC: run `start_all.bat`.
2. Phone (same Wi-Fi): open `https://<PC address>:3000/VisionInspectAR.apk` in Chrome, download, allow
   "install unknown apps" for Chrome, install. (Or USB: `adb install android/app/build/outputs/apk/debug/app-debug.apk`.)
3. Open "VisionInspect AR", enter the PC address shown by start_all.bat (e.g. `https://192.168.1.20:3000`).
4. Open an inspection, tap **Start AR** (chip: "AR Mode (ARCore · autofocus)").

## Build
`JAVA_HOME=<Android Studio>/jbr gradle assembleDebug` in this folder (AGP 9.1, Gradle 9.3, ARCore 1.45).
