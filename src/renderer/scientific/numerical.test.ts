import { describe, expect, it } from "vitest";
import {
  analyzeTable,
  defaultHeatmap,
  diagnostics,
  heatmap,
  histogram,
  sampled,
} from "./math";
import { parseScientificText } from "./parsers";
import type { NumericTable } from "./types";
import { gzipSync, deflateRawSync } from "node:zlib";
import { crc32, readZip } from "./archive";
import { readDelimitedFile, readScientificFile } from "./parsers";
import { readSpectralFile } from "../spectroscopy/parsers";

const table = (
  rows: (number | null)[][],
  columns = ["x", "y"],
): NumericTable => ({
  id: "test",
  title: "data",
  format: "CSV",
  columns,
  rows,
  notes: [],
});

describe("scientific import parity with supplied Swift cases", () => {
  it("streams tables with quoted newlines, escaped quotes and multibyte text on page boundaries", async () => {
    const page = 512 * 1024;
    const title = '"x","y"\r\n';
    const text = title + '1,"' + "a".repeat(page - title.length - 4) + '好\r\n""ok"""\r\n2,43%\n3,0';
    const [first] = await readDelimitedFile(new Blob([text]),"data.csv",undefined,true) ?? [];
    expect(first.columns).toEqual(["x","y"]);
    expect(first.rows).toEqual([[1,null],[2,43],[3,0]]);
    await expect(readDelimitedFile(new Blob([text+'"']),"data.csv")).rejects.toThrow(/引号/);
  });

  it("streams spectral tables and respects abort before the first page", async () => {
    const source = new Blob(["Wavenumber,Absorbance\r\n",("110,0.5"+" ".repeat(8192)+"\r\n").repeat(1025)]);
    const controller = new AbortController();
    controller.abort();
    await expect(readScientificFile(source,"record.csv",controller.signal)).rejects.toMatchObject({name:"AbortError"});
    const spectral = await readSpectralFile(source,"record.csv");
    expect(spectral[0].points).toHaveLength(1025);
  });
  it.each(["content.xml", "xl/_rels/workbook.xml.rels"])(
    "decodes gzip/UTF16 input and preserves verified ZIP member %s",
    async (memberName) => {
      const utf16 = new Uint8Array([
        0xff,
        0xfe,
        ...new Uint8Array(Buffer.from("时间;能量\n0;-1\n1;-2\n", "utf16le")),
      ]);
      expect(
        (await readScientificFile(new Blob([utf16]), "data.txt"))[0].columns,
      ).toEqual(["时间", "能量"]);
      const compressed = gzipSync(Buffer.from("x,y\n0,2\n1,3"));
      expect(
        (await readScientificFile(new Blob([compressed]), "data.csv.gz"))[0]
          .rows,
      ).toEqual([
        [0, 2],
        [1, 3],
      ]);
      const name = new TextEncoder().encode(memberName),
        data = new TextEncoder().encode("<table>real contents</table>"),
        payload = deflateRawSync(data);
      const central = 30 + name.length + payload.length,
        end = central + 46 + name.length;
      const zip = new Uint8Array(end + 22),
        view = new DataView(zip.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(8, 8, true);
      view.setUint32(14, crc32(data), true);
      view.setUint32(18, payload.length, true);
      view.setUint32(22, data.length, true);
      view.setUint16(26, name.length, true);
      zip.set(name, 30);
      zip.set(payload, 30 + name.length);
      view.setUint32(central, 0x02014b50, true);
      view.setUint16(central + 10, 8, true);
      view.setUint32(central + 16, crc32(data), true);
      view.setUint32(central + 20, payload.length, true);
      view.setUint32(central + 24, data.length, true);
      view.setUint16(central + 28, name.length, true);
      zip.set(name, central + 46);
      view.setUint32(end, 0x06054b50, true);
      view.setUint16(end + 10, 1, true);
      view.setUint32(end + 16, central, true);
      expect(
        new TextDecoder().decode((await readZip(zip)).get(memberName)),
      ).toBe("<table>real contents</table>");
      view.setUint32(central + 16, crc32(data) + 1, true);
      await expect(readZip(zip)).rejects.toThrow("校验失败");
    },
  );
  it("preserves quoted multiline headers, missing rows, duplicate labels and Fortran exponents", () => {
    const result = parseScientificText(
      '\uFEFF"time, ps",energy,energy\r\n,1D+1,2\r\n1,NaN,3\r\n2,,4\r\n,,\r\n3,4,5\r\n',
      "data.csv",
    )[0];
    expect(result.columns).toEqual(["time, ps", "energy", "energy (2)"]);
    expect(result.rows).toEqual([
      [null, 10, 2],
      [1, null, 3],
      [2, null, 4],
      [null, null, null],
      [3, 4, 5],
    ]);
    const multiline = parseScientificText(
      '"x\naxis";"E ""total"""\n1;2\n2;3',
      "semi.csv",
    )[0];
    expect(multiline.columns).toEqual(["x\naxis", 'E "total"']);
    for (const bad of ["x,y\n1,2,3", 'x,y\n"1"oops,2', 'x,y\n1,"2'])
      expect(() => parseScientificText(bad, "bad.csv")).toThrow();
  });
  it("separates XVG sets and LAMMPS runs with actual labels and units", () => {
    const xvg = parseScientificText(
      '@ xaxis label "Time (ps)"\n@ yaxis label "RMSD (nm)"\n@ s0 legend "Backbone"\n0 0.1\n1 0.2\n&\n0 0.3\n1 0.4',
      "rmsd.xvg",
    );
    expect(xvg).toHaveLength(2);
    expect(xvg[0].columns).toEqual(["Time (ps)", "Backbone"]);
    const runs = parseScientificText(
      "LAMMPS (22 Jul 2025)\nunits metal\nStep Temp PotEng\n0 300 -123\n100 302 -124\nLoop time of 0.1\nunits real\nStep Temp PotEng Press\n0 298 -5 1\nLoop time",
      "log.lammps",
    );
    expect(runs).toHaveLength(2);
    expect(runs[0].rows).toEqual([
      [0, 300, -123],
      [100, 302, -124],
    ]);
    expect(runs[1].notes.join()).toContain("real");
    expect(
      parseScientificText(
        "#! FIELDS time cv sigma height biasf\n1 0.2 0.1 1.2 10",
        "HILLS",
      )[0].notes.join(),
    ).toContain("未执行sum_hills");
  });
  it("reads nested JSON records, split/column tables and JSONL without inventing categorical numbers", () => {
    const records = parseScientificText(
      '[{"time":0,"energy":-1,"sample":"control"},{"time":1,"energy":null,"nested":{"force":2}}]',
      "records.json",
    )[0];
    expect(records.columns).toEqual([
      "energy",
      "sample",
      "time",
      "nested.force",
    ]);
    expect(records.rows).toEqual([
      [-1, null, 0, null],
      [null, null, 1, 2],
    ]);
    expect(records.notes.join()).toContain("control");
    expect(
      parseScientificText('{"x":[0,1],"y":[2,null]}', "columns.json")[0].rows,
    ).toEqual([
      [0, 2],
      [1, null],
    ]);
    expect(
      parseScientificText(
        '{"columns":["100","200"],"data":[[0,2],[1,3]]}',
        "split.json",
      )[0].columns,
    ).toEqual(["100", "200"]);
    expect(
      parseScientificText('{"x":0,"y":2}\n{"x":1,"y":3}', "records.txt")[0]
        .format,
    ).toBe("JSONL");
    for (const bad of [
      '{"x":[1,2],"y":[3]}',
      "[[1,2],[3]]",
      '[{"x":[1,2]}]',
      '[{"flag":true}]',
    ])
      expect(() => parseScientificText(bad, "bad.json")).toThrow();
  });
  it("retains SCF methods, negative frequencies, ionic/electronic records and OUTCAR energies", () => {
    const gaussian = parseScientificText(
      "Gaussian\nSCF Done: E(RB3LYP) = -76.123456D+00 A.U.\nSCF Done: E(RHF) = -75.1 A.U.\nFrequencies -- -120.2 1600.5 3600\nIR Inten -- 1.2 2.3 3.4\nRaman Activ -- 10.2 20.3 30.4",
      "water.log",
    );
    expect(gaussian).toHaveLength(3);
    expect(gaussian[2].rows[0]).toEqual([1, -120.2, 1.2, 10.2]);
    const vasp = parseScientificText(
      "DAV: 1 -.13238703E+04 -.132E+04 -.934E+02 56 .28E+02\nRMM: 2 -.13401522E+04 -.16E+02\n1 F= -.13401522E+04 E0= -.13397340E+04 d E =-.12E-01\n2 T= 1873 E= -.133E+04 F= -.1341E+04 E0= -.134E+04\nEK= .11E+02",
      "OSZICAR",
    );
    expect(vasp).toHaveLength(2);
    expect(vasp[0].rows[1][5]).toBe(11);
    expect(vasp[1].rows.map((row) => row[1])).toEqual([1, 2]);
    expect(
      parseScientificText(
        "free   energy TOTEN = -12.345678 eV\nenergy without entropy= -12.34 energy(sigma->0) = -12.33",
        "OUTCAR",
      )[0].rows[0],
    ).toEqual([1, -12.345678, -12.34, -12.33]);
    expect(() =>
      parseScientificText("unrelated program\n0 2\n1 3", "other.out"),
    ).toThrow();
  });
});

describe("scientific numerical results", () => {
  it("fits positive and negative slopes, excludes missing pairs and segments restarts", () => {
    const data = table(Array.from({ length: 6 }, (_, x) => [x, 2 * x + 1]));
    const result = analyzeTable(data, 0, [1], 1, 3).columns[0];
    expect(result.count).toBe(3);
    expect(result.mean).toBe(5);
    expect(result.standardDeviation).toBe(2);
    expect(result.slope).toBe(2);
    expect(result.intercept).toBe(1);
    expect(result.rSquared).toBeCloseTo(1, 12);
    expect(
      analyzeTable(
        table([
          [0, 3],
          [1, 1],
          [2, -1],
        ]),
        0,
        [1],
      ).columns[0].rSquared,
    ).toBeCloseTo(1, 12);
    const points = analyzeTable(
      table([
        [0, 2],
        [1, null],
        [2, 4],
        [0, 6],
        [1, 8],
      ]),
      0,
      [1],
    ).columns[0].points;
    expect(points[0].segment).not.toBe(points[1].segment);
    expect(points[1].segment).not.toBe(points[2].segment);
    expect(points[2].segment).toBe(points[3].segment);
    expect(
      analyzeTable(
        table([
          [1, 2],
          [1, 2],
        ]),
        0,
        [1],
      ).columns[0].slope,
    ).toBeUndefined();
  });
  it("keeps narrow peaks in display sampling while computing all rows", () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => [
      i,
      i === 4321 ? 100 : 0,
    ]);
    const result = analyzeTable(table(rows), 0, [1]);
    expect(result.columns[0].mean).toBeCloseTo(0.01, 12);
    expect(result.csv.trim().split("\n")).toHaveLength(10_001);
    expect(
      sampled(result.columns[0].points).some((point) => point.y === 100),
    ).toBe(true);
  });
  it("normalizes histogram density, handles constants, and counts heatmap grid edges exactly", () => {
    const distribution = histogram(
      table(
        Array.from({ length: 10_000 }, (_, i) => [i % 10]).concat([
          [null as unknown as number],
        ]),
        ["x"],
      ),
      0,
      9,
      true,
    );
    expect(distribution.count).toBe(10_000);
    expect(distribution.missing).toBe(1);
    expect(
      distribution.bins.reduce(
        (sum, bin) => sum + bin.value * (bin.upper - bin.lower),
        0,
      ),
    ).toBeCloseTo(1, 12);
    expect(histogram(table([[7], [7]], ["x"]), 0, 20, false).bins).toHaveLength(
      1,
    );
    const map = heatmap(
      table(
        [
          [0, 0, 2],
          [0.1, 0.1, 4],
          [0.2, 0.2, 6],
          [null, 0, 8],
        ],
        ["x", "y", "z"],
      ),
      { ...defaultHeatmap(), binsX: 2, binsY: 2 },
    );
    expect(map.usedRows).toBe(3);
    expect(map.missingRows).toBe(1);
    expect(map.cells.map((cell) => cell.count)).toEqual([1, 2]);
    expect(map.cells[1].value).toBe(5);
    expect(
      diagnostics(
        table([
          [0, 3],
          [1, 2],
          [2, 1],
        ]),
        [0, 1],
        "correlation",
      ),
    ).toContain("Pearson r=-1");
  });
});
