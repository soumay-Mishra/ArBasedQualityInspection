"""
Generic digital-twin builder: any uploaded CAD -> a twin folder the markerless tracker, metrology and reports use.

    importer = ImporterRegistry.default().for_file(path)          # by extension
    mesh = importer.load(path, ImportOptions(units="mm", ...))      # trimesh.Trimesh in mm
    manifest = TwinBuilder(repo_root).build(mesh, BuildRequest(...))

Importers (one class per source format):
  MeshFileImporter   STL, OBJ, GLB/GLTF, PLY, OFF (3D meshes)
  StepImporter       STEP/STP, IGES/IGS (B-Rep, tessellated with OpenCASCADE)
  DxfImporter        2D DXF profile -> 3D by EXTRUDE (flat parts) or REVOLVE (turned parts)
  BoxImporter        parametric box / book from length x width x height (no file)

TwinBuilder normalises every twin to one canonical frame: millimetres, Y up, the part standing on the XZ plane
(min Y = 0) and centred in X and Z. It writes the same files as the hand-built ERC twin, so the app treats every
product the same way.
"""
from __future__ import annotations

import json
import re
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import trimesh

UNIT_TO_MM = {"mm": 1.0, "cm": 10.0, "m": 1000.0, "in": 25.4, "inch": 25.4, "ft": 304.8}
DXF_INSUNITS_TO_MM = {1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0, 6: 1000.0}


class CadImportError(ValueError):
    """The file cannot be turned into a valid solid (message is shown to the user)."""


@dataclass
class ImportOptions:
    units: str = "mm"                      # units of the file when it does not declare them
    dxf_mode: str = "extrude"              # extrude | revolve
    thickness_mm: float = 10.0             # DXF extrude depth
    box_mm: Optional[List[float]] = None   # [length X, height Y, depth Z] for the parametric box


# ------------------------------------------------------------------ importers

class CadImporter(ABC):
    extensions: tuple = ()
    label = "CAD"

    @abstractmethod
    def load(self, path: Optional[Path], opts: ImportOptions) -> trimesh.Trimesh:
        ...

    @staticmethod
    def _scale(opts: ImportOptions) -> float:
        if opts.units not in UNIT_TO_MM:
            raise CadImportError(f"Unknown units {opts.units!r}; use one of {sorted(UNIT_TO_MM)}.")
        return UNIT_TO_MM[opts.units]


class MeshFileImporter(CadImporter):
    extensions = (".stl", ".obj", ".glb", ".gltf", ".ply", ".off")
    label = "3D mesh"

    def load(self, path, opts):
        try:
            loaded = trimesh.load(str(path), force="scene")
        except Exception as exc:                                       # noqa: BLE001
            raise CadImportError(f"Could not read the mesh file: {exc}") from exc
        geoms = [g for g in (loaded.dump() if isinstance(loaded, trimesh.Scene) else [loaded]) if isinstance(g, trimesh.Trimesh)]
        if not geoms:
            raise CadImportError("The file contains no triangle geometry.")
        mesh = trimesh.util.concatenate(geoms)
        mesh.apply_scale(self._scale(opts))
        return mesh


class StepImporter(CadImporter):
    extensions = (".step", ".stp", ".iges", ".igs")
    label = "STEP / IGES B-Rep"

    def load(self, path, opts):
        try:
            import cadquery as cq
            shape = cq.importers.importStep(str(path)) if path.suffix.lower() in (".step", ".stp") else None
            if shape is None:
                from OCP.IGESControl import IGESControl_Reader
                r = IGESControl_Reader()
                if r.ReadFile(str(path)) != 1:
                    raise CadImportError("Could not read the IGES file.")
                r.TransferRoots()
                shape = cq.Workplane().add(cq.Shape.cast(r.OneShape()))
            solid = shape.val() if hasattr(shape, "val") else shape
            bb = solid.BoundingBox()
            tol = max(0.01, 0.0005 * max(bb.xlen, bb.ylen, bb.zlen))
            verts, tris = solid.tessellate(tol, 0.2)
        except CadImportError:
            raise
        except Exception as exc:                                       # noqa: BLE001
            raise CadImportError(f"Could not read the STEP/IGES file: {exc}") from exc
        if not tris:
            raise CadImportError("The STEP/IGES file has no solid faces.")
        mesh = trimesh.Trimesh(np.array([[v.x, v.y, v.z] for v in verts]), np.array(tris), process=True)
        # STEP declares its own units and OpenCASCADE converts to mm; `units` applies only to unit-less files
        return mesh


class DxfImporter(CadImporter):
    """2D profile -> 3D. EXTRUDE: the largest closed outline (with its holes) extruded by `thickness_mm`.
    REVOLVE: the outline revolved about the drawing's Y axis (X = radius), e.g. a bottle or a shaft."""
    extensions = (".dxf",)
    label = "2D DXF profile"

    def load(self, path, opts):
        import ezdxf
        from ezdxf import path as dxfpath
        from shapely.geometry import LineString, Polygon
        from shapely.ops import polygonize, unary_union
        try:
            doc = ezdxf.readfile(str(path))
        except Exception as exc:                                       # noqa: BLE001
            raise CadImportError(f"Could not read the DXF file: {exc}") from exc
        ins = int(doc.header.get("$INSUNITS", 0) or 0)
        scale = DXF_INSUNITS_TO_MM.get(ins, self._scale(opts))
        lines, closed = [], []
        for e in doc.modelspace():
            if e.dxftype() not in ("LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "SPLINE", "ELLIPSE"):
                continue
            try:
                pts = [(v.x * scale, v.y * scale) for v in dxfpath.make_path(e).flattening(0.05)]
            except Exception:                                          # noqa: BLE001 - skip unsupported entity
                continue
            if len(pts) < 2:
                continue
            if len(pts) > 3 and np.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6:
                closed.append(Polygon(pts))
            else:
                lines.append(LineString(pts))
        polys = [p.buffer(0) for p in closed if p.is_valid or p.buffer(0).area > 0]
        if lines:
            polys += list(polygonize(unary_union(lines)))
        polys = [p for p in polys if p.area > 1e-3]
        if not polys:
            raise CadImportError("No closed outline found in the DXF (draw the part profile as closed lines/arcs).")
        outer = max(polys, key=lambda p: p.area)
        for p in polys:                                                # inner closed loops become holes
            if p is not outer and outer.contains(p.representative_point()) and p.area < 0.9 * outer.area:
                outer = outer.difference(p)
        if outer.geom_type != "Polygon":
            outer = max(outer.geoms, key=lambda p: p.area)
        if opts.dxf_mode == "revolve":
            mesh = trimesh.creation.revolve(self.revolve_profile(outer), sections=96)
            mesh.apply_transform(trimesh.transformations.rotation_matrix(-np.pi / 2, [1, 0, 0]))   # axis Z -> Y up
        elif opts.dxf_mode == "extrude":
            if not opts.thickness_mm or opts.thickness_mm <= 0:
                raise CadImportError("Give the extrusion thickness in mm.")
            mesh = trimesh.creation.extrude_polygon(outer, opts.thickness_mm)
        else:
            raise CadImportError("dxf_mode must be 'extrude' or 'revolve'.")
        return mesh


    @staticmethod
    def revolve_profile(outer) -> np.ndarray:
        """(radius, height) polyline from the axis back to the axis: the outline minus its run along the axis.
        The axis is the drawing's Y axis if the outline touches it, otherwise the outline's leftmost X."""
        ring = np.array(outer.exterior.coords)[:-1]
        x0 = 0.0 if ring[:, 0].min() >= -1e-6 and np.isclose(ring[:, 0].min(), 0, atol=1e-3) else ring[:, 0].min()
        r = np.abs(ring[:, 0] - x0)
        on = r < 1e-3 * max(1.0, r.max())
        if on.sum() < 2:
            raise CadImportError("For REVOLVE the profile must touch the rotation axis (its leftmost edge) at two points.")
        n = len(ring)
        start = next(i for i in range(n) if on[i] and not on[(i + 1) % n])
        prof = [start]
        i = (start + 1) % n
        while not on[i]:
            prof.append(i)
            i = (i + 1) % n
        prof.append(i)
        out = np.c_[r[prof], ring[prof, 1]]
        out[0, 0] = out[-1, 0] = 0.0
        if out[0, 1] > out[-1, 1]:
            out = out[::-1]
        return out


class BoxImporter(CadImporter):
    """Parametric box: a book, a carton, a block. Size = [length X, height Y, depth Z] in mm."""
    label = "Parametric box"

    def load(self, path, opts):
        if not opts.box_mm or len(opts.box_mm) != 3 or min(opts.box_mm) <= 0:
            raise CadImportError("Give length, height and depth in mm (all > 0).")
        return trimesh.creation.box(extents=[float(v) for v in opts.box_mm])


class ImporterRegistry:
    def __init__(self, importers: List[CadImporter]):
        self.importers = importers

    @classmethod
    def default(cls) -> "ImporterRegistry":
        return cls([MeshFileImporter(), StepImporter(), DxfImporter()])

    def for_file(self, path: Path) -> CadImporter:
        ext = path.suffix.lower()
        for imp in self.importers:
            if ext in imp.extensions:
                return imp
        raise CadImportError(f"Unsupported file type {ext!r}. Supported: {', '.join(self.supported())}.")

    def supported(self) -> List[str]:
        return [e for imp in self.importers for e in imp.extensions]


# ------------------------------------------------------------------ builder

@dataclass
class BuildRequest:
    name: str
    description: str = ""
    part_class: str = "Generic part"
    source: Dict[str, Any] = field(default_factory=dict)
    product_code: Optional[str] = None
    tolerance_mm: float = 1.0          # default ± tolerance on the generated overall-dimension features


def product_code_for(name: str) -> str:
    slug = re.sub(r"[^A-Z0-9]+", "-", name.upper()).strip("-")[:32] or "PART"
    return f"{slug}-{uuid.uuid4().hex[:6].upper()}"


class TwinBuilder:
    TRACK_FACES = 20_000
    SILHOUETTE_FACES = 4_000
    CREASE_DEG = 30.0

    def __init__(self, root: Path):
        self.root = root

    # -- geometry
    @staticmethod
    def clean(mesh: trimesh.Trimesh) -> trimesh.Trimesh:
        mesh = mesh.copy()
        mesh.merge_vertices()
        mesh.update_faces(mesh.nondegenerate_faces())
        mesh.update_faces(mesh.unique_faces())
        mesh.remove_unreferenced_vertices()
        if len(mesh.faces) == 0 or not np.isfinite(mesh.vertices).all():
            raise CadImportError("The model has no valid faces.")
        ext = mesh.extents
        if ext.max() < 1.0:
            raise CadImportError(f"The model is only {ext.max():.3f} mm across; check the units (mm / cm / m / in).")
        if ext.max() > 30000:                 # up to rolling stock (a 24 m coach); larger = wrong units
            raise CadImportError(f"The model is {ext.max():.0f} mm across; check the units (mm / cm / m / in).")
        trimesh.repair.fix_normals(mesh)
        return mesh

    @staticmethod
    def canonical_transform(mesh: trimesh.Trimesh) -> np.ndarray:
        """Source -> canonical: centred in X/Z, resting on Y = 0."""
        lo, hi = mesh.bounds
        T = np.eye(4)
        T[:3, 3] = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2]
        return T

    @staticmethod
    def _decimate(mesh: trimesh.Trimesh, faces: int) -> trimesh.Trimesh:
        if len(mesh.faces) <= faces:
            return mesh
        try:
            return mesh.simplify_quadric_decimation(face_count=faces)
        except Exception:                                              # noqa: BLE001 - keep the full mesh
            return mesh

    def crease_segments(self, mesh: trimesh.Trimesh) -> np.ndarray:
        sharp = mesh.face_adjacency_edges[mesh.face_adjacency_angles > np.radians(self.CREASE_DEG)]
        return mesh.vertices[sharp]

    @staticmethod
    def overall_features(mesh: trimesh.Trimesh, tol: float) -> List[Dict[str, Any]]:
        """Overall length (X), height (Y) and depth (Z): measured at the extreme surface along each axis."""
        lo, hi = mesh.bounds
        out = []
        for i, (fid, name) in enumerate((("G-LEN", "Overall length (X)"), ("G-HGT", "Overall height (Y)"), ("G-DEP", "Overall depth (Z)"))):
            axis = [0.0, 0.0, 0.0]
            axis[i] = 1.0
            v = mesh.vertices
            near = v[v[:, i] > hi[i] - 0.02 * (hi[i] - lo[i]) - 1e-6]
            anchor = near.mean(axis=0)
            anchor[i] = hi[i]
            out.append({"id": fid, "name": name, "type": "LINEAR", "nominal_mm": round(float(hi[i] - lo[i]), 3),
                        "tol_upper_mm": tol, "tol_lower_mm": -tol, "tol_source": "PROVISIONAL (generic twin default)",
                        "anchor_mm": [round(float(x), 3) for x in anchor], "axis": axis,
                        "measure": {"method": "EXTREME_ALONG_AXIS", "reference": f"MIN_{'XYZ'[i]}_FACE", "outward": axis,
                                    "sense": 1, "search_px": 14},
                        "critical": False, "drawing_view": "generic", "note": "Generated from the CAD bounding geometry."})
        return out

    # -- output
    def build(self, mesh: trimesh.Trimesh, req: BuildRequest) -> Dict[str, Any]:
        mesh = self.clean(mesh)
        T = self.canonical_transform(mesh)
        mesh.apply_transform(T)
        code = req.product_code or product_code_for(req.name)
        out = self.root / code
        out.mkdir(parents=True, exist_ok=True)

        glb = mesh.copy()
        glb.visual = trimesh.visual.ColorVisuals(glb, face_colors=[47, 111, 224, 255])
        (out / "twin.glb").write_bytes(trimesh.exchange.gltf.export_glb(trimesh.Scene(glb), include_normals=True))
        (out / "twin.stl").write_bytes(trimesh.exchange.stl.export_stl(mesh))
        edges = self.crease_segments(mesh)
        (out / "edges.json").write_text(json.dumps({"units": "mm", "segments": np.round(edges, 4).tolist()}), encoding="utf-8")
        track = self._decimate(mesh, self.TRACK_FACES)
        light = self._decimate(mesh, self.SILHOUETTE_FACES)
        (out / "tracking_model.json").write_text(json.dumps({
            "units": "mm", "vertices": np.round(track.vertices, 4).tolist(), "faces": track.faces.tolist(),     # nested [[x,y,z],...] like the tracker expects
            "crease_segments": np.round(edges, 4).tolist(),
            "silhouette": {"vertices": np.round(light.vertices, 3).tolist(), "faces": light.faces.tolist()},
        }), encoding="utf-8")
        feats = self.overall_features(mesh, req.tolerance_mm)
        (out / "features.json").write_text(json.dumps({
            "product_code": code, "drawing": req.description or req.name, "units": "mm",
            "frame": "canonical twin frame (see manifest.json)",
            "tolerance_policy": "PROVISIONAL generic tolerances until the drawing tolerances are entered.",
            "features": feats}, indent=1), encoding="utf-8")

        lo, hi = mesh.bounds
        centre = ((lo + hi) / 2).round(3).tolist()
        diag = float(np.linalg.norm(hi - lo))
        # camera distance at which the part fills about half of a 67 deg field of view
        # working distance: 1.7 x diagonal for hand-held parts; large objects (sleeper, bogie, coach) are viewed from
        # where the whole object stays in view with a margin (1.4 x diagonal): the any-angle lock needs its full outline
        distance = float(np.clip(1.7 * diag, 120.0, 1900.0)) if diag < 1100 else max(1900.0, 1.4 * diag)
        checks = {"watertight": bool(mesh.is_watertight), "triangles": int(len(mesh.faces)),
                  "tracking_faces": int(len(track.faces)), "silhouette_faces": int(len(light.faces)),
                  "crease_segments": int(len(edges)), "extents_mm": mesh.extents.round(3).tolist(),
                  "volume_mm3": round(float(abs(mesh.volume)), 1) if mesh.is_watertight else None}
        (out / "validation_report.json").write_text(json.dumps({"product_code": code, "checks": checks,
                                                                "all_pass": len(edges) > 0 or mesh.is_watertight}, indent=1), encoding="utf-8")
        manifest = {
            "product_code": code, "name": req.name, "drawing": req.description or req.name, "part_class": req.part_class,
            "source": req.source, "units": "mm", "coordinate_system": "right_handed_y_up",
            "frame": "Canonical: millimetres, Y up, part resting on Y = 0, centred in X and Z.",
            "t_source_to_canonical": T.round(6).tolist(),
            "files": {"glb": "twin.glb", "stl": "twin.stl", "edges": "edges.json", "tracking_model": "tracking_model.json",
                      "features": "features.json", "validation": "validation_report.json"},
            "urls": {k: f"/storage/twins/{code}/{v}" for k, v in
                     (("glb", "twin.glb"), ("edges", "edges.json"), ("tracking_model", "tracking_model.json"), ("stl", "twin.stl"))},
            "bbox_mm": {"min": lo.round(3).tolist(), "max": hi.round(3).tolist(), "size": (hi - lo).round(3).tolist()},
            "triangles": int(len(mesh.faces)),
            "recommended_viewpoint": {"azimuth_deg": 35.0, "elevation_deg": 35.0, "distance_mm": round(distance, 1),
                                      "roll_deg": 0.0, "target_mm": centre},
            "status": "GENERATED_FROM_CAD",
            "built_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        (out / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
        # any-angle initialisation data, built once here so phones only download it
        from backend.app.twin.silhouette_bank import write_bank
        manifest["silhouette_bank"] = write_bank(out, centre)
        (out / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
        return manifest


def build_from_file(root: Path, path: Path, opts: ImportOptions, req: BuildRequest) -> Dict[str, Any]:
    importer = ImporterRegistry.default().for_file(path)
    req.source = {"file": path.name, "format": importer.label, "units": opts.units,
                  **({"dxf_mode": opts.dxf_mode, "thickness_mm": opts.thickness_mm} if isinstance(importer, DxfImporter) else {})}
    return TwinBuilder(root).build(importer.load(path, opts), req)


def build_box(root: Path, size_mm: List[float], req: BuildRequest) -> Dict[str, Any]:
    req.source = {"file": None, "format": BoxImporter.label, "size_mm": size_mm}
    return TwinBuilder(root).build(BoxImporter().load(None, ImportOptions(box_mm=size_mm)), req)
