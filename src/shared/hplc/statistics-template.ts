import { compoundKey, type HplcAnalyte, type HplcBatch, type HplcConfig, type HplcReference } from "./types.js";
import type { HplcStatisticColumn, HplcStatisticMetric } from "./statistics-layout.js";

interface TemplateGroup {
  label: string;
  role: HplcAnalyte["role"];
  columns: HplcStatisticColumn[];
}

export interface HplcStatisticsTemplate {
  source: HplcReference;
  /** Rows above the group headings (A1 reaction-condition note). */
  notes: string;
  /** Free text left of the group headings (A2, e.g. "2025年底学生样品…"), preserved verbatim. */
  batchNote?: string;
  /** Original first-column heading (编号 / 样品编号 / Sample ID). */
  idHeading?: string;
  groups: TemplateGroup[];
}

const knownCompounds = [
  { key: "benzhydrol", names: ["benzhydrol", "diphenylmethanol", "二苯甲醇"], role: "product", molecularWeight: 184.23, productPerSubstrate: 1 },
  { key: "benzophenone", names: ["benzophenone", "二苯甲酮"], role: "substrate", molecularWeight: 182.22 },
  { key: "benzopinacole", names: ["benzopinacole", "benzopinacol", "苯频哪醇", "苯嚬哪醇", "四苯基乙二醇"], role: "product", molecularWeight: 366.46, productPerSubstrate: .5 },
] as const;

export function statisticsCompoundKey(name: string): string {
  const qualified = compoundKey(name);
  const short = qualified.replace(/\s*\(即[:：]?[^)]+\)$/u, "");
  return knownCompounds.find((item) => item.names.some((alias) => alias === short))?.key ?? qualified;
}

function statisticMetric(input: string): HplcStatisticMetric | undefined {
  const value = input.normalize("NFKC").trim().toLowerCase();
  if (/剩余|remaining/u.test(value)) {
    if (/\(\s*mmol\s*\)/u.test(value) && !value.includes("%")) return "amount";
    if (/\(\s*mg\s*\)/u.test(value) && !value.includes("%")) return "mass";
    if (!/\(\s*(?:mol|[kμu]?g|ml|l)\s*\)/u.test(value)) return "remaining";
  }
  if (/转化|conversion/u.test(value)) return "conversion";
  if (/选择性|selectivity/u.test(value)) return "selectivity";
  if (/产率|yield/u.test(value)) return "yield";
  if (/mg\s*\/\s*ml/u.test(value) && /hplc|浓度|concentration/u.test(value)) return "concentration";
  if (/反应液.+质量|总质量|^(?:mass|质量)(?:\s*\(mg\))?$/u.test(value) && !/\([kgμu]g?\)/u.test(value)) return "mass";
  if (/保留时间|retention time|^rt(?:\s*\(min\))?$/u.test(value) && !/\(s\)/u.test(value)) return "retention";
  if (/物质的量|mmol/u.test(value) && !/\/(?:ml|l)/u.test(value)) return "amount";
  if (/峰面积|^(?:peak\s+)?area\b/u.test(value) && !value.includes("%")) return "area";
}

/** Older batches already retain the numeric table headings and full A1 note in the source preview. */
export function findHplcStatisticsTemplate(references: readonly HplcReference[]): HplcStatisticsTemplate | undefined {
  const found: HplcStatisticsTemplate[] = [];
  for (const source of references) {
    if (!/\.(?:xlsx|xls|csv)$/i.test(source.source)) continue;
    const rows = source.preview.split(/\r?\n/u).map((line) => line.split("\t"));
    const index = rows.findIndex((row, number) => number > 0 &&
      /^(编号|样品(?:编号|名称)?|sample(?: id| name)?)$/iu.test(row[0]?.trim()) &&
      row.slice(1).some(statisticMetric));
    if (index < 1) continue;
    const candidates: TemplateGroup[] = [];
    let group: TemplateGroup | undefined;
    for (let column = 1; column < rows[index].length; column++) {
      const label = rows[index - 1][column]?.trim();
      const metric = statisticMetric(rows[index][column]);
      if (label) {
        group = metric && !/^(样品.*核对|实验组|报告|核对|合计|备注|sample|total|notes)$/iu.test(label)
          ? { label, role: "reference", columns: [] } : undefined;
        if (group) candidates.push(group);
      }
      if (group && metric && !group.columns.some((item) => item.metric === metric)) {
        const original = rows[index][column]?.trim();
        group.columns.push(original ? { metric, label: original } : { metric });
      }
    }
    const groups = candidates.filter((item) => item.columns.length > 0).map((item): TemplateGroup => ({
      ...item,
      role: item.columns.some(({ metric }) => metric === "remaining" || metric === "conversion") ? "substrate"
        : item.columns.some(({ metric }) => metric === "yield" || metric === "selectivity") ? "product" : "reference",
    }));
    if (!groups.length) continue;
    const notes = rows.slice(0, index - 1).map((row) => row.join(" ").trim()).filter(Boolean).join(" ").slice(0, 3_800);
    const batchNote = rows[index - 1][0]?.trim().slice(0, 1_000) || undefined;
    found.push({ source, notes, batchNote, idHeading: rows[index][0]?.trim(), groups });
  }
  return found.length === 1 ? found[0] : undefined;
}

const n = "(\\d+(?:\\.\\d+)?)";

/** Fill only the identified benzophenone photoreaction template and verified compound names. */
export function suggestedHplcTemplateConfig(batch: Pick<HplcBatch, "references" | "reports" | "config">,
  template = findHplcStatisticsTemplate(batch.references)): HplcConfig | undefined {
  const current = batch.config;
  if (!template || !batch.reports.length || Object.keys(current.reaction).length ||
    current.analytes.some((item) => item.role !== "reference" || item.molecularWeight !== undefined || item.productPerSubstrate !== undefined))
    return;
  if (template.groups.some(({ columns }) => !columns.some(({ metric }) => metric === "concentration") ||
      !columns.some(({ metric }) => metric === "mass"))) return;
  if (template.groups.length !== knownCompounds.length || !knownCompounds.every((item) => template.groups.some((group) =>
    statisticsCompoundKey(group.label) === item.key && group.role === item.role))) return;
  const archive = /^(.+?\.(?:rar|zip))\//iu.exec(template.source.source)?.[1];
  const known = (name: string | undefined) => !!name && knownCompounds.some((item) => statisticsCompoundKey(name) === item.key);
  // External Standard reports name their peaks; Area Percent reports of the same system are matched by RT downstream.
  const sameMethod = batch.reports.every((report) => report.format === "external-standard" || report.format === "area-percent") &&
    batch.reports.some((report) => (!archive || report.path.startsWith(archive + "/")) && report.format === "external-standard" &&
      (report.noPeaks || [...report.peaks, ...(report.notDetected ?? [])].some((peak) => known(peak.compound)))) &&
    batch.reports.filter((report) => report.format === "external-standard").every((report) =>
      report.noPeaks || [...report.peaks, ...(report.notDetected ?? [])].some((peak) => known(peak.compound)));
  if (!sameMethod) return;
  const text = template.notes.normalize("NFKC");
  const start = new RegExp("二苯甲酮\\s*\\(\\s*" + n + "\\s*mg\\s*[,、]\\s*" + n + "\\s*mmol", "iu").exec(text);
  const volume = new RegExp("(反应液(?:总体积|体积)|超干乙腈)\\s*" + n + "\\s*mL", "iu").exec(text);
  const drawn = new RegExp("取(?:用)?反应液\\s*" + n + "\\s*[uμµ]L", "iu").exec(text);
  const added = new RegExp("加入(?:液相)?乙腈\\s*" + n + "\\s*[uμµ]L", "iu").exec(text);
  if (!start || !volume || !drawn || !added) return;
  const [initialMassMg, initialMmol, volumeMl, sampleVolumeUl, solventVolumeUl] =
    [start[1], start[2], volume[2], drawn[1], added[1]].map(Number);
  if ([initialMassMg, initialMmol, volumeMl, sampleVolumeUl, solventVolumeUl].some((value) =>
    !Number.isFinite(value) || value <= 0 || value > 1e8)) return;
  const present = new Map<string, HplcAnalyte[]>();
  for (const item of current.analytes) {
    const key = statisticsCompoundKey(item.name);
    present.set(key, [...present.get(key) ?? [], item]);
  }
  if (!knownCompounds.every((item) => present.get(item.key)?.length === 1)) return;
  const ordered = template.groups.map((group) => {
    const key = statisticsCompoundKey(group.label);
    const data = knownCompounds.find((item) => item.key === key)!;
    const entry = present.get(key)![0];
    return {
      ...entry, role: data.role, molecularWeight: data.molecularWeight,
      productPerSubstrate: data.role === "product" ? data.productPerSubstrate : undefined,
    };
  });
  const selected = new Set(ordered.map((item) => item.id));
  return {
    ...current, analytes: [...ordered, ...current.analytes.filter((item) => !selected.has(item.id))],
    reaction: {
      initialMassMg, initialMmol, volumeMl, sampleVolumeUl, solventVolumeUl,
      conditionNotes: (template.notes + (template.batchNote ? "\n" + template.batchNote : "") +
        (volume[1] === "超干乙腈" ? "\n以模板的乙腈体积作为名义反应体积。" : "")).slice(0, 4_000),
    },
  };
}
