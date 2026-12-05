import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { KnowledgeGraph } from "./KnowledgeGraph";

describe("KnowledgeGraph", () => {
  it("renders a useful empty state without attempting to construct WebGL", () => {
    const markup = renderToStaticMarkup(createElement(KnowledgeGraph, { concepts: [] }));
    expect(markup).toContain("暂无概念");
    expect(markup).toContain('data-theme="light"');
  });

  it("renders the integrated view controls and paper source contract", () => {
    const markup = renderToStaticMarkup(createElement(KnowledgeGraph, {
      concepts: [
        { name: "NMR", definition: "核磁共振", related_concepts: ["化学位移"] },
        { name: "化学位移", definition: "共振位置", related_concepts: ["NMR"] },
      ],
      selectedName: "NMR",
      sources: [
        { conceptName: "NMR", paperID: "paper-1", paperTitle: "谱学论文" },
        { conceptName: "NMR", paperID: "paper-2", paperTitle: "第二篇" },
        { conceptName: "NMR", paperID: "paper-3", paperTitle: "第三篇" },
        { conceptName: "NMR", paperID: "paper-4", paperTitle: "第四篇" },
      ],
      onOpenPaper: () => undefined,
    }));

    expect(markup).toContain("知识网络视图");
    expect(markup).toContain('aria-pressed="true">3D');
    expect(markup).toContain("来源论文");
    expect(markup).toContain("谱学论文");
    expect(markup).toContain("来源论文（4）");
    expect(markup).toContain("第四篇");
    expect(markup).toContain("导出 PNG");
  });

  it("states the 3D product limit for larger unions", () => {
    const concepts = Array.from({ length: 201 }, (_, index) => ({
      name: `Concept ${index}`,
      definition: "",
    }));
    const markup = renderToStaticMarkup(createElement(KnowledgeGraph, { concepts }));
    expect(markup).toContain("3D 最多显示 200");
  });
});
