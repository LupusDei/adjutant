import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    setupFiles: ["tests/setup/isolate-home.ts"],
    testTimeout: 30000,
    hookTimeout: 15000,
    pool: "forks",
  },
});
