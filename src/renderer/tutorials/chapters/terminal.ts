import type { Chapter } from "../lessons";

export const terminal: Chapter = {
  title: "终端与文件传输",
  icon: "terminal",
  lessons: [
    {
      id: "terminal",
      title: "使用本地终端和 AI 助手",
      entry: "工具箱 → 终端与文件传输 → PowerShell / CMD",
      command: "/terminal",
      intro: "用一个只读取当前目录的例子熟悉会话、命令和输出。",
      example: "Get-Location",
      steps: [
        "打开「终端」，选择 PowerShell 标签。若没有会话，点击「启动 PowerShell」。",
        "粘贴示例并按 Enter。选中输出后用 Ctrl+Shift+C 复制，Ctrl+Shift+V 粘贴。",
        "需要第二个会话时点 PowerShell 或 CMD，切换标签前确认当前目录和运行任务。",
        "若希望 AI 协助，在允许执行的工作区内指定会话和命令，例如 /terminal 在当前 PowerShell 会话执行 Get-Location 并解释输出。核对权限和实际回执。",
      ],
      result: "PowerShell 输出 Path 和当前工作目录，便于确认后续命令的执行位置。",
      tip: "终端命令会在真实环境运行。执行前核对作用范围，不要在对话中粘贴密钥、口令或私人文件内容。",
      keywords: "命令行 shell 控制台 PowerShell CMD 标签页 快捷键",
    },
    {
      id: "ssh",
      title: "保存主机和连接 SSH",
      entry: "工具箱 → 终端与文件传输 → SSH → 新建主机",
      command: "/terminal",
      intro: "只连接已获授权的主机。先向管理员确认地址、端口、账号、认证方式和主机指纹。",
      steps: [
        "打开「SSH 与 SFTP 连接」，点「新建主机」，填写连接名称、主机地址、用户名和端口。",
        "选择密码或 SSH 私钥认证。按提示输入凭据或选择本机私钥文件，按需点击「保存主机」。",
        "点「连接 SSH」。首次连接时，通过可信渠道核对主机指纹，确认一致后再接受。",
        "检查新终端标签和远程提示符。工作结束先保存远端任务，再退出会话。",
      ],
      result: "连接成功后可以在独立的 SSH 会话中查看远程工作目录。",
      image: "ssh",
      tip: "连接超时先核对网络和端口。主机指纹发生变化时先联系管理员确认。",
      keywords: "SSH 主机 远程 登录 连接 指纹 私钥 服务器",
    },
    {
      id: "sftp",
      title: "用 SFTP 上传和下载文件",
      entry: "工具箱 → 终端与文件传输 → 连接 SFTP / SFTP 文件",
      command: "/terminal",
      intro: "在已授权的主机与本机之间传输文件。建议先用一个小的测试文件检查目录权限。",
      steps: [
        "在连接窗口选中主机并点「连接 SFTP」，或在已有 SSH 会话点击「SFTP 文件」。",
        "输入远程路径后点「前往」，用「搜索当前目录」定位目标文件。需要时先新建文件夹。",
        "上传前核对目标目录和同名文件，再点「上传文件」选择本地文件。下载时选中远端文件，点「下载文件」并选择本机保存位置。",
        "观察传输进度，需要中止时点「取消传输」。完成后刷新目录，核对文件名、大小和保存位置。",
      ],
      result: "上传的文件出现在目标远程目录，下载的文件出现在本机所选位置。",
      tip: "取消一次批量传输后，已经完成的文件可能仍保留。再次上传前请检查目录内容。",
      keywords: "SFTP 文件传输 上传 下载 远程目录 取消传输",
    },
  ],
};
