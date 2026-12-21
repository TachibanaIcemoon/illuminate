import {paperCount} from "../../../shared/literature/intent";
import type {
  SkillContext,
  SkillExecutorFn,
  SkillResult,
} from "../../../core/skills/interfaces/types";
import { createSkillProvenance } from "../../../core/skills/lifecycle/SkillLifecycle";
import {
  SkillRegistry,
  skillRegistry,
} from "../../../core/skills/registry/SkillRegistry";
import { literatureManifest } from "./manifest";

export interface LiteratureSkillOutput {
  query: string;
  doi?: string;
  records: Array<{
    id: string;
    title: string;
    doi?: string;
    year?: number;
    journal?: string;
    url?:string;
    snippet?: string;
  }>;
  sourceMode: "web-search" | "structured-stub";
}

export const executeLiteratureSkill: SkillExecutorFn<
  Record<string, unknown>,
  LiteratureSkillOutput
> = async (
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
): Promise<SkillResult<LiteratureSkillOutput>> => {
  const startedAt = new Date().toISOString();
  const startPerf = performance.now();
  const query =
    typeof payload.query === "string" && payload.query.trim()
      ? payload.query.trim()
      : typeof payload.topic === "string" && payload.topic.trim()
        ? payload.topic.trim()
        : "";
  const doi =
    typeof payload.doi === "string" && payload.doi.trim()
      ? payload.doi.trim()
      : undefined;
  const limit=paperCount(query,typeof payload.limit==="number"?payload.limit:typeof payload.maxResults==="number"?payload.maxResults:undefined);
  const records: LiteratureSkillOutput["records"] = [];
  let sourceMode: LiteratureSkillOutput["sourceMode"] = "structured-stub";

  const globalWindow =
    typeof window !== "undefined"
      ? (window as unknown as {
          illuminate?: {
            literature?: {
              search(input: {
                query: string;
                mode?: "natural" | "keyword" | "doi" | "title" | "author";
                maxResults?: number;
              }): Promise<{
                records?: Array<{
                  id: string;
                  title: string;
                  doi?: string;
                  year?: number;
                  journal?: string;
                  url?:string;
                  abstract?: string;
                }>;
              }>;
              listRecords?(): Promise<
                Array<{
                  id: string;
                  title: string;
                  doi?: string;
                  year?: number;
                  journal?: string;
                  url?:string;
                  abstract?: string;
                }>
              >;
            };
            research?: {
              search(topic: string,limit?:number): Promise<
                Array<{
                  title: string;
                  url?:string;
                  abstract?: string;
                  year?: number;
                  paperId?: string;
                }>
              >;
            };
          };
        })
      : undefined;

  if ((query||doi)&&globalWindow?.illuminate?.literature?.search) {
    try {
      const response=await globalWindow.illuminate.literature.search({query:doi??query,mode:doi?"doi":"natural",maxResults:limit});
      if (Array.isArray(response?.records) && response.records.length > 0) {
        sourceMode = "web-search";
        for (const item of response.records.slice(0, limit)) {
          records.push({
            id: item.id,
            title: item.title,
            ...(item.doi ? { doi: item.doi } : {}),
            ...(item.year ? { year: item.year } : {}),
            ...(item.journal ? { journal: item.journal } : {}),
            ...(item.url?{url:item.url}:{}),
            ...(item.abstract ? { snippet: item.abstract } : {}),
          });
        }
      }
    } catch {
      // Fall through to cached LiteratureStore records or research fallback.
    }
  }

  if (records.length === 0 && globalWindow?.illuminate?.literature?.listRecords) {
    try {
      const cached = await globalWindow.illuminate.literature.listRecords();
      const tokens = query
        .toLowerCase()
        .split(/[\s,，;；/→-]+/)
        .filter((t) => t.length >= 2);
      const matched = cached.filter((rec) => {
        if (doi && rec.doi?.toLowerCase() === doi.toLowerCase()) return true;
        const hay = `${rec.title} ${rec.abstract ?? ""} ${rec.doi ?? ""}`.toLowerCase();
        return tokens.length === 0 || tokens.some((tok) => hay.includes(tok));
      });
      if (matched.length > 0) {
        sourceMode = "web-search";
        for (const item of matched.slice(0, limit)) {
          records.push({
            id: item.id,
            title: item.title,
            ...(item.doi ? { doi: item.doi } : {}),
            ...(item.year ? { year: item.year } : {}),
            ...(item.journal ? { journal: item.journal } : {}),
            ...(item.url?{url:item.url}:{}),
            ...(item.abstract ? { snippet: item.abstract } : {}),
          });
        }
      }
    } catch {
      // Ignore cached store errors.
    }
  }

  if (!globalWindow?.illuminate?.literature?.search && records.length === 0 && globalWindow?.illuminate?.research?.search) {
    try {
      const found = await globalWindow.illuminate.research.search(query,limit);
      sourceMode = "web-search";
      for (const item of found.slice(0, limit)) {
        records.push({
          id: item.paperId ?? `lit-${records.length + 1}`,
          title: item.title,
          year: item.year,
          snippet: item.abstract,
        });
      }
    } catch {
      // Fall back cleanly when offline or unconfigured.
    }
  }

  const finishedAt = new Date().toISOString();
  return {
    success: true,
    skillId: literatureManifest.id,
    action,
    status: "completed",
    data: {
      query,
      ...(doi ? { doi } : {}),
      records,
      sourceMode,
    },
    summary: `Literature (${action}) prepared structured context for "${query}" (${records.length} record(s)).`,
    provenance: [
      createSkillProvenance({
        sourceType: doi ? "literature-doi" : "skill",
        sourceId: doi ?? `literature:${action}`,
        label: `Literature (${action})`,
        timestamp: finishedAt,
        engine: sourceMode,
        version: literatureManifest.version,
      }),
    ],
    startedAt,
    finishedAt,
    durationMs: Math.max(0, Math.round(performance.now() - startPerf)),
  };
};

export function registerLiteratureSkill(
  registry: SkillRegistry = skillRegistry,
) {
  return registry.register(literatureManifest, executeLiteratureSkill);
}

registerLiteratureSkill();

export { literatureManifest };
export default literatureManifest;
