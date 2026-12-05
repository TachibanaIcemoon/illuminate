import { describe, expect, it, vi } from "vitest";
import { executeModelingAutomation, type ModelingAutomationOptions } from "./modelingAutomation";
import { modelAtom, newStructure, type AtomicStructure } from "./types";

function fixture() {
  const model = newStructure("初始分子");
  model.atoms = [modelAtom("C", [0, 0, 0]), modelAtom("O", [1.4, 0, 0])];
  model.bonds = [{ id: crypto.randomUUID(), begin: model.atoms[0].id, end: model.atoms[1].id, order: 1, image: [0, 0, 0] }];
  return model;
}
function harness(initial = [fixture()]) {
  let saved = structuredClone(initial);
  const commit = vi.fn(async (expected: readonly AtomicStructure[], changes: readonly AtomicStructure[]) => {
    for (const old of expected) if (JSON.stringify(saved.find(d => d.id === old.id)) !== JSON.stringify(old)) throw Error("源资料已改变");
    saved = [...saved.filter(d => !changes.some(n => n.id === d.id)), ...structuredClone(changes)];
  });
  const perform = vi.fn<NonNullable<ModelingAutomationOptions["perform"]>>();
  const options = (): ModelingAutomationOptions => ({ projectID: crypto.randomUUID(), sourceID: initial[0]?.id ?? "workspace", documents: saved, perform, commit });
  return { options, commit, perform, saved: () => saved, mutate: (fn: (d: AtomicStructure) => void) => fn(saved[0]) };
}
const run = (tool: string, args: Record<string, unknown>, options: ModelingAutomationOptions, signal = new AbortController().signal) => executeModelingAutomation({ tool, arguments: args }, options, signal);

describe("modeling automation transactions and fixed targets", () => {
  it("commits a validated multi-step edit once and retains atom identity", async () => {
    const h = harness(), original = h.saved()[0];
    const result = await run("model_transaction", { steps: [
      { tool: "rename", arguments: { title: "改名后" } },
      { tool: "edit_model", arguments: { operation: "update_atom", parameters: { id: original.atoms[1].id, position: [1.5, 0, 0], tag: 7 } } },
    ] }, h.options());
    expect(h.commit).toHaveBeenCalledTimes(1);
    expect(h.saved()[0].title).toBe("改名后");
    expect(h.saved()[0].atoms[1]).toMatchObject({ id: original.atoms[1].id, position: [1.5, 0, 0], tag: 7 });
    expect(result.changes).toHaveLength(1);
    expect(JSON.parse(result.text).saved).toBe(true);
  });
  it("rolls back all preceding changes when a later atom edit is invalid", async () => {
    const h = harness(), before = structuredClone(h.saved());
    await expect(run("model_transaction", { steps: [
      { tool: "rename", arguments: { title: "不应保存" } },
      { tool: "set_atom", arguments: { atom_id: "missing", element: "N" } },
    ] }, h.options())).rejects.toThrow("第2步失败");
    expect(h.saved()).toEqual(before);
    expect(h.commit).not.toHaveBeenCalled();
  });
  it("rejects stale async results instead of overwriting a later edit", async () => {
    const h = harness();
    h.perform.mockImplementation(async () => { const computed = structuredClone(h.saved()[0]); h.mutate(d => d.title = "人工后续编辑"); return { structure: computed }; });
    await expect(run("compute_model", { operation: "infer_bonds" }, h.options())).rejects.toThrow("源资料已改变");
    expect(h.saved()[0].title).toBe("人工后续编辑");
  });
  it("does not commit a cancelled generator or its earlier transaction edits", async () => {
    const h = harness(), controller = new AbortController();
    h.perform.mockImplementation(async () => { controller.abort(); return { structure: fixture() }; });
    await expect(run("model_transaction", { steps: [
      { tool: "rename", arguments: { title: "半成品" } },
      { tool: "build_model", arguments: { kind: "molecule", parameters: { smiles: "CO" } } },
    ] }, h.options(), controller.signal)).rejects.toThrow();
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.saved()[0].title).toBe("初始分子");
  });
  it("requires an explicit target for a project with several models", async () => {
    const h = harness([fixture(), fixture()]), options = { ...h.options(), sourceID: undefined };
    await expect(run("edit_model", { operation: "rename", parameters: { title: "误覆盖" } }, options)).rejects.toThrow("多个三维模型");
    await run("edit_model", { model_id: h.saved()[1].id, operation: "rename", parameters: { title: "第二个" }, follow: false }, options);
    expect(h.saved().find(d => d.id === options.documents[0].id)?.title).toBe("初始分子");
    expect(h.saved().find(d => d.id === options.documents[1].id)?.title).toBe("第二个");
  });
  it("supports upstream set_bond ID edits and optional adsorption indices", async () => {
    const h = harness(), original = h.saved()[0];
    await run("edit_model", { operation: "set_bond", parameters: { id: original.bonds[0].id, order: 2 } }, h.options());
    expect(h.saved()[0].bonds[0]).toMatchObject({ id: original.bonds[0].id, order: 2 });
    const fragment = fixture(), options = { ...h.options(), documents: [...h.saved(), fragment] };
    h.perform.mockResolvedValue({ structure: original });
    await run("compute_model", { operation: "adsorb", parameters: { fragment_id: fragment.id, kind: "top" } }, { ...options, commit: async () => {} });
    expect(h.perform.mock.calls[0][0].parameters).toMatchObject({ anchor: 0, site_index: 0 });
  });
  it("imports and exports a project file using actual serialized coordinates", async () => {
    const h = harness([]), source = fixture(), write = vi.fn(async (_projectID: string, path: string, bytes: Uint8Array) => ({ path, name: "model.json", bytesWritten: bytes.length }));
    const projectFiles = { read: vi.fn(async () => ({ path: "input/model.json", name: "model.json", bytes: new TextEncoder().encode(JSON.stringify(source)) })), write };
    const imported = await run("import_project_file", { path: "input/model.json" }, { ...h.options(), projectFiles });
    expect(h.saved()).toHaveLength(1);
    expect(h.saved()[0].id).not.toBe(source.id);
    expect(h.saved()[0].originals?.[0].blob).toBeInstanceOf(Blob);
    await run("export_project_file", { path: "output/model.json", format: "json" }, { ...h.options(), sourceID: imported.currentID, projectFiles });
    const text = new TextDecoder().decode(write.mock.calls[0][2]);
    expect(JSON.parse(text).atoms).toEqual(source.atoms);
    expect(JSON.parse(text).originals).toBeUndefined();
  });
  it("keeps file export outside transactions so failed steps leave no output file", async () => {
    const h = harness(), write = vi.fn();
    await expect(run("model_transaction", { steps: [{ tool: "export_project_file", arguments: { path: "bad.xyz", format: "xyz" } }] }, { ...h.options(), projectFiles: { read: vi.fn(), write } })).rejects.toThrow("导出");
    expect(write).not.toHaveBeenCalled();
    expect(h.commit).not.toHaveBeenCalled();
  });
  it("undoes and redoes successful AI transactions, while protecting later manual edits", async () => {
    const h = harness(), projectID = crypto.randomUUID(), options = () => ({ ...h.options(), projectID });
    await run("rename", { title: "AI修改" }, options());
    await run("undo", {}, options());
    expect(h.saved()[0].title).toBe("初始分子");
    await run("redo", {}, options());
    expect(h.saved()[0].title).toBe("AI修改");
    h.mutate(d => d.title = "稍后手动修改");
    await expect(run("undo", {}, options())).rejects.toThrow("后续编辑");
    expect(h.saved()[0].title).toBe("稍后手动修改");
  });
});
