import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Keep backend tests isolated from the frontend PostCSS/Tailwind config.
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
