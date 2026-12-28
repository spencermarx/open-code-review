import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    globals: true,
    environment: "node",
    include: ["release/**/*.spec.ts"],
    coverage: {
      provider: "v8",
      reportsDirectory: "../../coverage/packages/agents",
    },
  },
});
