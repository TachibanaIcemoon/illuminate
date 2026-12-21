# 本地扩展开发指南

在「设置 → 工具扩展」选择服务。项目内分别保存程序路径、启动参数和已启用工具的编号。重启后配置仍在，进程保持断开。程序和脚本以当前操作系统用户权限启动，可以访问文件和网络。使用前请核对来源与权限，切勿在参数里保存凭据。

## 编写插件

点击「保存插件模板」得到一个可直接编辑的 .illuminate.mjs 文件。使用以下形式导出 tools 数组。文件通过独立的 Node.js 进程加载。每个工具必须提供唯一的 ASCII 名字、对象类型的 JSON Schema 和 run 函数。返回文本或可序列化为 JSON 的值。异步处理时检查 signal 并在取消后停止。

```js
export const tools = [{
  name: "minutes_to_hours",
  title: "分钟换算",
  description: "将分钟换算成小时。",
  inputSchema: {
    type: "object",
    properties: { minutes: { type: "number", minimum: 0 } },
    required: ["minutes"],
    additionalProperties: false
  },
  async run({ minutes }, { signal }) {
    signal.throwIfAborted();
    return { hours: minutes / 60 };
  }
}];
```

保存成 time.illuminate.mjs，通过「添加本地服务」打开它，连接并启用「分钟换算」。在新对话输入 `/mcp minutes_to_hours {"minutes":90}`。结果应为 1.5 小时。修改代码后断开并重新连接，程序会重新加载文件。请勿直接向标准输出写日志，这条通道传输协议消息。

## 连接已有服务

支持 [MCP 标准输入输出传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports#stdio) 与[工具发现和调用](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)。可选独立 .exe、.js、.mjs、.cjs 和 .py 文件。Python 使用随附解释器。若依赖单独的 Python 环境，可在启动参数中填写脚本绝对路径组成的 JSON 数组，再选择该环境的 python.exe。服务工作目录为所选程序所在目录。

清单变更后可点刷新，支持列表变更通知的服务也可主动刷新。新增工具默认停用，工具签名变化后需重新授权。本版支持文本和结构化 JSON 结果，尚未提供远程 HTTP 服务接入、OAuth 或资源浏览。

## 对话与任务中心

- `/mcp` 查看本项目已连接且已启用的工具。重名时可从设置页复制包含唯一编号的命令。
- 明确提供 `/mcp 工具名 JSON参数` 可直接调用，无需模型。自然语言对话会按预算提供工具说明、参数结构和所需结果给所选模型。
- `/run scripts/check.py` 运行工作文件夹内的脚本。也可使用 Node.js 脚本。执行前检查文件路径和程序内容。脚本超时为 60 秒，输出超过 512 KiB 时请求停止。
- 在任务中心选择「外部工具」或「本地脚本」步骤，填写命令。连接服务、执行脚本及调用工具需用户确认。模型无法在重新规划时擅自增加或替换这些步骤。
- 服务清单上限为每项目 24 个服务，每个服务 100 个工具。外部调用超时为 45 秒。服务器可能已经执行操作，取消或超时后应先核对实际状态。
