import React from 'react';
import { GeneratedAuditReport } from '../core/report';
import { CheckCircle2, AlertTriangle, XCircle, Printer, X, Download } from 'lucide-react';

interface TwynInspectionReportModalProps {
  report: GeneratedAuditReport;
  onClose: () => void;
}

export const TwynInspectionReportModal: React.FC<TwynInspectionReportModalProps> = ({
  report,
  onClose
}) => {
  const isPass = report.summary.overallDecision === 'PASS';
  const isWarning = report.summary.overallDecision === 'WARNING';

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadJSON = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `${report.reportId}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-3xl w-full text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="p-4 md:p-5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                isPass
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  : isWarning
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                  : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
              }`}
            >
              {isPass ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : isWarning ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <XCircle className="w-6 h-6" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800 font-bold">
                  {report.reportId}
                </span>
                <span className="text-xs text-slate-400">{report.timestamp}</span>
              </div>
              <h2 className="text-base font-bold text-white mt-0.5">{report.reportTitle}</h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadJSON}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
              title="Download JSON Report"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              onClick={handlePrint}
              className="p-2 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-400 hover:bg-cyan-500/30 transition-colors"
              title="Print Inspection Certificate"
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 md:p-6 overflow-y-auto space-y-5 text-xs font-mono">
          {/* Metadata Cards */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/60">
              <span className="text-slate-400 text-[10px] uppercase">Workpiece</span>
              <p className="font-bold text-white text-xs truncate mt-0.5">{report.partName}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/60">
              <span className="text-slate-400 text-[10px] uppercase">Part ID</span>
              <p className="font-bold text-cyan-400 text-xs truncate mt-0.5">{report.partId}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/60">
              <span className="text-slate-400 text-[10px] uppercase">Overall Decision</span>
              <p
                className={`font-black text-xs mt-0.5 ${
                  isPass ? 'text-emerald-400' : isWarning ? 'text-amber-400' : 'text-rose-400'
                }`}
              >
                {report.summary.overallDecision}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/60">
              <span className="text-slate-400 text-[10px] uppercase">RMS Deviation</span>
              <p className="font-bold text-white text-xs mt-0.5">{report.summary.rmsDeviationMm} mm</p>
            </div>
          </div>

          {/* AR Inspection Snapshot (if available) */}
          {report.snapshotUrl && (
            <div className="space-y-1.5">
              <span className="text-slate-400 text-[11px] uppercase font-bold">AR Inspection Overlay Capture</span>
              <div className="rounded-xl overflow-hidden border border-slate-700 max-h-56 bg-black flex items-center justify-center">
                <img src={report.snapshotUrl} alt="Inspection Snapshot" className="max-h-56 object-contain" />
              </div>
            </div>
          )}

          {/* Checkpoints Metrology Table */}
          <div className="space-y-2">
            <span className="text-slate-400 text-[11px] uppercase font-bold">GD&T Geometric Feature Deviations</span>
            <div className="border border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-slate-950 text-[10px] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">Feature ID</th>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3">Nominal Spec</th>
                    <th className="py-2.5 px-3">Deviation</th>
                    <th className="py-2.5 px-3">Tolerance</th>
                    <th className="py-2.5 px-3">Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {report.checkpoints.map((cp) => (
                    <tr key={cp.id} className="hover:bg-slate-800/40">
                      <td className="py-2.5 px-3 font-bold text-cyan-400">{cp.id}</td>
                      <td className="py-2.5 px-3 text-slate-200">{cp.name}</td>
                      <td className="py-2.5 px-3 text-slate-300">{cp.nominalValue}</td>
                      <td
                        className={`py-2.5 px-3 font-bold ${
                          cp.status === 'PASS'
                            ? 'text-emerald-400'
                            : cp.status === 'WARNING'
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {cp.measuredDeviationMm > 0
                          ? `+${cp.measuredDeviationMm}`
                          : cp.measuredDeviationMm}{' '}
                        mm
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">±{cp.tolerancePlusMm} mm</td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            cp.status === 'PASS'
                              ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                              : cp.status === 'WARNING'
                              ? 'bg-amber-950 text-amber-400 border border-amber-800'
                              : 'bg-rose-950 text-rose-400 border border-rose-800'
                          }`}
                        >
                          {cp.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Optical Metrology Certificate Info */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
            <div>
              <span className="text-slate-500">Working Distance:</span>{' '}
              <b className="text-slate-300">{report.calibrationData.nominalWorkingDistanceMm} mm</b>
              <span className="mx-2 text-slate-600">|</span>
              <span className="text-slate-500">Resolution:</span>{' '}
              <b className="text-slate-300">{report.calibrationData.opticalResolutionMmPx} mm/px</b>
            </div>
            <div className="text-emerald-400 font-bold">{report.calibrationData.defectCertification}</div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 bg-slate-950 border-t border-slate-800 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-mono font-bold transition-colors"
          >
            Close Report
          </button>
        </div>
      </div>
    </div>
  );
};
