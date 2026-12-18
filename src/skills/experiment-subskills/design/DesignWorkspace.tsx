import React, { useEffect, useMemo, useState } from "react";
import {
  ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
  consumeLiteratureDesignHandoff,
  type LiteratureDesignHandoffPayload,
} from "../../../shared/literature/designHandoff";
import {
  DESIGN_PRESET_TEMPLATES,
  exportDesignToCsv,
  exportDesignToJson,
  exportDesignToTsv,
  generateDesignPlan,
  parseNaturalLanguageDesignGoal,
  parseNaturalLanguageDesignGoalWithAI,
  recalculateDesignPlan,
  type DesignAIAdapter,
} from "../../../shared/unified-skills/doe-engine";
import type {
  StoichiometryReagentInput,
  StoichiometryReagentRole,
} from "../../../shared/scientific-engines/stoichiometryWeighing";
import type {
  DesignFactor,
  DesignMatrixRow,
  DesignPlanPayload,
  DesignPlanRequest,
  DoEMethod,
  FactorVariableKind,
  FixedConditionItem,
  ReagentSpec,
} from "../../../shared/unified-skills/types";
import { loadProjectDesigns, persistDesignToProjectStore } from "./executor";
import { GreenStoichiometryPanel } from "./GreenStoichiometryPanel";
import { OptimalDoeAndRsmPanel } from "./OptimalDoeAndRsmPanel";
import { SafetyQuenchAndSchlenkPanel } from "./SafetyQuenchAndSchlenkPanel";
import "./design.css";

export interface DesignWorkspaceProps {
  projectId?: string;
  experimentId?: string;
  ai?: DesignAIAdapter;
  initialDesign?: DesignPlanPayload;
  onSaveDesign?: (design: DesignPlanPayload) => void;
  onNavigateToSkill?: (skillId: string, subpageId?: string) => void;
}

const DOE_METHOD_OPTIONS: ReadonlyArray<{
  id: DoEMethod;
  name: string;
  desc: string;
}> = [
  {
    id: "full_factorial",
    name: "Full Factorial 全因子",
    desc: "考察全部因子水平笛卡尔组合，适合 2–4 因子完整交互效应解析",
  },
  {
    id: "fractional_factorial",
    name: "Fractional 2^(k-p) 部分因子",
    desc: "Box-Hunter 最小低阶混杂生成元，报告精确分辨度 III / IV / V",
  },
  {
    id: "plackett_burman",
    name: "Plackett-Burman 正交筛选",
    desc: "N = 4..24 Hadamard/Paley 循环矩阵，高效筛选多因子显著主效应",
  },
  {
    id: "latin_hypercube",
    name: "Latin Hypercube 拉丁超立方",
    desc: "Maximin 空间填充一维等概率分层采样，连续/混合变量首轮首选",
  },
  {
    id: "sobol",
    name: "Sobol QMC 低差异序列",
    desc: "Joe-Kuo Base-2 准蒙特卡洛序列 (16 维)，严格满足二进网格平衡",
  },
];

function triggerTextDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function normalizeCoordForPlot(
  value: number | string | undefined,
  factor: DesignFactor | undefined,
): number {
  if (!factor) return 0.5;
  if (factor.kind === "continuous") {
    const min = factor.min ?? 0;
    const max = factor.max ?? (min + 1);
    if (max <= min) return 0.5;
    const num = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(num)) return 0.5;
    return Math.max(0, Math.min(1, (num - min) / (max - min)));
  }
  const levels = factor.levels ?? [];
  if (levels.length <= 1) return 0.5;
  const idx = levels.findIndex((lv) => String(lv) === String(value));
  if (idx < 0) return 0.5;
  return idx / (levels.length - 1);
}

export function DesignWorkspace({
  projectId = "default",
  experimentId,
  ai,
  initialDesign,
  onSaveDesign,
  onNavigateToSkill,
}: DesignWorkspaceProps): React.ReactElement {
  const defaultPreset = DESIGN_PRESET_TEMPLATES[0];

  const [literatureHandoff, setLiteratureHandoff] =
    useState<LiteratureDesignHandoffPayload | null>(() =>
      initialDesign ? null : (consumeLiteratureDesignHandoff() ?? null),
    );

  const [activePresetId, setActivePresetId] = useState<string>(() =>
    initialDesign || literatureHandoff ? "" : defaultPreset.id,
  );
  const [nlPrompt, setNlPrompt] = useState<string>(
    () =>
      initialDesign?.objectiveSummary ??
      literatureHandoff?.objectiveText ??
      defaultPreset.promptText,
  );
  const [parsingAI, setParsingAI] = useState<boolean>(false);

  const [requestDraft, setRequestDraft] = useState<DesignPlanRequest>(() =>
    initialDesign
      ? {
          projectId,
          experimentId: initialDesign.experimentId,
          title: initialDesign.title,
          objectiveText: initialDesign.objectiveSummary,
          factors: initialDesign.factors,
          fixedConditions: initialDesign.fixedConditions,
          method: initialDesign.method,
          reagents: initialDesign.reagents,
          referenceScaleMmol: initialDesign.referenceScaleMmol,
          totalVolumeUl: initialDesign.totalVolumeUl,
          sampleCount: initialDesign.rows.length,
        }
      : literatureHandoff
        ? {
            ...literatureHandoff.requestDraft,
            projectId,
            experimentId:
              literatureHandoff.requestDraft.experimentId ?? experimentId,
          }
        : {
            ...defaultPreset.request,
            projectId,
            experimentId,
          },
  );

  const [plan, setPlan] = useState<DesignPlanPayload>(() =>
    initialDesign ??
    generateDesignPlan(
      literatureHandoff
        ? {
            ...literatureHandoff.requestDraft,
            projectId,
            experimentId:
              literatureHandoff.requestDraft.experimentId ?? experimentId,
          }
        : {
            ...defaultPreset.request,
            projectId,
            experimentId,
          },
    ),
  );

  const [activeViewTab, setActiveViewTab] = useState<"matrix" | "sop">("matrix");
  const [scatterXKey, setScatterXKey] = useState<string>(
    () =>
      (
        initialDesign ??
        literatureHandoff?.requestDraft ??
        defaultPreset.request
      ).factors[0]?.key ?? "temperature",
  );
  const [scatterYKey, setScatterYKey] = useState<string>(() => {
    const initFactors = (
      initialDesign ??
      literatureHandoff?.requestDraft ??
      defaultPreset.request
    ).factors;
    return (initFactors[1] ?? initFactors[0])?.key ?? "time";
  });
  const [hoveredSampleId, setHoveredSampleId] = useState<string | null>(null);
  const [saveBanner, setSaveBanner] = useState<string | null>(null);
  const [savedDesignsCount, setSavedDesignsCount] = useState<number>(0);

  const effectiveAi: DesignAIAdapter | undefined = useMemo(() => {
    if (ai) return ai;
    if (typeof window !== "undefined" && window.illuminate?.ai) {
      return window.illuminate.ai;
    }
    return undefined;
  }, [ai]);

  useEffect(() => {
    let cancelled = false;
    void loadProjectDesigns(projectId).then((list) => {
      if (!cancelled) {
        setSavedDesignsCount(list.length);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const applyHandoff = (handoff: LiteratureDesignHandoffPayload) => {
      const nextReq: DesignPlanRequest = {
        ...handoff.requestDraft,
        projectId,
        experimentId: handoff.requestDraft.experimentId ?? experimentId,
      };
      const nextPlan = generateDesignPlan(nextReq);
      setLiteratureHandoff(handoff);
      setActivePresetId("");
      setNlPrompt(handoff.objectiveText);
      setRequestDraft(nextReq);
      setPlan(nextPlan);
      if (nextPlan.factors[0]) {
        setScatterXKey(nextPlan.factors[0].key);
      }
      if (nextPlan.factors[1] ?? nextPlan.factors[0]) {
        setScatterYKey((nextPlan.factors[1] ?? nextPlan.factors[0]).key);
      }
      setSaveBanner(null);
    };

    const pending = consumeLiteratureDesignHandoff();
    if (pending) {
      applyHandoff(pending);
    }

    if (typeof window === "undefined") return;
    const handleEvent = (event: Event) => {
      const incoming =
        consumeLiteratureDesignHandoff() ??
        (event as CustomEvent<LiteratureDesignHandoffPayload | undefined>)
          .detail;
      if (incoming) {
        applyHandoff(incoming);
      }
    };
    window.addEventListener(
      ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
      handleEvent,
    );
    return () => {
      window.removeEventListener(
        ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
        handleEvent,
      );
    };
  }, [experimentId, projectId]);

  useEffect(() => {
    if (plan.factors.length > 0) {
      if (!plan.factors.some((f) => f.key === scatterXKey)) {
        setScatterXKey(plan.factors[0].key);
      }
      if (!plan.factors.some((f) => f.key === scatterYKey)) {
        setScatterYKey((plan.factors[1] ?? plan.factors[0]).key);
      }
    }
  }, [plan.factors, scatterXKey, scatterYKey]);

  const applyRequestAndGenerate = (nextReq: DesignPlanRequest): void => {
    const merged: DesignPlanRequest = {
      ...nextReq,
      projectId,
      experimentId: nextReq.experimentId ?? experimentId,
    };
    setRequestDraft(merged);
    setPlan(generateDesignPlan(merged));
    setSaveBanner(null);
  };

  const handleSelectPreset = (presetId: string): void => {
    const found = DESIGN_PRESET_TEMPLATES.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(found.id);
    setNlPrompt(found.promptText);
    applyRequestAndGenerate({
      ...found.request,
      projectId,
      experimentId,
    });
  };

  const handleParsePrompt = async (useAi: boolean): Promise<void> => {
    if (!nlPrompt.trim()) return;
    setActivePresetId("");
    if (useAi && effectiveAi) {
      setParsingAI(true);
      try {
        const parsed = await parseNaturalLanguageDesignGoalWithAI(nlPrompt, effectiveAi, projectId);
        applyRequestAndGenerate({ ...parsed, experimentId });
      } finally {
        setParsingAI(false);
      }
    } else {
      const parsed = parseNaturalLanguageDesignGoal(nlPrompt, projectId);
      applyRequestAndGenerate({ ...parsed, experimentId });
    }
  };

  // Factor inline mutations
  const updateFactorAt = (idx: number, patch: Partial<DesignFactor>): void => {
    const nextFactors = requestDraft.factors.map((f, i) => {
      if (i !== idx) return f;
      const merged: DesignFactor = { ...f, ...patch };
      if (merged.kind === "continuous") {
        merged.min = merged.min ?? 20;
        merged.max = merged.max ?? 100;
        merged.numLevels = merged.numLevels ?? 2;
      } else if (!merged.levels || merged.levels.length === 0) {
        merged.levels = ["Level-A", "Level-B"];
      }
      return merged;
    });
    setRequestDraft((prev) => ({ ...prev, factors: nextFactors }));
  };

  const handleAddFactor = (): void => {
    const nextIndex = requestDraft.factors.length + 1;
    const newFactor: DesignFactor = {
      key: `factor_${nextIndex}`,
      label: `考察因子 ${nextIndex}`,
      kind: "continuous",
      unit: "",
      min: 0,
      max: 100,
      numLevels: 2,
      role: "other",
    };
    setRequestDraft((prev) => ({ ...prev, factors: [...prev.factors, newFactor] }));
  };

  const handleRemoveFactor = (idx: number): void => {
    if (requestDraft.factors.length <= 1) return;
    setRequestDraft((prev) => ({
      ...prev,
      factors: prev.factors.filter((_, i) => i !== idx),
    }));
  };

  // Fixed conditions mutations
  const handleAddFixedCondition = (): void => {
    const nextIdx = requestDraft.fixedConditions.length + 1;
    const item: FixedConditionItem = {
      key: `fixed_${nextIdx}`,
      label: `固定条件 ${nextIdx}`,
      value: "标准条件",
      unit: "",
    };
    setRequestDraft((prev) => ({
      ...prev,
      fixedConditions: [...prev.fixedConditions, item],
    }));
  };

  const updateFixedConditionAt = (idx: number, patch: Partial<FixedConditionItem>): void => {
    setRequestDraft((prev) => ({
      ...prev,
      fixedConditions: prev.fixedConditions.map((fc, i) => (i === idx ? { ...fc, ...patch } : fc)),
    }));
  };

  const removeFixedConditionAt = (idx: number): void => {
    setRequestDraft((prev) => ({
      ...prev,
      fixedConditions: prev.fixedConditions.filter((_, i) => i !== idx),
    }));
  };

  // Reagents mutations
  const handleAddReagent = (): void => {
    const list = requestDraft.reagents ?? [];
    const nextIdx = list.length + 1;
    const item: ReagentSpec = {
      code: `REG-0${nextIdx}`,
      name: `试剂 ${nextIdx}`,
      molecularWeight: 100,
      stockConcentrationM: 0.2,
      equivalents: 1.0,
      role: "reagent",
    };
    setRequestDraft((prev) => ({
      ...prev,
      reagents: [...list, item],
    }));
  };

  const updateReagentAt = (idx: number, patch: Partial<ReagentSpec>): void => {
    setRequestDraft((prev) => ({
      ...prev,
      reagents: (prev.reagents ?? []).map((r, i) => (i === idx ? { ...r, ...patch } : r)),
    }));
  };

  const removeReagentAt = (idx: number): void => {
    setRequestDraft((prev) => ({
      ...prev,
      reagents: (prev.reagents ?? []).filter((_, i) => i !== idx),
    }));
  };

  // Matrix inline human editing & custom row add/delete with live recalculation
  const handleEditMatrixCell = (
    rowIndex: number,
    factor: DesignFactor,
    rawValue: string,
  ): void => {
    const nextRows = plan.rows.map((row, idx) => {
      if (idx !== rowIndex) return row;
      let parsedValue: number | string = rawValue;
      if (factor.kind === "continuous") {
        const num = Number(rawValue);
        parsedValue = Number.isFinite(num) ? num : 0;
      } else if (
        factor.kind === "discrete" &&
        (factor.levels ?? []).every((lv) => typeof lv === "number")
      ) {
        const num = Number(rawValue);
        parsedValue = Number.isFinite(num) ? num : rawValue;
      }
      return {
        ...row,
        factorValues: {
          ...row.factorValues,
          [factor.key]: parsedValue,
        },
      };
    });
    setPlan(recalculateDesignPlan({ ...plan, rows: nextRows }));
    setSaveBanner(null);
  };

  const handleEditRowNotes = (rowIndex: number, notes: string): void => {
    const nextRows = plan.rows.map((row, idx) =>
      idx === rowIndex ? { ...row, notes } : row,
    );
    setPlan(recalculateDesignPlan({ ...plan, rows: nextRows }));
  };

  const handleAddCustomMatrixRow = (): void => {
    const nextRunOrder = plan.rows.length + 1;
    const defaultFactorValues: Record<string, number | string> = {};
    for (const f of plan.factors) {
      if (f.kind === "continuous") {
        defaultFactorValues[f.key] = Number((((f.min ?? 0) + (f.max ?? 100)) / 2).toFixed(2));
      } else {
        defaultFactorValues[f.key] = f.levels?.[0] ?? "";
      }
    }
    const customRow: DesignMatrixRow = {
      runId: `RUN-${String(nextRunOrder).padStart(3, "0")}`,
      sampleId: `EXP-R1-${String(nextRunOrder).padStart(3, "0")}`,
      runOrder: nextRunOrder,
      standardOrder: nextRunOrder,
      isCenterPoint: false,
      replicateIndex: 1,
      factorValues: defaultFactorValues,
      dispensing: [],
      notes: "人工补充实验点",
    };
    setPlan(recalculateDesignPlan({ ...plan, rows: [...plan.rows, customRow] }));
    setSaveBanner(null);
  };

  const handleDeleteMatrixRow = (rowIndex: number): void => {
    if (plan.rows.length <= 1) return;
    const filtered = plan.rows
      .filter((_, idx) => idx !== rowIndex)
      .map((r, idx) => ({
        ...r,
        runOrder: idx + 1,
        sampleId: `EXP-R1-${String(idx + 1).padStart(3, "0")}`,
      }));
    setPlan(recalculateDesignPlan({ ...plan, rows: filtered }));
    setSaveBanner(null);
  };

  const handlePersistAndPush = async (navigateOptimization = false): Promise<void> => {
    const snap = await persistDesignToProjectStore(projectId, plan);
    setSavedDesignsCount(snap.designs.length);
    onSaveDesign?.(plan);
    setSaveBanner(
      `已保存至项目统一科学数据库 (${plan.rows.length} 组首轮实验，Design ID: ${plan.designId})，Experiment 与 Optimization 可一键直接读取！`,
    );
    if (navigateOptimization) {
      if (onNavigateToSkill) {
        onNavigateToSkill("experiment", "optimization");
      } else if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("illuminate:skill-route-navigate", {
            detail: {
              skillId: "experiment",
              subpageId: "optimization",
              payload: { designId: plan.designId, experimentId: plan.experimentId },
            },
          }),
        );
      }
    }
  };

  const factorX = plan.factors.find((f) => f.key === scatterXKey) ?? plan.factors[0];
  const factorY = plan.factors.find((f) => f.key === scatterYKey) ?? plan.factors[1] ?? plan.factors[0];

  const doeSyncedWeighingReagents = useMemo<ReadonlyArray<StoichiometryReagentInput>>(() => {
    const mapDoeRole = (role: ReagentSpec["role"]): StoichiometryReagentRole => {
      switch (role) {
        case "substrate":
          return "limiting_substrate";
        case "reagent":
          return "reactant";
        case "catalyst":
          return "catalyst";
        case "ligand":
          return "ligand";
        case "solvent":
          return "solvent";
        default:
          return "base_additive";
      }
    };

    const refScale =
      Number.isFinite(plan.referenceScaleMmol) && plan.referenceScaleMmol > 0
        ? plan.referenceScaleMmol
        : 0.2;
    const totalVolMl =
      plan.totalVolumeUl && plan.totalVolumeUl > 0 ? plan.totalVolumeUl / 1000 : 2.0;
    const defaultSolventM = Math.max(0.01, Number((refScale / totalVolMl).toFixed(4)));

    return plan.reagents.map((r): StoichiometryReagentInput => {
      const mappedRole = mapDoeRole(r.role);
      const safeEq = Number.isFinite(r.equivalents) && r.equivalents > 0 ? r.equivalents : 1.0;

      if (r.role === "solvent") {
        return {
          name: r.name || r.code,
          role: "solvent",
          phase: "solvent",
          solventConcentrationM: defaultSolventM,
        };
      }
      if (r.stockConcentrationM && r.stockConcentrationM > 0) {
        return {
          name: r.name || r.code,
          role: mappedRole,
          phase: "stock_solution",
          equivalents: safeEq,
          ...(r.molecularWeight && r.molecularWeight > 0
            ? { molecularWeightGPerMol: r.molecularWeight }
            : {}),
          molarityMolPerL: r.stockConcentrationM,
          purityPercent: 99,
        };
      }
      if (r.densityGPerMl && r.densityGPerMl > 0) {
        return {
          name: r.name || r.code,
          role: mappedRole,
          phase: "neat_liquid",
          equivalents: safeEq,
          molecularWeightGPerMol:
            r.molecularWeight && r.molecularWeight > 0 ? r.molecularWeight : 100,
          densityGPerMl: r.densityGPerMl,
          purityPercent: 99,
        };
      }
      return {
        name: r.name || r.code,
        role: mappedRole,
        phase: "solid",
        equivalents: safeEq,
        molecularWeightGPerMol:
          r.molecularWeight && r.molecularWeight > 0 ? r.molecularWeight : 126.11,
        purityPercent: 98,
      };
    });
  }, [plan.reagents, plan.referenceScaleMmol, plan.totalVolumeUl]);

  return (
    <div className="design-workspace" data-testid="design-workspace">
      {/* Top Liquid Glass Header */}
      <header className="design-top-banner glass-surface">
        <div className="design-title-group">
          <div className="design-title-row">
            <h2 className="design-title">实验矩阵 · {plan.rows.length} 组</h2>
            {savedDesignsCount > 0 && <span className="design-pill">已存档 {savedDesignsCount} 份</span>}
          </div>
        </div>
        <div className="design-banner-actions">
          <details className="focus-details focus-exports">
            <summary>导出方案</summary>
          <button
            type="button"
            className="design-btn"
            onClick={() =>
              triggerTextDownload(`${plan.designId}.csv`, exportDesignToCsv(plan), "text/csv;charset=utf-8")
            }
          >
            导出 CSV
          </button>
          <button
            type="button"
            className="design-btn"
            onClick={() =>
              triggerTextDownload(`${plan.designId}.tsv`, exportDesignToTsv(plan), "text/tab-separated-values;charset=utf-8")
            }
          >
            导出 TSV
          </button>
          <button
            type="button"
            className="design-btn"
            onClick={() =>
              triggerTextDownload(`${plan.designId}.json`, exportDesignToJson(plan), "application/json;charset=utf-8")
            }
          >
            导出 JSON
          </button>
          <button
            type="button"
            className="design-btn"
            onClick={() =>
              triggerTextDownload(`${plan.designId}-SOP.md`, plan.sopMarkdown, "text/markdown;charset=utf-8")
            }
          >
            导出 SOP (.md)
          </button>
          </details>
          <button
            type="button"
            className="design-btn design-btn-primary"
            onClick={() => void handlePersistAndPush(false)}
          >
            保存并推送至优化
          </button>
        </div>
      </header>

      {literatureHandoff && (
        <section
          className="design-literature-handoff-banner"
          data-testid="design-literature-handoff-banner"
          role="region"
          aria-label="文献实验条件溯源横幅"
        >
          <div className="design-handoff-header">
            <div className="design-title-row">
              <strong>文献实验条件溯源已载入 · {literatureHandoff.title}</strong>
              {literatureHandoff.sourcePaperRefs.length > 0 && (
                <span className="design-pill">
                  溯源证据 {literatureHandoff.sourcePaperRefs.join(", ")}
                </span>
              )}
            </div>
            <button
              type="button"
              className="design-btn"
              aria-label="关闭文献溯源横幅"
              onClick={() => setLiteratureHandoff(null)}
            >
              关闭提示 ×
            </button>
          </div>

          <p className="design-handoff-notice">
            {literatureHandoff.provenanceNotice}
          </p>

          {literatureHandoff.extractedConditions.length > 0 && (
            <details
              className="design-handoff-details"
              open={literatureHandoff.extractedConditions.length <= 4}
            >
              <summary>
                查看文献反应条件提取明细（
                {literatureHandoff.extractedConditions.length} 条原文证据）
              </summary>
              <div className="design-table-wrap" style={{ marginTop: 8 }}>
                <table className="design-table">
                  <thead>
                    <tr>
                      <th>溯源角标</th>
                      <th>文献标题</th>
                      <th>催化剂与用量</th>
                      <th>溶剂</th>
                      <th>温度</th>
                      <th>时间</th>
                      <th>气氛/光源</th>
                      <th>产率/选择性</th>
                      <th>原文证据句</th>
                    </tr>
                  </thead>
                  <tbody>
                    {literatureHandoff.extractedConditions.map((cond, cIdx) => (
                      <tr key={`${cond.sourceRef}-${cIdx}`}>
                        <td>
                          <code>{cond.sourceRef}</code>
                        </td>
                        <td>{cond.paperTitle}</td>
                        <td>
                          {[cond.catalyst, cond.catalystLoading]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        <td>{cond.solvent ?? "—"}</td>
                        <td>{cond.temperatureRaw ?? "—"}</td>
                        <td>{cond.timeRaw ?? "—"}</td>
                        <td>{cond.lightOrOxidant ?? "—"}</td>
                        <td>{cond.yieldOrSelectivity ?? "—"}</td>
                        <td className="design-handoff-evidence">
                          {cond.evidenceSnippet || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
      )}

      {saveBanner && (
        <div className="design-resolution-box" role="status">
          <strong>{saveBanner}</strong>{" "}
          <button
            type="button"
            className="design-btn design-btn-soft"
            style={{ marginInlineStart: 8, minHeight: 24, padding: "2px 9px" }}
            onClick={() => void handlePersistAndPush(true)}
          >
            前往 Optimization 导入首轮矩阵 →
          </button>
        </div>
      )}

      {/* 1. Natural Language Objective & Preset Templates */}
      <section className="design-card">
        <div className="design-card-header">
          <h3 className="design-card-title">研究目标</h3>
        </div>

        <div className="design-preset-bar">
          <span style={{ fontSize: 11.5, color: "var(--graphite)", fontWeight: 600 }}>示例</span>
          {DESIGN_PRESET_TEMPLATES.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="design-preset-chip"
              data-active={activePresetId === preset.id}
              onClick={() => handleSelectPreset(preset.id)}
            >
              <span>{preset.label}</span>
              <span style={{ opacity: 0.72, fontSize: 10.5 }}>({preset.badge})</span>
            </button>
          ))}
        </div>

        <div className="design-nl-row">
          <textarea
            className="design-nl-input"
            value={nlPrompt}
            onChange={(e) => setNlPrompt(e.target.value)}
            placeholder="用自然语言描述首轮实验目标，或选择上方预设模板：HMF→DFF 选择性氧化 / 二苯甲酮光还原 / Buchwald-Hartwig 偶联"
          />
          <div className="design-nl-buttons">
            <button
              type="button"
              className="design-btn design-btn-primary"
              onClick={() => void handleParsePrompt(false)}
            >
              生成实验矩阵
            </button>
            <button
              type="button"
              className="design-btn design-btn-soft"
              disabled={!effectiveAi || parsingAI}
              onClick={() => void handleParsePrompt(true)}
              title={effectiveAi ? "调用 DeepSeek JSON 结构化精炼实验因子" : "未连接 AI 客户端，可直接点击上方本地解析"}
            >
              {parsingAI ? "AI 解析中…" : "AI 辅助精炼 (DeepSeek)"}
            </button>
          </div>
        </div>
      </section>

      {/* 2. DoE Method & Sampling Parameters */}
      <section className="design-card">
        <details className="focus-details">
          <summary>设计方法与参数 · {DOE_METHOD_OPTIONS.find((item) => item.id === requestDraft.method)?.name}</summary>
        <div className="design-method-grid">
          {DOE_METHOD_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="design-method-card"
              data-active={requestDraft.method === opt.id}
              onClick={() => {
                const updated = { ...requestDraft, method: opt.id };
                applyRequestAndGenerate(updated);
              }}
            >
              <span className="design-method-name">{opt.name}</span>
              <span className="design-method-desc">{opt.desc}</span>
            </button>
          ))}
        </div>

        <div className="design-controls-row">
          <div className="design-field" style={{ flex: "1 1 200px" }}>
            <label>实验方案标题</label>
            <input
              type="text"
              className="design-input"
              value={requestDraft.title}
              onChange={(e) => setRequestDraft((prev) => ({ ...prev, title: e.target.value }))}
            />
          </div>

          {(requestDraft.method === "latin_hypercube" ||
            requestDraft.method === "sobol" ||
            requestDraft.method === "plackett_burman") && (
            <div className="design-field">
              <label>基础样本数 (N)</label>
              <input
                type="number"
                min={2}
                max={128}
                className="design-input"
                style={{ width: 82 }}
                value={requestDraft.sampleCount ?? 8}
                onChange={(e) =>
                  setRequestDraft((prev) => ({
                    ...prev,
                    sampleCount: Math.max(2, Number(e.target.value) || 8),
                  }))
                }
              />
            </div>
          )}

          {requestDraft.method === "fractional_factorial" && (
            <div className="design-field">
              <label>分式阶数 p (2^(k-p))</label>
              <input
                type="number"
                min={1}
                max={6}
                className="design-input"
                style={{ width: 88 }}
                value={requestDraft.fractionPower ?? 1}
                onChange={(e) =>
                  setRequestDraft((prev) => ({
                    ...prev,
                    fractionPower: Math.max(1, Number(e.target.value) || 1),
                  }))
                }
              />
            </div>
          )}

          <div className="design-field">
            <label>中心点数 (Center)</label>
            <input
              type="number"
              min={0}
              max={6}
              className="design-input"
              style={{ width: 82 }}
              value={requestDraft.centerPoints ?? 0}
              onChange={(e) =>
                setRequestDraft((prev) => ({
                  ...prev,
                  centerPoints: Math.max(0, Number(e.target.value) || 0),
                }))
              }
            />
          </div>

          <div className="design-field">
            <label>重复区组 (Replicates)</label>
            <input
              type="number"
              min={1}
              max={5}
              className="design-input"
              style={{ width: 86 }}
              value={requestDraft.replicates ?? 1}
              onChange={(e) =>
                setRequestDraft((prev) => ({
                  ...prev,
                  replicates: Math.max(1, Number(e.target.value) || 1),
                }))
              }
            />
          </div>

          <div className="design-field">
            <label>反应规模 (mmol)</label>
            <input
              type="number"
              step="0.05"
              min={0.01}
              className="design-input"
              style={{ width: 88 }}
              value={requestDraft.referenceScaleMmol ?? 0.2}
              onChange={(e) =>
                setRequestDraft((prev) => ({
                  ...prev,
                  referenceScaleMmol: Math.max(0.005, Number(e.target.value) || 0.2),
                }))
              }
            />
          </div>

          <div className="design-field">
            <label>总体积 (μL)</label>
            <input
              type="number"
              step="100"
              min={100}
              className="design-input"
              style={{ width: 92 }}
              value={requestDraft.totalVolumeUl ?? 2000}
              onChange={(e) =>
                setRequestDraft((prev) => ({
                  ...prev,
                  totalVolumeUl: Math.max(50, Number(e.target.value) || 2000),
                }))
              }
            />
          </div>

          <div className="design-field">
            <label>随机种子 (Seed)</label>
            <input
              type="number"
              className="design-input"
              style={{ width: 88 }}
              value={requestDraft.seed ?? 42}
              onChange={(e) =>
                setRequestDraft((prev) => ({
                  ...prev,
                  seed: Number(e.target.value) || 0,
                }))
              }
            />
          </div>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, height: 29 }}>
            <input
              type="checkbox"
              checked={requestDraft.randomize ?? true}
              onChange={(e) =>
                setRequestDraft((prev) => ({ ...prev, randomize: e.target.checked }))
              }
            />
            随机化运行顺序
          </label>

          <button
            type="button"
            className="design-btn design-btn-primary"
            onClick={() => applyRequestAndGenerate(requestDraft)}
          >
            重新生成实验矩阵
          </button>
        </div>

        {plan.resolutionNote && (
          <div className="design-resolution-box">
            <strong>设计分辨度与统计性质：</strong> {plan.resolutionNote}
          </div>
        )}
        </details>
        {plan.warnings.map((w, i) => (
          <div key={i} className="design-warning-box">
            {w}
          </div>
        ))}
      </section>

      {/* 3. Factor Editor, Fixed Conditions & Reagents Stoichiometry */}
      <details className="focus-details design-card">
        <summary>实验因子、固定条件与试剂用量</summary>
        <div className="design-two-col">
        <section className="design-card">
          <div className="design-card-header">
            <h3 className="design-card-title">考察因子与固定条件</h3>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="design-btn" onClick={handleAddFactor}>
                + 添加因子
              </button>
              <button type="button" className="design-btn" onClick={handleAddFixedCondition}>
                + 添加固定条件
              </button>
            </div>
          </div>

          <div className="design-table-wrap">
            <table className="design-table">
              <thead>
                <tr>
                  <th>标识 Key</th>
                  <th>名称</th>
                  <th>变量类型</th>
                  <th>范围 [Min, Max] / 离散水平 (用 / 分隔)</th>
                  <th>水平数</th>
                  <th>单位</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {requestDraft.factors.map((f, idx) => (
                  <tr key={`${f.key}-${idx}`}>
                    <td>
                      <input
                        className="design-cell-input"
                        value={f.key}
                        onChange={(e) => updateFactorAt(idx, { key: e.target.value.trim() || f.key })}
                      />
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        value={f.label}
                        onChange={(e) => updateFactorAt(idx, { label: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="design-cell-input"
                        value={f.kind}
                        onChange={(e) =>
                          updateFactorAt(idx, { kind: e.target.value as FactorVariableKind })
                        }
                      >
                        <option value="continuous">连续 (Continuous)</option>
                        <option value="discrete">离散数值 (Discrete)</option>
                        <option value="categorical">分类变量 (Categorical)</option>
                      </select>
                    </td>
                    <td>
                      {f.kind === "continuous" ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <input
                            type="number"
                            className="design-cell-input"
                            value={f.min ?? 0}
                            onChange={(e) => updateFactorAt(idx, { min: Number(e.target.value) })}
                          />
                          <span>–</span>
                          <input
                            type="number"
                            className="design-cell-input"
                            value={f.max ?? 100}
                            onChange={(e) => updateFactorAt(idx, { max: Number(e.target.value) })}
                          />
                        </div>
                      ) : (
                        <input
                          className="design-cell-input"
                          value={(f.levels ?? []).join(" / ")}
                          onChange={(e) => {
                            const tokens = e.target.value
                              .split(/[/,]/)
                              .map((t) => t.trim())
                              .filter(Boolean);
                            const parsed =
                              f.kind === "discrete"
                                ? tokens.map((t) => (Number.isFinite(Number(t)) ? Number(t) : t))
                                : tokens;
                            updateFactorAt(idx, { levels: parsed });
                          }}
                        />
                      )}
                    </td>
                    <td>
                      {f.kind === "continuous" ? (
                        <input
                          type="number"
                          min={2}
                          max={8}
                          className="design-cell-input"
                          style={{ width: 58 }}
                          value={f.numLevels ?? 2}
                          onChange={(e) =>
                            updateFactorAt(idx, { numLevels: Math.max(2, Number(e.target.value) || 2) })
                          }
                        />
                      ) : (
                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                          {(f.levels ?? []).length} 项
                        </span>
                      )}
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        style={{ width: 62 }}
                        value={f.unit ?? ""}
                        onChange={(e) => updateFactorAt(idx, { unit: e.target.value })}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="design-btn design-btn-danger"
                        style={{ minHeight: 24, padding: "2px 7px" }}
                        onClick={() => handleRemoveFactor(idx)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {requestDraft.fixedConditions.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {requestDraft.fixedConditions.map((fc, idx) => (
                <div
                  key={`${fc.key}-${idx}`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    padding: "3px 7px",
                    border: "1px solid var(--line)",
                    borderRadius: 8,
                    background: "var(--surface)",
                    fontSize: 11.5,
                  }}
                >
                  <input
                    className="design-cell-input"
                    style={{ width: 88, height: 22 }}
                    value={fc.label}
                    onChange={(e) => updateFixedConditionAt(idx, { label: e.target.value })}
                  />
                  <span>:</span>
                  <input
                    className="design-cell-input"
                    style={{ width: 64, height: 22 }}
                    value={String(fc.value)}
                    onChange={(e) => updateFixedConditionAt(idx, { value: e.target.value })}
                  />
                  <input
                    className="design-cell-input"
                    style={{ width: 44, height: 22 }}
                    placeholder="单位"
                    value={fc.unit ?? ""}
                    onChange={(e) => updateFixedConditionAt(idx, { unit: e.target.value })}
                  />
                  <button
                    type="button"
                    style={{ border: "none", background: "transparent", color: "var(--doe-warn)", cursor: "pointer" }}
                    onClick={() => removeFixedConditionAt(idx)}
                    title="移除固定条件"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3B. Reagents Stoichiometry Table */}
        <section className="design-card">
          <div className="design-card-header">
            <h3 className="design-card-title">化学计量与母液分液</h3>
            <button type="button" className="design-btn" onClick={handleAddReagent}>
              + 添加试剂 / 母液
            </button>
          </div>

          <div className="design-table-wrap">
            <table className="design-table">
              <thead>
                <tr>
                  <th>代码</th>
                  <th>试剂名称</th>
                  <th>角色</th>
                  <th>MW</th>
                  <th>母液(M)</th>
                  <th>当量 eq</th>
                  <th>绑定因子</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {(requestDraft.reagents ?? []).map((r, idx) => (
                  <tr key={`${r.code}-${idx}`}>
                    <td>
                      <input
                        className="design-cell-input"
                        style={{ width: 72 }}
                        value={r.code}
                        onChange={(e) => updateReagentAt(idx, { code: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        value={r.name}
                        onChange={(e) => updateReagentAt(idx, { name: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="design-cell-input"
                        value={r.role}
                        onChange={(e) =>
                          updateReagentAt(idx, { role: e.target.value as ReagentSpec["role"] })
                        }
                      >
                        <option value="substrate">底物 (Limiting)</option>
                        <option value="reagent">反应物</option>
                        <option value="catalyst">催化剂</option>
                        <option value="ligand">配体</option>
                        <option value="base">碱</option>
                        <option value="solvent">溶剂补足</option>
                        <option value="internal_standard">HPLC 内标</option>
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        className="design-cell-input"
                        style={{ width: 64 }}
                        value={r.molecularWeight ?? ""}
                        onChange={(e) =>
                          updateReagentAt(idx, {
                            molecularWeight: Number(e.target.value) || undefined,
                          })
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.05"
                        className="design-cell-input"
                        style={{ width: 60 }}
                        value={r.stockConcentrationM ?? ""}
                        onChange={(e) =>
                          updateReagentAt(idx, {
                            stockConcentrationM: Number(e.target.value) || undefined,
                          })
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.05"
                        className="design-cell-input"
                        style={{ width: 58 }}
                        value={r.equivalents}
                        onChange={(e) =>
                          updateReagentAt(idx, { equivalents: Number(e.target.value) || 0 })
                        }
                      />
                    </td>
                    <td>
                      <select
                        className="design-cell-input"
                        value={r.factorKey ?? ""}
                        onChange={(e) =>
                          updateReagentAt(idx, { factorKey: e.target.value || undefined })
                        }
                      >
                        <option value="">无绑定</option>
                        {requestDraft.factors.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="design-btn design-btn-danger"
                        style={{ minHeight: 24, padding: "2px 6px" }}
                        onClick={() => removeReagentAt(idx)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      </details>

      <details className="focus-details design-card">
        <summary>设计空间与母液消耗预览</summary>
        <div className="design-two-col">
        <section className="design-card design-scatter-box">
          <div className="design-card-header">
            <h3 className="design-card-title">二维空间投影</h3>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <select
                className="design-select"
                value={factorX?.key ?? ""}
                onChange={(e) => setScatterXKey(e.target.value)}
                aria-label="X轴因子"
              >
                {plan.factors.map((f) => (
                  <option key={f.key} value={f.key}>
                    X: {f.label}
                  </option>
                ))}
              </select>
              <select
                className="design-select"
                value={factorY?.key ?? ""}
                onChange={(e) => setScatterYKey(e.target.value)}
                aria-label="Y轴因子"
              >
                {plan.factors.map((f) => (
                  <option key={f.key} value={f.key}>
                    Y: {f.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <svg viewBox="0 0 380 260" className="design-scatter-svg" role="img" aria-label="2D DoE Space-Filling Scatter Plot">
            {/* Plot frame: x in [52, 352], y in [20, 220] */}
            <rect x={52} y={20} width={300} height={200} fill="none" stroke="var(--line)" strokeWidth={1.1} />
            {[0.25, 0.5, 0.75].map((g) => (
              <g key={g}>
                <line
                  x1={52 + g * 300}
                  y1={20}
                  x2={52 + g * 300}
                  y2={220}
                  stroke="var(--line)"
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
                <line
                  x1={52}
                  y1={20 + g * 200}
                  x2={352}
                  y2={20 + g * 200}
                  stroke="var(--line)"
                  strokeDasharray="3 3"
                  strokeWidth={0.8}
                />
              </g>
            ))}

            {/* Axis labels */}
            <text x={202} y={246} textAnchor="middle" fontSize={11} fill="var(--graphite)">
              {factorX ? `${factorX.label}${factorX.unit ? ` (${factorX.unit})` : ""}` : "Factor X"}
            </text>
            <text
              x={16}
              y={120}
              textAnchor="middle"
              fontSize={11}
              fill="var(--graphite)"
              transform="rotate(-90 16 120)"
            >
              {factorY ? `${factorY.label}${factorY.unit ? ` (${factorY.unit})` : ""}` : "Factor Y"}
            </text>

            {/* Sample points */}
            {plan.rows.map((row) => {
              const ux = normalizeCoordForPlot(factorX ? row.factorValues[factorX.key] : 0.5, factorX);
              const uy = normalizeCoordForPlot(factorY ? row.factorValues[factorY.key] : 0.5, factorY);
              const cx = 62 + ux * 280;
              const cy = 210 - uy * 180;
              const isHovered = hoveredSampleId === row.sampleId;
              return (
                <g
                  key={row.sampleId}
                  onMouseEnter={() => setHoveredSampleId(row.sampleId)}
                  onMouseLeave={() => setHoveredSampleId(null)}
                  style={{ cursor: "pointer" }}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isHovered ? 7.5 : row.isCenterPoint ? 6 : 5}
                    fill={row.isCenterPoint ? "var(--signal-green)" : "var(--system-blue)"}
                    fillOpacity={0.85}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                  <text
                    x={cx + 7}
                    y={cy - 5}
                    fontSize={9.5}
                    fill="var(--ink)"
                    fontWeight={isHovered ? 700 : 500}
                  >
                    #{row.runOrder}
                  </text>
                </g>
              );
            })}
          </svg>

          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "var(--graphite)" }}>
            <span>
              <span style={{ color: "var(--system-blue)", fontWeight: 700 }}>●</span> 基础实验点 ({plan.rows.filter((r) => !r.isCenterPoint).length})
              {" · "}
              <span style={{ color: "var(--signal-green)", fontWeight: 700 }}>●</span> 中心质控点 ({plan.rows.filter((r) => r.isCenterPoint).length})
            </span>
            {hoveredSampleId && (
              <span>
                当前悬停: <strong>{hoveredSampleId}</strong>
              </span>
            )}
          </div>
        </section>

        {/* 4B. Summary & Downstream Handoff Card */}
        <section className="design-card">
          <div className="design-card-header">
            <h3 className="design-card-title">试剂与母液总消耗</h3>
            <span className="design-pill">Sample ID 自动对齐</span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "var(--graphite)", lineHeight: 1.5 }}>
            本模块生成的每组运行均分配唯一标准化样品编号（<code>EXP-R1-001</code> … <code>EXP-R1-{String(plan.rows.length).padStart(3, "0")}</code>）。
            完成湿实验后在 <strong>Spectrum (/spectrum)</strong> 导入 HPLC 图谱即可按 <code>sampleId</code> 自动匹配反应条件，并在 <strong>Optimization (/optimization)</strong> 一键导入为贝叶斯优化第 1 轮先验数据。
          </p>

          <div className="design-table-wrap">
            <table className="design-table">
              <thead>
                <tr>
                  <th>试剂代码</th>
                  <th>名称</th>
                  <th>全批次净消耗</th>
                  <th>建议配制量 (+15% 余量)</th>
                </tr>
              </thead>
              <tbody>
                {plan.reagents.map((r) => {
                  let stockUl = 0;
                  let pureUl = 0;
                  let massMg = 0;
                  for (const row of plan.rows) {
                    const d = row.dispensing.find((item) => item.reagentCode === r.code);
                    if (!d) continue;
                    stockUl += d.stockVolumeUl ?? 0;
                    pureUl += d.pureVolumeUl ?? 0;
                    massMg += d.massMg ?? 0;
                  }
                  const netLabel =
                    stockUl > 0
                      ? `${stockUl.toFixed(1)} μL 母液`
                      : pureUl > 0
                        ? `${pureUl.toFixed(1)} μL`
                        : `${massMg.toFixed(1)} mg`;
                  const overageLabel =
                    stockUl > 0
                      ? `${(stockUl * 1.15).toFixed(1)} μL 母液`
                      : pureUl > 0
                        ? `${(pureUl * 1.15).toFixed(1)} μL`
                        : `${(massMg * 1.15).toFixed(1)} mg`;
                  return (
                    <tr key={r.code}>
                      <td><code>{r.code}</code></td>
                      <td>{r.name}</td>
                      <td>{netLabel}</td>
                      <td><strong>{overageLabel}</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      </details>

      {/* Interactive Editable Matrix & SOP Markdown Viewer */}
      <section className="design-card design-matrix-result">
        <div className="design-card-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <h3 className="design-card-title">实验矩阵与操作规程</h3>
            <div className="design-view-tabs">
              <button
                type="button"
                className="design-view-tab"
                data-active={activeViewTab === "matrix"}
                onClick={() => setActiveViewTab("matrix")}
              >
                交互式实验矩阵与加样表 ({plan.rows.length})
              </button>
              <button
                type="button"
                className="design-view-tab"
                data-active={activeViewTab === "sop"}
                onClick={() => setActiveViewTab("sop")}
              >
                标准操作规程 SOP 预览
              </button>
            </div>
          </div>

          {activeViewTab === "matrix" && (
            <button type="button" className="design-btn design-btn-soft" onClick={handleAddCustomMatrixRow}>
              + 新增自定义实验行
            </button>
          )}
        </div>

        {activeViewTab === "matrix" ? (
          <div className="design-table-wrap">
            <table className="design-table">
              <thead>
                <tr>
                  <th>执行序</th>
                  <th>Sample ID</th>
                  <th>标准序</th>
                  <th>区组/类型</th>
                  {plan.factors.map((f) => (
                    <th key={f.key}>
                      {f.label}
                      {f.unit ? ` (${f.unit})` : ""}
                    </th>
                  ))}
                  {plan.reagents.map((r) => (
                    <th key={r.code}>{r.code} 移液/称量</th>
                  ))}
                  <th>备注</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((row, rIdx) => (
                  <tr
                    key={row.sampleId}
                    data-center={row.isCenterPoint}
                    onMouseEnter={() => setHoveredSampleId(row.sampleId)}
                    onMouseLeave={() => setHoveredSampleId(null)}
                  >
                    <td>
                      <strong>#{row.runOrder}</strong>
                    </td>
                    <td>
                      <code>{row.sampleId}</code>
                    </td>
                    <td>{row.standardOrder}</td>
                    <td>
                      {row.isCenterPoint ? (
                        <span className="design-pill" data-tone="green">
                          中心点 R{row.replicateIndex}
                        </span>
                      ) : (
                        <span style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                          实验点 R{row.replicateIndex}
                        </span>
                      )}
                    </td>
                    {plan.factors.map((f) => (
                      <td key={f.key}>
                        {f.kind !== "continuous" && f.levels && f.levels.length > 0 ? (
                          <select
                            className="design-cell-input"
                            value={String(row.factorValues[f.key] ?? "")}
                            onChange={(e) => handleEditMatrixCell(rIdx, f, e.target.value)}
                          >
                            {f.levels.map((lv) => (
                              <option key={String(lv)} value={String(lv)}>
                                {String(lv)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="number"
                            step="any"
                            className="design-cell-input"
                            value={String(row.factorValues[f.key] ?? "")}
                            onChange={(e) => handleEditMatrixCell(rIdx, f, e.target.value)}
                          />
                        )}
                      </td>
                    ))}
                    {plan.reagents.map((r) => {
                      const d = row.dispensing.find((item) => item.reagentCode === r.code);
                      const text = !d
                        ? "-"
                        : d.stockVolumeUl !== undefined
                          ? `${d.stockVolumeUl} μL 母液`
                          : d.pureVolumeUl !== undefined
                            ? `${d.pureVolumeUl} μL`
                            : d.massMg !== undefined
                              ? `${d.massMg} mg`
                              : `${d.amountMmol} mmol`;
                      return (
                        <td key={r.code} style={{ whiteSpace: "nowrap", fontSize: 11.5 }}>
                          {text}
                        </td>
                      );
                    })}
                    <td>
                      <input
                        className="design-cell-input"
                        placeholder="实验备注"
                        value={row.notes ?? ""}
                        onChange={(e) => handleEditRowNotes(rIdx, e.target.value)}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="design-btn design-btn-danger"
                        style={{ minHeight: 24, padding: "2px 7px" }}
                        onClick={() => handleDeleteMatrixRow(rIdx)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <pre className="design-sop-pre">{plan.sopMarkdown}</pre>
        )}
      </section>

      {/* Collapsible CHEM21 Green Chemistry Radar & Stoichiometry Bench Weighing Sheet */}
      <details
        className="focus-details design-card"
        open
        data-testid="design-green-stoichiometry-collapsible"
      >
        <summary>
          CHEM21 绿色化学计量雷达与实验台称量移液单 · 纯度/密度折算与放大预警
        </summary>
        <GreenStoichiometryPanel
          projectTitle={plan.title}
          syncSourceReagents={doeSyncedWeighingReagents}
          syncSourceScaleMmol={plan.referenceScaleMmol}
        />
      </details>

      <SafetyQuenchAndSchlenkPanel defaultCollapsed />

      <OptimalDoeAndRsmPanel
        defaultExpanded={false}
        projectTitle={plan.title}
      />
    </div>
  );
}
