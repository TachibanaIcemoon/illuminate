import { spawn } from "node:child_process";
import { join } from "node:path";
import type { WebContents } from "electron";

// PCM travels through the pipe only. Neither shell source nor arguments contain user data.
// One recognition pass over the original PCM stream. A second synchronous
// Recognize() can throw after SAPI has already consumed the last sample.
const recognizer = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$exitCode = 10
try {
  Add-Type -AssemblyName System.Speech
  $available = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  $language = $available | Where-Object { $_.Culture.Name -eq 'zh-CN' } | Select-Object -First 1
  if (!$language) { $language = $available | Select-Object -First 1 }
  if (!$language) { exit 11 }
  $exitCode = 12
  $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($language)
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $exitCode = 13
  $audio = [IO.MemoryStream]::new()
  [Console]::OpenStandardInput().CopyTo($audio)
  $audio.Position = 0
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
  $engine.SetInputToAudioStream($audio,$format)
  $exitCode = 14
  Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier phrase | Out-Null
  Register-ObjectEvent -InputObject $engine -EventName RecognizeCompleted -SourceIdentifier done | Out-Null
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  while ($true) {
    $eventItem = Wait-Event
    Remove-Event -EventIdentifier $eventItem.EventIdentifier
    if ($eventItem.SourceIdentifier -eq 'phrase') {
      [Console]::WriteLine($eventItem.SourceEventArgs.Result.Text)
    } elseif ($eventItem.SourceIdentifier -eq 'done') {
      if ($eventItem.SourceEventArgs.Error) { throw $eventItem.SourceEventArgs.Error }
      if ($eventItem.SourceEventArgs.Cancelled) { exit 15 }
      break
    }
  }
} catch {
  [Console]::Error.WriteLine(('speech:0x{0:X8}' -f $_.Exception.GetBaseException().HResult))
  exit $exitCode
} finally {
  if ($engine) { $engine.Dispose() }
  if ($audio) { $audio.Dispose() }
}`;

// Only an empty InstalledRecognizers result proves there is no recognizer.
// Never echo raw shell diagnostics (they may include local paths or text).
export function speechResult(code: number | null, text: string, diagnostic: string): string {
  if (code === 0) {
    const transcript = text.trim().replace(/\r?\n/g, " ");
    if (!transcript) throw new Error("没有识别到语音，请在出现「正在听」后再说话。");
    return transcript;
  }
  if (code === 11) throw new Error("未检测到 Windows 听写引擎。请在系统语言选项中安装语音识别组件。");
  if (code === 15) throw new Error("听写已中断，请重新录音。");
  const detail = /speech:(0x[0-9A-F]{8})/i.exec(diagnostic)?.[1];
  const reason = code === 10 ? "无法加载 Windows 语音服务"
    : code === 12 ? "Windows 听写引擎初始化失败"
    : code === 13 ? "未能读取本次录音"
    : code === 14 ? "Windows 未能完成本次听写"
    : "Windows 听写进程异常退出";
  throw new Error(`${reason}（${detail ?? code ?? "中断"}），请重试。`);
}

export function validateVoiceRecording(bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength % 2 || bytes.byteLength > 16000 * 2 * 60)
    throw new Error("录音为空或超过 60 秒，请重新录制。");
}

export function recognizeSpeech(bytes: Uint8Array, signal: AbortSignal): Promise<string> {
  if (process.platform !== "win32") throw new Error("语音输入目前支持 Windows 桌面版。");
  validateVoiceRecording(bytes);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const app = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const proc = spawn(app, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand",
      Buffer.from(recognizer, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], signal });
    const timeout = setTimeout(() => {
      proc.kill();
      reject(new Error("语音识别超时，请缩短录音后重试。"));
    }, 35000);
    let text = "", diagnostic = "";
    proc.stderr.setEncoding("utf8").on("data", chunk => { diagnostic = (diagnostic + chunk).slice(-512); });
    proc.stdout.setEncoding("utf8").on("data", chunk => { text += chunk; });
    proc.stdin.on("error", () => { /* An early exit is handled below. */ });
    proc.on("error", () => {
      clearTimeout(timeout);
      reject(new Error(signal.aborted ? "已取消听写。" : "无法启动 Windows 语音识别。"));
    });
    proc.on("close", code => {
      clearTimeout(timeout);
      try {
        resolve(speechResult(code, text, diagnostic));
      } catch (error) {
        reject(error);
      }
    });
    proc.stdin.end(bytes);
  });
}

// A short, single-use audio grant for the foreground main frame. No camera, subframes or other windows.
let capture: { owner: WebContents; id: string; until: number; worker?: AbortController } | undefined;

export function armVoice(owner: WebContents, id: string) {
  if (!owner.isFocused() || process.platform !== "win32" || typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
    throw new Error("请在 Windows 桌面窗口内使用语音输入。");
  cancelVoice();
  capture = { owner, id, until: Date.now() + 10000 };
}

export function allowMicrophone(owner: WebContents, main: boolean, types?: string[]) {
  if (!capture || capture.owner !== owner || !main || !owner.isFocused() || Date.now() > capture.until ||
    types?.length !== 1 || types[0] !== "audio") return false;
  capture.until = 0;
  return true;
}

export function cancelVoice(id?: string) {
  if (id !== undefined && capture?.id !== id) return;
  capture?.worker?.abort();
  capture = undefined;
}

export async function transcribeVoice(owner: WebContents, id: string, pcm: Uint8Array, recognize = recognizeSpeech) {
  if (!capture || capture.owner !== owner || capture.id !== id || capture.worker)
    throw new Error("录音会话已结束。");
  const worker = capture.worker = new AbortController();
  const dispose = () => worker.abort();
  owner.once("destroyed", dispose);
  try {
    const text = await recognize(pcm, worker.signal);
    return worker.signal.aborted ? undefined : text;
  } catch (error) {
    // Esc and closing the window are normal cancellation paths, not failed IPC.
    if (worker.signal.aborted) return undefined;
    throw error;
  } finally {
    owner.removeListener("destroyed", dispose);
    if (capture?.worker === worker) capture = undefined;
  }
}
