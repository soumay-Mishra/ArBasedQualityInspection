/** Twin and camera-calibration API client. The inspection workflow lives in ./arApi.ts. */
import {
  TwinManifest,
  TwinFeatureSet,
  TwinValidation,
  CalibrationRecord,
  CalibrationFrameResult,
  TWIN_PRODUCT_CODE
} from '../types';

const API_BASE = '/api/v1';

/** One entry of the twin library (GET /twin/library). */
export interface TwinSummary {
  product_code: string; name: string; status: string; triangles?: number;
  source: { file?: string | null; format?: string; units?: string; size_mm?: number[] };
  bbox_mm: { min: number[]; max: number[]; size?: number[] };
  urls: Record<string, string>;
}

/** Result of building a twin: the twin and its published inspection project. */
export interface TwinCreated { twin: TwinSummary; project: { uid: string; name: string; product_code: string } }

async function asJson<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) {
    let detail = await res.text();
    try { detail = JSON.parse(detail).detail ?? detail; } catch (_) { /* plain text */ }
    throw new Error(`${what} (${res.status}): ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`);
  }
  return (await res.json()) as T;
}

export const api = {
  async listTwins(): Promise<TwinSummary[]> {
    return asJson(await fetch(`${API_BASE}/twin/library`), 'Twin library unavailable');
  },

  /** Build a twin from a CAD file: 3D (STEP/IGES/STL/OBJ/GLB/PLY) or a 2D DXF profile (extrude / revolve). */
  async uploadCad(file: File, o: { name: string; units: string; dxfMode: 'extrude' | 'revolve'; thicknessMm: number; tolerancemm?: number }): Promise<TwinCreated> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('name', o.name);
    fd.append('units', o.units);
    fd.append('dxf_mode', o.dxfMode);
    fd.append('thickness_mm', String(o.thicknessMm));
    if (o.tolerancemm) fd.append('tolerance_mm', String(o.tolerancemm));
    return asJson(await fetch(`${API_BASE}/twin/upload`, { method: 'POST', body: fd }), 'CAD import failed');
  },

  /** Parametric box twin (book, carton): size of the real object in mm. */
  async createBox(name: string, lengthMm: number, heightMm: number, depthMm: number): Promise<TwinCreated> {
    return asJson(await fetch(`${API_BASE}/twin/box`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, length_mm: lengthMm, height_mm: heightMm, depth_mm: depthMm }) }), 'Box twin failed');
  },

  async getTwinManifest(productCode: string = TWIN_PRODUCT_CODE): Promise<TwinManifest> {
    const res = await fetch(`${API_BASE}/twin/manifest?product_code=${encodeURIComponent(productCode)}`);
    if (!res.ok) throw new Error(`Digital twin manifest unavailable (${res.status}): ${await res.text()}`);
    return await res.json();
  },

  async getTwinFeatures(productCode: string = TWIN_PRODUCT_CODE): Promise<TwinFeatureSet> {
    const res = await fetch(`${API_BASE}/twin/features?product_code=${encodeURIComponent(productCode)}`);
    if (!res.ok) throw new Error(`Digital twin features unavailable (${res.status}): ${await res.text()}`);
    return await res.json();
  },

  async getTwinValidation(productCode: string = TWIN_PRODUCT_CODE): Promise<TwinValidation> {
    const res = await fetch(`${API_BASE}/twin/validation?product_code=${encodeURIComponent(productCode)}`);
    if (!res.ok) throw new Error(`Twin validation report unavailable (${res.status})`);
    return await res.json();
  },

  async getCalibration(deviceKey: string): Promise<CalibrationRecord | null> {
    const res = await fetch(`${API_BASE}/calibration/lookup/${encodeURIComponent(deviceKey)}`);
    if (!res.ok) throw new Error(`Calibration lookup failed (${res.status})`);
    const r = await res.json();
    return r.found ? (r as CalibrationRecord) : null;
  },

  async createCalibrationSession(deviceKey: string, width: number, height: number): Promise<{ session_id: string }> {
    const fd = new FormData();
    fd.append('device_key', deviceKey);
    fd.append('image_width', String(width));
    fd.append('image_height', String(height));
    const res = await fetch(`${API_BASE}/calibration/sessions`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error(`Calibration session failed (${res.status}): ${await res.text()}`);
    return await res.json();
  },

  async addCalibrationFrame(sessionId: string, frame: Blob): Promise<CalibrationFrameResult> {
    const fd = new FormData();
    fd.append('file', frame, 'view.png');
    const res = await fetch(`${API_BASE}/calibration/sessions/${encodeURIComponent(sessionId)}/frames`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error(`Calibration frame rejected (${res.status}): ${await res.text()}`);
    return await res.json();
  },

  async solveCalibration(sessionId: string): Promise<CalibrationRecord> {
    const res = await fetch(`${API_BASE}/calibration/sessions/${encodeURIComponent(sessionId)}/solve`, { method: 'POST' });
    if (!res.ok) throw new Error(`Calibration solve failed (${res.status}): ${await res.text()}`);
    return await res.json();
  },
};
