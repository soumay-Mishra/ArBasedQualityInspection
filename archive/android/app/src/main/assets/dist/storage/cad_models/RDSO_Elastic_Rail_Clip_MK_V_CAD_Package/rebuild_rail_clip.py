"""
Parametric preliminary reconstruction: RDSO Elastic Rail Clip MK-V.
Source: erc_cad.pdf, one-page drawing, marked NOT TO SCALE.
Units: mm.

The drawing supplies three projected views and some section diameters but
does not dimension the full 3D centreline or bend radii. The 3D centreline
is therefore inferred as a C-shaped spatial arch to reconcile the plan,
elevation and side-elevation silhouettes. Verify against an approved
native CAD master or physical master before manufacturing.
"""
import numpy as np
import cadquery as cq
import trimesh
from pathlib import Path

OUT = Path("erc_cad_output")
OUT.mkdir(exist_ok=True)

# Drawing-specified section diameters
DIA_AB = 23.0       # section A-B
DIA_CD = 20.64      # section C-D
# Section B-C is tapered from 20.64 to 23.0 mm.

# Inferred C-shaped plan centreline, approximately 90 mm span.
# The 68 mm side-elevation height is used as the overall target envelope.
t = np.linspace(0.0, 1.0, 60)
theta = np.deg2rad(140.0 - 280.0 * t)
control = np.column_stack([
    45.0 + 45.0 * np.cos(theta),
    40.0 * np.sin(theta),
    9.0 + 50.0 * np.sin(np.pi * t),
])
path = cq.Edge.makeSpline([cq.Vector(*p) for p in control])

stations, parameters = path.sample(140)
sections = []
for point, parameter in zip(stations, parameters):
    f = parameter / path.Length()
    tangent = path.tangentAt(parameter)

    # Traversal D -> C -> B -> A:
    # D-C uniform Ø20.64; B-C taper; A-B uniform Ø23.
    if f <= 0.40:
        diameter = DIA_CD
    elif f < 0.58:
        diameter = DIA_CD + (DIA_AB - DIA_CD) * ((f - 0.40) / 0.18)
    else:
        diameter = DIA_AB

    # Approximate flattened toe at terminal end A.
    toe_factor = 1.0 if f < 0.96 else 1.0 - 0.22 * ((f - 0.96) / 0.04)
    plane = cq.Plane(origin=point, normal=tangent)
    sections.append(
        cq.Workplane(plane).ellipse(
            diameter / 2.0, diameter / 2.0 * toe_factor
        ).val()
    )

clip = cq.Solid.makeLoft(sections, ruled=False)
if clip.Volume() < 0:
    clip = clip.reverse()
if not clip.isValid():
    raise RuntimeError("Generated CAD solid is invalid")

cq.exporters.export(clip, str(OUT / "RDSO_Elastic_Rail_Clip_MK_V.step"))
cq.exporters.export(
    clip, str(OUT / "RDSO_Elastic_Rail_Clip_MK_V.stl"),
    exportType="STL", tolerance=0.1, angularTolerance=0.08
)
vertices, faces = clip.tessellate(0.15, 0.06)
mesh = trimesh.Trimesh(
    vertices=np.array([v.toTuple() for v in vertices]),
    faces=np.array(faces), process=True
)
mesh.export(OUT / "RDSO_Elastic_Rail_Clip_MK_V.glb")

print("Valid solid:", clip.isValid())
print("Volume (mm^3):", abs(clip.Volume()))
print("Bounding box (mm):",
      clip.BoundingBox().xlen, clip.BoundingBox().ylen, clip.BoundingBox().zlen)
print("Watertight GLB mesh:", mesh.is_watertight)
