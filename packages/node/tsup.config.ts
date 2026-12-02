import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/nit/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
});
