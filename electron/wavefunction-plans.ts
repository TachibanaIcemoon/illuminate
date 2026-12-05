import type {
  FieldKind,
  GaussianCheckpoint,
  WavefunctionOperation,
  WavefunctionEngineRequest,
} from "../src/shared/wavefunction.js";
type Plan = {
  script: string;
  outputs: string[];
  grids?: [string, FieldKind, string][];
};
const gridDefinitions: Partial<
  Record<
    WavefunctionOperation,
    { function: number; output: string; kind: FieldKind }
  >
> = {
  orbital: { function: 4, output: "MOvalue.cub", kind: "orbital" },
  density: { function: 1, output: "density.cub", kind: "density" },
  spinDensity: { function: 5, output: "spindensity.cub", kind: "spinDensity" },
  potential: { function: 12, output: "totesp.cub", kind: "potential" },
  elf: { function: 9, output: "ELF.cub", kind: "elf" },
  lol: { function: 10, output: "LOL.cub", kind: "lol" },
  rdg: { function: 13, output: "RDG.cub", kind: "rdg" },
  interactionDensity: {
    function: 15,
    output: "signlambda2rho.cub",
    kind: "interactionDensity",
  },
};
export function plan(
  r: WavefunctionEngineRequest,
  cp: GaussianCheckpoint,
): Plan {
  if (![1, 2, 3].includes(r.quality)) throw new Error("网格质量无效。");
  const grid = gridDefinitions[r.operation];
  if (grid) {
    let script = `5\n${grid.function}\n`;
    if (r.operation === "orbital") {
      const es = r.beta ? cp.betaEnergies : cp.alphaEnergies;
      if (
        !Number.isInteger(r.orbital) ||
        r.orbital! < 1 ||
        r.orbital! > es.length
      )
        throw new Error("轨道编号或自旋通道无效。");
      script += `${r.beta ? -r.orbital! : r.orbital}\n`;
    }
    script += `${r.quality}\n2\n0\nq\n`;
    return {
      script,
      outputs: [grid.output],
      grids: [
        [
          grid.output,
          grid.kind,
          r.operation === "orbital"
            ? `${r.beta ? "β" : "α"} MO ${r.orbital}`
            : grid.kind,
        ],
      ],
    };
  }
  switch (r.operation) {
    case "mulliken":
      return { script: "7\n5\n1\ny\n0\n0\nq\n", outputs: ["input.chg"] };
    case "lowdin":
      return { script: "7\n6\n\ny\n0\nq\n", outputs: ["input.chg"] };
    case "hirshfeld":
      return { script: "7\n1\n1\ny\n0\nq\n", outputs: ["input.chg"] };
    case "cm5":
      return { script: "7\n16\n1\ny\n0\nq\n", outputs: ["input.chg"] };
    case "mayer":
    case "wiberg":
      return {
        script: `9\n${r.operation === "mayer" ? 1 : 3}\ny\n0\nq\n`,
        outputs: ["bndmat.txt"],
      };
    case "qtaim":
      if (cp.atoms.length > 200) throw new Error("自动QTAIM搜索最多200原子。");
      return {
        script: "2\n-1\n11\n0.1\n0\n2\n3\n4\n5\n-4\n4\n0\n7\n-1\n-10\nq\n",
        outputs: ["CPs.txt", "paths.txt", "CPprop.txt"],
      };
    case "espSurface":
    case "nci": {
      const esp = r.operation === "espSurface";
      return {
        script: `5\n${esp ? 1 : 13}\n${r.quality}\n2\n0\n5\n${esp ? 12 : 15}\n${r.quality}\n2\n0\nq\n`,
        outputs: esp
          ? ["density.cub", "totesp.cub"]
          : ["RDG.cub", "signlambda2rho.cub"],
        grids: esp
          ? [
              ["density.cub", "density", "电子密度"],
              ["totesp.cub", "potential", "静电势"],
            ]
          : [
              ["RDG.cub", "rdg", "RDG"],
              ["signlambda2rho.cub", "interactionDensity", "sign(λ₂)ρ"],
            ],
      };
    }
    case "igmh": {
      const fragments = r.fragments ?? [],
        all = fragments.flat();
      if (
        fragments.length < 2 ||
        fragments.length > 20 ||
        fragments.some((f) => !f.length) ||
        all.length !== cp.atoms.length ||
        new Set(all).size !== all.length ||
        all.some((n) => !Number.isInteger(n) || n < 1 || n > cp.atoms.length)
      )
        throw new Error(
          "IGMH需要2–20个不重复片段，以1起始编号完整覆盖所有原子。",
        );
      return {
        script: `20\n11\n${fragments.length}\n${fragments.map((f) => f.toSorted((a, b) => a - b).join(",")).join("\n")}\n${r.quality}\n3\n0\n0\nq\n`,
        outputs: ["dg_inter.cub", "sl2r.cub", "dg_intra.cub", "dg.cub"],
        grids: [
          ["dg_inter.cub", "densityGradient", "δg inter"],
          ["sl2r.cub", "interactionDensity", "sign(λ₂)ρ"],
          ["dg_intra.cub", "densityGradient", "δg intra"],
          ["dg.cub", "densityGradient", "δg total"],
        ],
      };
    }
    default:
      throw new Error("未支持的固定分析操作。");
  }
}
