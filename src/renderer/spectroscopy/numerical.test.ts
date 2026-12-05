import { describe, expect, it } from "vitest";
import { parseSpectralText } from "./parsers";
import { analyzeSpectrum, profile } from "./processing";
import { companionMatches, readOmnicSPA } from "./readers";
import {
  defaultSettings,
  settingsForSpectrum,
  type FitShape,
  type Spectrum,
} from "./types";

function spectrum(
  fn: (x: number) => number,
  low = -8,
  high = 8,
  count = 1601,
): Spectrum {
  return {
    id: "spectrum",
    title: "known signal",
    kind: "generic",
    xLabel: "x",
    yLabel: "y",
    sticks: false,
    metadata: {},
    notes: [],
    points: Array.from({ length: count }, (_, i) => {
      const x = low + (i * (high - low)) / (count - 1);
      return { x, y: fn(x) };
    }),
  };
}
describe("spectral formats", () => {
  it("decodes JCAMP SQZ/DIF/DUP and validates repeated checkpoints", () => {
    const text =
      "##TITLE=Raman\n##FIRSTX=0\n##LASTX=4\n##NPOINTS=5\n##XYDATA=(X++(Y..Y))\n0 A0JU\n3 A3J\n##END=\n";
    expect(
      parseSpectralText(text, "compressed.dx")[0].points.map(
        (point) => point.y,
      ),
    ).toEqual([10, 11, 12, 13, 14]);
    expect(
      parseSpectralText(
        text.replace("A0JU\n3 A3J", "a0jU\n3 a3j"),
        "negative.dx",
      )[0].points.map((point) => point.y),
    ).toEqual([-10, -11, -12, -13, -14]);
    const decimal =
      "##TITLE=NMR\n##FIRSTX=0.1\n##LASTX=0.5\n##NPOINTS=5\n##XYDATA=(X++(Y..Y))\n0.1 1 2 3\n0.3 3 4 5\n##END=";
    expect(parseSpectralText(decimal, "decimal.jdx")[0].points).toHaveLength(5);
    expect(() =>
      parseSpectralText(text.replace("##END=", ""), "cut.dx"),
    ).toThrow();
    expect(() =>
      parseSpectralText(text.replace("3 A3J", "3 A4J"), "bad.dx"),
    ).toThrow();
  });
  it("keeps independent MGF/MSP scans and quoted semicolon annotations", () => {
    const mgf =
      "BEGIN IONS\nTITLE=A\nPEPMASS=123.4\n10 100\n20 50\nEND IONS\nBEGIN IONS\nTITLE=B\n30 7\nEND IONS";
    const data = parseSpectralText(mgf, "s.mgf");
    expect(data).toHaveLength(2);
    expect(data[0].metadata.PEPMASS).toBe("123.4");
    const msp =
      'SCANNUMBER: 1516\nCOMPOUND_NAME: A\nNUM PEAKS: 3\n10 100 "a;b";20 50;\n30 20;\n\nName: B\nNum Peaks: 1\n40 7';
    const scans = parseSpectralText(msp, "s.msp");
    expect(scans.map((scan) => scan.title)).toEqual(["A", "B"]);
    expect(scans[0].points).toHaveLength(3);
    expect(() =>
      parseSpectralText(mgf.replaceAll("END IONS", ""), "cut.mgf"),
    ).toThrow();
    expect(() =>
      parseSpectralText(msp.replace("NUM PEAKS: 3", "NUM PEAKS: 9"), "cut.msp"),
    ).toThrow();
  });
  it("reads Gaussian IR/Raman/TDDFT as measured-value discrete lines", () => {
    const data = parseSpectralText(
      "Gaussian\nFrequencies -- 100 200\nIR Inten -- 2 5\nRaman Activ -- 7 9\nExcited State 1: Singlet-A 3.00 eV 413.28 nm f=0.1234",
      "calc.log",
    );
    expect(data.map((item) => item.kind)).toEqual([
      "infrared",
      "raman",
      "uvvis",
    ]);
    expect(data[1].points.map((point) => point.y)).toEqual([7, 9]);
    expect(data[1].yLabel).toContain("活性");
    expect(data[2].points[0]).toEqual({ x: 413.28, y: 0.1234 });
  });
  it("reads SPA directory and units; companion identity requires matching numerical data", () => {
    const count = 101,
      bytes = new Uint8Array(640 + count * 4),
      view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode("Spectral Data File"));
    view.setUint16(294, 2, true);
    bytes[304] = 2;
    view.setUint32(306, 480, true);
    view.setUint32(310, 140, true);
    bytes[320] = 3;
    view.setUint32(322, 640, true);
    view.setUint32(326, count * 4, true);
    view.setUint32(484, count, true);
    bytes[488] = 1;
    bytes[492] = 16;
    view.setFloat32(496, 4000, true);
    view.setFloat32(500, 400, true);
    for (let i = 0; i < count; i++)
      view.setFloat32(
        640 + i * 4,
        90 - 40 * Math.exp(-(((i - 45) / 4) ** 2)),
        true,
      );
    const data = readOmnicSPA(bytes, "0.SPA");
    expect(data.kind).toBe("infrared");
    expect(data.points.at(-1)?.x).toBe(400);
    expect(settingsForSpectrum(data).minima).toBe(true);
    expect(
      companionMatches(data, { ...data, points: [...data.points].reverse() }),
    ).toBe(true);
    expect(
      companionMatches(data, {
        ...data,
        points: data.points.map((point) => ({ ...point, y: point.y + 1 })),
      }),
    ).toBe(false);
    expect(() =>
      readOmnicSPA(bytes.subarray(0, bytes.length - 1), "cut.spa"),
    ).toThrow();
  });
});
describe("spectral numerical processing", () => {
  it("recovers Gaussian location, FWHM and area", () => {
    const result = analyzeSpectrum(
      spectrum((x) => Math.exp((-x * x) / 2)),
      defaultSettings(),
    );
    expect(result.peaks).toHaveLength(1);
    expect(result.peaks[0].x).toBeCloseTo(0, 12);
    expect(result.peaks[0].fwhm).toBeCloseTo(2 * Math.sqrt(2 * Math.log(2)), 3);
    expect(result.integral).toBeCloseTo(Math.sqrt(2 * Math.PI), 8);
  });
  it("preserves polynomial edges with SG and interpolates exact integral boundaries", () => {
    const data = spectrum((x) => 2 * x * x + 3 * x + 1, 0, 10, 101);
    const result = analyzeSpectrum(data, {
      ...defaultSettings(),
      smoothing: 9,
      polynomial: 2,
    });
    for (let i = 0; i < result.processed.length; i++)
      expect(result.processed[i].y).toBeCloseTo(data.points[i].y, 8);
    const integral = analyzeSpectrum(
      spectrum((x) => 2 * x + 1, 0, 10, 11),
      {
        ...defaultSettings(),
        integrationLower: "1.1",
        integrationUpper: "4.7",
      },
    );
    expect(integral.integral).toBeCloseTo(
      4.7 ** 2 + 4.7 - (1.1 ** 2 + 1.1),
      12,
    );
  });
  it("recovers baseline and normalizations without changing original points", () => {
    const data = spectrum(
      (x) => 1 + 0.02 * x + 3 * Math.exp(-(((x - 40) / 4) ** 2)),
      0,
      100,
      1001,
    );
    const original = data.points.map((point) => point.y);
    for (const baseline of ["linear", "rubberband", "asls"] as const) {
      const result = analyzeSpectrum(data, { ...defaultSettings(), baseline });
      const error =
        result.baseline.reduce(
          (sum, point) => sum + Math.abs(point.y - (1 + 0.02 * point.x)),
          0,
        ) / result.baseline.length;
      expect(error).toBeLessThan(0.15);
      expect(
        result.peaks.reduce((a, b) => (a.prominence > b.prominence ? a : b)).x,
      ).toBeCloseTo(40, 1);
    }
    for (const normalization of ["maximum", "area", "vector"] as const) {
      const result = analyzeSpectrum(
        spectrum((x) => Math.exp((-x * x) / 2)),
        { ...defaultSettings(), normalization },
      );
      if (normalization === "maximum")
        expect(
          Math.max(...result.processed.map((point) => point.y)),
        ).toBeCloseTo(1, 12);
      if (normalization === "area") expect(result.integral).toBeCloseTo(1, 12);
      if (normalization === "vector")
        expect(
          result.processed.reduce((sum, point) => sum + point.y ** 2, 0),
        ).toBeCloseTo(1, 12);
    }
    expect(data.points.map((point) => point.y)).toEqual(original);
  });
  it("recovers all three non-linear single-peak profiles", () => {
    for (const fit of ["gaussian", "lorentzian", "pseudoVoigt"] as FitShape[]) {
      const data = spectrum(
        (x) => profile(x, [4, 1.3, 1.7, 0.2], fit),
        -5,
        7,
        601,
      );
      const result = analyzeSpectrum(data, { ...defaultSettings(), fit }).fit!;
      expect(result.converged).toBe(true);
      expect(result.center).toBeCloseTo(1.3, 3);
      expect(result.fwhm).toBeCloseTo(1.7, 2);
      expect(result.amplitude).toBeCloseTo(4, 2);
      expect(result.rSquared).toBeGreaterThan(0.999);
    }
  });
  it("treats every centroid as a line, sums repeated m/z, and makes broadened widths explicit", () => {
    const data: Spectrum = {
      ...spectrum(() => 0),
      kind: "mass",
      sticks: true,
      points: [
        { x: 100, y: 5 },
        { x: 100, y: 5 },
        { x: 200, y: 20 },
        { x: 300, y: 5 },
      ],
    };
    const result = analyzeSpectrum(data, defaultSettings());
    expect(result.integral).toBe(35);
    expect(result.peaks).toHaveLength(3);
    expect(result.peaks.every((peak) => peak.fwhm === undefined)).toBe(true);
    expect(
      analyzeSpectrum(data, { ...defaultSettings(), normalization: "area" })
        .integral,
    ).toBeCloseTo(1, 12);
    expect(() =>
      analyzeSpectrum(data, { ...defaultSettings(), smoothing: 9 }),
    ).toThrow();
    const broad = analyzeSpectrum(
      { ...data, points: [{ x: 200, y: 20 }] },
      { ...defaultSettings(), broadening: 10 },
    );
    expect(broad.processed).toHaveLength(4096);
    expect(broad.peaks[0].fwhm).toBeCloseTo(10, 1);
    expect(data.points).toHaveLength(4);
  });
});
