import { defineConfig } from 'vite'

export default defineConfig({
  root: 'src/web',
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
  },
  server: {
    host: true,
    proxy: {
      '/api': 'http://127.0.0.1:4820',
      '/ingest': 'http://127.0.0.1:4820',
    },
  },
})
