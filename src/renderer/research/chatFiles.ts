import { asBytes, byteLength, type FileSource, type ByteSource } from "../utils/fileSources";
import type { ConversationSkillID } from "./conversationSkills";
import type { ConversationContext } from "./types";

export type Upload = ByteSource;
export const fileKinds = {
  data:"数据分析", hplc:"HPLC 批次", spectrum:"光谱分析", document:"文档阅读",
  ocr:"扫描件识别", tlc:"TLC 薄层分析", draw:"结构绘图", molecule:"结构与轨迹", modeling:"三维建模", wavefunction:"波函数",
} as const;
export type FileKind = keyof typeof fileKinds;
export type AttachmentMode = FileKind | "auto";
export interface ConversationFiles {
  uploads: FileSource[];
  mode: AttachmentMode;
  /** Set only when a user intentionally drops data onto an empty composer. */
  automatic?: boolean;
}
export interface ScientificOutput {
  mathPreview?:{layers:{path:string;color:string;dashed:boolean}[];dots:{x:number;y:number}[]};
  context: ConversationContext;
  title: string;
  caption: string;
  summary: string;
  facts?: { name:string; value:string }[];
  series?: { values: [number,number][]; label:string; kind?:"scatter"|"line"|"bar" };
}
export const fileSkills: Record<FileKind,ConversationSkillID> = {
  data:"data", hplc:"hplc", spectrum:"spectrum",document:"preview",ocr:"ocr",tlc:"separate",draw:"draw",molecule:"structure",
  modeling:"model",wavefunction:"wavefunction",
};
export const fileName=(file:FileSource)=>file.path.split(/[/\\]/).at(-1) || "附件";

export function looksLikePeaks(text:string) {
  const header = text.normalize("NFKC").slice(0,5600);
  return /(?:\bret(?:ention)?\.?\s*(?:time|min)|\br\.?t\.?\b|保留时间|保留时长|出峰时间)/i.test(header) &&
    /(?:\b(?:peak[\s_-]*)?area\b|峰面积|积分面积|\barea%)/i.test(header);
}

export function inferFileKind(name:string, head="", prompt=""):FileKind | undefined {
  const lower = name.toLowerCase().replace(/\.gz$/,"");
  if (/\.(cdx|cdxml)$/.test(lower)) return "draw";
  if (/\.(?:rar|7z|zip)$/.test(lower)) return "hplc";
  if (/\.(?:dcd|psf|data|lammps-data|lmpdata|lammpstrj|dump|arc)$/.test(lower)) return "molecule";
  if (/\.(?:xyz|pdb|mol2|gro|ent)$/.test(lower))
    return /建模|\/model\b|优化构象|编辑结构/.test(prompt) ? "modeling" : "molecule";
  if (/(\.(cif|mol|sdf|vasp|extxyz|poscar)$|^poscar$)/.test(lower)) return "modeling";
  if (/\.(?:cub|cube|fch|fchk)$|^(chgcar|chg|elfcar|locpot|parchg|aeccar[0-9]*)(?:[._-]|$)/.test(lower)) return "wavefunction";
  if (/\.(?:spa|jdx|dx|mgf|msp|mzml|jcamp)$/.test(lower) || /^##(?:TITLE|JCAMP)/im.test(head)) return "spectrum";
  if (/\.docx$/.test(lower)) return "document";
  const image = /\.(?:jpe?g|png)$/.test(lower), pdf = /\.pdf$/.test(lower);
  if ((pdf || image) && /扫描|文字识别|\/ocr\b|提取文字/i.test(prompt)) return "ocr";
  if (image && /tlc|[\/]separate|薄层|点板|展开剂|比移值|\brf\b/i.test(name+" "+prompt)) return "tlc";
  const tabular = /\.(?:xls[x]?|csv|tsv|ods)$/.test(lower);
  const hplc = /\b[hu]plc\b|液相色谱|色谱报告|色谱批次|保留时间.*峰面积/i.test(prompt) ||
    /hplc|uplc|液相色谱|色谱报告|峰表/i.test(name);
  if ((pdf || image || tabular) && (hplc || (tabular && looksLikePeaks(head))) && !/综述|review|论文|摘要/.test(prompt)) return "hplc";
  if (pdf || /\.(md|markdown)$/.test(lower)) return "document";
  if (image) return "ocr";
  if (/(?:\.(?:csv|tsv|txt|dat|asc|xy|ods|xlsx?)$)/.test(lower) &&
    /光谱|谱图|寻峰|红外|拉曼|核磁|[\/]spectrum\b|\b(?:wavenumber|absorbance|transmittance|ppm|ftir|raman|nmr)\b|波数|化学位移|透过率|吸光度/i.test(prompt+" "+head.slice(0,360)))
    return "spectrum";
  if (/\.txt$/.test(lower) && head && !/^(?:\s*[-+\d.eE]+\s*(?:,|\t|;|\s+))+\s*[-+\d.eE]+/m.test(head)) return "document";
  if (tabular || /\.(?:txt|jsonl?|ndjson|dat|asc|log|out|xvg|xy|tsv|tab|colvar)$/.test(lower) ||
      /^(colvar|oszicar|outcar|hills|log.lammps)/i.test(lower)) return "data";
}

export function isAutoDataBatch(files: FileSource[]) {
  return files.length>0 && files.every(file=>
    /\.(?:csv|tsv|xlsx?|ods|xvg|dat|spa|jdx|mgf|mzml|msp|xyz|cif|mol|cube|cub|fchk)$/i.test(file.path) ||
    /(?:[hu]plc|液相色谱|色谱批次).*\.(?:rar|7z|zip)$/i.test(fileName(file)));
}

export async function headerText(file: FileSource) {
  if (!/\.(?:csv|tsv|txt|dat|xy|asc)$/i.test(file.path)) return "";
  const bytes = "bytes" in file ? file.bytes.subarray(0,5600)
    : new Uint8Array(await file.blob.slice(0,5600).arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  return text.includes("\uFFFD") ? new TextDecoder("gb18030").decode(bytes) : text;
}

export async function identifyUploads(batch: ConversationFiles, prompt: string, signal: AbortSignal) {
  const output: {file:FileSource;kind:FileKind}[] = [];
  const archive = batch.uploads.some(f=>/\.(?:rar|zip|7z)$/i.test(f.path));
  const useBatch = archive && batch.uploads.every(f=>/\.(?:rar|zip|7z|pdf|xlsx?|csv|png)$/i.test(f.path));
  const trajectory = batch.uploads.some(file=>/\.(?:dcd|dump|lammpstrj|arc)$/i.test(file.path));
  for (const file of batch.uploads) {
    signal.throwIfAborted();
    const name = fileName(file);
    if (!byteLength(file)) throw Error("「"+name+"」是空文件。");
    const topology = trajectory && /\.(?:psf|pdb|ent|xyz|gro|mol2|data|lammps-data|lmpdata)$/i.test(name);
    let kind = batch.mode==="auto" ? (useBatch ? "hplc" : topology ? "molecule" : inferFileKind(name,await headerText(file),prompt)) : batch.mode;
    signal.throwIfAborted();
    if (batch.mode==="auto" && kind==="document" && /\.pdf$/i.test(name)) {
      const { extractPdfBytes }=await import("../ai/paperAI");
      const preview=await extractPdfBytes((await asBytes(file,signal)).bytes,5600,signal,undefined,2).catch(()=>undefined);
      signal.throwIfAborted();
      if (preview && looksLikePeaks(preview.text)) kind="hplc";
    }
    if (batch.mode==="auto" && kind==="data" && /\.xlsx?$/i.test(name)) {
      const {workbookSheets}=await import("./dataActions");
      const [sheet]=await workbookSheets(await asBytes(file,signal));
      kind=inferFileKind(name, sheet?.rows.slice(0,10).map(r=>r.join(" ")).join("\n") ?? "",prompt);
    }
    if (!kind) throw Error("无法识别「"+name+"」。请检查文件格式，或在附件菜单中选择对应的技能。");
    output.push({file,kind});
  }
  if (output.some(item=>item.kind==="hplc") && !output.every(item=>item.kind==="hplc")) {
    throw Error("检测到 HPLC 和其他资料。请分两次发送，避免把普通表格或论文混入色谱批次。");
  }
  if (output.some(item=>item.kind==="draw") && output.length>1) throw Error("请每次发送一份 CDX 或 CDXML 图稿。");
  return output;
}

/** Require a rectangular spreadsheet block, not a list of numbers in prose. */
export function pastedTable(input:string):{files:ConversationFiles;prompt:string}|undefined {
  if(!input.includes("\n") || input.startsWith("/")) return;
  const lines=input.trim().split(/\r?\n/);
  const numeric=/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;
  for(const delimiter of ["\t",",","，"]){
    const start=lines.findIndex(line=>line.includes(delimiter));
    if(start<0 || start>2 || lines.length-start<3) continue;
    const width=lines[start].split(delimiter).length;
    let end=start+1;
    while(end<lines.length){
      const parts=lines[end].split(delimiter);
      if(parts.length!==width || !parts.some(p=>numeric.test(p.trim()))) break;
      end++;
    }
    if(end-start<3 || lines.length-end>1 || end<lines.length && lines[end].includes(delimiter))continue;
    const values=lines.slice(start,end).join("\n");
    const body=delimiter==="，" ? values.replaceAll("，",",") : values;
    const prompt=[...lines.slice(0,start),...lines.slice(end)].join("\n").trim();
    return {files:{mode:"auto",uploads:[{path:delimiter==="\t"?"粘贴数据.tsv":"粘贴数据.csv",bytes:new TextEncoder().encode(body)}]},prompt};
  }
}
