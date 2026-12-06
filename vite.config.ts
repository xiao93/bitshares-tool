import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  define: {
    global: 'globalThis',
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      buffer: fileURLToPath(new URL('./node_modules/buffer/index.js', import.meta.url)),
      assert: fileURLToPath(new URL('./node_modules/assert/build/assert.js', import.meta.url)),
      events: fileURLToPath(new URL('./node_modules/events/events.js', import.meta.url)),
      stream: fileURLToPath(new URL('./node_modules/stream-browserify/index.js', import.meta.url)),
      process: fileURLToPath(new URL('./node_modules/process/browser.js', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 47321,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 47321,
    strictPort: true,
  },
})
