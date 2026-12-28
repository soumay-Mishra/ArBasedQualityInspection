# CAD Validation: RDSO/T-5919 Elastic Rail Clip MK-V digital twin

**Master drawing:** `erc_cad.pdf`, RDSO/T-5919 (Advance 11-11-98), *Elastic Rail Clip MK-V with flat toe for 60 kg UIC / 52 kg rail sections*, IRS T-31-1992. All dimensions in mm. The sheet is marked **NOT TO SCALE**.

**Twin:** `backend/storage/twins/ERC-SOLIDWORKS-ECLIP/` (`T5919_twin.step` master B-Rep, `twin.glb`, `twin.stl`, `edges.json`, `tracking_model.json`, `features.json`, `manifest.json`, `validation_report.json`).
**Rebuild:** `python -m backend.cad.build_twin_t5919`. **Overlay check:** `python -m backend.cad.overlay_t5919`. **Regression test:** `pytest backend/tests/unit/test_twin_matches_t5919.py`.

## 1. Canonical frame
X along the centre leg from the D end face (X=0); Y up, Y=0 = underside of the centre leg C-D (rail-seat baseline of the side elevation); Z = X × Y: toe at Z=−48.7 (top of the plan view), end A at Z=+34.7. The same frame is used by the backend, the renderer, features and measurements.

## 2. Dimension check (measured on the built twin)
| ID | Drawing dimension | Nominal | Tolerance (source) | Twin | Status |
|---|---|---|---|---|---|
| D-01 | Overall length, D face to heel (elevation) | 110.0 | ±1.0 (provisional) | 110.000 | ✓ |
| D-02/03 | Toe ℄ 41.8 from D; rear of outer arch 42.5 from toe ℄ | 41.8 / 42.5 | ±1.0 (provisional) | 41.799 / 42.499 (rear at X=−0.700) | ✓ |
| D-04 | End A cut at 54 + 15 from D (elevation) | 69 | ±1.0 (provisional) | 69.000 (centre of the cut face) | ✓ (interpretation) |
| D-05 | Overall height (side elevation) | 68 | ±1.0 (provisional) | 68.000 | ✓ |
| D-06 | Heel arch top | 50.5 | ±1.0 (provisional) | 50.487 | ✓ |
| D-07 | Flat toe contact face height | 21.2 | ±1.0 (provisional) | 21.200 | ✓ |
| D-08 | End-A underside height | 4.9 | ±1.0 (provisional) | 4.934 | ✓ |
| D-09 | Bar axes from centre leg: end A / toe | 34.7 / 48.7 | ±1.0 (provisional) | 34.700 / 48.700 | ✓ |
| D-10/11/12 | D→B 90, D→C 82, taper C–B 8 | 90 / 82 / 8 | ±0.5 (provisional) | exact | ✓ |
| D-13 | Bar Ø A–B | 23.00 | ±0.30 (provisional) | 23.00 (B-Rep), 22.96 tessellated section | ✓ |
| D-14 | Taper Ø20.64 → Ø23 over C–B | 20.64→23 | ±0.30 (provisional) | 20.636 at C | ✓ |
| D-15 | Centre leg Ø C–D, measured at centre leg (Note 3) | 20.64 | **+0.20 / −0.15 (T-5919)** | 20.636 | ✓ |
| D-16 | Flat toe length | 35 | **±2 (T-5919)** | 34.994 | ✓ |
| D-17 | Flat toe width | 12 | **+1 / −2 (T-5919)** | 12.001 | ✓ |

Every dimension on the sheet is a solver target or a direct construction value. `validation_report.json` holds
19 automated checks, all within 0.05 mm (0.10 mm for the flat-toe face). The sheet has **no radius (R)
dimensions**: every bend (outer arch, heel loop, toe bend, end-A run) is an undimensioned curve on a
NOT-TO-SCALE sheet. These curves are smooth splines and arcs whose extremes are fixed by the dimensions above,
and whose shape follows the scanned views (§4).

**Correction (2026-12-07):** earlier builds placed the lowest point of the toe axis at 41.8, but the bend is
asymmetric, so the centre of the flat contact face (the toe ℄) was at 42.34. That put D-02 and D-03 0.54 mm
off; the previous table wrongly showed ✓. The builder now solves for the flat-face centre, measured at 41.799,
and the build report checks D-02, D-03 (42.5) and D-04 explicitly.

Note: the toe thickness tolerance on the sheet is **12 +1/−2** (verified on a 400-dpi zoom of the scan). The previous version of this file said ±2, which was wrong.

## 3. Interpretations (need engineering confirmation)
1. **The heel bend starts at C, not B.** With a Ø23 bar, the 110.0 overall length leaves only 8.5 mm of axis travel beyond B, less than the bar radius, so a bend starting at B is physically impossible. The drawing notes say the B–C taper is made by hydro-copy turning, which is done on straight bar stock before hot forming, so the taper lies on the first 8 mm of the heel arc. The straight leg is D–C = 82; the heel axis bend radius is 16.5 mm.
2. **Flat toe:** a planar cut at Y=21.2 under the toe; cut depth and toe curvature are solved so the contact face is 35 × 12.
3. **Rear of outer arch:** 42.5 − 41.8 → the outer arch protrudes 0.7 mm behind the D face.
4. **End A:** bar along +X at Z=+34.7, cut at X≈69 (54 + 15 in the elevation).
5. **Undimensioned curves** (bend paths between dimensioned points) are traced from the three views and are smooth C2 splines with every axis bend radius ≥ 15.2 mm and no self-contact (bar-to-bar axis clearance ≥ 37.8 mm).

## 4. Overlay on the scanned views (informative)
Each view is scaled from its own dimension lines (the sheet is not to scale). Twin silhouette vs. drawing ink, median distance: elevation 0.6 mm, side elevation 0.75 mm, plan 1.9 mm (`docs/twin_validation/overlay_summary.png`, `overlay_report.json`). The plan view's heel loop is drawn about 13% larger than the 110.0 elevation dimension allows; the dimension governs.

## 4b. Derived runtime models
- `tracking_model.json` (browser tracker) is a 20 000-face decimation of the B-Rep tessellation. The build
  asserts that its extents stay within 0.1 mm of the B-Rep; it measures 0.022 mm. An earlier 3 000-face model was
  up to 4.5 mm off and was rejected.
- `twin.stl` (54 198 faces, watertight) is used by the backend for measurement depth renders. Measurement is
  therefore limited by the tessellation chord tolerance (0.02 mm, `mesh_from_solid`), not by the twin.

## 5. Still required before release
- Inspection gauge drawing **RDSO/T-5920** and IRS T-31 general tolerances, to replace the PROVISIONAL tolerances.
- Measurement of 2–3 physical MK-V clips (caliper or 3D scan) at the dimensioned points and ≥ 10 centreline points, to confirm the undimensioned curves (§3.5).
- Engineering sign-off. After sign-off, set `manifest.json` status to `RELEASED`.
