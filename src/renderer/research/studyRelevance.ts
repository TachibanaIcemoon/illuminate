import { normalizeLiteratureDoi } from "../literature/deepseekPlanner";
import type { StudySource } from "./studyRoute";

/** Terms are extracted from the user's topic and the model's actual search query.
 * A title match is stronger than an abstract mention. Verification is a tie breaker,
 * not evidence that a paper studied a particular system. */
const aliases: [string, RegExp][] = [
  ["HMF", /\b(?:5[- ]?)?hmf\b|hydroxymethyl[- ]?furfural|羟甲基糠醛/i],
  ["DFF", /\bdff\b|diformylfuran|furan[- ,25]*dicarbaldehyde|二甲酰基呋喃/i],
  ["FDCA", /\bfdca\b|furan[- ,25]*dicarboxylic acid|呋喃二甲酸/i],
  ["ABNO", /\babno\b|azabicyclo\[3\.3\.1\]nonane/i],
  ["TEMPO", /\btempo\b|四甲基哌啶氮氧自由基/i],
  ["copper", /\b(?:cu(?:i{1,2})?|copper|cuprous|cupric)\b|铜/i],
  ["palladium", /\b(?:pd|palladium)\b|钯/i],
  ["nickel", /\b(?:ni|nickel)\b|镍/i],
  ["Suzuki", /\bsuzuki\b|铃木偶联/i],
  ["Heck", /\bheck\b|赫克反应/i],
  ["benzyl alcohol", /\bbenzyl alcohol\b|苯甲醇|苄醇/i],
  ["benzaldehyde", /\bbenzaldehyde\b|苯甲醛/i],
  ["benzophenone", /\bbenzophenone\b|二苯甲酮/i],
  ["oxidation", /\boxid(?:ation|ative|izing|ise|ize)\b|氧化/i],
  ["reduction", /\breduc(?:tion|tive|ing)\b|还原/i],
  ["coupling", /\bcoupling\b|偶联/i],
  ["esterification", /\besterification\b|酯化/i],
  ["photocatalysis", /\bphotocataly\w*|光催化/i],
  ["electrocatalysis", /\belectrocataly\w*|电催化/i],
  ["HPLC", /\bhplc\b|液相色谱/i],
];

const stop = /^(?:and|via|for|the|to|with|from|its|into|our|have|without|that|these|this|design|papers?|articles?|stud(?:y|ies)|search|synthesis|find|about|research|recent|related|evidence|investigate|based|using|effect|selective|selectivity|reaction|conditions|catalyst|catalysis|catalyzed|catalytic|system|literature|plan|review|yield|mol|min|hours?|doi)$/;
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[‐‑–−]/g, "-");

/** Publisher titles often contain JATS/HTML. Convert chemical indices to text,
 * never interpret publisher-provided markup as DOM. */
export function citationText(raw:string) {
  return raw.replace(/<(?:jats:)?(sub|sup)>\s*([0-9+-]+)\s*<\/(?:jats:)?\1>/gi,
    (_,tag:string,code:string)=>[...code].map(v=>
      (tag.toLowerCase()==="sub"?"₀₁₂₃₄₅₆₇₈₉₊₋":"⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻")["0123456789+-".indexOf(v)]).join(""))
    .replace(/<\/?(?:jats:)?(?:sub|sup|i|b|strong|em|italic|bold|p|br|title|abstract|sec|span|math)(?:\s[^<>]{0,240})?\/?>/gi,"")
    .replace(/&amp;/gi,"&").replace(/&lt;/gi,"<").replace(/&gt;/gi,">").replace(/&nbsp;/gi," ")
    .replace(/\s+/g," ").trim();
}
const matches = (text: string, token: string) => token.includes(" ") || /\p{Script=Han}/u.test(token)
  ? text.includes(token)
  : text.split(/[^a-z0-9]+/).includes(token);

interface Term {
  name: string;
  weight: number;
  test: (s: string) => boolean;
}

function searchConcepts(goal: string, query: string): Term[] {
  const text = normalize(query + " " + goal.slice(0, 1500));
  const terms: Term[] = [];
  let rest = text;
  for (const [name, pattern] of aliases) {
    if (!pattern.test(text)) continue;
    terms.push({name, weight: /^(oxidation|reduction|coupling)$/i.test(name) ? 1 : 3, test: s => pattern.test(s)});
    rest = rest.replace(new RegExp(pattern.source, "gi"), " ");
  }
  // Retain novel substrate names, abbreviations and Chinese terms outside the glossary.
  for (const word of new Set(rest.match(/[a-z][a-z0-9]{1,39}/g))) {
    if (stop.test(word) || terms.length >= 16) continue;
    terms.push({name: word, weight: 2, test: s => matches(s, word)});
  }
  const chinese = rest.replace(/(?:我想|我要|请|帮我|研究|设计|实验|目标产物|计划|分析|的|按|利用|反应|采用|用于|制备|催化|条件|体系|选择性|作为|相关|文献|查找|检索|调研|初步|可行性|方案|查阅|离线|不联网|温度|时间|小时|给我|提供|提出|生成|同时|进行|一个|如何|以及|与|和|查一下|论文|关于|优化|需要|这个|只查|可以|关键词|首轮|起始|过程|完整|最好|请问|整理|对比|领域|进展|步骤)/g, " ");
  for (const word of new Set(chinese.match(/[\u4e00-\u9fff]{2,16}/g))) {
    if (terms.length >= 20) break;
    terms.push({name: word, weight: 2, test: s => s.includes(word)});
  }
  return terms;
}

export function rankStudySources(goal: string, query: string, records: readonly StudySource[]) {
  const doi = normalizeLiteratureDoi(query);
  const terms = searchConcepts(goal, query);
  return records.map(source => {
    const name = normalize(source.title);
    const abstract = normalize(source.abstract ?? "");
    const titleHits = terms.filter(t => t.test(name));
    const abstractHits = terms.filter(t => !titleHits.includes(t) && t.test(abstract));
    const hits = [...titleHits, ...abstractHits];
    const weight = (words: Term[]) => words.reduce((n, term) => n + term.weight, 0);
    const score = doi ? (normalizeLiteratureDoi(source.doi) === doi ? 100 : 0)
      : weight(titleHits) * 3 + weight(abstractHits) * 2;
    const why = doi ? ["DOI 一致"] : hits.slice(0,5).map(t => t.name);
    const broad = !doi && hits.length > 0 && hits.every(t => t.weight < 2) && terms.some(t => t.weight >= 2);
    return {
      score: broad ? 0 : score,
      item: { ...source, matched: why, matchedInAbstract: titleHits.length === 0 && abstractHits.length > 0 },
    };
  }).filter(p => p.score > 0)
    .sort((a, b) => b.score - a.score || Number(!!b.item.abstract) - Number(!!a.item.abstract) ||
      Number(!!b.item.pdfHint) - Number(!!a.item.pdfHint) || Number(!!b.item.verified) - Number(!!a.item.verified) ||
      (b.item.year ?? 0) - (a.item.year ?? 0))
    .map(p => p.item);
}
