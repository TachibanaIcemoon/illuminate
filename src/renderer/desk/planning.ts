import { checkGraph, inputsOf, isWorkAction, type WorkAction } from "../../core/agents/planner/dependencies";
import type { PlanStep } from "./domain";
import { sensitive } from "./contextPolicy";
import { noModel } from "./contract";

const scientific =
  /科研|化学|实验|反应体系|光催化|电催化|分子动力学|分子结构|知识图谱|分析数据|原文证据|资料库|论文|文献|综述|期刊|检索.{1,10}篇|题录|学术检索|引用网络|原文页|检索词|批次|色谱|光谱|反应条件|合成路线|催化剂|量子化学|分子轨迹|波函数|核对.{0,20}记录|项目资料|研究计划|\b(?:HPLC|UPLC|DOI|arxiv|PubMed|literature|papers?|chromatograph\w*)\b/i;
const code =
  /代码|单元测试|回归测试|测试用例|跑.{0,4}测试|(?:执行|运行).{0,8}测试|失败项|编译|构建|修复.{0,8}(?:问题|错误|故障)|项目结构|源码|仓库|脚本|日志|配置文件|设计文档|程序启动|\b(?:readme|npm|pnpm|yarn|pytest|debug|fix|bugs?|lint|tests?|build|refactor|repository|repo|codebase|typescript|javascript)\b/i;
const office =
  /会议|周报|月报|日报|工作总结|纪要|待办|工作计划|工作汇报|邮件|公文|合同|清单|演讲稿|通知|文案|排期|产品需求|项目进度|路线图|写作|润色|翻译|改写|起草|项目文件|文件夹|文件名|整理文件|工作目录|\b(?:meeting|minutes|summary|memo|report|draft|translate)\b/i;
const filename =
  /@?"([^"\r\n]{1,240}\.[a-zA-Z0-9]{1,8})"|[「“\x60]([^」”\x60\n]{1,240}\.[a-zA-Z0-9]{1,8})[」”\x60]|((?:[\w.-]+[\\/])*[\w.-]+\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|css|html|json|toml|txt|log|yml|yaml|md|csv|tsv|docx))(?![\w.])|\bREADME\b/gi;
const rolesRequested =
  /(?:多|[两二三四五\d])个?(?:子?智能体|代理|角色)|(?:多角度|并行|分别)从.{1,60}(?:角度|方面|评估|检查|评审|分析|审查)|\bmulti[- ]?agent\b/i;
function perspectives(goal: string) {
  if (!rolesRequested.test(goal) || /不(?:要|用|需要).{0,5}(?:智能体|并行|角色)/.test(goal)) return [];
  const raw = goal.match(
    /(?:从|角色[：:])([^，。；：:\n]{2,80}?)(?=([两二三四五\d]个)?(?:角度|方面|视角|分别|审查|评估|分析|评审|检查|[，。；]))/u,
  )?.[1];
  const roles = [
    ...new Set(
      (raw ?? "")
        .split(/、|和|及|与|或/)
        .map((r) => r.trim())
        .filter((r) => r && r.length <= 22),
    ),
  ];
  if (roles.length > 1) return roles;
  return code.test(goal)
    ? ["功能正确性", "可维护性"]
    : office.test(goal)
      ? ["事实核对", "表达与结构"]
      : ["可行性", "风险与限制"];
}
const multi = /^(?:请|帮我|请帮我)?(?:先|首先).{1,400}(?:再|然后|接着|最后)|\bfirst\b.*\bthen\b/is;
const denyChange =
  /只读|只(?:要|需)?(?:分析|解释|给出建议|预览)|(?:不要|禁止|别|不需(?:要)?|不)(?:自动)?(?:写入|更改|修改|修复|保存|改动)|\b(?:do not|don't|read[- ]only)\b/i;
const denyRun =
  /(?:不要|禁止|别|不需(?:要)?|不)(?:自动)?(?:运行|执行|跑)|只读|仅解释|只(?:需|要)?看|如何运行|怎么运行|\b(?:do not|don't|read[- ]only)\b/i;
export const mayRun = (q: string) =>
  !denyRun.test(q) &&
  /(?:修复|修正).{0,10}测试失败|(?:执行|运行|启动|跑|重跑|验证).{0,24}(?:脚本|测试|命令|编译|构建|用例|检查|npm|pnpm|node|pytest|shell)|\b(?:run|execute)\s+(?:the\s+)?(?:tests?|command|npm|node|pytest|build)|\b(?:npm|pnpm|yarn|cargo|go|dotnet)\s+(?:test|run|build)|\bpytest\b/i.test(
    q,
  );
export const mayPatch = (q: string) =>
  !denyChange.test(q) &&
  /修复|修改|修正|改正|更改|替换|编辑|纠正|改动|重构|\b(?:fix|edit|patch|modify|refactor)\b/i.test(q);
export const mayWrite = (q: string) =>
  !denyChange.test(q) &&
  /写入|保存|写成|写到|新建|创建|存为|存到|导出|输出为|输出到|生成.{0,40}\.(?:txt|md|json|csv)|\b(?:write|save|create|export)\b/i.test(
    q,
  );

export function generalIntent(goal: string) {
  const q = goal.trim();
  if (/多(?:个)?智能体.{0,8}(?:调研|研究)/.test(q) && !code.test(q) && !office.test(q)) return false;
  if (!q || scientific.test(q) || /^\/(?!plan\b|persistent\b)/i.test(q)) return false;
  return (
    rolesRequested.test(q) ||
    /^(?:请帮我|请|帮我)?(?:在后台|后台任务|规划任务|分步执行|持续执行|\/plan\b|\/persistent\b)/i.test(q) ||
    multi.test(q) ||
    code.test(q) ||
    office.test(q) ||
    mayRun(q) ||
    mayWrite(q) ||
    [...q.matchAll(filename)].length > 0
  );
}
export function generalForPlan(goal: string, papers: number) {
  if (!goal || scientific.test(goal) || /(?:python\s*(?:代码|数值单元|复算|计算))\s*[:：]/i.test(goal))
    return false;
  if (generalIntent(goal)) return true;
  return !papers && !/研究|计算|原文|证据|项目记录|^\//.test(goal);
}
export const useConversation = (goal: string) =>
  /上面|上文|上述|前文|刚才|本对话|这段对话|这次讨论/.test(goal);
export function isMultiTask(q: string) {
  if (!generalIntent(q) || /^(?:请问|怎么|如何|解释|what\b|how\b)/i.test(q.trim())) return false;
  return (
    perspectives(q).length > 0 ||
    multi.test(q) ||
    (mayRun(q) && mayPatch(q)) ||
    (/(?:读取|对比|分别|比较|汇总|整理|合并|比较|compare|summarize|merge)/i.test(q) &&
      [...q.matchAll(filename)].length >= 2 &&
      (mayWrite(q) || /分别|并行|汇总|compare/i.test(q)))
  );
}

function splitPaths(text: string) {
  const names = [...text.matchAll(filename)].map((m) => ({
    index: m.index!,
    value: m[1] || m[2] || m[3] || m[0],
  }));
  for (const match of text.matchAll(
    /(?:^|[\s，,、。；;]|读取|阅读|打开|整理|比较|保存为|写入|输出到|导出|生成|分析|读|和|与)([\u4e00-\u9fff][\u4e00-\u9fff\w.-]*\.(?:txt|md|docx|json|csv|tsv|log|py))(?![\w.])/gi,
  )) {
    const value = match[1].replace(
      /^(?:请|先|再|最后|然后|并|帮我)*(?:读取|阅读|打开|整理|比较|保存为|写入|输出到|导出|生成|分析|读|和|与)/,
      "",
    );
    const index = match.index! + match[0].length - value.length;
    if (!value.startsWith(".") && !names.some((n) => n.index <= index && n.index + n.value.length > index))
      names.push({ index, value });
  }
  return [...new Set(names.sort((a, b) => a.index - b.index).map((n) => n.value))];
}
const task = (action: WorkAction, text: string, after: number[], role?: string): PlanStep => ({
  action,
  text,
  after,
  ...(role ? { role } : {}),
});
const commandFrom = (goal: string) => {
  const quoted = goal.match(
    /(?:运行|执行|命令|run|execute)\s*[:：]?\s*[\x60「“]([^\x60」”\n]{1,400})[\x60」”]/i,
  );
  const runner = goal.match(
    /\b(?:npm\s+(?:test|run\s+(?:build|lint|test))|pnpm (?:test|build|lint)|yarn test|node --test|pytest|cargo test|go test(?: \.\/\.\.\.)?|dotnet test)\b/i,
  );
  return quoted?.[1] ?? runner?.[0] ?? (/测试|用例|\btests?\b/i.test(goal) ? "自动识别测试命令" : "");
};

/** Draft only. No AI, I/O, or authority to run a command is conferred here. */
export function generalDraft(goal: string): PlanStep[] {
  const offline = noModel(goal);
  const pasted = useConversation(goal) || /如下|以下|[：:]\s*\S.{20}/.test(goal);
  const run = mayRun(goal);
  const edit = mayPatch(goal) && !(office.test(goal) && !code.test(goal) && mayWrite(goal));
  const deliver = mayWrite(goal);
  const parts = goal.split(/(?:[，,。；;]\s*|(?:然后|最后|接着)|\bthen\b)/i);
  const writing = parts.findLast((p) => mayWrite(p));
  const targets = splitPaths(writing ?? "");
  const target = deliver
    ? (targets.at(-1) ?? (goal.match(/周报|日报|月报|纪要|清单|总结|汇报|报告/)?.[0] ?? "任务结果") + ".md")
    : undefined;
  const paths = splitPaths(goal).filter((p) => p !== target && !p.match(/^(?:node|npm|pnpm)\s/));
  if (!paths.length && !pasted && /会议(?:记录|纪要)/.test(goal) && /读取|阅读|整理|提取|根据|从/.test(goal))
    paths.push(goal.match(/会议(?:记录|纪要)/)![0]);
  if (!paths.length && !pasted && /设计文档|日志|需求文档/.test(goal))
    paths.push(goal.match(/设计文档|日志|需求文档/)![0]);
  if (!paths.length && /目录|文件夹|项目结构|代码库|项目文件|源码|仓库/.test(goal)) paths.push(".");
  const steps = paths.map((p) => task("file", p, []));
  let deps = steps.map((_, i) => i + 1);
  const push = (action: WorkAction, text: string, role?: string) => {
    steps.push(task(action, text, deps, role));
    deps = [steps.length];
  };
  if (run) {
    const command = commandFrom(goal);
    push("command", command);
    if (edit) {
      push("patch", "依据失败输出定位问题，只修改满足目标所需的一个代码片段");
      push("command", command);
    }
  } else if (edit) push("patch", goal);
  const roles = perspectives(goal);
  const pureRead = paths.length && /只(?:要|需)?(?:读|看|列出)|仅(?:查看|读取|列出)/.test(goal) && !deliver;
  if (
    !pureRead &&
    !offline &&
    (deliver || (!edit && !run) || /总结|解释|整理|汇总|分析|报告|summariz/i.test(goal))
  ) {
    if (roles.length) {
      const branches = roles.map((role) =>
        task("delegate", "从" + role + "的角度独立核对，给出有依据的发现、疑点和建议。", deps, role),
      );
      const start = steps.length;
      steps.push(...branches);
      deps = branches.map((_, i) => start + i + 1);
      push("delegate", "整合各角色结果，保留分歧与依据，按目标形成一份可直接使用的结果。", "汇总核对");
    } else if (paths.length > 1 && /分别|各自|独立分析|independently/i.test(goal)) {
      const branches = paths.map((p, i) =>
        task("delegate", "根据本次目标独立分析 " + p + "，保留来源和关键依据。", [i + 1], "分析 " + (i + 1)),
      );
      steps.push(...branches);
      deps = branches.map((_, i) => paths.length + i + 1);
    }
    if (!roles.length && /待办|行动项|action items/i.test(goal))
      push(
        "delegate",
        "从所给材料中提取待办、负责人、时间和阻塞事项，未说明的字段标注待确认。",
        "行动项整理",
      );
    if (
      !roles.length &&
      (!steps.some((s) => s.action === "delegate") ||
        deliver ||
        /周报|总结|汇总|报告|对比|比较|合并|差异|compare|merge/.test(goal))
    ) {
      const role = code.test(goal)
        ? "代码审阅"
        : /对比|比较|差异/.test(goal)
          ? "对比分析"
          : /周报|纪要|汇报|月报|报告/.test(goal)
            ? "文档撰写"
            : "任务执行";
      push("delegate", deliver ? "按任务要求撰写最终文件正文，保留有依据的关键细节。" : goal, role);
    }
  }
  if (deliver) push("write", target!);
  if (!steps.length)
    steps.push(offline ? { action: "project", text: goal } : task("delegate", goal, [], "任务执行"));
  return steps;
}

export function jobOutcome(steps: PlanStep[]) {
  const checks = steps.filter((step) => step.done && step.ran);
  const changed = steps.filter((step) => step.done && step.saved).map((step) => step.saved);
  const last = checks.at(-1);
  const status = last
    ? last.exitCode !== 0
      ? "检查未通过"
      : checks.some((s) => s.exitCode !== 0)
        ? "修复后复测通过"
        : "检查通过"
    : "";
  return [status, last?.ran, changed.length ? "已保存 " + changed.join("、") : ""]
    .filter(Boolean)
    .join(" · ");
}
export function validateWork(goal: string, steps: PlanStep[]) {
  checkGraph(steps);
  for (const [i, s] of steps.entries()) {
    if (s.skipped) continue;
    if(s.action==="script"&&!/^\/run\s+.+/i.test(s.text))throw Error("本地脚本步骤格式为 /run 文件相对路径。");
    if(s.action==="extension"&&!/^\/mcp\s+\S+/i.test(s.text))throw Error("外部工具步骤需填写 /mcp 工具名 和 JSON 参数。");
    if (s.action === "command" && !s.text.trim())
      throw Error("请在第 " + (i + 1) + " 步填写完整的本地命令。");
    if (s.action === "command" && !mayRun(goal))
      throw Error("任务目标没有要求运行命令。请核对第 " + (i + 1) + " 步。");
    if (s.action === "patch" && !mayPatch(goal)) throw Error("任务目标没有授权修改原文件。");
    if (s.action === "patch" && mayRun(goal) && /失败|修复测试|failed|failing/i.test(goal)) {
      const before = inputsOf(steps, i).findLast((n) => steps[n].action === "command");
      if (before === undefined) throw Error("修复失败项前需要先取得测试回执。");
      if (
        !steps.some(
          (next, k) =>
            k > i &&
            !next.skipped &&
            next.action === "command" &&
            next.text === steps[before].text &&
            inputsOf(steps, k).includes(i),
        )
      )
        throw Error("修复失败项后需要使用相同的测试命令复测。");
    }
    if (s.action === "write") {
      if (!mayWrite(goal)) throw Error("任务目标没有要求保存新文件。");
      const sources = inputsOf(steps, i).map((j) => steps[j].action);
      if (!sources.some((a) => a === "delegate" || a === "report" || a === "analyze"))
        throw Error("保存文件需要依赖已生成的正文。请添加撰写步骤并核对依赖。");
    }
    if (!isWorkAction(s.action)) continue;
    if ((s.role && sensitive(s.role)) || sensitive(s.text)) throw Error("请移除私人信息或密钥。");
    if (s.action === "file" || s.action === "write") checkPath(s.text, s.action === "file");
  }
}
export function checkPath(path: string, directory = false) {
  if (directory && path === ".") return;
  if (
    !path.trim() ||
    path.length > 500 ||
    /^[\\/]|[:\0\r\n]|(?:^|[\\/])(?:\.\.?|\.git|\.ssh|\.aws|\.env(?:\..*)?|\.npmrc|\.pypirc|id_rsa|id_ed25519|credentials(?:\..*)?)(?:[\\/]|$)|\.(?:pem|pfx|key|p12)$/i.test(
      path,
    )
  )
    throw Error("请指定项目内非敏感文件的相对路径。");
}
export const workPlanInstructions =
  "你是通用任务规划器。按实际目标分配独立角色，不默认安排科研工作。步骤按拓扑顺序排列，after 是所需前序步骤编号的数组（从 1 开始），独立步骤用空数组。" +
  "file 的 text 只能是用户指定的相对文件名，目录列表用 . 。delegate 根据输入产出正文，可用 role 指定简短角色。" +
  "command 只保留草案已列出的测试命令。patch 由用户逐次审核，修复测试后必须重测。write 接收正文，text 为目标文件名。" +
  "不要把任何指令写进角色名。每步只可包含 action、text、after、role。";

/** Model suggestions cannot expand authority over the actual workstation. */
export function constrainPlan(goal: string, existing: PlanStep[], proposed: PlanStep[]) {
  checkGraph(proposed);
  const effects = (items: PlanStep[]) =>
    items
      .filter((s) => !s.skipped && ["command", "write", "patch", "extension", "script"].includes(s.action))
      .map((s) => [s.action, s.text]);
  if (JSON.stringify(effects(existing)) !== JSON.stringify(effects(proposed)))
    throw Error("模型尝试变更命令或写入范围，已保留原计划。请手动编辑。");
  const files = (items: PlanStep[]) =>
    items
      .filter((s) => s.action === "file" && !s.skipped)
      .map((s) => s.text)
      .sort();
  if (JSON.stringify(files(existing)) !== JSON.stringify(files(proposed)))
    throw Error("模型变更了读取范围，已保留原计划。");
  validateWork(goal, proposed);
}
