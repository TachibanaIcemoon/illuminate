import { describe, expect, it } from "vitest";
import { atomicNumber } from "./elements";
import {
  applyTypeMapping,
  atomInFrame,
  atomViewColor,
  defaultMoleculeDisplay,
  editTypeMapping,
  parseTypeMapping,
  restoreMoleculeDisplay,
  visibleAtomIndices,
} from "./moleculeView";
import {
  makeSceneFrame,
  atomCaption,
  atomInventory,
  parseSerials,
  trackPath,
  traceRange,
  measurementSegments,
} from "./trajectoryView";
import { buildMoleculeContext } from "./molecularAssistant";
import { cutoffChoices } from "./bonds";
import { minimumImageVector } from "./cellMath";
import { activeTrajectory, connectTrajectory, prepareTrajectoryView } from "./trajectoryCommands";
import { readMoleculeFiles } from "./moleculeFiles";
import type { MoleculeDataset, MoleculeCell } from "./types";

const box: MoleculeCell = {
  origin: [1, -2, 0],
  a: [10, 0, 0],
  b: [4, 10, 0],
  c: [0, 0, 30],
  periodic: [true, true, false],
};

function sample(): MoleculeDataset {
  return {
    title: "Example",
    unit: "raw",
    sourceUnit: "unspecified",
    format: "lammps-dump",
    atoms: [10, 30, 57].map((serial, index) => ({
      name: "Site " + serial,
      index,
      serial,
      element: "X",
      atomType: String(index + 1),
    })),
    frames: [
      {
        label: "A",
        cell: box,
        positions: [
          [1.2, -2, 5],
          [10.8, -2, 5],
          [1.2, -2, 6.8],
        ],
      },
      {
        label: "B",
        cell: box,
        positions: [
          [1.1, -2, 5],
          [1.1, -2, 5.6],
          [1.3, -2, 6.8],
        ],
        atomTypes: ["2", "1", "4"],
      },
    ],
    bonds: [],
  };
}

describe("source identity, scientific labels and view settings", () => {
  it("tracks source IDs across reordered LAMMPS dump rows", async () => {
    const text =
      [0, 1, 2]
        .map((i) =>
          [
            "ITEM: TIMESTEP",
            i * 100,
            "ITEM: NUMBER OF ATOMS",
            2,
            "ITEM: BOX BOUNDS pp pp ff",
            "0 10",
            "0 10",
            "0 10",
            "ITEM: ATOMS id type xu yu zu",
            ...(i === 1 ? ["42 2 5 1 1", "11 1 2 1 1"] : ["11 1 " + (i + 1) + " 1 1", "42 2 5 1 1"]),
          ].join("\n"),
        )
        .join("\n") + "\n";
    const data = await readMoleculeFiles([{ name: "test.lammpstrj", blob: new Blob([text]) }], {});
    const i = data.atoms.findIndex((a) => a.serial === 11);
    expect(data.frames.map((frame) => frame.positions[i][0])).toEqual([1, 2, 3]);
    expect(data.frames[0].cell?.periodic).toEqual([true, true, false]);
    expect(trackPath(data, i, true).ends).toEqual([0, 2, 4]);
    expect(traceRange([0, 2, 4], 2, 2)).toEqual({ first: 2, count: 2 });
    expect(traceRange([0, 2, 4], 1, 0)).toEqual({ first: 0, count: 4 });
  });

  it("keeps serial, array index, force field type and atomic number separate", () => {
    const data = sample();
    expect(atomCaption(data.atoms[1], "serial")).toBe("#30");
    expect(atomCaption(data.atoms[1], "index")).toBe("1");
    expect(atomCaption(data.atoms[1], "type")).toBe("T2");
    expect(atomCaption(data.atoms[1], "number")).toBe("Z=?");
    expect(atomicNumber("D")).toBe(1);
    expect(atomicNumber("Og")).toBe(118);
    const mapped = applyTypeMapping(data, "1=O, 2=Pt, 3=H");
    expect(atomCaption(atomInFrame(mapped, 0, 0), "number")).toBe("Z=8");
    expect(atomCaption(atomInFrame(mapped, 0, 1), "number")).toBe("Z=78");
    expect(atomCaption(atomInFrame(mapped, 2, 1), "number")).toBe("Z=?");
    expect(atomInventory(data, 1).counts.get("4")).toBe(1);
  });

  it("commits one element at a time and retains mappings for types on other frames", () => {
    const data = sample();
    const mapping = editTypeMapping("2=O, 4=Au", "1", " pt ");
    expect(parseTypeMapping(mapping)).toEqual({1:"Pt", 2:"O", 4:"Au"});
    expect(atomInFrame(applyTypeMapping(data,mapping), 2, 1).element).toBe("Au");
    const reset = editTypeMapping(mapping, "2", "");
    expect(parseTypeMapping(reset)).toEqual({1:"Pt",4:"Au"});
    expect(atomInFrame(applyTypeMapping(data,reset), 0, 1).element).toBe("X");
    for (const value of ["C1", "Xx", "Pt,2=O", "22"]) {
      expect(() => editTypeMapping(mapping, "1", value)).toThrow(/元素符号/);
    }
    expect(data.atoms.every(a=>a.element==="X")).toBe(true);
  });
  it("reports actual frame types and units before the truncated list of coordinates", () => {
    const context = buildMoleculeContext(sample(), { frameIndex: 1, projectTitle: "QA", selectedSerials: [] });
    const start = context.slice(0, context.indexOf("原子节选"));
    expect(start).toContain("3 种原子类型");
    expect(start).toContain("类型 4 × 1");
    expect(start).toContain("周期/周期/非周期");
    expect(start).toContain("X/Y/Z");
    expect(context).toContain("坐标 原始单位");
    expect(context).not.toContain("坐标 Å");
  });

  it("validates exact selection, ranges, category filters and active colors", () => {
    const data = sample();
    expect(parseSerials(data, "#57, 10, 10")).toEqual([57, 10]);
    expect(() => parseSerials(data, "#1")).toThrow("找不到");
    expect(() => parseSerials(data, "1–1000")).toThrow("最多");
    const display = defaultMoleculeDisplay();
    expect(visibleAtomIndices(data, 1, { ...display, query: "type:1" })).toEqual([1]);
    expect(visibleAtomIndices(data, 0, { ...display, query: "#30-57" })).toEqual([1, 2]);
    const settings = restoreMoleculeDisplay({
      ...display,
      categoryColors: { "类型 1": "#0055ff" },
      customColors: { "10": "#ff5500" },
    });
    expect(atomViewColor(data.atoms[0], settings)).toBe("#ff5500");
    expect(atomViewColor(atomInFrame(data, 1, 1), settings)).toBe("#0055ff");
    expect(restoreMoleculeDisplay({ repetitions: [5, 2, 0], labels: "bogus", atomScale: 4 })).toMatchObject({
      labels: "off",
      atomScale: 3,
    });
  });
});

describe("bond policy, cell copies and tracking", () => {
  it("shows mapped names, unmapped type numbers and updates existing type rules without changing their keys", () => {
    const data=sample();
    const rules = [{first:"type:1",second:"type:3",distance:2}];
    const options = {...defaultMoleculeDisplay(), fixedCutoff:1.1, pairCutoffs:rules};
    const mapped=applyTypeMapping(data,"1=C,3=Pt");
    expect([...cutoffChoices(mapped,0,rules).names]).toEqual([
      ["type:1","C"],["type:2","类型 2"],["type:3","Pt"],
    ]);
    expect([...cutoffChoices(mapped,1,rules).names.values()]).toEqual(["C","类型 2","类型 4"]);
    expect(makeSceneFrame(mapped,0,options).edges).toEqual([[0,2]]);
    const updated = applyTypeMapping(data,"1=C,3=O");
    expect(cutoffChoices(updated,0,rules).names.get("type:3")).toBe("O");
    expect(makeSceneFrame(updated,0,options).edges).toEqual([[0,2]]);
    expect(cutoffChoices(data,0,rules).names.get("type:3")).toBe("类型 3");
  });
  it("groups equal elements and honors more specific existing type rules", () => {
    const data=applyTypeMapping(sample(),"1=C,2=C,3=O");
    data.frames=[{ label:"Test", positions:[[0,0,0],[3,0,0],[1.5,0,0]] }];
    const {names}=cutoffChoices(data,0,[]);
    expect([...names]).toEqual([["element:C","C"],["type:3","O"]]);
    const settings={...defaultMoleculeDisplay(),fixedCutoff:0.1,
      pairCutoffs:[{first:"element:C",second:"type:3",distance:1.6}]};
    expect(makeSceneFrame(data,0,settings).edges).toEqual([[0,2],[1,2]]);
    settings.pairCutoffs.push({first:"type:3",second:"type:1",distance:0});
    expect(makeSceneFrame(data,0,settings).edges).toEqual([[1,2]]);
    expect(cutoffChoices(data,0,settings.pairCutoffs).names.get("type:1")).toBe("C · 类型 1");
  });
  it("keeps native untyped elements selectable without guessing unknown types", () => {
    const data=sample();
    data.atoms[1]={...data.atoms[1],atomType:undefined,element:"H"};
    data.typeMasses={"1":12.011};
    const {names}=cutoffChoices(data,0,[]);
    expect(names.get("element:H")).toBe("H");
    expect(names.get("type:1")).toBe("类型 1");
  });
  it("renders an inter-cell bond only when both images are present", () => {
    const data = sample(),
      display = { ...defaultMoleculeDisplay(), fixedCutoff: 0.5 };
    const single = makeSceneFrame(data, 0, display);
    expect(single.sourceBonds).toBe(1);
    expect(single.edges).toEqual([]);
    const tiled = makeSceneFrame(data, 0, { ...display, repetitions: [2, 2, 3] });
    expect(tiled.offsets).toEqual([
      [0, 0, 0],
      [4, 10, 0],
      [10, 0, 0],
      [14, 10, 0],
    ]);
    expect(tiled.edges).toEqual([
      [1, 6],
      [4, 9],
    ]);
    expect(data.atoms).toHaveLength(3);
  });
  it("finds neighbours of one lattice site when rendered in multiple cells", () => {
    const data = sample();
    data.atoms = data.atoms.slice(0, 1);
    data.frames = [{ label: "a", cell: box, positions: [[1, -2, 0]] }];
    expect(
      makeSceneFrame(data, 0, { ...defaultMoleculeDisplay(), fixedCutoff: 10.01, repetitions: [3, 1, 1] }).edges,
    ).toEqual([
      [0, 1],
      [1, 2],
    ]);
  });
  it("handles tilted cells and skips false seam-crossing trails", () => {
    const v = minimumImageVector(box, [0, 0, 0], [6.86, 4.9, 0]);
    expect(Math.hypot(...v)).toBeLessThan(6);
    expect(trackPath(sample(), 1, true).segments).toHaveLength(0);
    expect(trackPath(sample(), 1, false).segments).toHaveLength(2);
  });
  it("splits the measurement at the two periodic faces and ends on the selected atoms", () => {
    const segments = measurementSegments([3.2, 3, 1], [12.8, 3, 1], box);
    expect(segments.length).toBe(4);
    [3.2, 3, 13, 12.8].forEach((x, i) => expect(segments[i][0]).toBeCloseTo(x, 8));
  });
  it("applies symmetric pair-specific cutoffs, and preserves explicit topology only when requested", () => {
    const data = sample(),
      display = defaultMoleculeDisplay();
    data.bonds = [{ a: 0, b: 2, source: "explicit" }];
    const options = {
      ...display,
      fixedCutoff: 1.1,
      pairCutoffs: [{ first: "type:3", second: "type:1", distance: 2 }],
    };
    expect(makeSceneFrame(data, 0, { ...options, useTopology: false }).edges).toEqual([[0, 2]]);
    options.pairCutoffs[0].distance = 0;
    expect(makeSceneFrame(data, 0, options).edges).toEqual([[0, 2]]);
    expect(makeSceneFrame(data, 0, { ...options, useTopology: false }).edges).toEqual([]);
    expect(makeSceneFrame(data, 0, { ...options, showBonds: false }).edges).toEqual([]);
    expect(data.bonds).toHaveLength(1);
  });
});

describe("trajectory conversation commands", () => {
  const original = { dataset: sample(), frameIndex: 0, display: defaultMoleculeDisplay(), selectedSerials: [] };
  it("addresses mapped pairs by element, with the same keys and distances as the UI", () => {
    const state={...original,dataset:applyTypeMapping(sample(),"1=C,2=H,3=Pt")};
    const updated=prepareTrajectoryView(state,{
      mode:"view",cutoff:1.1,pairs:[{first:"element:Pt",second:"element:C",distance:2}],
    });
    expect(updated.display.pairCutoffs).toEqual([{first:"type:3",second:"type:1",distance:2}]);
    expect(updated.receipt.visibleBonds).toBe(1);
    expect(()=>prepareTrajectoryView(state,{
      mode:"view",pairs:[{first:"element:Au",second:"type:1",distance:2}],
    })).toThrow(/原子对不存在/);
  });
  it("applies requested view settings together without mutating the original", () => {
    const update = prepareTrajectoryView(original, {
      mode: "view",
      frame: 2,
      select: [10],
      track: [10, 30],
      follow: true,
      repeat: [2, 2, 1],
      cutoff: 1.5,
      color: "#ff2233",
      labels: "serial",
      typeColors: { "4": "#110022" },
    });
    expect(update.receipt).toMatchObject({ frame: 2, visibleAtoms: 12, cells: 4, following: 10 });
    expect(update.display.customColors["10"]).toBe("#ff2233");
    expect(original.display.trackedSerials).toEqual([]);
    expect(restoreMoleculeDisplay(JSON.parse(JSON.stringify(update.display)))).toEqual(update.display);
  });
  it("rejects invalid frames, missing IDs, nonperiodic replication and unrelated actions", () => {
    for (const args of [
      { frame: 3 },
      { track: [200] },
      { repeat: [1, 1, 2] },
      { color: "pink" },
      { color: "#123456" },
      { cutoff: -1 },
      { script: "run" },
    ])
      expect(() => prepareTrajectoryView(original, { mode: "view", ...args })).toThrow();
  });
  it("binds only the correct project and removes the session on unmount", () => {
    const close = connectTrajectory("p", "a", { ...original, apply: () => {} });
    expect(activeTrajectory("p", "a")?.dataset).toBe(original.dataset);
    expect(activeTrajectory("p2", "a")).toBeUndefined();
    close();
    expect(activeTrajectory("p", "a")).toBeUndefined();
  });
});
