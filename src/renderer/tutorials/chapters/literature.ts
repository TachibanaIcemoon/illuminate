import type { Chapter } from "../lessons";

export const literature: Chapter = {
  title: "文献检索 · Literature",
  icon: "search",
  lessons: [
    {id:"deep-research",command:"/deepresearch",title:"深度调研",entry:"工具箱 → 深度调研",
     intro:"围绕一个问题调查不同解释，独立保存调研报告。普通检索与六角色调研仍保留各自的入口。",
     steps:["输入问题，选择论文、网页或综合范围，再选择调研轮数。","按需附加本项目的论文，确认后开始。可在调研过程中查看补查方向或暂停。",
       "点击报告中的来源编号，对照原文片段核实结论，可导出 Word、Excel 或 Markdown。"],
     example:"/deepresearch 小样本条件下，图神经网络的表现受哪些因素影响？",
     result:"在同一项目的历史记录中可以重开报告或继续暂停的调研。"},

    {id:"search",image:"lit-search",title:"按篇数检索文献",entry:"工具箱 → 文献检索",command:"/literature",
      intro:"在对话或文献检索中输入主题。默认查 12 篇，指定篇数后按目标去重补查。",
      steps:["输入主题、关键词或 DOI。","按需填写篇数，也可以直接写在检索词中。","点击论文标题访问原站。用「导出 RIS」将题录导入 Zotero。"],
      example:"找二十篇关于机器学习的论文。",result:"查到多少列出多少。检索不足时会显示实际数量。",keywords:"论文 RIS Zotero DOI 题录 网页"},
    {id:"campus-account",image:"campus-account",title:"登录学校 WebVPN",entry:"设置 → WebVPN",
      intro:"学校认证只在学校网页进行。",steps:["选择学校入口或填写学校 WebVPN 地址。","点击「登录 WebVPN」。复旦用户选择左侧统一认证。",
        "完成网页验证并进入学校资源页，点击「完成登录，返回 illuminate」。","点击论文标题进入原站，按网站提示自行下载。"],
      result:"在本次运行中复用学校会话。认证过期时请重新登录。",tip:"请勿将密码或验证码发到对话里。"},
    {id:"campus-access",title:"在出版商网站保存论文",entry:"文献检索 → 论文标题",intro:"论文下载由你在原站操作。",
      steps:["点击文献标题。","如果学校门户未能跳转，可复制论文链接到学校的快速跳转栏。","在出版商网站保存 PDF，再拖入论文阅读器。"],
      result:"本地阅读、标注与对照仍然可用。"},
    {id:"full-text",title:"查找原文片段",entry:"文献检索 → 原文片段",intro:"在公开页面或可读 PDF 中查找关键词。",
      steps:["输入主题。","点击检索。","核对片段标签和原始论文。"],result:"拿不到正文时标出摘要或题名。"},
    {id:"citations",image:"lit-citations",title:"追踪参考文献与施引论文",entry:"文献检索 → 引文追踪",intro:"从一篇论文延伸阅读。",
      steps:["选择结果下的追踪引文。","核对目标 DOI。","查看双向引用网络。"],result:"仅展示可获取的引文记录。"},
  ]
};
