export function tableIntent(text:string):boolean {
  return /横轴|纵轴|[xy]\s*轴|曲线|描点|散点|柱状|折线|热[力]?图|直方图|画图|绘图|画.{0,8}图|做.{0,8}图|作图|趋势|诊断|相关性|线性回归|拟合|改成|换成|调整.{0,4}图|改为|改一下|改下|[xy]\s*列|分布图|切换.{0,4}表|plot|scatter|chart|heatmap|histogram|regression/i.test(text);
}
