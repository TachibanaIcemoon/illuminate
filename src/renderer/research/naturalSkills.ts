import { conversationSkills, findConversationSkill, toolTitles, type ConversationSkill, type ConversationSkillID } from "./conversationSkills";
import type { ConversationContext, ResearchToolCall } from "./types";

type RouteKey = ConversationSkillID | "knowledge";

// A hint only narrows the model's task. Never turn a classifier prediction
// into permission to run a command, download a paper or edit a project.
const hints: readonly [RouteKey,RegExp][] = [
  ["deepresearch", /^(?:请|帮我|给我|我想|做|用|发起|进行|启动|一次|一份|\s)*(?:深度调研|深度研究|deep[ -]?research)(?!是什么|怎么用)/i],
  ["research", /(?:多|六|6)(?:个)?(?:智能体|角色|agent)s?.{0,16}(?:调研|协作|研究|分析|综述|检索)|(?:multi[- ]agent|six agents?).{0,24}research/i],
  ["experiment", /实验工作流|实验流程编排|编排.{0,10}实验流程|experiment(?:al)? workflow/i],
  ["reaction", /历史反应|反应项目|反应批次|legacy reaction/i],
  ["separate", /(?:纯化|分离)(?:方案|流程|条件|方法)|洗脱剂|洗脱梯度|柱层析|薄层色谱|TLC|purification/i],
  ["optimization", /贝叶斯优化|帕累托|下一轮.{0,12}(?:选点|候选|推荐)|bayesian optimi[sz]ation|pareto/i],
  ["design", /因子设计|全因子|拉丁超立方|实验矩阵|条件矩阵|首轮实验|试验设计|\bDoE\b|Latin hypercube|Sobol|Plackett/i],
  ["terminal", /终端|命令行|PowerShell|\b(?:cmd|shell|ssh|sftp|terminal)\b/i],
  ["docx", /\.docx\b|Word\s*文档|Word\s*正文|DOCX/i],
  ["ocr", /\bOCR\b|扫描件|扫描版|识别.{0,6}(?:图片|图中|扫描).{0,8}(?:文字|文本)|识别扫描/i],
  ["knowledge", /知识(?:图谱|网络)|引文网络|引用网络|共引关系|引用路径|citation network/i],
  ["preview", /(?:当前|这篇|已打开的|本地)(?:的)?(?:论文|PDF)|论文导读|PDF\s*阅读|文献文件夹|阅读库|current paper/i],
  ["literature", /核验.{0,8}DOI|DOI.{0,8}(?:核验|文献|查询)|论文|文献|期刊|参考文献|引用次数|literature|journal|citations?/i],
  ["hplc", /HPLC|UPLC|液相色谱|色谱批次|各个?(?:PDF|样品).{0,8}产率/i],
  ["wavefunction", /波函数|体数据|平面平均|格点积分|电子密度|分子轨道|\bcube\b|wavefunction/i],
  ["structure", /轨迹|原子编号|成键截断|周期复制|配位数|回转半径|RMSD|LAMMPS|trajectory/i],
  ["model", /(?:三维|3D).{0,8}(?:结构|分子|建模|模型)|构建.{0,6}(?:晶胞|晶体)|晶面|超胞|3d model/i],
  ["draw", /画.{0,12}(?:分子|结构|反应式)|化学结构图|二维结构|绘制反应|图稿|CDXML|Reactio|draw a molecule/i],
  ["spectrum", /峰位|光谱|谱图|拉曼|红外|基线校正|寻峰|Raman|spectrum/i],
  ["data", /数据(?:表|集|分析)|描述统计|线性(?:回归|拟合)|直方图|散点图|标准差|regression|statistics/i],
  ["calculator", /计算器|函数图像|函数绘图|解方程|方程组|联立|求根|求导|定积分|一维热传导|弦振动|斜率和切线|阻尼振动|拉普拉斯方程|微分方程|矩阵乘法|行列式|逆矩阵|矩阵.{0,6}(?:特征值|秩)|calculator|\b(?:solve|graph|plot)\b.*[=()]/i],
  ["project", /项目(?:列表|资料|文件|笔记)|新建项目|列出.{0,6}项目|工作文件夹|保存.{0,6}笔记|list projects/i],
  ["settings", /(?:模型|主题|语音|软件)设置|偏好设置|settings/i],
];

export function naturalSkillHint(question:string):ConversationSkill|undefined {
  const text=question.normalize("NFKC").trim().slice(0,1800);
  if(!text || /^(?:请问|如何|怎么|什么是|解释一下|介绍一下|what is|how (?:do|to))|不要调用|别执行|仅解释|不运行/i.test(text)) return;
  const match = hints.find(([,pattern])=>pattern.test(text));
  return match && findConversationSkill(match[0]);
}

// Include compatible subpages as well as the public picker entries. This table
// also gives the classifier the exact registered names instead of made-up IDs.
export const languageRoutes = [
  ...conversationSkills,
  findConversationSkill("hplc")!,
  findConversationSkill("knowledge")!,
].map(skill => {
  const id = skill.command==="/knowledge" ? "knowledge" : skill.defaultSubpage==="hplc-analysis" ? "hplc" : skill.id;
  return {id,skill,label:toolTitles[id]??skill.title};
});

export const skillCatalog = languageRoutes.map(({id,label,skill}) =>
  "/"+id+" "+label+" "+skill.description.slice(0,78)+" "+skill.tools.join(" ")
).join("\n");

// Resolve unambiguous, read-only operations from the actual user text. Anything
// composite or underspecified stays with the regular planner and tool schema.
export function naturalReadRequest(text:string, bound?:ConversationContext) {
  const q=text.trim().replace(/^(?:麻烦|请)?(?:帮我|给我)?\s*/,"").replace(/[。！!]+$/,"");
  const request=(key:RouteKey,tool:string,args:Record<string,unknown>={})=>{
    const skill=findConversationSkill(key)!;
    const call:ResearchToolCall={action:"tool",tool,arguments:args};
    return {skill,call};
  };
  if(/^(?:列出|查看|显示)(?:所有|全部|已有|我的|可用的)?项目(?:列表)?$|^list (?:all )?projects$/i.test(q))
    return request("project","list_projects");
  if(/^(?:列出|查看|显示)(?:当前|本)项目(?:的|内的)?(?:全部|所有|已保存的)?资料$/.test(q))
    return request("project","list_project_assets");
  if(/^(?:列出|查看|显示)(?:全部|所有|我的)?文献文件夹$/.test(q))
    return request("preview","list_literature_folders");
  if(/^(?:查看|读取)(?:当前|本地)?知识(?:网络|图谱)$/.test(q))
    return request("knowledge","read_knowledge");
  if(/^(?:列出|查看|显示)(?:所有|全部|当前项目的)?(?:历史)?反应项目(?:列表)?$/.test(q))
    return request("reaction","list_reaction_projects");
  if(/^(?:列出|查看|显示)(?:全部|所有|已有|当前项目的)?\s*(?:HPLC|UPLC|色谱)\s*批次(?:列表)?$|^list (?:all )?hplc batches$/i.test(q))
    return request("hplc","list_hplc_batches");
  if(/^(?:查看|列出|显示)(?:当前|全部|所有)?终端会话(?:列表)?$/.test(q))
    return request("terminal","terminal_list_sessions");
  if(/^(?:查看|检查|列出)(?:当前)?三维建模(?:的)?(?:能力|可用功能)$/.test(q))
    return request("model","modeling_tool",{tool:"get_capabilities",arguments:{}});
  if(bound?.kind==="paper" && /^(?:读取|提取)(?:当前|这篇)论文(?:的)?(?:正文|全文)$/.test(q))
    return request("preview","read_paper",{id:bound.sourceID});
  if(bound?.kind==="molecule" && /^(?:分析|计算)(?:当前)?轨迹(?:的)?\s*(?:RMSD|回转半径)(?:\s*(?:和|与|、)\s*(?:RMSD|回转半径))?$/i.test(q))
    return request("structure","analyze_molecule",{mode:"trajectory"});
  const axis=bound?.kind==="wavefunction" && /^计算(?:当前)?(?:网格|电子密度|体数据)沿\s*([xyz])\s*轴的?平面平均$/i.exec(q);
  if(axis)return request("wavefunction","analyze_volume",{axis:"xyz".indexOf(axis[1].toLowerCase())});
  const word=/^(?:读取|提取|显示)\s*(?:Word\s*文档\s*)?@?["“「]?([^"”」\n]+?\.docx)["”」]?\s*(?:的?正文)?$/i.exec(q);
  if(word)return request("docx","read_docx",{path:word[1].trim()});
  const scan=/^(?:识别|OCR)\s*(?:扫描件\s*)?@?["“「]?([^"”」\n]+?\.(?:pdf|png|jpe?g))["”」]?\s*(?:的?第?\s*(\d+)(?:\s*[-至到]\s*(\d+))?\s*页)?(?:的?文字)?$/i.exec(q);
  if(scan)return request("ocr","ocr_scan",{path:scan[1].trim(),...(scan[2]?{from:Number(scan[2]),to:Number(scan[3]??scan[2])}:{})});
}
