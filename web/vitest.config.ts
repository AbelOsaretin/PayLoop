import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  // tsconfig keeps JSX as "preserve" for Next; tests need it compiled.
  oxc: {
    jsx: { runtime: "automatic" },
  },
  test: {
    // Node by default. Component tests opt into the DOM per file with a
    // `// @vitest-environment jsdom` comment.
    environment: "node",
    include: ["lib/**/*.test.ts", "components/**/*.test.tsx"],
    setupFiles: ["./vitest.setup.ts"],
    include: ["lib/**/*.test.ts", "lib/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "text-summary"],
      include: ["lib/**/*.ts", "lib/**/*.tsx"],
      exclude: ["lib/**/*.test.ts", "lib/**/*.test.tsx"],
    },
  },
});
