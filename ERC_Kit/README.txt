ERC MK-V | VisionInspect integration kit
For the supplied ARbaseddetection_share project. This kit is a patch, not a standalone app.

WINDOWS
1. Close the servers. Extract once so ERC_Kit and start_all.bat are side by side. Keep a working copy or commit local edits.
2. Run ERC_Kit/Apply_Windows.bat with Python 3.9+ or run python ERC_Kit/apply_update.py from the project root. It verifies the patch files, rejects unexpected versions and backs up existing changed files to ERC_backup_TIMESTAMP. For a conflict give MASTER_PROMPT.txt to Codex in the project root. Do not force-copy.
3. Start start_all.bat with the project's existing dependencies. On Home choose ERC photo preview or open /#/session/erc-photo-preview on the project origin. Review ERC photo outlines opens the offline editor. You can also open frontend/public/erc-fit-v2/approved.html locally.
4. Start in image mode with one stationary clip on matte white paper. Keep every edge in frame with white space around it. Begin at about half the screen width. Move slowly, tap the clip if needed. Bring the upright U toward View 03 without clipping the short end. Remove and return the part to check reacquisition.

WHAT CHANGES
The installer updates frontend files only. The tracking fixes also affect normal sessions. It does not modify the database, Android package or engineering twin. Roll back by restoring the backup's frontend tree and removing only files newly added by this install. Rebuild if serving a production dist directory. Keep the full kit outside public web roots. The preview assets include the four supplied images and editor, served to anyone who can access that frontend. Use an internal demo server.

engineering/backend/storage/twins/ERC-SOLIDWORKS-ECLIP contains the project's original STEP solid, GLB, STL, feature definitions, tracking meshes, boundaries, view bank and reports. engineering also contains the original drawing, DXFs, CAD scripts, views and templates. Use those scripts within the full project and its dependencies. The project tolerances include provisional values. Original validation files describe the supplied model, not an independent inspection of the real sample.

ERC_Photo_V2_mm.stl and frontend/public/erc-fit-v2/twin.glb are the same prior photo-fit surface, separate from the STEP. Both GLBs use the app's numerical mm convention. Do not apply an additional scale when loading in VisionInspect. The physical body was not deformed to match markings on a single image.
reference/approved.json stores all four editable views. The approved HTML is authoritative. previous_view07.html is historical. The new reference/View03_guides_mm.obj contains line segments only. Load alongside the photo GLB at identical numeric scale. frontend/src/components/ercView03.json is the runtime equivalent. Curves are projected to the nearest visible photo-mesh surface. Missing intersections and large depth jumps are omitted. Lines are guides, not machined grooves or defect boundaries.
Green annotations appear only near View 03 (within 20 degrees of the estimated optical axis) on a good image-mode lock, outside X-ray. Visibility depends on depth. Other modes use normal geometry. Editing the HTML does not regenerate 3D assets. No live measurement or inspection writes in the photo preview.

TESTS
Use MASTER_PROMPT.txt in Codex at the existing project root. Read QA.txt for the limitations. Optional replay requires the original erc_real_video.mp4 at the project root, FFmpeg on PATH, Python with NumPy and Pillow, Node and installed frontend dependencies. Run python ERC_Kit/qa/replay.py. It uses temporary tests and removes them on exit. For an optional Linux guide rebuild work in a separate copy in qa with NumPy, SciPy, Pillow and g++. Compile g++ -O3 -shared -fPIC r.cpp -o r.so then run python guides.py using pose.npy. fit.py estimates pose again for the same specific point ordering. Regeneration changes hashes. Review changes before updating the installer manifest.
