import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` makes the built files load from disk inside Electron.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
} as any);
