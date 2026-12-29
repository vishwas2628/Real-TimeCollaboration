import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.resolve(__dirname, 'src/client');
const clientTestsGlob = path.resolve(__dirname, 'tests/client/**/*.test.{js,jsx}');
const testSetupFile = path.resolve(__dirname, 'tests/client/setup.js');

export default defineConfig({
  root: clientRoot,
  cacheDir: path.resolve(__dirname, 'node_modules/.vite'),
  envDir: __dirname,
  envPrefix: 'VITE_',
  plugins: [react()],
  publicDir: path.resolve(clientRoot, 'public'),
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: [testSetupFile],
    include: [clientTestsGlob],
  },
});
