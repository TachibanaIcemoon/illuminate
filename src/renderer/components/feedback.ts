const features={chat:"研究对话",task:"任务中心",batch:"HPLC",paper:"文献",share:"研究报告"};
const phases={load:"读取来源",revision:"核对批次修订",draft:"生成计划",execution:"执行任务",answer:"生成答复",
  tool:"调用工具",download:"获取全文",export:"导出内容",import:"导入文件"};
export type FeedbackArea=keyof typeof features;
export type FailurePhase=keyof typeof phases;

function category(problem:string){
  if(/修订|批次已更新|批次已有更新|已变化|旧预览/.test(problem))return "来源已变化";
  if(/未配置|保存.*key|缺少.*key|未设置/i.test(problem))return "配置缺失";
  if(/401|403|授权|认证|登录|鉴权|账号|权限/.test(problem))return "认证或权限";
  if(/429|频率|限流|配额|余额/.test(problem))return "配额或频率";
  if(/网络|代理|超时|断开|无法连接|timeout|ENETUNREACH|ECONN/i.test(problem))return "连接问题";
  if(/格式|解析|结构化|无效|未识别|无法识别|无法读取|不支持/.test(problem))return "格式或解析";
  if(/定量|范围|重复|不一致|待核对|没有匹配/.test(problem))return "数据核对";
  if(/不存在|未找到|找不到|不可用|已解除|404|ENOENT/i.test(problem))return "来源缺失";
  if(/空间|磁盘|存储|ENOSPC|quota/i.test(problem))return "存储";
  if(/已取消|中断|停止|abort/i.test(problem))return "操作中断";
  return "其他";
}

/** Only fixed labels and a validated version cross the clipboard boundary. */
export function describeFailure(area:FeedbackArea,phase:FailurePhase,problem:string,version?:string){
  const safeVersion=version&&/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-(?:alpha|beta|rc)(?:\.\d{1,3})?)?$/.test(version)?version:"未知";
  return ["illuminate · "+safeVersion,
    "功能　"+(Object.hasOwn(features,area)?features[area]:"其他"),
    "阶段　"+(Object.hasOwn(phases,phase)?phases[phase]:"其他"),
    "错误类别　"+category(problem)].join("\n");
}
