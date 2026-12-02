import { defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/core/index.ts",
    "src/nit/index.ts",
    "src/cufe/index.ts",
    "src/xml/index.ts",
    "src/catalogs/index.ts",
    "src/security/index.ts",
    "src/batch/index.ts",
    "src/portal/index.ts",
  ],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
});
