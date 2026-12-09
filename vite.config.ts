import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The dashboard calls the backend through /api. Start the backend on port 4000 (see backend/README.md).
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
    },
  },
})
