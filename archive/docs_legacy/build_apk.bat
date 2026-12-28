@echo off
echo =========================================================
echo  VisionInspect OS - Android Tablet APK Build Pipeline
echo =========================================================

echo [1/3] Compiling React and Three.js WebAR frontend...
cd frontend
call npm run build
cd ..

echo [2/3] Bundling CAD models and web assets into Android project...
if not exist "android\app\src\main\assets\dist" mkdir "android\app\src\main\assets\dist"
xcopy /E /I /Y "frontend\dist\*" "android\app\src\main\assets\dist\"

echo [3/3] Building Android APK with Gradle...
cd android
if exist "gradlew.bat" (
    call gradlew.bat assembleDebug
    echo.
    echo =========================================================
    echo  APK Build Complete!
    echo  Output Location: android\app\build\outputs\apk\debug\app-debug.apk
    echo =========================================================
) else (
    echo [INFO] Ready to build in Android Studio:
    echo 1. Open Android Studio.
    echo 2. Select 'Open Project' and choose the 'android' folder.
    echo 3. Click 'Build' -> 'Build Bundle(s) / APK(s)' -> 'Build APK(s)'.
)
cd ..
pause
