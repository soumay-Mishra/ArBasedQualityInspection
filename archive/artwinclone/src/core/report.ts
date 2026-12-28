import { BaseCADModel, BaseReportGenerator, GDandTCheckpoint } from './base';
import { InspectionSummary } from './metrology';

export interface GeneratedAuditReport {
  reportId: string;
  reportTitle: string;
  partName: string;
  partId: string;
  category: string;
  operatorName: string;
  systemVersion: string;
  timestamp: string;
  summary: InspectionSummary;
  checkpoints: GDandTCheckpoint[];
  calibrationData: {
    nominalWorkingDistanceMm: number;
    opticalResolutionMmPx: number;
    defectCertification: string;
  };
  snapshotUrl?: string;
}

/**
 * Visometry Twyn ISO-Compliant Metrology Audit Report Generator
 */
export class TwynAuditReportGenerator extends BaseReportGenerator {
  public generateReport(
    model: BaseCADModel,
    checkpoints: GDandTCheckpoint[],
    snapshotDataUrl?: string
  ): GeneratedAuditReport {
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
    const overallDecision = failed > 0 ? 'FAIL' : warning > 0 ? 'WARNING' : 'PASS';

    return {
      reportId: `TWYN-REP-${Date.now().toString().slice(-6)}`,
      reportTitle: 'Augmented Reality Optical Metrology Quality Report',
      partName: model.modelName,
      partId: model.modelId,
      category: model.category,
      operatorName: 'Lead Metrologist / Quality Inspector',
      systemVersion: 'Visometry Twyn AR Engine v2.4-PRO',
      timestamp: new Date().toLocaleString(),
      summary: {
        overallDecision,
        totalCheckpoints: checkpoints.length,
        passedCheckpoints: passed,
        warningCheckpoints: warning,
        failedCheckpoints: failed,
        rmsDeviationMm: parseFloat(rms.toFixed(3)),
        maxDeviationMm: parseFloat(maxDev.toFixed(3)),
        inspectionTimestamp: new Date().toISOString()
      },
      checkpoints,
      calibrationData: {
        nominalWorkingDistanceMm: 116,
        opticalResolutionMmPx: 0.285,
        defectCertification: 'ISO 10360-8 Optical CMM Verified'
      },
      snapshotUrl: snapshotDataUrl
    };
  }
}
