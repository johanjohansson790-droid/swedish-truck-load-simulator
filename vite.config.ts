/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.STLS_BASE ?? './';

// `base` kan sättas via env vid publicering (t.ex. GitHub Pages: /swedish-truck-load-simulator/).
export default defineConfig({
  base,
  plugins: [
    react(),
    // STLS_NO_PWA=1: bygge utan service worker (t.ex. för inbäddad enfilsversion)
    process.env.STLS_NO_PWA ? null : VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Swedish Truck Load Simulator',
        short_name: 'Lastsimulator',
        description: 'Lastplanering och axeltrycksberäkning för svenska tunga fordon',
        lang: 'sv',
        start_url: base,
        scope: base,
        theme_color: '#0d1117',
        background_color: '#0d1117',
        display: 'standalone',
        orientation: 'any',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,json}'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  server: {
    watch: {
      ignored: ['**/desktop/release/**', '**/desktop/app/**', '**/dist-single/**', '**/dist-single-build/**'],
    },
  },
  build: {
    // Enfilsbygget (STLS_NO_PWA) måste ha all kod i en fil – även det lata 3D-läget.
    rollupOptions: { output: { inlineDynamicImports: !!process.env.STLS_NO_PWA } },
    chunkSizeWarningLimit: 1800,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
