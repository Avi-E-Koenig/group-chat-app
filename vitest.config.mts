import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": import.meta.dirname } },
  test: { include: ["{app,lib,scripts}/**/*.test.{ts,tsx,mjs}"] },
});
