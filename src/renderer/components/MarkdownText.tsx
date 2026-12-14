import { useEffect, useRef, useState, type ReactNode } from "react";
import { parsePageCitationsInText } from "../pdf/pdfReaderUtils";
import "../pdf/PdfReader.css";

type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "code"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "rule" };

export interface MarkdownTextProps {
  text: string;
  className?: string;
  onPageCitationClick?: (pageNumber: number) => void;
}

/** Safe, deliberately small Markdown renderer for generated analysis text. */
export function MarkdownText({
  text,
  className,
  onPageCitationClick,
}: MarkdownTextProps) {
  const blocks = parseMarkdownBlocks(text);
  const rootClassName = ["markdown-text", className].filter(Boolean).join(" ");

  return (
    <div className={rootClassName}>
      {blocks.map((block, index) => {
        const key = `${block.type}-${index}`;
        if (block.type === "heading") {
          const content = renderInline(block.text, key, onPageCitationClick);
          if (block.level === 1) return <h2 key={key}>{content}</h2>;
          if (block.level === 2) return <h3 key={key}>{content}</h3>;
          return <h4 key={key}>{content}</h4>;
        }
        if (block.type === "paragraph") {
          return <p key={key}>{renderInline(block.text, key, onPageCitationClick)}</p>;
        }
        if (block.type === "quote") {
          return (
            <blockquote key={key}>
              {renderInline(block.text, key, onPageCitationClick)}
            </blockquote>
          );
        }
        if (block.type === "code") return <CodeBlock key={key} text={block.text} />;
        if (block.type === "rule") return <hr key={key} />;
        if (block.type === "table") return (
          <div className="markdown-table-scroll" key={key}>
            <table>
              <thead><tr>{block.headers.map((item, column) => (
                <th key={column} scope="col">{renderInline(item, key + "-header-" + column, onPageCitationClick)}</th>
              ))}</tr></thead>
              <tbody>{block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>{row.map((item, column) => (
                  <td key={column}>{renderInline(item, key + "-" + rowIndex + "-" + column, onPageCitationClick)}</td>
                ))}</tr>
              ))}</tbody>
            </table>
          </div>
        );

        const items = block.items.map((item, itemIndex) => (
          <li key={`${key}-${itemIndex}`}>
            {renderInline(item, `${key}-${itemIndex}`, onPageCitationClick)}
          </li>
        ));
        return block.ordered ? <ol key={key}>{items}</ol> : <ul key={key}>{items}</ul>;
      })}
    </div>
  );
}

function CodeBlock({ text }: { text: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    let result: "done" | "failed" = "done";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      result = "failed";
    }
    setCopied(result);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied("idle"), 1600);
  };
  return (
    <div className="markdown-code-block" style={{ position: "relative" }}>
      <button type="button" className="markdown-code-copy" onClick={() => void copy()}
        aria-label="复制代码" title="复制代码"
        style={{ position: "absolute", top: 6, right: 6, zIndex: 1, padding: "2px 8px", fontSize: 12, cursor: "pointer",
          borderRadius: 6, border: "1px solid currentColor", background: "rgba(127,127,127,0.18)", color: "inherit" }}>
        {copied === "done" ? "已复制" : copied === "failed" ? "复制失败" : "复制"}
      </button>
      <pre><code>{text}</code></pre>
    </div>
  );
}

function tableCells(line: string | undefined): string[] {
  const match = line?.trim().match(/^\|(.+)\|$/);
  return match ? match[1].split("|").map((part) => part.trim()) : [];
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | undefined;
  let codeLines: string[] | undefined;

  const flushParagraph = () => {
    const text = paragraph.join(" ").trim();
    if (text) blocks.push({ type: "paragraph", text });
    paragraph.length = 0;
  };
  const flushList = () => {
    if (list?.items.length) blocks.push({ type: "list", ...list });
    list = undefined;
  };

  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const sourceLine = lines[index];
    const line = sourceLine.trimEnd();
    if (line.trimStart().startsWith("```")) {
      flushParagraph();
      flushList();
      if (codeLines) {
        blocks.push({ type: "code", text: codeLines.join("\n") });
        codeLines = undefined;
      } else codeLines = [];
      continue;
    }
    if (codeLines) {
      codeLines.push(sourceLine);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    const headers = tableCells(line);
    const separator = headers.length >= 2 ? tableCells(lines[index + 1]) : [];
    if (separator.length === headers.length && headers.length >= 2 && separator.every((cell) => /^:?-{3,}:?$/.test(cell))) {
      flushParagraph();
      flushList();
      const rows: string[][] = [];
      index++;
      for (let row = tableCells(lines[index + 1]); row.length === headers.length; row = tableCells(lines[index + 1])) {
        rows.push(row);
        index++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(line.trimStart());
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      continue;
    }
    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushParagraph();
      flushList();
      blocks.push({ type: "rule" });
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      flushList();
      blocks.push({ type: "quote", text: quote[1].trim() });
      continue;
    }
    const unordered = /^\s*[-+*]\s+(.+)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    const listMatch = unordered ?? ordered;
    if (listMatch) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      list.items.push(listMatch[1].trim());
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }

  if (codeLines) blocks.push({ type: "code", text: codeLines.join("\n") });
  flushParagraph();
  flushList();
  return blocks;
}

function formatPageCitationPillLabel(raw: string, pageNumber: number): string {
  const rangeMatch = /[-–—~～]\s*(\d+)/u.exec(raw);
  if (rangeMatch) {
    const endPage = Number.parseInt(rangeMatch[1], 10);
    if (Number.isSafeInteger(endPage) && endPage > pageNumber) {
      return `[p.${pageNumber}-${endPage}]`;
    }
  }
  return `[p.${pageNumber}]`;
}

export function renderTextWithPageCitations(
  text: string,
  keyPrefix: string,
  onPageCitationClick?: (pageNumber: number) => void,
): ReactNode {
  if (!onPageCitationClick || !text) {
    return text;
  }

  const citations = parsePageCitationsInText(text);
  if (citations.length === 0) {
    return text;
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  citations.forEach((citation, index) => {
    if (citation.start > cursor) {
      nodes.push(text.slice(cursor, citation.start));
    }
    const page = citation.pageNumber;
    nodes.push(
      <button
        key={`${keyPrefix}-cite-${index}`}
        type="button"
        className="markdown-page-cite"
        onClick={(event) => {
          event.stopPropagation();
          onPageCitationClick(page);
        }}
        title={"跳转至论文第 " + page + " 页"}
      >
        {formatPageCitationPillLabel(citation.raw, page)}
      </button>,
    );
    cursor = citation.end;
  });
  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function appendTextOrCitations(
  target: ReactNode[],
  segment: string,
  keyPrefix: string,
  onPageCitationClick?: (pageNumber: number) => void,
): void {
  if (!onPageCitationClick) {
    target.push(segment);
    return;
  }
  const rendered = renderTextWithPageCitations(segment, keyPrefix, onPageCitationClick);
  if (Array.isArray(rendered)) {
    target.push(...rendered);
  } else {
    target.push(rendered);
  }
}

function renderInline(
  text: string,
  keyPrefix: string,
  onPageCitationClick?: (pageNumber: number) => void,
): ReactNode[] {
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*([^*\n]+)\*)/g;
  const result: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let index = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) {
      appendTextOrCitations(
        result,
        text.slice(cursor, match.index),
        `${keyPrefix}-seg-${index}`,
        onPageCitationClick,
      );
    }
    const key = `${keyPrefix}-inline-${index}`;
    if (match[2]) {
      result.push(
        <strong key={key}>
          {onPageCitationClick
            ? renderTextWithPageCitations(match[2], `${key}-strong`, onPageCitationClick)
            : match[2]}
        </strong>,
      );
    } else if (match[3]) {
      result.push(<code key={key}>{match[3]}</code>);
    } else if (match[4] && match[5]) {
      result.push(<a key={key} href={match[5]} target="_blank" rel="noreferrer noopener">{match[4]}</a>);
    } else if (match[6]) {
      result.push(
        <em key={key}>
          {onPageCitationClick
            ? renderTextWithPageCitations(match[6], `${key}-em`, onPageCitationClick)
            : match[6]}
        </em>,
      );
    }
    cursor = pattern.lastIndex;
    index += 1;
  }
  if (cursor < text.length) {
    appendTextOrCitations(
      result,
      text.slice(cursor),
      `${keyPrefix}-tail`,
      onPageCitationClick,
    );
  }
  return result;
}
