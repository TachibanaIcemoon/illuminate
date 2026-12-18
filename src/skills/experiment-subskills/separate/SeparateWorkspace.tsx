import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeCompoundSmiles,
  analyzeTlcImagePixels,
  buildSeparationPlanPayload,
  computeSpotRf,
  createCalibrationTlcPlatePixels,
  enrichCompoundWithSmilesAnalysis,
  evaluateSeparationFeedback,
  recalculateTlcFromManualCalibration,
  SEPARATION_PRESET_SYSTEMS,
  type RawRgbaImageInput,
} from "../../../shared/unified-skills/separate-engine";
import type {
  SeparationCompoundInput,
  SeparationOutcomeFeedback,
  SeparationPlanPayload,
  TlcPlateAnalysis,
  TlcSpotMeasurement,
} from "../../../shared/unified-skills/types";
import { loadProjectSeparations, persistSeparationToProjectStore } from "./executor";
import { WorkupExtractionRecrystPanel } from "./WorkupExtractionRecrystPanel";
import "./separate.css";

export interface SeparateWorkspaceProps {
  projectId?: string;
  experimentId?: string;
  initialSeparation?: SeparationPlanPayload;
  onSaveSeparation?: (separation: SeparationPlanPayload) => void;
  onNavigateToSkill?: (skillId: string, subpageId?: string) => void;
}

type DragTarget =
  | { kind: "baseline" }
  | { kind: "front" }
  | { kind: "spot"; spotId: string }
  | null;

function downloadTextFile(filename: string, text: string, mime: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function formatPurificationMarkdown(plan: SeparationPlanPayload): string {
  const eluent = plan.eluentRecommendations[plan.selectedEluentIndex] ?? plan.eluentRecommendations[0];
  const col = plan.columnPlan;
  const lines: string[] = [
    `# ${plan.title}`,
    "",
    `- **方案编号**: \`${plan.separationId}\` | **粗品质量**: ${plan.crudeMassMg} mg`,
    `- **优选洗脱体系**: ${eluent.ratioLabel}`,
    `- **预测目标 Rf**: ${eluent.predictedTargetRf.toFixed(2)} ± ${eluent.uncertaintyPlusMinusRf.toFixed(2)} (${eluent.confidenceLevel})`,
    `- **预测适用域**: ${eluent.applicabilityDomain}`,
    "",
    "## 1. 组分 SMILES 与硅胶极性解析",
    "",
    "| 名称 | 角色 | 分子式 | MW | LogP | TPSA (Å²) | HBD/HBA | 极性指数 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...plan.compounds.map(
      (c) =>
        `| ${c.name} | ${c.role} | ${c.formula ?? "-"} | ${c.molecularWeight ?? "-"} | ${c.estimatedLogP ?? "-"} | ${c.tpsa ?? "-"} | ${c.hbd ?? 0}/${c.hba ?? 0} | ${(c.polarityIndex ?? 0).toFixed(3)} |`,
    ),
    "",
    "## 2. 快速硅胶柱层析规格与阶梯洗脱梯度",
    "",
    `- **固定相**: ${col.stationaryPhase}`,
    `- **硅胶用量**: ${col.silicaMassG} g (${col.silicaToSampleRatio}:1) | **柱内径**: Φ${col.columnDiameterMm} mm | **床高**: ${col.bedHeightCm} cm`,
    `- **1 CV**: ${col.columnVolumeMl} mL | **流速**: ${col.flowRateMlMin} mL/min | **单管收集**: ${col.fractionSizeMl} mL`,
    "",
    "| 步骤 | 强溶剂 % | 体积配比 | 洗脱 CV | 洗脱体积 (mL) | 预期色谱事件 |",
    "| --- | --- | --- | --- | --- | --- |",
    ...col.gradientTable.map(
      (g) =>
        `| Step ${g.stepNumber} | ${g.strongSolventPct}% | ${g.ratioLabel} | ${g.columnVolumesCv} CV | ${g.volumeMl} mL | ${g.expectedEvent} |`,
    ),
    "",
    `- **目标收集窗口**: ${col.targetFractionWindow}`,
    `- **点板追踪规程**: ${col.tlcCheckGuidance}`,
  ];
  if (plan.feedback) {
    lines.push("", "## 3. 实测分离反馈记录", "", `- **改进诊断**: ${plan.feedback.adjustmentSuggestion ?? "-"}`);
  }
  return lines.join("\n");
}

export function SeparateWorkspace({
  projectId = "default",
  experimentId,
  initialSeparation,
  onSaveSeparation,
}: SeparateWorkspaceProps): React.ReactElement {
  const defaultPreset = SEPARATION_PRESET_SYSTEMS[0];

  const initialFixture = useMemo(
    () =>
      createCalibrationTlcPlatePixels({
        width: 240,
        height: 360,
        spots: defaultPreset.calibrationSpots,
      }),
    [defaultPreset],
  );

  const [activePresetId, setActivePresetId] = useState<string>(initialSeparation?"":defaultPreset.id);
  const [title, setTitle] = useState<string>(initialSeparation?.title ?? defaultPreset.title);
  const [crudeMassMg, setCrudeMassMg] = useState<number>(
    initialSeparation?.crudeMassMg ?? defaultPreset.crudeMassMg,
  );
  const [compounds, setCompounds] = useState<SeparationCompoundInput[]>(() =>
    initialSeparation?.compounds ??
    defaultPreset.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c })),
  );

  const [platePixels, setPlatePixels] = useState<RawRgbaImageInput | null>(initialSeparation ? null : initialFixture);
  const [isSyntheticTlc, setIsSyntheticTlc] = useState<boolean>(initialSeparation
    ? initialSeparation.warnings.some(message=>/合成校准|synthetic/i.test(message)) : true);

  const [tlc, setTlc] = useState<TlcPlateAnalysis | undefined>(() => {
    if (initialSeparation) return initialSeparation.tlc;
    const enriched = defaultPreset.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c }));
    return analyzeTlcImagePixels(initialFixture, {
      imageName: initialFixture.label,
      eluentSystem: defaultPreset.defaultTlcEluentSystem,
      eluentRatio: defaultPreset.defaultTlcEluentRatio,
      compounds: enriched,
    });
  });

  const [selectedEluentIndex, setSelectedEluentIndex] = useState<number>(
    initialSeparation?.selectedEluentIndex ?? 0,
  );
  const [feedback, setFeedback] = useState<SeparationOutcomeFeedback | undefined>(
    initialSeparation?.feedback,
  );

  // Feedback form local draft
  const [fbMassMg, setFbMassMg] = useState<string>("");
  const [fbPurityPct, setFbPurityPct] = useState<string>("98.5");
  const [fbTubeRange, setFbTubeRange] = useState<string>("");
  const [fbIssue, setFbIssue] =
    useState<NonNullable<SeparationOutcomeFeedback["issueEncountered"]>>("none");
  const [fbNotes, setFbNotes] = useState<string>("");

  // Interactive TLC canvas & drag state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const [addSpotMode, setAddSpotMode] = useState<boolean>(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    void loadProjectSeparations(projectId).then((items) => {
      if (!cancelled) setSavedCount(items.length);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Render pixel buffer onto HTML5 <canvas> whenever platePixels changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    if (!platePixels) {
      canvas.width = 240;
      canvas.height = 360;
      ctx.fillStyle = "#eef3f9";
      ctx.fillRect(0, 0, 240, 360);
      ctx.fillStyle = "#5e6875";
      ctx.font = "12px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("未加载 TLC 图像 (SMILES 极性预测模式)", 120, 180);
      return;
    }

    canvas.width = platePixels.width;
    canvas.height = platePixels.height;
    const clamped =
      platePixels.rgba instanceof Uint8ClampedArray
        ? platePixels.rgba
        : new Uint8ClampedArray(platePixels.rgba);
    const imgData = new ImageData(
      new Uint8ClampedArray(clamped),
      platePixels.width,
      platePixels.height,
    );
    ctx.putImageData(imgData, 0, 0);
  }, [platePixels]);

  // Live recomputed separation plan payload
  const plan: SeparationPlanPayload = useMemo(
    () =>
      buildSeparationPlanPayload({
        separationId: initialSeparation?.separationId,
        projectId,
        experimentId,
        title,
        crudeMassMg,
        compounds,
        tlc,
        selectedEluentIndex,
        feedback,
        isSyntheticTlc,
      }),
    [
      initialSeparation?.separationId,
      projectId,
      experimentId,
      title,
      crudeMassMg,
      compounds,
      tlc,
      selectedEluentIndex,
      feedback,
      isSyntheticTlc,
    ],
  );

  const handleLoadPreset = (presetId: string): void => {
    const found = SEPARATION_PRESET_SYSTEMS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(found.id);
    setTitle(found.title);
    setCrudeMassMg(found.crudeMassMg);
    const enriched = found.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c }));
    setCompounds(enriched);

    const fixture = createCalibrationTlcPlatePixels({
      width: 240,
      height: 360,
      spots: found.calibrationSpots,
    });
    setPlatePixels(fixture);
    setIsSyntheticTlc(true);
    setTlc(
      analyzeTlcImagePixels(fixture, {
        imageName: fixture.label,
        eluentSystem: found.defaultTlcEluentSystem,
        eluentRatio: found.defaultTlcEluentRatio,
        compounds: enriched,
      }),
    );
    setSelectedEluentIndex(0);
    setFeedback(undefined);
    setSaveNotice(null);
  };

  const handleLoadSyntheticCalibration = (): void => {
    const found =
      SEPARATION_PRESET_SYSTEMS.find((p) => p.id === activePresetId) ??
      SEPARATION_PRESET_SYSTEMS[0];
    const fixture = createCalibrationTlcPlatePixels({
      width: 240,
      height: 360,
      spots: found.calibrationSpots,
    });
    setPlatePixels(fixture);
    setIsSyntheticTlc(true);
    setTlc(
      analyzeTlcImagePixels(fixture, {
        imageName: fixture.label,
        eluentSystem: found.defaultTlcEluentSystem,
        eluentRatio: found.defaultTlcEluentRatio,
        compounds,
      }),
    );
  };

  const handleUploadRealTlcImage = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const maxSide = 420;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(48, Math.round(img.width * scale));
        const h = Math.max(64, Math.round(img.height * scale));
        const offscreen = document.createElement("canvas");
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const rawInput: RawRgbaImageInput = {
          width: w,
          height: h,
          rgba: imageData.data,
        };
        setPlatePixels(rawInput);
        setIsSyntheticTlc(false);
        setTlc(
          analyzeTlcImagePixels(rawInput, {
            imageName: file.name,
            eluentSystem: tlc?.eluentSystem ?? "Hexane / EtOAc",
            eluentRatio: tlc?.eluentRatio ?? "2 : 1",
            compounds,
          }),
        );
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Compound mutations
  const updateCompoundAt = (idx: number, patch: Partial<SeparationCompoundInput>): void => {
    setCompounds((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        return enrichCompoundWithSmilesAnalysis({ ...item, ...patch });
      }),
    );
  };

  const handleAddCompound = (): void => {
    const nextIdx = compounds.length + 1;
    setCompounds((prev) => [
      ...prev,
      enrichCompoundWithSmilesAnalysis({
        id: `cmp-${Date.now().toString(36)}-${nextIdx}`,
        name: `组分 ${nextIdx}`,
        role: "impurity",
        smiles: "CC(=O)OC",
      }),
    ]);
  };

  const handleRemoveCompound = (idx: number): void => {
    if (compounds.length <= 1) return;
    setCompounds((prev) => prev.filter((_, i) => i !== idx));
  };

  // Interactive SVG pointer drag / click-to-add-spot handlers
  const getNormalizedStagePoint = (
    clientX: number,
    clientY: number,
  ): { xNorm: number; yNorm: number } | null => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const xNorm = Math.max(0.02, Math.min(0.98, (clientX - rect.left) / rect.width));
    const yNorm = Math.max(0.02, Math.min(0.98, (clientY - rect.top) / rect.height));
    return { xNorm, yNorm };
  };

  const handleStagePointerMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!dragTarget || !tlc) return;
    const pt = getNormalizedStagePoint(e.clientX, e.clientY);
    if (!pt) return;

    if (dragTarget.kind === "baseline") {
      const clampedY = Math.max(tlc.solventFrontYNorm + 0.12, Math.min(0.96, pt.yNorm));
      setTlc(recalculateTlcFromManualCalibration({ ...tlc, baselineYNorm: clampedY }, compounds));
    } else if (dragTarget.kind === "front") {
      const clampedY = Math.max(0.03, Math.min(tlc.baselineYNorm - 0.12, pt.yNorm));
      setTlc(
        recalculateTlcFromManualCalibration({ ...tlc, solventFrontYNorm: clampedY }, compounds),
      );
    } else if (dragTarget.kind === "spot") {
      const nextSpots = tlc.spots.map((s) =>
        s.spotId === dragTarget.spotId
          ? { ...s, xNorm: pt.xNorm, yNorm: pt.yNorm, manuallyAdjusted: true }
          : s,
      );
      setTlc(recalculateTlcFromManualCalibration({ ...tlc, spots: nextSpots }, compounds));
    }
  };

  const handleStageClick = (e: React.MouseEvent<SVGSVGElement>): void => {
    if (!addSpotMode) return;
    const pt = getNormalizedStagePoint(e.clientX, e.clientY);
    if (!pt) return;
    const baseTlc: TlcPlateAnalysis = tlc ?? {
      plateId: `tlc-manual-${Date.now().toString(36)}`,
      imageName: "人工标注 TLC 板",
      imageWidthPx: 240,
      imageHeightPx: 360,
      baselineYNorm: 0.86,
      solventFrontYNorm: 0.14,
      eluentSystem: "Hexane / EtOAc",
      eluentRatio: "3 : 1",
      manuallyCalibrated: true,
      spots: [],
      separationDifficulty: "moderate",
    };

    const nextIndex = baseTlc.spots.length + 1;
    const laneGuess = pt.xNorm < 0.37 ? 1 : pt.xNorm < 0.65 ? 2 : 3;
    const newSpot: TlcSpotMeasurement = {
      spotId: `spot-manual-${Date.now().toString(36)}-${nextIndex}`,
      laneIndex: laneGuess,
      laneLabel: `Lane ${laneGuess}`,
      xNorm: Math.round(pt.xNorm * 1000) / 1000,
      yNorm: Math.round(pt.yNorm * 1000) / 1000,
      radiusNorm: 0.033,
      intensityScore: 0.8,
      rf: computeSpotRf(pt.yNorm, baseTlc.baselineYNorm, baseTlc.solventFrontYNorm),
      assignedCompoundId: compounds[0]?.id,
      assignedCompoundName: compounds[0]?.name,
      manuallyAdjusted: true,
    };

    setTlc(
      recalculateTlcFromManualCalibration(
        { ...baseTlc, spots: [...baseTlc.spots, newSpot] },
        compounds,
      ),
    );
    setAddSpotMode(false);
  };

  const handleAssignSpotCompound = (spotId: string, compoundId: string): void => {
    if (!tlc) return;
    const cmp = compounds.find((c) => c.id === compoundId);
    const nextSpots = tlc.spots.map((s) =>
      s.spotId === spotId
        ? {
            ...s,
            assignedCompoundId: cmp?.id,
            assignedCompoundName: cmp?.name,
            manuallyAdjusted: true,
          }
        : s,
    );
    setTlc(recalculateTlcFromManualCalibration({ ...tlc, spots: nextSpots }, compounds));
  };

  const handleDeleteSpot = (spotId: string): void => {
    if (!tlc) return;
    const nextSpots = tlc.spots.filter((s) => s.spotId !== spotId);
    setTlc(recalculateTlcFromManualCalibration({ ...tlc, spots: nextSpots }, compounds));
  };

  const handleRecordFeedback = (): void => {
    const activeEluent =
      plan.eluentRecommendations[plan.selectedEluentIndex] ?? plan.eluentRecommendations[0];
    const fb = evaluateSeparationFeedback({
      crudeMassMg,
      isolatedMassMg: fbMassMg.trim() ? Number(fbMassMg) : undefined,
      isolatedPurityPct: fbPurityPct.trim() ? Number(fbPurityPct) : undefined,
      observedTargetFractionRange: fbTubeRange.trim() || undefined,
      issueEncountered: fbIssue,
      notes: fbNotes.trim() || undefined,
      currentEluent: activeEluent,
      currentSilicaRatio: plan.columnPlan.silicaToSampleRatio,
    });
    setFeedback(fb);
    setSaveNotice(null);
  };

  const handleSavePlan = async (): Promise<void> => {
    const snap = await persistSeparationToProjectStore(projectId, plan);
    setSavedCount(snap.separations.length);
    onSaveSeparation?.(plan);
    setSaveNotice(
      `已保存柱层析分离纯化方案至项目统一数据库 (ID: ${plan.separationId})，Experiment 工作流可直接追踪引用！`,
    );
  };

  const activeEluent =
    plan.eluentRecommendations[plan.selectedEluentIndex] ?? plan.eluentRecommendations[0];

  return (
    <div className="separate-workspace" data-testid="separate-workspace">
      {/* Top Liquid Glass Header */}
      <header className="sep-top-banner glass-surface">
        <div>
          <div className="sep-title-row">
            <h2 className="sep-title">薄层分析与柱层析</h2>
            <span className="sep-badge" data-tone="green">
              已存档 {savedCount} 份纯化方案
            </span>
          </div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
          <details className="focus-details focus-exports">
            <summary>导出方案</summary>
          <button
            type="button"
            className="sep-btn"
            onClick={() =>
              downloadTextFile(
                `${plan.separationId}.json`,
                JSON.stringify(plan, null, 2),
                "application/json;charset=utf-8",
              )
            }
          >
            导出 JSON
          </button>
          <button
            type="button"
            className="sep-btn"
            onClick={() =>
              downloadTextFile(
                `${plan.separationId}-Purification.md`,
                formatPurificationMarkdown(plan),
                "text/markdown;charset=utf-8",
              )
            }
          >
            导出纯化规程 (.md)
          </button>
          </details>
          <button
            type="button"
            className="sep-btn sep-btn-primary"
            onClick={() => void handleSavePlan()}
          >
            保存纯化方案
          </button>
        </div>
      </header>

      {saveNotice && (
        <div className="sep-callout" role="status">
          <strong>{saveNotice}</strong>
        </div>
      )}

      {plan.warnings.map((w, idx) => (
        <div key={idx} className="sep-warn-callout">
          {w}
        </div>
      ))}

      {/* PANEL 1: Compound & SMILES Polarity Table */}
      <section className="sep-card">
        <div className="sep-card-header">
          <h3 className="sep-card-title">1. 粗产物组分与 SMILES 分子极性解析表</h3>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <label style={{ fontSize: 12, color: "var(--graphite)" }}>
              方案标题：
              <input
                className="sep-input"
                style={{ width: 250, marginInlineStart: 4 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label style={{ fontSize: 12, color: "var(--graphite)" }}>
              待分离粗品质量 (mg)：
              <input
                type="number"
                min={5}
                step={25}
                className="sep-input"
                style={{ width: 86, marginInlineStart: 4 }}
                value={crudeMassMg}
                onChange={(e) => setCrudeMassMg(Math.max(5, Number(e.target.value) || 100))}
              />
            </label>
            <button type="button" className="sep-btn" onClick={handleAddCompound}>
              + 添加组分
            </button>
          </div>
        </div>

        <div className="sep-preset-chips">
          <span style={{ fontSize: 11.5, color: "var(--graphite)", fontWeight: 600 }}>典型分离体系预设：</span>
          {SEPARATION_PRESET_SYSTEMS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="sep-preset-chip"
              data-active={activePresetId === p.id}
              onClick={() => handleLoadPreset(p.id)}
            >
              <span>{p.label}</span>
              <span style={{ opacity: 0.72, fontSize: 10.5 }}>({p.badge})</span>
            </button>
          ))}
        </div>

        <div className="sep-table-wrap">
          <table className="sep-table">
            <thead>
              <tr>
                <th>组分名称</th>
                <th>角色</th>
                <th>SMILES 结构式</th>
                <th>分子式</th>
                <th>MW</th>
                <th>LogP</th>
                <th>TPSA (Å²)</th>
                <th>HBD / HBA</th>
                <th>识别官能团</th>
                <th>正相硅胶极性指数</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {plan.compounds.map((c, idx) => {
                const parsed = c.smiles ? analyzeCompoundSmiles(c.smiles) : null;
                const pol = c.polarityIndex ?? 0.45;
                return (
                  <tr key={c.id}>
                    <td>
                      <input
                        className="sep-input"
                        style={{ width: "100%", minWidth: 135 }}
                        value={c.name}
                        onChange={(e) => updateCompoundAt(idx, { name: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="sep-select"
                        value={c.role}
                        onChange={(e) =>
                          updateCompoundAt(idx, {
                            role: e.target.value as SeparationCompoundInput["role"],
                          })
                        }
                      >
                        <option value="product">目标产物 (Product)</option>
                        <option value="substrate">残余底物 (Substrate)</option>
                        <option value="byproduct">副产物 (Byproduct)</option>
                        <option value="impurity">杂质 (Impurity)</option>
                      </select>
                    </td>
                    <td>
                      <input
                        className="sep-input"
                        style={{ width: "100%", minWidth: 165, fontFamily: "ui-monospace, monospace" }}
                        placeholder="输入 SMILES，如 OCC1=CC=C(C=O)O1"
                        value={c.smiles ?? ""}
                        onChange={(e) => updateCompoundAt(idx, { smiles: e.target.value })}
                      />
                    </td>
                    <td><code>{c.formula ?? "-"}</code></td>
                    <td>{c.molecularWeight?.toFixed(2) ?? "-"}</td>
                    <td>{c.estimatedLogP?.toFixed(2) ?? "-"}</td>
                    <td>{c.tpsa?.toFixed(1) ?? "-"}</td>
                    <td>
                      {c.hbd ?? 0} / {c.hba ?? 0}
                    </td>
                    <td style={{ fontSize: 11, color: "var(--graphite)", maxWidth: 180 }}>
                      {parsed?.functionalGroups.join(" · ") || "-"}
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <div className="sep-polarity-bar">
                          <div
                            className="sep-polarity-fill"
                            style={{ width: `${Math.round(pol * 100)}%` }}
                          />
                        </div>
                        <strong>{pol.toFixed(2)}</strong>
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="sep-btn"
                        style={{ minHeight: 24, padding: "2px 7px", color: "var(--sep-warn)" }}
                        onClick={() => handleRemoveCompound(idx)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* PANEL 2: Interactive TLC Plate Analyzer Canvas */}
      <section className="sep-card">
        <div className="sep-card-header">
          <div>
            <h3 className="sep-card-title">2. 交互式 TLC 薄层点板图像识别与手动校准画布</h3>
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
              支持上传真实 UV 254 nm / 显色 TLC 照片自动识别，也可直接拖拽「前沿线」「点样基线」或任意斑点圆心实时重算 Rf 与选择性 α
            </span>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: "none" }}
              onChange={handleUploadRealTlcImage}
            />
            <button
              type="button"
              className="sep-btn sep-btn-primary"
              onClick={() => fileInputRef.current?.click()}
            >
              上传真实 TLC 照片 (PNG/JPG)
            </button>
            <button
              type="button"
              className="sep-btn"
              onClick={handleLoadSyntheticCalibration}
            >
              加载合成校准 TLC 样板
            </button>
            <button
              type="button"
              className="sep-btn sep-btn-soft"
              data-active={addSpotMode}
              onClick={() => setAddSpotMode((v) => !v)}
            >
              {addSpotMode ? "请点击板面添加斑点…" : "+ 点击板面新增斑点"}
            </button>
            {tlc && (
              <button
                type="button"
                className="sep-btn"
                onClick={() => {
                  setPlatePixels(null);
                  setIsSyntheticTlc(false);
                  setTlc(undefined);
                }}
              >
                清除 TLC (仅用 SMILES)
              </button>
            )}
          </div>
        </div>

        <div className="sep-tlc-grid">
          {/* Left: Canvas + Draggable SVG Overlay */}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
            <div className="sep-tlc-stage" ref={stageRef}>
              <canvas ref={canvasRef} className="sep-tlc-canvas" />
              {plan.tlc && (
                <svg
                  viewBox="0 0 256 384"
                  className="sep-tlc-overlay"
                  onPointerMove={handleStagePointerMove}
                  onPointerUp={() => setDragTarget(null)}
                  onPointerLeave={() => setDragTarget(null)}
                  onClick={handleStageClick}
                  style={{ cursor: addSpotMode ? "crosshair" : dragTarget ? "grabbing" : "default" }}
                >
                  {/* Solvent Front Draggable Handle */}
                  <g
                    style={{ cursor: "ns-resize" }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDragTarget({ kind: "front" });
                    }}
                  >
                    <line
                      x1={10}
                      y1={plan.tlc.solventFrontYNorm * 384}
                      x2={246}
                      y2={plan.tlc.solventFrontYNorm * 384}
                      stroke="#38bdf8"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                    />
                    <rect
                      x={12}
                      y={plan.tlc.solventFrontYNorm * 384 - 16}
                      width={96}
                      height={15}
                      rx={4}
                      fill="rgba(14, 116, 144, 0.88)"
                    />
                    <text
                      x={17}
                      y={plan.tlc.solventFrontYNorm * 384 - 5}
                      fontSize={9.5}
                      fill="#ffffff"
                      fontWeight={600}
                    >
                      溶剂前沿 (可拖拽)
                    </text>
                  </g>

                  {/* Spotting Baseline Draggable Handle */}
                  <g
                    style={{ cursor: "ns-resize" }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDragTarget({ kind: "baseline" });
                    }}
                  >
                    <line
                      x1={10}
                      y1={plan.tlc.baselineYNorm * 384}
                      x2={246}
                      y2={plan.tlc.baselineYNorm * 384}
                      stroke="#22c55e"
                      strokeWidth={2}
                      strokeDasharray="5 3"
                    />
                    <rect
                      x={12}
                      y={plan.tlc.baselineYNorm * 384 + 3}
                      width={96}
                      height={15}
                      rx={4}
                      fill="rgba(21, 128, 61, 0.88)"
                    />
                    <text
                      x={17}
                      y={plan.tlc.baselineYNorm * 384 + 14}
                      fontSize={9.5}
                      fill="#ffffff"
                      fontWeight={600}
                    >
                      点样基线 (可拖拽)
                    </text>
                  </g>

                  {/* Detected / Manual Draggable Spots */}
                  {plan.tlc.spots.map((spot) => {
                    const cx = spot.xNorm * 256;
                    const cy = spot.yNorm * 384;
                    const r = Math.max(8, spot.radiusNorm * 256);
                    const isTarget = plan.tlc?.targetSpotId === spot.spotId;
                    return (
                      <g
                        key={spot.spotId}
                        style={{ cursor: "grab" }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setDragTarget({ kind: "spot", spotId: spot.spotId });
                        }}
                      >
                        <circle
                          cx={cx}
                          cy={cy}
                          r={r}
                          fill={isTarget ? "rgba(23, 105, 224, 0.25)" : "rgba(250, 204, 21, 0.18)"}
                          stroke={isTarget ? "#38bdf8" : "#facc15"}
                          strokeWidth={isTarget ? 2.4 : 1.6}
                        />
                        <text
                          x={cx + r + 3}
                          y={cy + 3}
                          fontSize={9.5}
                          fontWeight={700}
                          fill="#ffffff"
                          style={{ textShadow: "0 1px 2px rgba(0,0,0,0.85)" }}
                        >
                          Rf {spot.rf.toFixed(2)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>

            {isSyntheticTlc && plan.tlc && (
              <span className="sep-badge" data-tone="warn">
                合成校准样板 (Synthetic Fixture · 非真实实验图)
              </span>
            )}
          </div>

          {/* Right: TLC Eluent Settings, Live Metrics & Spot Assignment Table */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {plan.tlc ? (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <label style={{ fontSize: 12 }}>
                    点板展开剂体系：
                    <input
                      className="sep-input"
                      style={{ width: 145, marginInlineStart: 4 }}
                      value={plan.tlc.eluentSystem}
                      onChange={(e) =>
                        setTlc((prev) => (prev ? { ...prev, eluentSystem: e.target.value } : prev))
                      }
                    />
                  </label>
                  <label style={{ fontSize: 12 }}>
                    体积比例：
                    <input
                      className="sep-input"
                      style={{ width: 135, marginInlineStart: 4 }}
                      value={plan.tlc.eluentRatio}
                      onChange={(e) =>
                        setTlc((prev) => (prev ? { ...prev, eluentRatio: e.target.value } : prev))
                      }
                    />
                  </label>
                  <span className="sep-badge">
                    ΔRf = {plan.tlc.nearestImpurityDeltaRf?.toFixed(2) ?? "-"}
                  </span>
                  <span className="sep-badge">
                    选择性 α = {plan.tlc.chromatographicSelectivityAlpha?.toFixed(2) ?? "-"}
                  </span>
                  <span
                    className="sep-badge"
                    data-tone={
                      plan.tlc.separationDifficulty === "easy" ||
                      plan.tlc.separationDifficulty === "moderate"
                        ? "green"
                        : "warn"
                    }
                  >
                    分离难度: {plan.tlc.separationDifficulty}
                  </span>
                </div>

                <div className="sep-table-wrap">
                  <table className="sep-table">
                    <thead>
                      <tr>
                        <th>目标</th>
                        <th>泳道</th>
                        <th>坐标 (x, y)</th>
                        <th>实测 Rf</th>
                        <th>归属化合物</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.tlc.spots.map((s) => {
                        const isTarget = plan.tlc?.targetSpotId === s.spotId;
                        return (
                          <tr key={s.spotId}>
                            <td>
                              <button
                                type="button"
                                className="sep-btn"
                                style={{
                                  minHeight: 23,
                                  padding: "1px 7px",
                                  borderColor: isTarget ? "var(--sep-accent)" : undefined,
                                  color: isTarget ? "var(--sep-accent-strong)" : undefined,
                                  fontWeight: isTarget ? 700 : 500,
                                }}
                                onClick={() =>
                                  setTlc((prev) =>
                                    prev
                                      ? recalculateTlcFromManualCalibration(
                                          { ...prev, targetSpotId: s.spotId },
                                          compounds,
                                        )
                                      : prev,
                                  )
                                }
                              >
                                {isTarget ? "★ 目标峰" : "设为目标"}
                              </button>
                            </td>
                            <td>Lane {s.laneIndex}</td>
                            <td style={{ fontSize: 11, color: "var(--muted)" }}>
                              ({s.xNorm.toFixed(2)}, {s.yNorm.toFixed(2)})
                            </td>
                            <td>
                              <strong>{s.rf.toFixed(3)}</strong>
                            </td>
                            <td>
                              <select
                                className="sep-select"
                                value={s.assignedCompoundId ?? ""}
                                onChange={(e) => handleAssignSpotCompound(s.spotId, e.target.value)}
                              >
                                <option value="">未指派</option>
                                {plan.compounds.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="sep-btn"
                                style={{ minHeight: 23, padding: "1px 6px", color: "var(--sep-warn)" }}
                                onClick={() => handleDeleteSpot(s.spotId)}
                              >
                                删除
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="sep-callout">
                当前处于 <strong>无 TLC 预评估模式</strong>：系统直接依据上方 SMILES 的拓扑极性表面积 (Ertl TPSA)、氢键供体/受体数及 LogP 推荐首轮探路洗脱剂（预测误差区间自动放宽至 <code>±0.14 Rf</code>）。上传真实点板图后不确定度将收敛至 <code>±0.06 Rf</code>。
              </div>
            )}
          </div>
        </div>
      </section>

      {/* PANEL 3: Eluent Recommendations + Flash Column Chromatography Setup & Gradient Schedule */}
      <section className="sep-card">
        <div className="sep-card-header">
          <h3 className="sep-card-title">
            洗脱剂与柱层析梯度建议
          </h3>
          <span className="sep-badge">点击任一洗脱剂卡片切换柱层析梯度</span>
        </div>

        <div className="sep-eluent-grid">
          {plan.eluentRecommendations.map((rec, idx) => (
            <button
              key={rec.systemName}
              type="button"
              className="sep-eluent-card"
              data-selected={plan.selectedEluentIndex === idx}
              onClick={() => setSelectedEluentIndex(idx)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", width: "100%", gap: 6 }}>
                <strong style={{ fontSize: 12.5 }}>{rec.systemName}</strong>
                <span
                  className="sep-badge"
                  data-tone={
                    rec.confidenceLevel === "high"
                      ? "green"
                      : rec.confidenceLevel === "medium"
                        ? undefined
                        : "warn"
                  }
                >
                  {rec.confidenceLevel === "high"
                    ? "高置信度"
                    : rec.confidenceLevel === "medium"
                      ? "中等置信度"
                      : "探索性外推"}
                </span>
              </div>

              <div style={{ fontSize: 12, fontWeight: 630, color: "var(--sep-accent-strong)" }}>
                {rec.ratioLabel}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <span className="sep-badge">
                  预测目标 Rf = {rec.predictedTargetRf.toFixed(2)} ± {rec.uncertaintyPlusMinusRf.toFixed(2)}
                </span>
                <span className="sep-badge">预测 ΔRf ≈ {rec.predictedDeltaRf.toFixed(2)}</span>
              </div>

              <div style={{ fontSize: 11.5, color: "var(--ink)", lineHeight: 1.42 }}>
                {rec.rationale}
              </div>

              <div className="sep-domain-note">{rec.applicabilityDomain}</div>
            </button>
          ))}
        </div>

        {/* Flash Column KPI Grid */}
        <div className="sep-kpi-grid" style={{ marginTop: 4 }}>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">硅胶 / 粗品质量比</span>
            <span className="sep-kpi-val">{plan.columnPlan.silicaToSampleRatio} : 1</span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">200–300 目硅胶用量</span>
            <span className="sep-kpi-val">{plan.columnPlan.silicaMassG} g</span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">建议层析柱内径 × 床高</span>
            <span className="sep-kpi-val">
              Φ{plan.columnPlan.columnDiameterMm} mm × {plan.columnPlan.bedHeightCm} cm
            </span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">单柱死体积 (1 CV)</span>
            <span className="sep-kpi-val">{plan.columnPlan.columnVolumeMl} mL</span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">最佳加压流速</span>
            <span className="sep-kpi-val">{plan.columnPlan.flowRateMlMin} mL/min</span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">单管收集体积</span>
            <span className="sep-kpi-val">{plan.columnPlan.fractionSizeMl} mL / 管</span>
          </div>
          <div className="sep-kpi-tile">
            <span className="sep-kpi-label">装柱润湿平衡液</span>
            <span className="sep-kpi-val">{plan.columnPlan.equilibrationVolumeMl} mL</span>
          </div>
        </div>

        {/* Elution Gradient Table */}
        <div className="sep-table-wrap">
          <table className="sep-table">
            <thead>
              <tr>
                <th>梯度步骤</th>
                <th>强溶剂 ({activeEluent.strongSolvent}) %</th>
                <th>配制比例与改性剂</th>
                <th>柱体积 (CV)</th>
                <th>配液量 (mL)</th>
                <th>预期色谱洗脱事件</th>
              </tr>
            </thead>
            <tbody>
              {plan.columnPlan.gradientTable.map((step) => (
                <tr key={step.stepNumber}>
                  <td>
                    <strong>Step {step.stepNumber}</strong>
                  </td>
                  <td>{step.strongSolventPct}%</td>
                  <td>{step.ratioLabel}</td>
                  <td>{step.columnVolumesCv} CV</td>
                  <td>
                    <strong>{step.volumeMl} mL</strong>
                  </td>
                  <td>{step.expectedEvent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="sep-callout">
          <div>
            <strong>馏分收集窗口：</strong> {plan.columnPlan.targetFractionWindow}
          </div>
          <div style={{ marginTop: 4 }}>
            <strong>TLC 追踪合并规程：</strong> {plan.columnPlan.tlcCheckGuidance}
          </div>
          <ul style={{ margin: "6px 0 0", paddingInlineStart: 18, fontSize: 11.5 }}>
            {plan.columnPlan.safetyAndPracticalNotes.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* PANEL 4: Separation Outcome Feedback Recorder */}
      <section className="sep-card">
        <div className="sep-card-header">
          <h3 className="sep-card-title">4. 纯化实测结果记录与闭环工艺修正反馈</h3>
          <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
            录入实际收率、纯度或异常现象（拖尾 / 共洗脱 / 死吸附），自动生成下一批柱层析修正参数
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
            纯品干燥质量 (mg)
            <input
              type="number"
              className="sep-input"
              style={{ width: 115 }}
              placeholder={`如 ${Math.round(crudeMassMg * 0.72)}`}
              value={fbMassMg}
              onChange={(e) => setFbMassMg(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
            HPLC / NMR 纯度 (%)
            <input
              type="number"
              step="0.1"
              className="sep-input"
              style={{ width: 115 }}
              value={fbPurityPct}
              onChange={(e) => setFbPurityPct(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
            实测出峰管号区间
            <input
              type="text"
              className="sep-input"
              style={{ width: 140 }}
              placeholder="如 第 9-15 管"
              value={fbTubeRange}
              onChange={(e) => setFbTubeRange(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
            观察到的色谱异常现象
            <select
              className="sep-select"
              value={fbIssue}
              onChange={(e) =>
                setFbIssue(
                  e.target.value as NonNullable<SeparationOutcomeFeedback["issueEncountered"]>,
                )
              }
            >
              <option value="none">无异常 (基线分离良好)</option>
              <option value="tailing">谱带拖尾 (Tailing)</option>
              <option value="streaking">条带弥散 / 柱头析出 (Streaking)</option>
              <option value="co_elution">邻近杂质共洗脱 (Co-elution)</option>
              <option value="low_recovery">回收率偏低 / 硅胶死吸附 (Low Recovery)</option>
              <option value="late_elution">出峰过晚 / 溶剂消耗大 (Late Elution)</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5, flex: "1 1 180px" }}>
            补充实验备注
            <input
              type="text"
              className="sep-input"
              placeholder="例如：干法硅藻土上样，旋蒸得白色结晶"
              value={fbNotes}
              onChange={(e) => setFbNotes(e.target.value)}
            />
          </label>

          <button type="button" className="sep-btn sep-btn-soft" onClick={handleRecordFeedback}>
            生成闭环修正建议并更新方案
          </button>
        </div>

        {plan.feedback && (
          <div className="sep-callout">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 4 }}>
              {plan.feedback.isolatedMassMg !== undefined && (
                <span>
                  <strong>实测纯品质量：</strong> {plan.feedback.isolatedMassMg} mg (质量回收率{" "}
                  {plan.feedback.isolatedYieldPct}%)
                </span>
              )}
              {plan.feedback.isolatedPurityPct !== undefined && (
                <span>
                  <strong>纯度：</strong> {plan.feedback.isolatedPurityPct}%
                </span>
              )}
              {plan.feedback.observedTargetFractionRange && (
                <span>
                  <strong>实测目标管号：</strong> {plan.feedback.observedTargetFractionRange}
                </span>
              )}
            </div>
            <div>
              <strong>闭环色谱诊断建议：</strong> {plan.feedback.adjustmentSuggestion}
            </div>
          </div>
        )}
      </section>

      <WorkupExtractionRecrystPanel
        defaultExpanded={false}
        crudeMassMg={plan.crudeMassMg}
      />
    </div>
  );
}
