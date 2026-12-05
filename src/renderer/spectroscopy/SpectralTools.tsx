import {
  BoundInputs,
  ChoiceField,
  NumberField,
  ToggleField,
} from "../scientific/WorkspaceParts";
import {
  type FitShape,
  type SpectralSettings,
  spectrumKinds,
  type SpectrumKind,
} from "./types";

type Tool = "preprocess" | "peaks" | "integration" | "fit";

export function SpectralTools({
  settings: s,
  update,
  tool,
  setTool,
  kind,
  onKind,
}: {
  settings: SpectralSettings;
  update: (patch: Partial<SpectralSettings>) => void;
  tool: Tool;
  setTool: (tool: Tool) => void;
  kind: SpectrumKind;
  onKind: (kind: SpectrumKind) => void;
}) {
  const number = (
    key: keyof SpectralSettings,
    label: string,
    min?: number,
    max?: number,
    step = "any",
  ) => (
    <NumberField
      label={label}
      value={s[key] as number}
      min={min}
      max={max}
      step={step}
      onChange={(value) => update({ [key]: value })}
    />
  );
  const check = (
    key: "minima" | "reverseX" | "showRaw" | "showBaseline" | "showPeaks",
    label: string,
  ) => (
    <ToggleField
      label={label}
      value={s[key]}
      onChange={(value) => update({ [key]: value })}
    />
  );
  return (
    <>
      <details>
        <summary>谱图信息</summary>
        <ChoiceField
          label="谱种"
          value={kind}
          options={Object.entries(spectrumKinds).map(([value, spec]) => [
            value,
            spec.title,
          ])}
          onChange={(value) => onKind(value as SpectrumKind)}
        />
        <ChoiceField
          label="信号类型"
          value={s.signalMode}
          options={[
            ["automatic", "按文件记录"],
            ["continuous", "连续谱"],
            ["discrete", "离散谱线"],
          ]}
          onChange={(value) =>
            update({ signalMode: value as SpectralSettings["signalMode"] })
          }
        />
        <p className="numeric-note">
          谱种可手动修正；保持原文件的数值和坐标单位。
        </p>
      </details>
      <details open>
        <summary>谱图处理</summary>
        <div className="numeric-segment">
          {(
            [
              ["preprocess", "预处理"],
              ["peaks", "寻峰"],
              ["integration", "积分"],
              ["fit", "拟合"],
            ] as const
          ).map(([value, title]) => (
            <button
              type="button"
              key={value}
              data-active={value === tool}
              onClick={() => setTool(value)}
            >
              {title}
            </button>
          ))}
        </div>
        {tool === "preprocess" && (
          <>
            <BoundInputs
              label="处理X范围"
              lower={s.lower}
              upper={s.upper}
              onChange={(lower, upper) => update({ lower, upper })}
            />
            {number("shift", "X偏移")}
            {number("frequencyScale", "X比例", 0.01, 100)}
            <ChoiceField
              label="基线"
              value={s.baseline}
              options={[
                ["none", "无"],
                ["linear", "端点直线"],
                ["rubberband", "橡皮筋"],
                ["asls", "AsLS"],
                ["shirley", "Shirley"],
              ]}
              onChange={(value) =>
                update({ baseline: value as SpectralSettings["baseline"] })
              }
            />
            {s.baseline === "asls" && (
              <>
                {number("lambda", "lambda", 1, 1e12)}
                {number("asymmetry", "非对称系数", 0.0001, 0.5)}
              </>
            )}
            {number("smoothing", "SG窗口", 1, 101, "2")}
            {number("polynomial", "多项式阶数", 1, 5, "1")}
            <ChoiceField
              label="归一化"
              value={s.normalization}
              options={[
                ["none", "无"],
                ["maximum", "最大绝对值"],
                ["area", "绝对面积"],
                ["vector", "向量范数"],
              ]}
              onChange={(value) =>
                update({
                  normalization: value as SpectralSettings["normalization"],
                })
              }
            />
            {number("broadening", "展宽FWHM", 0)}
            <p className="numeric-note">
              SG在真实X坐标上局部多项式拟合，窗口为奇数。离散谱线不直接做连续平滑/基线；展宽仅为模拟显示。
            </p>
          </>
        )}
        {tool === "peaks" && (
          <>
            {check("minima", "寻找向下峰")}
            {number("peakThreshold", "相对峰阈值", 0, 1)}
            {number("peakDistance", "最小X间距", 0)}
            {number("peakLimit", "峰数上限", 1, 200, "1")}
            <p className="numeric-note">
              连续谱使用局部峰高与线性半高交点；离散谱按强度筛选，不报告实测FWHM。
            </p>
          </>
        )}
        {tool === "integration" && (
          <>
            <BoundInputs
              label="积分范围"
              lower={s.integrationLower}
              upper={s.integrationUpper}
              onChange={(integrationLower, integrationUpper) =>
                update({ integrationLower, integrationUpper })
              }
            />
            <p className="numeric-note">
              连续谱采用带符号梯形积分并插值区间边界。离散谱采用选区内强度求和。
            </p>
          </>
        )}
        {tool === "fit" && (
          <>
            <ChoiceField
              label="单峰函数"
              value={s.fit}
              options={[
                ["none", "不拟合"],
                ["gaussian", "Gaussian"],
                ["lorentzian", "Lorentzian"],
                ["pseudoVoigt", "Pseudo-Voigt（50:50）"],
              ]}
              onChange={(value) => update({ fit: value as FitShape })}
            />
            <BoundInputs
              label="拟合范围"
              lower={s.fitLower}
              upper={s.fitUpper}
              onChange={(fitLower, fitUpper) => update({ fitLower, fitUpper })}
            />
            {check("minima", "拟合向下峰")}
            <p className="numeric-note">
              单峰与常数背景的阻尼非线性最小二乘；7–20000个点。Pseudo-Voigt固定50:50，不代表已分离重叠峰。
            </p>
          </>
        )}
      </details>
      <details>
        <summary>显示</summary>
        {check("reverseX", "反转X轴")}
        {check("showRaw", "显示原始信号")}
        {check("showBaseline", "显示估计基线")}
        {check("showPeaks", "标记峰位")}
        <label className="numeric-field">
          <span>处理曲线</span>
          <input
            aria-label="处理曲线颜色"
            type="color"
            value={s.color}
            onChange={(event) => update({ color: event.currentTarget.value })}
          />
        </label>
      </details>
    </>
  );
}
