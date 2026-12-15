import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const API = `http://127.0.0.1:${process.env.PORT || 3210}`

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: API, changeOrigin: true },
      '/yjs': { target: API.replace('http', 'ws'), ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 4000 },
})
