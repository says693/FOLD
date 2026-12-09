import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Injects this build's id and JS/CSS chunk list into dist/sw.js so the service worker
 * precaches every lazily loaded screen (true offline use) and is byte-different per deploy.
 */
function serviceWorkerManifest(): Plugin {
  let outDir = 'dist';
  return {
    name: 'fold-sw-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // Read the bundle at write time: Vite prunes CSS-only JS stubs after generateBundle.
    writeBundle(_options, bundle) {
      const assets = Object.keys(bundle)
        .filter((file) => /\.(?:js|css)$/.test(file))
        .map((file) => `/${file}`)
        .sort();
      const swPath = path.join(outDir, 'sw.js');
      const source = readFileSync(swPath, 'utf8');
      const hash = createHash('sha256').update(assets.join('\n'));
      for (const shellFile of ['index.html', 'manifest.webmanifest', 'icon.svg']) {
        const full = path.join(outDir, shellFile);
        if (existsSync(full)) hash.update('\n').update(readFileSync(full));
      }
      const buildId = hash.digest('hex').slice(0, 12);
      const next = source
        .replace("const BUILD_ID = 'dev';", `const BUILD_ID = '${buildId}';`)
        .replace('const PRECACHE_ASSETS = [];', `const PRECACHE_ASSETS = ${JSON.stringify(assets)};`);
      if (next === source || !next.includes(buildId) || assets.length === 0) {
        throw new Error('fold-sw-manifest: placeholders not found in dist/sw.js');
      }
      writeFileSync(swPath, next);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerManifest()],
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
