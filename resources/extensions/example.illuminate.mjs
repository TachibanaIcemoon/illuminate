// 保存为 *.illuminate.mjs。每项提供工具名、参数结构与 run 函数。
// 使用 run(args, { signal }) 执行异步工作时，可检查 signal.aborted 响应取消。
export const tools = [
  {
    name: "quick_stats",
    title: "快速统计",
    description: "计算一组数字的数量、平均值、中位数和极差。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["values"],
      properties: { values: { type: "array", items: { type: "number" }, minItems: 1, maxItems: 500 } },
    },
    run({ values }) {
      const sorted = [...values].sort((a, b) => a - b);
      const n = sorted.length;
      const mean = sorted.reduce((sum, x) => sum + x / n, 0);
      const median = sorted[Math.floor((n - 1) / 2)] / 2 + sorted[Math.floor(n / 2)] / 2;
      const range = sorted[n - 1] - sorted[0];
      if (![mean, median, range].every(Number.isFinite)) throw Error("超出数值范围");
      return { 数量: n, 平均值: mean, 中位数: median, 极差: range };
    },
  },
  {
    name: "text_outline",
    title: "文本统计",
    description: "统计段落、非空白字符和 Markdown 标题。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: { text: { type: "string", minLength: 1, maxLength: 12000 } },
    },
    run({ text }) {
      return {
        段落: text
          .trim()
          .split(/\r?\n\s*\r?\n/)
          .filter(Boolean).length,
        非空白字符: Array.from(text.replace(/\s/g, "")).length,
        标题: Array.from(text.matchAll(/^#{1,6}\s+(.+)$/gm), (match) => match[1]),
      };
    },
  },
];
