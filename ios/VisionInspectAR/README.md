# VisionInspect AR for iPhone / iPad (ARKit shell)

Why: iPhone browsers cannot use ARKit, so in Safari / Chrome the twin can follow phone rotation only. This app
runs the same VisionInspect web app on top of ARKit world tracking, so once registered the twin stays fixed on the
part while the phone moves, also after looking away and back (same behaviour as Twyn on iPad).

How it works: ARKit camera view under a transparent WKWebView. The page's "Start AR" uses `nativeAr.ts`:
ARKit sends the camera pose every frame and upright camera images on request; the page's model tracker registers
the part and anchors it in the room. Everything else (tagging, reports, CAD upload) is the normal web app.

## Build (needs a Mac)
1. Xcode 15+, an Apple ID (free account works for your own phone; TestFlight needs the paid developer program).
2. `brew install xcodegen` then in this folder: `xcodegen generate` and open `VisionInspectAR.xcodeproj`.
3. Signing & Capabilities: choose your team. Connect the iPhone, select it, Run.
4. On the PC run `start_all.bat`; in the app enter the address it shows (e.g. `https://192.168.1.20:3000`).
5. Open an inspection, tap **Start AR** (chip shows "AR Mode (ARKit)").

Status: written and reviewed, **not yet compiled or run** (no Mac available during development).
Known limits: report / recording downloads inside the app are not wired yet (use the admin website or Safari).
