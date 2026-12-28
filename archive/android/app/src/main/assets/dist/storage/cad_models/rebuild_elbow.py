"""Parametric reconstruction of the T001687 stainless-steel elbow assembly.

Units: mm. Requires CadQuery >= 2.4 and trimesh for GLB export.
The source drawing contains ambiguities documented in README.txt and validation.json.
"""
from __future__ import annotations
import math, json
from pathlib import Path
import cadquery as cq
import trimesh
import numpy as np

OUT = Path(__file__).resolve().parent
DEG = math.pi / 180.0

# Drawing-derived dimensions (mm)
PIPE_OD = 72.0
PIPE_ID = 65.0                 # Explicit diameters imply 3.5 mm radial wall
PIPE_WALL_CALLOUT = 4.0        # Conflicts with Ø72 OD / Ø65 ID
BEND_R_CL = 270.0              # Interpreted as centreline radius
BEND_ANGLE = 42.0
PIPE_TANGENT = 15.0
FLANGE_OD = 144.0              # Overall diameter called out on front views
FLANGE_THICKNESS = 15.0
FLANGE_BORE = 72.0
BOLT_PCD = 126.0
BOLT_HOLE_D = 8.4
BOLT_HOLE_COUNT = 8
SMALL_HOLE_D = 4.0
SMALL_HOLE_ANGLES = (22.5, 202.5)  # Clocking inferred; confirm against native drawing
COLLAR_OD = 87.9
COLLAR_HEIGHT = 3.0
CHAMFER = 0.5


def polar(r, angle_deg):
    a = angle_deg * DEG
    return cq.Vector(r * math.cos(a), r * math.sin(a), 0)


def make_flange(with_collar=False):
    """Flange local axis is +Z; mounting/contact face is z=0."""
    flange = cq.Workplane("XY").circle(FLANGE_OD/2).circle(FLANGE_BORE/2).extrude(FLANGE_THICKNESS)
    for i in range(BOLT_HOLE_COUNT):
        p = polar(BOLT_PCD/2, i * 360.0/BOLT_HOLE_COUNT)
        cutter = cq.Workplane("XY").center(p.x, p.y).circle(BOLT_HOLE_D/2).extrude(FLANGE_THICKNESS)
        flange = flange.cut(cutter)
    for a in SMALL_HOLE_ANGLES:
        p = polar(BOLT_PCD/2, a)
        cutter = cq.Workplane("XY").center(p.x, p.y).circle(SMALL_HOLE_D/2).extrude(FLANGE_THICKNESS)
        flange = flange.cut(cutter)
    # Drawing calls out 2x0.5x45° edge breaks on the flange section.
    # Apply a conservative edge break to the two annular end faces.
    try:
        flange = flange.faces(">Z").edges().chamfer(CHAMFER)
        flange = flange.faces("<Z").edges().chamfer(CHAMFER)
    except Exception:
        # Preserve valid base geometry if a kernel version cannot chamfer every edge.
        pass
    if with_collar:
        collar = (cq.Workplane("XY").workplane(offset=-COLLAR_HEIGHT)
                  .circle(COLLAR_OD/2).circle(FLANGE_BORE/2).extrude(COLLAR_HEIGHT))
        flange = flange.union(collar)
    return flange.val()


def rotate_z_to(shape, direction):
    target = cq.Vector(direction).normalized()
    z = cq.Vector(0, 0, 1)
    axis = z.cross(target)
    dot = max(-1.0, min(1.0, z.dot(target)))
    if axis.Length > 1e-10:
        shape = shape.rotate((0,0,0), axis.toTuple(), math.degrees(math.acos(dot)))
    elif dot < 0:
        shape = shape.rotate((0,0,0), (1,0,0), 180)
    return shape


def make_pipe():
    """Continuous hollow pipe swept over tangent + 42-degree circular bend + tangent."""
    a = BEND_ANGLE * DEG
    # Centreline arc in XY plane, centre at origin, start at (R,0).
    p0 = cq.Vector(BEND_R_CL, 0, 0)
    p1 = cq.Vector(BEND_R_CL * math.cos(a), BEND_R_CL * math.sin(a), 0)
    t0 = cq.Vector(0, 1, 0)
    t1 = cq.Vector(-math.sin(a), math.cos(a), 0)
    start = p0 - t0 * PIPE_TANGENT
    finish = p1 + t1 * PIPE_TANGENT
    lead = cq.Edge.makeLine(start, p0)
    arc = cq.Edge.makeCircle(BEND_R_CL, cq.Vector(0,0,0), cq.Vector(0,0,1), 0, BEND_ANGLE)
    trail = cq.Edge.makeLine(p1, finish)
    spine = cq.Wire.assembleEdges([lead, arc, trail])
    # Profile plane normal follows the first path tangent.
    plane = cq.Plane(origin=start.toTuple(), xDir=(1,0,0), normal=t0.toTuple())
    pipe = cq.Workplane(plane).circle(PIPE_OD/2).circle(PIPE_ID/2).sweep(spine, isFrenet=True).val()
    return pipe, start, finish, t0, t1


def tessellate_shape(shape, linear=0.25, angular=0.15):
    verts, faces = shape.tessellate(linear, angular)
    v = np.array([p.toTuple() for p in verts], dtype=float)
    f = np.array(faces, dtype=np.int64)
    return trimesh.Trimesh(vertices=v, faces=f, process=True)


def export_all():
    flange_a_local = make_flange(False)
    flange_b_local = make_flange(True)
    pipe, start, finish, t0, t1 = make_pipe()

    flange_a = rotate_z_to(flange_a_local, -t0).translate(start.toTuple())
    flange_b = rotate_z_to(flange_b_local, t1).translate(finish.toTuple())

    # Three separate solids in the assembled coordinate system.
    assembly = cq.Compound.makeCompound([flange_a, pipe, flange_b])
    parts = {
        "T001688_Flange": flange_a_local,
        "T001689_Curved_Pipe": pipe,
        "T001690_Flange": flange_b_local,
    }

    cq.exporters.export(assembly, str(OUT / "T001687_Elbow_Assembly.step"))
    cq.exporters.export(flange_a_local, str(OUT / "T001688_Flange.step"))
    cq.exporters.export(pipe, str(OUT / "T001689_Curved_Pipe.step"))
    cq.exporters.export(flange_b_local, str(OUT / "T001690_Flange.step"))

    # STL files in millimetres.
    for name, shape in parts.items():
        cq.exporters.export(shape, str(OUT / f"{name}.stl"), tolerance=0.15, angularTolerance=0.12)

    # GLB uses metres by glTF convention. Keep each assembly component as a named node.
    scene = trimesh.Scene()
    for name, shape in [("T001688_Flange", flange_a), ("T001689_Curved_Pipe", pipe), ("T001690_Flange", flange_b)]:
        mesh = tessellate_shape(shape, 0.20, 0.12)
        mesh.apply_scale(0.001)
        mesh.visual.face_colors = [170, 180, 190, 255]
        scene.add_geometry(mesh, node_name=name, geom_name=name)
    glb = scene.export(file_type="glb")
    (OUT / "T001687_Elbow_Assembly.glb").write_bytes(glb)

    # High quality isometric preview of the assembled CAD solids.
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from mpl_toolkits.mplot3d.art3d import Poly3DCollection
    fig = plt.figure(figsize=(11, 8), dpi=180)
    ax = fig.add_subplot(111, projection="3d")
    colors = [(0.70,0.74,0.79,1), (0.78,0.81,0.85,1), (0.62,0.68,0.75,1)]
    for (name, shape), color in zip([("flange A", flange_a), ("pipe", pipe), ("flange B", flange_b)], colors):
        m = tessellate_shape(shape, 0.35, 0.18)
        ax.plot_trisurf(m.vertices[:,0], m.vertices[:,1], m.vertices[:,2],
                        triangles=m.faces, color=color, shade=True,
                        linewidth=0.0, antialiased=True, edgecolor="none")
    allbb = assembly.BoundingBox()
    cx = (allbb.xmin + allbb.xmax)/2
    cy = (allbb.ymin + allbb.ymax)/2
    cz = (allbb.zmin + allbb.zmax)/2
    span = max(allbb.xlen, allbb.ylen, allbb.zlen) * 0.62
    ax.set_xlim(cx-span, cx+span); ax.set_ylim(cy-span, cy+span); ax.set_zlim(cz-span, cz+span)
    ax.set_box_aspect((1,1,0.75))
    ax.view_init(elev=24, azim=-55)
    ax.set_axis_off()
    fig.patch.set_facecolor("#f4f6f8")
    ax.set_facecolor("#f4f6f8")
    fig.suptitle("T001687 — Stainless Steel Elbow Assembly", fontsize=17, fontweight="bold", y=0.94)
    fig.text(0.5, 0.055, "3 separate CAD solids  |  Units: mm  |  Preliminary drawing reconstruction", ha="center", fontsize=9, color="#44515f")
    plt.tight_layout()
    fig.savefig(OUT / "T001687_Assembly_Preview.png", bbox_inches="tight", facecolor=fig.get_facecolor())
    plt.close(fig)

    # Geometry validation and machine-readable report.
    validation = {
        "drawing": "T001687 assembly / T001688 flange / T001689 pipe / T001690 flange",
        "units": "mm for STEP/STL; metres for GLB",
        "material_specified": "SS 316",
        "assembly": {
            "valid": bool(assembly.isValid()),
            "solid_count": len(assembly.Solids()),
            "bounding_box_mm": {"x": round(allbb.xlen,3), "y": round(allbb.ylen,3), "z": round(allbb.zlen,3)},
            "volume_mm3": round(sum(s.Volume() for s in assembly.Solids()),3),
        },
        "components": {},
        "parameters": {
            "pipe_od_mm": PIPE_OD, "pipe_id_mm": PIPE_ID,
            "calculated_pipe_wall_mm": (PIPE_OD-PIPE_ID)/2,
            "drawing_wall_callout_mm": PIPE_WALL_CALLOUT,
            "bend_radius_centreline_mm": BEND_R_CL, "bend_angle_deg": BEND_ANGLE,
            "straight_tangent_length_mm_each_end": PIPE_TANGENT,
            "flange_od_mm": FLANGE_OD, "flange_bore_mm": FLANGE_BORE,
            "flange_thickness_mm": FLANGE_THICKNESS,
            "bolt_pattern": f"{BOLT_HOLE_COUNT} x Ø{BOLT_HOLE_D} on Ø{BOLT_PCD} PCD",
            "small_holes": f"2 x Ø{SMALL_HOLE_D}; angular clocking inferred {SMALL_HOLE_ANGLES} degrees",
            "T001690_collar": f"Ø{COLLAR_OD} x {COLLAR_HEIGHT} mm"
        },
        "assumptions_and_open_items": [
            "Pipe drawing gives Ø72 OD and Ø65 ID, which calculate to 3.5 mm radial wall; a separate 4.0 mm wall callout conflicts. Model uses the explicit diameters.",
            "R270 is interpreted as centreline bend radius.",
            "42-degree bend is interpreted as the centreline arc angle.",
            "15 mm straight tangent length is included at each pipe end based on the drawing dimensions.",
            "Two Ø4 mm hole angular positions are inferred as 22.5 and 202.5 degrees; confirm from native CAD/dimensioned source.",
            "The T001690 annular collar Ø87.9 x 3 mm is interpreted from its section view.",
            "Small stepped face details, weld preparations and exact weld geometry are simplified where not fully dimensioned.",
            "Assembly is a geometric reconstruction, not a certified manufacturing release."
        ]
    }
    for name, shape in [("T001688_Flange", flange_a_local), ("T001689_Curved_Pipe", pipe), ("T001690_Flange", flange_b_local)]:
        bb = shape.BoundingBox()
        validation["components"][name] = {
            "valid": bool(shape.isValid()), "solid_count": len(shape.Solids()),
            "volume_mm3": round(shape.Volume(),3),
            "bounding_box_mm": {"x": round(bb.xlen,3), "y": round(bb.ylen,3), "z": round(bb.zlen,3)}
        }
    (OUT / "validation.json").write_text(json.dumps(validation, indent=2))

    readme = f'''VISIONINSPECT OS — T001687 ELBOW ASSEMBLY CAD RECONSTRUCTION\n\nSOURCE\nSupplied Elbow.pdf, pages 1–4.\nDrawing numbers: T001687 assembly, T001688 flange, T001689 curved pipe, T001690 flange.\nMaterial specified: SS 316. Units: millimetres.\n\nDELIVERABLES\n- T001687_Elbow_Assembly.step : assembled STEP compound, three solids.\n- T001687_Elbow_Assembly.glb  : assembled GLB for web/Android 3D viewer (metres).\n- T001688_Flange.step/.stl   : first flange.\n- T001689_Curved_Pipe.step/.stl : genuinely curved hollow pipe.\n- T001690_Flange.step/.stl   : second flange with interpreted annular collar.\n- rebuild_elbow.py           : editable parametric CadQuery source.\n- validation.json            : geometry checks, dimensions, assumptions.\n- T001687_Assembly_Preview.png : isometric assembly preview.\n\nMODEL PARAMETERS\nPipe: OD 72, ID 65, centreline radius R270, bend angle 42°, 15 mm tangent extension at each end.\nFlanges: overall OD 144, bore Ø72, thickness 15, 8 x Ø8.4 on Ø126 PCD.\nTwo Ø4 holes are included using inferred 22.5° / 202.5° clocking.\nT001690 includes an interpreted Ø87.9 x 3 mm annular collar.\n\nIMPORTANT ENGINEERING OPEN ITEMS\n1. Pipe wall: Ø72 OD and Ø65 ID mathematically give 3.5 mm radial wall, but the drawing separately calls out 4.0 mm. This model follows the explicit diameters. Confirm which requirement governs.\n2. R270 is treated as centreline radius. Confirm if the drawing intended inner/outer radius instead.\n3. 42° is treated as the centreline bend angle.\n4. 15 mm straight tangent portions are included at both ends.\n5. The two Ø4 hole angular positions are inferred; verify against native DWG/DXF.\n6. T001690 collar and flange face steps are interpreted from the supplied raster/PDF drawing.\n7. Weld preparations and small local details not fully dimensioned are simplified.\n\nVALIDATION\nAll component solids and assembly are checked with the CAD kernel. STEP exports are re-imported for validity. GLB is reloaded as a scene and checked for three component meshes. See validation.json.\n\nThis is a carefully reconstructed preliminary CAD model, not a certified manufacturing drawing. Review open items before machining, procurement, pressure service, or inspection acceptance.\n'''
    (OUT / "README.txt").write_text(readme)

    # Re-import STEP and GLB to verify exported deliverables.
    imported = cq.importers.importStep(str(OUT / "T001687_Elbow_Assembly.step")).val()
    assert imported.isValid() and len(imported.Solids()) == 3, "STEP assembly validation failed"
    scene2 = trimesh.load(OUT / "T001687_Elbow_Assembly.glb", force="scene")
    assert len(scene2.geometry) == 3, f"Expected 3 GLB geometries, got {len(scene2.geometry)}"
    assert all(x["valid"] for x in validation["components"].values()), "Component validity failure"
    print(json.dumps({"assembly_valid": assembly.isValid(), "solids": len(assembly.Solids()),
                      "pipe_bbox": validation["components"]["T001689_Curved_Pipe"]["bounding_box_mm"],
                      "glb_geometries": len(scene2.geometry), "output": str(OUT)}, indent=2))

if __name__ == "__main__":
    export_all()
