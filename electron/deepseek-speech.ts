import { hasOfficialDeepSeekEndpoint, type Preferences } from "../src/shared/models.js";
import { connectionError, sendAIRequest } from "./ai-service.js";
import { validateVoiceRecording } from "./voice-input.js";

interface SpeechOptions {
  preferences(): Promise<Preferences>;
  key(): Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// The renderer has already downmixed the recording to mono 16 kHz signed PCM.
// Wrap the original samples losslessly. Do not put any audio or metadata on disk.
function voiceFile(pcm: Uint8Array): Blob {
  const bytes = new ArrayBuffer(44 + pcm.byteLength);
  const wav = Buffer.from(bytes);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + pcm.byteLength, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // Linear PCM
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(32000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(pcm.byteLength, 40);
  wav.set(pcm, 44);
  return new Blob([bytes], { type: "audio/wav" });
}

function responseError(status: number) {
  const hints: Record<number, string> = {
    400: "录音格式未被接受，请重新录音。",
    401: "请在「设置 → AI 模型」检查 DeepSeek API Key。",
    402: "DeepSeek 账户余额不足。",
    403: "当前密钥无权使用语音识别。",
    404: "语音识别接口不可用。",
    408: "上传录音超时，请重试。",
    413: "录音过大，请缩短后重试。",
    429: "请求过于频繁，请稍后重试。",
    503: "服务繁忙，请稍后重试。",
    504: "语音识别超时，请稍后重试。",
  };
  return new Error(`DeepSeek 听写（${status}）${hints[status] ?? "服务暂时不可用，可切回本机听写。"}`);
}

/** One explicit recording, one request. No chat context, prompt, automatic retry or fallback. */
export async function transcribeDeepSeek(pcm: Uint8Array, signal: AbortSignal, options: SpeechOptions): Promise<string> {
  signal.throwIfAborted();
  validateVoiceRecording(pcm);
  const settings = await options.preferences();
  signal.throwIfAborted();
  if (settings.voiceEngine !== "deepseek")
    throw new Error("DeepSeek 听写未开启，本次录音未上传。");
  if (!hasOfficialDeepSeekEndpoint(settings))
    throw new Error("请在「AI 模型」配置 DeepSeek 官方地址和密钥。本次录音未上传。");
  const key = (await options.key()).trim();
  signal.throwIfAborted();
  if (!key) throw new Error("请在「设置 → AI 模型」保存 DeepSeek API Key。本次录音未上传。");

  const body = new FormData();
  body.append("file", voiceFile(pcm), "dictation.wav");
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 60_000);
  const combined = AbortSignal.any([signal, timeout]);
  const check = () => {
    signal.throwIfAborted();
    if (timeout.aborted) throw new Error("DeepSeek 听写超时，请检查网络或缩短录音。");
  };
  let response: Response;
  try {
    response = await sendAIRequest(new URL("https://api.deepseek.com/v1/tools/asr"), {
      method: "POST", body, signal: combined, headers: { authorization: "Bearer " + key },
    }, options.fetchImpl);
  } catch (cause) {
    check();
    throw connectionError(cause);
  }
  check();
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw responseError(response.status);
  }
  const result: unknown = await response.json().catch(() => undefined);
  check();
  if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string")
    throw new Error("DeepSeek 没有返回有效的转写文本。");
  const transcript = result.text.trim();
  if (!transcript) throw new Error("DeepSeek 没有识别到语音，请在出现「正在听」后再说话。");
  return transcript;
}
