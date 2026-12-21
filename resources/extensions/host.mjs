// Runs in a separate, explicitly approved local process. No Electron renderer API.
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { inspect } from "node:util";
const send = (value) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
console.log = (...args) => process.stderr.write(args.map((v) => inspect(v)).join(" ") + "\n");
const { tools } = await import(pathToFileURL(process.argv[2]).href);
if (
  !Array.isArray(tools) ||
  !tools.length ||
  tools.length > 100 ||
  new Set(tools.map((t) => t.name)).size !== tools.length ||
  tools.some(
    (t) =>
      !t || typeof t.name !== "string" || typeof t.run !== "function" || t.inputSchema?.type !== "object",
  )
)
  throw Error("Invalid illuminate plugin");
const requests = new Map();
let ready = false;
async function handle({ method, id, params }) {
  if (method === "notifications/initialized") {
    ready = true;
    return;
  }
  if (method === "notifications/cancelled") {
    requests.get(params?.requestId)?.abort();
    return;
  }
  if (id === undefined) return;
  if (method === "initialize") {
    const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
    return send({
      id,
      result: {
        protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "illuminate-plugin", version: "1.0.0" },
      },
    });
  }
  if (method === "ping") return send({ id, result: {} });
  if (!ready) return send({ id, error: { code: -32002, message: "Not initialized" } });
  if (method === "tools/list")
    return send({
      id,
      result: {
        tools: tools.map(({ name, title, description, inputSchema }) => ({
          name,
          title,
          description,
          inputSchema,
        })),
      },
    });
  if (method !== "tools/call") return send({ id, error: { code: -32601, message: "Unknown method" } });
  const item = tools.find((t) => t.name === params?.name);
  if (!item) return send({ id, error: { code: -32602, message: "Unknown tool" } });
  const controller = new AbortController();
  requests.set(id, controller);
  try {
    const value = await item.run(params.arguments ?? {}, { signal: controller.signal });
    const text = typeof value === "string" ? value : JSON.stringify(value);
    if (!text || text.length > 1000000) throw Error();
    if (!controller.signal.aborted) send({ id, result: { content: [{ type: "text", text }] } });
  } catch {
    if (!controller.signal.aborted)
      send({
        id,
        result: { isError: true, content: [{ type: "text", text: "工具运行失败，请核对插件与参数。" }] },
      });
  } finally {
    requests.delete(id);
  }
}
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  try {
    void handle(JSON.parse(line)).catch(() => process.exit(1));
  } catch {
    send({ id: null, error: { code: -32700, message: "Parse error" } });
  }
});
lines.on("close", () => process.exit(0));
