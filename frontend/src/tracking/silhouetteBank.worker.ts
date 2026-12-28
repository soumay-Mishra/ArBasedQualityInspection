/// <reference lib="webworker" />
/**
 * Builds the silhouette view bank (silhouetteInit.ts, ~650 views, several seconds of compute) on its own core while
 * the session loads, so the tracking worker never spends frame time on it.
 *   {type:'build', vertices, faces, target}  ->  {type:'bank', bank}   (Float32Arrays transferred)
 */
import { TrackingModel } from './modelTracker';
import { buildSilhouetteBank } from './silhouetteInit';

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type !== 'build') return;
  const bank = buildSilhouetteBank(new TrackingModel(msg.vertices, msg.faces), msg.target);
  const transfer: ArrayBuffer[] = [];
  for (const v of bank.views) transfer.push(v.desc.buffer as ArrayBuffer, v.re.buffer as ArrayBuffer, v.im.buffer as ArrayBuffer);
  (self as unknown as Worker).postMessage({ type: 'bank', bank }, transfer);
};
