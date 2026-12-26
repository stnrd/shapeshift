import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Real git, WebSockets, esbuild and a type check per test: slower than unit tests.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
