# AR VisionInspect AI - REST API Documentation (v1.0.0)

Base URL: `http://<host>:8000/api/v1`

---

## 1. Authentication (`/auth`)
- `POST /auth/register`: Enroll a new operator / engineer.
- `POST /auth/login`: Authenticate and receive a signed JWT bearer token.

---

## 2. Product & CAD Repository (`/products`)
- `GET /products`: List all registered components with search/filter by status and category.
- `POST /products`: Create a new product record.
- `GET /products/{product_code}`: Retrieve product details, nominal features, and CAD model paths.
- `PUT /products/{product_code}`: Update product or certify model as `VERIFIED`.
- `POST /products/{product_code}/features`: Add or update inspection dimensions and tolerances.

---

## 3. 2D CAD Reconstruction (`/reconstruction`)
- `POST /reconstruction/upload-drawing`: Ingest 2D drawing (PDF/PNG/DXF), extract primitives, and generate 3D reconstruction proposal.
- `GET /reconstruction/{proposal_uid}`: Retrieve proposal geometry, extracted OCR dimensions, and missing-dimension warnings.
- `POST /reconstruction/{proposal_uid}/correct`: Apply engineer manual adjustments to ambiguous dimensions.
- `POST /reconstruction/{proposal_uid}/approve`: Commit verified STEP and GLB assets to the product repository.

---

## 4. Inspection Sessions & Metrology (`/inspection`)
- `POST /inspection/session`: Initialize mobile AR inspection run with 0.5 mm optical capability check.
- `GET /inspection/session/{session_uid}`: Retrieve live session telemetry, defect detections, and dimensional measurements.
- `POST /inspection/session/{session_uid}/detect-defects`: Run hybrid AI surface defect inference and 3D CAD back-projection.
- `POST /inspection/session/{session_uid}/evaluate-metrology`: Execute point cloud registration, signed deviation, and ISO 14253-1 tolerance guard-band evaluation.
- `POST /inspection/session/{session_uid}/finalize`: Finalize inspection decision and generate traceable ReportLab PDF certificate.
- `GET /inspection/session/{session_uid}/report.pdf`: Download official PDF quality certificate.

---

## 5. Analytics & Dashboard (`/analytics`)
- `GET /analytics/dashboard-kpis`: Plant quality KPIs, first-pass yield %, 9-class defect breakdown, and recent activity logs.
