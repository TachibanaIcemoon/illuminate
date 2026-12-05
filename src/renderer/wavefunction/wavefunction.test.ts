import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  BOHR,
  combineDensity,
  exportCube,
  integral,
  parseElectronic,
  planeAverage,
  sample,
  workFunction,
  type ElectronicVolume,
} from "../../shared/wavefunction";
import { isosurface, makeSurfaces } from "./geometry";
const reference = join(process.cwd(), "src/renderer/wavefunction/reference");
const parseVolume = (
  text: string,
  filename = "field.cube",
  kind: "unknown" | "density" = "unknown",
) => {
  const p = parseElectronic(text, filename, "test", { kind });
  if (p.type !== "volume") throw new Error("Expected volume");
  return p.volume;
};
const cube = (values = "0 1 2 3 4 5 6 7", count = "1", extra = "") =>
  `fixture\nfinite grid\n${count} 0 0 0\n2 1 0 0\n2 0 1 0\n2 0 0 1\n1 1 .5 .5 .5\n${extra}${values}\n`;
function analytic(n = 3, periodic = false): ElectronicVolume {
  return {
    atoms: [],
    origin: [0, 0, 0],
    steps: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    dimensions: [n, n, n],
    periodic,
    fields: [
      {
        id: "0",
        title: "x",
        kind: "density",
        unit: "electronsPerAngstrom3",
        values: Float64Array.from({ length: n ** 3 }, (_, i) =>
          Math.floor(i / n ** 2),
        ),
      },
    ],
    source: {
      filename: "analytic",
      sha256: "analytic",
      format: "analytic",
      parserVersion: 1,
      transformations: [],
      warnings: [],
    },
  };
}
describe("Wavefunction numerical migration", () => {
  it("matches the independently documented public VASP references including spin, ELF, potential and gz", () => {
    const refs = JSON.parse(
      readFileSync(join(reference, "provenance.json"), "utf8"),
    );
    for (const r of refs.files) {
      const bytes = gunzipSync(readFileSync(join(reference, r.file)));
      const v = parseVolume(
        bytes.toString("utf8"),
        r.file.replace(/\.gz$/, ""),
      );
      expect(v.dimensions).toEqual(r.dimensions);
      expect(v.atoms.length).toBe(r.atoms);
      v.fields.forEach((f, i) => {
        const key = i === 0 ? "total" : "diff",
          expected = r.fields[key],
          scale = f.unit === "electronsPerAngstrom3" ? r.volume : 1;
        let lo = Infinity,
          hi = -Infinity;
        for (const n of f.values) {
          lo = Math.min(lo, n);
          hi = Math.max(hi, n);
        }
        expect(lo).toBeCloseTo(expected.min_raw / scale, 7);
        expect(hi).toBeCloseTo(expected.max_raw / scale, 7);
        [0, 1, 7, f.values.length / 2, f.values.length - 1].forEach(
          (index, k) =>
            expect(f.values[index]).toBeCloseTo(
              expected.probes_raw[k] / scale,
              7,
            ),
        );
        if (f.unit === "electronsPerAngstrom3")
          expect(integral(v, i)).toBeCloseTo(expected.mean_raw, 7);
      });
    }
  });
  it("preserves Cube multi-dataset IDs, interleaving, loop order and explicit units", () => {
    const v = parseVolume(
      cube("0 10 1 11 2 12 3 13 4 14 5 15 6 16 7 17", "-1", "2 5\n8\n"),
    );
    expect(v.fields.map((f) => f.datasetIndex)).toEqual([5, 8]);
    expect([...v.fields[1].values]).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
    const density = parseVolume(cube("1 1 1 1 1 1 1 1"), "rho.cube", "density");
    expect(integral(density, 0)).toBeCloseTo(1, 12);
    expect(density.fields[0].values[0]).toBeCloseTo(1 / BOHR ** 3, 12);
    const restored = parseVolume(exportCube(density, 0));
    expect(restored.fields[0].kind).toBe("density");
    expect(parseVolume(exportCube(density, 0).replace(/^illuminate /, "TimStudy ")).fields[0].kind).toBe("density");
    expect(integral(restored, 0)).toBeCloseTo(1, 10);
    expect(() => parseVolume(cube().replace("2 1 0 0", "-2 1 0 0"))).toThrow(
      /单位/,
    );
    expect([
      ...parseVolume(
        cube().replace(
          "finite grid",
          "OUTER LOOP: Z, MIDDLE LOOP: Y, INNER LOOP: X",
        ),
      ).fields[0].values,
    ]).toEqual([0, 4, 2, 6, 1, 5, 3, 7]);
  });
  it("distinguishes skew grid interpolation, plane normal distance and finite/periodic integration", () => {
    const v = analytic();
    v.steps = [
      [2, 0, 0],
      [1, 1, 0],
      [0, 0, 1],
    ];
    expect(planeAverage(v, 0, 0)[1].distance).toBeCloseTo(Math.sqrt(2), 12);
    expect(sample(v, 0, [1.5, 0.5, 0.8])).toBeCloseTo(0.5, 12);
    expect(sample(v, 0, [-2, 0, 0])).toBeUndefined();
    v.periodic = true;
    expect(sample(v, 0, [-1, 0, 0])).toBeCloseTo(1, 12);
    expect(integral(analytic(), 0)).toBe(8);
    expect(integral(analytic(3, true), 0)).toBe(27);
  });
  it("builds an actual plane isosurface with area and outward normals including periodic seam", () => {
    const potential = analytic();
    potential.fields[0].kind = "potential";
    potential.fields[0].unit = "electronVolt";
    potential.fields[0].values = potential.fields[0].values.map((v) => v - 4);
    expect(
      makeSurfaces(potential, 0, -3.25, 1, false).positive.area,
    ).toBeCloseTo(4, 8);
    for (const stride of [1, 2]) {
      const mesh = isosurface(analytic(), 0, 0.75, stride);
      expect(mesh.triangles).toBeGreaterThan(0);
      expect(mesh.area).toBeCloseTo(4, 8);
      for (let i = 0; i < mesh.positions.length; i += 3) {
        expect(mesh.positions[i]).toBeCloseTo(0.75, 8);
        expect(mesh.normals[i]).toBeLessThan(-0.999);
      }
    }
    const mesh = isosurface(analytic(2, true), 0, 0.5);
    expect(mesh.area).toBeCloseTo(8, 8);
    expect(
      [...mesh.positions].some(
        (v, i) => i % 3 === 0 && Math.abs(v - 1.5) < 1e-6,
      ),
    ).toBe(true);
  });
  it("rejects mismatched density references and requires explicit work-function inputs", () => {
    const v = analytic(4, true),
      r = analytic(4, true);
    expect(
      combineDensity(
        v,
        0,
        [{ volume: r, field: 0 }],
        "difference",
      ).fields[0].values.every((x) => x === 0),
    ).toBe(true);
    r.origin = [0.01, 0, 0];
    expect(() =>
      combineDensity(v, 0, [{ volume: r, field: 0 }], "difference"),
    ).toThrow(/一致/);
    v.fields[0].kind = "potential";
    v.fields[0].unit = "electronVolt";
    v.fields[0].values.fill(6);
    expect(() => workFunction(v, 0, 2, 0, 3, 2, false)).toThrow();
    const w = workFunction(v, 0, 2, 0, 3, 2, true);
    expect(w.workFunction).toBe(4);
    expect(w.standardDeviation).toBe(0);
  });
  it("reads original real FCHK files without substituting charge or energy metadata", () => {
    for (const f of [
      "water_sto3g_hf_g03.fchk",
      "water_ccpvdz_pure_hf_g03.fchk",
      "ch3_hf_sto3g.fchk",
      "h_sto3g.fchk",
    ]) {
      const bytes = readFileSync(join(reference, "Gaussian", f)),
        hash = createHash("sha256").update(bytes).digest("hex"),
        p = parseElectronic(bytes.toString("utf8"), f, hash);
      expect(p.type).toBe("checkpoint");
      if (p.type === "checkpoint") {
        expect(p.checkpoint.hasBasis).toBe(true);
        expect(p.checkpoint.hasAlphaCoefficients).toBe(true);
        expect(p.checkpoint.alphaElectrons + p.checkpoint.betaElectrons).toBe(
          p.checkpoint.electrons,
        );
        expect(p.checkpoint.source.sha256).toBe(hash);
        if (f.startsWith("water_sto")) {
          expect(p.checkpoint.electrons).toBe(10);
          expect(p.checkpoint.charge).toBe(0);
          expect(p.checkpoint.totalEnergy).toBeCloseTo(-74.959292328444, 8);
        }
      }
    }
  });
});
