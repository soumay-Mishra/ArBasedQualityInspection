import { defineConfig } from '../frontend/node_modules/vite/dist/node/index.js';
import react from '../frontend/node_modules/@vitejs/plugin-react/dist/index.js';
import fs from 'fs';
import path from 'path';

// Check for SSL certificates in parent directory
const parentCertPath = path.resolve(__dirname, '../frontend/cert.pem');
const parentKeyPath = path.resolve(__dirname, '../frontend/key.pem');
const hasHttps = fs.existsSync(parentCertPath) && fs.existsSync(parentKeyPath);

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3050,
    https: hasHttps
      ? {
          key: fs.readFileSync(parentKeyPath),
          cert: fs.readFileSync(parentCertPath)
        }
      : undefined
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'three': path.resolve(__dirname, '../frontend/node_modules/three'),
      'lucide-react': path.resolve(__dirname, '../frontend/node_modules/lucide-react'),
      'react': path.resolve(__dirname, '../frontend/node_modules/react'),
      'react-dom': path.resolve(__dirname, '../frontend/node_modules/react-dom')
    }
  }
});
