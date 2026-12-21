import { describe, it, vi, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { defaultPreferences } from "../../shared/models";
import type { IlluminateAPI } from "../../shared/ipc";
import { ResearchDesk } from "./engine";
import { acceptance } from "./contract";
import type { Notebook } from "./domain";

// No live network or provider. Tune the number of trials and response latency
// to exercise scheduling and recovery without consuming API credits.
vi.mock("../workbench/persistence", () => ({
  listProjectAssets: async () => [],
  saveDocument: async () => {},
  readProjectDocument: async () => undefined,
}));
const cases = Math.min(2000, Math.max(5, Number(process.env.ILLUMINATE_TRIALS) || 12));
const latency = Math.min(5000, Math.max(0, Number(process.env.ILLUMINATE_FIXTURE_DELAY) || 0));
describe("task center endurance", () => {
  it(
    "isolates two projects across repeated restarts and retries, never fabricates completion",
    async () => {
      const start = performance.now();
      const counters = { satisfied: 0, short: 0, resumed: 0, requests: 0, maxParallel: 0 };
      for (let n = 0; n < cases; n++) {
        const storage = new Map<string, Notebook>();
        const seen = new Map<string, number>();
        let inflight = 0,
          first = true;
        const projectIDs = ["A", "B", "C"].map((x) => x + randomUUID().slice(0, 7));
        const api = {
          ai: {
            generate: async () => {
              throw Error("No model call expected");
            },
          },
          literature: {
            search: async ({ query }: { query: string }) => {
              const p = projectIDs.find((p) => query.includes(p));
              if (!p) throw Error("Incorrect project query");
              counters.requests++;
              counters.maxParallel = Math.max(counters.maxParallel, ++inflight);
              try {
                if (latency) await sleep(latency);
                const attempts = seen.get(p) ?? 0;
                if (first && p === projectIDs[0] && attempts === 1) {
                  first = false;
                  throw Error("controlled interruption");
                }
                seen.set(p, attempts + 1);
                const size = p === projectIDs[2] ? 2 : 16;
                return {
                  records: Array.from({ length: size }, (_, i) => {
                    const serial = p === projectIDs[2] ? i : i + 12 * attempts;
                    return { title: p + " synthetic result " + serial, doi: "10.9999/" + p + "." + serial };
                  }),
                };
              } finally {
                inflight--;
              }
            },
          },
        } as unknown as IlluminateAPI;
        const create = () =>
          new ResearchDesk(
            () => ({
              api,
              preferences: defaultPreferences,
              papers: [],
              conversations: [],
              projects: projectIDs.map((id) => ({
                id,
                name: id,
                createdAt: 1,
                updatedAt: 1,
                paperFolderIDs: [],
              })),
            }),
            {
              read: async (k) => structuredClone(storage.get(k)),
              write: async (b) => {
                storage.set(b.projectID, structuredClone(b));
              },
            },
          );
        const desk = create();
        const jobs = await Promise.all(
          projectIDs.map((id) =>
            desk.draft(id, "只查 20 篇 " + id + " 文献", [], undefined, undefined, "persistent"),
          ),
        );
        await Promise.all(jobs.map((j) => desk.start(j.projectID, j.id)));
        const settled = async (d: ResearchDesk) => {
          for (let attempt = 0; attempt < 20000; attempt++) {
            if (jobs.every((j) => !d.processing(j.id) && d.job(j.projectID, j.id)?.state !== "queued"))
              return;
            await sleep(latency ? 10 : 1);
          }
          throw Error("scheduler never settled");
        };
        await settled(desk);
        const [a, b, c] = jobs;
        expect(desk.job(a.projectID, a.id)?.state).toBe("failed");
        const next = create();
        for (const id of projectIDs) await next.load(id);
        await next.start(a.projectID, a.id);
        await settled(next);
        expect(seen.get(a.projectID)).toBe(2);
        counters.resumed++;
        for (const j of [a, b, c]) {
          const result = next.job(j.projectID, j.id)!;
          const want = j === c ? 2 : 20;
          expect(result.state).toBe(want === 2 ? "partial" : "complete");
          expect(acceptance(result).count).toBe(want);
          expect(result.steps[0].sources!.every((s) => s.title.startsWith(j.projectID))).toBe(true);
          if (want === 20) counters.satisfied++;
          else counters.short++;
        }
        if ((n + 1) % 20 === 0) console.log("PROGRESS", n + 1, counters);
      }
      expect(counters.maxParallel).toBeLessThanOrEqual(2);
      console.log(
        "ENDURANCE",
        JSON.stringify({
          ...counters,
          trials: cases,
          jobs: cases * 3,
          latency,
          seconds: Math.round((performance.now() - start) / 1000),
        }),
      );
    },
    Math.max(30000, cases * (latency * 15 + 1500)),
  );
});
