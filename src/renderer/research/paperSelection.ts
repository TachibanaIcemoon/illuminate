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

// Resolve references against only the displayed bibliography, not the wider library.
const schoolPrefix=/^(?:请帮我|请|帮我)?(?:使用|用|通过|走)(?:我?已?保存的|我的)?(?:学校|校内|机构|高校|校园)(?:的)?(?:访问|订阅|权限|认证|账[号户]|登录)?\s*/u;
export const wantsInstitution = (input:string) => schoolPrefix.test(input.trim());
export function requestedDownloads(input:string, sources?:readonly StudySource[]):number[] | undefined {
  const normalized=input.normalize("NFKC").trim().replace(/[。!]+$/,"")
    .replace(schoolPrefix,"").replace(/^(?:请帮我|请|帮我)/,"")
    .replace(/(?:并?保存|并?存入|存|放)?(?:到|至|进|入)(?:本|当前|对应|这个|该)?项目(?:文件夹|目录|里面|里|中|内)?$/,"").trim()
    .replace(/^一键下载/,"下载").replace(/下载下来$/,"下载")
    .replace(/^(?:批量)?下载(这些|以上|上述|上面)(论文|文献|文章|全文)$/u,"下载$1全部$2");
  if(sources?.length && /^(?:(?:批量)?下载(?:以上|上述|上面|这些|该列表(?:中)?)?(?:全部|所有)(?:的)?(?:论文|文献|文章|全文)?|(?:把|将)?(?:以上|上述|上面|这些|该列表(?:中)?|全部|所有)(?:全部|所有)?(?:的)?(?:论文|文献|文章)(?:都|全部|批量)?下载|全部下载)$/u.test(normalized))
    return sources.flatMap((item,i)=>downloadItem(item)?[i]:[]);
  const head=normalized.match(/^(?:批量)?下载(?:以上|上述|上面|这些)?前\s*(\d{1,2})\s*篇(?:论文|文献|文章|全文)?$/u);
  if(head&&sources?.length)return sources.slice(0,Number(head[1])).flatMap((item,i)=>downloadItem(item)?[i]:[]);
  const match=normalized.match(/^(?:只|批量)?下载(?:上面|其中|这些)?(?:第|文献|论文)?\s*(\d{1,2}(?:\s*篇?\s*(?:[、,和及]|以及)\s*第?\s*\d{1,2})*)\s*(?:篇(?:论文|文献|文章)?|号)?$/u);
  return match?.[1].match(/\d+/g)?.map(v=>Number(v)-1);
}
