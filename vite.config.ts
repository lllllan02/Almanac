import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// 开发：`npm run dev` 起 Vite，/api 与 /attachments 代理到本地 Almanac 服务。
// 构建：产物进 web/dist，由 server/main.ts 直接托管。
const target = process.env.LOG_PROXY ?? 'http://127.0.0.1:20000';

export default defineConfig({
  plugins: [preact()],
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target, changeOrigin: true },
      '/attachments': { target, changeOrigin: true },
    },
  },
});
