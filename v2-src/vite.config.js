import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

function fieldPrecachePlugin() {
  return {
    name: 'cpa-field-precache-manifest',
    closeBundle() {
      const outDir = resolve(__dirname, '../v2');
      const fieldHtmlPath = resolve(outDir, 'field/index.html');
      if (!fs.existsSync(fieldHtmlPath)) return;

      const html = fs.readFileSync(fieldHtmlPath, 'utf8');
      const urlSet = new Set([
        './field/',
        './field/index.html',
        './field/manifest.webmanifest',
        './field/icon.svg',
        './field/icon-192.png',
        './field/icon-512.png'
      ]);

      const refRe = /(?:src|href)=["']([^"'?#]+)["']/gi;
      let match;
      while ((match = refRe.exec(html))) {
        const raw = match[1].trim();
        if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) continue;
        if (raw.startsWith('../assets/')) {
          urlSet.add(`./assets/${raw.slice('../assets/'.length)}`);
        } else if (raw.startsWith('./')) {
          urlSet.add(`./field/${raw.slice(2)}`);
        }
      }

      const urls = Array.from(urlSet).sort();
      const hash = crypto.createHash('sha256').update(urls.join('\n')).digest('hex').slice(0, 10);
      const manifestPath = resolve(outDir, 'field/precache.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ version: `v-${hash}`, urls }, null, 2) + '\n',
        'utf8'
      );
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [fieldPrecachePlugin()],
  build: {
    outDir: '../v2',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        field: resolve(__dirname, 'field/index.html')
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/@supabase/')) return 'vendor-supabase';
          if (id.includes('node_modules/')) return 'vendor';
          if (id.includes('/src/ui/coachingHub.js') || id.includes('/src/ui/matchExplorerPanel.js')) {
            return 'coach-portal';
          }
        }
      }
    }
  },
  server: {
    port: 5173
  }
});
