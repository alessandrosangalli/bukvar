/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// O GitHub Pages serve o app em /<repo>/; o workflow de deploy define BASE_PATH.
const base = process.env.BASE_PATH ?? '/'

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Leitor de russo',
        short_name: 'Leitor',
        description: 'PDFs em russo com palavras clicáveis, dicionário e flashcards.',
        lang: 'pt-BR',
        display: 'standalone',
        background_color: '#f4f2ee',
        theme_color: '#b4441f',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'],
        globIgnores: ['dict/**', 'pdfjs/**'],
        maximumFileSizeToCacheInBytes: 5_000_000,
        navigateFallbackDenylist: [/^\/__/],
        // o dicionário e os arquivos do PDF.js são guardados conforme o uso
        runtimeCaching: [
          { urlPattern: /\/dict\/.*\.json$/, handler: 'CacheFirst', options: { cacheName: 'dict-v1', expiration: { maxEntries: 1100 } } },
          { urlPattern: /\/pdfjs\//, handler: 'CacheFirst', options: { cacheName: 'pdfjs' } },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
})
