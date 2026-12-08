import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installXMLDOM } from "../chemistry/testDOM";
import { crc32 } from "../scientific/archive";
import { extractDocx } from "./docx";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const encoder = new TextEncoder();

/** Builds a minimal, uncompressed (stored) ZIP archive so no compression library is needed. */
function zip(files: Record<string, string>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc32(data), true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const entry = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(entry.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc32(data), true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    entry.set(nameBytes, 46);
    chunks.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const directorySize = central.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  const parts = [...chunks, ...central, end];
  const output = new Uint8Array(parts.reduce((sum, item) => sum + item.length, 0));
  let position = 0;
  for (const part of parts) { output.set(part, position); position += part.length; }
  return output;
}

const rels = (target = "word/document.xml", extra = "") =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/>${extra}</Relationships>`;

const document = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}" xmlns:mc="${MC}"><w:body>${body}</w:body></w:document>`;

const docx = (body: string, extra: Record<string, string> = {}) =>
  zip({ "_rels/.rels": rels(), "word/document.xml": document(body), ...extra });

const p = (text: string, properties = "") =>
  `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (content: string) => `<w:tc>${content}</w:tc>`;
const row = (...cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("extractDocx", () => {
  beforeEach(installXMLDOM);
  afterEach(() => vi.unstubAllGlobals());

  it("extracts paragraphs separated by blank lines, with tabs and line breaks", async () => {
    const body = p("第一段") +
      `<w:p><w:r><w:t>左</w:t><w:tab/><w:t>右</w:t><w:br/><w:t>下一行</w:t></w:r></w:p>` +
      p("   ") + p("末段");
    const { text, title } = await extractDocx(docx(body));
    expect(text).toBe("第一段\n\n左\t右\n下一行\n\n末段");
    expect(title).toBeUndefined();
  });

  it("maps Heading/标题 paragraph styles and outline levels to Markdown headings", async () => {
    const styles = `<?xml version="1.0"?><w:styles xmlns:w="${W}">` +
      `<w:style w:type="paragraph" w:styleId="Custom3"><w:name w:val="heading 3"/></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Outlined"><w:name w:val="Chapter"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>` +
      `</w:styles>`;
    const body =
      p("总标题", `<w:pStyle w:val="Heading1"/>`) +
      p("中文二级", `<w:pStyle w:val="标题2"/>`) +
      p("自定义三级", `<w:pStyle w:val="Custom3"/>`) +
      p("样式大纲", `<w:pStyle w:val="Outlined"/>`) +
      p("段落大纲", `<w:outlineLvl w:val="3"/>`) +
      p("普通正文", `<w:pStyle w:val="Normal"/>`);
    const { text } = await extractDocx(docx(body, { "word/styles.xml": styles }));
    expect(text.split("\n\n")).toEqual([
      "# 总标题", "## 中文二级", "### 自定义三级", "# 样式大纲", "#### 段落大纲", "普通正文",
    ]);
  });

  it("renders tables as Markdown, padding ragged rows and escaping pipes", async () => {
    const table = `<w:tbl>` +
      row(cell(p("名称")), cell(p("得率")), cell(p("备注"))) +
      row(cell(p("A|B") + p("第二段")), cell(p("85%"))) +
      `</w:tbl>`;
    const { text } = await extractDocx(docx(p("前文") + table + p("后文")));
    expect(text).toBe(["前文", "| 名称 | 得率 | 备注 |\n| --- | --- | --- |\n| A｜B 第二段 | 85% |  |", "后文"].join("\n\n"));
  });

  it("keeps content wrapped in block-level <w:sdtContent> controls", async () => {
    const body = p("控件前") +
      `<w:sdt><w:sdtPr/><w:sdtContent>${p("控件内标题", `<w:pStyle w:val="Heading2"/>`)}${p("控件内正文")}</w:sdtContent></w:sdt>` +
      p("控件后");
    const { text } = await extractDocx(docx(body));
    expect(text.split("\n\n")).toEqual(["控件前", "## 控件内标题", "控件内正文", "控件后"]);
  });

  it("reads paragraphs inside <w:sdtContent> within table cells", async () => {
    const table = `<w:tbl>` +
      row(cell(p("条件")), cell(p("结果"))) +
      row(cell(`<w:sdt><w:sdtContent>${p("温度")}</w:sdtContent></w:sdt>`), cell(`<w:sdt><w:sdtContent>${p("25 °C")}</w:sdtContent></w:sdt>`)) +
      `</w:tbl>`;
    const { text } = await extractDocx(docx(table));
    expect(text).toBe("| 条件 | 结果 |\n| --- | --- |\n| 温度 | 25 °C |");
  });

  it("does not duplicate shapes or text boxes stored as <mc:AlternateContent> Choice + Fallback", async () => {
    const box = (label: string) => `<w:pict><w:txbxContent><w:p><w:r><w:t>${label}</w:t></w:r></w:p></w:txbxContent></w:pict>`;
    const body = `<w:p><w:r><w:t>图前 </w:t></w:r>` +
      `<mc:AlternateContent><mc:Choice Requires="wps"><w:drawing>${box("文本框内容")}</w:drawing></mc:Choice>` +
      `<mc:Fallback>${box("文本框内容")}</mc:Fallback></mc:AlternateContent>` +
      `<w:r><w:t> 图后</w:t></w:r></w:p>`;
    const { text } = await extractDocx(docx(body));
    expect(count(text, "文本框内容")).toBe(1);
    expect(text).toContain("图前");
    expect(text).toContain("图后");
  });

  it("excludes tracked deletions but keeps tracked insertions", async () => {
    const body = `<w:p><w:r><w:t>保留 </w:t></w:r>` +
      `<w:del w:id="1" w:author="a"><w:r><w:delText>已删除文字</w:delText></w:r></w:del>` +
      `<w:del w:id="2" w:author="a"><w:r><w:t>被删但标成 t 的文字</w:t></w:r></w:del>` +
      `<w:ins w:id="3" w:author="a"><w:r><w:t>新增文字</w:t></w:r></w:ins></w:p>`;
    const { text } = await extractDocx(docx(body));
    expect(text).not.toContain("已删除文字");
    expect(text).not.toContain("被删但标成 t 的文字");
    expect(text).toContain("保留");
    expect(text).toContain("新增文字");
  });

  it("reads the title from docProps/core.xml and caps it at 280 characters", async () => {
    const core = (title: string) => `<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title> ${title} </dc:title></cp:coreProperties>`;
    expect((await extractDocx(docx(p("正文"), { "docProps/core.xml": core("苯甲酮光反应") }))).title).toBe("苯甲酮光反应");
    expect((await extractDocx(docx(p("正文"), { "docProps/core.xml": core("长".repeat(400)) }))).title).toHaveLength(280);
  });

  it("follows the officeDocument relationship and ignores external targets", async () => {
    const custom = zip({ "_rels/.rels": rels("/word/main.xml"), "word/main.xml": document(p("自定义主文档")) });
    expect((await extractDocx(custom)).text).toBe("自定义主文档");

    const external = zip({
      "_rels/.rels": rels("https://example.com/evil.xml").replace("Target=\"https", "TargetMode=\"External\" Target=\"https"),
      "word/document.xml": document(p("默认主文档")),
    });
    expect((await extractDocx(external)).text).toBe("默认主文档");
  });

  it("rejects archives that are not ZIP/DOCX packages", async () => {
    await expect(extractDocx(new Uint8Array(0))).rejects.toThrow("ZIP");
    await expect(extractDocx(encoder.encode("这不是一个 docx 文件，只是普通文本。".repeat(5)))).rejects.toThrow("ZIP");
    await expect(extractDocx(new Uint8Array(64).fill(7))).rejects.toThrow("ZIP");
  });

  it("rejects a truncated archive and a corrupted member checksum", async () => {
    const good = docx(p("正文"));
    await expect(extractDocx(good.slice(0, good.length - 30))).rejects.toThrow();
    const corrupted = good.slice();
    const marker = encoder.encode("正文");
    const at = corrupted.findIndex((_, i) => marker.every((byte, k) => corrupted[i + k] === byte));
    corrupted[at + 2] ^= 0xff;
    await expect(extractDocx(corrupted)).rejects.toThrow("校验失败");
  });

  it("rejects packages without a Word body or without readable text", async () => {
    await expect(extractDocx(zip({ "_rels/.rels": rels(), "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="${W}"/>` })))
      .rejects.toThrow("缺少有效的 Word 正文");
    await expect(extractDocx(zip({ "_rels/.rels": rels() }))).rejects.toThrow("缺少有效的 Word 正文");
    await expect(extractDocx(docx(p("   ") + `<w:p/>`))).rejects.toThrow("未包含可读取文字");
  });

  it("refuses XML with DOCTYPE/entities (XXE hardening)", async () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE d [<!ENTITY x "boom">]><w:document xmlns:w="${W}"><w:body>${p("&x;")}</w:body></w:document>`;
    await expect(extractDocx(zip({ "_rels/.rels": rels(), "word/document.xml": xml }))).rejects.toThrow("文档类型或外部实体");
  });
});
