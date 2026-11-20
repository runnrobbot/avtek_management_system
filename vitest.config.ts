import { defineConfig } from 'vitest/config'
import path from 'node:path'

// Test tidak memuat plugin Tailwind/React; SQL migration diuji pada PGlite (PostgreSQL WASM).
export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 60000, hookTimeout: 120000 },
})
