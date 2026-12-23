import { defineConfig } from 'vite'

export default defineConfig({
  root: 'src/web',
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
  },
  server: {
    // 이 컴퓨터에서만 연다. LAN에서 봐야 하면 `npm run dev:web -- --host`로 명시적으로 연다.
    // xfwd: 서버가 프록시를 거친 요청을 localhost 요청으로 오인하지 않게 X-Forwarded-*를 붙인다
    proxy: {
      '/api': { target: 'http://127.0.0.1:4820', xfwd: true },
      '/ingest': { target: 'http://127.0.0.1:4820', xfwd: true },
    },
  },
})
