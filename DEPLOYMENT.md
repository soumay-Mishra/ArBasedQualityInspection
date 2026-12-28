# VisionInspect AR — recommended industrial setup

## Devices (specify one approved model per site)
| Tier | Device | Why |
|---|---|---|
| Recommended | Android phone/tablet with ARCore **Depth API** (e.g. Pixel 7+, Galaxy S22+/Tab S8+), running the VisionInspect AR app | autofocus AR, world anchoring, depth: finds the part on any background |
| Recommended (iOS) | iPad Pro / iPhone Pro with **LiDAR**, VisionInspect AR iOS app (needs a Mac build, `ios/`) | same, with true ToF depth |
| Fallback | any phone, browser camera mode | image-only: on busy backgrounds the operator taps the part |

The app shows the mode in the status bar: *Depth Sensor Active* / *No depth: tap the part* / *Image-only mode*.

## Inspection station (cheapest, biggest robustness gain)
- Plain matte mat or backdrop, contrasting with the part (light grey for dark ERCs), ~60 × 60 cm.
- Diffuse light ≥ 500 lux, no hard shadows or reflections; avoid direct sunlight.
- Part 20–50 cm from the device; one part in view (Lot mode for heaps).
- Keep the area behind the mat ≥ 15 cm lower/farther than the part (depth blur then removes it).

## Pipeline (what runs, in order)
1. Detect: depth blobs above the support plane (depth devices) → image outline → operator tap / guide.
2. Lock precisely: CAD edge fit (sub-mm on calibrated cameras).
3. Stay stuck: ARCore / ARKit world anchor + multi-view fusion.
4. Verify every lock: depth agreement, outline overlap, edge sharpness (a wrong lock is worse than none).

## Phase 2 — learned detector (planned, needs GPU)
CAD-trained 6-DoF detector (FoundationPose-class) for uncontrolled shop floors: synthetic renders of each
uploaded CAD → GPU server (NVIDIA, ≥ 12 GB) or on-device NPU model; plugs in as step 1 of the pipeline.
Not feasible on the current PC (no GPU).
