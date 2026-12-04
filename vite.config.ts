import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.STLS_BASE ?? './';
const isSingle = !!process.env.STLS_NO_PWA;

// `base` kan sättas via env vid publicering (t.ex. GitHub Pages: /swedish-truck-load-simulator/).
export default defineConfig({
  base,
  plugins: [
    react(),
    // STLS_NO_PWA=1: bygge utan service worker (t.ex. för inbäddad enfilsversion / Windows-app)
    isSingle ? null : VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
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
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,json}'],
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
    // Enfilsbygget (STLS_NO_PWA) måste ha all kod i en fil; webb-/PWA-bygget delas upp i cachevänliga chunkar.
    rolldownOptions: {
      output: isSingle
        ? { codeSplitting: false }
        : {
            codeSplitting: {
              groups: [
                { name: 'three-vendor', test: /node_modules[\\/](three|postprocessing|n8ao)[\\/]/ },
                { name: 'react-vendor', test: /node_modules[\\/](react|react-dom)[\\/]/ },
                { name: 'sim-core', test: /src[\\/](physics|regulations|vehicles|cargo)[\\/]/ },
              ],
            },
          },
    },
    chunkSizeWarningLimit: isSingle ? 2500 : 1200,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
