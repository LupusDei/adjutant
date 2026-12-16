import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["tests/setup/isolate-home.ts", "tests/setup/listen-on-loopback.ts"],
    include: ["tests/acceptance/**/*.acceptance.test.ts"],
    testTimeout: 30000, // acceptance tests may be slower
  },
});
