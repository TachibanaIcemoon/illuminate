import { requestedPaperCount } from "../../shared/literature/intent";
import { reportTopic, stageReport, type ReportOptions } from "./stageReport";
import { safeCsv, shareText } from "./shareText";
import { hmfVersion, matchesHmfPilot, pilotMarkdown, type HmfVersion } from "./hmfPilot";
import type { ResearchPaperSearchResult } from "../../shared/ipc";
import type { ResearchConversation, ResearchMessage } from "./types";
import { roundSheet, type StudyRounds } from "./studyRounds";
import type { FeasibilityReadings } from "./pilotReview";
import type { ScreeningAxis, ScreeningBrief } from "./screening";

export interface StudySource extends ResearchPaperSearchResult {
  doi?: string;
  finding?: string;
  via: string;
  verified?: boolean;
  localId?: string;
  recordId?: string;
  paperId?: string;
  journal?: string;
  pdfHint?: boolean;
  isPreprint?: boolean;
  matched?: string[];
  matchedInAbstract?: boolean;
  relevance?: "direct" | "related" | "background";
  reason?: string;
}

export interface RunRow {
  id: string;
  settings: string[];
}
export interface StudyMatrix {
  columns: string[];
  rows: RunRow[];
  axes?: ScreeningAxis[];
  method?: string;
}
export interface StudyRecord {
  kind: "study" | "search" | "review";
  goal: string;
  query?: string;
  sources: StudySource[];
  steps: string[];
  pending: string[];
  notices: string[];
  matrix?: StudyMatrix;
  brief?: ScreeningBrief;
  rationale?: string;
  batchID?: string;
  /** A review without accepted observations still belongs to its originating experiment. */
  relatedPlanID?: string;
  /** Only an explicit report by the operator can mark a failed trial. */
  failure?: {run:string; reason:string; round:number};
  /** Reasons recorded at approval time. Only unaccepted sources, never observations. */
  omitted?: {sample:string; reason:string}[];
  localOnly?: boolean;
  saved?: boolean;
  rounds?: StudyRounds;
  pilotData?:FeasibilityReadings;
  proposal?: {
    baseline: string;
    controls: string;
    readout: string;
    decision: string;
    bounds?: string;
  };
  // Versioned proposal. Never feed the controls and time points to the DoE optimizer.
  pilot?: HmfVersion;
}

export interface StudyRequest {
  count?:number;
  kind: StudyRecord["kind"];
  goal: string;
  query?: string;
  included?: number[];
  previous?: StudyRecord;
  retrieve: boolean;
  instruction?: string;
  localOnly: boolean;
}

const chemistry = /(?:我想|帮我|我要|计划|希望|想要|准备)(?:研究|探究|探索)|制备|反应|氧化|还原|催化|底物|偶联|合成|转化为|HMF|ABNO|酯化|水解|光解|聚合|加成|取代|reaction|oxidation|reduction|catalys|coupling|synthesis/i;
const plan = /我想|打算|我要|计划|打算做|研究|探究|探索|开发|考察|实验设计|实验方案|设计.{0,8}实验|探究流程|研究流程|首轮|初探|帮我做|study|investigate|research|design|experimental plan/i;
const literature = /查找|调研|检索|搜[索一下集]*|文献综述|search|find .{0,10}(?:paper|article)|literature review/i;
const paper = /文献|论文|文章|DOI|literature|papers?|articles?/i;
// Recognise the full query even when the chemical name separates "找" and "论文".
const paperQuery = /(?:查找?|找|搜[索集]?|检索|推荐|收集|寻找)[^，。；！？\n]{0,100}?(?:论文|文献|文章|综述)|(?:papers?|articles?|literature)\s+(?:about|on)\s+[^,.;!?\n]*?(?=\s+and\s+(?:design|plan|draft|propose|give)\b|[,.;!?\n]|$)/gi;
const noWeb = /不(?:要|用)?(?:访问外网|外传|上网|联网)|不使用网络|不要.{0,4}(联网|上网)|不联网|无需联网|离线|仅用.{0,4}本地|只用.{0,4}本地|local only|offline/i;
const noSearch = /不(?:要|用|必)?(?:再)?(?:查|搜|检索)|无需(?:再)?(?:查|搜|检索)|只用已有|仅用已有|without search|do not search/i;
const retrievalOnly = /(?:只|仅)(?:是|需要|想|要|用|做|为了|帮我)*(?:查|找|搜|看|检索|文献|论文)|(?:不要|不用|无需|不必|不需要|别|先不|暂不|不打算|不是为了).{0,10}(?:实验|方案|设计|计划|流程)|(?:papers?|literature|search)\s+only|(?:no|without|do not|don't)\s+(?:an? |any )?(?:experiment|plan|design)/i;
const explicitPlan = /(?:制定|设计|规划|拟定?|生成|给出|给我|给个|提供|提出|写|做|安排|补充|建立|建议|修改|更新|起草|列出).{0,14}(?:实验(?:方案|计划|设计|流程|条件|矩阵)?|方案|探究流程|研究流程|筛选条件|小试|配方)|(?:并|再|同时|然后|接着|还要|帮我|请).{0,6}(?:实验设计|首轮设计|实验计划|设计实验)|(?:design|plan|propose|draft|give).{0,16}(?:experiment|protocol)|experimental plan/i;

/** A subject can mention experiments, design or catalysts without requesting a plan. */
export function literatureOnlyIntent(topic:string, skill?:string) {
  if (retrievalOnly.test(topic)) return true;
  if (skill==="design" || skill==="experiment") return false;
  // “给我找关于实验设计的文献” names a subject. Keep any separate request
  // before or after the paper query, e.g. “查文献并给我设计实验”.
  const actions=topic.replace(paperQuery,"，");
  return (skill==="literature" || actions !== topic || (paper.test(topic) && (literature.test(topic) ||
    /查阅|推荐|收集|汇总|整理|寻找|相关的?|关于|有哪些|有没有|搜索|look up|references/i.test(topic)))) &&
    !explicitPlan.test(actions);
}

export function latestStudy(messages: readonly ResearchMessage[]): StudyRecord | undefined {
  return messages.findLast(m => m.state === "complete" && m.study && m.study.kind !== "review")?.study;
}

/** Keep general questions, attached documents and explicit specialist commands on their own routes. */
export function studyRequest(topic: string, conversation: Pick<ResearchConversation, "context" | "messages">, skill?: string): StudyRequest | undefined {
  if (skill && skill !== "experiment" && skill !== "literature" && skill !== "design") return;
  // A project name can contain "design" or "study". Do not mistake an
  // explicit operation on a legacy project for a new experimental brief.
  if (!skill && /^(?:请|帮我|请帮我)?(?:新建|创建|查看|列出|打开|读取|导入|载入|切换到).{0,110}反应项目/.test(topic)
      && !/并(?:且)?(?:帮我)?(?:研究|设计|安排|规划|检索)/.test(topic)) return;
  if (/(?:加样表|分装表|移液表|SOP|正交设计|拉丁超立方|Latin.hypercube|均匀设计|Box.Behnken|中心复合|Sobol|Plackett)/i.test(topic) &&
      !/查.*文献|检索|调研/.test(topic)) return;
  if (!topic.trim() || /^(?:翻译|改写|润色|解释一下|怎么使用|如何使用|帮我画|画出|translate|rewrite)/i.test(topic)) return;
  const bound = conversation.context?.kind;
  const previous = latestStudy(conversation.messages);
  const onlySearch = literatureOnlyIntent(topic,skill);
  if(previous && !onlySearch) {
    const selection=topic.normalize("NFKC").match(/^(?:仅)?(?:基于|参考|使用|根据)(?:上面|上述)?第?\s*([\d、,和及\s]+)\s*篇.*(?:方案|实验设计|设计实验|流程)/);
    if(selection) {
      const indices=[...new Set(selection[1].match(/\d+/g)?.map(n=>Number(n)-1)??[])];
      return {kind:"study",goal:previous.goal+"\n"+topic,previous,included:indices,
        retrieve:false,localOnly:!!previous.localOnly||noWeb.test(topic)};
    }
    if(previous.proposal?.bounds && /(?:采用|就按|按照|按).{0,9}(?:建议|上面|这个|推荐).{0,12}(?:条件|范围|方案|生成矩阵|实验表)/.test(topic) && !/\d/.test(topic))
      return {kind:"study",goal:previous.goal+"\n采用建议范围 "+previous.proposal.bounds,previous,
        retrieve:false,localOnly:!!previous.localOnly||noWeb.test(topic)};
  }
  if (!onlySearch && !skill && bound === "hplc" && /下一轮|下一组|下一步|建议|复核|评估|优化|next round/i.test(topic)) {
    return { kind: "review", goal: previous?.goal ?? topic, previous, instruction: topic, retrieve: false, localOnly: !!previous?.localOnly || noWeb.test(topic) };
  }
  if (!onlySearch && bound && !["project", "folder", "hplc"].includes(bound) && !skill && !previous) return;
  if (/下载|期刊分区|影响因子|引用网络|Zotero|正文片段|导出|设置(?!\s*(?:为|成)?\s*(?:\d+|[一二两三四五六七八九十]+)\s*组)|打开|核验|verify/i.test(topic) && (!skill || skill==="literature")) return;
  if (skill === "literature" && /全文/.test(topic)) return;
  const localOnly = noWeb.test(topic) || /只做本地|本地设计|不要上网|禁止联网|别联网|不调用.*(?:模型|AI)/i.test(topic);
  const asksForPapers = (requestedPaperCount(topic)!==undefined&&/篇|papers?|articles?|studies|publications?/i.test(topic)&&/搜|找|查|检索|推荐|给我|来|列出|find|show|give|search/i.test(topic)) || skill === "literature" || (/综述/.test(topic) && (onlySearch || /查|找|搜|检索|推荐/.test(topic))) ||
    (paper.test(topic) && (literature.test(topic) || onlySearch || /查阅|推荐|收集|寻找/.test(topic))) ||
    (chemistry.test(topic) && /帮我查|搜索|检索|查一下|找一下/.test(topic));
  const wantsPlan = /(?:可行|具体|即时|立刻|马上|直接|首轮|初步|起始|可执行|能做|完整|小试).{0,12}(?:方案|配方|实验|小试|做法|条件)|(?:给我|来个|给个|怎么做|怎么配|制定|生成).{0,12}(?:方案|配方|条件|用量)|^首轮小试/.test(topic);
  const asksForStudy = !onlySearch && ((asksForPapers && explicitPlan.test(topic)) || (wantsPlan && chemistry.test(topic)) || skill === "experiment" || skill === "design" ||
    /^(?:请)?(?:帮我|我想|我要|想要|希望|计划|准备)(?:研究|探究|探索).+/.test(topic.trim()) && !asksForPapers ||
    (!asksForPapers && /^(?:请)?(?:帮我|我想|想要|我要)?(?:规划|制定|设计|生成).{0,40}(?:实验方案|研究方案|探究流程|实验计划)/.test(topic)) ||
    (chemistry.test(topic) && plan.test(topic) && (!asksForPapers ||
      /实验|可行性|方案|流程|我想研究|探究|设计|experiment|feasibility/i.test(topic))));
  const amountFollowup=previous?.brief&&!previous.brief.confirmedAt&&/(?:浓度|负载量|用量|当量)\s*(?:为|从|[:：])?\s*\d[\d.]*\s*(?:[、,，]|到|至|[-~～–])/i.test(topic);
  const continuing = previous && !/换个|换一个|另一个|新课题|改为研究|新的反应|重新研究/.test(topic) &&
    (amountFollowup || (wantsPlan && !/我想研究|另一个反应|新体系|切换到/.test(topic)) || /^(?:继续|基于(?:上面|这些|刚才|已有)|按(?:这个|这些|以上)|细化|补充|修改方案|把方案|根据(?:上面|这些|刚才)|(?:我的)?目标(?:是|为|产物)|希望得到|我希望|以.{1,25}为目标|想得到|优先生成|我选|选用|DFF|HMFCA|FFCA|FDCA|考察温度|(?:改为|只|分别|优先)?(?:考察|改变|调节|调控|筛选|调整).{0,42}(?:浓度|用量|当量|负载|配比)|底物浓度|催化剂用量|温度|时间|反应温度|允许范围|重新检索|再查|生成首轮|设计首轮|给我首轮|接下来|下一步|下一轮|只看|优先考虑|目标产物|只做|生成实验矩阵|首轮设计|条件为)/i.test(topic.trim()) || (!/研究|探究|新反应/.test(topic) && /\d\s*(?:-|~|到|至|–)\s*\d+(?:\.\d+)?\s*(?:°C|℃|小时|min|h\b|[mμu]?M\b|(?:m|μ|u)?mol\s*\/\s*L|mol\s*%|eq(?:uiv)?\b|当量)/i.test(topic)));
  const refine = previous?.kind==="search" && /^(?:请|帮我)*(?:再(?:找|搜|查|来)|多[找来]|还有|只(?:要|看|查|搜)|仅(?:限|看)|近[一二三四五十\d]+年|最近|优先|筛选|按.{0,6}排序|缩小范围|增加关键词|换成|限定|聚焦)/.test(topic.trim());
  const fromPapers = previous?.kind==="search" && explicitPlan.test(topic) && !onlySearch && !asksForPapers;
  if ((continuing || refine || fromPapers) && previous) {
    const stayInSearch=previous.kind==="search" && !explicitPlan.test(topic) && !asksForStudy && !wantsPlan;
    const newSearch = !noSearch.test(topic) && (asksForPapers || stayInSearch || /重新检索|再查|重新联网/.test(topic));
    return { instruction:topic,kind: onlySearch || stayInSearch || (newSearch && !asksForStudy && !explicitPlan.test(topic)) ? "search" : "study", previous,
      count:requestedPaperCount(topic),goal: previous.goal.slice(0, 3600) + "\n" + topic.slice(0, 1400),
      localOnly: localOnly || (Boolean(previous.localOnly) && !/联网|上网/.test(topic)),
      retrieve: newSearch };
  }
  if (!asksForStudy && !asksForPapers) return;
  return { kind: asksForStudy ? "study" : "search", count:requestedPaperCount(topic),goal: topic.slice(0, 5000), localOnly,
    retrieve: !noSearch.test(topic) && (onlySearch || !/只(?:想|要|做)?.{0,3}(?:设计实验|实验设计|设计矩阵|生成矩阵)/.test(topic)) };
}

export function pilotForStudy(study: StudyRecord) {
  return study.kind === "study" && !study.matrix && !study.brief &&
    (study.pilot === hmfVersion || (!study.pilot && matchesHmfPilot(study.goal)));
}

/** Also applies to saved searches from versions that attached plan prompts. */
export function presentationRecord(study:StudyRecord):StudyRecord {
  if(study.kind!=="search") return study;
  return {kind:"search",goal:study.goal,query:study.query,sources:study.sources,notices:study.notices,
    localOnly:study.localOnly,steps:[],pending:[]};
}

export function studyMarkdown(input: StudyRecord, answer: string, includeProposal = true): string {
  const study=presentationRecord(input);
  const parts = ["## 研究问题", study.goal, "## 当前判断", answer];
  if (study.rounds) {
    const [header,...rows] = roundSheet(study.rounds);
    parts.push("## 实测结果与候选（空白为未测）", [
      header.join(" | "), header.map(()=>"---").join(" | "), ...rows.map(row=>row.join(" | ")),
    ].join("\n"));
    if(study.rounds.linked?.length)parts.push("## 色谱来源",study.rounds.linked.map(r=>
      "- "+r.run+" ← "+r.sample+" · "+r.file+" · "+(r.product||"转化率")+" · 批次 "+r.batchID+" / 修订 "+r.revision).join("\n"));
  }
  if (study.brief && includeProposal) {
    parts.push(study.brief.confirmedAt ? "## 已确认条件" : "## 待确认条件", study.brief.text, "首轮共 "+study.brief.count+" 组");
    if (study.matrix?.method) parts.push("选点方法 · "+study.matrix.method);
  }
  if (study.proposal && includeProposal && !study.brief) {
    const p = study.proposal;
    parts.push("## 首轮方案（待审核）", "**基线** " + p.baseline, "**对照与取样** " + p.controls,
      "**检测** " + p.readout, "**下一步判据** " + p.decision);
    if (p.bounds) parts.push("**建议范围（待确认）** " + p.bounds);
  }
  if (includeProposal && pilotForStudy(study)) {
    if (!study.pilot) parts.push("以下为按旧对话生成的补充提案，原记录未变更。");
    parts.push(pilotMarkdown());
  }
  if ((!includeProposal || !pilotForStudy(study)) && study.steps.length) parts.push("## " + (study.kind === "review" ? "下一轮建议" : "探究流程（草案）"),
    ...study.steps.map((s, i) => (i + 1) + ". " + s));
  if (study.matrix) parts.push("## 首轮条件表（未执行）",
    ["样品编号", ...study.matrix.columns].join(" | "), study.matrix.columns.map(() => "---").concat("---").join(" | "),
    ...study.matrix.rows.map(r => [r.id, ...r.settings].join(" | ")));
  if (!pilotForStudy(study) && study.pending.length) parts.push("## 待确认", ...study.pending.map(s => "- " + s));
  if (study.query) parts.push("## 检索词", study.query);
  if (study.sources.length) parts.push("## 来源（题录或摘要）", ...study.sources.map((s,i) =>
    "[" + (i+1) + "] " + [s.title, s.year, s.journal, s.via, s.doi ? "DOI " + s.doi : s.url,
      s.reason ?? (s.matched?.length ? "匹配 " + s.matched.join("、") : ""),
      s.finding ? "摘要线索 " + s.finding : ""].filter(Boolean).join(" · ")));
  if (study.notices.length) parts.push("## 说明", ...study.notices);
  return parts.join("\n\n");
}

/** Export a standalone stage snapshot. Follow the approved plan ID and stop
 * at this message so a later round or unrelated literature search never leaks in. */
export function studyReport(thread:Pick<ResearchConversation,"messages">&Partial<Pick<ResearchConversation,"projectID"|"id"|"archivedAt">>,
  message:ResearchMessage,options:ReportOptions={}):string {
  if(thread.archivedAt||thread.projectID&&message.sourceProjectID&&thread.projectID!==message.sourceProjectID)
    throw Error("此记录不属于当前项目。");
  const study=message.study;
  if(!study)return shareText(message.content);
  if(study.rounds||study.matrix||study.brief||study.relatedPlanID){
    const topic=reportTopic(thread,message);
    if(!topic)return "未找到当前课题的有效记录，请重新核对来源。";
    return stageReport(topic,options);
  }
  return shareText(studyMarkdown(study,message.content));
}

export function matrixCsv(matrix: StudyMatrix): string {
  // This export is an empty observation sheet, never a table of measured values.
  const rows = [["样品编号", ...matrix.columns, "HPLC 文件", "转化率 (%)", "产率 (%)", "选择性 (%)", "备注"],
    ...matrix.rows.map(r => [r.id, ...r.settings, "", "", "", "", ""])];
  return safeCsv(rows);
}

/** Only an explicit save request can approve a proposed grid. An unqualified "yes" is ambiguous. */
export function isStudyConfirmation(input: string): boolean {
  return /^(?:好的?[，, ]*)?(?:请|帮我)?(?:确认并保存|确认保存|保存)(?:这份|这个|当前|上面的)?(?:研究)?(?:方案|草案|计划|条件表)(?:到项目(?:笔记)?)?[。！!]?$/u.test(input.trim());
}
