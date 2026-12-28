import io
import cv2
import numpy as np
import pytest
from backend.app.core.database import SessionLocal
from backend.app.api.v1.reconstruction import upload_drawing
from starlette.datastructures import UploadFile

@pytest.fixture
def db_session():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

def create_synthetic_test_image_bytes():
    # 400x400 image with a workpiece rectangle and a dark scratch
    img = np.full((400, 400, 3), 245, dtype=np.uint8) # light background
    # dark blue workpiece
    cv2.rectangle(img, (50, 50), (350, 350), (120, 60, 20), -1)
    # central hole
    cv2.circle(img, (200, 200), 40, (245, 245, 245), -1)
    # surface scratch on workpiece
    cv2.line(img, (120, 100), (160, 105), (10, 10, 10), 3)

    _, encoded = cv2.imencode(".png", img)
    return encoded.tobytes()

def test_upload_drawing_reconstruction(db_session):
    img_bytes = create_synthetic_test_image_bytes()
    upload = UploadFile(
        filename="test_bracket_drawing.png",
        file=io.BytesIO(img_bytes)
    )

    proposal = upload_drawing(file=upload, product_code=None, db=db_session)
    assert proposal.proposal_uid.startswith("PROP-")
    assert len(proposal.extracted_dimensions) >= 3
    assert proposal.detected_primitives_count > 0
    assert proposal.proposed_glb_path.endswith(".glb")
    assert proposal.source_drawing_path.endswith(".png")
