import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { demoTemplate } from "../src/shared/reaction/demo.js";
import { runReactionAgent } from "./reaction-agent.js";
import { ReactionStore } from "./reaction-store.js";

describe("reaction project persistence", () => {
  let folder: string;
  let store: ReactionStore;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "illuminate-reaction-test-"));
    store = new ReactionStore(folder);
  });
  afterEach(async () => {
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });

  it("reopens written projects, restores a separate copy, and rejects overwriting a newer revision", async () => {
    const project = await store.create({ name: "Screening", reaction: { name: "Test" }, isDemo: false });
    const command = { type: "edit", name: "Updated", reaction: project.reaction } as const;
    const [first, second] = await Promise.allSettled([
      store.apply(project.id, project.revision, command),
      store.apply(project.id, project.revision, { ...command, name: "Conflict" }),
    ]);
    expect(first.status).toBe("fulfilled");
    expect(second).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: expect.stringContaining("已更新") }) });
    const reopened = await new ReactionStore(folder).get(project.id);
    expect(reopened).toMatchObject({ name: "Updated", revision: 1 });
    const clone = await store.restore(JSON.stringify(reopened));
    expect(clone.id).not.toBe(project.id);
    expect(clone.audit.at(-1)).toMatchObject({ action: "restore", subject: project.id });
    expect((await store.list()).projects).toHaveLength(2);
  });

  it("reopens the simulated FFCA demonstration with quantitative provenance", async () => {
    const demo = await store.create(demoTemplate);
    expect(demo.isDemo).toBe(true);
    const read = await new ReactionStore(folder).get(demo.id);
    expect(read.batches[0]).toMatchObject({ status: "completed", request: { mode: "simulation" } });
    expect(read.results[0].yieldPct).toBeCloseTo(50);
    expect(read.results[0].conversionPct).toBeUndefined();
    expect(read.results[0].input.peaks[1].area).toBe(55);
    expect((await store.restore(JSON.stringify(read))).results).toHaveLength(4);
  });

  it("runs the existing DeepSeek adapter against a controlled endpoint and records the review without secrets", async () => {
    const project = await store.create({ name: "Evidence", reaction: { name: "Example" } });
    const secret = "fixture-credential-do-not-persist";
    const reply = { summary: "Evidence located", findings: [], candidateKeys: [], literature: [
      { page: 3, fields: [{ field: "solvent", value: "water", quote: "used water as solvent" }] },
    ] };
    let requestBody = "";
    let auth = "";
    const server = createServer(async (request, response) => {
      for await (const chunk of request) requestBody += String(chunk);
      auth = request.headers.authorization ?? "";
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reply) } }],
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const completed = await runReactionAgent(store, project.id, project.revision, {
        kind: "literature", question: "", source: { title: "Fixture", reference: "fixture.pdf",
          pages: [{ page: 3, text: "The experiment used water as solvent." }] },
      }, { provider: "deepseek", configuration: { baseURL: "http://127.0.0.1:" + port, model: "fixture-model" }, apiKey: secret },
      new AbortController().signal);
      expect(auth).toBe("Bearer " + secret);
      expect(JSON.parse(requestBody)).toMatchObject({ response_format: { type: "json_object" } });
      expect(completed.agentRuns[0]).toMatchObject({ status: "pending", model: "fixture-model" });
      expect(completed.literature).toHaveLength(0);
      const accepted = await store.apply(project.id, completed.revision, {
        type: "reviewAgent", runId: completed.agentRuns[0].id, decision: "accepted", reviewer: "Reviewer", note: "Verified fixture.",
      });
      expect(accepted.literature[0]).toMatchObject({ page: 3, source: { reference: "fixture.pdf" }, fields: reply.literature[0].fields });
      expect(await readFile(join(store.root, project.id + ".json"), "utf8")).not.toContain(secret);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
