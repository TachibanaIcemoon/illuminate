import { decodeText, parseXML, readZip, xmlElements } from "../scientific/archive";

function children(element: Element, name: string): Element[] {
  return Array.from(element.children).filter((child) => child.localName === name);
}

function val(element: Element | undefined, name = "val"): string | undefined {
  return element?.getAttributeNS(element.namespaceURI, name) ?? undefined;
}

/** Text inside `<mc:Fallback>` duplicates `<mc:Choice>`; tracked deletions are not document text. */
const IGNORED_CONTAINERS = new Set(["Fallback", "del", "moveFrom"]);

function ignored(item: Element, root: Element): boolean {
  for (let parent = item.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (IGNORED_CONTAINERS.has(parent.localName)) return true;
  }
  return false;
}

/** Collects direct `name` children, descending through content controls (`w:sdtContent`). */
function collect(parent: Element, name: string): Element[] {
  return Array.from(parent.children).flatMap((child) => {
    if (child.localName === name) return [child];
    if (child.localName === "sdt") {
      const content = children(child, "sdtContent")[0];
      return content ? collect(content, name) : [];
    }
    return [];
  });
}

function paragraphText(paragraph: Element): string {
  return Array.from(paragraph.getElementsByTagName("*")).map((item) => {
    if (ignored(item, paragraph)) return "";
    if (item.localName === "t") return item.textContent ?? "";
    if (item.localName === "tab") return "\t";
    if (item.localName === "br" || item.localName === "cr") return "\n";
    return "";
  }).join("").trim();
}

function outline(element: Element | undefined): number | undefined {
  const value = val(element && children(element, "outlineLvl")[0]);
  return value && /^[0-5]$/.test(value) ? Number(value) + 1 : undefined;
}

function headingStyles(styles: Document | undefined): Map<string, number> {
  const result = new Map<string, number>();
  for (const style of styles ? xmlElements(styles, "style") : []) {
    const styleID = val(style, "styleId");
    const name = val(children(style, "name")[0]) ?? styleID ?? "";
    const heading = /^(?:heading|标题)\s*([1-6])$/i.exec(name);
    const level = outline(children(style, "pPr")[0]) ?? (heading ? Number(heading[1]) : undefined);
    if (styleID && level) result.set(styleID, level);
  }
  return result;
}

function tableText(table: Element): string {
  const rows = collect(table, "tr").map((row) => collect(row, "tc").map((cell) =>
    collect(cell, "p").map(paragraphText).filter(Boolean).join(" ").replace(/\s+/g, " ").replace(/\|/g, "｜"),
  )).filter((row) => row.length);
  if (!rows.length) return "";
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const line = (row: string[]) => "| " + Array.from({ length: width }, (_, i) => row[i] ?? "").join(" | ") + " |";
  return [line(rows[0]), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n");
}

function bodyText(body: Element, styles: Map<string, number>): string[] {
  return Array.from(body.children).flatMap((block) => {
    if (block.localName === "p") {
      const text = paragraphText(block);
      if (!text) return [];
      const properties = children(block, "pPr")[0];
      const style = properties ? val(children(properties, "pStyle")[0]) ?? "" : "";
      const heading = /^(?:heading|标题)\s*([1-6])$/i.exec(style);
      const level = outline(properties) ?? styles.get(style) ?? (heading ? Number(heading[1]) : undefined);
      return [level ? "#".repeat(level) + " " + text : text];
    }
    if (block.localName === "tbl") return [tableText(block)];
    if (block.localName === "sdt") {
      const content = children(block, "sdtContent")[0];
      return content ? bodyText(content, styles) : [];
    }
    return [];
  });
}

/** Extracts the body, styles and metadata from an ordinary WordprocessingML package. */
export async function extractDocx(bytes: Uint8Array): Promise<{ title?: string; text: string }> {
  const members = await readZip(bytes);
  const read = (path: string) => {
    const bytes = members.get(path);
    return bytes && parseXML(decodeText(bytes));
  };
  const relations = read("_rels/.rels");
  const main = relations && xmlElements(relations, "Relationship").find((item) =>
    item.getAttribute("Type")?.endsWith("/officeDocument") && item.getAttribute("TargetMode") !== "External",
  );
  const path = main?.getAttribute("Target")?.replace(/^\//, "") || "word/document.xml";
  const document = /^[^:\\]+\.xml$/i.test(path) ? read(path) : undefined;
  const body = document && xmlElements(document, "body")[0];
  if (!body) throw new Error("DOCX 缺少有效的 Word 正文。");
  const directory = path.slice(0, path.lastIndexOf("/") + 1);
  const text = bodyText(body, headingStyles(read(directory + "styles.xml"))).filter(Boolean).join("\n\n");
  const metadata = read("docProps/core.xml");
  const title = metadata && xmlElements(metadata, "title")[0]?.textContent?.trim();
  if (!text.trim()) throw new Error("DOCX 正文未包含可读取文字。");
  return { ...(title ? { title: title.slice(0, 280) } : {}), text };
}
