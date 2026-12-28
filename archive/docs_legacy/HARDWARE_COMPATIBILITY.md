# AR VisionInspect AI - Hardware Compatibility & Sensor Specification

## 1. Supported Android AR Devices

AR VisionInspect AI enforces strict spatial sampling and optical resolution requirements to reliably detect defects with a **0.5 mm physical target threshold** and achieve sub-millimeter dimensional metrology.

| Device Tier | Device Models | ARCore Depth Support | Recommended Working Distance | 0.5 mm Defect Capability |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Enterprise / Metrology Ready)** | Samsung Galaxy Tab S9 / S9+ / S9 Ultra, Google Pixel 8 / 9 Pro | Hardware Depth / ToF + Raw Depth API | 100 mm – 180 mm | **Certified Compliant** (Pixel pitch $\le 0.08 \text{ mm/px}$) |
| **Tier 2 (Industrial Tablet)** | Samsung Galaxy Tab Active4 Pro, Zebra ET40/ET45 | Software Stereoscopic Depth | 80 mm – 140 mm | **Certified Compliant** |
| **Tier 3 (Standard Mobile)** | Google Pixel 7 / 7a, Samsung Galaxy S22 / S23 | ARCore Monocular Depth | 70 mm – 120 mm | **Conditional** (Requires steady mount & high lux) |

---

## 2. Optical Sensor & Illumination Requirements

To satisfy Nyquist spatial sampling for a **0.5 mm physical defect**:
- **Ground Sampling Distance (GSD)**: Must not exceed **$0.10 \text{ mm/pixel}$** (meaning at least 5 physical sensor pixels span across the 0.5 mm defect).
- **Working Distance Limit**:
  $$Z_{\text{max}} = f_x \cdot \frac{0.5 \text{ mm}}{5 \text{ px}} = 0.1 \cdot f_x \text{ (mm)}$$
  For a camera with focal length $f_x = 1050 \text{ px}$, $Z_{\text{max}} = 105 \text{ mm}$.
- **Illumination**: Minimum **300 Lux** (diffuse ring-light or uniform shop-floor LED recommended to avoid specular highlights on polished metallic surfaces).
- **Focus Quality**: Laplacian variance $\ge 50.0$ (monitored in real time; blurred frames trigger `INSUFFICIENT_RESOLUTION`).

---

## 3. External Metrology Acquisition Support
- **External 3D Laser Scanners**: CREAFORM HandySCAN 3D, Scantech KSCAN-Magic, FARO ScanArm (point cloud import via ASCII / XYZ / PLY).
- **RGB-D External Sensors**: Intel RealSense D435i / D455, Orbbec Femto Bolt (calibrated depth streams).
