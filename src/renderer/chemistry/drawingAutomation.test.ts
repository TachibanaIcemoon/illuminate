import { describe, expect, it, vi } from "vitest";
import { createDrawingTools, type DrawingToolsAdapter } from "./drawingTools";
import { atom, bond, clone, newDrawing, validateDrawing, type ChemicalDrawing } from "./types";
import { checkEdit, valence } from "./editing";
import { extendChain, groupTemplates, insertGroup, insertTemplate, repairOverlaps, ringTemplates } from "./drawingAutomation";
import { drawingSVG } from "./drawingExport";
import { writeSDF } from "./formats";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

function harness(initial = newDrawing("研究结构")) {
  let current = initial, selection = { atoms: [] as string[], bonds: [] as string[], annotations: [] as string[] };
  const docs = [current], signal = new AbortController();
  const adapter: DrawingToolsAdapter = {
    projectID: "project-a", current: () => current, documents: () => docs, selection: () => selection,
    assert: operationSignal => operationSignal.throwIfAborted(), busy: () => false,
    apply: edit => { current = checkEdit(edit(clone(current)), current); },
    add: drawing => { current = drawing; docs.push(drawing); },
    createSmiles: async () => { throw Error("unused"); }, compute: async () => { throw Error("unused"); },
    select: next => { selection = next; }, view: vi.fn(), travel: vi.fn(), canTravel: () => false, save: vi.fn(), flush: vi.fn(async () => {}),
    commitBatch: vi.fn(async (expected, changes, operationSignal) => {
      operationSignal.throwIfAborted();
      if (expected.length) expect(current).toEqual(expected[0]);
      current = changes.at(-1)!;
    }),
  };
  const tools = createDrawingTools(adapter);
  return { adapter, signal, current: () => current, replace: (next: ChemicalDrawing) => { current = next; }, run: (tool: string, args: Record<string, unknown> = {}) => tools.execute({ tool, arguments: args }, signal.signal) };
}

describe("named drawing automation uses real chemical graphs", () => {
  it.skipIf(process.platform !== "win32" || !existsSync(resolve("resources/atomic-runtime/python.exe")))("matches all named templates against RDKit canonical chemical identities", () => {
    const references: Record<string, string> = { benzene: "c1ccccc1", naphthalene: "c1ccc2ccccc2c1", cyclopropane: "C1CC1", cyclobutane: "C1CCC1", cyclopentane: "C1CCCC1", cyclohexane: "C1CCCCC1", cyclooctane: "C1CCCCCCC1", pyridine: "n1ccccc1", pyrimidine: "n1cnccc1", pyrazine: "n1ccncc1", piperidine: "N1CCCCC1", piperazine: "N1CCNCC1", morpholine: "N1CCOCC1", pyrrole: "[nH]1cccc1", furan: "o1cccc1", thiophene: "s1cccc1", thiazole: "s1cncc1", oxazole: "o1cncc1", imidazole: "[nH]1cncc1", pyrazole: "[nH]1nccc1" };
    const script = `import sys,json\nsys.path.insert(0,sys.argv[1])\nimport chemistry_worker as worker\nfrom rdkit import Chem\nitems=json.loads(sys.stdin.read())\nresult={}\nfor name,item in items.items():\n actual=Chem.MolToSmiles(worker.drawing_molecule(item['drawing']))\n expected=Chem.MolToSmiles(Chem.MolFromSmiles(item['reference']))\n result[name]={'actual':actual,'expected':expected}\nprint(json.dumps(result))`;
    const response = spawnSync(resolve("resources/atomic-runtime/python.exe"), ["-c", script, resolve("resources/atomic-modeling")], { input: JSON.stringify(Object.fromEntries(Object.entries(references).map(([name, reference]) => [name, { reference, drawing: insertTemplate(newDrawing(name), name) }]))), encoding: "utf8", windowsHide: true, timeout: 15000 });
    expect(response.status, response.stderr).toBe(0);
    const results = JSON.parse(response.stdout);
    expect(Object.keys(results)).toHaveLength(20);
    for (const [name, result] of Object.entries(results) as Array<[string, { actual: string; expected: string }]>) expect(result.actual, name).toBe(result.expected);
  }, 20_000); // Keep the test budget above its 15-second native process limit.
  it("builds every upstream named template with chemically valid bond orders", () => {
    for (const [name, template] of Object.entries(ringTemplates)) {
      const drawing = insertTemplate(newDrawing(name), name, 80, 60);
      expect(drawing.atoms).toHaveLength(template.count);
      expect(drawing.bonds).toHaveLength(name === "naphthalene" ? 11 : template.count);
      expect(validateDrawing(drawing)).toEqual(drawing);
      drawing.atoms.filter(a => a.element === "O").forEach(a => expect(valence(drawing, a.id)).toBe(2));
    }
  });
  it("inserts naphthalene without fusing an existing unrelated benzene", () => {
    const old = insertTemplate(newDrawing(), "benzene", -200, 0), next = insertTemplate(old, "naphthalene", 200, 0);
    expect(next.atoms).toHaveLength(16); expect(next.bonds).toHaveLength(17);
    expect(next.bonds.filter(b => old.atoms.some(a => a.id === b.begin))).toEqual(old.bonds);
  });
  it("attaches all six groups and uses charged, neutral-total nitro", () => {
    const base = newDrawing(), root = atom(0, 0); base.atoms.push(root);
    for (const name of groupTemplates) {
      const next = insertGroup(base, name, root.id);
      expect(next.atoms.length).toBeGreaterThan(base.atoms.length); expect(next.atoms.find(a => a.id === root.id)).toEqual(root);
      if (name === "nitro") { expect(next.atoms.map(a => a.charge).sort()).toEqual([-1, 0, 0, 1]); expect(next.bonds.map(b => b.order).sort()).toEqual([1, 1, 2]); }
    }
    expect(base.atoms).toHaveLength(1);
  });
  it("extends a real chain and refuses a saturated attachment without mutation", () => {
    const base = newDrawing(), root = atom(0, 0); base.atoms.push(root);
    const next = extendChain(base, root.id, 4, "C", 1);
    expect(next.atoms).toHaveLength(5); expect(next.bonds).toHaveLength(4); expect(base.atoms).toHaveLength(1);
    const oxygen = insertGroup(newDrawing(), "hydroxyl"), id = oxygen.atoms[0].id;
    const full = extendChain(oxygen, id, 1, "C", 2), snapshot = clone(full);
    expect(() => insertGroup(full, "methyl", id)).toThrow(/键价/); expect(full).toEqual(snapshot);
  });
});

describe("overlap repair protects chemical meaning", () => {
  function coincident() {
    const d = newDrawing(), first = atom(0, 0), duplicate = atom(0.1, 0), end = atom(36, 0);
    d.atoms = [first, duplicate, end]; d.bonds = [bond(first.id, end.id), bond(duplicate.id, end.id)]; return d;
  }
  it("merges identical coordinates and updates reaction role IDs", () => {
    const d = coincident(); d.reaction = { id: "r", reactantAtomIDs: [d.atoms[0].id, d.atoms[1].id], productAtomIDs: [], agentAtomIDs: [], conditions: "heat" };
    const next = repairOverlaps(d); expect(next.atoms).toHaveLength(2); expect(next.bonds).toHaveLength(1); expect(next.reaction?.reactantAtomIDs).toEqual([d.atoms[0].id]); expect(d.atoms).toHaveLength(3);
  });
  it("refuses conflicting duplicate bond stereo without changing input", () => {
    const d = coincident(); d.bonds[1].stereo = "wedge"; const old = clone(d);
    expect(() => repairOverlaps(d)).toThrow(/立体/); expect(d).toEqual(old);
  });
  it("does not merge mapped, isotope or query atoms with ordinary atoms", () => {
    for (const changed of [{ isotope: 13 }, { mapNumber: 12 }, { cipStereo: "R" }, { element: "X", query: { type: "ElementList", label: "C,N", elements: [6, 7] } }]) {
      const d = coincident(); Object.assign(d.atoms[1], changed); expect(repairOverlaps(d).atoms).toHaveLength(3);
    }
  });
  it("keeps mapped hydrogen explicit while converting ordinary terminal C–H", () => {
    const d = newDrawing(), c = atom(0, 0), h = atom(36, 0, "H"), mapped = atom(-36, 0, "H"); mapped.mapNumber = 9;
    d.atoms = [c, h, mapped]; d.bonds = [bond(c.id, h.id), bond(c.id, mapped.id)];
    expect(repairOverlaps(d).atoms.map(a => a.id)).toEqual([c.id, mapped.id]);
  });
});

describe("transactional drawing plans", () => {
  it("resolves new IDs, executes multiple tools and commits exactly once", async () => {
    const h = harness(); const response = JSON.parse(await h.run("plan", { steps: [
      { operation: "template", parameters: { name: "benzene" } },
      { operation: "group", parameters: { name: "hydroxyl", attach: "$step1.atom0" } },
      { operation: "select", parameters: { ids: ["$last_atom"] } },
    ] }));
    expect(response.atomic).toBe(true); expect(h.current().atoms).toHaveLength(7); expect(h.current().bonds).toHaveLength(7);
    expect(h.adapter.commitBatch).toHaveBeenCalledTimes(1); expect(h.adapter.flush).not.toHaveBeenCalled();
  });
  it("leaves no partial graph/history/save when a later step fails", async () => {
    const h = harness(), before = clone(h.current());
    await expect(h.run("plan", { steps: [{ operation: "template", parameters: { name: "pyridine" } }, { operation: "group", parameters: { name: "unknown" } }] })).rejects.toThrow(/第2步失败/);
    expect(h.current()).toEqual(before); expect(h.adapter.commitBatch).not.toHaveBeenCalled(); expect(h.adapter.flush).not.toHaveBeenCalled();
  });
  it("does not overwrite a manual edit made during a native step", async () => {
    const h = harness(insertTemplate(newDrawing(), "furan"));
    h.adapter.chemical = vi.fn(async (_action, drawing) => { h.replace({ ...h.current(), title: "手动修改" }); return { drawing }; });
    await expect(h.run("plan", { steps: [{ operation: "clean2d", parameters: {} }] })).rejects.toThrow(/原图.*改变/);
    expect(h.current().title).toBe("手动修改"); expect(h.adapter.commitBatch).not.toHaveBeenCalled();
  });
  it("cancellation before commit preserves the original document", async () => {
    const h = harness(insertTemplate(newDrawing(), "furan")), old = clone(h.current());
    h.adapter.chemical = vi.fn(async (_action, drawing) => { h.signal.abort(); return { drawing }; });
    await expect(h.run("plan", { steps: [{ operation: "clean2d", parameters: {} }] })).rejects.toThrow();
    expect(h.current()).toEqual(old); expect(h.adapter.commitBatch).not.toHaveBeenCalled();
  });
  it("rejects nested plans and external effects", async () => {
    for (const operation of ["plan", "new", "import", "export", "undo", "redo"]) {
      const h = harness(); await expect(h.run("plan", { steps: [{ operation, parameters: {} }] })).rejects.toThrow(/不允许/); expect(h.adapter.commitBatch).not.toHaveBeenCalled();
    }
  });
});

describe("bound-project drawing tools", () => {
  const mockProjectFiles = (overrides: Partial<NonNullable<DrawingToolsAdapter["projectFiles"]>> = {}): NonNullable<DrawingToolsAdapter["projectFiles"]> => ({
    list: vi.fn(),
    read: vi.fn(),
    write: vi.fn(),
    importFiles: vi.fn(),
    reveal: vi.fn(),
    getLocalFolder: vi.fn(async () => null),
    pickLocalFolder: vi.fn(async () => null),
    unbindLocalFolder: vi.fn(async () => {}),
    revealLocalFolder: vi.fn(async () => {}),
    listLocal: vi.fn(async () => []),
    readLocal: vi.fn(async () => ({ path: "", bytes: new Uint8Array() })),
    searchLocal: vi.fn(),
    readLocalChunk: vi.fn(),
    prepareLocalChange: vi.fn(),
    resolveLocalChange: vi.fn(),
    ...overrides,
  });
  it("supports upstream edit_structure metadata and refuses another drawing", async () => {
    const h = harness(), root = atom(0, 0); h.current().atoms.push(root);
    await h.run("edit_structure", { operation: "atom", drawing_id: h.current().id, parameters: { id: root.id, map: 7, isotope: 13, cip_stereo: "R" } });
    expect(h.current().atoms[0]).toMatchObject({ mapNumber: 7, isotope: 13, cipStereo: "R" });
    await expect(h.run("edit_structure", { operation: "state", drawing_id: "other" })).rejects.toThrow(/绑定/);
  });
  it("exports the current graph to the specified bound-project file", async () => {
    const h = harness(insertTemplate(newDrawing(), "pyrimidine")), write = vi.fn(async (_p, path, bytes) => ({ path, name: "structure.cdxml", bytesWritten: bytes.length }));
    h.adapter.projectFiles = mockProjectFiles({ write });
    await h.run("export_project_file", { path: "Results/structure.cdxml", format: "cdxml" });
    expect(write.mock.calls[0][0]).toBe("project-a"); expect(new TextDecoder().decode(write.mock.calls[0][2])).toContain("<CDXML");
  });
  it("imports all SDF records in one commit and preserves their properties", async () => {
    const h = harness(), one = insertTemplate(newDrawing("one"), "pyridine"), two = insertTemplate(newDrawing("two"), "furan");
    one.properties = { sample: "batch-A" }; two.properties = { sample: "batch-B" };
    const bytes = new TextEncoder().encode(writeSDF(one) + writeSDF(two));
    h.adapter.projectFiles = mockProjectFiles({ read: vi.fn(async () => ({ name: "batch.sdf", path: "Sources/batch.sdf", bytes })) });
    await h.run("import_project_file", { path: "Sources/batch.sdf" });
    expect(h.adapter.commitBatch).toHaveBeenCalledTimes(1);
    const changes = vi.mocked(h.adapter.commitBatch!).mock.calls[0][1];
    expect(changes).toHaveLength(2); expect(changes[0].properties?.sample).toBe("batch-A"); expect(changes[1].properties?.sample).toBe("batch-B");
  });
  it("does not retain the first import when a later SMILES fails", async () => {
    const h = harness(), before = clone(h.current()), bytes = new TextEncoder().encode("CC first\ninvalid second\n");
    h.adapter.projectFiles = mockProjectFiles({ read: vi.fn(async () => ({ name: "batch.smi", path: "Sources/batch.smi", bytes })) });
    h.adapter.chemical = vi.fn().mockResolvedValueOnce({ drawing: insertTemplate(newDrawing("first"), "benzene") }).mockRejectedValueOnce(Error("invalid SMILES"));
    await expect(h.run("import_project_file", { path: "Sources/batch.smi" })).rejects.toThrow("invalid SMILES");
    expect(h.adapter.commitBatch).not.toHaveBeenCalled(); expect(h.current()).toEqual(before);
  });
  it("applies validated real view settings and rejects unsupported fields", async () => {
    const h = harness(); h.adapter.configureView = vi.fn();
    await h.run("edit_structure", { operation: "view", parameters: { mode: "2d", zoom: 2, center_x: 80, chat: false, tool: "ring5", hydrogens: true } });
    expect(h.adapter.configureView).toHaveBeenCalledWith({ mode: "2d", zoom: 2, center_x: 80, chat: false, tool: "ring5", hydrogens: true });
    await expect(h.run("configure_view", { camera_pitch: 95 })).rejects.toThrow();
    await expect(h.run("configure_view", { unsupported_camera: 2 })).rejects.toThrow(/不支持/);
  });
  it("does not apply view side effects from a failed transaction", async () => {
    const h = harness(); h.adapter.configureView = vi.fn();
    await expect(h.run("plan", { steps: [{ operation: "view", parameters: { zoom: 2 } }, { operation: "template", parameters: { name: "invalid" } }] })).rejects.toThrow(/第2步/);
    expect(h.adapter.configureView).not.toHaveBeenCalled(); expect(h.adapter.commitBatch).not.toHaveBeenCalled();
  });
  it("does not send preserved exchange bytes through drawing_context", async () => {
    const h = harness(); Object.assign(h.current(), { exchange: { format: "cdx", bytes: [1, 2, 3], source: "private source data" } });
    const result = await h.run("drawing_context");
    expect(result).not.toContain("private source data"); expect(JSON.parse(result).exchange).toBeUndefined();
  });
  it("generates independent artwork rather than exporting a mounted unrelated view", () => {
    const d = insertTemplate(newDrawing(), "benzene"), svg = drawingSVG(d);
    expect(svg).toContain("<svg"); expect(svg).toContain("viewBox="); expect(svg).not.toContain("data-decoration"); expect(svg).toContain("#17202a");
  });
});
