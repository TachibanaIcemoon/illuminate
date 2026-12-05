import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readCDX, writeCDX } from "./cdxFormat";
import { readCDXML, writeCDXML } from "./cdxmlFormat";
import { readMOL, writeMOL, writeSDF } from "./molFormat";
import { atom, bond, newDrawing } from "./types";
import { installXMLDOM } from "./testDOM";
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/chemdraw/${name}`,import.meta.url)));
beforeAll(installXMLDOM);
describe("independent ChemDraw compatibility",()=>{
  it("reads chemical identities, charges, reactions and native arrows from genuine application files",()=>{
    for(const [name,count] of [["ethanol.cdx",3],["acetate.cdx",4],["two-reagents.cdx",14],["retro-scheme.cdx",19]] as const){
      const bytes=fixture(name), doc=readCDX(bytes,name);
      expect(doc.atoms).toHaveLength(count); expect(doc.bonds.length).toBeGreaterThan(0);
      expect(writeCDX(doc)).toEqual(bytes);
      if(name==="acetate.cdx")expect(doc.atoms.reduce((s,a)=>s+a.charge,0)).toBe(-1);
      if(name==="two-reagents.cdx"){expect(doc.reaction?.reactantAtomIDs).toHaveLength(6);expect(doc.reaction?.productAtomIDs).toHaveLength(6);expect(doc.reaction?.agentAtomIDs).toHaveLength(2);}
      if(name==="retro-scheme.cdx")expect(doc.annotations.find((a)=>a.kind==="arrow")?.arrowStyle).toBe("retro");
    }
  });
  it("expands the actual nested Me/CN definitions, replacing external attachment points rather than guessing labels",()=>{
    const bytes=fixture("MeCN.cdx"),doc=readCDX(bytes,"acetonitrile");
    expect(doc.atoms.map((a)=>a.element).sort()).toEqual(["C","C","N"]);
    expect(doc.bonds.map((b)=>b.order).sort()).toEqual([1,3]);
    expect(doc.atoms.some((a)=>a.query)).toBe(false);
    doc.atoms[0].x+=12;
    const loaded=readCDX(writeCDX(doc),"edited");
    expect(loaded.atoms.map((a)=>a.element).sort()).toEqual(["C","C","N"]);
    expect(loaded.bonds.map((b)=>b.order).sort()).toEqual([1,3]);
  });
  it("reads genuine CDXML labels/stereo and keeps untouched input exactly",()=>{
    for(const [name,count] of [["methanol.cdxml",2],["alanine.cdxml",7]] as const){const text=new TextDecoder().decode(fixture(name)),doc=readCDXML(text,name);expect(doc.atoms).toHaveLength(count);expect(writeCDXML(doc)).toBe(text);if(name.startsWith("alanine"))expect(doc.bonds.some((b)=>b.stereo==="wedge")).toBe(true);}
  });
  it("retains distinct AND/OR groups, CIP, map numbers, isotope and radical through binary and XML exports",()=>{
    const doc=newDrawing("stereo"),a=atom(0,0),b=atom(36,0,"N");Object.assign(a,{enhancedStereo:"and",enhancedStereoGroup:2,cipStereo:"R",mapNumber:7,isotope:13,radical:"doublet"});Object.assign(b,{enhancedStereo:"or",enhancedStereoGroup:2,charge:1});doc.atoms=[a,b];doc.bonds=[{...bond(a.id,b.id),cipStereo:"E"}];
    for(const loaded of [readCDX(writeCDX(doc),"CDX"),readCDXML(writeCDXML(doc),"XML")]){
      expect(loaded.atoms[0]).toMatchObject({enhancedStereo:"and",enhancedStereoGroup:2,cipStereo:"R",mapNumber:7,isotope:13,radical:"doublet"});expect(loaded.atoms[1].enhancedStereo).toBe("or");expect(loaded.bonds[0].cipStereo).toBe("E");
    }
  });
  it("preserves unknown native XML objects and atom attributes after a supported edit",()=>{
    const source='<CDXML><page><fragment id="8"><n id="10" p="0 0" CustomProperty="retained"/><n id="11" p="36 0" Element="8"/><b id="12" B="10" E="11"/></fragment><embeddedobject id="50" Custom="opaque"><payload>original</payload></embeddedobject></page></CDXML>';
    const doc=readCDXML(source,"opaque");doc.atoms[0].x=14;
    const text=writeCDXML(doc);expect(text).toContain('CustomProperty="retained"');expect(text).toContain('<embeddedobject');expect(text).toContain('original');
    expect(readCDXML(text,"edited").atoms[0].x).toBe(14);
    expect(()=>writeCDX(doc)).toThrow(/无法无损转换/);
  });
  it("retains a binary embedded-object payload through an atom edit and refuses lossy cross-format export",()=>{
    const doc=newDrawing("opaque binary"),a=atom(0,0);doc.atoms=[a];const base=writeCDX(doc),payload=new TextEncoder().encode("opaque-payload");
    const object=new Uint8Array([9,128,80,195,0,0,96,10,payload.length,0,...payload,0,0]);
    const source=new Uint8Array([...base.subarray(0,base.length-4),...object,...base.subarray(base.length-4)]), loaded=readCDX(source,"opaque binary");loaded.atoms[0].x=19;
    const output=writeCDX(loaded);expect(new TextDecoder().decode(output)).toContain("opaque-payload");expect(readCDX(output,"edited").atoms[0].x).toBe(19);expect(()=>writeCDXML(loaded)).toThrow(/无法无损转换/);
  });
  it("keeps native page ownership after editing without duplicating atoms from later pages",()=>{
    const source='<CDXML><page id="1"><fragment id="3"><n id="10" p="0 0"/></fragment></page><page id="2"><fragment id="4"><n id="20" Element="8" p="36 0"/></fragment></page></CDXML>';
    const doc=readCDXML(source,"pages");doc.atoms[0].x=11;const text=writeCDXML(doc),loaded=readCDXML(text,"edited");expect(loaded.atoms).toHaveLength(2);expect(text).toMatch(/<page id="2">.*id="20"/);expect(loaded.atoms[0].x).toBe(11);
  });
  it("keeps a query node and its bonds visible without inventing an ordinary carbon",()=>{
    const source='<CDXML><page><fragment><n id="1" NodeType="Nickname" p="0 0"><t><s>UnknownR</s></t></n><n id="2" p="36 0" Element="8"/><b id="3" B="1" E="2" Order="1 2"/></fragment></page></CDXML>';
    const doc=readCDXML(source,"query");expect(doc.atoms[0].element).toBe("X");expect(doc.atoms[0].query?.label).toBe("UnknownR");expect(doc.bonds[0].queryOrder).toBe("singleOrDouble");expect(()=>writeMOL(doc)).toThrow(/没有确定/);
    const loaded=readCDX(writeCDX(doc),"query binary");expect(loaded.atoms[0].query?.label).toBe("UnknownR");expect(loaded.bonds[0].queryOrder).toBe("singleOrDouble");
  });
  it("maps nested XML fragment attachments to the stored graph",()=>{
    const source='<CDXML><page><fragment id="1"><n id="2" p="0 0"/><n id="3" p="36 0" NodeType="Fragment"><fragment id="4" ConnectionOrder="7"><n id="5" p="200 100"/><n id="6" p="236 100" Element="7"/><n id="7" NodeType="ExternalConnectionPoint"/><b id="8" B="5" E="6" Order="3"/><b id="9" B="7" E="5"/></fragment><t><s>CN</s></t></n><b id="10" B="2" E="3"/></fragment></page></CDXML>';
    const doc=readCDXML(source,"CN");expect(doc.atoms).toHaveLength(3);expect(doc.bonds.map((b)=>b.order).sort()).toEqual([1,3]);expect(doc.atoms[1].x).toBe(36);
  });
  it("handles V3000 query lists, original map IDs and AND/OR collections, keeping SDF property values",()=>{
    const doc=newDrawing("V3000"),a=atom(0,0),b=atom(36,0,"N");Object.assign(a,{enhancedStereo:"and",enhancedStereoGroup:1,mapNumber:19});Object.assign(b,{enhancedStereo:"or",enhancedStereoGroup:1});doc.atoms=[a,b];doc.bonds=[bond(a.id,b.id)];doc.properties={ID:"sample-1",Comment:"line1\nline2"};
    const mol=writeMOL(doc);expect(mol).toContain("V3000");expect(mol).toContain("STERAC1");expect(mol).toContain("STEREL1");const loaded=readMOL(writeSDF(doc));expect(loaded.atoms[0]).toMatchObject({mapNumber:19,enhancedStereo:"and",enhancedStereoGroup:1});expect(loaded.atoms[1].enhancedStereo).toBe("or");expect(loaded.properties).toEqual(doc.properties);
    a.element="X";a.enhancedStereo=undefined;a.query={type:"ElementList",label:"[N,O]",elements:[7,8],negated:true};const query=readMOL(writeMOL(doc));expect(query.atoms[0].query).toMatchObject({elements:[7,8],negated:true});
  });
  it("keeps V2000 common exports and genuine atom-map positions interoperable",()=>{
    const doc=newDrawing("V2000"),a=atom(0,0,"N"),b=atom(36,0,"O");Object.assign(a,{mapNumber:7,atomParity:1,charge:1,isotope:15});doc.atoms=[a,b];doc.bonds=[bond(a.id,b.id,1,"wedge")];const mol=writeMOL(doc),loaded=readMOL(mol);expect(mol).toContain("V2000");expect(loaded.atoms[0]).toMatchObject({mapNumber:7,atomParity:1,charge:1,isotope:15});expect(loaded.bonds[0].stereo).toBe("wedge");
  });
  it.skipIf(!existsSync(resolve("resources/atomic-runtime/python.exe")))("is read independently by bundled RDKit as acetonitrile and an AND stereo group with SDF metadata",()=>{
    const doc=newDrawing("native oracle"),a=atom(0,0);Object.assign(a,{enhancedStereo:"and",enhancedStereoGroup:7,mapNumber:19});doc.atoms=[a,atom(36,0,"F"),atom(0,36,"Cl"),atom(-36,0,"Br"),atom(0,-36,"I")];doc.bonds=doc.atoms.slice(1).map((b,i)=>bond(a.id,b.id,1,i===0?"wedge":"plain"));doc.properties={ID:"native-sdf-1"};
    const mecn=readCDX(fixture("MeCN.cdx"),"acetonitrile");
    const code="import sys,json,io\nfrom rdkit import Chem\nd=json.load(sys.stdin)\na=Chem.MolFromMolBlock(d['mecn'])\nb=next(Chem.ForwardSDMolSupplier(io.BytesIO(d['sdf'].encode())))\nassert a is not None and b is not None\nprint(json.dumps({'smiles':Chem.MolToSmiles(a),'groups':[(str(g.GetGroupType()),len(g.GetAtoms()),g.GetReadId()) for g in b.GetStereoGroups()],'map':b.GetAtomWithIdx(0).GetAtomMapNum(),'id':b.GetProp('ID')}))";
    const result=spawnSync(resolve("resources/atomic-runtime/python.exe"),["-c",code],{input:JSON.stringify({mecn:writeMOL(mecn),sdf:writeSDF(doc)}),encoding:"utf8",timeout:15000,windowsHide:true});
    expect(result.status,result.stderr).toBe(0);const report=JSON.parse(result.stdout);expect(report).toMatchObject({smiles:"CC#N",map:19,id:"native-sdf-1"});expect(report.groups).toEqual([["STEREO_AND",1,7]]);
  }, 20_000); // The native subprocess already has a 15-second limit.
});
