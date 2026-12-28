"""
Reset the database to the single supported product (plan.md Phase 1.3).

1. Backs up the current SQLite database next to it (visioninspect.db.bak-<timestamp>).
2. Recreates an empty schema from the current models.
3. Seeds the one product, ERC-SOLIDWORKS-ECLIP (RDSO/T-5919 twin), with its inspection features
   taken from the twin's features.json (drawing nominals and tolerances).

Usage (from the project root):  python -m backend.scripts.reset_db_single_product
"""
from __future__ import annotations

import shutil
from datetime import datetime
from pathlib import Path

from backend.app.core.config import settings
from backend.app.core.database import SessionLocal, engine
from backend.app.models import Base, init_db
from backend.app.models.product import FeatureType, InspectionFeature, Product, VerificationStatus
from backend.app.twin import repository as twin


def _db_file() -> Path | None:
    url = settings.DATABASE_URL
    return Path(url.replace("sqlite:///", "", 1)) if url.startswith("sqlite:///") else None


def main() -> None:
    db_path = _db_file()
    engine.dispose()
    if db_path and db_path.exists():
        backup = db_path.with_name(f"{db_path.name}.bak-{datetime.now().strftime('%Y%m%d-%H%M%S')}")
        shutil.copy2(db_path, backup)
        print(f"Backed up {db_path} -> {backup}")
        Base.metadata.drop_all(bind=engine)
    init_db()

    m = twin.manifest()
    db = SessionLocal()
    try:
        product = Product(
            product_code=twin.PRODUCT_CODE,
            name=m["name"],
            category="Railway Track Fastenings",
            description=m["drawing"],
            verification_status=VerificationStatus.VERIFIED,
            glb_file_path=m["urls"]["glb"],
            step_file_path=f"/storage/twins/{twin.PRODUCT_CODE}/{m['files']['step']}",
            active_cad_version=m["revision"],
        )
        db.add(product)
        db.flush()
        for f in twin.features()["features"]:
            db.add(InspectionFeature(
                product_id=product.id,
                feature_name=f"{f['id']} {f['name']}",
                feature_type=FeatureType(f["type"]),
                nominal_value_mm=f["nominal_mm"],
                upper_tolerance_mm=f["tol_upper_mm"],
                lower_tolerance_mm=f["tol_lower_mm"],
                cad_datum=f["measure"].get("reference"),
                cad_anchor_point=f["anchor_mm"],
                direction_vector=f["axis"],
                is_critical=f["critical"],
            ))
        db.commit()
        print(f"Seeded {product.product_code}: {product.name} with {len(product.inspection_features)} drawing features")
        print(f"Products in DB: {db.query(Product).count()}")
    finally:
        db.close()


if __name__ == "__main__":
    main()
