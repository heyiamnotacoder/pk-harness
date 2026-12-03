import { delimiter, join } from "node:path";
import { defineConfig } from "vitest/config";

/** Where the test setup installs the pkharness R package (see scripts/vitest-r-setup.ts). */
const rLibrary = join(import.meta.dirname, "node_modules", ".cache", "pkh-r-library");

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
    globalSetup: ["./scripts/vitest-r-setup.ts"],
    // R child processes started by tests find the freshly installed pkharness first.
    env: { R_LIBS: [rLibrary, process.env.R_LIBS].filter(Boolean).join(delimiter) },
    // Tests that start R (a few seconds to load PKNCA) need more than the default 5 s.
    testTimeout: 30_000,
  },
});
