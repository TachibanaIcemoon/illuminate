import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper } from "../../shared/models";
import { maxOcrBytes, maxOcrPages, ocrLanguages, type OcrLanguage } from "../../shared/ocr";
import { knownKeys } from "../ai/toolContracts";
import { listDocuments } from "../workbench/persistence";
import { extractDocx } from "./docx";
import type { ConversationContext, ResearchToolCall } from "./types";

type DocumentSkill = "docx" | "ocr";

export function documentSkillCall(skill: DocumentSkill, topic: string): ResearchToolCall {
  const [rawPath, ...flags] = (" " + topic.trim()).split(/\s+(?=--[a-z])/i);
  const path = rawPath.trim().replace(/^@?"([^"]+)"$/, "$1");
  const args: Record<string, unknown> = path ? { path } : {};
  for (const flag of flags) {
    const pageRange = /^--pages\s+(\d+)(?:-(\d+))?\s*$/.exec(flag);
    const language = /^--lang\s+(chi_sim\+eng|chi_sim|eng)\s*$/.exec(flag);
    const offset = /^--offset\s+(\d+)\s*$/.exec(flag);
    if (skill === "ocr" && pageRange) {
      args.from = Number(pageRange[1]);
      args.to = Number(pageRange[2] ?? pageRange[1]);
    } else if (skill === "ocr" && language) {
      args.language = language[1];
    } else if (skill === "docx" && offset) {
      args.offset = Number(offset[1]);
    } else {
      throw new Error(skill === "ocr" ? "OCR 参数示例为 --pages 1-3 --lang chi_sim+eng。" : "DOCX 参数示例为 --offset 20000。");
    }
  }
  return { action: "tool", tool: skill === "docx" ? "read_docx" : "ocr_scan", arguments: args };
}

interface DocumentOptions {
  api: IlluminateAPI;
  projectID: string;
  context?: ConversationContext;
  papers?: readonly Paper[];
  signal: AbortSignal;
}

async function resolveDocument(
  options: DocumentOptions, path: unknown, paperID: unknown, ocr: boolean,
): Promise<{ path: string; name: string; bytes: Uint8Array }> {
  const { api, projectID, context, papers, signal } = options;
  if (path !== undefined && paperID !== undefined) throw new Error("请选择一个扫描来源。");
  if (path !== undefined) {
    if (typeof path !== "string" || !path.trim() || path.length > 1024) throw new Error("项目文件路径无效。");
    if (!api.projectFiles) throw new Error("当前程序无法读取项目文件。");
    const file = await api.projectFiles.read(projectID, path.trim());
    signal.throwIfAborted();
    return file;
  }
  if (ocr && (paperID !== undefined || context?.kind === "paper")) {
    const id = paperID ?? context?.sourceID;
    const paper = papers?.find((paper) => paper.id === id);
    if (!paper) throw new Error("找不到指定的本地 PDF 论文。");
    const bytes = await api.pdf.read(paper.id);
    signal.throwIfAborted();
    return { path: paper.title, name: paper.filename, bytes };
  }
  if (context?.kind === "file" && context.namespace === "files") {
    const record = (await listDocuments<{ id: string; filename: string; relativePath?: string; blob?: Blob }>(
      "files", projectID,
    )).find((file) => file.id === context.sourceID);
    signal.throwIfAborted();
    if (record?.blob instanceof Blob) {
      if (record.blob.size > maxOcrBytes) throw new Error("文档超过 64 MB，请拆分后读取。");
      return { path: record.relativePath ?? record.filename, name: record.filename, bytes: new Uint8Array(await record.blob.arrayBuffer()) };
    }
    throw new Error("绑定的文件已移除，请重新选择资料。");
  }
  throw new Error(ocr ? "请在资料中选择 PDF 或扫描图片，或输入 /ocr Sources/扫描件.pdf --pages 1-3。"
    : "请在资料中选择 DOCX，或输入 /docx Sources/文档.docx。");
}

const inline = (text: string) => text.replace(/[\r\n]+/g, " ").trim();

export async function runDocumentTool(call: ResearchToolCall, options: DocumentOptions): Promise<string> {
  const { api, signal } = options;
  const args = call.arguments;
  const ocr = call.tool === "ocr_scan";
  knownKeys(args, ocr ? ["path", "paperId", "from", "to", "language"] : ["path", "offset", "limit"]);
  const file = await resolveDocument(options, args.path, args.paperId, ocr);
  signal.throwIfAborted();
  if (!file.bytes.byteLength || file.bytes.byteLength > maxOcrBytes) throw new Error("文档为空或超过 64 MB。");
  if (!ocr) {
    if (!/\.docx$/i.test(file.name)) throw new Error("DOCX 读取要求 .docx 文件。");
    const offset = args.offset ?? 0;
    const limit = args.limit ?? 20_000;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 ||
        typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 20_000) {
      throw new Error("正文分页范围无效，每次最多读取 20,000 个字符。");
    }
    const { title, text } = await extractDocx(file.bytes);
    signal.throwIfAborted();
    if (offset >= text.length) throw new Error("正文偏移超出实际文本范围。");
    const next = Math.min(offset + limit, text.length);
    return [
      "### DOCX 正文",
      "来源 " + inline(file.path) + (title ? " · " + inline(title) : ""),
      "",
      text.slice(offset, next),
      ...(next < text.length ? ["", `已读到正文第 ${next} 个字符，共 ${text.length} 个。使用 --offset ${next} 继续。`] : []),
    ].join("\n");
  }

  const pdf = /\.pdf$/i.test(file.name);
  if (!pdf && !/\.(png|jpe?g)$/i.test(file.name)) throw new Error("OCR 支持 PDF、PNG 和 JPEG 扫描件。");
  if (!api.ocr) throw new Error("当前桌面程序尚未加载扫描件识别。");
  const from = args.from ?? 1;
  const to = args.to;
  const language = args.language ?? "chi_sim+eng";
  if (typeof from !== "number" || !Number.isInteger(from) || from < 1 ||
      (to !== undefined && (typeof to !== "number" || !Number.isInteger(to) || to < from || to - from >= maxOcrPages)) ||
      typeof language !== "string" || !ocrLanguages.includes(language as OcrLanguage)) {
    throw new Error("OCR 页码或语言无效。每次最多识别 6 页。");
  }
  const jobID = crypto.randomUUID();
  const cancel = () => { void api.ocr?.cancel(jobID).catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const result = await api.ocr.recognize({ jobID, bytes: file.bytes, kind: pdf ? "pdf" : "image", from, to, language: language as OcrLanguage });
    signal.throwIfAborted();
    const last = result.pages.at(-1)?.page ?? from - 1;
    return [
      "### 扫描件 OCR",
      "来源 " + inline(file.path) + " · 共 " + result.pageCount + " 页",
      "",
      ...result.pages.map(({ page, text, confidence }) => `#### 第 ${page} 页` +
        (confidence === null ? "" : ` · 置信度 ${Math.round(confidence)}%`) + "\n\n" + (text || "该页未识别出文字。")),
      ...(result.truncated ? ["", "识别文本达到显示上限，可逐页读取。"] : []),
      ...(last < result.pageCount ? ["", `使用 --pages ${last + 1}-${Math.min(last + 3, result.pageCount)} 继续识别。`] : []),
    ].join("\n\n");
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
