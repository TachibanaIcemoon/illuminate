import type { LiteratureDownloadEnqueueRequest, LiteratureDownloadRequestItem } from "../../shared/literature/types";
import { normalizeLiteratureDoi } from "../literature/deepseekPlanner";
import type { StudySource } from "./studyRoute";

export function downloadItem(source: StudySource): LiteratureDownloadRequestItem | undefined {
  const doi = normalizeLiteratureDoi(source.doi);
  if (source.localId || !(doi || source.recordId || source.paperId)) return;
  return {
    recordId: source.recordId, doi: doi || undefined, paperId: source.paperId,
    title: source.title.slice(0,300), journal: source.journal, year: source.year,
  };
}

export function paperDownloadRequest(sources: StudySource[], indices: readonly number[], includeSupplements: boolean, useEntitledAccess=false) {
  const items = [...new Set(indices)].map(index => sources[index] && downloadItem(sources[index]));
  if (!items.length || items.some(item => !item)) throw Error("请勾选有下载标识且尚未导入的论文。");
  return {
    items: items as LiteratureDownloadRequestItem[], includeSupplements,
    discoverOpenAccessSupplements: includeSupplements, useEntitledAccess, useSciHub: false,
  } satisfies LiteratureDownloadEnqueueRequest;
}

// Only an unambiguous list of article numbers is an instruction to enqueue a download.
// Other wording stays a question. References are resolved against the displayed order.
export const wantsInstitution = (input:string) => /^(?:请|帮我|请帮我)?(?:使用|用|通过)(?:学校|机构)(?:访问|订阅|权限)?\s*下载/.test(input.trim());
export function requestedDownloads(input: string): number[] | undefined {
  const match = input.normalize("NFKC").trim().replace(/^(?:请|帮我|请帮我)?(?:使用|用|通过)(?:学校|机构)(?:访问|订阅|权限)?\s*下载/,"下载").match(
    /^(?:请|帮我|请帮我)?(?:只)?下载(?:上面|其中|这些)?(?:第|文献|论文)?\s*(\d{1,2}(?:\s*篇?\s*(?:[、,和及]|以及)\s*第?\s*\d{1,2})*)\s*(?:篇(?:论文|文献)?|号)?[。!]?$/u,
  );
  return match?.[1].match(/\d+/g)?.map(v => Number(v)-1);
}
