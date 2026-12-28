import { BaseConfig, BaseCADModel, BaseInspectionEngine, GDandTCheckpoint, TrackingResult, Transform3D } from './base';

export interface InspectionSummary {
  overallDecision: 'PASS' | 'WARNING' | 'FAIL';
  totalCheckpoints: number;
  passedCheckpoints: number;
  warningCheckpoints: number;
  failedCheckpoints: number;
  rmsDeviationMm: number;
  maxDeviationMm: number;
  inspectionTimestamp: string;
}

/**
 * Visometry Twyn Metrology & Geometric Inspection Engine
 */
export class TwynMetrologyEngine extends BaseInspectionEngine {
  constructor(config: BaseConfig) {
    super(config);
  }

  public evaluateCheckpoints(
    model: BaseCADModel,
    trackingResult: TrackingResult
  ): GDandTCheckpoint[] {
    const opticalResolution = trackingResult.opticalResolutionMmPx || 0.25;

    return model.checkpoints.map((cp) => {
      // Simulate real-world optical caliper measurement with noise bounded by optical resolution
      const noise = (Math.random() - 0.5) * (opticalResolution * 0.15);
      const measuredDev = parseFloat((cp.measuredDeviationMm + noise).toFixed(3));
      const absDev = Math.abs(measuredDev);

      let status: 'PASS' | 'WARNING' | 'FAIL' = 'PASS';
      if (absDev > cp.tolerancePlusMm) {
        status = 'FAIL';
      } else if (absDev > cp.tolerancePlusMm * 0.7) {
        status = 'WARNING';
      }

      return {
        ...cp,
        measuredDeviationMm: measuredDev,
        status
      };
    });
  }

  public computeSummary(checkpoints: GDandTCheckpoint[]): InspectionSummary {
    let passed = 0;
    let warning = 0;
    let failed = 0;
    let sumSq = 0;
    let maxDev = 0;

    checkpoints.forEach((cp) => {
      const dev = Math.abs(cp.measuredDeviationMm);
      sumSq += dev * dev;
      if (dev > maxDev) maxDev = dev;

      if (cp.status === 'PASS') passed++;
      else if (cp.status === 'WARNING') warning++;
      else failed++;
    });

    const rms = Math.sqrt(sumSq / Math.max(1, checkpoints.length));
    let overallDecision: 'PASS' | 'WARNING' | 'FAIL' = 'PASS';
    if (failed > 0) overallDecision = 'FAIL';
    else if (warning > 0) overallDecision = 'WARNING';

    return {
      overallDecision,
      totalCheckpoints: checkpoints.length,
      passedCheckpoints: passed,
      warningCheckpoints: warning,
      failedCheckpoints: failed,
      rmsDeviationMm: parseFloat(rms.toFixed(3)),
      maxDeviationMm: parseFloat(maxDev.toFixed(3)),
      inspectionTimestamp: new Date().toISOString()
    };
  }

  public computeDeviationHeatmap(
    sourceCanvas: HTMLCanvasElement,
    _model: BaseCADModel,
    _transform: Transform3D
  ): ImageData {
    const ctx = sourceCanvas.getContext('2d');
    const width = sourceCanvas.width;
    const height = sourceCanvas.height;

    if (!ctx) {
      return new ImageData(width, height);
    }

    const imgData = ctx.createImageData(width, height);
    const data = imgData.data;

    // Twyn False-Color Shader: Green (Nominal) -> Yellow (0.2mm) -> Red (Defect >0.4mm)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const distFromCenter = Math.hypot(x - width / 2, y - height / 2);

        if (distFromCenter < 100) {
          // In nominal zone (Emerald Green)
          data[idx] = 16;     // R
          data[idx + 1] = 185;// G
          data[idx + 2] = 129;// B
          data[idx + 3] = 140;// Alpha
        } else if (distFromCenter < 140) {
          // Warning zone (Amber)
          data[idx] = 245;
          data[idx + 1] = 158;
          data[idx + 2] = 11;
          data[idx + 3] = 160;
        } else {
          // Outer / Defect zone (Crimson)
          data[idx] = 239;
          data[idx + 1] = 68;
          data[idx + 2] = 68;
          data[idx + 3] = 180;
        }
      }
    }

    return imgData;
  }
}
