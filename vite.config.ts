import { readFileSync } from "node:fs";
import { read, utils } from "xlsx";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { installLocalHplcRoutes } from "./scripts/vite-local-hplc.ts";
import { HPLC_STATISTICS_WORKBOOK_NAME } from "./src/shared/hplc/workbook-source.ts";

// Opt-in for the lab's local build only. Do not bundle the CSV, papers, annotations, paths or experimental data.
function referenceIndex(file?: string) {
  if (!file || process.env.GITHUB_ACTIONS || process.env.npm_lifecycle_event === "dist:win:public") return [];
  const book = read(readFileSync(file, "utf8"), { type: "string", raw: true, FS: "," });
  return utils.sheet_to_json<Record<string, string>>(book.Sheets[book.SheetNames[0]])
    .filter(r => r.title && /^10\.\d{4,9}\//.test(r.doi))
    .map(r => ({ title: r.title, doi: r.doi.trim(), year: Number(r.year) || undefined,
      via: "本地文献清单", verified: Boolean(r.doi_verification_source && r.verified_date) }));
}

export default defineConfig({
  define: { __ILLUMINATE_STUDY_LIBRARY__: JSON.stringify(referenceIndex(process.env.ILLUMINATE_REFERENCE_CSV)) },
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
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "electron/**/*.test.ts"],
  },
});
