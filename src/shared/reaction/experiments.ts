import {
  calculatedCharge, type BatchRequest, type CalculatedCharge, type Candidate, type ChemicalSpace,
  type ExperimentBatch, type ExperimentCondition, type ExperimentRecord, type Reagent,
} from "./schema.js";
import { conditionExclusion } from "./space.js";

export function calculateCharge(reagent: Reagent, referenceMmol: number): CalculatedCharge {
  const { code, name, charge: input, molarMass, stockMolL, densityGmL } = reagent;
  if (!input) throw new Error(code + " 缺少用量");
  const result: CalculatedCharge = { code, name, input, molarMass, stockMolL, densityGmL };
  const v = input.value;
  if (input.basis === "neatMl") {
    result.volumeMl = v;
    if (densityGmL !== undefined) result.massMg = v * densityGmL * 1_000;
    if (result.massMg !== undefined && molarMass !== undefined) result.amountMmol = result.massMg / molarMass;
  } else if (input.basis === "stockMl") {
    if (stockMolL === undefined) throw new Error(code + " 缺少储备液浓度（mol/L）");
    result.volumeMl = v;
    result.amountMmol = v * stockMolL;
  } else if (input.basis === "massMg") {
    if (molarMass === undefined) throw new Error(code + " 缺少分子量（g/mol）");
    result.massMg = v;
    result.amountMmol = v / molarMass;
    if (densityGmL !== undefined) result.volumeMl = v / (densityGmL * 1_000);
  } else {
    result.amountMmol = input.basis === "equivalents" ? v * referenceMmol : v;
    if (stockMolL !== undefined) result.volumeMl = result.amountMmol / stockMolL;
    else {
      if (molarMass === undefined) throw new Error(code + " 缺少分子量或储备液浓度");
      result.massMg = result.amountMmol * molarMass;
      if (densityGmL !== undefined) result.volumeMl = result.massMg / (densityGmL * 1_000);
    }
  }
  if (result.amountMmol !== undefined) {
    if (referenceMmol <= 0 || !Number.isFinite(referenceMmol)) throw new Error("参照物的投料量无效");
    result.equivalents = result.amountMmol / referenceMmol;
    if (molarMass !== undefined) result.massMg ??= result.amountMmol * molarMass;
    if (result.volumeMl !== undefined) result.concentrationMolL = result.amountMmol / result.volumeMl;
  }
  if (Object.values(result).some((number) => typeof number === "number" && (!Number.isFinite(number) || number <= 0)))
    throw new Error(code + " 的用量超出计算范围");
  return result;
}

export function conditionPlan(
  request: BatchRequest, candidate: Candidate, space: ChemicalSpace,
): Pick<ExperimentCondition, "charges" | "volumeMl" | "issues"> {
  const codes = new Set([...request.fixedCodes, ...Object.values(candidate.values)
    .filter((value): value is string => typeof value === "string")]);
  const issues: string[] = [];
  const charges: CalculatedCharge[] = [];
  if (!codes.size) issues.push("请至少指定一种投料试剂");
  for (const code of codes) {
    const reagent = space.reagents.find((item) => item.code === code);
    if (!reagent?.available) {
      issues.push(code + " 当前不可用");
      continue;
    }
    try {
      charges.push(calculateCharge(reagent, request.referenceMmol));
    } catch (error) {
      issues.push((error as Error).message);
    }
  }
  const volumeMl = charges.reduce((total, item) => total + (item.volumeMl ?? 0), 0);
  return { charges, volumeMl, issues };
}

export function makeBatch(
  request: BatchRequest, candidates: Candidate[], space: ChemicalSpace, sequence: number, now: string,
): ExperimentBatch {
  if (new Set(request.keys).size !== request.keys.length) throw new Error("批次选择包含重复条件。请使用平行次数。");
  if (new Set(request.fixedCodes).size !== request.fixedCodes.length) throw new Error("固定投料试剂编号重复。");
  if (request.keys.length * request.repeats > 384) throw new Error("每批最多 384 次实验。");
  const byKey = new Map(candidates.map((item) => [item.key, item]));
  const batchID = crypto.randomUUID();
  const conditions: ExperimentCondition[] = [];
  for (const key of request.keys) {
    const candidate = byKey.get(key);
    if (!candidate) throw new Error("批次包含未被所选来源推荐的条件。");
    const excluded = conditionExclusion(space, candidate.values);
    if (excluded) throw new Error(excluded.detail);
    const plan = conditionPlan(request, candidate, space);
    for (let replicate = 1; replicate <= request.repeats; replicate++) {
      const n = conditions.length;
      const well = n % 96;
      const position = request.placement === "tubes"
        ? "Tube " + (n + 1)
        : "P" + (Math.floor(n / 96) + 1) + " " + "ABCDEFGH"[Math.floor(well / 12)] + (well % 12 + 1);
      conditions.push({
        ...candidate, ...plan, id: crypto.randomUUID(), replicate, position,
        number: "RX-" + batchID.slice(0, 8) + "-" + String(n + 1).padStart(3, "0"),
      });
    }
  }
  return { id: batchID, sequence, request, status: "draft", createdAt: now, conditions, records: [] };
}

export function assertBatchReady(batch: ExperimentBatch, space: ChemicalSpace): void {
  if (!batch.request.protocol.trim()) throw new Error("请记录实验操作步骤，再提交审核。");
  for (const condition of batch.conditions) {
    const excluded = conditionExclusion(space, condition.values);
    if (excluded) throw new Error(excluded.detail);
    if (condition.issues.length) throw new Error(condition.number + " · " + condition.issues.join("；"));
    const latest = conditionPlan(batch.request, condition, space);
    const normalized = (charges: CalculatedCharge[]) => JSON.stringify(charges.map((charge) => calculatedCharge.parse(charge)));
    if (latest.issues.length || normalized(latest.charges) !== normalized(condition.charges))
      throw new Error("试剂用量或属性已更新，请取消草稿并重新生成投料清单。");
  }
}

export interface HardwareAdapter {
  readonly mode: "manual" | "simulation";
  validateRecord(condition: ExperimentCondition, record: ExperimentRecord): void;
}

const validateCodes = (condition: ExperimentCondition, record: ExperimentRecord): void => {
  const codes = new Set(condition.charges.map((item) => item.code));
  if (new Set(record.actualCharges.map((item) => item.code)).size !== record.actualCharges.length ||
    record.actualCharges.some((item) => !codes.has(item.code))) {
    throw new Error("记录引用了重复或不在投料清单内的试剂。");
  }
};

export const hardwareAdapters: Record<HardwareAdapter["mode"], HardwareAdapter> = {
  manual: {
    mode: "manual",
    validateRecord(condition, record) {
      validateCodes(condition, record);
      if (record.actualCharges.length !== condition.charges.length)
        throw new Error("请为每项计划投料记录实际值（未加入可填 0）。");
    },
  },
  simulation: { mode: "simulation", validateRecord: validateCodes },
};
