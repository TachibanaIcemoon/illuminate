import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { installLocalHplcRoutes } from "./scripts/vite-local-hplc.ts";
import { HPLC_STATISTICS_WORKBOOK_NAME } from "./src/shared/hplc/workbook-source.ts";

export default defineConfig({
  plugins: [react(), {
    name: "illuminate-local-hplc",
    configureServer(server) { installLocalHplcRoutes(server.middlewares, server.config.root); },
    configurePreviewServer(server) { installLocalHplcRoutes(server.middlewares, server.config.root); },
  }],
  server: {
    fs: { deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**",
      "**/.qa/**", "**/resources/hplc-workbooks/**", "**/" + HPLC_STATISTICS_WORKBOOK_NAME] },
  },
  base: "./",
  build: {
    outDir: "dist",
    sourcemap: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "electron/**/*.test.ts"],
  },
});
