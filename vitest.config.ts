import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Resolve workspace packages to their TypeScript source, not dist/.
    conditions: ["@pkh/source"],
  },
  ssr: {
    resolve: {
      conditions: ["@pkh/source"],
    },
  },
  test: {
    include: ["packages/*/src/**/*.test.ts", "packages/*/tests/**/*.test.ts"],
  },
});
