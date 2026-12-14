import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AtomicModelingService } from "../../../electron/atomic-modeling-service";
import type { AtomicModelingRequest } from "../../shared/atomic";
import { executeModelingAutomation } from "./modelingAutomation";
import { readModelFile, writeModelFile } from "./modelFiles";
import type { AtomicStructure } from "./types";
import type { AtomicResponse } from "./engine";
import type { ChemicalDrawing } from "../chemistry/types";

const resources = join(process.cwd(), "resources"), runtimeAvailable = existsSync(join(resources, "atomic-runtime", "python.exe"));

describe.skipIf(!runtimeAvailable)("bundled native modeling automation", () => {
  it("retains the benzyne ring, triple bond and four hydrogens with and without MMFF",async()=>{
    const service=new AtomicModelingService(resources);
    for(const optimize of [true,false]){
      const response=await service.perform({operation:"molecule",parameters:{smiles:"C1#CC=CC=C1",optimize}}) as unknown as AtomicResponse;
      const model=response.structure!;
      expect(model.atoms.map(a=>a.element).sort().join("")).toBe("CCCCCCHHHH");
      expect(model.bonds.filter(b=>b.order===3)).toHaveLength(1);
      expect(model.atoms.every(a=>a.position.every(Number.isFinite))).toBe(true);
      if(optimize)expect(response.report?.converged).toBe("true");
      const wrongWriter=async()=>{throw Error("MOL and SDF must not go through the ASE writer");};
      for (const format of ["mol","sdf"] as const) {
        const exported=await writeModelFile(model,format,wrongWriter);
        const restored=await readModelFile("test."+format,exported.bytes,wrongWriter);
        expect(restored.atoms.map(a=>a.element)).toEqual(model.atoms.map(a=>a.element));
        expect(restored.bonds.map(b=>b.order)).toEqual(model.bonds.map(b=>b.order));
        restored.atoms.forEach((a,i)=>a.position.forEach((v,j)=>expect(v).toBeCloseTo(model.atoms[i].position[j],4)));
      }
    }
  },30000);
  it("actually constructs a Cu(111) slab and adds a water fragment through the staged agent runner", async () => {
    const service = new AtomicModelingService(resources), projectID = crypto.randomUUID();
    let docs: AtomicStructure[] = [], saves = 0;
    const execute = (tool: string, args: Record<string, unknown>, sourceID = "workspace") => executeModelingAutomation({ tool, arguments: args }, {
      projectID, sourceID, documents: docs,
      perform: (request) => service.perform(request as AtomicModelingRequest) as Promise<AtomicResponse>,
      commit: async (_expected, changes) => { docs = [...docs.filter(d => !changes.some(n => n.id === d.id)), ...structuredClone(changes)]; saves++; },
    }, new AbortController().signal);
    const slab = await execute("model_transaction", { steps: [
      { tool: "build_model", arguments: { kind: "bulk", parameters: { element: "Cu", crystal: "fcc", a: 3.615, cubic: true } } },
      { tool: "compute_model", arguments: { operation: "slab", parameters: { miller: [1, 1, 1], layers: 2, repeat: [1, 1], vacuum: 12 } } },
    ] });
    expect(saves).toBe(1);
    expect(docs).toHaveLength(1);
    expect(docs[0].pbc).toEqual([true, true, false]);
    const surfaceAtoms = docs[0].atoms.length;
    const water = await execute("edit_model", { operation: "molecule", parameters: { smiles: "O", title: "水", optimize: false } });
    expect(docs.find(d => d.id === water.currentID)?.atoms).toHaveLength(3);
    const sites = await execute("edit_model", { model_id: slab.currentID, operation: "sites", parameters: { height: 2 } });
    expect(JSON.parse(JSON.parse(sites.text).result).report.sites).toContain("top");
    await execute("edit_model", { model_id: slab.currentID, operation: "adsorb", parameters: { fragment_id: water.currentID, kind: "top", height: 2.2 } });
    const final = docs.find(d => d.id === slab.currentID)!;
    expect(final.atoms).toHaveLength(surfaceAtoms + 3);
    expect(new Set(final.atoms.map(a => a.id)).size).toBe(final.atoms.length);
    expect(final.metadata.adsorption_site).toBe("top");
    expect(docs).toHaveLength(2);
  }, 90_000);

  it("preserves relative stereo groups through CXSMILES and 3D generation", async () => {
    const service = new AtomicModelingService(resources);
    const chemical = async (action: string, parameters: Record<string, unknown>) => await service.perform({ operation: "chemistry", parameters: { action, ...parameters } }) as unknown as AtomicResponse;
    const input = (await chemical("read_smiles", { smiles: "C[C@H](F)[C@H](O)Cl" })).drawing!;
    const stereo = input.atoms.filter(a => a.cipStereo);
    expect(stereo).toHaveLength(2);
    stereo.forEach((a, index) => { a.enhancedStereo = "and"; a.enhancedStereoGroup = 7; a.exchangeID = `source-${index}`; });
    input.exchange = { format: "cdxml", content: "original-preserved", fingerprint: "source-fingerprint" };
    const smiles = (await chemical("write_smiles", { drawing: input })).text!;
    expect(smiles).toContain("&");
    const roundtrip = (await chemical("read_smiles", { smiles })).drawing!;
    const members = roundtrip.atoms.filter(a => a.enhancedStereo === "and");
    expect(members).toHaveLength(2);
    expect(new Set(members.map(a => a.enhancedStereoGroup)).size).toBe(1);
    const result = await chemical("build3d", { drawing: input, force_field: "MMFF94", steps: 150 });
    expect(result.drawing!.exchange).toEqual(input.exchange);
    expect(result.drawing!.conformer!.atoms.filter(a => a.enhancedStereo === "and")).toHaveLength(2);
    expect(result.drawing!.conformer!.atoms.filter(a => a.enhancedStereo === "and").map(a => a.enhancedStereoGroup)).toEqual([7, 7]);
    expect(result.warnings?.some(w => w.includes("代表"))).toBe(true);
  }, 90_000);

  it("rejects query atoms and special query bonds instead of computing an invented molecule", async () => {
    const service = new AtomicModelingService(resources);
    const created = await service.perform({ operation: "chemistry", parameters: { action: "read_smiles", smiles: "CCO" } }) as unknown as AtomicResponse;
    const input: ChemicalDrawing = created.drawing!;
    const query = structuredClone(input); query.atoms[0].query = { type: "Nickname", label: "R" };
    await expect(service.perform({ operation: "chemistry", parameters: { action: "write_smiles", drawing: query } })).rejects.toThrow("查询");
    const bond = structuredClone(input); bond.bonds[0].queryOrder = "any";
    await expect(service.perform({ operation: "chemistry", parameters: { action: "build3d", drawing: bond } })).rejects.toThrow("查询键");
  }, 90_000);
});
