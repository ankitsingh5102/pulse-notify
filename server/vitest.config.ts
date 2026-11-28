import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false, // tests share one Mongo database and Redis
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
