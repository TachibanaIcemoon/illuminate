import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { hasOfficialDeepSeekEndpoint, type Preferences, type VoiceEngine } from "../../shared/models";
import {
  dedicatedHoldDelay,
  defaultVoiceKey,
  holdDelay,
  insertSpeech,
  isDedicatedVoiceKey,
  keyCaption,
  plainPress,
  speechSuggestion,
  tailPaddingMs,
  toSpeechPCM,
  voiceKeyAllowed,
} from "./dictation";
import "./voice-input.css";

const mountedInputs = new Set<HTMLTextAreaElement>();
let lastFocusedInput: HTMLTextAreaElement | null = null;

function isOtherEditableElement(target: EventTarget | null, ownField: HTMLTextAreaElement): boolean {
  if (!(target instanceof HTMLElement) || target === ownField) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function canClaimGlobalHotkey(field: HTMLTextAreaElement, target: EventTarget | null): boolean {
  if (isOtherEditableElement(target, field)) return false;
  const openDialog = document.querySelector("dialog[open]");
  if (openDialog && !openDialog.contains(field)) return false;
  if (target instanceof Node) {
    const scopeRoot = field.closest(".workspace-ai-dock, .assistant-pane, .research-assistant-workspace");
    if (scopeRoot?.contains(target)) return true;
    for (const other of mountedInputs) {
      if (other === field || other.disabled || !other.getClientRects().length) continue;
      const otherRoot = other.closest(".workspace-ai-dock, .assistant-pane, .research-assistant-workspace");
      if (otherRoot?.contains(target)) return false;
    }
  }
  if (lastFocusedInput && mountedInputs.has(lastFocusedInput) && !lastFocusedInput.disabled && lastFocusedInput.getClientRects().length) {
    return lastFocusedInput === field;
  }
  for (const candidate of mountedInputs) {
    if (!candidate.disabled && candidate.getClientRects().length) {
      return candidate === field;
    }
  }
  return false;
}

/** Play a subtle, crisp Web Audio cue when listening starts or finishes. */
function playVoiceCue(kind: "start" | "stop" | "cancel") {
  if (typeof window === "undefined" || typeof AudioContext === "undefined" || navigator.webdriver) return;
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    if (kind === "start") {
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.09); // G5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
      osc.stop(now + 0.14);
    } else if (kind === "stop") {
      osc.frequency.setValueAtTime(740, now); // F#5
      osc.frequency.exponentialRampToValueAtTime(554.37, now + 0.09); // C#5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.07, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.stop(now + 0.13);
    } else {
      osc.frequency.setValueAtTime(360, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.08);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      osc.stop(now + 0.1);
    }
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.onended = () => { void ctx.close().catch(() => undefined); };
  } catch {
    // Audio output is optional; visual HUD always works.
  }
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function VoiceShortcut({ settings, change, changeEngine }: {
  settings: Preferences;
  change(code: string): void;
  changeEngine(engine: VoiceEngine): void;
}) {
  const { voiceKey: value = defaultVoiceKey, voiceEngine: engine = "sensevoice" } = settings;
  const [waiting, setWaiting] = useState(false);
  const [invalid, setInvalid] = useState(false);
  return <div className="form-group voice-preference">
    <div><strong>语音输入</strong>
      <button type="button" className="button secondary-button" aria-label="设置语音按键" title="点击后按下新的语音快捷键" aria-pressed={waiting}
        onClick={() => { setWaiting(true); setInvalid(false); }} onBlur={() => setWaiting(false)}
        onKeyDown={e => {
          if (!waiting || e.code === "Tab") return;
          e.preventDefault();
          e.stopPropagation();
          if (e.code === "Escape") { setWaiting(false); return; }
          if (e.repeat) return;
          if (!plainPress(e.nativeEvent) || !voiceKeyAllowed(e.code)) { setInvalid(true); return; }
          change(e.code);
          setWaiting(false);
        }}>
        {waiting ? "请按一个键…" : value === "off" ? "设置按键" : "更改按键 · " + keyCaption(value)}
      </button>
      <button type="button" className="button secondary-button" onClick={() => change(defaultVoiceKey)}>恢复 F8</button>
      <button type="button" className="button secondary-button" disabled={value === "off"} onClick={() => change("off")}>关闭快捷键</button>
    </div>
    <label>
      <span>识别引擎</span>
      <select aria-label="语音识别引擎" value={engine}
        onChange={event => {
          const next = event.currentTarget.value;
          changeEngine(next === "deepseek" ? "deepseek" : next === "windows" ? "windows" : "sensevoice");
        }}>
        <option value="sensevoice">SenseVoice 本地神经听写（推荐 · 极速中英混杂）</option>
        <option value="windows">Windows 本机听写（系统 SAPI）</option>
        <option value="deepseek">DeepSeek 云端听写（官方接口）</option>
      </select>
    </label>
    {engine === "deepseek" && !hasOfficialDeepSeekEndpoint(settings) ?
      <p role="alert">请先在「AI 模型」中为 DeepSeek 配置官方地址 https://api.deepseek.com/v1 和密钥。自定义网关不能用于云端听写。</p> :
      <p>{engine === "deepseek"
        ? "松开后将本次录音上传至 DeepSeek 官方接口，按音频时长计费。使用「AI 模型」中保存的 DeepSeek 密钥。"
        : engine === "windows"
          ? "使用 Windows 系统内置离线识别，录音只在本机处理。"
          : "使用本机 SenseVoice 神经网络引擎离线转写，毫秒级响应，录音零落盘、不依赖云端模型接口。"}</p>}
    <p>{waiting && invalid ? "请选择单个字母、数字、空格、功能键或右 Ctrl / Shift，Esc 取消。" :
      "支持「按住 F8 / 按钮说话，松开结束」或「单击语音按钮 / 点按 F8 开始听，再按一次结束」，Esc 取消。"}</p>
  </div>;
}

type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  scope: string;
  voiceKey?: string;
  voiceEngine?: VoiceEngine;
  onChange(text: string): void;
};

type VoicePhase = "idle" | "preparing" | "listening" | "transcribing" | "done" | "cancelled";

type Take = {
  id: string;
  origin: "mouse" | "key";
  pressedAt: number;
  start: number;
  end: number;
  original: string;
  latched?: boolean;
  recorder?: MediaRecorder;
  media?: MediaStream;
  audioCtx?: AudioContext;
  rafId?: number;
  tickId?: number;
  timer?: number;
  stopTimer?: number;
  released?: boolean;
};

async function openAudioStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });
  } catch (err) {
    if (err instanceof DOMException && (err.name === "OverconstrainedError" || err.name === "TypeError")) {
      return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
    }
    throw err;
  }
}

const DEFAULT_BARS = [4, 4, 4, 4, 4];

export function VoiceInput({ input, scope, voiceKey = defaultVoiceKey, voiceEngine = "sensevoice", onChange }: Props) {
  const cloud = voiceEngine === "deepseek";
  const neural = voiceEngine === "sensevoice";
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [latchedUI, setLatchedUI] = useState(false);
  const [bars, setBars] = useState<number[]>(DEFAULT_BARS);
  const [suggestion, setSuggestion] = useState<{ from: string; to: string; index: number; draft: string; caret: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const finishRef = useRef<() => void>(() => undefined);
  const update = useRef(onChange);
  useLayoutEffect(() => { update.current = onChange; });
  const voice = typeof window === "undefined" ? undefined : window.illuminate?.voice;
  const shortcut = voiceKeyAllowed(voiceKey) ? voiceKey : "";
  const keyLabel = shortcut ? keyCaption(shortcut) : "";

  useEffect(() => {
    const field = input.current;
    const mic = button.current;
    if (!voice || !field || !mic) return;
    mountedInputs.add(field);
    let current: Take | undefined;
    let feedback: number | undefined;
    setPhase("idle");
    setStatus("");
    setError("");
    setElapsedSec(0);
    setLatchedUI(false);
    setBars(DEFAULT_BARS);
    setSuggestion(undefined);

    function cleanupMeter(take: Take) {
      if (take.rafId !== undefined) cancelAnimationFrame(take.rafId);
      if (take.tickId !== undefined) window.clearInterval(take.tickId);
      if (take.audioCtx) {
        void take.audioCtx.close().catch(() => undefined);
        take.audioCtx = undefined;
      }
      setBars(DEFAULT_BARS);
    }

    function stopMediaImmediate(take: Take) {
      window.clearTimeout(take.timer);
      window.clearTimeout(take.stopTimer);
      cleanupMeter(take);
      if (take.recorder && take.recorder.state !== "inactive") take.recorder.stop();
      take.media?.getTracks().forEach(track => track.stop());
    }

    function cancel(showNotice = false) {
      setSuggestion(undefined);
      if (!current) {
        if (!showNotice) {
          setPhase("idle");
          setStatus("");
        }
        return;
      }
      const take = current;
      current = undefined;
      const wasActive = !!take.recorder;
      stopMediaImmediate(take);
      void voice!.cancel(take.id).catch(() => undefined);
      setLatchedUI(false);
      setElapsedSec(0);
      if (showNotice && wasActive) {
        playVoiceCue("cancel");
        setPhase("cancelled");
        setStatus("已取消本次听写");
        window.clearTimeout(feedback);
        feedback = window.setTimeout(() => {
          setPhase("idle");
          setStatus("");
        }, 1800);
      } else {
        setPhase("idle");
        setStatus("");
      }
    }

    function fail(take: Take, cause: unknown) {
      if (take !== current) return;
      cancel(false);
      const detail = cause instanceof Error ? cause.message.replace(/^Error invoking remote method .*?: Error: /,"") : "";
      if (cause instanceof DOMException) {
        switch (cause.name) {
          case "NotAllowedError": case "SecurityError":
            setError("无法访问麦克风，请检查 Windows 麦克风隐私权限。"); break;
          case "NotFoundError":
            setError("未找到麦克风，请检查耳机或录音设备连接。"); break;
          case "EncodingError":
            setError("未能解码本次录音，请重新录音。"); break;
          default:
            setError("录音失败，请检查麦克风后重试。");
        }
      } else setError(detail || "语音识别失败，请重试。");
      window.clearTimeout(feedback);
      feedback = window.setTimeout(() => setError(""), 5500);
    }

    function startLevelMeter(take: Take, stream: MediaStream) {
      if (typeof AudioContext === "undefined") return;
      try {
        const ctx = new AudioContext();
        take.audioCtx = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        const freq = new Uint8Array(analyser.frequencyBinCount);
        const loop = () => {
          if (current !== take || take.released) return;
          analyser.getByteFrequencyData(freq);
          const next = [2, 5, 8, 12, 16].map((bin) => {
            const v = freq[bin] ?? 0;
            return Math.max(4, Math.min(16, Math.round(4 + (v / 255) * 14)));
          });
          setBars(next);
          take.rafId = requestAnimationFrame(loop);
        };
        take.rafId = requestAnimationFrame(loop);
      } catch {
        // Optional visual meter.
      }
    }

    async function transcribe(take: Take, data: Blob[]) {
      if (current !== take) return;
      const t0 = performance.now();
      try {
        const pcm = await toSpeechPCM(new Blob(data));
        if (current !== take) return;
        const text = await voice!.transcribe(take.id, pcm, voiceEngine);
        if (current !== take) return;
        if (text === undefined) return cancel(false);
        if (!field?.isConnected || field.disabled || !field.getClientRects().length) return cancel(false);
        if (field.value !== take.original) throw new Error("草稿已更改，本次听写已取消。");
        const result = insertSpeech(take.original, take.start, take.end, text, field.maxLength);
        const term = speechSuggestion(text);
        if (term) setSuggestion({ ...term, index: take.start + term.index, draft: result.value, caret: result.caret });
        current = undefined;
        setLatchedUI(false);
        const costMs = Math.max(1, Math.round(performance.now() - t0));
        setPhase("done");
        setStatus(`听写完成 · 已填入 ${text.length} 字 (${costMs} ms)`);
        window.clearTimeout(feedback);
        feedback = window.setTimeout(() => {
          setPhase(p => (p === "done" ? "idle" : p));
          setStatus(s => (s.startsWith("听写完成") ? "" : s));
        }, 3200);
        update.current(result.value);
        field.focus({preventScroll:true});
        requestAnimationFrame(() => {
          if (field.value === result.value) field.setSelectionRange(result.caret, result.caret);
        });
      } catch (cause) { fail(take, cause); }
    }

    async function record(take: Take) {
      if (current !== take) return;
      try {
        if (!field || field.disabled || !field.getClientRects().length) return cancel(false);
        if (field.value !== take.original) {
          const delta = field.value.length - take.original.length + take.end - take.start;
          if (delta !== 1 || field.value.slice(0, take.start) !== take.original.slice(0, take.start) ||
            field.value.slice(take.start + 1) !== take.original.slice(take.end)) return cancel(false);
          update.current(take.original);
        }
        setPhase("preparing");
        setStatus("正在准备麦克风…");
        await voice!.arm(take.id);
        if (current !== take) return;
        const media = await openAudioStream();
        if (current !== take) { media.getTracks().forEach(track => track.stop()); return; }
        take.media = media;
        const recorder = take.recorder = new MediaRecorder(media);
        const chunks: Blob[] = [];
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        recorder.onerror = () => fail(take, new Error("麦克风不可用。"));
        recorder.onstop = () => {
          cleanupMeter(take);
          media.getTracks().forEach(track => track.stop());
          if (current !== take) return;
          if (!take.released) return fail(take, new Error("录音中断，请检查麦克风。"));
          void transcribe(take, chunks);
        };
        recorder.start();
        playVoiceCue("start");
        setElapsedSec(0);
        const startedAt = Date.now();
        take.tickId = window.setInterval(() => {
          setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
        }, 250);
        startLevelMeter(take, media);
        setPhase("listening");
        setStatus(
          cloud
            ? "正在听 · 松开传至 DeepSeek"
            : take.latched
              ? `正在听 · 点击结束${keyLabel ? "或按 " + keyLabel : ""}转文字`
              : "正在听 · 松开转文字"
        );
        take.timer = window.setTimeout(() => finishListening(), 60000);
      } catch (cause) { fail(take, cause); }
    }

    function finishListening() {
      if (!current || current.released) return;
      if (!current.recorder) return cancel(false);
      const take = current;
      take.released = true;
      window.clearTimeout(take.timer);
      cleanupMeter(take);
      playVoiceCue("stop");
      setPhase("transcribing");
      setStatus(cloud ? "已停止录音 · DeepSeek 正在转写…" : "已停止录音 · 正在转文字…");
      take.stopTimer = window.setTimeout(() => {
        if (take.recorder?.state === "recording") {
          take.recorder.stop();
        } else {
          take.media?.getTracks().forEach(track => track.stop());
        }
      }, tailPaddingMs);
    }

    finishRef.current = finishListening;

    function press(origin: Take["origin"], delayMs: number, initialLatched = false) {
      setSuggestion(undefined);
      if (current || !field || field.disabled || !field.getClientRects().length) return;
      window.clearTimeout(feedback);
      setError("");
      setStatus("");
      setPhase("idle");
      if (document.activeElement !== field && origin === "key") {
        field.focus({ preventScroll: true });
      }
      lastFocusedInput = field;
      setLatchedUI(initialLatched);
      const take: Take = current = {
        id: crypto.randomUUID(),
        origin,
        pressedAt: Date.now(),
        latched: initialLatched,
        original: field.value,
        start: field.selectionStart,
        end: field.selectionEnd,
      };
      if (delayMs <= 0) {
        void record(take);
      } else {
        take.timer = window.setTimeout(() => void record(take), delayMs);
      }
    }

    function release(origin: Take["origin"]) {
      if (!current || current.origin !== origin || current.released) return;
      if (current.latched) return;
      const heldMs = Date.now() - current.pressedAt;
      // Clicking the mic button (< 320ms) or tapping a dedicated hotkey (< 260ms, non-webdriver)
      // switches smoothly into latched "click/tap again to stop" mode instead of silently aborting!
      const shouldLatch =
        origin === "mouse"
          ? heldMs < 320
          : isDedicatedVoiceKey(shortcut) && !navigator.webdriver && heldMs >= 25 && heldMs < 260;
      if (shouldLatch) {
        current.latched = true;
        setLatchedUI(true);
        if (current.recorder) {
          setStatus(cloud ? "正在听 · 点击结束传至 DeepSeek" : `正在听 · 点击结束${keyLabel ? "或按 " + keyLabel : ""}转文字`);
        }
        return;
      }
      if (!current.recorder) return cancel(false);
      finishListening();
    }

    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSuggestion(undefined);
      if (e.key === "Escape" && current) { e.preventDefault(); e.stopPropagation(); return cancel(true); }
      if (current?.latched && (e.code === shortcut || e.key === "Enter") && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        finishListening();
        return;
      }
      if (current && e.code !== shortcut && !e.repeat) cancel(false);
      if (!shortcut || e.code !== shortcut || !plainPress(e) || e.defaultPrevented || !field.getClientRects().length) return;
      const dedicated = isDedicatedVoiceKey(shortcut);
      const directTarget = e.target === field || e.target === mic || mic.contains(e.target as Node);
      if (!directTarget && !(dedicated && canClaimGlobalHotkey(field, e.target))) return;
      if (e.repeat || e.key.length !== 1 || !directTarget || current) e.preventDefault();
      if (!e.repeat) press("key", dedicated ? (navigator.webdriver ? dedicatedHoldDelay : 0) : holdDelay);
    };
    const up = (e: KeyboardEvent) => { if (e.code === shortcut) release("key"); };
    const pointer = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      if (current && !current.released) {
        finishListening();
        return;
      }
      mic.setPointerCapture(e.pointerId);
      press("mouse", 0);
    };
    const end = () => release("mouse");
    const leave = () => { if (current?.origin === "mouse" && !current.latched && !current.released) cancel(false); };
    const click = (e: Event) => {
      const node = e.target as Node;
      if (!mic.parentElement?.contains(node)) cancel(true);
    };
    const markFocused = () => { lastFocusedInput = field; };
    const form = field.form;
    const listeners = new AbortController();
    const opts = { signal: listeners.signal, capture: true };
    window.addEventListener("keydown", down, opts);
    window.addEventListener("keyup", up, opts);
    window.addEventListener("blur", () => cancel(false), {signal:listeners.signal});
    document.addEventListener("visibilitychange", () => cancel(false), opts);
    document.addEventListener("pointerdown", click, opts);
    form?.addEventListener("submit", () => cancel(false), opts);
    field.addEventListener("focus", markFocused, opts);
    field.addEventListener("input", () => setSuggestion(undefined), opts);
    field.addEventListener("compositionstart", () => cancel(false), opts);
    mic.addEventListener("pointerdown", pointer, opts);
    mic.addEventListener("pointerup", end, opts);
    mic.addEventListener("lostpointercapture", leave, opts);
    mic.addEventListener("pointercancel", leave, opts);
    return () => {
      mountedInputs.delete(field);
      if (lastFocusedInput === field) lastFocusedInput = null;
      listeners.abort();
      window.clearTimeout(feedback);
      cancel(false);
    };
  }, [input, scope, shortcut, keyLabel, voice, voiceEngine, cloud]);

  if (!voice) return null;

  const acceptTerm = () => {
    const field = input.current;
    setSuggestion(undefined);
    if (!field || field.disabled || !suggestion || field.value !== suggestion.draft) return;
    const { index, from, to, caret } = suggestion;
    const result = insertSpeech(field.value, index, index + from.length, to, field.maxLength);
    const delta = to.length - from.length;
    const remaining = speechSuggestion(result.value);
    const nextCaret = caret + (caret >= index + from.length ? delta : 0);
    if (remaining) {
      setSuggestion({ ...remaining, draft: result.value, caret: nextCaret });
    }
    update.current(result.value);
    field.focus({preventScroll:true});
    requestAnimationFrame(() => {
      if (field.value === result.value) field.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const isListening = phase === "listening" || phase === "preparing";
  const isBusy = isListening || phase === "transcribing";
  const engineHint = cloud ? " · 松开后上传至 DeepSeek" : neural ? " · SenseVoice 本地神经听写" : " · Windows 本机听写";

  return <div className="voice-input" data-phase={phase}>
    <button
      ref={button}
      type="button"
      className="voice-trigger-button"
      aria-label={isListening ? "结束听写" : "按住说话"}
      data-active={isBusy}
      data-engine={voiceEngine}
      title={(isListening ? "点击结束听写" : "点击或长按开始说话") + (keyLabel ? `（快捷键 ${keyLabel}）` : "") + engineHint}
    >
      {isListening ? (
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
          <rect x="6" y="6" width="12" height="12" rx="2.5" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
          <rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10v1.5a7 7 0 0014 0V10M12 19v3M9 22h6"/>
        </svg>
      )}
      <span>{phase === "preparing" ? "准备中…" : phase === "listening" ? `结束听 · ${formatSeconds(elapsedSec)}` : phase === "transcribing" ? "转写中…" : "语音"}</span>
      {keyLabel && !isBusy && <kbd className="voice-trigger-kbd">{keyLabel}</kbd>}
    </button>

    {(status || error) && (
      <span
        className="voice-hud"
        role="status"
        data-error={!!error}
        data-tone={error ? "error" : phase === "preparing" ? "listening" : phase}
      >
        {!error && phase === "listening" && (
          <>
            <span className="voice-live-dot" aria-hidden="true" />
            <span className="voice-timer">{formatSeconds(elapsedSec)}</span>
            <span className="voice-meter" aria-hidden="true">
              {bars.map((h, idx) => <i key={idx} style={{ height: `${h}px` }} />)}
            </span>
          </>
        )}
        {!error && phase === "done" && <span className="voice-done-badge" aria-hidden="true">✓</span>}
        <span>{error || status}</span>
        {!error && phase === "listening" && (
          <>
            <span className="voice-hud-hint">{latchedUI ? "(Esc 取消)" : ""}</span>
            <button
              type="button"
              className="voice-hud-stop"
              onClick={e => {
                e.preventDefault();
                e.stopPropagation();
                finishRef.current();
              }}
            >
              完成
            </button>
          </>
        )}
      </span>
    )}

    {suggestion && <span className="voice-term" role="status">
      <button type="button" onClick={acceptTerm} title="仅替换本次听写中的这个词">
        {suggestion.from} → {suggestion.to}
      </button>
      <button type="button" aria-label="保留听写原文" onClick={() => setSuggestion(undefined)}>×</button>
    </span>}
  </div>;
}
