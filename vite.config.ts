import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
  },
  build: {
    target: 'chrome105',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|zustand)[\\/]/.test(id)) return 'react-vendor';
          if (/[\\/]node_modules[\\/](markdown-it|dompurify)[\\/]/.test(id)) return 'markdown-vendor';
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) return 'icons-vendor';
          // Keep modal-only starter packs out of the eagerly imported source catalog.
          if (/[\\/]src[\\/]data[\\/]starter-packs\.ts$/.test(id)) return 'starter-packs';
          if (/[\\/]src[\\/]data[\\/]/.test(id)) return 'study-data';
        },
      },
    },
  },
});
