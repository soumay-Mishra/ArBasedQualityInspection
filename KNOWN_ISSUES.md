# Known issues and limits

1. **iPhone: the twin cannot stay fixed in the room from a browser.** iOS browsers have no WebXR / ARKit. Without
   room tracking only phone rotation is compensated (gyro), so moving the phone sideways shifts the twin until the
   tracker re-registers it. Fix: native iPhone app with ARKit.
2. **Chrome AR mode is blurred up close** (phone test 2026-12-16): WebXR gives no focus control; ARCore stays
   focused far away. Fix: the native Android app (android/, autofocus) - built, not yet run on the phone.
3. **Little verified on a phone yet**: AR mode, depth, latency and lighting were tested on the PC only.
3. **Speed** (profiled 2026-12-15 on real frames while locked: ~200 ms/frame = edge fit 140 ms [visibility 46 ms,
   gradients 13 ms, edge search the rest], silhouette check 16 ms, region 8 ms; relaxing convergence gave no gain; reusing edge visibility within a frame cut it to ~127 ms and improved tracking): 127-212 ms per tracked frame on the PC CPU (5-8 fps, load-dependent); phones may be slower. Targets of 20-30 fps and
   <100 ms latency are not met. FoundationPose / MegaPose need an NVIDIA GPU (none here) and cannot run on a phone.
4. **Hard photos**: clip held blurred against the lens (photos 9, 10) and some cluttered views (17) do not lock
   automatically; tap the clip or align the outline.
5. **Measurements** from a monocular camera are screening grade unless the camera is calibrated with the board.
6. **ERC twin** matches all 20 drawing dimensions; undimensioned bend shapes and real forging variation can differ.
   Engineering sign-off pending (human).
7. FBX import is not supported (STEP / IGES / STL / OBJ / GLB / PLY / DXF are).
8. Admin website with RBAC is not built yet.

## Railway twins (2026-12-17)
- Railpad, PSC sleeper, ICF-type bogie and LHB-type coach twins are **nominal, simplified geometry from published dimensions, NOT drawing-verified**. For inspection, upload the official drawing-based CAD (STEP) of the exact product.
- Synthetic any-angle lock test: bogie 5/5, sleeper 5/5, railpad 3/5 (16 mm flat pad: thin-part limit of edge tracking), coach 0/5. A whole 24 m coach from ~34 m has its details at a few pixels: inspect coaches per section (separate CAD of bogie, door, coupler, underframe parts). No wrong locks in any case.
