# Operator Quick Guide: e-Clip AR Inspection

For inspectors using a tablet held in landscape. Part: RDSO Elastic Rail Clip MK-V (drawing RDSO/T-5919).

## Before the first inspection on a device (once, about 5 minutes)

1. Get the printed calibration board from your supervisor. It must be printed at **100 %** scale: the 100 mm
   check bar must measure exactly 100 mm. Lay it flat.
2. On the start screen, open **Camera Calibration**.
3. Tap **Auto-capture**. Slowly move the tablet over the board: straight on, tilted left, right, up and down,
   near and far. Keep the whole board in view and avoid glare.
4. When the counter shows at least 12 views, tap **Compute**. You need **CALIBRATED** (RMS below 0.5 px).
   If you get anything else, repeat with sharper, steadier views.

Without calibration the app still works, but every measurement is marked *screening*. Do not use screening
results to accept or reject parts.

## Inspecting a clip

1. **Set up the part.** Place the clip on a plain, matt surface with good, even light, toe flat down. Lay it
   the same way round as the dimmed twin you will see in step 3.
2. **Start.** Home → select the project → **Start Session** → enter your name → **Start**.
3. **Point at the clip.** After "Loading models…", the twin is shown dimmed and the pill reads **Not Tracked**
   (red). Hold the tablet about 30 cm above the clip with the whole clip in view, and keep it still for a moment.
   The app searches for the clip from any angle. Matching the dimmed twin is the fastest way to lock, but it is
   not required.
4. **Lock.** Within a few seconds the pill turns green: **Tracking Quality Good**. The twin now sticks to the
   clip while you move. If it drifts or locks wrongly, tap **Re-initialize** (circular arrows, right toolbar)
   and align again.
5. **Look.** Open **Tools** (wrench):
   - **Assisted Deviation Detection:** green edges were found on the real clip; red edges were not. Red
     clusters mark missing or bent geometry.
   - **Clipping Tool:** drag the yellow handle to wipe between the twin and the real clip.
   - **Measurement Tool:**
     - *Twin ↔ Twin*: tap two points on the twin to read the CAD distance.
     - *Twin → Real edge*: hold still and tap the twin just inside its outline. You get how far the real
       clip's edge is from the CAD edge there (+ = material outside the CAD), with its uncertainty. Tap
       **Save as inspection point** to record it.
   - **Flashlight** (if your camera has one) and **Lens**.
6. **Measure.** Hold still while locked and tap **Measure step** on the bottom bar. Each feature of the step
   becomes an inspection point:
   - green = **PASS**
   - red = **FAIL**
   - grey = **UNCERTAIN**: too close to the limit to decide. Re-measure from a closer, straighter view, or use
     the gauge.

   Features on the underside (toe flat, D-02) cannot be seen from above. Check them with the gauge.
7. **Record findings.** Tap the **Inspection point** pin, then tap the twin where the problem is (or create
   without an anchor):
   - Set **NOK / OK**, the Part Reference and Notes.
   - Tap the camera icon to add a capture, sketch on it, then **Save**.
8. **Steps.** Use **<** and **>** on the bottom bar to move through the steps. The flag marks a step done.
9. **Finish.** Tap **Home** to open **Leave Inspection**:
   - **Leave** ends the session and opens the report.
   - Tick **Continue session later** to resume it from Home.

## Report

- Use the bookmarks to jump to sections: Introduction, Summary, then one page per step.
- **Detailed report** shows or hides the photos. **NOK Obs. only** filters to the failures.
- Export **PDF**, **XLS** or **CSV**.

## If something goes wrong

| Symptom | Fix |
|---|---|
| "Camera blocked" or a black screen | Open the app over the **https://** address and allow camera access |
| Never turns green | Get closer and straighter, improve the light, use a plain background, then tap Re-initialize |
| Turns green but the twin is visibly off | Tap Re-initialize. Do not measure until the edges line up |
| Many UNCERTAIN results | Calibrate the device, then measure from about 25–30 cm, square to the part |
