// The silhouette bank built on the server (backend/app/twin/silhouette_bank.py) must match the one the app builds
// (silhouetteInit.ts), so phones can download it instead of building it. Checked for every twin in the library.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel } from './modelTracker';
import { SilhouetteBank, buildSilhouetteBank } from './silhouetteInit';
import { parseServerBank } from './serverBank';

const ROOT = resolve(__dirname, '../../../backend/storage/twins');
const twins = readdirSync(ROOT).filter((d) => existsSync(`${ROOT}/${d}/silhouette_bank.json`));

describe('server-built silhouette bank', () => {
  for (const code of twins) {
    it(`${code}: matches the app's own bank`, () => {
      const header = JSON.parse(readFileSync(`${ROOT}/${code}/silhouette_bank.json`, 'utf-8'));
      const bin = readFileSync(`${ROOT}/${code}/silhouette_bank.bin`);
      const server: SilhouetteBank = parseServerBank(header, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
      const tm = JSON.parse(readFileSync(`${ROOT}/${code}/tracking_model.json`, 'utf-8'));
      const sil = tm.silhouette || tm;
      const local = buildSilhouetteBank(new TrackingModel(sil.vertices, sil.faces), header.target);
      expect(server.views.length).toBe(local.views.length);
      expect(Math.abs(server.d0 - local.d0)).toBeLessThan(1e-6);
      let minCos = 1, maxArea = 0, maxOff = 0, sumArea = 0;
      const coss: number[] = [], areas: number[] = [], offs: number[] = [];
      for (let i = 0; i < local.views.length; i++) {
        const a = local.views[i], b = server.views[i];
        expect([b.az, b.el]).toEqual([a.az, a.el]);
        let dot = 0;
        for (let k = 0; k < a.desc.length; k++) dot += a.desc[k] * b.desc[k];
        minCos = Math.min(minCos, dot); coss.push(dot);
        maxArea = Math.max(maxArea, Math.abs(b.area / a.area - 1));
        sumArea += Math.abs(b.area / a.area - 1); areas.push(Math.abs(b.area / a.area - 1));
        maxOff = Math.max(maxOff, Math.hypot(b.offU - a.offU, b.offV - a.offV)); offs.push(Math.hypot(b.offU - a.offU, b.offV - a.offV));
      }
      console.log(`${code}: ${local.views.length} views, min descriptor cosine ${minCos.toFixed(4)}, area diff mean ${(100 * sumArea / local.views.length).toFixed(2)} % / max ${(100 * maxArea).toFixed(2)} %, max centroid diff ${maxOff.toFixed(2)} px`);
      // long / flat parts (coach, sleeper, railpad) have edge-on views only a few pixels thick, where the two
      // rasterisers' pixel-boundary rules differ: the typical view must match closely (95th percentile), every view
      // reasonably (minimum); locking with the server bank is verified in allTwins.test.ts
      coss.sort((x, y) => x - y); areas.sort((x, y) => x - y);
      expect(coss[Math.floor(0.05 * coss.length)]).toBeGreaterThan(0.98);
      expect(minCos).toBeGreaterThan(0.9);
      // area sets the initial depth guess (depth ~ sqrt(area)): 2 % area = 1 % depth, refined by the tracker in the
      // same frame; large railway models differ systematically by 1-2 % (rasteriser rules), small parts < 1 %
      expect(areas[Math.floor(0.5 * areas.length)]).toBeLessThan(0.025);
      expect(sumArea / local.views.length).toBeLessThan(0.025);
      expect(maxArea).toBeLessThan(0.1);
      // centroid (initial position guess, refined by the tracker): < 1 px typically, < 3 px on edge-on thin views
      offs.sort((x, y) => x - y);
      expect(offs[Math.floor(0.95 * offs.length)]).toBeLessThan(1.0);
      expect(maxOff).toBeLessThan(3.0);
    }, 300_000);
  }
});
