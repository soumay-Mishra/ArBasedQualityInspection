"""
Digital-twin library: one folder per product under backend/storage/twins/<PRODUCT_CODE>/.

Every twin folder has the same layout, whatever CAD it was built from (backend/app/twin/builder.py):
  manifest.json          name, source, units (mm), frame, bbox, files, urls, recommended viewpoint
  features.json          inspection features (anchor / axis / measurement method, nominal + tolerance)
  tracking_model.json    decimated mesh + crease segments + light silhouette mesh for the markerless tracker
  twin.glb / twin.stl    render and analysis meshes
  validation_report.json build checks (watertight, extents, triangle counts)

`TwinRepository` is the single access point (registration, metrology, reporting, API). The module-level helpers keep
the original single-twin API working: without a product code they address the default product (the ERC MK-V clip).
"""
from __future__ import annotations

import json
import struct
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

PRODUCT_CODE = "ERC-SOLIDWORKS-ECLIP"          # default product (first twin of the library)
TWINS_ROOT = Path(__file__).resolve().parents[2] / "storage" / "twins"
TWIN_DIR = TWINS_ROOT / PRODUCT_CODE           # kept for existing callers of the default twin


class TwinNotBuiltError(RuntimeError):
    pass


class Twin:
    """One built digital twin (read-only view of its folder, files cached on first use)."""

    def __init__(self, product_code: str, directory: Path):
        self.product_code = product_code
        self.dir = directory
        self._cache: Dict[str, Any] = {}

    def _json(self, name: str) -> Dict[str, Any]:
        if name not in self._cache:
            path = self.dir / name
            if not path.exists():
                raise TwinNotBuiltError(f"{name} missing in {self.dir}.")
            self._cache[name] = json.loads(path.read_text(encoding="utf-8"))
        return self._cache[name]

    def manifest(self) -> Dict[str, Any]:
        return self._json("manifest.json")

    def features(self) -> Dict[str, Any]:
        return self._json("features.json")

    def validation(self) -> Dict[str, Any]:
        rep = dict(self._json("validation_report.json"))
        overlay = self.dir / "overlay_summary.png"
        rep["overlay_url"] = f"/storage/twins/{self.product_code}/overlay_summary.png" if overlay.exists() else None
        ov = self.dir / "overlay_report.json"
        rep["overlay"] = json.loads(ov.read_text(encoding="utf-8")) if ov.exists() else None
        return rep

    def feature_by_id(self, feature_id: str) -> Dict[str, Any]:
        for f in self.features()["features"]:
            if f["id"] == feature_id:
                return f
        raise KeyError(feature_id)

    def mesh(self) -> Tuple[np.ndarray, List[List[int]]]:
        """Deduplicated vertices (mm, canonical frame) and triangle indices."""
        if "mesh" not in self._cache:
            path = self.dir / self.manifest()["files"]["stl"]
            if not path.exists():
                raise TwinNotBuiltError(f"{path} missing.")
            self._cache["mesh"] = _read_stl(path)
        return self._cache["mesh"]

    def summary(self) -> Dict[str, Any]:
        m = self.manifest()
        return {"product_code": self.product_code, "name": m.get("name"), "source": m.get("source", {}),
                "status": m.get("status"), "bbox_mm": m.get("bbox_mm"), "urls": m.get("urls", {}),
                "triangles": m.get("triangles")}


class TwinRepository:
    """The twin library on disk."""

    def __init__(self, root: Path = TWINS_ROOT):
        self.root = root
        self._twins: Dict[str, Twin] = {}

    def exists(self, product_code: str) -> bool:
        return (self.root / product_code / "manifest.json").exists()

    def get(self, product_code: Optional[str] = None) -> Twin:
        code = product_code or PRODUCT_CODE
        if not self.exists(code):
            raise TwinNotBuiltError(f"No twin for product {code!r} in {self.root}.")
        if code not in self._twins:
            self._twins[code] = Twin(code, self.root / code)
        return self._twins[code]

    def list(self) -> List[Dict[str, Any]]:
        out = []
        for d in sorted(self.root.iterdir()) if self.root.exists() else []:
            if (d / "manifest.json").exists():
                try:
                    out.append(self.get(d.name).summary())
                except Exception:              # noqa: BLE001 - a broken folder must not hide the others
                    continue
        return out

    def invalidate(self, product_code: Optional[str] = None) -> None:
        if product_code:
            self._twins.pop(product_code, None)
        else:
            self._twins.clear()


def _read_stl(path: Path) -> Tuple[np.ndarray, List[List[int]]]:
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 80)[0] if len(data) >= 84 else 0
    if len(data) == 84 + 50 * n:
        dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
        tri = np.frombuffer(data, dt, count=n, offset=84)["v"].reshape(-1, 3)
    else:
        lines = data.decode("utf-8", errors="ignore").splitlines()
        tri = np.array([[float(x) for x in l.split()[1:4]] for l in lines if l.strip().startswith("vertex")], np.float32)
    verts, idx = np.unique(tri, axis=0, return_inverse=True)
    return verts.astype(np.float32), idx.reshape(-1, 3).tolist()


repo = TwinRepository()


# ------------------------------------------------------------------ module-level API (default product if none given)

def is_supported(product_code: str) -> bool:
    return repo.exists(product_code)


def manifest(product_code: Optional[str] = None) -> Dict[str, Any]:
    return repo.get(product_code).manifest()


def features(product_code: Optional[str] = None) -> Dict[str, Any]:
    return repo.get(product_code).features()


def validation(product_code: Optional[str] = None) -> Dict[str, Any]:
    return repo.get(product_code).validation()


def feature_by_id(feature_id: str, product_code: Optional[str] = None) -> Dict[str, Any]:
    return repo.get(product_code).feature_by_id(feature_id)


def mesh(product_code: Optional[str] = None) -> Tuple[np.ndarray, List[List[int]]]:
    return repo.get(product_code).mesh()


def twin_dir(product_code: Optional[str] = None) -> Path:
    return TWINS_ROOT / (product_code or PRODUCT_CODE)


def clear_cache() -> None:
    repo.invalidate()
