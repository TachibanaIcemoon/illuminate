import type {Paper} from "../../shared/models";
import type {ConversationContext} from "../research/types";
import type {ReadingRequest,ReadingView} from "./roomRoute";
import type {Shelf} from "./catalog";

type Scope="project"|"selected"|"paper"|"browse";
export interface ReadingIntent {
  view:ReadingView;
  scope:Scope;
  shelf?:Shelf;
  prompt?:string;
  offline?:boolean;
  organize?:boolean;
  associate?:"add"|"remove";
  clips?:{query?:string};
  related?:boolean;
  immediate:boolean;
  bilingual?:{page?:number;language?:"zh"|"en"};
}

export interface ReadingLink extends ReadingIntent {
  projectID:string;
  ids:string[];
  recordID?:string;
  count?:number;
}
const selections = new Map<string,readonly string[]>();
export function rememberPapers(project:string,ids:readonly string[]) {
  if(ids.length)selections.set(project,[...new Set(ids)]);
  else selections.delete(project);
}
export function chosenPapers(project:string) {
  return selections.get(project)??[];
}

/** Only explicit local-library requests go to this UI. Ordinary searches still use the search engine. */
export function readingIntent(raw:string,context?:ConversationContext):ReadingIntent|undefined{
  const message=raw.normalize("NFKC").trim();
  if(!message||message.length>1500||/^\/(?!preview(?:\s|$))/i.test(message))return;
  const q=message.replace(/^\/preview\s*/i,"").replace(/[。！!]+$/g,"").trim();
  if(!q||/^(?:请问|怎么|怎样|如何|为什么|能否介绍|不要|不用|别|取消|不要再|请不要|what is|how to)/i.test(q)||
     /(?:不要|不用|无需|别|不想).{0,4}(?:打开|提取|比较|对比|查找|翻译|总结)/.test(q)) return;
  if(/(?:设计|制定|拟定|创建|生成|给出).{0,8}(?:实验方案|实验矩阵|实验流程|筛选矩阵|实验计划)|设计实验|文献文件夹|引用网络|知识图谱|知识网络|在后台|后台任务|批量下载|登录学校|核验\s*DOI|检索新|联网查找|上网搜|导入 PDF|新建项目|运行命令/.test(q))return;
  const offline=/仅本地|只在本地|不联网|离线|不调用(?:模型|AI)|本地查找/i.test(q);
  const immediate=/^(?:请|帮我|请帮我)?(?:进入|打开|显示|切换到|调出|前往)/.test(q);
  if(/(?:已选|所选|选中|勾选).{0,8}(?:文献|论文|文章|PDF)/i.test(q)&&
    /(?:当前|本|这个|该)项目/.test(q)&&/(?:关联|加入|添加到|移出)/.test(q)&&!/删除|移除论文|归档项目|文件夹/.test(q))
    return {view:"library",scope:"selected",immediate:true,associate:/移出|取消关联|解除/.test(q)?"remove":"add"};
  const clips=q.match(/^(?:请|请帮我|帮我)?(?:打开|查看|搜索|查找|显示)?(?:我的|本项目的?|当前项目的?)?(?:原文摘录|论文摘录|文献摘录|摘录夹|项目摘录)(?:[里中]?\s*(?:搜索|查找|包含|[：:])\s*(.{1,200}))?$/);
  if(clips)return {view:"library",scope:"browse",immediate:true,clips:{query:clips[1]?.trim()}};
  if(/^(?:请|请帮我|帮我)?(?:打开|进入|切换到|调出|查看|显示|管理|整理|前往)?(?:我的|本地|(?:当前|本|这个|该)项目的?)?(?:文献工作台|文献管理|文献库|论文库|整理与对照|论文管理|整理文献|文献整理|多文献工作台|reading room)$/i.test(q))
    return {view:"library",scope:/项目/.test(q)?"project":"browse",immediate:true};
  if(/^(?:请|请帮我|帮我)?(?:打开|查看|显示|筛选|查找|管理|找出)?(?:本地|文献库中|文献库里|我的)?(?:重复|已读|待读|收藏|在读)的?(?:文献|论文)(?:线索)?$/.test(q))
    return {view:"library",scope:"browse",immediate:true,shelf:/重复/.test(q)?"duplicates":/已读/.test(q)?"done":/在读/.test(q)?"reading":/收藏/.test(q)?"favorite":"inbox"};
  if(/(?:文献|论文|文章|PDF)/i.test(q)&&/(?:智能分类|自动分类|整理标签|推荐标签|批量分类|打上?标签|按主题分类|分类整理)/.test(q))
    return {view:"library",scope:/已选|选中|勾选/.test(q)?"selected":/项目/.test(q)?"project":"browse",
      organize:true,immediate:true,offline};
  const match=q.match(/(?:在)?(?:我的|本地|项目)?文献库(?:中|里)?(?:语义搜索|智能查找|按主题查找|主题匹配|检索|搜索|查找)\s*[：:]?\s*(.{1,500})/);
  if(match)return {view:"library",scope:/项目/.test(q)?"project":"browse",immediate:true,prompt:match[1],related:true,offline};
  const explicit=/联合阅读|文献对照|论文对照|多文献(?:对比|比较|分析|阅读)|文献数据对照/.test(q);
  const marked=/(?:已选|勾选|所选|选中|选好|刚选|刚才选|选定|刚勾|这几篇|这两篇|这三篇|这四篇)/.test(q);
  const project=/(?:本|这个|当前|该)项目|项目(?:中|里|内|的)?(?:已导入|已下载|本地|论文|文献)/.test(q);
  const local=project||marked||/本地|资料库|文献库|论文库|已导入|已下载|已收藏/.test(q);
  const papers=/论文|文献|PDF|综述|文章|篇/.test(q);
  const focused=context?.kind==="paper"&&/这篇|本篇|当前(?:的)?(?:论文|文章|文献|PDF)|正在读|当前页/i.test(q);
  if(!marked&&!project&&(focused||context?.kind==="paper"||/双语阅读/.test(q))&&
    /双语阅读|双语对照|翻译(?:本页|当前|第\s*\d+\s*页)|(?:当前页|这篇|第\s*\d+\s*页).{0,12}(?:翻译|译成|译为)/.test(q)&&!offline){
    const page=q.match(/第\s*(\d+)\s*页/)?.[1];
    return {view:"library",scope:"paper",immediate:true,bilingual:{
      page:page?Number(page):undefined,language:/英文|英语/.test(q)?"en":"zh"}};
  }
  if(!explicit&&!(papers&&(local||focused)))return;
  const scope:Scope=marked?"selected":project?"project":focused?"paper":explicit?"selected":"browse";
  const table=/(?:文献|论文|数据|条件|参数)对照(?:表)?|(?:汇总|提取|摘录|比较|对比|整理|列出|统计|导出).{0,80}(?:实验条件|反应条件|计算参数|计算设置|催化剂|产率|收率|温度|Excel|表格|对照表|基组|泛函|截断能)|(?:条件|参数).{0,12}(?:整理成表|汇总表|导出|提取|对比|比较)/i.test(q);
  if(table&&!offline)return {view:"compare",scope,prompt:q,offline,immediate};
  if(explicit||/阅读|原文|对比|比较|总结|综述|共性|结论|局限|趋势|结果|提炼|归纳|问答|查找|检索|搜索|寻找|匹配|研究方法|异同|分析/.test(q)){
    if(/(?:论文|文献|文章)(?:检索|搜索)(?:界面|工具|页面)?$/.test(q)&&!local)return;
    return {view:"read",scope,prompt:immediate&&/^(?:请|帮我)?(?:进入|打开|调出|显示|切换到)(?:多文献)?联合阅读$/.test(q)?"":q,
      offline:offline||/查找原文|全文搜索|搜索原文|本地检索/.test(q),immediate};
  }
}

export function bindReading(intent:ReadingIntent,projectID:string,papers:readonly Paper[],linked:readonly Paper[],
  context?:ConversationContext):ReadingLink{
  const current=new Set(papers.map(p=>p.id));
  const ids=intent.scope==="project"?(intent.view==="library"&&!intent.organize?[]:linked.map(p=>p.id)):intent.scope==="selected"?chosenPapers(projectID):
    intent.scope==="paper"&&context?.kind==="paper"?[context.sourceID]:[];
  return {...intent,ids:ids.filter(id=>current.has(id)),projectID};
}

export function actualRequest(link:ReadingLink,papers:readonly Paper[],linked:readonly Paper[],readOnly:boolean):ReadingRequest{
  const valid=new Set((link.scope==="project"?linked:papers).map(p=>p.id));
  const ids=link.ids.filter(id=>valid.has(id));
  return {projectID:link.projectID,view:link.view,ids:link.view==="library" && link.scope==="browse" && !link.related ? undefined : ids,readOnly,offline:link.offline,
    shelf:link.shelf??(link.scope==="project"?"project":"all"),prompt:link.prompt,
    organize:link.organize,associate:link.associate,clips:link.clips,related:link.related,query:link.related?link.prompt:undefined};
}
