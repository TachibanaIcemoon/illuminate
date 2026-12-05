import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installXMLDOM } from "../chemistry/testDOM";
import { readZip } from "../scientific/archive";
import { importReagents, integrateChromatogram, parseCalibrationRows, parsePeaks, parseSignal, xlsxBytes } from "./files";

describe("chemical-space and UPLC input files", () => {
  beforeEach(installXMLDOM);
  afterEach(() => vi.unstubAllGlobals());

  it("parses CSV text fields, measurement units, inventory, and canonical identifiers", async () => {
    const csv = 'code,name,category,cas,molarMass,chargeValue,chargeBasis,inventoryValue,inventoryUnit,available\r\na,"Test, salt",salt,64-19-7,60.05,0.2,amountMmol,9,g,false';
    const parsed = await importReagents(new Blob([csv]), "catalog.csv");
    expect(parsed).toMatchObject([{ code: "A", name: "Test, salt", molarMass: 60.05, cas: "64-19-7",
      charge: { basis: "amountMmol", value: 0.2 }, inventory: { value: 9, unit: "g" }, available: false }]);
    await expect(importReagents(new Blob([csv + '\na,Duplicate,test,,,,,,,true']), "duplicate.csv")).rejects.toThrow("重复");
  });

  it("reads an XLSX workbook without dropping names and preserves text cells on export", async () => {
    const workbook = xlsxBytes([["code", "name", "category", "formula", "molarMass"], ["LAB-1", "试剂 & 一号", "样例", "H2O", 18.015]]);
    expect((await readZip(workbook)).has("xl/worksheets/sheet1.xml")).toBe(true);
    await expect(importReagents(new Blob([new Uint8Array(workbook)]), "table.xlsx")).resolves.toMatchObject([
      { code: "LAB-1", name: "试剂 & 一号", category: "样例", molarMass: 18.015 },
    ]);
    await expect(importReagents(new Blob(['[{"code":"J1","name":"A","category":"solvent"}]']), "catalog.json"))
      .resolves.toMatchObject([{ code: "J1", available: true }]);
  });

  it("parses a generic peak table and detects and integrates a baseline-corrected signal", () => {
    expect(parsePeaks("retentionMin,area,height\n4.0,42,2")).toEqual([{ retentionMin: 4, area: 42, height: 2 }]);
    const signal = parseSignal("timeMin signal\n0 1\n1 2\n2 4\n3 2\n4 1");
    expect(integrateChromatogram(signal, { minHeight: 2, minProminence: 1, minDistanceMin: 0.1 })).toMatchObject([
      { retentionMin: 2, area: 5, height: 4, integrationMin: [0, 4] },
    ]);
    expect(() => parseSignal("0 1\n2 2\n1 2")).toThrow("时间升序");
  });

  it("requires complete internal-standard calibration columns", () => {
    expect(parseCalibrationRows("concentrationMm,area\n0.1,2", false)[0]).toMatchObject({ area: 2 });
    expect(() => parseCalibrationRows("0.1,2", true)).toThrow("缺少数值");
  });
});
