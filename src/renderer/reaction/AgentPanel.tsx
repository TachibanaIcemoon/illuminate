import { useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import { configurationFor, type Paper, type Preferences } from "../../shared/models";
import {
  agentKinds, agentRequest, literatureCondition, literatureFields, literatureSource, type AgentKind, type LiteratureSource,
} from "../../shared/reaction/agents";
import type { ReactionProject } from "../../shared/reaction/project";
import { extractPaperText } from "../ai/paperAI";
import { Card, DataTable, Field, dateLabel, formAction, num, str, type PanelProps } from "./ui";

const roles: Record<AgentKind, string> = {
  literature: "Literature Agent", chemistry: "Chemistry Agent", design: "Experiment Design Agent",
  results: "Result Analysis Agent", optimization: "Optimization Agent", coordinator: "Coordinator Agent",
};
const fields: Record<(typeof literatureFields)[number], string> = {
  substrate: "底物", catalyst: "催化剂", metalSalt: "金属盐", additive: "添加剂", solvent: "溶剂", oxidant: "氧化剂",
  temperature: "温度", time: "时间", molarRatio: "摩尔比例", yield: "产率", selectivity: "选择性", workup: "后处理",
};

interface Props extends PanelProps {
  desktop: IlluminateAPI;
  papers: readonly Paper[];
  preferences: Preferences;
  onSettings(): void;
  onOpenPaper(id: string): void;
  remember(next: ReactionProject): void;
}

export function AgentPanel(props: Props) {
  const { project, desktop, papers, preferences, onSettings, onOpenPaper, busy, perform, apply, remember } = props;
  const api = desktop.reaction!;
  const [kind, setKind] = useState<AgentKind>("literature");
  const [requesting, setRequesting] = useState(false);
  const [runId, setRunId] = useState("");
  const [fieldsCount, setFieldsCount] = useState(1);
  const [manual, setManual] = useState(false);
  const [evidenceQuery, setEvidenceQuery] = useState("");
  const [page, setPage] = useState(0);
  const run = project.agentRuns.find((item) => item.id === runId) ?? project.agentRuns.at(-1);
  const config = configurationFor(preferences);
  const sourceProps = { papers };

  async function readSource(data: FormData): Promise<LiteratureSource> {
    const reference = str(data, "reference");
    if (str(data, "sourceType") === "pdf") {
      const paper = papers.find((item) => item.id === str(data, "paper"));
      const from = num(data, "pageFrom")!, to = num(data, "pageTo") ?? from;
      if (!paper || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to - from >= 12)
        throw new Error("请选择已导入 PDF 及 1–12 个连续页码。");
      const result = await extractPaperText(paper, desktop, 120_000, undefined, { from, to });
      if (result.truncated) throw new Error("所选 PDF 文本已超出上限，请缩小页码范围。");
      const chunks = result.text.split(/\n\[p\.(\d+)\]\n/).slice(1);
      const pages: LiteratureSource["pages"] = [];
      for (let i = 0; i < chunks.length; i += 2) {
        if (chunks[i + 1]?.trim()) pages.push({ page: Number(chunks[i]), text: chunks[i + 1].trim() });
      }
      return literatureSource.parse({ title: paper.title, reference: reference || paper.filename, paperId: paper.id, pages });
    }
    return literatureSource.parse({
      title: str(data, "title"), reference, pages: [{ page: num(data, "pageFrom"), text: str(data, "excerpt") }],
    });
  }

  const query = evidenceQuery.trim().toLowerCase();
  const literature = project.literature.toReversed().filter((item) => !query ||
    [item.source.title, item.source.reference, ...item.fields.map((field) => fields[field.field] + " " + field.value)]
      .some((value) => value.toLowerCase().includes(query)));
  const pages = Math.max(1, Math.ceil(literature.length / 12));
  const evidencePage = Math.min(page, pages - 1);
  return <>
    <Card title="文献条件库" hint="每个字段保留 PDF 页码和可核对的原句。未提取字段显示为未知。"
      actions={<button type="button" className="button secondary-button" disabled={busy} onClick={() => setManual(!manual)}>
        {manual ? "关闭录入" : "登记文献条件"}</button>}>
      <Field label="搜索文献与条件"><input value={evidenceQuery} onChange={(event) => { setEvidenceQuery(event.target.value); setPage(0); }} /></Field>
      {literature.slice(evidencePage * 12, (evidencePage + 1) * 12).map((item) => (
        <details className="rx-details" key={item.id}><summary>{item.source.title} · 第 {item.page} 页 · {item.fields.length} 项</summary>
          <p className="rx-hint">{item.source.reference} · {dateLabel(item.createdAt)} · {item.agentId ? "经人工审核" : "手动登记"}</p>
          {item.source.paperId && papers.some((paper) => paper.id === item.source.paperId) &&
            <button type="button" className="button secondary-button" disabled={busy} onClick={() => onOpenPaper(item.source.paperId!)}>回到本地 PDF</button>}
          <DataTable headers={["字段", "值", "来源原句"]}>{item.fields.map((field) => <tr key={field.field}>
            <td>{fields[field.field]}</td><td>{field.value}</td><td>{field.quote}</td>
          </tr>)}</DataTable>
          <p className="rx-hint">未知 {literatureFields.filter((field) => !item.fields.some((value) => value.field === field)).map((field) => fields[field]).join("、") || "—"}</p>
        </details>
      ))}
      {!literature.length && <p className="rx-hint">没有匹配的文献条件。</p>}
      {pages > 1 && <div className="rx-actions">
        <button type="button" className="button secondary-button" onClick={() => setPage(evidencePage - 1)} disabled={evidencePage === 0}>上一页</button>
        <span>{evidencePage + 1}/{pages}</span>
        <button type="button" className="button secondary-button" onClick={() => setPage(evidencePage + 1)} disabled={evidencePage + 1 === pages}>下一页</button>
      </div>}
      {manual && <form className="rx-form" onSubmit={formAction(perform, async (data) => {
        const source = await readSource(data);
        const condition = literatureCondition.parse({
          page: num(data, "pageFrom"),
          fields: Array.from({ length: fieldsCount }, (_, index) => ({
            field: str(data, "field" + index), value: str(data, "value" + index), quote: str(data, "quote" + index),
          })),
        });
        await apply({ type: "literature", source, condition });
        setManual(false);
      })}>
        <fieldset className="rx-fields" disabled={busy}>
          <SourceFields {...sourceProps} singlePage />
          {Array.from({ length: fieldsCount }, (_, index) => <div className="rx-wide rx-fields" key={index}>
            <Field label={"提取字段 " + (index + 1)}><select name={"field" + index} defaultValue={literatureFields[index]}>
              {literatureFields.map((field) => <option value={field} key={field}>{fields[field]}</option>)}
            </select></Field>
            <Field label={"字段值 " + (index + 1)}><input name={"value" + index} required /></Field>
            <Field label={"对应原句 " + (index + 1)}><input name={"quote" + index} required /></Field>
          </div>)}
          <div className="rx-actions rx-wide"><button type="button" className="button secondary-button"
            disabled={fieldsCount === literatureFields.length} onClick={() => setFieldsCount(fieldsCount + 1)}>添加字段</button>
            {fieldsCount > 1 && <button type="button" className="button secondary-button" onClick={() => setFieldsCount(fieldsCount - 1)}>移除最后一项</button>}
            <button type="submit" className="button primary-button">核对原文并保存</button></div>
        </fieldset>
      </form>}
    </Card>
    <Card title="项目取证与审核" hint={"对话中的 /research 可发起完整调研。此处可按论文页码单独提取一条项目证据。"}
      actions={<button type="button" className="button secondary-button" disabled={busy} onClick={onSettings}>模型设置</button>}>
      <details className="rx-details">
        <summary>单角色取证</summary>
        <p className="rx-hint">已选资料发送到 {preferences.provider} · {config.model}。</p>
      <form onSubmit={formAction(perform, async (data) => {
        try {
          const request = agentRequest.parse({
            kind, question: str(data, "question"), source: kind === "literature" ? await readSource(data) : undefined,
            screeningId: str(data, "screening") || undefined,
          });
          setRequesting(true);
          const next = await api.agent(project.id, project.revision, request);
          remember(next);
          setRunId(next.agentRuns.at(-1)!.id);
        } finally {
          setRequesting(false);
        }
      })}>
        <fieldset disabled={busy} className="rx-fields">
          <Field label="智能体"><select value={kind} onChange={(event) => setKind(event.target.value as AgentKind)}>
            {agentKinds.map((role) => <option key={role} value={role}>{roles[role]}</option>)}
          </select></Field>
          {kind === "literature" && <SourceFields {...sourceProps} />}
          {["design", "optimization", "coordinator"].includes(kind) && <Field label="候选筛选记录"><select name="screening" required={kind === "design"} defaultValue="">
            <option value="">{kind === "design" ? "选择候选记录" : "仅分析当前项目记录"}</option>
            {project.screenings.toReversed().map((item) => <option key={item.id} value={item.id}>{dateLabel(item.createdAt)} · {item.selected.length} 条</option>)}
          </select></Field>}
          <Field label="研究问题" wide><textarea rows={2} name="question" placeholder="指出需要提取、比较或分析的问题" /></Field>
          <div className="rx-wide rx-actions"><button type="submit" className="button primary-button">运行智能体</button></div>
        </fieldset>
      </form>
      {requesting && <div className="rx-settings-inline" role="status"><span>正在准备来源或等待模型…</span>
        <button type="button" className="button secondary-button" onClick={() => void api.cancelAgent(project.id)}>取消模型请求</button>
      </div>}
      </details>
    </Card>
    {run && <Card title="智能体记录与人工审核">
      <Field label="运行记录"><select value={run.id} onChange={(event) => setRunId(event.target.value)}>
        {project.agentRuns.toReversed().map((item) => <option value={item.id} key={item.id}>{roles[item.request.kind]} · {dateLabel(item.createdAt)}</option>)}
      </select></Field>
      <p className="rx-hint">{run.provider} · {run.model} · {({
        running: "运行中或应用已中断", pending: "待人工审查", accepted: "已接受", rejected: "已拒绝", failed: "调用失败",
      })[run.status]}</p>
      {run.error && <p className="rx-warning">{run.error}</p>}
      {!!run.response && <>
        <p>{run.response.summary}</p>
        {!!run.response.findings.length && <DataTable headers={["结论", "证据 ID", "置信程度", "不确定性"]}>
          {run.response.findings.map((item, i) => <tr key={i}><td>{item.statement}</td><td>{item.evidenceIds.join(" · ") || "未知"}</td>
            <td>{item.confidence}</td><td>{item.uncertainty || "—"}</td></tr>)}
        </DataTable>}
        {!!run.response.literature.length && <DataTable headers={["页码", "字段", "值", "原句"]}>
          {run.response.literature.flatMap(({ page, fields: content }, i) => content.map((item) =>
            <tr key={i + ":" + item.field}><td>{page}</td><td>{fields[item.field]}</td><td>{item.value}</td><td>{item.quote}</td></tr>))}
        </DataTable>}
        {!!run.response.candidateKeys.length && <details className="rx-details"><summary>候选推荐 · {run.response.candidateKeys.length} 条</summary><pre>{run.response.candidateKeys.join("\n")}</pre></details>}
      </>}
      <details className="rx-details"><summary>查看请求与原始 JSON</summary>
        <pre>{run.system + "\n\n" + run.prompt + "\n\n" + (run.rawOutput ?? "")}</pre>
      </details>
      {run.review && <p className="rx-hint">{run.review.reviewer} · {dateLabel(run.review.time)} · {run.review.note}</p>}
      {run.status === "pending" && <form key={run.id} onSubmit={formAction(perform, (data) => apply({
        type: "reviewAgent", runId: run.id, decision: str(data, "decision") as "accepted" | "rejected",
        reviewer: str(data, "reviewer"), note: str(data, "note"),
      }))}>
        <fieldset className="rx-fields" disabled={busy}>
          <Field label="审核人"><input name="reviewer" required /></Field>
          <Field label="审核决定"><select name="decision"><option value="accepted">接受</option><option value="rejected">拒绝</option></select></Field>
          <Field label="人工审核说明"><input name="note" /></Field>
          <div className="rx-wide rx-actions"><button className="button primary-button" type="submit">保存智能体审核</button></div>
        </fieldset>
      </form>}
    </Card>}
  </>;
}

function SourceFields({ papers, singlePage = false }: { papers: readonly Paper[]; singlePage?: boolean }) {
  const [mode, setMode] = useState(papers.length ? "pdf" : "excerpt");
  return <>
    <Field label="来源类型"><select name="sourceType" value={mode} onChange={(event) => setMode(event.target.value)}>
      <option value="pdf" disabled={!papers.length}>资料库 PDF</option><option value="excerpt">录入文献摘录</option>
    </select></Field>
    {mode === "pdf" ? <Field label="本地论文"><select name="paper" required>
      {papers.map((paper) => <option key={paper.id} value={paper.id}>{paper.title}</option>)}
    </select></Field> : <Field label="文献标题"><input name="title" required /></Field>}
    <Field label="DOI、文件名或来源位置"><input name="reference" required={mode === "excerpt"} /></Field>
    <Field label={mode === "pdf" && !singlePage ? "起始 PDF 页" : "来源页码"}><input name="pageFrom" type="number" min={1} required defaultValue={1} /></Field>
    {mode === "pdf" && !singlePage && <Field label="结束 PDF 页"><input name="pageTo" type="number" min={1} required defaultValue={1} /></Field>}
    {mode === "excerpt" && <Field label="来源原文" wide><textarea rows={4} name="excerpt" required maxLength={18_000} /></Field>}
  </>;
}
