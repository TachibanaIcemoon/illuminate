import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScientificEngineHubPanel } from "./ScientificEngineHubPanel";

describe("ScientificEngineHubPanel (128-preset + NL recommender + DAG pipeline hub)", () => {
  it("renders collapsed summary banner by default without keyboard kbd tags", () => {
    const html = renderToStaticMarkup(<ScientificEngineHubPanel />);
    expect(html).toContain("八大领域 128 项科研与文献确定性计算总控台");
    expect(html).toContain("run_scientific_suite_engine");
    expect(html).toContain("展开 128 引擎计算总控台");
    expect(html).not.toContain("<kbd");
  });

  it("renders 8 domain tabs, smart form mode, NL recommender, DAG pipeline mode, and preloaded default preset when expanded", () => {
    const html = renderToStaticMarkup(
      <ScientificEngineHubPanel defaultExpanded defaultDomain="literature-intel" />,
    );
    expect(html).toContain("全部领域 (128)");
    expect(html).toContain("单引擎交互计算 (128 全预置)");
    expect(html).toContain("跨领域多步 DAG 管线");
    expect(html).toContain("智能表单参数");
    expect(html).toContain("Excel / Origin 表格粘贴导入");
    expect(html).toContain("casRegistryValidator");
    expect(html).toContain("已载入默认算例");
    expect(html).not.toContain("<kbd");
  });
});
