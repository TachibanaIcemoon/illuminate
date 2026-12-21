import {describe,expect,it} from "vitest";
import {describeFailure} from "./feedback";

describe("de-identified feedback",()=>{
  it("outputs only fixed labels and the app version, even when the error embeds private data",()=>{
    const privateData="qa@example.invalid C:\\Users\\private-user\\project.csv Bearer sample-secret, prompt='private study'";
    expect(describeFailure("chat","tool","403 "+privateData,"0.21.0-alpha")).toBe(
      "illuminate · 0.21.0-alpha\n功能　研究对话\n阶段　调用工具\n错误类别　认证或权限");
    expect(describeFailure("task","draft",privateData,"DEV_"+privateData)).toBe(
      "illuminate · 未知\n功能　任务中心\n阶段　生成计划\n错误类别　其他");
  });
  it.each([["批次已更新","来源已变化"],["无法连接 AI 服务","连接问题"],["429","配额或频率"],
    ["ENOENT","来源缺失"],["API Key 未配置","配置缺失"],["格式无法识别","格式或解析"]])("maps %s to a local category",(text,expected)=>{
    expect(describeFailure("batch","revision",text)).toContain(expected);
  });
});
