import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

const localCertDir = process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'VisionInspect', 'dev-certs')
  : '';
const localCertPath = localCertDir ? path.join(localCertDir, 'server-cert.pem') : '';
const localKeyPath = localCertDir ? path.join(localCertDir, 'server-key.pem') : '';
const useLocalCert = localCertPath && localKeyPath && fs.existsSync(localCertPath) && fs.existsSync(localKeyPath);
const certPath = useLocalCert ? localCertPath : path.resolve(__dirname, 'cert.pem');
const keyPath = useLocalCert ? localKeyPath : path.resolve(__dirname, 'key.pem');
const hasHttps = fs.existsSync(certPath) && fs.existsSync(keyPath);

// The Android app (public/VisionInspectAR.apk) must be sent as an Android package with a .apk file name: as a
// generic / zip type the phone saves it as a .zip and cannot install it.
const apkDownload = {
  name: 'apk-download',
  configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: { setHeader: (k: string, v: string) => void }, next: () => void) => void) => void } }) {
    server.middlewares.use((req, res, next) => {
      if (req.url && /\.apk(\?|$)/i.test(req.url)) {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', 'attachment; filename="VisionInspectAR.apk"');
      }
      next();
    });
  }
};

export default defineConfig({
  plugins: [react(), apkDownload],
  server: {
    host: '0.0.0.0',
    port: 3000,
    https: hasHttps
      ? {
          key: fs.readFileSync(keyPath),
          cert: fs.readFileSync(certPath)
        }
      : undefined,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.BACKEND_PORT || 8000}`,
        changeOrigin: true,
        secure: false
      },
      // digital twin assets (twin.glb, edges.json, ...) and inspection evidence are served by the backend
      '/storage': {
        target: `http://127.0.0.1:${process.env.BACKEND_PORT || 8000}`,
        changeOrigin: true,
        secure: false
      }
    }
  }
});
