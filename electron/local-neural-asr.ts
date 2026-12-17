import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateVoiceRecording } from "./voice-input.js";

const require = createRequire(import.meta.url);

interface SherpaOfflineStream {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
}

interface SherpaOfflineRecognizer {
  createStream(): SherpaOfflineStream;
  decodeAsync(stream: SherpaOfflineStream): Promise<{ text?: string }>;
}

interface SherpaModule {
  OfflineRecognizer: {
    createAsync(config: Record<string, unknown>): Promise<SherpaOfflineRecognizer>;
  };
}

const MODEL_FOLDER = "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09";

function candidateModelDirectories(): string[] {
  const dirs: string[] = [];
  if (process.env.ILLUMINATE_SPEECH_MODEL_DIR) {
    dirs.push(resolve(process.env.ILLUMINATE_SPEECH_MODEL_DIR));
  }
  if (typeof process.resourcesPath === "string" && process.resourcesPath) {
    dirs.push(join(process.resourcesPath, "speech-models", MODEL_FOLDER));
  }
  const here = dirname(fileURLToPath(import.meta.url));
  if (here.includes("app.asar")) dirs.push(resolve(here,"../../..","speech-models",MODEL_FOLDER));
  // Compiled: dist-electron/electron -> projectRoot is ../..
  // Source (vitest): electron -> projectRoot is ..
  dirs.push(resolve(here, "..", "..", "resources", "speech-models", MODEL_FOLDER));
  dirs.push(resolve(here, "..", "resources", "speech-models", MODEL_FOLDER));
  return dirs;
}

export function resolveLocalSpeechModel(): { modelPath: string; tokensPath: string } | undefined {
  for (const dir of candidateModelDirectories()) {
    const tokensPath = join(dir, "tokens.txt");
    if (!existsSync(tokensPath)) continue;
    const fp32 = join(dir, "model.onnx");
    if (existsSync(fp32)) return { modelPath: fp32, tokensPath };
    const int8 = join(dir, "model.int8.onnx");
    if (existsSync(int8)) return { modelPath: int8, tokensPath };
  }
  return undefined;
}

export function hasLocalSpeechModel(): boolean {
  return resolveLocalSpeechModel() !== undefined;
}

/** Convert 16 kHz signed 16-bit little-endian mono PCM bytes into [-1, 1] float32 samples in memory. */
export function pcm16ToFloat32(pcm: Uint8Array): Float32Array {
  const sampleCount = pcm.byteLength >> 1;
  const samples = new Float32Array(sampleCount);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    samples[i] = int16 < 0 ? int16 / 32768 : int16 / 32767;
  }
  return samples;
}

// Collapse SentencePiece BPE spaces inside common scientific & instrument acronyms
// without altering chemical formulas, numbers, or surrounding user text.
const SPACED_ACRONYMS: ReadonlyArray< readonly [RegExp, string] > = [
  [/\bH\s+P\s*L\s*C\b/gi, "HPLC"],
  [/\bU\s*H\s*P\s*L\s*C\b/gi, "UHPLC"],
  [/\bT\s+L\s*C\b/gi, "TLC"],
  [/\bN\s+M\s*R\b/gi, "NMR"],
  [/\bG\s+C\s*[- ]?\s*M\s*S\b/gi, "GC-MS"],
  [/\bL\s+C\s*[- ]?\s*M\s*S\b/gi, "LC-MS"],
  [/\bF\s+T\s*[- ]?\s*I\s*R\b/gi, "FT-IR"],
  [/\bX\s+R\s*D\b/gi, "XRD"],
  [/\bX\s+P\s*S\b/gi, "XPS"],
  [/\bS\s+E\s*M\b/gi, "SEM"],
  [/\bT\s+E\s*M\b/gi, "TEM"],
  [/\bD\s+F\s*T\b/gi, "DFT"],
  [/\bS\s+M\s*I\s*L\s*E\s*S\b/gi, "SMILES"],
  [/\bC\s+D\s*X\s*M\s*L\b/gi, "CDXML"],
  [/\bC\s+D\s*X\b/gi, "CDX"],
  [/\bH\s+M\s*F\b/gi, "HMF"],
  [/\bD\s+F\s*F\b/gi, "DFF"],
  [/\b([23])\s+D\b/gi, "$1D"],
];

export function normalizeSenseVoiceTranscript(raw: string): string {
  let cleaned = raw.replace(/<\|[^|>]+?\|>/g, " ").trim().replace(/\s+/g, " ");
  for (const [pattern, replacement] of SPACED_ACRONYMS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  // Remove artificial BPE spaces between CJK characters while keeping CJK-Latin boundaries clean.
  cleaned = cleaned.replace(/([\p{Script=Han}])\s+([\p{Script=Han}])/gu, "$1$2");
  cleaned = cleaned.replace(/([\p{Script=Han}])\s+([\p{Script=Han}])/gu, "$1$2");
  return cleaned.trim();
}

let recognizerPromise: Promise<SherpaOfflineRecognizer> | undefined;

function optimalThreads(): number {
  const logical = cpus().length || 4;
  return Math.min(8, Math.max(2, Math.floor(logical / 2)));
}

async function getRecognizer(): Promise<SherpaOfflineRecognizer> {
  if (recognizerPromise) return recognizerPromise;
  const resolved = resolveLocalSpeechModel();
  if (!resolved) {
    throw new Error("未找到本地 SenseVoice 语音模型文件（resources/speech-models）。");
  }
  recognizerPromise = (async () => {
    const sherpa = require("sherpa-onnx-node") as SherpaModule;
    return sherpa.OfflineRecognizer.createAsync({
      featConfig: {
        sampleRate: 16000,
        featureDim: 80,
      },
      modelConfig: {
        senseVoice: {
          model: resolved.modelPath,
          language: "",
          useInverseTextNormalization: 1,
        },
        tokens: resolved.tokensPath,
        numThreads: optimalThreads(),
        provider: "cpu",
        debug: 0,
      },
    });
  })().catch((err) => {
    recognizerPromise = undefined;
    throw err;
  });
  return recognizerPromise;
}

/** Start loading on demand while the user is speaking. */
export function warmupLocalNeuralAsr(): void {
  if (!hasLocalSpeechModel() || recognizerPromise) return;
  void getRecognizer().catch(() => undefined);
}

export async function recognizeLocalNeuralSpeech(pcm: Uint8Array, signal: AbortSignal): Promise<string> {
  validateVoiceRecording(pcm);
  signal.throwIfAborted();
  const recognizer = await getRecognizer().catch(()=>{
    throw Error("无法加载本机 SenseVoice，请检查运行库和语音模型，或在设置中选择 Windows 听写。");
  });
  signal.throwIfAborted();
  const samples = pcm16ToFloat32(pcm);
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: 16000, samples });
  const result = await recognizer.decodeAsync(stream);
  signal.throwIfAborted();
  if(/<\|(?:nospeech|silence|bgm)\|>/i.test(result.text??"")&&!/<\|speech\|>/i.test(result.text??""))
    throw Error("没有检测到说话声，请靠近麦克风重试。");
  const transcript = normalizeSenseVoiceTranscript(typeof result?.text === "string" ? result.text : "");
  if (!transcript) {
    throw new Error("没有识别到语音，请在出现「正在听」后再说话。");
  }
  return transcript;
}
