import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Keep backend tests isolated from the frontend PostCSS/Tailwind config.
  // The cloud session-store tests replace the native Capacitor bridge with a
  // deterministic mock; production builds still use the real Capacitor bridge.
  resolve: {
    alias: {
      '@capacitor/core': fileURLToPath(
        new URL('./test/mocks/capacitor-core.ts', import.meta.url)
      )
    }
  },
  css: {
    postcss: {
      plugins: []
    }
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    clearMocks: true,
    restoreMocks: true
  }
})
