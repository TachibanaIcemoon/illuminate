import { useState } from "react";
import { previouslyDesigned } from "../../shared/reaction/project";
import { batchRequest, designRequest, exclusionReasons, type Candidate, type Screening } from "../../shared/reaction/schema";
import { conditionExclusion } from "../../shared/reaction/space";
import { csvBytes, type Cells, xlsxBytes } from "./files";
import { Card, DataTable, Field, csvList, dateLabel, formAction, formatCondition, num, str, type PanelProps } from "./ui";

const methods = {
  cartesian: "笛卡尔组合", oneFactor: "单因素 OFAT", factorial: "全因子设计",
  orthogonal: "正交设计", doe: "DOE · 最大距离抽样",
};
const exclusions: Record<(typeof exclusionReasons)[number], string> = {
  duplicate: "重复", unavailable: "试剂不可用", safety: "安全", feasibility: "不可行", previous: "已有实验", sample: "DOE 未抽中",
};
type Source = { id: string; kind: "screening" | "agent" | "optimization"; title: string; candidates: Candidate[]; screening?: Screening };

export function DesignPanel(props: PanelProps & { onBatch(): void }) {
  const { project, apply, perform, busy } = props;
  const [sourceId, setSourceId] = useState("");
  const [method, setMethod] = useState<keyof typeof methods>("cartesian");
  const sources: Source[] = [
    ...project.screenings.toReversed().map((screening): Source => ({
      id: screening.id, kind: "screening", title: methods[screening.request.design] + " · " + dateLabel(screening.createdAt),
      candidates: screening.selected, screening,
    })),
    ...project.agentRuns.filter((run) => run.status === "accepted" && !!run.response?.candidateKeys.length).toReversed().map((run): Source => {
      const keys = new Set(run.response?.candidateKeys);
      return {
        id: run.id, kind: "agent", title: "已审核 AI · " + dateLabel(run.createdAt),
        candidates: project.screenings.find((screening) => screening.id === run.request.screeningId)?.selected
          .filter((candidate) => keys.has(candidate.key)) ?? [],
      };
    }),
    ...project.optimizationRuns.filter((run) => run.review?.decision === "accepted").toReversed().map((run): Source => ({
      id: run.id, kind: "optimization", title: "已审核优化 · " + dateLabel(run.createdAt), candidates: run.recommendations,
    })),
  ];
  const source = sources.find((s) => s.id === sourceId) ?? sources[0];
  return <>
    <Card title="生成候选空间" hint="从当前变量生成条件，排除重复、不可用、约束冲突与已进入批次的条件。">
      <form onSubmit={formAction(perform, async (data) => {
        const request = designRequest.parse({ design: method, sampleSize: num(data, "sampleSize"), repeats: num(data, "repeats") });
        const next = await apply({ type: "screen", request });
        setSourceId(next.screenings.at(-1)!.id);
      })}>
        <fieldset className="rx-fields" disabled={busy}>
          <Field label="设计方法"><select value={method} onChange={(event) => setMethod(event.target.value as keyof typeof methods)}>
            {Object.entries(methods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></Field>
          {method === "doe" && <Field label="DOE 目标样本数"><input name="sampleSize" type="number" min={1} max={384} defaultValue={12} required /></Field>}
          <Field label="建议平行次数"><input name="repeats" type="number" min={1} max={12} defaultValue={1} required /></Field>
          <div className="rx-wide rx-actions"><button type="submit" className="button primary-button">生成候选条件</button></div>
        </fieldset>
      </form>
    </Card>
    {source && <>
      <Card title="候选来源">
        <Field label="筛选记录、已审核智能体或已审核优化">
          <select value={source.id} onChange={(event) => setSourceId(event.target.value)} disabled={busy}>
            {sources.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
          </select>
        </Field>
      </Card>
      <CandidateSelection key={source.id} {...props} source={source} />
    </>}
  </>;
}

function CandidateSelection({ project, busy, perform, apply, save, source, onBatch }: PanelProps & { source: Source; onBatch(): void }) {
  const [chosen, setChosen] = useState(new Set<string>());
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const previous = previouslyDesigned(project);
  const available = source.candidates.filter((candidate) => !previous.has(candidate.key) && !conditionExclusion(project.space, candidate.values));
  const filtered = available.filter((item) => formatCondition(item.values).toLowerCase().includes(query.toLowerCase().trim()));
  const shown = filtered.slice(page * 18, (page + 1) * 18);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 18));
  const headers = [...new Set(available.flatMap((item) => Object.keys(item.values)))];
  const screened = source.screening;
  const set = (keys: string[], enable: boolean) => setChosen((initial) => {
    const next = new Set(initial);
    for (const key of keys) {
      if (enable && next.size < 384) next.add(key);
      else if (!enable) next.delete(key);
    }
    return next;
  });
  const table: Cells = [["key", ...headers], ...available.map(({ key, values }) => [key, ...headers.map((h) => values[h])])];
  return <>
    <Card title="候选条件" actions={<>
      <button type="button" className="button secondary-button" disabled={busy || !available.length}
        onClick={() => perform(() => save("候选实验条件", "csv", csvBytes(table)))}>导出 CSV</button>
      <button type="button" className="button secondary-button" disabled={busy || !available.length}
        onClick={() => perform(() => save("候选实验条件", "xlsx", xlsxBytes(table)))}>导出 Excel</button>
    </>}>
      <div className="rx-metrics">
        {screened && <><div><span>理论组合</span><strong>{screened.theoretical}</strong></div><div><span>筛选排除</span><strong>{screened.filtered.length}</strong></div></>}
        <div><span>当前可选</span><strong>{available.length}</strong></div><div><span>已选择</span><strong>{chosen.size}</strong></div>
      </div>
      {screened && <details className="rx-details"><summary>筛选说明 · 空间版本 {screened.spaceRevision}</summary>
        <ul className="rx-list">{exclusionReasons.map((reason) => <li key={reason}>
          {exclusions[reason]} · {screened.filtered.filter((item) => item.reason === reason).length}
        </li>)}</ul>
        {screened.filtered.length > 0 && <button type="button" className="button secondary-button" disabled={busy} onClick={() => perform(() => save(
          "筛选排除记录", "csv", csvBytes([["key", "reason", "detail"], ...screened.filtered.map((item) => [item.candidateKey, item.reason, item.detail])]),
        ))}>导出全部筛选记录</button>}
      </details>}
      {available.length ? <>
        <div className="rx-between">
          <Field label="过滤候选"><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} placeholder="变量或水平" /></Field>
          <div className="rx-actions">
            <button type="button" className="button secondary-button" onClick={() => set(shown.map((c) => c.key), true)} disabled={busy || !shown.length}>选择本页</button>
            <button type="button" className="button secondary-button" onClick={() => setChosen(new Set())} disabled={busy || !chosen.size}>清空选择</button>
          </div>
        </div>
        <DataTable headers={["选择", ...headers]}>
          {shown.map((item, i) => <tr key={item.key}>
            <td><input type="checkbox" aria-label={"选择条件 " + (i + 1 + page * 18)} checked={chosen.has(item.key)} disabled={busy}
              onChange={(event) => set([item.key], event.target.checked)} /></td>
            {headers.map((key) => <td key={key}>{item.values[key]}</td>)}
          </tr>)}
        </DataTable>
        {pageCount > 1 && <div className="rx-actions">
          <button type="button" className="button secondary-button" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          <span>{page + 1}/{pageCount}</span>
          <button type="button" className="button secondary-button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </> : <p className="rx-hint">没有符合当前约束的未用条件。可调整变量或重新生成筛选。</p>}
    </Card>
    {available.length > 0 && <Card title="创建实验批次草稿" hint="固定投料使用化学空间中的试剂编号。缺少分子量、浓度或用量的实验会标出问题并暂停审核。">
      <form onSubmit={formAction(perform, async (data) => {
        const request = batchRequest.parse({
          name: str(data, "name"), source: source.kind, sourceId: source.id, keys: [...chosen],
          repeats: num(data, "repeats"), mode: str(data, "mode"), placement: str(data, "placement"),
          fixedCodes: csvList(str(data, "fixed")), referenceMmol: num(data, "reference"),
          operator: str(data, "operator"), protocol: str(data, "protocol"),
        });
        await apply({ type: "batch", request });
        onBatch();
      })}>
        <fieldset className="rx-fields" disabled={busy}>
          <Field label="批次名称"><input name="name" required /></Field>
          <Field label="平行次数"><input name="repeats" type="number" min={1} max={12} defaultValue={screened?.request.repeats ?? 1} required /></Field>
          <Field label="执行方式"><select name="mode"><option value="manual">人工执行</option><option value="simulation">软件模拟</option></select></Field>
          <Field label="位置分配"><select name="placement"><option value="wells">96 孔板</option><option value="tubes">反应管</option></select></Field>
          <Field label="固定试剂编号"><input name="fixed" placeholder="HMF, SOLV-01" /></Field>
          <Field label="参照物投料（mmol）"><input name="reference" type="number" step="any" min={0} required /></Field>
          <Field label="计划执行人"><input name="operator" required /></Field>
          <Field label="操作步骤" wide><textarea name="protocol" rows={3} placeholder="由实验人员录入并审核操作步骤" /></Field>
          <div className="rx-actions rx-wide"><button type="submit" className="button primary-button" disabled={!chosen.size}>创建批次草稿</button></div>
        </fieldset>
      </form>
    </Card>}
  </>;
}
