from pathlib import Path
import json
import uuid
import base64
from datetime import datetime
from fastapi import FastAPI, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from fastapi.staticfiles import StaticFiles

from backend.app.core.config import settings
from backend.app.models import init_db
from backend.app.api.v1.auth import router as auth_router
from backend.app.api.v1.products import router as products_router
from backend.app.api.v1.reconstruction import router as reconstruction_router
from backend.app.api.v1.analytics import router as analytics_router
from backend.app.api.v1.hub import router as hub_router
from backend.app.api.v1.enterprise import router as enterprise_router
from backend.app.api.v1.twin import router as twin_router
from backend.app.api.v1.calibration import router as calibration_router
from backend.app.api.v1.ar import router as ar_router

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent.parent
STATIC_DIR = WORKSPACE_ROOT / "static"
INSPECTION_LOGS_DIR = WORKSPACE_ROOT / "inspection_logs"
STATIC_DIR.mkdir(parents=True, exist_ok=True)
INSPECTION_LOGS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="VisionInspect OS",
    version=settings.VERSION,
    description="VisionInspect OS — Enterprise Industrial Quality Intelligence Platform"
)

# CORS configuration for Web Dashboard and Mobile AR client
# twin files (tracking model, silhouette bank, glb: ~9 MB per product) compress 3-5x and are revalidated, not
# re-downloaded, when a session opens again (ETag -> 304): faster session start on the phone
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)


class TwinCacheHeaders(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        resp = await call_next(request)
        if request.url.path.startswith("/storage/twins/") and resp.status_code in (200, 304):
            resp.headers["Cache-Control"] = "public, no-cache"   # cache, but revalidate (twins can be rebuilt)
        return resp


app.add_middleware(TwinCacheHeaders)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount Routers
app.include_router(auth_router, prefix=settings.API_V1_PREFIX)
app.include_router(products_router, prefix=settings.API_V1_PREFIX)
app.include_router(reconstruction_router, prefix=settings.API_V1_PREFIX)
app.include_router(analytics_router, prefix=settings.API_V1_PREFIX)
app.include_router(hub_router, prefix=settings.API_V1_PREFIX)
app.include_router(enterprise_router, prefix=settings.API_V1_PREFIX)
app.include_router(twin_router, prefix=settings.API_V1_PREFIX)
app.include_router(calibration_router, prefix=settings.API_V1_PREFIX)
app.include_router(ar_router, prefix=settings.API_V1_PREFIX)

# Static file storage mounts
app.mount("/storage", StaticFiles(directory=str(settings.STORAGE_PATH)), name="storage")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

@app.on_event("startup")
def on_startup():
    init_db()

@app.get("/api/health")
def health_check():
    return {
        "status": "HEALTHY",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "target_defect_size_mm": settings.TARGET_DEFECT_SIZE_MM,
        "metrology_standard": "ISO 14253-1 / ASME Y14.5"
    }

@app.post("/api/reports")
def save_inspection_report(payload: dict = Body(...)):
    """
    Saves an inspection audit report with snapshot evidence to ./inspection_logs/.
    """
    report_id = f"RPT-{datetime.utcnow().strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    timestamp = datetime.utcnow().isoformat() + "Z"
    
    # Extract image if provided (base64 data URL)
    snapshot_path = None
    snapshot_data = payload.get("snapshot_base64") or payload.get("snapshot")
    if snapshot_data and isinstance(snapshot_data, str) and "," in snapshot_data:
        try:
            header, encoded = snapshot_data.split(",", 1)
            img_bytes = base64.b64decode(encoded)
            snap_file = INSPECTION_LOGS_DIR / f"{report_id}_snapshot.jpg"
            snap_file.write_bytes(img_bytes)
            snapshot_path = str(snap_file)
        except Exception:
            pass

    report_record = {
        "id": report_id,
        "timestamp": timestamp,
        "product_code": payload.get("product_code", "ERC-SOLIDWORKS-ECLIP"),
        "operator": payload.get("operator"),
        "decision": payload.get("decision", "UNCERTAIN"),
        "alignment_match_pct": payload.get("alignment_match_pct"),  # only what the client measured
        "checkpoints": payload.get("checkpoints", []),
        "defects": payload.get("defects", []),
        "snapshot_path": snapshot_path,
        "notes": payload.get("notes", "")
    }

    report_file = INSPECTION_LOGS_DIR / f"{report_id}.json"
    report_file.write_text(json.dumps(report_record, indent=2), encoding="utf-8")

    return {
        "id": report_id,
        "timestamp": timestamp,
        "path": str(report_file),
        "snapshot_path": snapshot_path
    }

@app.get("/api/reports/{report_id}")
def get_saved_report(report_id: str):
    """Retrieves an inspection audit report by ID."""
    report_file = INSPECTION_LOGS_DIR / f"{report_id}.json"
    if not report_file.exists():
        raise HTTPException(status_code=404, detail="Inspection report not found.")
    return json.loads(report_file.read_text(encoding="utf-8"))

# Android app download over plain http (backend port): Chrome pauses downloads from the dev https server's
# self-signed certificate ("Downloading paused"); http on the LAN downloads and installs normally
@app.get("/download/VisionInspectAR.apk", include_in_schema=False)
def download_apk():
    from fastapi.responses import FileResponse
    apk = Path(__file__).resolve().parents[2] / "frontend" / "public" / "VisionInspectAR.apk"
    if not apk.exists():
        raise HTTPException(status_code=404, detail="APK not built yet")
    return FileResponse(apk, media_type="application/vnd.android.package-archive", filename="VisionInspectAR.apk")
