RDSO ELASTIC RAIL CLIP MK-V — PRELIMINARY 3D RECONSTRUCTION

Drawing: erc_cad.pdf (one page)
Title: ELASTIC RAIL CLIP MK-V WITH FLAT TOE FOR 60kg UIC/52kg RAIL SECTIONS
Drawing reference read from title block: RDSO/T-5919 (verify against original)
Units: millimetres
Scale: drawing explicitly says NOT TO SCALE.

DELIVERABLES
- RDSO_Elastic_Rail_Clip_MK_V.step : one editable B-rep CAD solid
- RDSO_Elastic_Rail_Clip_MK_V.glb  : 3D mesh for web/mobile/AR rendering
- RDSO_Elastic_Rail_Clip_MK_V.stl  : triangulated mesh
- RDSO_Elastic_Rail_Clip_MK_V_Preview.png : isometric and plan preview
- rebuild_rail_clip.py : CadQuery reconstruction source
- validation.json : geometry and export validation

DIMENSIONS TRANSCRIBED FROM THE DRAWING
- Section A-B: Ø23 mm.
- Section B-C: precision taper from Ø23 mm to Ø20.64 mm.
- Section C-D: uniform Ø20.64 mm.
- Elevation overall length: 110.0 mm.
- Side elevation height: 68 mm.
- Plan dimension: 90 mm.
- Other legible dimensions include 54, 15, 42.5, 41.8, 34.7, 48.7,
  50.5, 21.2, 82, 35±2 and 12±2 mm.

RECONSTRUCTION LIMITATIONS
The source drawing is marked NOT TO SCALE and does not provide a fully
dimensioned 3D centreline, all bend radii, or every spatial transition.
The 3D centreline is therefore inferred from the plan, elevation and side
elevation as a C-shaped spatial arch. The diameter regions are represented
by a variable-section loft. The flat toe is approximated by a flattened
terminal cross-section.

The generated STEP file was re-imported and validated as one valid solid.
The GLB mesh is watertight. These checks validate file/geometry integrity,
not agreement with an approved manufacturing master.

NOT FOR MANUFACTURING RELEASE:
Before production, compare the model against an approved native CAD model
or physical master. Confirm the complete centreline, bend radii, toe shape,
all dimensions and tolerances, material grade, heat treatment, forming
process, spring force and fatigue requirements. This reconstruction is
not certified for railway service or structural/safety use.
