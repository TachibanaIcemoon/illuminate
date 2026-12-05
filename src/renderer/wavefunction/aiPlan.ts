import type {
  GaussianCheckpoint,
  WavefunctionOperation,
} from "../../shared/wavefunction";
import type { GaussianControls } from "./GaussianPanel";
const operations = new Set<WavefunctionOperation>([
  "orbital",
  "density",
  "spinDensity",
  "potential",
  "elf",
  "lol",
  "rdg",
  "interactionDensity",
  "mulliken",
  "lowdin",
  "hirshfeld",
  "cm5",
  "mayer",
  "wiberg",
  "qtaim",
  "espSurface",
  "nci",
  "igmh",
]);
/** An AI suggestion is data for the same fixed engine adapter, never a menu script. */
export function parseGaussianPlan(
  text: string,
  checkpoint: GaussianCheckpoint,
): GaussianControls {
  const clean = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  const value: unknown = JSON.parse(clean);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("计算方案应为JSON对象。");
  const p = value as Record<string, unknown>;
  if (
    Object.keys(p).some(
      (k) =>
        !["operation", "quality", "orbital", "beta", "fragments"].includes(k),
    )
  )
    throw new Error("方案包含不支持的字段；不接受路径、脚本或菜单。");
  if (
    typeof p.operation !== "string" ||
    !operations.has(p.operation as WavefunctionOperation) ||
    ![1, 2, 3].includes(Number(p.quality))
  )
    throw new Error("分析方法或网格质量无效。");
  if (p.beta !== undefined && typeof p.beta !== "boolean")
    throw new Error("自旋通道无效。");
  const beta = p.beta === true,
    orbital =
      p.orbital === undefined
        ? Math.max(
            1,
            beta ? checkpoint.betaElectrons : checkpoint.alphaElectrons,
          )
        : Number(p.orbital),
    quality = Number(p.quality) as 1 | 2 | 3;
  if (
    p.operation === "orbital" &&
    (!Number.isInteger(orbital) ||
      orbital < 1 ||
      orbital >
        (beta ? checkpoint.betaEnergies : checkpoint.alphaEnergies).length)
  )
    throw new Error("轨道编号或自旋通道超出输入范围。");
  let fragments: number[][] = [];
  if (p.operation === "igmh") {
    if (
      !Array.isArray(p.fragments) ||
      p.fragments.some(
        (f) =>
          !Array.isArray(f) ||
          !f.length ||
          f.some((n) => typeof n !== "number" || !Number.isInteger(n)),
      )
    )
      throw new Error("IGMH需要用户明确提供原子编号片段。");
    fragments = p.fragments as number[][];
    const all = fragments.flat();
    if (
      fragments.length < 2 ||
      fragments.length > 20 ||
      all.length !== checkpoint.atoms.length ||
      new Set(all).size !== all.length ||
      all.some((n) => n < 1 || n > checkpoint.atoms.length)
    )
      throw new Error("IGMH片段必须无重叠并完整覆盖原子。");
  }
  return {
    operation: p.operation as WavefunctionOperation,
    quality,
    orbital,
    beta,
    fragments,
  };
}
