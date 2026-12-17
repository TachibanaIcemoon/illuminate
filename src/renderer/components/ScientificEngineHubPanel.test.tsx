import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScientificEngineHubPanel } from "./ScientificEngineHubPanel";

describe("ScientificEngineHubPanel", () => {
  it("renders collapsed summary banner by default without keyboard kbd tags", () => {
    const html = renderToStaticMarkup(<ScientificEngineHubPanel />);
    expect(html).toContain("八大领域 128 项科研与文献确定性计算总控台");
    expect(html).toContain("run_scientific_suite_engine");
    expect(html).toContain("展开 128 引擎计算总控台");
    expect(html).not.toContain("<kbd");
  });

  it("renders all 8 domain tabs, featured presets, and 128 engine options when expanded", () => {
    const html = renderToStaticMarkup(
      <ScientificEngineHubPanel defaultExpanded defaultDomain="literature-intel" />,
    );
    expect(html).toContain("全部领域 (128)");
    expect(html).toContain("文献计量与出版合规 (16)");
    expect(html).toContain("反应动力学与反应器工程 (16)");
    expect(html).toContain("现代谱学与物理表征 (16)");
    expect(html).toContain("电化学与清洁能源 (16)");
    expect(html).toContain("化学信息学与合成工艺 (16)");
    expect(html).toContain("化学计量学与统计实验设计 (16)");
    expect(html).toContain("晶体学、高分子与功能材料 (16)");
    expect(html).toContain("化学生物学、安全与论文工程 (16)");
    expect(html).toContain("casRegistryValidator");
  });
});
