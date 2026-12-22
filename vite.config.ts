import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Several tests run whole races: a busy CI machine needs more than the default 5 s.
  test: { testTimeout: 20_000 },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['pwa-icon.svg', 'apple-touch-icon.svg'],
      manifest: {
        name: 'APEX 26 — Simulador de Estrategia F1',
        short_name: 'APEX 26 F1',
        description:
          'Simulador táctico de estrategia de Fórmula 1 con reglamento 2026, motor Monte Carlo, vista 3D/2D y modo 100% offline.',
        theme_color: '#0b0e14',
        background_color: '#0b0e14',
        display: 'standalone',
        orientation: 'any',
        lang: 'es',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: 'pwa-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /\.(?:glb|webp|jpg|jpeg|hdr)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'apex26-3d-assets-v4',
              expiration: {
                maxEntries: 40,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three') || id.includes('@react-three')) {
            return 'three-vendor';
          }
          if (id.includes('@theatre/core')) {
            return 'theatre-core';
          }
          if (id.includes('uplot')) {
            return 'telemetry-uplot';
          }
          if (id.includes('dexie')) {
            return 'storage-dexie';
          }
        },
      },
    },
  },
});
