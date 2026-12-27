import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  CompoundSpectralFingerprint,
  MeasuredPeakComparisonInput,
} from "../../../shared/literature/advancedLookupContracts";
import { extractSpectralFingerprintsFromTexts } from "../../../shared/literature/siSpectrumFingerprints";
import { LiteratureFingerprintPanel } from "./LiteratureFingerprintPanel";

function buildDffSpectralFingerprints(): CompoundSpectralFingerprint[] {
  return extractSpectralFingerprintsFromTexts([
    {
      sourceRef: "[#1 SI p.S4]",
      paperId: "paper-dff-si",
      paperTitle: "Supporting Information: Aerobic Oxidation of HMF to DFF",
      pageNumber: 4,
      text: [
        "2,5-Diformylfuran (DFF, Product 2a)",
        "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (d, J = 3.6 Hz, 2H).",
        "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
        "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
        "IR (ATR): νmax = 1685, 1518, 1264 cm-1.",
        "HPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 8.42 min (99.4% ee).",
      ].join("\n"),
    },
  ]);
}

describe("LiteratureFingerprintPanel", () => {
  it("1. renders SI 1H NMR, 13C NMR, HRMS, IR, and HPLC tR peak badges and displays '高置信匹配' + Δppm residual metrics when matching 1H NMR peaks are passed", () => {
    const fingerprints = buildDffSpectralFingerprints();
    expect(fingerprints).toHaveLength(1);

    const measuredH1Peaks: MeasuredPeakComparisonInput[] = [
      { position: 9.84, unit: "ppm", label: "CHO proton" },
      { position: 7.35, unit: "ppm", label: "Furan ring CH" },
    ];

    const html = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: measuredH1Peaks,
        sourceSummary: "来自 /lookup 条件矩阵一键推送 (1 篇 SI)",
        activeSampleName: "DFF-Purified-3a",
        onDismiss: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="spectrum-literature-fingerprint-panel"');
    expect(html).toContain("1 个文献化合物");
    expect(html).toContain("实测峰 2 个 · DFF-Purified-3a");
    expect(html).toContain(
      "来自 /lookup 条件矩阵一键推送 (1 篇 SI) — 自动核对 1H/13C NMR 化学位移、HRMS 精确质量误差与 HPLC 保留时间残差",
    );

    // Compound identity & SMILES
    expect(html).toContain('data-testid="spectrum-fp-compound-card"');
    expect(html).toContain("2,5-Diformylfuran (DFF, Product 2a)");
    expect(html).toContain("O=CC1=CC=C(C=O)O1");

    // 4-Modality SI badges: 1H NMR, 13C NMR, HRMS, HPLC tR (+ IR)
    expect(html).toContain("¹H NMR");
    expect(html).toContain("400 MHz, CDCl3");
    expect(html).toContain("δ 9.86");
    expect(html).toContain("(s, 2H)");
    expect(html).toContain("δ 7.33");
    expect(html).toContain("(d, J = 3.6 Hz, 2H)");

    expect(html).toContain("¹³C NMR");
    expect(html).toContain("101 MHz, CDCl3");
    expect(html).toContain("δ 179.2");
    expect(html).toContain("δ 154.1");
    expect(html).toContain("δ 119.3");

    expect(html).toContain("HRMS 高分辨质谱");
    expect(html).toContain("125.0233");
    expect(html).toContain("125.0236");
    expect(html).toContain("误差 2.40 ppm");

    expect(html).toContain("HPLC 保留时间 &amp; IR");
    expect(html).toContain("tR = 8.42 min");
    expect(html).toContain("99.4% ee");
    expect(html).toContain("1685 cm⁻¹");

    // Verdict & residual Δppm table
    expect(html).toContain('data-testid="spectrum-fp-verdict-badge"');
    expect(html).toContain("高置信匹配");
    expect(html).toContain("命中 2/2 峰 (100%)");
    expect(html).toContain("平均 |Δppm| = 0.02 ppm");
    expect(html).toContain('data-testid="spectrum-fp-residual-table"');
    expect(html).toContain("<th>Δppm</th>");
    expect(html).toContain("-0.020 ppm");
    expect(html).toContain("+0.020 ppm");
    expect(html).toContain("✓ 已匹配");
  });

  it("2. matches HPLC retention time (min), 13C NMR (ppm > 20), and HRMS (m/z) measured peaks with accurate residual delta columns", () => {
    const fingerprints = buildDffSpectralFingerprints();

    // Case A: HPLC tR (min)
    const hplcHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [
          {
            position: 8.45,
            unit: "min",
            label: "DFF Main Peak",
            areaPercent: 98.4,
          },
        ],
        onDismiss: vi.fn(),
      }),
    );

    expect(hplcHtml).toContain("高置信匹配");
    expect(hplcHtml).toContain("DFF Main Peak: ");
    expect(hplcHtml).toContain("(98.4%)");
    expect(hplcHtml).toContain("<th>ΔtR (min)</th>");
    expect(hplcHtml).toContain("+0.030 min");
    expect(hplcHtml).toContain("平均 |ΔtR (min)| = 0.030 min");

    // Case B: 13C NMR (ppm shifts > 20 trigger 13C modality matching)
    const c13Html = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [
          { position: 179.0, unit: "ppm" },
          { position: 154.3, unit: "ppm" },
          { position: 119.1, unit: "ppm" },
        ],
        onDismiss: vi.fn(),
      }),
    );

    expect(c13Html).toContain("高置信匹配");
    expect(c13Html).toContain("命中 3/3 峰 (100%)");
    expect(c13Html).toContain("-0.200 ppm");
    expect(c13Html).toContain("+0.200 ppm");

    // Case C: HRMS exact mass (m/z)
    const hrmsHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [{ position: 125.0235, unit: "m/z", label: "[M+H]+" }],
        onDismiss: vi.fn(),
      }),
    );

    expect(hrmsHtml).toContain("高置信匹配");
    expect(hrmsHtml).toContain("<th>Δm/z</th>");
    expect(hrmsHtml).toContain("+0.0002");
    expect(hrmsHtml).toContain("质量误差 1.6 ppm");
  });

  it("3. distinguishes '部分峰匹配' and '未检出匹配峰' when measured peaks exceed tolerance thresholds", () => {
    const fingerprints = buildDffSpectralFingerprints();

    // 1 of 2 1H NMR shifts matched (50% >= 35% -> partial_match)
    const partialHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [
          { position: 9.85, unit: "ppm" },
          { position: 6.5, unit: "ppm" },
        ],
        onDismiss: vi.fn(),
      }),
    );

    expect(partialHtml).toContain("部分峰匹配");
    expect(partialHtml).toContain("命中 1/2 峰 (50%)");
    expect(partialHtml).toContain("超出容差");

    // 0 of 2 1H NMR shifts matched (0% -> no_match)
    const noMatchHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [{ position: 3.85, unit: "ppm" }],
        onDismiss: vi.fn(),
      }),
    );

    expect(noMatchHtml).toContain("未检出匹配峰");
    expect(noMatchHtml).toContain("命中 0/2 峰 (0%)");
    expect(noMatchHtml).toContain("spec-badge-danger");
  });

  it("4. handles empty measured peaks ('待导入实测峰') and empty literature fingerprints gracefully without crashing", () => {
    const fingerprints = buildDffSpectralFingerprints();

    const noMeasuredHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints,
        measuredPeaks: [],
        onDismiss: vi.fn(),
      }),
    );

    expect(noMeasuredHtml).toContain(
      'data-testid="spectrum-literature-fingerprint-panel"',
    );
    expect(noMeasuredHtml).toContain("待导入实测峰");
    expect(noMeasuredHtml).toContain(
      "当前尚未检出实测峰，请导入色谱/光谱文件或点击「补充实测峰位」输入实测 δ / tR / m/z",
    );
    expect(noMeasuredHtml).toContain('data-testid="spectrum-fp-residual-table"');
    expect(noMeasuredHtml).not.toContain("高置信匹配");

    // Completely empty fingerprints + empty measured peaks opens paste drawer by default
    const emptyAllHtml = renderToStaticMarkup(
      createElement(LiteratureFingerprintPanel, {
        fingerprints: [],
        measuredPeaks: [],
        onDismiss: vi.fn(),
      }),
    );

    expect(emptyAllHtml).toContain("0 个文献化合物");
    expect(emptyAllHtml).toContain("待导入实测峰");
    expect(emptyAllHtml).toContain('data-testid="spectrum-fp-paste-drawer"');
    expect(emptyAllHtml).toContain('data-testid="spectrum-fp-fill-example"');
    expect(emptyAllHtml).toContain('data-testid="spectrum-fp-parse-btn"');
    expect(emptyAllHtml).toContain(
      "支持 1H NMR / 13C NMR / HRMS / IR / HPLC tR 混合段落自动拆分",
    );
  });
});
