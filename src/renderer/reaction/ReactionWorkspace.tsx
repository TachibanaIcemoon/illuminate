import { useEffect, useRef, useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper, Preferences } from "../../shared/models";
import { demoTemplate } from "../../shared/reaction/demo";
import { isPhotoreactionProject, photoreactionTemplate } from "../../shared/reaction/photoreaction-bo";
import { createProjectInput, type CreateProject, type ReactionProject, type ReactionProjectSummary } from "../../shared/reaction/project";
import { Icon } from "../components/Icon";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { SpacePanel } from "./SpacePanel";
import { DesignPanel } from "./DesignPanel";
import { BatchesPanel } from "./BatchesPanel";
import { UplcPanel } from "./UplcPanel";
import { ResultsPanel } from "./ResultsPanel";
import { AgentPanel } from "./AgentPanel";
import { OptimizationPanel } from "./OptimizationPanel";
import { encoder } from "./files";
import { Card, DataTable, Field, dateLabel, errorText, formAction, num, str, type PanelProps } from "./ui";
import "./reaction.css";

const tabs = [
  ["overview", "项目"],
  ["literature", "文献证据"],
  ["space", "化学空间"],
  ["design", "实验设计"],
  ["batch", "批次执行"],
  ["uplc", "HPLC / UPLC"],
  ["results", "结果分析"],
  ["optimizer", "优化"],
] as const;
type Tab = (typeof tabs)[number][0];
const selectionKey = "illuminate:reaction-project";

const AUDIT_ACTIONS: Record<string, string> = {
  create: "创建项目", edit: "编辑项目信息", space: "更新化学空间", screen: "筛选实验设计", batch: "创建实验批次",
  approveBatch: "批准批次", startBatch: "开始批次", cancelBatch: "取消批次", saveRecord: "保存实验记录",
  finishBatch: "完成批次", calibration: "保存校准", quantify: "定量分析", literature: "添加文献证据",
  reviewAgent: "审阅智能体建议", optimize: "运行优化", reviewOptimization: "审阅优化建议",
  agentStart: "启动文献智能体", agentApply: "应用智能体结果", review: "审阅", restore: "从备份恢复",
};
function auditActionLabel(action: string): string {
  return AUDIT_ACTIONS[action] ?? action;
}

interface WorkspaceProps {
  desktop?: IlluminateAPI;
  papers: readonly Paper[];
  preferences: Preferences;
  requestedProjectID?: string;
  onSettings(): void;
  onOpenPaper(id: string): void;
  onResearchSkill(): void;
  onOpenHplc?: () => void;
}

export function ReactionWorkspace(props: WorkspaceProps) {
  const api = props.desktop?.reaction;
  const [projects, setProjects] = useState<ReactionProjectSummary[]>([]);
  const [project, setProject] = useState<ReactionProject>();
  useWorkspaceResearchSource("reaction", project?.id, project?.name, "reaction");
  const [unreadable, setUnreadable] = useState(0);
  const [creating, setCreating] = useState(false);
  const [templateDraft, setTemplateDraft] = useState<CreateProject>();
  const [tab, setTab] = useState<Tab>("overview");
  const [loading, setLoading] = useState(!!api);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const operating = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function remember(next: ReactionProject) {
    if (!mounted.current) return;
    const { id, name, updatedAt, isDemo } = next;
    setProject(next);
    setProjects((items) => [{ id, name, updatedAt, isDemo }, ...items.filter((item) => item.id !== id)]);
    try { localStorage.setItem(selectionKey, id); } catch { /* desktop storage remains available */ }
  }

  useEffect(() => {
    if (!api) return;
    let ignored = false;
    void (async () => {
      try {
        const { projects, unreadable } = await api.list();
        if (ignored) return;
        setProjects(projects);
        setUnreadable(unreadable.length);
        let selected: string | null = null;
        try { selected = localStorage.getItem(selectionKey); } catch { /* use most recent project */ }
        const requested = props.requestedProjectID;
        const initial = requested
          ? projects.find((item) => item.id === requested)
          : projects.find((item) => item.id === selected) ?? projects[0];
        if (requested && !initial) throw new Error("绑定的反应项目无法读取。");
        if (initial) {
          const next = await api.get(initial.id);
          if (!ignored) remember(next);
        }
      } catch (error) {
        if (!ignored) setNotice({ text: errorText(error), error: true });
      } finally {
        if (!ignored) setLoading(false);
      }
    })();
    return () => { ignored = true; };
  }, [api, props.requestedProjectID]);

  const perform: PanelProps["perform"] = (work) => {
    if (operating.current) return;
    operating.current = true;
    setBusy(true);
    setNotice(undefined);
    void Promise.resolve().then(work).catch((error) => {
      if (mounted.current) setNotice({ text: errorText(error), error: true });
    }).finally(() => {
      operating.current = false;
      if (mounted.current) setBusy(false);
    });
  };

  if (!api || !props.desktop) return <div className="workspace-empty-state"><Icon name="flask" size={36} />
    <h2>Reaction Research</h2><p>请在 illuminate 桌面版中打开反应项目。</p></div>;

  const choose = (id: string) => perform(async () => {
    remember(await api.get(id));
    setCreating(false);
    setTemplateDraft(undefined);
    setTab("overview");
  });
  const restore = (file: File) => perform(async () => {
    if (file.size > 32 * 1024 * 1024) throw new Error("反应项目备份超过 32 MB。");
    remember(await api.restore(await file.text()));
    setCreating(false);
    setTemplateDraft(undefined);
    setTab("overview");
    setNotice({ text: "已从备份创建独立项目。", error: false });
  });
  const createDemo = () => perform(async () => {
    remember(await api.create(demoTemplate));
    setCreating(false);
    setTemplateDraft(undefined);
    setTab("overview");
  });
  const createPhotoreaction = () => perform(async () => {
    remember(await api.create(photoreactionTemplate));
    setCreating(false);
    setTemplateDraft(undefined);
    setTab("overview");
  });

  const panel: PanelProps | undefined = project && {
    project, busy, perform,
    apply: async (command) => {
      const next = await api.apply(project.id, project.revision, command);
      remember(next);
      return next;
    },
    save: async (name, format, bytes) => {
      if (await api.export(name, format, bytes)) setNotice({ text: "文件已保存。", error: false });
    },
  };
  return (
    <div className="rx-workspace">
      <div className="rx-navigation glass-surface">
      <header className="rx-toolbar" aria-label="反应项目工具栏">
        <div className="rx-project-picker">
          <Icon name="flask" size={18} />
          {projects.length ? <select aria-label="切换反应项目" value={project?.id ?? ""} disabled={busy || loading}
            onChange={(event) => choose(event.target.value)}>
            {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select> : <span>反应项目</span>}
        </div>
        <div className="rx-actions">
          {props.onOpenHplc && (
            <button className="button secondary-button" type="button" disabled={busy || loading}
              onClick={props.onOpenHplc}>进入 HPLC 色谱分析 (/hplc)</button>
          )}
          <button className="button secondary-button" type="button" disabled={busy || loading}
            onClick={props.onResearchSkill}>在对话中调研</button>
          <label className="button secondary-button rx-file-button">恢复备份
            <input type="file" accept=".json,application/json" aria-label="恢复反应项目备份" disabled={busy || loading}
              onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) restore(file); }} />
          </label>
          <button className="button primary-button" type="button" disabled={busy || loading}
            onClick={() => {
              setCreating((value) => !value);
              setTemplateDraft(undefined);
            }}>{creating ? "关闭表单" : "新建反应项目"}</button>
        </div>
      </header>
      {!loading && !creating && panel && (
        <nav className="rx-tabs" aria-label="反应研究步骤">
          {tabs.map(([id, title]) => <button key={id} type="button" aria-current={id === tab ? "page" : undefined}
            disabled={busy} onClick={() => { setTab(id); setNotice(undefined); }}>{title}</button>)}
        </nav>
      )}
      </div>
      {notice && <div className="rx-status" data-error={notice.error} role={notice.error ? "alert" : "status"}>
        <span>{notice.text}</span><button className="icon-button" type="button" aria-label="关闭提示" onClick={() => setNotice(undefined)}><Icon name="close" /></button>
        {notice.error && project && <button className="button secondary-button" type="button" disabled={busy} onClick={() => choose(project.id)}>刷新项目</button>}
      </div>}
      {unreadable > 0 && <p className="rx-warning">{unreadable} 个项目文件无法读取，可从备份恢复。</p>}
      {loading ? <div className="workspace-empty-state" role="status">正在读取反应项目…</div> : creating || !panel ? (
        <div className="rx-content">
          <Card
            title="光化学多目标贝叶斯优化标准模板"
            hint="预置 6 维光化学条件空间（溶剂体系 / i-Pr2NEt / HOAc / 光敏剂 / 光强 / 时间）、核验外标校准曲线、8 组初始 DoE 探索基线与首轮 Matérn 5/2 GP-EI 推荐，支持导出 2000 µL 恒定体积配液工单并从 /hplc 一键回填实测批次。"
            actions={
              <>
                <button className="button primary-button" type="button" onClick={createPhotoreaction} disabled={busy}>
                  新建二苯甲酮光还原多目标 BO 项目
                </button>
                <button className="button secondary-button" type="button" onClick={createDemo} disabled={busy}>
                  打开 5-HMF → FFCA 演示
                </button>
              </>
            }
          >
            <div className="rx-settings-inline">
              <span className="rx-pill">6 维光化学空间（4,800 候选）</span>
              <span className="rx-pill">2000 µL 恒定体积旋盖配液工单</span>
              <span className="rx-pill">HPLC → Reaction 一键定量回填</span>
              <span className="rx-pill">Matérn 5/2 多目标 GP-EI</span>
            </div>
          </Card>
          <Card title="新建反应项目" hint="从反应简介开始，或一键载入光还原 BO 模板后按需自定义项目名称与目标。试剂、实验记录和分析结果将保存在当前项目中。"
            actions={
              <>
                <button className="button secondary-button" type="button" disabled={busy}
                  onClick={() => setTemplateDraft(photoreactionTemplate)}>载入光还原 BO 模板</button>
                {templateDraft && (
                  <button className="button secondary-button" type="button" disabled={busy}
                    onClick={() => setTemplateDraft(undefined)}>清空模板预填</button>
                )}
                <button className="button secondary-button" type="button" onClick={createDemo} disabled={busy}>打开 5-HMF → FFCA 演示</button>
              </>
            }>
            <ProjectForm
              key={templateDraft ? "photoreaction-draft" : "blank-draft"}
              seed={templateDraft}
              busy={busy}
              onSubmit={formAction(perform, async (data) => {
                const parsed = projectFromForm(data);
                const payload: CreateProject = templateDraft
                  ? { ...templateDraft, name: parsed.name, reaction: parsed.reaction }
                  : parsed;
                remember(await api.create(payload));
                setCreating(false);
                setTemplateDraft(undefined);
                setTab("overview");
              })}
            />
          </Card>
        </div>
      ) : (
          <div className="rx-content" key={panel.project.id + ":" + tab}>
            {panel.project.isDemo && (
              <p className="rx-demo">
                {isPhotoreactionProject(panel.project)
                  ? "二苯甲酮光还原偶联多目标贝叶斯优化模板 · 已预置 6 维光化学空间、核验外标曲线、8 组初始 DoE 探索基线与首轮 Matérn 5/2 GP-EI 推荐，可在「UPLC / HPLC 定量」页一键回填实测 HPLC 批次闭环迭代。"
                  : "5-HMF → FFCA 演示项目 · 内置批次和峰面积为合成数据。"}
              </p>
            )}
            {tab === "overview" && <Overview {...panel} go={setTab} />}
            {tab === "space" && <SpacePanel {...panel} />}
            {tab === "design" && <DesignPanel {...panel} onBatch={() => setTab("batch")} />}
            {tab === "batch" && <BatchesPanel {...panel} onUplc={() => setTab("uplc")} />}
            {tab === "uplc" && <UplcPanel {...panel} hplc={props.desktop.hplc} onOpenHplc={props.onOpenHplc} />}
            {tab === "results" && <ResultsPanel {...panel} />}
            {tab === "optimizer" && <OptimizationPanel {...panel} onDesign={() => setTab("design")} />}
            {tab === "literature" && <AgentPanel {...panel} {...props} desktop={props.desktop}
              remember={remember} />}
          </div>
      )}
    </div>
  );
}

function projectFromForm(data: FormData) {
  return createProjectInput.parse({
    name: str(data, "projectName"),
    reaction: {
      name: str(data, "reaction"), reactants: str(data, "reactants"), product: str(data, "product"),
      catalyst: str(data, "catalyst"), solvent: str(data, "solvent"), oxidant: str(data, "oxidant"),
      temperatureC: num(data, "temperatureC"), durationMin: num(data, "durationMin"),
      otherVariables: str(data, "otherVariables"), goal: str(data, "goal"),
    },
  });
}

function ProjectForm({ project, seed, busy, onSubmit }: {
  project?: ReactionProject; seed?: CreateProject; busy: boolean; onSubmit: React.FormEventHandler<HTMLFormElement>;
}) {
  const info = project?.reaction ?? seed?.reaction;
  const defaultName = project?.name ?? seed?.name;
  return (
    <form className="rx-form" onSubmit={onSubmit}>
      <fieldset disabled={busy} className="rx-fields">
        <Field label="项目名称"><input name="projectName" required maxLength={180} defaultValue={defaultName} /></Field>
        <Field label="反应名称"><input name="reaction" required maxLength={180} defaultValue={info?.name} /></Field>
        <Field label="反应物"><input name="reactants" defaultValue={info?.reactants} /></Field>
        <Field label="目标产物"><input name="product" defaultValue={info?.product} /></Field>
        <Field label="催化剂"><input name="catalyst" defaultValue={info?.catalyst} /></Field>
        <Field label="溶剂"><input name="solvent" defaultValue={info?.solvent} /></Field>
        <Field label="氧化剂或其他试剂"><input name="oxidant" defaultValue={info?.oxidant} /></Field>
        <Field label="温度（°C）"><input type="number" name="temperatureC" step="any" min={-273.15} defaultValue={info?.temperatureC} /></Field>
        <Field label="时间（min）"><input type="number" name="durationMin" step="any" min={0} defaultValue={info?.durationMin} /></Field>
        <Field label="优化目标"><input name="goal" defaultValue={info?.goal} /></Field>
        <Field label="其他实验变量" wide><textarea name="otherVariables" rows={2} defaultValue={info?.otherVariables} /></Field>
        <div className="rx-wide rx-actions"><button className="button primary-button" type="submit">
          {project ? "保存项目信息" : seed ? "按光还原 BO 模板创建项目" : "创建项目"}
        </button></div>
      </fieldset>
    </form>
  );
}

function Overview({ project, busy, apply, perform, save, go }: PanelProps & { go(tab: Tab): void }) {
  return (
    <>
      <div className="rx-hero">
        <div><p>反应项目</p><h2>{project.name}</h2><div>{project.reaction.name}{project.reaction.goal && " · " + project.reaction.goal}</div></div>
        <button className="button secondary-button" type="button" disabled={busy}
          onClick={() => perform(() => save("反应项目备份-" + project.id.slice(0, 8), "json", encoder.encode(JSON.stringify(project))))}>
          导出项目备份
        </button>
      </div>
      <div className="rx-metrics">
        {([
          ["文献证据", project.literature.length, "literature"],
          ["试剂", project.space.reagents.length, "space"],
          ["实验批次", project.batches.length, "batch"],
          ["定量记录", project.results.length, "results"],
          ["优化轮次", project.optimizationRuns.length, "optimizer"],
        ] as const).map(([label, value, tab]) => <button key={tab} type="button" onClick={() => go(tab)} disabled={busy}>
          <span>{label}</span><strong>{value}</strong>
        </button>)}
      </div>
      <Card title="反应详情">
        <ProjectForm project={project} busy={busy} onSubmit={formAction(perform, (data) => {
          const input = projectFromForm(data);
          return apply({ type: "edit", name: input.name, reaction: input.reaction });
        })} />
      </Card>
      <Card title="研究历史">
        <p className="rx-hint">项目版本 {project.revision} · 历史化学空间 {project.spaceHistory.length} 版 · 历史项目信息 {project.metadataHistory.length} 版</p>
        <DataTable headers={["时间", "版本", "操作", "对象"]}>
          {project.audit.slice(-40).reverse().map((entry) => <tr key={entry.revision}>
            <td>{dateLabel(entry.at)}</td><td>{entry.revision}</td><td>{auditActionLabel(entry.action)}</td><td><code>{entry.subject}</code></td>
          </tr>)}
        </DataTable>
      </Card>
    </>
  );
}
