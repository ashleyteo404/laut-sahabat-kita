import { defineConfig } from 'vitest/config'

// Unit tests for pure logic (rules, parsing, translation). They run in Node with no database or
// browser. Add @vitejs/plugin-react and jsdom here when component tests are introduced.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
