import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../vendor/reactio-draw/", import.meta.url));
const destination = fileURLToPath(new URL("../public/reactio-draw/", import.meta.url));
const original = await readFile(join(source, "index.html"));
if (createHash("sha256").update(original).digest("hex") !== "65942abbe90a7402bb266c6cfacbff86440034070da3561a0f343c411fa5462b")
  throw new Error("The bundled Reactio Draw HTML does not match the pinned v1.16 release.");
let html = original.toString("utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");

function inject(marker, replacement) {
  const first = html.indexOf(marker);
  if (first === -1 || html.indexOf(marker, first + marker.length) !== -1)
    throw new Error("The Reactio Draw v1.16 integration marker changed: " + marker.slice(0, 64));
  html = html.slice(0, first) + replacement + html.slice(first + marker.length);
}

const csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; " +
  "img-src data: blob:; font-src data:; worker-src blob:; connect-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'";
const charset = '<meta charset="utf-8">';
if (!html.startsWith(charset)) throw new Error("Reactio Draw HTML header changed.");
html = charset + "\n<meta http-equiv=\"Content-Security-Policy\" content=\"" + csp + "\">" + html.slice(charset.length);
const fileControls = '<style>.embedded :is([data-act="newDoc"],[data-act="fOpen"],[data-act="fSave"],[data-act="fSaveAs"],[data-act="fExport"]) { display:none!important }</style>';
const previewStyle = await readFile(join(source, "illuminate-preview3d.css"), "utf8");
inject("<title>Reactio Draw</title>", "<title>Reactio Draw</title>\n" + fileControls + "\n<style>\n" + previewStyle + "</style>");

// Share Reactio's existing XYZ camera and renderer with the read-only preview.
// The vendored release stays intact. Only the generated embedded copy is adapted.
const viewerStart = [
  "    const cv = box.querySelector('.xyz3d'),",
  "      hcb = box.querySelector('.xyzh'),",
  "      cx = cv.getContext('2d'),",
].join("\n");
const viewerEnd = "    hcb.onchange = draw;\n    const show = k => {";
const viewerSource = html.slice(html.indexOf(viewerStart) + viewerStart.length, html.indexOf(viewerEnd));
inject(viewerStart + viewerSource + viewerEnd, [
  "    const viewer = illuminateXYZViewer(frames, box.querySelector('.xyz3d'), box.querySelector('.xyzh'));",
  "    const show = k => {",
].join("\n"));
inject("      curK = k;\n      draw();\n      const f = frames[k - 1];",
  "      viewer.show(k);\n      const f = frames[k - 1];");
inject("      pick(v, Rm ? [Rm[0].slice(), Rm[1].map(x => -x)] : null);", "      pick(v, viewer.orientation());");
const viewer = [
  "  function illuminateXYZViewer(frames, cv, hcb) {",
  "    const n = frames.length,",
  "      cx = cv.getContext('2d')," + viewerSource,
  "    hcb.onchange = draw;",
  "    return {",
  "      draw,",
  "      show(k) { curK = k; draw(); },",
  "      orientation() { return Rm ? [Rm[0].slice(), Rm[1].map(x => -x)] : null; },",
  "    };",
  "  }",
].join("\n");
inject("  function xyzChoose(frames, name, pick) {", viewer + "\n  function xyzChoose(frames, name, pick) {");
inject("if (!bondsOf.has(curK)) bondsOf.set(curK, big ? [] : xyzBonds(N));",
  "if (!bondsOf.has(curK)) bondsOf.set(curK, f.bonds ?? (big ? [] : xyzBonds(N)));");
inject("['select', 'Selection tool', 'Space']", "['select', 'Selection tool', EMBED ? 'Shift+Space' : 'Space']");
inject('title="Marquee / select (Space)"', 'title="Marquee / select (Shift+Space)"');

// The embedded sheet keeps an in-memory state and saves through illuminate's project store.
const browserSave = [
  "    DOCS_MEM.set(TABS.cur, S);",
  "    try {",
  "      localStorage.setItem(docKey(TABS.cur), JSON.stringify(S));",
  "    } catch (e) {",
  "      storageFull();",
  "    }",
].join("\n");
inject(browserSave, [
  "    DOCS_MEM.set(TABS.cur, S);",
  "    if (!EMBED) {",
  "      try { localStorage.setItem(docKey(TABS.cur), JSON.stringify(S)); }",
  "      catch (e) { storageFull(); }",
  "    }",
].join("\n"));

// Keep the adapter inside the editor's existing embedding scope. This reuses
// its native ChemDraw and document handlers without giving the frame any IPC.
const listener = "    window.addEventListener('message', async e => {\n      const d = e.data;\n      if (\n        !host ||";
const bridge = await readFile(join(source, "illuminate-bridge.mpl.js"), "utf8");
const preview3D = await readFile(join(source, "illuminate-preview3d.mpl.js"), "utf8");
inject(listener, preview3D + "\n" + bridge + "\n" + listener);
const dispatch = "const r = await Promise.resolve(ReactioAPI.run(d.op, d.args || {}));";
inject(dispatch, "const r = await Promise.resolve(illuminateDrawingCommand(d.op, d.args || {}));");
const change = [
  "    let tm = null,",
  "      last = null;",
  "    const sig = () => {",
  "      try {",
  "        return JSON.stringify(mol);",
  "      } catch (e) {",
  "        return '';",
  "      }",
  "    };",
  "    window.__rdHostDirty = () => {",
  "      clearTimeout(tm);",
  "      tm = setTimeout(() => {",
  "        const g = sig();",
  "        if (g === last) return;",
  "        last = g;",
  "        tell({ event: 'change' });",
  "      }, 300);",
  "    };",
].join("\n");
inject(change, [
  "    let last = null;",
  "    const sig = () => fileBody('reactio');",
  "    window.__rdHostDirty = () => {",
  "      if (API_SCRATCH) return;",
  "      const snapshot = sig();",
  "      if (snapshot === last) return;",
  "      last = snapshot;",
  "      tell({ event: 'illuminate-change', snapshot });",
  "    };",
].join("\n"));
const readiness = [
  "    setTimeout(() => {",
  "      last = sig();",
  "      tell({ event: 'ready', ops: ReactioAPI.ops() });",
  "    }, 0);",
].join("\n");
inject(readiness, [
  "    const notifyReady = () => {",
  "      last = sig();",
  "      tell({ event: 'ready', ops: ReactioAPI.ops() });",
  "    };",
  "    if (document.readyState === 'complete') notifyReady();",
  "    else window.addEventListener('load', notifyReady, { once: true });",
].join("\n"));

await mkdir(destination, { recursive: true });
await Promise.all([
  writeFile(join(destination, "index.html"), html, "utf8"),
  copyFile(join(source, "LICENSE"), join(destination, "LICENSE")),
  copyFile(join(source, "THIRD-PARTY-NOTICES.md"), join(destination, "THIRD-PARTY-NOTICES.md")),
  copyFile(join(source, "SOURCE.md"), join(destination, "SOURCE.md")),
  cp(join(source, "LICENSES"), join(destination, "LICENSES"), { recursive: true }),
]);
