import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: {
    // Chunk Three.js (~570 kB, ~145 kB gzip) hanya dimuat lazy di layar loading/login.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('src/forms/layouts')) return 'form-layouts'
          if (id.includes('node_modules/@supabase')) return 'supabase'
          if (id.includes('node_modules/motion') || id.includes('node_modules/animejs')) return 'motion'
          if (id.includes('node_modules/react')) return 'react'
        },
      },
    },
  },
})
