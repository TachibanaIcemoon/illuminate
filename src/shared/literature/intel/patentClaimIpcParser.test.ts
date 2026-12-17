import { describe, it, expect } from "vitest";
import {
  parsePatentClaimsAndIpc,
  extractMarkushDefinitions,
  extractIpcCpcCodes,
  classifyIpcCode,
} from "./patentClaimIpcParser.js";

describe("patentClaimIpcParser", () => {
  it("builds multi-level independent vs. dependent claim parent-child trees", () => {
    const text = `
What is claimed is:
1. A compound of Formula (I) comprising a pyridine core, wherein R1 is selected from hydrogen and C1-C6 alkyl.
2. The compound of claim 1, wherein R1 is methyl or ethyl.
3. The compound of claim 2, wherein R1 is methyl.
4. A pharmaceutical composition comprising the compound of claim 1 and a pharmaceutically acceptable carrier.
5. A reactor system consisting essentially of a packed bed and a condenser.
6. The reactor system of claim 5, wherein the packed bed contains alumina pellets.
`;

    const result = parsePatentClaimsAndIpc(text);

    expect(result.independentClaimNumbers).toEqual([1, 5]);
    expect(result.dependentClaimNumbers).toEqual([2, 3, 4, 6]);
    expect(result.summary.maxDependencyDepth).toBe(2);
    expect(result.claimTrees).toHaveLength(2);

    const tree1 = result.claimTrees[0];
    expect(tree1.claimNumber).toBe(1);
    expect(tree1.type).toBe("independent");
    expect(tree1.depth).toBe(0);
    expect(tree1.category).toBe("compound");
    expect(tree1.children.map((c) => c.claimNumber)).toEqual([2, 4]);
    expect(tree1.children[0].depth).toBe(1);
    expect(tree1.children[0].children.map((c) => c.claimNumber)).toEqual([3]);
    expect(tree1.children[0].children[0].depth).toBe(2);
    expect(tree1.children[1].category).toBe("composition");

    const claim5 = result.claims.find((c) => c.claimNumber === 5)!;
    expect(claim5.category).toBe("apparatus");
    expect(claim5.transitionalPhrase).toBe("consisting essentially of");
    expect(claim5.childClaimNumbers).toEqual([6]);
  });

  it("resolves multiple-dependent ranges, lists, 'any preceding claim', and flags invalid/missing parents", () => {
    const text = `
1. A catalyst composition comprising palladium on carbon.
2. The catalyst composition according to claim 1, further comprising cerium oxide.
3. The catalyst composition according to claim 1 or 2, wherein palladium loading is 1 wt% to 5 wt%.
4. The catalyst composition as claimed in any one of claims 1 to 3, calcined at 400 °C.
5. A hydrogenation process using the catalyst composition of any preceding claim.
6. The hydrogenation process of claim 5 or claim 9, conducted at 2 MPa H2.
`;

    const result = parsePatentClaimsAndIpc(text);

    const claim3 = result.claims.find((c) => c.claimNumber === 3)!;
    expect(claim3.isMultipleDependent).toBe(true);
    expect(claim3.parentClaimNumbers).toEqual([1, 2]);

    const claim4 = result.claims.find((c) => c.claimNumber === 4)!;
    expect(claim4.parentClaimNumbers).toEqual([1, 2, 3]);

    const claim5 = result.claims.find((c) => c.claimNumber === 5)!;
    expect(claim5.parentClaimNumbers).toEqual([1, 2, 3, 4]);
    expect(claim5.category).toBe("process");

    const claim6 = result.claims.find((c) => c.claimNumber === 6)!;
    expect(claim6.parentClaimNumbers).toEqual([5]);
    expect(result.unresolvedParentClaims).toEqual([9]);
    expect(result.summary.multipleDependentClaimCount).toBe(3);
  });

  it("extracts closed and open Markush R-groups while preserving IUPAC locant commas and substituent modifiers", () => {
    const claimText = `
1. A compound of Formula (II), wherein R1 is selected from the group consisting of hydrogen, 2,4-difluorophenyl, N,N-dimethylamino, 5- or 6-membered heteroaryl, and C1-C6 alkyl optionally substituted with fluoro or cyano;
R2 is selected from halogen, -CF3, and 1,2,3-triazolyl; and
X is O, S, or NH, provided that R2 is not Cl.
`;

    const defs = extractMarkushDefinitions(claimText, 1);
    expect(defs).toHaveLength(3);

    const r1 = defs.find((d) => d.variable === "R1")!;
    expect(r1.selectionType).toBe("closed_group");
    expect(r1.members).toEqual([
      "hydrogen",
      "2,4-difluorophenyl",
      "N,N-dimethylamino",
      "5- or 6-membered heteroaryl",
      "C1-C6 alkyl optionally substituted with fluoro or cyano",
    ]);

    const r2 = defs.find((d) => d.variable === "R2")!;
    expect(r2.selectionType).toBe("open_selection");
    expect(r2.members).toEqual(["halogen", "-CF3", "1,2,3-triazolyl"]);

    const x = defs.find((d) => d.variable === "X")!;
    expect(x.selectionType).toBe("direct_assignment");
    expect(x.members).toEqual(["O", "S", "NH"]);
  });

  it("normalizes Unicode subscripts, expands variable ranges, and parses metal & stoichiometric Markush definitions", () => {
    const text = `
1. An organometallic complex of Formula (III), wherein R₁, R₂, and R₃ are each independently H, methyl, or phenyl;
R4 to R6 are independently selected from F and -OCH3;
M is a transition metal selected from the group consisting of Pd, Pt, Rh, and Ir, and n is an integer from 0 to 3.
2. The complex of claim 1, wherein M1 is Pt, W, and M2 is Pd.
`;

    const result = parsePatentClaimsAndIpc(text);

    expect(result.summary.uniqueMarkushVariables).toEqual([
      "R1",
      "R2",
      "R3",
      "R4",
      "R5",
      "R6",
      "M",
      "n",
      "M1",
      "M2",
    ]);

    const r1 = result.markushDefinitions.find((d) => d.variable === "R1")!;
    expect(r1.independently).toBe(true);
    expect(r1.members).toEqual(["H", "methyl", "phenyl"]);

    const r5 = result.markushDefinitions.find((d) => d.variable === "R5")!;
    expect(r5.independently).toBe(true);
    expect(r5.members).toEqual(["F", "-OCH3"]);

    const metal = result.markushDefinitions.find((d) => d.variable === "M")!;
    expect(metal.selectionType).toBe("closed_group");
    expect(metal.members).toEqual(["Pd", "Pt", "Rh", "Ir"]);

    const stoich = result.markushDefinitions.find((d) => d.variable === "n")!;
    expect(stoich.members).toEqual(["0", "1", "2", "3"]);

    const m1 = result.markushDefinitions.find((d) => d.variable === "M1")!;
    const m2 = result.markushDefinitions.find((d) => d.variable === "M2")!;
    expect(m1.members).toEqual(["Pt", "W"]);
    expect(m2.members).toEqual(["Pd"]);
  });

  it("classifies C07 organic chemistry subclasses and distinguishes catalytic organometallic groups", () => {
    const codes = extractIpcCpcCodes(
      "Int. Cl.: C07C 51/12 (2006.01); C07D 401/12 (2006.01); C07B 61/00; CPC: C07F 15/006; C07F 9/50"
    );

    expect(codes).toHaveLength(5);
    expect(codes.every((c) => c.focusFamily === "C07" && c.domain === "organic_chemistry")).toBe(
      true
    );

    const c07c = codes.find((c) => c.code === "C07C 51/12")!;
    expect(c07c.scheme).toBe("IPC");
    expect(c07c.technicalFocus).toContain("Carboxylic acids");
    expect(c07c.isCatalysisRelated).toBe(false);

    const c07d = codes.find((c) => c.code === "C07D 401/12")!;
    expect(c07d.subclass).toBe("C07D");
    expect(c07d.technicalFocus).toContain("Multi-ring");
    expect(c07d.isCatalysisRelated).toBe(false);

    const c07b61 = codes.find((c) => c.code === "C07B 61/00")!;
    expect(c07b61.isCatalysisRelated).toBe(true);

    const c07f15 = codes.find((c) => c.code === "C07F 15/006")!;
    expect(c07f15.scheme).toBe("CPC");
    expect(c07f15.isCatalysisRelated).toBe(true);
    expect(c07f15.technicalFocus).toContain("platinum-group organometallic");

    const c07f9 = codes.find((c) => c.code === "C07F 9/50")!;
    expect(c07f9.technicalFocus).toContain("Organophosphorus");
    expect(c07f9.isCatalysisRelated).toBe(false);
  });

  it("classifies B01J catalysis main groups and WIPO decimal subgroups (PGM vs base-metal vs zeolite vs sorbents)", () => {
    const pgm = classifyIpcCode("B01J 23/44", "IPC")!;
    expect(pgm.focusFamily).toBe("B01J");
    expect(pgm.domain).toBe("catalysis_and_sorbents");
    expect(pgm.isCatalysisRelated).toBe(true);
    expect(pgm.technicalFocus).toContain("Noble / platinum-group");

    // 3-digit decimal subgroup 23/755 = Nickel catalyst (.755 falls under .70..89 iron-group/copper!)
    const nickel = classifyIpcCode("B01J23/755")!;
    expect(nickel.code).toBe("B01J 23/755");
    expect(nickel.isCatalysisRelated).toBe(true);
    expect(nickel.technicalFocus).toContain("Iron-group or copper");

    const zeolite = classifyIpcCode("B01J 29/40")!;
    expect(zeolite.isCatalysisRelated).toBe(true);
    expect(zeolite.technicalFocus).toContain("zeolite");

    const homog = classifyIpcCode("B01J 31/2295")!;
    expect(homog.isCatalysisRelated).toBe(true);
    expect(homog.technicalFocus).toContain("Homogeneous");

    const sorbent = classifyIpcCode("B01J 20/10")!;
    expect(sorbent.focusFamily).toBe("B01J");
    expect(sorbent.isCatalysisRelated).toBe(false);
    expect(sorbent.technicalFocus).toContain("Solid sorbent");
  });

  it("distinguishes H01M fuel-cell electrocatalysts from Li-ion secondary battery codes", () => {
    const codes = extractIpcCpcCodes(
      "IPC: H01M 4/92; H01M 8/1018; H01M 10/0525; CPC: H01M 4/926; H01M 2004/8689; H01M 4/139"
    );

    expect(codes).toHaveLength(6);
    expect(codes.every((c) => c.focusFamily === "H01M")).toBe(true);

    const pgmCat = codes.find((c) => c.code === "H01M 4/92")!;
    expect(pgmCat.isCatalysisRelated).toBe(true);
    expect(pgmCat.technicalFocus).toContain("Platinum-group metal (PGM) fuel-cell electrocatalysts");

    const pgmAlloyCpc = codes.find((c) => c.code === "H01M 4/926")!;
    expect(pgmAlloyCpc.isCatalysisRelated).toBe(true);
    expect(pgmAlloyCpc.technicalFocus).toContain("Platinum-group metal");

    const cpcIndexing = codes.find((c) => c.code === "H01M 2004/8689")!;
    expect(cpcIndexing.scheme).toBe("CPC");
    expect(cpcIndexing.isCatalysisRelated).toBe(true);

    const pemfc = codes.find((c) => c.code === "H01M 8/1018")!;
    expect(pemfc.isCatalysisRelated).toBe(true);
    expect(pemfc.technicalFocus).toContain("PEMFC");

    const liIon = codes.find((c) => c.code === "H01M 10/0525")!;
    expect(liIon.isCatalysisRelated).toBe(false);
    expect(liIon.technicalFocus).toContain("Lithium and lithium-ion");

    const liElectrode = codes.find((c) => c.code === "H01M 4/139")!;
    expect(liElectrode.isCatalysisRelated).toBe(false);
    expect(liElectrode.technicalFocus).toContain("Battery active electrode");
  });

  it("parses a full patent document end-to-end while ignoring background numbered lists and chemical formulas", () => {
    const fullPatent = `
Patent No.: US 11,987,654 B2
Int. Cl.: C07D 213/26 (2006.01); B01J 31/18 (2006.01); H01M 4/90 (2006.01)
CPC: Y02E 60/50

Background of the Invention:
Sucrose (C12H22O11) and naphthalene (C10H8) pyrolysis were previously studied.
Advantages of the present disclosure include:
1. Lower overpotential during oxygen reduction.
2. Improved stability in acidic media.

CLAIMS
Claim 1: An electrocatalyst precursor complex of Formula (I), wherein R1 is selected from the group consisting of pyridyl, pyrimidinyl, and imidazolyl; and M is selected from Fe, Co, and Ni.
Claim 2: The electrocatalyst precursor complex of claim 1, wherein M is Fe and R1 is pyridyl.
Claim 3: A fuel cell cathode comprising a pyrolyzed product of the electrocatalyst precursor complex according to claim 1 or 2.
`;

    const parsed = parsePatentClaimsAndIpc(fullPatent);

    // Background bullets 1 & 2 must be ignored because an explicit CLAIMS header is present
    expect(parsed.summary.totalClaims).toBe(3);
    expect(parsed.independentClaimNumbers).toEqual([1]);
    expect(parsed.dependentClaimNumbers).toEqual([2, 3]);
    expect(parsed.dependencyEdges).toEqual([
      { parent: 1, child: 2 },
      { parent: 1, child: 3 },
      { parent: 2, child: 3 },
    ]);

    // C12H22O11 and C10H8 must NOT be misclassified as IPC codes
    expect(parsed.ipcClassifications.map((c) => c.code)).toEqual([
      "C07D 213/26",
      "B01J 31/18",
      "H01M 4/90",
      "Y02E 60/50",
    ]);
    expect(parsed.subclassBreakdown.C07).toHaveLength(1);
    expect(parsed.subclassBreakdown.B01J).toHaveLength(1);
    expect(parsed.subclassBreakdown.H01M).toHaveLength(1);
    expect(parsed.subclassBreakdown.OTHER).toHaveLength(1);
    expect(parsed.summary.catalysisRelatedIpcCount).toBe(3);
    expect(parsed.markushDefinitions).toHaveLength(4);
  });

  it("handles inline single-line claims, orphan dependent claims, and unnumbered Markush excerpts", () => {
    const inline =
      "1. A zeolite catalyst comprising ZSM-5. 2. The zeolite catalyst of claim 1, wherein R1 is H or methyl.";
    const inlineRes = parsePatentClaimsAndIpc(inline);
    expect(inlineRes.summary.totalClaims).toBe(2);
    expect(inlineRes.claimTrees[0].children[0].claimNumber).toBe(2);

    const orphan = "2. The compound of claim 1, wherein R1 is selected from Cl and Br.";
    const orphanRes = parsePatentClaimsAndIpc(orphan);
    expect(orphanRes.claims[0].type).toBe("dependent");
    expect(orphanRes.claims[0].parentClaimNumbers).toEqual([1]);
    expect(orphanRes.unresolvedParentClaims).toEqual([1]);
    expect(orphanRes.claimTrees).toHaveLength(1);
    expect(orphanRes.claimTrees[0].claimNumber).toBe(2);

    const unnumbered =
      "Formula (IV) wherein Ar1 and Ar2 are each independently phenyl or naphthyl; IPC B01J";
    const unnumberedRes = parsePatentClaimsAndIpc(unnumbered);
    expect(unnumberedRes.summary.totalClaims).toBe(0);
    expect(unnumberedRes.markushDefinitions.map((m) => m.variable)).toEqual(["Ar1", "Ar2"]);
    expect(unnumberedRes.ipcClassifications[0].code).toBe("B01J");
    expect(unnumberedRes.ipcClassifications[0].isCatalysisRelated).toBe(true);
  });
});
