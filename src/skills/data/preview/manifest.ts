import type { SkillManifest } from "../../../shared/unified-skills/types";

export const previewManifest: SkillManifest = {
  id: "preview",
  name: "Preview",
  zhName: "文献阅读与资料库",
  description:
    "本地 PDF 与补充材料（SI）阅读批注、收藏夹、项目文献文件夹管理及多文献知识网络。",
  category: "data",
  route: "/preview",
  workspace: "library",
  defaultSubpage: "reader",
  icon: "library",
  version: "1.0.0",
  status: "ready",
  commands: ["/preview"],
  hiddenAliases: [
    {
      alias: "/lookup",
      targetSubpage: "lookup",
      note: "Shortcut /lookup route redirected to Preview -> Paper Lookup Workbench.",
    },
    {
      alias: "lookup",
      targetSubpage: "lookup",
      note: "Shortcut lookup id redirected to Preview -> Paper Lookup Workbench.",
    },
  ],
  children: [
    {
      id: "reader",
      label: "PDF 阅读器",
      zhLabel: "PDF 阅读器",
      route: "/preview/reader",
      icon: "document",
      description: "本地 PDF 与补充材料阅读批注、AI 导读与扫描件 OCR",
    },
    {
      id: "lookup",
      label: "论文查阅台",
      zhLabel: "论文查阅台",
      route: "/preview/lookup",
      icon: "search",
      description: "跨论文 PDF 全文页码检索、原文定量指标横向对比矩阵与标准引文格式化核查",
    },
    {
      id: "favorites",
      label: "收藏文献",
      zhLabel: "收藏文献",
      route: "/preview/favorites",
      icon: "star",
      description: "快速阅读与对比已收藏的重点文献",
    },
    {
      id: "knowledge-network",
      label: "知识网络",
      zhLabel: "知识网络",
      route: "/preview/knowledge-network",
      icon: "network",
      description: "跨文件夹构建多文献共享概念图谱与引用脉络网络",
    },
  ],
  capabilities: [
    "pdf-reader-annotations",
    "paper-favorites",
    "project-folder-binding",
    "knowledge-network-graph",
    "offline-ocr",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "总结当前论文的核心方法、关键数据与结论并标注页码",
    "提取当前论文中的实验条件、底物范围与产率指标",
    "列出所有文献文件夹及其与当前项目的关联情况",
    "读取并归纳当前知识网络中多篇文献的核心共享概念",
  ],
};
