import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    babel({ presets: [reactCompilerPreset()] })
  ],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // stats service — strips the /stats prefix, so /stats/v1/... → https://localhost:7001/v1/...
      '/stats': {
        target: 'https://localhost:7001',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/stats/, ''),
      },
      '/v1': {
        target: 'https://localhost:7000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})