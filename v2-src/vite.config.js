import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: '../v2',
    emptyOutDir: true
  },
  server: {
    port: 5173
  }
});
