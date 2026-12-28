"""
AR inspection workflow API (plan.md Phases 4b, 8, 10, 10b, 11, 12).

/ar/projects                      Twin Studio: project, initial viewpoint, matching threshold, steps, publish
/ar/projects/{uid}/sessions       start / list sessions (Home)
/ar/sessions/{uid}                session state; pause / resume / finish (Leave Inspection); step navigation
/ar/sessions/{uid}/points         inspection points (Neutral / NOK / OK, deviation note, 3D anchor)
/ar/points/{uid}/captures         observation captures (AR composite + sketch)
/ar/sessions/{uid}/keyframes      registered keyframe -> dimensional measurement -> auto inspection points
/ar/sessions/{uid}/report.{pdf|xlsx|csv}
"""
from __future__ import annotations

import json
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.app.core.config import settings
from backend.app.core.database import get_db
from backend.app.metrology.twin_measurement import aggregate_keyframes, measure_keyframe, measure_edge_deviation
from backend.app.models.ar_inspection import ARCapture, ARCaptureReceipt, ARKeyframe, ARPoint, ARProject, ARRecording, ARSession, ARStep
from backend.app.reporting import ar_report
from backend.app.twin import repository as twin

router = APIRouter(prefix="/ar", tags=["AR Inspection Workflow"])
AR_ROOT = settings.STORAGE_PATH / "ar_sessions"

DEFAULT_VIEWPOINT = {"azimuth_deg": 35.0, "elevation_deg": 48.0, "distance_mm": 300.0, "roll_deg": 0.0,
                     "target_mm": [54.6, 34.0, -7.0]}
DEFAULT_STEPS = [
    ("Overall geometry", "Overall length, overall height and rear of the outer arch.", ["D-01", "D-05", "D-03"]),
    ("Heel and taper", "Heel arch and taper at B.", ["D-06", "D-14"]),
    ("Toe", "Toe height and toe position. The contact flat (35 x 12) is on the underside.", ["D-07", "D-09T", "D-16", "D-17"]),
    ("Legs and bar diameters", "Centre leg diameter (Note 3), end-A bar.", ["D-15", "D-13", "D-08", "D-09A"]),
]
CLASSIFICATIONS = {"NEUTRAL", "NOK", "OK"}


def _uid(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10].upper()}"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: Optional[datetime]) -> Optional[datetime]:
    return None if dt is None else (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc))


# ------------------------------------------------------------------ serialisation

def _step_out(s: ARStep) -> Dict[str, Any]:
    return {"uid": s.uid, "order": s.order, "name": s.name, "description": s.description, "feature_refs": s.feature_refs or []}


def _project_out(p: ARProject) -> Dict[str, Any]:
    return {"uid": p.uid, "product_code": p.product_code, "name": p.name, "description": p.description,
            "part_class": p.part_class, "initial_viewpoint": p.initial_viewpoint, "matching_threshold": p.matching_threshold,
            "overlay_color": p.overlay_color, "revision": p.revision, "published": p.published,
            "created_at": p.created_at.isoformat() if p.created_at else None,
            "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            "steps": [_step_out(s) for s in p.steps], "session_count": len(p.sessions)}


def _capture_out(c: ARCapture) -> Dict[str, Any]:
    return {"uid": c.uid, "url": f"/storage/{c.merged_path}", "notes": c.notes,
            "created_at": c.created_at.isoformat() if c.created_at else None}


def _point_out(pt: ARPoint) -> Dict[str, Any]:
    return {"uid": pt.uid, "step_index": pt.step_index, "title": pt.title, "part_reference": pt.part_reference,
            "notes": pt.notes, "classification": pt.classification, "deviation_characteristic": pt.deviation_characteristic,
            "deviation_xyz_mm": pt.deviation_xyz_mm, "anchor_mm": pt.anchor_mm, "normal": pt.normal, "source": pt.source,
            "measurement": pt.measurement, "captures": [_capture_out(c) for c in pt.captures],
            "created_at": pt.created_at.isoformat() if pt.created_at else None}


def _session_out(s: ARSession) -> Dict[str, Any]:
    pts = list(s.points)
    return {"uid": s.uid, "project_uid": s.project.uid, "name": s.name, "author": s.author, "inspector": s.inspector,
            "status": s.status, "project_revision": s.project_revision, "current_step": s.current_step,
            "completed_steps": s.completed_steps or [], "step_count": len(s.project.steps),
            "calibration_key": s.calibration_key, "metrology_grade": s.metrology_grade,
            "started_at": s.started_at.isoformat() if s.started_at else None,
            "ended_at": s.ended_at.isoformat() if s.ended_at else None,
            "duration_s": round(ar_report._duration(s), 1),
            "counts": {c: sum(1 for p in pts if p.classification == c) for c in CLASSIFICATIONS},
            "points": [_point_out(p) for p in pts], "keyframes": len(s.keyframes)}


# ------------------------------------------------------------------ projects (Twin Studio)

DEFAULT_MATCHING_THRESHOLD = 0.45   # validated on real footage of the clip (TEST_REPORT.md, real video)

def _ensure_default_project(db: Session) -> ARProject:
    p = db.query(ARProject).filter(ARProject.product_code == twin.PRODUCT_CODE).order_by(ARProject.id).first()
    if p:
        # 0.55 was the previous default; real-clip validation (erc_real_video.mp4) showed correct fits at 42-71 %
        # edge agreement, so an unedited revision-1 default project moves to the validated default
        if p.revision == 1 and abs(p.matching_threshold - 0.55) < 1e-9:
            p.matching_threshold = DEFAULT_MATCHING_THRESHOLD
            db.commit()
        return p
    m = twin.manifest()
    p = ARProject(uid=_uid("PRJ"), product_code=twin.PRODUCT_CODE, name=m["name"], description=m["drawing"],
                  part_class="RDSO ERC MK-V", initial_viewpoint=DEFAULT_VIEWPOINT, matching_threshold=DEFAULT_MATCHING_THRESHOLD,
                  revision=1, published=True)
    db.add(p)
    db.flush()
    for i, (name, desc, refs) in enumerate(DEFAULT_STEPS):
        db.add(ARStep(uid=_uid("STP"), project_id=p.id, order=i, name=name, description=desc, feature_refs=refs))
    db.commit()
    db.refresh(p)
    return p


def create_project_for_twin(db: Session, manifest: Dict[str, Any]) -> ARProject:
    """Published inspection project for a newly built generic twin: recommended viewpoint, validated default
    threshold, one step with the generated overall-dimension features."""
    code = manifest["product_code"]
    feats = twin.features(code)["features"]
    p = ARProject(uid=_uid("PRJ"), product_code=code, name=manifest["name"], description=manifest.get("drawing") or "",
                  part_class=manifest.get("part_class") or "Generic part",
                  initial_viewpoint=manifest["recommended_viewpoint"], matching_threshold=DEFAULT_MATCHING_THRESHOLD,
                  revision=1, published=True)
    db.add(p)
    db.flush()
    db.add(ARStep(uid=_uid("STP"), project_id=p.id, order=0, name="Overall dimensions",
                  description="Overall length, height and depth of the part.", feature_refs=[f["id"] for f in feats]))
    db.commit()
    db.refresh(p)
    return p


def _project(db: Session, uid: str) -> ARProject:
    p = db.query(ARProject).filter(ARProject.uid == uid).first()
    if not p:
        raise HTTPException(status_code=404, detail="Project not found.")
    return p


@router.get("/projects")
def list_projects(db: Session = Depends(get_db)):
    _ensure_default_project(db)
    return [_project_out(p) for p in db.query(ARProject).order_by(ARProject.updated_at.desc()).all()]


@router.get("/projects/{uid}")
def get_project(uid: str, db: Session = Depends(get_db)):
    return _project_out(_project(db, uid))


class ViewpointIn(BaseModel):
    azimuth_deg: float
    elevation_deg: float = Field(ge=-89, le=89)
    distance_mm: float = Field(gt=80, lt=2000)
    roll_deg: float = 0.0
    target_mm: List[float] = Field(min_length=3, max_length=3)


class ProjectIn(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    part_class: Optional[str] = None
    initial_viewpoint: Optional[ViewpointIn] = None
    matching_threshold: Optional[float] = Field(default=None, ge=0.40, le=0.80)
    overlay_color: Optional[str] = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


@router.put("/projects/{uid}")
def update_project(uid: str, body: ProjectIn, db: Session = Depends(get_db)):
    p = _project(db, uid)
    data = body.model_dump(exclude_none=True)
    for k, v in data.items():
        setattr(p, k, v)
    p.published = False
    db.commit()
    db.refresh(p)
    return _project_out(p)


class StepIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = None
    feature_refs: List[str] = []


@router.put("/projects/{uid}/steps")
def replace_steps(uid: str, steps: List[StepIn], db: Session = Depends(get_db)):
    p = _project(db, uid)
    known = {f["id"] for f in twin.features(p.product_code)["features"]}
    for s in steps:
        bad = [r for r in s.feature_refs if r not in known]
        if bad:
            raise HTTPException(status_code=422, detail=f"Unknown feature ids: {bad}")
    for s in list(p.steps):
        db.delete(s)
    db.flush()
    for i, s in enumerate(steps):
        db.add(ARStep(uid=_uid("STP"), project_id=p.id, order=i, name=s.name, description=s.description, feature_refs=s.feature_refs))
    p.published = False
    db.commit()
    db.refresh(p)
    return _project_out(p)


@router.post("/projects/{uid}/publish")
def publish_project(uid: str, db: Session = Depends(get_db)):
    p = _project(db, uid)
    if not p.initial_viewpoint:
        raise HTTPException(status_code=422, detail="Set the initial viewpoint before publishing.")
    if not p.steps:
        raise HTTPException(status_code=422, detail="Add at least one step before publishing.")
    p.revision += 1
    p.published = True
    db.commit()
    db.refresh(p)
    return _project_out(p)


# ------------------------------------------------------------------ sessions (Home / Leave Inspection)

def _session(db: Session, uid: str) -> ARSession:
    s = db.query(ARSession).filter(ARSession.uid == uid).first()
    if not s:
        raise HTTPException(status_code=404, detail="Session not found.")
    return s


class SessionIn(BaseModel):
    name: Optional[str] = None
    author: Optional[str] = None
    inspector: Optional[str] = None
    calibration_key: Optional[str] = None
    metrology_grade: str = Field(default="SCREENING", pattern="^(CALIBRATED|SCREENING)$")


@router.post("/projects/{uid}/sessions")
def start_session(uid: str, body: SessionIn, db: Session = Depends(get_db)):
    p = _project(db, uid)
    if not p.published:
        raise HTTPException(status_code=409, detail="Project has unpublished changes; publish it in Twin Studio first.")
    s = ARSession(uid=_uid("SES"), project_id=p.id, name=body.name or f"{p.name} {_now():%d-%m-%Y %H:%M}",
                  author=body.author, inspector=body.inspector, project_revision=p.revision,
                  calibration_key=body.calibration_key, metrology_grade=body.metrology_grade,
                  started_at=_now(), last_resumed_at=_now())
    db.add(s)
    db.commit()
    db.refresh(s)
    return _session_out(s)


@router.get("/projects/{uid}/sessions")
def list_sessions(uid: str, db: Session = Depends(get_db)):
    p = _project(db, uid)
    return [{k: v for k, v in _session_out(s).items() if k != "points"} for s in sorted(p.sessions, key=lambda x: x.id, reverse=True)]


@router.get("/sessions/{uid}")
def get_session(uid: str, db: Session = Depends(get_db)):
    return _session_out(_session(db, uid))


def _delete_session(db: Session, s: ARSession) -> None:
    """Remove an inspection record: its points, captures and keyframes (DB cascade) and its stored images."""
    folder = AR_ROOT / s.uid
    db.delete(s)
    db.commit()
    shutil.rmtree(folder, ignore_errors=True)


@router.delete("/sessions/{uid}")
def delete_session(uid: str, db: Session = Depends(get_db)):
    _delete_session(db, _session(db, uid))
    return {"deleted": [uid]}


@router.delete("/projects/{uid}/sessions")
def delete_sessions(uid: str, status: str = "FINISHED", db: Session = Depends(get_db)):
    """Bulk clean-up of a project's inspection records (default: the finished ones; status=ALL for every record)."""
    p = _project(db, uid)
    doomed = [x for x in list(p.sessions) if status == "ALL" or x.status == status]
    uids = [x.uid for x in doomed]
    for x in doomed:
        _delete_session(db, x)
    return {"deleted": uids}


def _accumulate(s: ARSession) -> None:
    if s.status == "OPEN" and s.last_resumed_at:
        s.active_seconds = (s.active_seconds or 0.0) + (_now() - _aware(s.last_resumed_at)).total_seconds()


class LeaveIn(BaseModel):
    continue_later: bool = False
    name: Optional[str] = None


@router.post("/sessions/{uid}/leave")
def leave_session(uid: str, body: LeaveIn, db: Session = Depends(get_db)):
    """Leave Inspection dialog: pause (continue later) or finish."""
    s = _session(db, uid)
    if s.status == "FINISHED":
        raise HTTPException(status_code=409, detail="Session already finished.")
    _accumulate(s)
    if body.name:
        s.name = body.name
    if body.continue_later:
        s.status = "PAUSED"
    else:
        s.status = "FINISHED"
        s.ended_at = _now()
    db.commit()
    db.refresh(s)
    return _session_out(s)


@router.post("/sessions/{uid}/resume")
def resume_session(uid: str, db: Session = Depends(get_db)):
    s = _session(db, uid)
    if s.status == "FINISHED":
        raise HTTPException(status_code=409, detail="Finished sessions cannot be resumed.")
    if s.status == "PAUSED":
        s.status = "OPEN"
        s.last_resumed_at = _now()
        db.commit()
        db.refresh(s)
    return _session_out(s)


class StepNav(BaseModel):
    current_step: int = Field(ge=0)
    mark_done: Optional[int] = None


@router.post("/sessions/{uid}/step")
def navigate_step(uid: str, body: StepNav, db: Session = Depends(get_db)):
    s = _session(db, uid)
    n = len(s.project.steps)
    if n and body.current_step >= n:
        raise HTTPException(status_code=422, detail="Step out of range.")
    s.current_step = body.current_step
    if body.mark_done is not None and 0 <= body.mark_done < max(n, 1):
        s.completed_steps = sorted(set((s.completed_steps or []) + [body.mark_done]))
    db.commit()
    db.refresh(s)
    return _session_out(s)


# ------------------------------------------------------------------ inspection points & captures

class PointIn(BaseModel):
    title: Optional[str] = None
    part_reference: Optional[str] = None
    notes: Optional[str] = Field(default=None, max_length=4000)
    classification: str = Field(default="NEUTRAL", pattern="^(NEUTRAL|NOK|OK)$")
    deviation_characteristic: Optional[str] = None
    deviation_xyz_mm: Optional[List[Optional[float]]] = Field(default=None, min_length=3, max_length=3)
    anchor_mm: Optional[List[float]] = Field(default=None, min_length=3, max_length=3)
    normal: Optional[List[float]] = Field(default=None, min_length=3, max_length=3)
    step_index: Optional[int] = None


def _open_session(db: Session, uid: str) -> ARSession:
    s = _session(db, uid)
    if s.status == "FINISHED":
        raise HTTPException(status_code=409, detail="Session is finished.")
    return s


@router.post("/sessions/{uid}/points")
def create_point(uid: str, body: PointIn, db: Session = Depends(get_db)):
    s = _open_session(db, uid)
    n = len(s.points) + 1
    pt = ARPoint(uid=_uid("PT"), session_id=s.id, step_index=body.step_index if body.step_index is not None else s.current_step,
                 title=body.title or f"New Inspection Point {n}", part_reference=body.part_reference, notes=body.notes,
                 classification=body.classification, deviation_characteristic=body.deviation_characteristic,
                 deviation_xyz_mm=body.deviation_xyz_mm, anchor_mm=body.anchor_mm, normal=body.normal, source="MANUAL")
    db.add(pt)
    db.commit()
    db.refresh(pt)
    return _point_out(pt)


def _point(db: Session, uid: str) -> ARPoint:
    pt = db.query(ARPoint).filter(ARPoint.uid == uid).first()
    if not pt:
        raise HTTPException(status_code=404, detail="Inspection point not found.")
    if pt.session.status == "FINISHED":
        raise HTTPException(status_code=409, detail="Session is finished.")
    return pt


@router.put("/points/{uid}")
def update_point(uid: str, body: PointIn, db: Session = Depends(get_db)):
    pt = _point(db, uid)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(pt, k, v)
    db.commit()
    db.refresh(pt)
    return _point_out(pt)


@router.delete("/points/{uid}")
def delete_point(uid: str, db: Session = Depends(get_db)):
    pt = _point(db, uid)
    db.delete(pt)
    db.commit()
    return {"deleted": uid}


def _save_image(data: bytes, rel_dir: str, name: str, allowed=(b"\x89PNG", b"\xff\xd8\xff")) -> str:
    if not data or len(data) > 15 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image missing or larger than 15 MB.")
    if not any(data.startswith(sig) for sig in allowed):
        raise HTTPException(status_code=415, detail="Only PNG or JPEG images are accepted.")
    ext = ".png" if data.startswith(b"\x89PNG") else ".jpg"
    folder = settings.STORAGE_PATH / rel_dir
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{name}{ext}").write_bytes(data)
    return f"{rel_dir}/{name}{ext}"


@router.post("/points/{uid}/captures")
def add_capture(uid: str, merged: UploadFile = File(...), composite: Optional[UploadFile] = File(None),
                sketch: Optional[UploadFile] = File(None), notes: str = Form(""), pose_json: Optional[str] = Form(None),
                db: Session = Depends(get_db)):
    pt = _point(db, uid)
    cid = _uid("CAP")
    rel = f"ar_sessions/{pt.session.uid}/captures"
    merged_path = _save_image(merged.file.read(), rel, f"{cid}_merged")
    comp_path = _save_image(composite.file.read(), rel, f"{cid}_composite") if composite else None
    sketch_path = _save_image(sketch.file.read(), rel, f"{cid}_sketch", allowed=(b"\x89PNG",)) if sketch else None
    pose = json.loads(pose_json) if pose_json else None
    cap = ARCapture(uid=cid, point_id=pt.id, merged_path=merged_path, composite_path=comp_path, sketch_path=sketch_path,
                    notes=notes or None, pose=pose)
    db.add(cap)
    db.commit()
    db.refresh(pt)
    return _point_out(pt)


@router.delete("/captures/{uid}")
def delete_capture(uid: str, db: Session = Depends(get_db)):
    cap = db.query(ARCapture).filter(ARCapture.uid == uid).first()
    if not cap:
        raise HTTPException(status_code=404, detail="Capture not found.")
    if cap.point.session.status == "FINISHED":
        raise HTTPException(status_code=409, detail="Session is finished.")
    db.delete(cap)
    db.commit()
    return {"deleted": uid}


# ------------------------------------------------------------------ dimensional measurement (Phase 8)

DECISION_TO_CLASS = {"PASS": "OK", "FAIL": "NOK", "UNCERTAIN": "NEUTRAL"}


def _decode_registered_frame(image: UploadFile, pose_json: str, intrinsics_json: str):
    try:
        pose = np.array(json.loads(pose_json), float)
        Kd = json.loads(intrinsics_json)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid pose/intrinsics JSON: {exc}") from exc
    if pose.shape != (4, 4) or not np.isfinite(pose).all():
        raise HTTPException(status_code=422, detail="pose_json must be a finite 4x4 matrix (OpenCV camera_from_twin, mm).")
    data = image.file.read()
    gray = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise HTTPException(status_code=400, detail="Unable to decode frame image.")
    if (gray.shape[1], gray.shape[0]) != (int(Kd["width"]), int(Kd["height"])):
        raise HTTPException(status_code=422, detail="Frame size does not match the intrinsics.")
    K = np.array([[Kd["fx"], 0, Kd["cx"]], [0, Kd["fy"], Kd["cy"]], [0, 0, 1]], float)
    return gray, pose, K


@router.post("/sessions/{uid}/edge-deviation")
def edge_deviation(uid: str, image: UploadFile = File(...), pose_json: str = Form(...), intrinsics_json: str = Form(...),
                   point_json: str = Form(...), normal_json: str = Form(...), quality_json: Optional[str] = Form(None),
                   db: Session = Depends(get_db)):
    """Measurement Tool, real-edge mode: deviation of the real edge from the twin edge at a tapped twin point
    (mm, +U k=2; positive = material beyond the CAD surface). Nothing is stored: save it as a point if wanted."""
    s = _open_session(db, uid)
    gray, pose, K = _decode_registered_frame(image, pose_json, intrinsics_json)
    try:
        point = [float(x) for x in json.loads(point_json)]
        normal = [float(x) for x in json.loads(normal_json)]
        quality = json.loads(quality_json) if quality_json else {}
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid point/normal JSON: {exc}") from exc
    if len(point) != 3 or len(normal) != 3:
        raise HTTPException(status_code=422, detail="point_json and normal_json must be 3-vectors (twin mm).")
    verts, faces = twin.mesh(s.project.product_code)
    return measure_edge_deviation(gray, pose, K, point, normal, verts.astype(float), faces,
                                  reg_rms_px=float(quality.get("rmsPx", 0.5)))


import hashlib
import threading

_CAPTURE_RECEIPT_LOCK = threading.Lock()
_CAPTURE_RECEIPTS: Dict[tuple, tuple[str, Dict[str, Any]]] = {}


@router.post("/sessions/{uid}/keyframes")
def add_keyframe(uid: str, image: UploadFile = File(...), pose_json: str = Form(...), intrinsics_json: str = Form(...),
                 quality_json: Optional[str] = Form(None), feature_ids: Optional[str] = Form(None),
                 capture_id: Optional[str] = Form(None),
                 db: Session = Depends(get_db)):
    """Registered keyframe: measure the step's features, fuse with earlier keyframes, update auto points."""
    s = _open_session(db, uid)
    try:
        pose = np.array(json.loads(pose_json), float)
        Kd = json.loads(intrinsics_json)
        quality = json.loads(quality_json) if quality_json else {}
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid pose/intrinsics JSON: {exc}") from exc
    if pose.shape != (4, 4) or not np.isfinite(pose).all():
        raise HTTPException(status_code=422, detail="pose_json must be a finite 4x4 matrix (OpenCV camera_from_twin, mm).")
    data = image.file.read()

    # Guide v2 + Update 3 Q03: Persistent idempotent capture receipt check BEFORE creating any keyframe or file
    receipt_digest: Optional[str] = None
    if capture_id:
        h = hashlib.sha256()
        h.update(data)
        h.update(json.dumps({
            "pose": pose.tolist(),
            "K": Kd,
            "features": feature_ids,
            "step": s.current_step,
            "grade": s.metrology_grade,
        }, sort_keys=True).encode("utf-8"))
        receipt_digest = h.hexdigest()
        existing_row = db.query(ARCaptureReceipt).filter(
            ARCaptureReceipt.session_uid == uid,
            ARCaptureReceipt.capture_id == capture_id,
        ).first()
        if existing_row is not None:
            if existing_row.digest != receipt_digest:
                raise HTTPException(status_code=409, detail="Conflicting keyframe payload for existing capture_id.")
            if existing_row.response_json is not None:
                return existing_row.response_json
        with _CAPTURE_RECEIPT_LOCK:
            existing = _CAPTURE_RECEIPTS.get((uid, capture_id))
            if existing is not None:
                prev_digest, prev_resp = existing
                if prev_digest != receipt_digest:
                    raise HTTPException(status_code=409, detail="Conflicting keyframe payload for existing capture_id.")
                return prev_resp
    gray = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if gray is None:
        raise HTTPException(status_code=400, detail="Unable to decode keyframe image.")
    if (gray.shape[1], gray.shape[0]) != (int(Kd["width"]), int(Kd["height"])):
        raise HTTPException(status_code=422, detail="Keyframe size does not match the intrinsics.")
    K = np.array([[Kd["fx"], 0, Kd["cx"]], [0, Kd["fy"], Kd["cy"]], [0, 0, 1]], float)

    feats_all = {f["id"]: f for f in twin.features(s.project.product_code)["features"]}
    if feature_ids:
        ids = [i for i in feature_ids.split(",") if i in feats_all]
    else:
        steps = list(s.project.steps)
        ids = steps[s.current_step].feature_refs if steps and s.current_step < len(steps) else list(feats_all)
    feats = [feats_all[i] for i in ids]
    verts, faces = twin.mesh(s.project.product_code)
    raw_rms = quality.get("rmsPx")
    reg_rms_px = float(raw_rms) if isinstance(raw_rms, (int, float)) and np.isfinite(raw_rms) and raw_rms > 0 else 1.0
    results = measure_keyframe(gray, pose, K, feats, verts.astype(float), faces, reg_rms_px=reg_rms_px)

    kid = _uid("KF")
    path = _save_image(data, f"ar_sessions/{s.uid}/keyframes", kid)
    db.add(ARKeyframe(uid=kid, session_id=s.id, image_path=path, pose=pose.tolist(), intrinsics=Kd, tracking_quality=quality,
                      results=results))
    db.flush()

    verified_cam = (s.metrology_grade == "CALIBRATED")
    fused_out = []
    for f in feats:
        per = [r for kf in s.keyframes for r in (kf.results or []) if r["feature_id"] == f["id"]]
        approved_tol = str(f.get("tol_source") or "").upper() not in ("", "ESTIMATED", "PROVISIONAL")
        fused = aggregate_keyframes(per, f, verified=verified_cam, approved=approved_tol)
        if not verified_cam:
            fused["note"] = "Uncalibrated camera: screening result only (requires review)."
        fused_out.append(fused)
        pt = next((p for p in s.points if p.source == "AUTO_MEASUREMENT" and p.measurement and p.measurement["feature_id"] == f["id"]), None)
        if fused["actual_mm"] is None and pt is None:
            continue
        if pt is None:
            pt = ARPoint(uid=_uid("PT"), session_id=s.id, step_index=s.current_step, title=f"{f['id']} {f['name']}",
                         part_reference=f["id"], source="AUTO_MEASUREMENT", anchor_mm=f["anchor_mm"])
            db.add(pt)
        new_cls = DECISION_TO_CLASS.get(fused["decision"], "NEUTRAL")
        # Preserve confirmed NOK failures when newer evidence is incomplete/uncertain
        if pt.classification == "NOK" and new_cls == "NEUTRAL":
            pt.notes = (pt.notes or "") + f" | Retained NOK over incomplete observation ({fused.get('reason', '')})."
            continue
        pt.measurement = fused
        pt.classification = new_cls
        if fused["actual_mm"] is not None:
            pt.notes = (f"Measured {fused['actual_mm']:.3f} ± {fused['expanded_uncertainty_u_mm']:.3f} mm (k=2), nominal "
                        f"{f['nominal_mm']:.2f} +{f['tol_upper_mm']:.2f}/{f['tol_lower_mm']:.2f} ({f['tol_source']}), "
                        f"{fused['keyframes']} view(s). Decision {fused['decision']}.")
        else:
            pt.notes = f"Not measured: {fused.get('reason', '')}"
    db.commit()
    db.refresh(s)
    resp = {"keyframe": kid, "results": results, "fused": fused_out, "session": _session_out(s)}
    if capture_id and receipt_digest is not None:
        db.add(ARCaptureReceipt(
            session_uid=uid,
            capture_id=capture_id,
            digest=receipt_digest,
            state="COMPLETE",
            keyframe_uid=kid,
            response_json=resp,
        ))
        db.commit()
        with _CAPTURE_RECEIPT_LOCK:
            _CAPTURE_RECEIPTS[(uid, capture_id)] = (receipt_digest, resp)
    return resp


# ------------------------------------------------------------------ reports (Phase 11)

@router.get("/sessions/{uid}/report.{fmt}")
def session_report(uid: str, fmt: str, detailed: bool = True, nok_only: bool = False, db: Session = Depends(get_db)):
    s = _session(db, uid)
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in s.name)[:60] or s.uid
    if fmt == "pdf":
        return Response(ar_report.build_pdf(s, settings.STORAGE_PATH, detailed, nok_only), media_type="application/pdf",
                        headers={"Content-Disposition": f'inline; filename="{safe}.pdf"'})
    if fmt == "xlsx":
        return Response(ar_report.build_xlsx(s, nok_only),
                        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": f'attachment; filename="{safe}.xlsx"'})
    if fmt == "csv":
        return Response(ar_report.build_csv(s, nok_only), media_type="text/csv",
                        headers={"Content-Disposition": f'attachment; filename="{safe}.csv"'})
    raise HTTPException(status_code=404, detail="Report format must be pdf, xlsx or csv.")


# ---------------------------------------------------------------------------------------------------------------------
# Field diagnostics: raw tracker frames (camera image + ARCore depth + intrinsics) uploaded by the app while it is
# searching, so tracking failures on a real device can be replayed and fixed offline. Local storage only, capped.
DIAG_ROOT = settings.STORAGE_PATH / "diagnostics"
DIAG_MAX_FRAMES = 120


@router.post("/sessions/{uid}/diag")
def add_diag_frame(uid: str, image: UploadFile = File(...), meta_json: str = Form(...),
                   depth: Optional[UploadFile] = File(None)):
    if not uid.replace("-", "").isalnum():
        raise HTTPException(400, "bad session id")
    meta = json.loads(meta_json)
    folder = DIAG_ROOT / uid
    folder.mkdir(parents=True, exist_ok=True)
    n = len(list(folder.glob("f*.json")))
    if n >= DIAG_MAX_FRAMES:
        return {"saved": False, "frames": n}
    # unique, time-ordered name: a burst of frames is uploaded concurrently, so a count-based name could collide
    stem = f"f{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S%f')}_{uuid.uuid4().hex[:6]}"
    (folder / f"{stem}.png").write_bytes(image.file.read())
    if depth is not None:
        (folder / f"{stem}.depth.u16").write_bytes(depth.file.read())
    (folder / f"{stem}.json").write_text(json.dumps(meta), encoding="utf-8")
    return {"saved": True, "frames": n + 1}


@router.post("/sessions/{uid}/recordings")
def upload_recording(uid: str, video: UploadFile = File(...), db: Session = Depends(get_db)):
    """Save a recorded session video to disk and record it in the database."""
    s = _session(db, uid)
    data = video.file.read()
    rid = _uid("REC")
    mime = video.content_type or "video/webm"
    ext = "mp4" if "mp4" in mime else "webm"
    rel = f"ar_sessions/{s.uid}/recordings/{rid}.{ext}"
    dst = settings.STORAGE_PATH / rel
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_bytes(data)
    rec = ARRecording(uid=rid, session_id=s.id, video_path=rel, mime_type=mime, size_bytes=len(data))
    db.add(rec)
    db.commit()
    return {"uid": rid, "url": f"/storage/{rel}", "size_bytes": len(data), "mime_type": mime}


@router.get("/sessions/{uid}/recordings")
def list_recordings(uid: str, db: Session = Depends(get_db)):
    s = _session(db, uid)
    rows = db.query(ARRecording).filter(ARRecording.session_id == s.id).order_by(ARRecording.id.desc()).all()
    return [{"uid": r.uid, "url": f"/storage/{r.video_path}", "size_bytes": r.size_bytes, "mime_type": r.mime_type,
             "created_at": r.created_at.isoformat() if r.created_at else None} for r in rows]
