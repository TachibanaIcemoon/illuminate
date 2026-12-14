import type { WorkspaceID } from "../components/libraryState";
import type { ResearchToolActivity } from "./types";

export interface ToolLink {
  label:string;
  page:WorkspaceID;
  id?:string;
  namespace?:string;
}

const actions:Record<string,[string,string,string,string]>={
  design_generate_plan:["design","designId","design","查看实验矩阵"],
  optimization_recommend_next:["campaign","campaignId","optimization","查看优化轮次"],
  separate_plan_purification:["separation","separationId","separate","查看分离方案"],
  experiment_run_workflow:["","taskId","workflow","查看实验流程"],
};

/** Resolve only successful receipts. Never open a demonstration when an artifact is missing. */
export function toolLink(activity:ResearchToolActivity):ToolLink|undefined {
  if(activity.state!=="complete")return;
  const {tool,result}=activity;
  if (tool.startsWith("terminal_")) return {label:"在终端继续",page:"terminal"};
  if (tool==="create_project") return {label:"查看项目",page:"projects"};
  if (tool==="save_note") {
    const id=result.match(/id=([a-z0-9-]+)[）)]/i)?.[1];
    if (id) return {label:"打开笔记",page:"projects",id,namespace:"notes"};
  }
  try{
    const receipt=JSON.parse(result);
    if (tool==="modeling_tool" && receipt.saved && typeof receipt.currentID==="string")
      return {label:"查看三维模型",page:"modeling",namespace:"modeling",id:receipt.currentID};
    if (Object.hasOwn(actions,tool)) {
      const [key,field,namespace,label]=actions[tool];
      const id=key?receipt[key]?.[field]:receipt[field];
      if(typeof id==="string" && id.length) return {label,page:"experiment",id,namespace};
    }
    if(tool==="paper_download" && receipt.enqueuedCount>0) return {label:"查看文献下载",page:"literature",namespace:"downloads"};
    if(tool==="paper_open_in_preview" && typeof receipt.paperId==="string")return {label:"阅读论文",page:"library",id:receipt.paperId};
  }catch{ /* Unstructured text is not a trusted artifact identifier. */ }
}

export function toolLinks(activities:readonly ResearchToolActivity[]|undefined) {
  const links = new Map<string,ToolLink>();
  for(const entry of activities??[]) {
    const link=toolLink(entry);
    if(link) links.set([link.page,link.namespace,link.id].join(":"),link);
  }
  return Array.from(links.values());
}
