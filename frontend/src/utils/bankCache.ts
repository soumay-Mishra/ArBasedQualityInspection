/**
 * Browser cache (IndexedDB) of the silhouette view bank, so only the first session of a product on a device pays the
 * bank build (several seconds on a phone); later sessions start the any-angle initialisation immediately.
 * Keyed by product, tracking-model URL, bank target and a format version: a rebuilt twin gets a new key.
 */
const DB = 'visioninspect-bank';
const STORE = 'banks';
const VERSION = 'v1';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function bankKey(productCode: string, modelUrl: string, target: number[]): string {
  return [VERSION, productCode, modelUrl, target.map((v) => v.toFixed(3)).join(',')].join('|');
}

export async function loadBank<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;                 // private mode / storage unavailable: build as usual
  }
}

/** Stores a structured clone taken synchronously, so the caller may transfer the bank's buffers right after. */
export async function saveBank(key: string, bank: unknown): Promise<void> {
  try {
    const db = await open();
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(bank, key);
  } catch (_) { /* cache is optional */ }
}
