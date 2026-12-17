/**
 * Deterministic Synthetic Chemistry Stoichiometry & Bench Weighing / Dispensing Engine.
 *
 * Provides exact molar, purity-corrected mass, liquid density (mg -> uL),
 * stock-solution molarity / mass-concentration dispensing, reaction-molarity solvent
 * volume calculations, practical lab bench hazard/precision warnings, and
 * Markdown / UTF-8 BOM CSV exports for ELN & PdfReader protocol cards.
 */

export const UTF8_BOM = "\uFEFF" as const;

export const MICRO_WEIGHING_WARNING =
  "微量称量 (< 2 mg)：建议配制母液移液以减小天平误差" as const;

export const ULTRA_MICRO_PIPETTING_WARNING =
  "超微量移液 (< 5 μL)：建议使用微量进样针或稀释母液" as const;

export const EXOTHERMIC_SCALE_UP_WARNING =
  "放大放热安全预警 (≥ 20 mmol, exothermic scale-up)：大规模反应需评估绝热温升、加强搅拌传热并采用冰浴或分批/滴加控温" as const;

export const MICRO_WEIGHING_THRESHOLD_MG = 2.0;
export const ULTRA_MICRO_PIPETTING_THRESHOLD_UL = 5.0;
export const EXOTHERMIC_SCALE_UP_THRESHOLD_MMOL = 20.0;

export type StoichiometryReagentRole =
  | "limiting_substrate"
  | "reactant"
  | "catalyst"
  | "ligand"
  | "base_additive"
  | "solvent";

export type StoichiometryReagentPhase =
  | "solid"
  | "neat_liquid"
  | "stock_solution"
  | "solvent";

export type StoichiometryWarningCode =
  | "micro_weighing"
  | "ultra_micro_pipetting"
  | "exothermic_scale_up";

export interface StoichiometryBenchWarning {
  readonly code: StoichiometryWarningCode;
  readonly message: string;
  readonly reagentName?: string;
}

export interface StoichiometryReagentInput {
  readonly name: string;
  readonly role: StoichiometryReagentRole;
  readonly molecularWeightGPerMol?: number;
  readonly equivalents?: number;
  readonly molPercent?: number;
  readonly purityPercent?: number;
  readonly phase: StoichiometryReagentPhase;
  readonly densityGPerMl?: number;
  readonly molarityMolPerL?: number;
  readonly concentrationMgPerMl?: number;
  readonly solventConcentrationM?: number;
  readonly fixedVolumeMl?: number;
  readonly notes?: string;
}

export interface StoichiometryWeighingSheetInput {
  readonly title?: string;
  readonly limitingSubstrateMmol: number;
  readonly scaleMultiplier?: number;
  readonly reagents: ReadonlyArray<StoichiometryReagentInput>;
}

export interface StoichiometryWeighingRow {
  readonly index: number;
  readonly name: string;
  readonly role: StoichiometryReagentRole;
  readonly phase: StoichiometryReagentPhase;
  readonly molecularWeightGPerMol?: number;
  readonly equivalents?: number;
  readonly molPercent?: number;
  readonly targetMmol?: number;
  readonly purityPercent: number;
  readonly pureMassMg?: number;
  readonly weighMassMg?: number;
  readonly weighMassG?: number;
  readonly dispenseVolumeUl?: number;
  readonly dispenseVolumeMl?: number;
  readonly densityGPerMl?: number;
  readonly molarityMolPerL?: number;
  readonly concentrationMgPerMl?: number;
  readonly solventConcentrationM?: number;
  readonly fixedVolumeMl?: number;
  readonly benchInstruction: string;
  readonly notes?: string;
  readonly warnings: ReadonlyArray<string>;
}

export interface StoichiometryWeighingSheet {
  readonly title?: string;
  readonly limitingSubstrateMmol: number;
  readonly scaleMultiplier: number;
  readonly effectiveScaleMmol: number;
  readonly rows: ReadonlyArray<StoichiometryWeighingRow>;
  readonly totalSolidWeighMassMg: number;
  readonly totalSolventVolumeMl: number;
  readonly totalLiquidVolumeMl: number;
  readonly effectiveOverallMolarityM?: number;
  readonly isExothermicScaleUp: boolean;
  readonly warnings: ReadonlyArray<string>;
  readonly warningDetails: ReadonlyArray<StoichiometryBenchWarning>;
}

const VALID_ROLES = new Set<StoichiometryReagentRole>([
  "limiting_substrate",
  "reactant",
  "catalyst",
  "ligand",
  "base_additive",
  "solvent",
]);

const VALID_PHASES = new Set<StoichiometryReagentPhase>([
  "solid",
  "neat_liquid",
  "stock_solution",
  "solvent",
]);

const ROLE_LABELS: Record<StoichiometryReagentRole, string> = {
  limiting_substrate: "限量底物 (Limiting Substrate)",
  reactant: "反应物 (Reactant)",
  catalyst: "催化剂 (Catalyst)",
  ligand: "配体 (Ligand)",
  base_additive: "碱/添加剂 (Base/Additive)",
  solvent: "溶剂 (Solvent)",
};

const PHASE_LABELS: Record<StoichiometryReagentPhase, string> = {
  solid: "固体 (Solid)",
  neat_liquid: "纯液体 (Neat Liquid)",
  stock_solution: "母液 (Stock Solution)",
  solvent: "溶剂 (Solvent)",
};

/**
 * Eliminates IEEE-754 binary floating-point dust on terminating decimals
 * (e.g. `0.2 * 0.03 / 0.1 * 1000 = 60.00000000000001 -> 60`) while preserving
 * full precision on non-terminating rational divisions (e.g. `126.11 / 0.95`).
 */
function stabilizeFloat(value: number): number {
  if (!Number.isFinite(value) || value === 0) {
    return value;
  }
  const candidate = Number(value.toPrecision(12));
  const text = candidate.toString();
  if (!text.includes("e") && !text.includes("E")) {
    const dotIndex = text.indexOf(".");
    const decimals = dotIndex === -1 ? 0 : text.length - dotIndex - 1;
    if (decimals <= 8) {
      return candidate;
    }
  }
  return value;
}

function assertPositiveFinite(
  value: number | undefined,
  fieldName: string,
  context: string,
): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `${context}: "${fieldName}" must be a finite number > 0 (received ${String(value)}).`,
    );
  }
}

function resolveEquivalentsAndMolPercent(
  reagent: StoichiometryReagentInput,
  context: string,
): { readonly equivalents?: number; readonly molPercent?: number } {
  assertPositiveFinite(reagent.equivalents, "equivalents", context);
  assertPositiveFinite(reagent.molPercent, "molPercent", context);

  if (reagent.equivalents !== undefined) {
    return {
      equivalents: stabilizeFloat(reagent.equivalents),
      molPercent: stabilizeFloat(reagent.equivalents * 100),
    };
  }
  if (reagent.molPercent !== undefined) {
    return {
      equivalents: stabilizeFloat(reagent.molPercent / 100),
      molPercent: stabilizeFloat(reagent.molPercent),
    };
  }
  if (reagent.role === "limiting_substrate") {
    return {
      equivalents: 1.0,
      molPercent: 100.0,
    };
  }
  return {};
}

function formatNumberSmart(value: number, maxDecimals = 3): string {
  if (!Number.isFinite(value)) {
    return "—";
  }
  const abs = Math.abs(value);
  if (abs === 0) {
    return "0";
  }
  if (abs >= 100) {
    return Number(value.toFixed(Math.min(2, maxDecimals))).toString();
  }
  if (abs >= 1) {
    return Number(value.toFixed(maxDecimals)).toString();
  }
  return Number(value.toFixed(Math.max(maxDecimals, 4))).toString();
}

function formatMassDisplay(weighMassMg: number): string {
  if (weighMassMg >= 1000) {
    return `${formatNumberSmart(weighMassMg / 1000, 4)} g (${formatNumberSmart(weighMassMg, 2)} mg)`;
  }
  return `${formatNumberSmart(weighMassMg, 2)} mg`;
}

function formatVolumeDisplay(
  dispenseVolumeUl: number,
  dispenseVolumeMl: number,
): string {
  if (dispenseVolumeMl >= 1.0) {
    return `${formatNumberSmart(dispenseVolumeMl, 3)} mL (${formatNumberSmart(dispenseVolumeUl, 1)} μL)`;
  }
  return `${formatNumberSmart(dispenseVolumeUl, 2)} μL (${formatNumberSmart(dispenseVolumeMl, 4)} mL)`;
}

function buildBenchInstruction(params: {
  readonly phase: StoichiometryReagentPhase;
  readonly weighMassMg?: number;
  readonly dispenseVolumeUl?: number;
  readonly dispenseVolumeMl?: number;
}): string {
  const { phase, weighMassMg, dispenseVolumeUl, dispenseVolumeMl } = params;
  if (phase === "solid" && weighMassMg !== undefined) {
    return `称量固体 ${formatMassDisplay(weighMassMg)}`;
  }
  if (phase === "neat_liquid") {
    if (
      dispenseVolumeUl !== undefined &&
      dispenseVolumeMl !== undefined &&
      weighMassMg !== undefined
    ) {
      return `移取纯液体 ${formatVolumeDisplay(dispenseVolumeUl, dispenseVolumeMl)}（或称量 ${formatMassDisplay(weighMassMg)}）`;
    }
    if (dispenseVolumeUl !== undefined && dispenseVolumeMl !== undefined) {
      return `移取纯液体 ${formatVolumeDisplay(dispenseVolumeUl, dispenseVolumeMl)}`;
    }
    if (weighMassMg !== undefined) {
      return `称量纯液体 ${formatMassDisplay(weighMassMg)}`;
    }
  }
  if (
    phase === "stock_solution" &&
    dispenseVolumeUl !== undefined &&
    dispenseVolumeMl !== undefined
  ) {
    return `移取母液 ${formatVolumeDisplay(dispenseVolumeUl, dispenseVolumeMl)}`;
  }
  if (
    phase === "solvent" &&
    dispenseVolumeUl !== undefined &&
    dispenseVolumeMl !== undefined
  ) {
    return `量取溶剂 ${formatVolumeDisplay(dispenseVolumeUl, dispenseVolumeMl)}`;
  }
  return "按规程投料";
}

/**
 * Computes a complete synthetic chemistry bench stoichiometry & weighing/dispensing sheet.
 */
export function computeStoichiometryWeighingSheet(
  input: StoichiometryWeighingSheetInput,
): StoichiometryWeighingSheet {
  if (!input || typeof input !== "object") {
    throw new TypeError("StoichiometryWeighingSheetInput must be an object.");
  }

  const { limitingSubstrateMmol, reagents } = input;
  if (
    typeof limitingSubstrateMmol !== "number" ||
    !Number.isFinite(limitingSubstrateMmol) ||
    limitingSubstrateMmol <= 0
  ) {
    throw new RangeError(
      `"limitingSubstrateMmol" must be a finite number > 0 (received ${String(limitingSubstrateMmol)}).`,
    );
  }

  const scaleMultiplier =
    input.scaleMultiplier === undefined ? 1.0 : input.scaleMultiplier;
  if (
    typeof scaleMultiplier !== "number" ||
    !Number.isFinite(scaleMultiplier) ||
    scaleMultiplier <= 0
  ) {
    throw new RangeError(
      `"scaleMultiplier" must be a finite number > 0 (received ${String(scaleMultiplier)}).`,
    );
  }

  if (!Array.isArray(reagents) || reagents.length === 0) {
    throw new Error(`"reagents" must be a non-empty array.`);
  }

  const effectiveScaleMmol = stabilizeFloat(
    limitingSubstrateMmol * scaleMultiplier,
  );
  const isExothermicScaleUp =
    effectiveScaleMmol >= EXOTHERMIC_SCALE_UP_THRESHOLD_MMOL;

  const sheetWarnings: string[] = [];
  const warningDetails: StoichiometryBenchWarning[] = [];

  if (isExothermicScaleUp) {
    sheetWarnings.push(EXOTHERMIC_SCALE_UP_WARNING);
    warningDetails.push({
      code: "exothermic_scale_up",
      message: EXOTHERMIC_SCALE_UP_WARNING,
    });
  }

  let totalSolidWeighMassMg = 0;
  let totalSolventVolumeMl = 0;
  let totalLiquidVolumeMl = 0;

  const rows: StoichiometryWeighingRow[] = reagents.map((reagent, idx) => {
    if (!reagent || typeof reagent !== "object") {
      throw new TypeError(`Reagent at index ${idx} must be an object.`);
    }
    const name =
      typeof reagent.name === "string" ? reagent.name.trim() : "";
    if (name.length === 0) {
      throw new Error(`Reagent at index ${idx} must have a non-empty "name".`);
    }
    const context = `Reagent "${name}" (#${idx + 1})`;

    if (!VALID_ROLES.has(reagent.role)) {
      throw new Error(
        `${context}: invalid role "${String(reagent.role)}".`,
      );
    }
    if (!VALID_PHASES.has(reagent.phase)) {
      throw new Error(
        `${context}: invalid phase "${String(reagent.phase)}".`,
      );
    }

    const purityPercent =
      reagent.purityPercent === undefined ? 100.0 : reagent.purityPercent;
    if (
      typeof purityPercent !== "number" ||
      !Number.isFinite(purityPercent) ||
      purityPercent <= 0 ||
      purityPercent > 100
    ) {
      throw new RangeError(
        `${context}: "purityPercent" must be within (0, 100] (received ${String(purityPercent)}).`,
      );
    }

    assertPositiveFinite(
      reagent.molecularWeightGPerMol,
      "molecularWeightGPerMol",
      context,
    );
    assertPositiveFinite(reagent.densityGPerMl, "densityGPerMl", context);
    assertPositiveFinite(reagent.molarityMolPerL, "molarityMolPerL", context);
    assertPositiveFinite(
      reagent.concentrationMgPerMl,
      "concentrationMgPerMl",
      context,
    );
    assertPositiveFinite(
      reagent.solventConcentrationM,
      "solventConcentrationM",
      context,
    );
    assertPositiveFinite(reagent.fixedVolumeMl, "fixedVolumeMl", context);

    const purityFraction = purityPercent / 100;
    let { equivalents, molPercent } = resolveEquivalentsAndMolPercent(
      reagent,
      context,
    );

    let targetMmol: number | undefined;
    let pureMassMg: number | undefined;
    let weighMassMg: number | undefined;
    let weighMassG: number | undefined;
    let dispenseVolumeUl: number | undefined;
    let dispenseVolumeMl: number | undefined;

    const rowWarnings: string[] = [];

    if (reagent.phase === "solid") {
      if (equivalents === undefined) {
        throw new Error(
          `${context}: solid reagent requires "equivalents" or "molPercent".`,
        );
      }
      if (reagent.molecularWeightGPerMol === undefined) {
        throw new Error(
          `${context}: solid reagent requires "molecularWeightGPerMol" > 0.`,
        );
      }

      targetMmol = stabilizeFloat(effectiveScaleMmol * equivalents);
      pureMassMg = stabilizeFloat(targetMmol * reagent.molecularWeightGPerMol);
      weighMassMg = stabilizeFloat(pureMassMg / purityFraction);
      weighMassG = stabilizeFloat(weighMassMg / 1000);
      totalSolidWeighMassMg += weighMassMg;
    } else if (reagent.phase === "neat_liquid") {
      if (equivalents !== undefined) {
        if (reagent.molecularWeightGPerMol === undefined) {
          throw new Error(
            `${context}: stoichiometric neat_liquid reagent requires "molecularWeightGPerMol" > 0.`,
          );
        }
        targetMmol = stabilizeFloat(effectiveScaleMmol * equivalents);
        pureMassMg = stabilizeFloat(
          targetMmol * reagent.molecularWeightGPerMol,
        );
        weighMassMg = stabilizeFloat(pureMassMg / purityFraction);
        weighMassG = stabilizeFloat(weighMassMg / 1000);

        if (reagent.densityGPerMl !== undefined) {
          // 1 mg / (1 g/mL) === 1 uL
          dispenseVolumeUl = stabilizeFloat(
            weighMassMg / reagent.densityGPerMl,
          );
          dispenseVolumeMl = stabilizeFloat(dispenseVolumeUl / 1000);
        } else if (reagent.fixedVolumeMl !== undefined) {
          dispenseVolumeMl = stabilizeFloat(reagent.fixedVolumeMl);
          dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        }
      } else if (reagent.fixedVolumeMl !== undefined) {
        dispenseVolumeMl = stabilizeFloat(reagent.fixedVolumeMl);
        dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        if (reagent.densityGPerMl !== undefined) {
          weighMassMg = stabilizeFloat(
            dispenseVolumeUl * reagent.densityGPerMl,
          );
          weighMassG = stabilizeFloat(weighMassMg / 1000);
          pureMassMg = stabilizeFloat(weighMassMg * purityFraction);
          if (reagent.molecularWeightGPerMol !== undefined) {
            targetMmol = stabilizeFloat(
              pureMassMg / reagent.molecularWeightGPerMol,
            );
            equivalents = stabilizeFloat(targetMmol / effectiveScaleMmol);
            molPercent = stabilizeFloat(equivalents * 100);
          }
        }
      } else {
        throw new Error(
          `${context}: neat_liquid reagent requires "equivalents"/"molPercent" or "fixedVolumeMl".`,
        );
      }

      if (dispenseVolumeMl !== undefined) {
        totalLiquidVolumeMl += dispenseVolumeMl;
        if (reagent.role === "solvent") {
          totalSolventVolumeMl += dispenseVolumeMl;
        }
      }
    } else if (reagent.phase === "stock_solution") {
      if (equivalents !== undefined) {
        targetMmol = stabilizeFloat(effectiveScaleMmol * equivalents);
        if (reagent.molecularWeightGPerMol !== undefined) {
          pureMassMg = stabilizeFloat(
            targetMmol * reagent.molecularWeightGPerMol,
          );
        }

        if (reagent.molarityMolPerL !== undefined) {
          // mmol / (mol/L) === mmol / (mmol/mL) === mL
          dispenseVolumeMl = stabilizeFloat(
            targetMmol / reagent.molarityMolPerL,
          );
          dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        } else if (reagent.concentrationMgPerMl !== undefined) {
          if (reagent.molecularWeightGPerMol === undefined) {
            throw new Error(
              `${context}: stock_solution using "concentrationMgPerMl" requires "molecularWeightGPerMol" > 0.`,
            );
          }
          const soluteMassMg =
            (targetMmol * reagent.molecularWeightGPerMol) / purityFraction;
          dispenseVolumeMl = stabilizeFloat(
            soluteMassMg / reagent.concentrationMgPerMl,
          );
          dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        } else if (reagent.fixedVolumeMl !== undefined) {
          dispenseVolumeMl = stabilizeFloat(reagent.fixedVolumeMl);
          dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        } else {
          throw new Error(
            `${context}: stock_solution requires "molarityMolPerL" > 0 or "concentrationMgPerMl" > 0.`,
          );
        }
      } else if (reagent.fixedVolumeMl !== undefined) {
        dispenseVolumeMl = stabilizeFloat(reagent.fixedVolumeMl);
        dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
        if (reagent.molarityMolPerL !== undefined) {
          targetMmol = stabilizeFloat(
            dispenseVolumeMl * reagent.molarityMolPerL,
          );
          equivalents = stabilizeFloat(targetMmol / effectiveScaleMmol);
          molPercent = stabilizeFloat(equivalents * 100);
          if (reagent.molecularWeightGPerMol !== undefined) {
            pureMassMg = stabilizeFloat(
              targetMmol * reagent.molecularWeightGPerMol,
            );
          }
        } else if (
          reagent.concentrationMgPerMl !== undefined &&
          reagent.molecularWeightGPerMol !== undefined
        ) {
          const soluteMassMg = dispenseVolumeMl * reagent.concentrationMgPerMl;
          pureMassMg = stabilizeFloat(soluteMassMg * purityFraction);
          targetMmol = stabilizeFloat(
            pureMassMg / reagent.molecularWeightGPerMol,
          );
          equivalents = stabilizeFloat(targetMmol / effectiveScaleMmol);
          molPercent = stabilizeFloat(equivalents * 100);
        }
      } else {
        throw new Error(
          `${context}: stock_solution requires "equivalents"/"molPercent" or "fixedVolumeMl".`,
        );
      }

      if (dispenseVolumeMl !== undefined) {
        totalLiquidVolumeMl += dispenseVolumeMl;
        if (reagent.role === "solvent") {
          totalSolventVolumeMl += dispenseVolumeMl;
        }
      }
    } else if (reagent.phase === "solvent") {
      if (reagent.solventConcentrationM !== undefined) {
        // mmol / (mol/L) === mmol / (mmol/mL) === mL
        dispenseVolumeMl = stabilizeFloat(
          effectiveScaleMmol / reagent.solventConcentrationM,
        );
        dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
      } else if (reagent.fixedVolumeMl !== undefined) {
        dispenseVolumeMl = stabilizeFloat(reagent.fixedVolumeMl);
        dispenseVolumeUl = stabilizeFloat(dispenseVolumeMl * 1000);
      } else if (
        equivalents !== undefined &&
        reagent.molecularWeightGPerMol !== undefined &&
        reagent.densityGPerMl !== undefined
      ) {
        targetMmol = stabilizeFloat(effectiveScaleMmol * equivalents);
        pureMassMg = stabilizeFloat(
          targetMmol * reagent.molecularWeightGPerMol,
        );
        const solventMassMg = pureMassMg / purityFraction;
        dispenseVolumeUl = stabilizeFloat(
          solventMassMg / reagent.densityGPerMl,
        );
        dispenseVolumeMl = stabilizeFloat(dispenseVolumeUl / 1000);
      } else {
        throw new Error(
          `${context}: solvent requires "solventConcentrationM" > 0 or "fixedVolumeMl" > 0.`,
        );
      }

      totalSolventVolumeMl += dispenseVolumeMl;
      totalLiquidVolumeMl += dispenseVolumeMl;
    }

    if (
      weighMassMg !== undefined &&
      weighMassMg < MICRO_WEIGHING_THRESHOLD_MG
    ) {
      rowWarnings.push(MICRO_WEIGHING_WARNING);
      sheetWarnings.push(`[${name}] ${MICRO_WEIGHING_WARNING}`);
      warningDetails.push({
        code: "micro_weighing",
        reagentName: name,
        message: MICRO_WEIGHING_WARNING,
      });
    }

    if (
      dispenseVolumeUl !== undefined &&
      dispenseVolumeUl < ULTRA_MICRO_PIPETTING_THRESHOLD_UL
    ) {
      rowWarnings.push(ULTRA_MICRO_PIPETTING_WARNING);
      sheetWarnings.push(`[${name}] ${ULTRA_MICRO_PIPETTING_WARNING}`);
      warningDetails.push({
        code: "ultra_micro_pipetting",
        reagentName: name,
        message: ULTRA_MICRO_PIPETTING_WARNING,
      });
    }

    const trimmedNotes =
      typeof reagent.notes === "string" && reagent.notes.trim().length > 0
        ? reagent.notes.trim()
        : undefined;

    return {
      index: idx + 1,
      name,
      role: reagent.role,
      phase: reagent.phase,
      ...(reagent.molecularWeightGPerMol !== undefined
        ? { molecularWeightGPerMol: reagent.molecularWeightGPerMol }
        : {}),
      ...(equivalents !== undefined ? { equivalents } : {}),
      ...(molPercent !== undefined ? { molPercent } : {}),
      ...(targetMmol !== undefined ? { targetMmol } : {}),
      purityPercent: stabilizeFloat(purityPercent),
      ...(pureMassMg !== undefined ? { pureMassMg } : {}),
      ...(weighMassMg !== undefined ? { weighMassMg } : {}),
      ...(weighMassG !== undefined ? { weighMassG } : {}),
      ...(dispenseVolumeUl !== undefined ? { dispenseVolumeUl } : {}),
      ...(dispenseVolumeMl !== undefined ? { dispenseVolumeMl } : {}),
      ...(reagent.densityGPerMl !== undefined
        ? { densityGPerMl: reagent.densityGPerMl }
        : {}),
      ...(reagent.molarityMolPerL !== undefined
        ? { molarityMolPerL: reagent.molarityMolPerL }
        : {}),
      ...(reagent.concentrationMgPerMl !== undefined
        ? { concentrationMgPerMl: reagent.concentrationMgPerMl }
        : {}),
      ...(reagent.solventConcentrationM !== undefined
        ? { solventConcentrationM: reagent.solventConcentrationM }
        : {}),
      ...(reagent.fixedVolumeMl !== undefined
        ? { fixedVolumeMl: reagent.fixedVolumeMl }
        : {}),
      benchInstruction: buildBenchInstruction({
        phase: reagent.phase,
        weighMassMg,
        dispenseVolumeUl,
        dispenseVolumeMl,
      }),
      ...(trimmedNotes !== undefined ? { notes: trimmedNotes } : {}),
      warnings: rowWarnings,
    };
  });

  const normalizedSolventVolumeMl = stabilizeFloat(totalSolventVolumeMl);
  const normalizedLiquidVolumeMl = stabilizeFloat(totalLiquidVolumeMl);
  const normalizedSolidWeighMassMg = stabilizeFloat(totalSolidWeighMassMg);
  const effectiveOverallMolarityM =
    normalizedLiquidVolumeMl > 0
      ? stabilizeFloat(effectiveScaleMmol / normalizedLiquidVolumeMl)
      : undefined;

  const trimmedTitle =
    typeof input.title === "string" && input.title.trim().length > 0
      ? input.title.trim()
      : undefined;

  return {
    ...(trimmedTitle !== undefined ? { title: trimmedTitle } : {}),
    limitingSubstrateMmol: stabilizeFloat(limitingSubstrateMmol),
    scaleMultiplier: stabilizeFloat(scaleMultiplier),
    effectiveScaleMmol,
    rows,
    totalSolidWeighMassMg: normalizedSolidWeighMassMg,
    totalSolventVolumeMl: normalizedSolventVolumeMl,
    totalLiquidVolumeMl: normalizedLiquidVolumeMl,
    ...(effectiveOverallMolarityM !== undefined
      ? { effectiveOverallMolarityM }
      : {}),
    isExothermicScaleUp,
    warnings: sheetWarnings,
    warningDetails,
  };
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function formatLoadingColumn(row: StoichiometryWeighingRow): string {
  if (row.solventConcentrationM !== undefined && row.equivalents === undefined) {
    return `${formatNumberSmart(row.solventConcentrationM, 3)} M`;
  }
  if (row.fixedVolumeMl !== undefined && row.equivalents === undefined) {
    return `${formatNumberSmart(row.fixedVolumeMl, 3)} mL (固定)`;
  }
  if (row.equivalents !== undefined) {
    if (
      (row.role === "catalyst" || row.role === "ligand") &&
      row.molPercent !== undefined
    ) {
      return `${formatNumberSmart(row.molPercent, 2)} mol% (${formatNumberSmart(row.equivalents, 4)} eq)`;
    }
    return `${formatNumberSmart(row.equivalents, 3)} eq`;
  }
  return "—";
}

/**
 * Exports a `StoichiometryWeighingSheet` as a GitHub-Flavored Markdown protocol card
 * suitable for Electronic Lab Notebooks (ELN) and `PdfReader` protocol cards.
 */
export function formatWeighingSheetMarkdown(
  sheet: StoichiometryWeighingSheet,
  options?: { readonly title?: string },
): string {
  const heading =
    options?.title?.trim() ||
    sheet.title ||
    "化学计量与实验台称量移液表 (Stoichiometry & Bench Weighing Sheet)";

  const lines: string[] = [];
  lines.push(`## ${heading}`);
  lines.push("");

  const metaParts: string[] = [
    `**基准底物规模**: ${formatNumberSmart(sheet.limitingSubstrateMmol, 3)} mmol`,
    `**放大系数**: ${formatNumberSmart(sheet.scaleMultiplier, 3)}×`,
    `**有效反应规模**: ${formatNumberSmart(sheet.effectiveScaleMmol, 3)} mmol`,
  ];
  if (sheet.totalSolventVolumeMl > 0) {
    metaParts.push(
      `**溶剂总体积**: ${formatNumberSmart(sheet.totalSolventVolumeMl, 3)} mL`,
    );
  }
  if (
    sheet.totalLiquidVolumeMl > 0 &&
    sheet.effectiveOverallMolarityM !== undefined
  ) {
    metaParts.push(
      `**反应液总体积 / 实际总浓度**: ${formatNumberSmart(sheet.totalLiquidVolumeMl, 3)} mL (${formatNumberSmart(sheet.effectiveOverallMolarityM, 3)} M)`,
    );
  }
  lines.push(metaParts.join(" | "));
  lines.push("");

  lines.push(
    "| # | 试剂名称 (Reagent) | 角色 (Role) | 物态 (Phase) | 当量 / 负载量 | 目标摩尔量 (mmol) | 分子量 (g/mol) | 纯度 (%) | 理论纯质量 (mg) | 实际称量 (mg) | 移液体积 | 操作建议 / 预警 |",
  );
  lines.push(
    "| :---: | :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
  );

  for (const row of sheet.rows) {
    const targetMmolCell =
      row.targetMmol !== undefined
        ? formatNumberSmart(row.targetMmol, 4)
        : "—";
    const mwCell =
      row.molecularWeightGPerMol !== undefined
        ? formatNumberSmart(row.molecularWeightGPerMol, 2)
        : "—";
    const purityCell = `${formatNumberSmart(row.purityPercent, 1)}%`;
    const pureMassCell =
      row.pureMassMg !== undefined
        ? formatNumberSmart(row.pureMassMg, 2)
        : "—";
    const weighMassCell =
      row.weighMassMg !== undefined ? formatMassDisplay(row.weighMassMg) : "—";
    const volumeCell =
      row.dispenseVolumeUl !== undefined && row.dispenseVolumeMl !== undefined
        ? formatVolumeDisplay(row.dispenseVolumeUl, row.dispenseVolumeMl)
        : "—";

    const remarks: string[] = [row.benchInstruction];
    if (row.notes) {
      remarks.push(row.notes);
    }
    for (const warning of row.warnings) {
      remarks.push(`⚠️ ${warning}`);
    }

    lines.push(
      `| ${row.index} | ${escapeMarkdownCell(row.name)} | ${escapeMarkdownCell(ROLE_LABELS[row.role])} | ${escapeMarkdownCell(PHASE_LABELS[row.phase])} | ${escapeMarkdownCell(formatLoadingColumn(row))} | ${targetMmolCell} | ${mwCell} | ${purityCell} | ${pureMassCell} | ${escapeMarkdownCell(weighMassCell)} | ${escapeMarkdownCell(volumeCell)} | ${escapeMarkdownCell(remarks.join("；"))} |`,
    );
  }

  if (sheet.warnings.length > 0) {
    lines.push("");
    lines.push("### ⚠️ 实验台操作与安全预警 (Bench & Scale-Up Warnings)");
    lines.push("");
    for (const warning of sheet.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines.join("\n");
}

function escapeCsvCell(raw: string | number | undefined): string {
  if (raw === undefined) {
    return "";
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? String(raw) : "";
  }
  // Defend against spreadsheet formula injection (=, +, -, @, tab, CR) on string fields
  const sanitized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

/**
 * Exports a `StoichiometryWeighingSheet` as an RFC 4180 CSV string prefixed with
 * a UTF-8 BOM (`\uFEFF`) for direct opening in Excel / LIMS / ELN spreadsheets.
 */
export function formatWeighingSheetCsv(
  sheet: StoichiometryWeighingSheet,
): string {
  const headers = [
    "Index",
    "Reagent (试剂名称)",
    "Role (角色)",
    "Phase (物态)",
    "EffectiveScaleMmol (有效规模 mmol)",
    "Equivalents (当量 eq)",
    "MolPercent (摩尔百分比 mol%)",
    "TargetMmol (目标摩尔量 mmol)",
    "MolecularWeightGPerMol (分子量 g/mol)",
    "PurityPercent (纯度 %)",
    "PureMassMg (理论纯质量 mg)",
    "WeighMassMg (实际称量 mg)",
    "DispenseVolumeUl (移液体积 μL)",
    "DispenseVolumeMl (移液体积 mL)",
    "BenchInstruction (实验台操作)",
    "RowWarnings (单步预警)",
    "ScaleUpWarning (放大安全预警)",
  ];

  const scaleUpWarningCell = sheet.isExothermicScaleUp
    ? EXOTHERMIC_SCALE_UP_WARNING
    : "";

  const csvRows: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const row of sheet.rows) {
    const fields: Array<string | number | undefined> = [
      row.index,
      row.name,
      row.role,
      row.phase,
      sheet.effectiveScaleMmol,
      row.equivalents,
      row.molPercent,
      row.targetMmol,
      row.molecularWeightGPerMol,
      row.purityPercent,
      row.pureMassMg,
      row.weighMassMg,
      row.dispenseVolumeUl,
      row.dispenseVolumeMl,
      row.benchInstruction,
      row.warnings.join(" | "),
      scaleUpWarningCell,
    ];
    csvRows.push(fields.map(escapeCsvCell).join(","));
  }

  return `${UTF8_BOM}${csvRows.join("\r\n")}`;
}
