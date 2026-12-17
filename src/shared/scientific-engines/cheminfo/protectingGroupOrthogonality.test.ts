import { describe, expect, it } from "vitest";
import {
  auditConditionSurvival,
  auditSelectiveDeprotection,
  evaluatePairwiseOrthogonality,
  formatSurvivalMatrixMarkdown,
  getCleavageInteraction,
  planOrthogonalDeprotectionSequence,
  PROTECTING_GROUPS,
  REAGENT_CONDITIONS,
  resolveProtectingGroup,
  resolveReagentCondition,
} from "./protectingGroupOrthogonality.js";

describe("protectingGroupOrthogonality Greene cleavage & survival engine", () => {
  it("curates all 28 canonical protecting groups across 12 standard reagent conditions with alias resolution", () => {
    expect(PROTECTING_GROUPS).toHaveLength(28);
    expect(REAGENT_CONDITIONS).toHaveLength(12);

    const requiredPromptGroups = [
      "TBS",
      "TIPS",
      "TBDPS",
      "TMS",
      "Bn",
      "PMB",
      "MOM",
      "THP",
      "Ac",
      "Bz",
      "Piv",
      "Boc",
      "Fmoc",
      "Cbz",
      "Alloc",
      "Ts",
      "Ns",
      "Me ester",
      "tBu ester",
      "TMSE",
    ];
    for (const id of requiredPromptGroups) {
      expect(resolveProtectingGroup(id).id).toBe(id);
    }

    const requiredPromptConditions = [
      "TFA",
      "TBAF",
      "H2/Pd-C",
      "K2CO3/MeOH",
      "Piperidine",
      "DDQ",
      "LiAlH4",
      "n-BuLi",
    ];
    for (const condId of requiredPromptConditions) {
      expect(resolveReagentCondition(condId).id).toBe(condId);
    }

    // Every 28 x 12 = 336 matrix cell must be populated and self-consistent
    for (const group of PROTECTING_GROUPS) {
      for (const cond of REAGENT_CONDITIONS) {
        const cell = group.matrix[cond.id];
        expect(cell).toBeDefined();
        if (cell.outcome === "stable") {
          expect(cell.cleavageMode).toBe("inert");
        } else if (cell.outcome === "partial") {
          expect(cell.cleavageMode).toBe("partial_lability");
        } else {
          expect(["selective_deprotection", "destructive_reaction"]).toContain(
            cell.cleavageMode,
          );
        }
      }
    }

    // Alias resolution checks
    expect(resolveProtectingGroup("TBDMS").id).toBe("TBS");
    expect(resolveProtectingGroup("Z").id).toBe("Cbz");
    expect(resolveProtectingGroup("MPM").id).toBe("PMB");
    expect(resolveProtectingGroup("COOMe").id).toBe("Me ester");
    expect(resolveProtectingGroup("t-Bu ester").id).toBe("tBu ester");
    expect(resolveReagentCondition("Pd/C, H2").id).toBe("H2/Pd-C");
    expect(resolveReagentCondition("BuLi").id).toBe("n-BuLi");
  });

  it("audits SPPS amine orthogonality (Fmoc/Boc/Cbz/Alloc/Ns) and flags TBAF collateral Fmoc cleavage", () => {
    // Selective Fmoc removal in presence of Boc, Cbz, Alloc, Ns, TBS, tBu ester, Bz, and Me ester
    // (K2CO3/MeOH and LiOH/THF/H2O cleave Bz / Me ester, leaving 20% Piperidine/DMF as unique hit!)
    const fmocAudit = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Fmoc"],
      spectatorGroupsToRetain: [
        "Boc",
        "Cbz",
        "Alloc",
        "Ns",
        "TBS",
        "tBu ester",
        "Bz",
        "Me ester",
      ],
    });

    expect(fmocAudit.isOrthogonalSolutionAvailable).toBe(true);
    expect(fmocAudit.recommendedConditionIds).toEqual(["Piperidine"]);
    expect(fmocAudit.evaluations[0].selectivityScore).toBe(100);

    // Classic Greene trap: removing TBS with TBAF while Fmoc is on the molecule cleaves Fmoc!
    const tbsWithFmocAudit = auditSelectiveDeprotection({
      targetGroupsToRemove: ["TBS"],
      spectatorGroupsToRetain: ["Fmoc", "Boc"],
      candidateConditions: ["TBAF", "TFA"],
    });

    expect(tbsWithFmocAudit.isOrthogonalSolutionAvailable).toBe(false);
    const tbafEval = tbsWithFmocAudit.evaluations.find((e) => e.conditionId === "TBAF")!;
    expect(tbafEval.classification).toBe("conflict_non_selective");
    expect(tbafEval.spectatorsCollaterallyCleaved).toEqual(["Fmoc"]);

    const tfaEval = tbsWithFmocAudit.evaluations.find((e) => e.conditionId === "TFA")!;
    expect(tfaEval.classification).toBe("conflict_non_selective");
    expect(tfaEval.spectatorsCollaterallyCleaved).toEqual(["Boc"]);
  });

  it("captures silyl ether acid-stability hierarchy (TMS/TES < TBS < TIPS < TBDPS) during Boc acidolysis", () => {
    // TFA cleaves Boc, but collaterally cleaves TBS!
    const bocWithTbs = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Boc"],
      spectatorGroupsToRetain: ["TBS"],
      candidateConditions: ["TFA"],
    });
    expect(bocWithTbs.isOrthogonalSolutionAvailable).toBe(false);
    expect(bocWithTbs.evaluations[0].spectatorsCollaterallyCleaved).toContain("TBS");

    // Switching spectator silyl ether from TBS to TBDPS restores 100% TFA orthogonality
    const bocWithTbdps = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Boc"],
      spectatorGroupsToRetain: ["TBDPS", "Bn", "Me ester"],
    });
    expect(bocWithTbdps.isOrthogonalSolutionAvailable).toBe(true);
    expect(bocWithTbdps.recommendedConditionIds).toEqual(["TFA"]);

    // Mild weak acid (AcOH/THF/H2O) removes TES & THP while sparing Boc, TIPS, and TBDPS
    const mildAcidAudit = auditSelectiveDeprotection({
      targetGroupsToRemove: ["TES", "THP"],
      spectatorGroupsToRetain: ["Boc", "TIPS", "TBDPS", "MOM"],
    });
    expect(mildAcidAudit.recommendedConditionIds).toEqual(["AcOH/THF/H2O"]);
  });

  it("distinguishes destructive side reactions (H2/Pd-C on Alloc/Ns; LiAlH4 on carboxylic esters) from productive deprotections", () => {
    // H2/Pd-C hydrogenates Alloc alkene to uncleavable propyl carbamate and reduces Ns nitroarene
    const allocH2 = getCleavageInteraction("Alloc", "H2/Pd-C");
    expect(allocH2.outcome).toBe("cleaved");
    expect(allocH2.cleavageMode).toBe("destructive_reaction");

    const nsH2 = getCleavageInteraction("Ns", "H2/Pd-C");
    expect(nsH2.outcome).toBe("cleaved");
    expect(nsH2.cleavageMode).toBe("destructive_reaction");

    // Attempting Cbz hydrogenolysis in the presence of Alloc or Ns must flag critical spectator destruction
    const cbzWithAllocAudit = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Cbz"],
      spectatorGroupsToRetain: ["Alloc", "Ns"],
      candidateConditions: ["H2/Pd-C"],
    });
    expect(cbzWithAllocAudit.isOrthogonalSolutionAvailable).toBe(false);
    expect(cbzWithAllocAudit.evaluations[0].spectatorsCollaterallyCleaved).toEqual([
      "Alloc",
      "Ns",
    ]);

    // LiAlH4 is destructive toward Me ester (-> RCH2OH), NOT a valid carboxylic acid deprotection!
    const meEsterDeprot = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Me ester"],
      candidateConditions: ["LiOH/THF/H2O", "LiAlH4"],
    });
    expect(meEsterDeprot.recommendedConditionIds).toEqual(["LiOH/THF/H2O"]);
    const lahMeEster = meEsterDeprot.evaluations.find((e) => e.conditionId === "LiAlH4")!;
    expect(lahMeEster.classification).toBe("ineffective_or_destructive");
    expect(lahMeEster.selectivityScore).toBe(0);

    // Conversely, LiAlH4 IS a canonical reductive deprotection for hindered alcohol Piv ester (RO-Piv -> ROH)
    const pivDeprot = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Piv"],
      spectatorGroupsToRetain: ["TBS", "Bn", "Ts"],
    });
    expect(pivDeprot.recommendedConditionIds).toEqual(["LiAlH4"]);
  });

  it("audits acyl vs carboxylic ester chemoselectivity and transesterification risks under K2CO3/MeOH & LiOH", () => {
    // K2CO3/MeOH cleanly cleaves Ac while retaining Piv, TBS, Boc, and Me ester (degenerate MeO- exchange)
    const acSelective = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Ac"],
      spectatorGroupsToRetain: ["Piv", "TBS", "Boc", "Me ester"],
    });
    expect(acSelective.recommendedConditionIds).toEqual(["K2CO3/MeOH"]);

    // If Bn ester or TMSE is present during K2CO3/MeOH methanolysis of Ac, flags caution_partial_risk (transesterification to Me ester)
    const acWithBnEster = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Ac"],
      spectatorGroupsToRetain: ["Bn ester", "TMSE"],
      candidateConditions: ["K2CO3/MeOH"],
    });
    expect(acWithBnEster.isOrthogonalSolutionAvailable).toBe(false);
    expect(acWithBnEster.cautionFallbackConditionIds).toEqual(["K2CO3/MeOH"]);
    expect(acWithBnEster.evaluations[0].spectatorsPartialRisk).toEqual([
      "Bn ester",
      "TMSE",
    ]);

    // LiOH/THF/H2O selectively saponifies Me ester in the presence of sterically hindered tBu ester
    const meVsTbuEster = auditSelectiveDeprotection({
      targetGroupsToRemove: ["Me ester"],
      spectatorGroupsToRetain: ["tBu ester", "Boc", "Cbz"],
    });
    expect(meVsTbuEster.recommendedConditionIds).toEqual(["LiOH/THF/H2O"]);
  });

  it("audits organolithium reaction-step survival under n-BuLi (-78 C)", () => {
    const compatibleSubstrate = auditConditionSurvival({
      condition: "n-BuLi",
      presentGroups: ["1,3-Dioxolane", "TBS", "MOM", "Bn", "THP", "Ts"],
    });
    expect(compatibleSubstrate.isFullyCompatible).toBe(true);
    expect(compatibleSubstrate.hasSevereConflict).toBe(false);
    expect(compatibleSubstrate.stableGroupIds).toHaveLength(6);
    expect(compatibleSubstrate.conflictWarnings).toEqual([]);

    const incompatibleSubstrate = auditConditionSurvival({
      condition: "n-BuLi",
      presentGroups: ["TBS", "Boc", "Me ester", "Fmoc"],
    });
    expect(incompatibleSubstrate.isFullyCompatible).toBe(false);
    expect(incompatibleSubstrate.hasSevereConflict).toBe(true);
    expect(incompatibleSubstrate.stableGroupIds).toEqual(["TBS"]);
    expect(incompatibleSubstrate.partialRiskGroupIds).toEqual(["Boc"]);
    expect(incompatibleSubstrate.cleavedOrDestroyedGroupIds).toEqual([
      "Me ester",
      "Fmoc",
    ]);
    expect(incompatibleSubstrate.conflictWarnings).toHaveLength(3);
  });

  it("classifies bidirectional mutual orthogonality vs unidirectional sequential selectivity", () => {
    const bocVsFmoc = evaluatePairwiseOrthogonality("Boc", "Fmoc");
    expect(bocVsFmoc.classification).toBe("mutually_orthogonal");
    expect(bocVsFmoc.removeAWhileRetainingB).toContain("TFA");
    expect(bocVsFmoc.removeBWhileRetainingA).toContain("Piperidine");

    const nsVsTs = evaluatePairwiseOrthogonality("Ns", "Ts");
    expect(nsVsTs.classification).toBe("unidirectionally_selective");
    expect(nsVsTs.removeAWhileRetainingB).toEqual(["PhSH/K2CO3"]);
    expect(nsVsTs.removeBWhileRetainingA).toEqual([]);

    // PMB vs Bn: DDQ (or TFA) removes PMB leaving Bn stable, whereas H2/Pd-C cleaves both!
    const pmbVsBn = evaluatePairwiseOrthogonality("PMB", "Bn");
    expect(pmbVsBn.classification).toBe("unidirectionally_selective");
    expect(pmbVsBn.removeAWhileRetainingB).toEqual(["TFA", "DDQ"]);
    expect(pmbVsBn.removeBWhileRetainingA).toEqual([]);

    // TES vs TBDPS: AcOH/THF/H2O (or TFA) removes TES leaving TBDPS stable, whereas TBAF cleaves both!
    const tesVsTbdps = evaluatePairwiseOrthogonality("TES", "TBDPS");
    expect(tesVsTbdps.classification).toBe("unidirectionally_selective");
    expect(tesVsTbdps.removeAWhileRetainingB).toEqual(["TFA", "AcOH/THF/H2O"]);
    expect(tesVsTbdps.removeBWhileRetainingA).toEqual([]);
  });

  it("plans an exact conflict-free 5-step sequential deprotection order on a complex polyfunctional intermediate", () => {
    // Naive input order ["Bn", "TBDPS", "PMB", "TES", "Fmoc"]:
    // - Removing Bn first (H2/Pd-C) would collaterally cleave PMB (and partially affect Fmoc)!
    // - Removing TBDPS before TES/Fmoc (TBAF) would collaterally cleave TES AND Fmoc!
    const naiveOrderCheck = planOrthogonalDeprotectionSequence({
      groups: ["Bn", "TBDPS", "PMB", "TES", "Fmoc"],
      enforceInputOrder: true,
    });
    expect(naiveOrderCheck.feasible).toBe(false);
    expect(naiveOrderCheck.steps).toHaveLength(0);

    // Unconstrained solver must discover a conflict-free order automatically
    const solvedPlan = planOrthogonalDeprotectionSequence([
      "Bn",
      "TBDPS",
      "PMB",
      "TES",
      "Fmoc",
    ]);
    expect(solvedPlan.feasible).toBe(true);
    expect(solvedPlan.steps).toHaveLength(5);
    expect(solvedPlan.unresolvableGroupIds).toEqual([]);

    const stepIndexOf = (id: string) =>
      solvedPlan.steps.findIndex((s) => s.targetGroupId === id);

    // Ordering invariants dictated by unidirectional chemistry:
    // 1. PMB must be removed (DDQ or TFA) BEFORE Bn (H2/Pd-C)
    expect(stepIndexOf("PMB")).toBeLessThan(stepIndexOf("Bn"));
    // 2. Both TES and Fmoc must be removed BEFORE TBDPS (TBAF)
    expect(stepIndexOf("TES")).toBeLessThan(stepIndexOf("TBDPS"));
    expect(stepIndexOf("Fmoc")).toBeLessThan(stepIndexOf("TBDPS"));

    // Verify every single planned step has 100% spectator stability
    for (const step of solvedPlan.steps) {
      const stepAudit = auditSelectiveDeprotection({
        targetGroupsToRemove: [step.targetGroupId],
        spectatorGroupsToRetain: step.retainedSpectatorGroupIds,
        candidateConditions: [step.conditionId],
      });
      expect(stepAudit.isOrthogonalSolutionAvailable).toBe(true);
    }

    // Including Ts (inert across all 12 mild/standard conditions) peels removable groups first and isolates Ts as unresolvable
    const planWithTs = planOrthogonalDeprotectionSequence(["Boc", "Ts", "Fmoc"]);
    expect(planWithTs.feasible).toBe(false);
    expect(planWithTs.steps).toHaveLength(2);
    expect(planWithTs.unresolvableGroupIds).toEqual(["Ts"]);
  });

  it("exports GFM Markdown survival matrices and validates invalid inputs", () => {
    const md = formatSurvivalMatrixMarkdown({
      groups: ["Boc", "Fmoc", "Alloc", "Me ester"],
      conditions: ["TFA", "Piperidine", "H2/Pd-C", "LiAlH4"],
    });

    expect(md).toContain("## Greene's Protecting Group Cleavage & Survival Matrix");
    expect(md).toContain("| Protecting Group | Class | TFA | Piperidine | H2/Pd-C | LiAlH4 |");
    expect(md).toContain("| **Boc** | amine | Cleaved | Stable | Stable | Destructive |");
    expect(md).toContain("| **Alloc** | amine | Stable | Stable | Destructive | Destructive |");

    expect(() => resolveProtectingGroup("UnknownPG")).toThrow(/Unknown protecting group/);
    expect(() => resolveReagentCondition("MagicReagent")).toThrow(/Unknown reagent condition/);
    expect(() =>
      auditSelectiveDeprotection({
        targetGroupsToRemove: ["Boc"],
        spectatorGroupsToRetain: ["t-Boc"], // resolves to same canonical ID "Boc"
      }),
    ).toThrow(/cannot appear in both/);
    expect(() => evaluatePairwiseOrthogonality("TBS", "TBDMS")).toThrow(/identical group/);
  });
});
