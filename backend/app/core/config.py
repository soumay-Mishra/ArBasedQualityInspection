import os
from pathlib import Path
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent.parent
STORAGE_DIR = BASE_DIR / "storage"

class Settings(BaseModel):
    PROJECT_NAME: str = "AR VisionInspect AI"
    VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    BASE_DIR: Path = BASE_DIR
    
    # Database
    DATABASE_URL: str = Field(default_factory=lambda: os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR}/visioninspect.db"))
    
    # Storage Paths
    STORAGE_PATH: Path = STORAGE_DIR
    CAD_STORAGE: Path = STORAGE_DIR / "cad_models"
    DRAWING_STORAGE: Path = STORAGE_DIR / "drawings"
    ARTIFACT_STORAGE: Path = STORAGE_DIR / "artifacts"
    REPORT_STORAGE: Path = STORAGE_DIR / "reports"
    AI_MODELS_STORAGE: Path = STORAGE_DIR / "ai_weights"
    INSPECTION_STORAGE: Path = STORAGE_DIR / "inspections"
    FRAMES_STORAGE: Path = STORAGE_DIR / "inspections" / "frames"

    # JWT Security
    SECRET_KEY: str = Field(default_factory=lambda: os.getenv("SECRET_KEY", "ar-visioninspect-ai-industrial-secure-key-2026"))
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24

    # Metrology Defaults
    TARGET_DEFECT_SIZE_MM: float = 0.5  # 0.5 mm target detection requirement
    MIN_PIXELS_FOR_TARGET_DEFECT: int = 5  # Minimum resolution points required to resolve 0.5 mm
    GUARD_BAND_SIGMA_FACTOR: float = 2.0  # ISO 14253-1 (k=2 for 95% confidence)

settings = Settings()

# Ensure directories exist
for folder in [
    settings.STORAGE_PATH,
    settings.CAD_STORAGE,
    settings.DRAWING_STORAGE,
    settings.ARTIFACT_STORAGE,
    settings.REPORT_STORAGE,
    settings.AI_MODELS_STORAGE,
    settings.INSPECTION_STORAGE,
    settings.FRAMES_STORAGE,
]:
    folder.mkdir(parents=True, exist_ok=True)
