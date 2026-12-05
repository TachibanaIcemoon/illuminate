import { createCanvas } from "@napi-rs/canvas";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";

function zip(files) {
  const localEntries = [];
  const centralEntries = [];
  let offset = 0;
  for (const [name, xml] of Object.entries(files)) {
    const bytes = Buffer.from(xml);
    const compressed = deflateRawSync(bytes);
    const label = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(label.length, 26);
    localEntries.push(local, label, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4, 28);
    central.writeUInt32LE(offset, 42);
    centralEntries.push(central, label);
    offset += local.length + label.length + compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralEntries.reduce((total, entry) => total + entry.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localEntries, ...centralEntries, end]);
}

function scan(line, font) {
  const canvas = createCanvas(960, 260);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#111";
  ctx.font = font;
  ctx.fillText(line, 52, 155);
  return canvas.toBuffer("image/png");
}

export async function writeDialogueSkillFixtures(directory) {
  await mkdir(directory, { recursive: true });
  const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const paragraph = (text) => "<w:p><w:r><w:t>" + text + "</w:t></w:r></w:p>";
  const cell = (text) => "<w:tc>" + paragraph(text) + "</w:tc>";
  const docx = zip({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="main" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="core" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    "docProps/core.xml": '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>中文科研记录</dc:title></cp:coreProperties>',
    "word/document.xml": '<w:document xmlns:w="' + word + '"><w:body>' +
      '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>实验方法章节</w:t></w:r></w:p>' +
      paragraph("正文读取标记 RDL-472。") + "<w:tbl><w:tr>" + cell("样品") + cell("读数") + "</w:tr><w:tr>" +
      cell("样品甲") + cell("42.75") + "</w:tr></w:tbl></w:body></w:document>",
  });
  const pdf = await PDFDocument.create();
  for (const line of ["OMIT FIRST PAGE", "SCAN PAGE TWO 731"]) {
    const image = await pdf.embedPng(scan(line, "bold 72px Arial"));
    const page = pdf.addPage([480, 130]);
    page.drawImage(image, { x: 0, y: 0, width: 480, height: 130 });
  }
  await Promise.all([
    writeFile(join(directory, "技能验收.docx"), docx),
    writeFile(join(directory, "扫描报告.pdf"), await pdf.save()),
    writeFile(join(directory, "中文扫描.png"), scan("实验样品登记", 'bold 84px "Microsoft YaHei"')),
  ]);
}
