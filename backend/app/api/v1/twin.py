"""
Digital Twin API: the twin library (any product), CAD upload -> twin, parametric box twins.

  GET  /twin/library                      all built twins (summary)
  GET  /twin/formats                      accepted CAD file types
  POST /twin/upload  (multipart)          CAD file (STEP/IGES/STL/OBJ/GLB/PLY/DXF) -> twin + published project
  POST /twin/box                          parametric box / book (length x height x depth mm) -> twin + project
  GET  /twin/manifest|features|validation|preview.png ?product_code=...
"""
import shutil
import tempfile
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.twin import repository as twin
from backend.app.twin.builder import (BuildRequest, CadImportError, ImportOptions, ImporterRegistry, UNIT_TO_MM,
                                      build_box, build_from_file)

from backend.app.core.database import get_db

router = APIRouter(prefix="/twin", tags=["Digital Twin"])
MAX_UPLOAD_BYTES = 200 * 1024 * 1024


def _get(product_code: Optional[str]):
    try:
        return twin.repo.get(product_code)
    except twin.TwinNotBuiltError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _created(db: Session, manifest: dict) -> dict:
    from backend.app.api.v1.ar import _project_out, create_project_for_twin
    twin.repo.invalidate(manifest["product_code"])
    project = create_project_for_twin(db, manifest)
    return {"twin": twin.repo.get(manifest["product_code"]).summary(), "project": _project_out(project)}


@router.get("/library")
def list_twins():
    return twin.repo.list()


@router.get("/formats")
def formats():
    return {"extensions": ImporterRegistry.default().supported(), "units": sorted(UNIT_TO_MM),
            "dxf_modes": ["extrude", "revolve"]}


@router.post("/upload")
def upload_cad(file: UploadFile = File(...), name: str = Form(...), units: str = Form("mm"),
               dxf_mode: str = Form("extrude"), thickness_mm: float = Form(10.0), description: str = Form(""),
               part_class: str = Form("Generic part"), tolerance_mm: float = Form(1.0), db: Session = Depends(get_db)):
    """Build a digital twin from an uploaded 2D (DXF) or 3D CAD file and create its inspection project."""
    suffix = Path(file.filename or "").suffix.lower()
    try:
        ImporterRegistry.default().for_file(Path("x" + suffix))
    except CadImportError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"upload{suffix}"
        with path.open("wb") as fh:
            shutil.copyfileobj(file.file, fh, length=1024 * 1024)
        if path.stat().st_size > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="CAD file larger than 200 MB.")
        try:
            manifest = build_from_file(twin.TWINS_ROOT, path,
                                       ImportOptions(units=units, dxf_mode=dxf_mode, thickness_mm=thickness_mm),
                                       BuildRequest(name=name.strip() or "Part", description=description,
                                                    part_class=part_class, tolerance_mm=tolerance_mm))
        except CadImportError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    manifest["source"]["file"] = file.filename
    return _created(db, manifest)


class BoxIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    length_mm: float = Field(gt=5, lt=3000)
    height_mm: float = Field(gt=1, lt=3000)
    depth_mm: float = Field(gt=5, lt=3000)
    description: str = ""
    tolerance_mm: float = Field(default=1.0, gt=0, lt=50)


@router.post("/box")
def create_box(body: BoxIn, db: Session = Depends(get_db)):
    """Parametric box twin (a book, a carton): measure the real object and type its size."""
    try:
        manifest = build_box(twin.TWINS_ROOT, [body.length_mm, body.height_mm, body.depth_mm],
                             BuildRequest(name=body.name, description=body.description or f"Box {body.length_mm} x {body.height_mm} x {body.depth_mm} mm",
                                          part_class="Box", tolerance_mm=body.tolerance_mm))
    except CadImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _created(db, manifest)


@router.get("/manifest")
def get_twin_manifest(product_code: Optional[str] = None):
    return _get(product_code).manifest()


@router.get("/features")
def get_twin_features(product_code: Optional[str] = None):
    return _get(product_code).features()


@router.get("/validation")
def get_twin_validation(product_code: Optional[str] = None):
    """Build / drawing-conformance report of the twin."""
    return _get(product_code).validation()


@router.get("/preview.png")
def get_twin_preview(product_code: Optional[str] = None):
    """Rendered image of the twin (project list thumbnail, report introduction)."""
    _get(product_code)
    from backend.app.reporting.ar_report import _twin_render_png
    return Response(_twin_render_png(product_code), media_type="image/png", headers={"Cache-Control": "max-age=3600"})
