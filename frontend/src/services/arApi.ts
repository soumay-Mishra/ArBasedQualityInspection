/** Client for the AR inspection workflow API (/api/v1/ar). Errors are thrown with the server's detail. */
import { ARPointRec, ARProject, ARSessionRec, ARStep, ARViewpoint, Classification, KeyframeResponse } from '../types';

const BASE = '/api/v1/ar';

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init);
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail ?? detail; } catch (_) { /* not json */ }
    throw new Error(typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
  return (await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});

export interface PointInput {
  title?: string;
  part_reference?: string | null;
  notes?: string | null;
  classification?: Classification;
  deviation_characteristic?: string | null;
  deviation_xyz_mm?: (number | null)[] | null;
  anchor_mm?: [number, number, number] | null;
  normal?: [number, number, number] | null;
  step_index?: number | null;
}

export interface EdgeDeviation {
  actual_mm: number | null;               // + = real edge outside the CAD outline (material excess)
  expanded_uncertainty_u_mm: number | null;
  stations: number;
  reason?: string;
  probe: { twin_edge_px: number[]; real_edge_px: number[]; direction_px: number[]; mm_per_px: number } | null;
}

export const arApi = {
  listProjects: () => call<ARProject[]>('/projects'),
  getProject: (uid: string) => call<ARProject>(`/projects/${uid}`),
  updateProject: (uid: string, body: Partial<{ name: string; description: string; part_class: string; initial_viewpoint: ARViewpoint; matching_threshold: number; overlay_color: string }>) =>
    call<ARProject>(`/projects/${uid}`, json('PUT', body)),
  replaceSteps: (uid: string, steps: ARStep[]) =>
    call<ARProject>(`/projects/${uid}/steps`, json('PUT', steps.map((s) => ({ name: s.name, description: s.description, feature_refs: s.feature_refs })))),
  publish: (uid: string) => call<ARProject>(`/projects/${uid}/publish`, { method: 'POST' }),

  listSessions: (projectUid: string) => call<ARSessionRec[]>(`/projects/${projectUid}/sessions`),
  startSession: (projectUid: string, body: { name?: string; author?: string; inspector?: string; calibration_key?: string | null; metrology_grade: 'CALIBRATED' | 'SCREENING' }) =>
    call<ARSessionRec>(`/projects/${projectUid}/sessions`, json('POST', body)),
  getSession: (uid: string) => call<ARSessionRec>(`/sessions/${uid}`),
  deleteSession: (uid: string) => call<{ deleted: string[] }>(`/sessions/${uid}`, { method: 'DELETE' }),
  deleteSessions: (projectUid: string, status: 'FINISHED' | 'ALL' = 'FINISHED') =>
    call<{ deleted: string[] }>(`/projects/${projectUid}/sessions?status=${status}`, { method: 'DELETE' }),
  resume: (uid: string) => call<ARSessionRec>(`/sessions/${uid}/resume`, { method: 'POST' }),
  leave: (uid: string, continueLater: boolean, name?: string) =>
    call<ARSessionRec>(`/sessions/${uid}/leave`, json('POST', { continue_later: continueLater, name })),
  step: (uid: string, currentStep: number, markDone?: number) =>
    call<ARSessionRec>(`/sessions/${uid}/step`, json('POST', { current_step: currentStep, mark_done: markDone })),

  createPoint: (sessionUid: string, body: PointInput) => call<ARPointRec>(`/sessions/${sessionUid}/points`, json('POST', body)),
  updatePoint: (uid: string, body: PointInput) => call<ARPointRec>(`/points/${uid}`, json('PUT', body)),
  deletePoint: (uid: string) => call<{ deleted: string }>(`/points/${uid}`, { method: 'DELETE' }),
  addCapture: (pointUid: string, merged: Blob, sketch: Blob | null, composite: Blob | null, notes: string, pose?: number[][]) => {
    const fd = new FormData();
    fd.append('merged', merged, 'merged.png');
    if (sketch) fd.append('sketch', sketch, 'sketch.png');
    if (composite) fd.append('composite', composite, 'composite.png');
    fd.append('notes', notes);
    if (pose) fd.append('pose_json', JSON.stringify(pose));
    return call<ARPointRec>(`/points/${pointUid}/captures`, { method: 'POST', body: fd });
  },
  /** Field diagnostics: one raw tracker frame (PNG + uint16 depth mm + meta) for offline replay. */
  addDiagFrame: (sessionUid: string, image: Blob, meta: object, depth: Uint16Array | null) => {
    const fd = new FormData();
    fd.append('image', image, 'frame.png');
    fd.append('meta_json', JSON.stringify(meta));
    if (depth) fd.append('depth', new Blob([depth.buffer as ArrayBuffer]), 'depth.u16');
    return call<{ saved: boolean; frames: number }>(`/sessions/${sessionUid}/diag`, { method: 'POST', body: fd });
  },
  deleteCapture: (uid: string) => call<{ deleted: string }>(`/captures/${uid}`, { method: 'DELETE' }),

  addKeyframe: (sessionUid: string, image: Blob, pose: number[][], K: { fx: number; fy: number; cx: number; cy: number; width: number; height: number }, quality: object, captureId?: string) => {
    const fd = new FormData();
    fd.append('image', image, 'keyframe.png');
    fd.append('pose_json', JSON.stringify(pose));
    fd.append('intrinsics_json', JSON.stringify(K));
    fd.append('quality_json', JSON.stringify(quality));
    fd.append('capture_id', captureId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`));
    return call<KeyframeResponse>(`/sessions/${sessionUid}/keyframes`, { method: 'POST', body: fd });
  },

  /** Measurement Tool, real-edge mode: real edge vs twin edge at a tapped twin point (nothing is stored). */
  edgeDeviation: (sessionUid: string, image: Blob, pose: number[][], K: { fx: number; fy: number; cx: number; cy: number; width: number; height: number },
                  point: number[], normal: number[], quality: object) => {
    const fd = new FormData();
    fd.append('image', image, 'frame.png');
    fd.append('pose_json', JSON.stringify(pose));
    fd.append('intrinsics_json', JSON.stringify(K));
    fd.append('point_json', JSON.stringify(point));
    fd.append('normal_json', JSON.stringify(normal));
    fd.append('quality_json', JSON.stringify(quality));
    return call<EdgeDeviation>(`/sessions/${sessionUid}/edge-deviation`, { method: 'POST', body: fd });
  },

  uploadRecording: (sessionUid: string, video: Blob, filename: string) => {
    const fd = new FormData();
    fd.append('video', video, filename);
    return call<{ uid: string; url: string; size_bytes: number; mime_type: string }>(`/sessions/${sessionUid}/recordings`, { method: 'POST', body: fd });
  },

  reportUrl: (sessionUid: string, fmt: 'pdf' | 'xlsx' | 'csv', detailed = true, nokOnly = false) =>
    `${BASE}/sessions/${sessionUid}/report.${fmt}?detailed=${detailed}&nok_only=${nokOnly}`
};
