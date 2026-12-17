import { afterEach } from "vitest";

// Vitest globals are off, so Testing Library cannot register its own cleanup.
// Only DOM test files need it; node tests skip the import entirely.
afterEach(async () => {
  if (typeof document === "undefined") return;
  const { cleanup } = await import("@testing-library/react");
  cleanup();
});
