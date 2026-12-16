import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { hasOfficialDeepSeekEndpoint, type Preferences, type VoiceEngine } from "../../shared/models";
import { defaultVoiceKey, holdDelay, insertSpeech, keyCaption, plainPress, speechSuggestion, toSpeechPCM, voiceKeyAllowed } from "./dictation";
import "./voice-input.css";

export function VoiceShortcut({ settings, change, changeEngine }: {
  settings: Preferences;
  change(code: string): void;
  changeEngine(engine: VoiceEngine): void;
}) {
  const { voiceKey: value = defaultVoiceKey, voiceEngine: engine = "windows" } = settings;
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
        onChange={event => changeEngine(event.currentTarget.value === "deepseek" ? "deepseek" : "windows")}>
        <option value="windows">Windows 本机听写</option>
        <option value="deepseek">DeepSeek 云端听写</option>
      </select>
    </label>
    {engine === "deepseek" && !hasOfficialDeepSeekEndpoint(settings) ?
      <p role="alert">请先在「AI 模型」中为 DeepSeek 配置官方地址 https://api.deepseek.com/v1 和密钥。自定义网关不能用于云端听写。</p> :
      <p>{engine === "deepseek"
        ? "松开后将本次录音上传至 DeepSeek 官方接口，按音频时长计费。使用「AI 模型」中保存的 DeepSeek 密钥。"
        : "录音只在本机处理。"}</p>}
    <p>{waiting && invalid ? "请选择单个字母、数字、空格、功能键或右 Ctrl / Shift，Esc 取消。" :
      "长按快捷键或麦克风说话，松开转文字，Esc 取消。核对文字后再发送。"}</p>
  </div>;
}

type Props = {
  input: RefObject<HTMLTextAreaElement | null>;
  scope: string;
  voiceKey?: string;
  voiceEngine?: VoiceEngine;
  onChange(text: string): void;
};

type Take = {
  id: string;
  origin: "mouse" | "key";
  start: number;
  end: number;
  original: string;
  recorder?: MediaRecorder;
  media?: MediaStream;
  timer?: number;
  released?: boolean;
};

export function VoiceInput({ input, scope, voiceKey = defaultVoiceKey, voiceEngine = "windows", onChange }: Props) {
  const cloud = voiceEngine === "deepseek";
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [suggestion, setSuggestion] = useState<{ from: string; to: string; index: number; draft: string; caret: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const update = useRef(onChange);
  useLayoutEffect(() => { update.current = onChange; });
  const voice = typeof window === "undefined" ? undefined : window.illuminate?.voice;
  const shortcut = voiceKeyAllowed(voiceKey) ? voiceKey : "";
  useEffect(() => {
    const field = input.current;
    const mic = button.current;
    if (!voice || !field || !mic) return;
    let current: Take | undefined;
    let feedback: number | undefined;
    setStatus("");
    setError("");
    setSuggestion(undefined);
    function stopMedia(take: Take) {
      window.clearTimeout(take.timer);
      if (take.recorder?.state === "recording") take.recorder.stop();
      take.media?.getTracks().forEach(track => track.stop());
    }
    function cancel() {
      setSuggestion(undefined);
      if (!current) return;
      const take = current;
      current = undefined;
      stopMedia(take);
      void voice!.cancel(take.id).catch(() => undefined);
      setStatus("");
    }
    function fail(take: Take, cause: unknown) {
      if (take !== current) return;
      cancel();
      const detail = cause instanceof Error ? cause.message.replace(/^Error invoking remote method .*?: Error: /,"") : "";
      if (cause instanceof DOMException) {
        switch (cause.name) {
          case "NotAllowedError": case "SecurityError":
            setError("无法访问麦克风，请检查 Windows 麦克风隐私权限。"); break;
          case "NotFoundError":
            setError("未找到麦克风，请检查录音设备。"); break;
          case "EncodingError":
            setError("未能解码本次录音，请重新录音。"); break;
          default:
            setError("录音失败，请检查麦克风后重试。");
        }
      } else setError(detail || "语音识别失败，请重试。");
      feedback = window.setTimeout(() => setError(""), 5500);
    }
    async function transcribe(take: Take, data: Blob[]) {
      if (current !== take) return;
      try {
        const pcm = await toSpeechPCM(new Blob(data));
        if (current !== take) return;
        const text = await voice!.transcribe(take.id, pcm, voiceEngine);
        if (current !== take) return;
        if (text === undefined) return cancel();
        if (!field?.isConnected || field.disabled || !field.getClientRects().length) return cancel();
        if (field.value !== take.original) throw new Error("草稿已更改，本次听写已取消。");
        const result = insertSpeech(take.original, take.start, take.end, text, field.maxLength);
        const term = speechSuggestion(text);
        if (term) setSuggestion({ ...term, index: take.start + term.index, draft: result.value, caret: result.caret });
        current = undefined;
        setStatus("");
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
        if (!field || field.disabled || !field.getClientRects().length) return cancel();
        if (field.value !== take.original) {
          // A printable trigger's first keystroke is left to the browser on a quick tap.
          const delta = field.value.length - take.original.length + take.end - take.start;
          if (delta !== 1 || field.value.slice(0, take.start) !== take.original.slice(0, take.start) ||
            field.value.slice(take.start + 1) !== take.original.slice(take.end)) return cancel();
          update.current(take.original);
        }
        setStatus("准备麦克风…");
        await voice!.arm(take.id);
        if (current !== take) return;
        const media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
        if (current !== take) { media.getTracks().forEach(track => track.stop()); return; }
        take.media = media;
        const recorder = take.recorder = new MediaRecorder(media);
        const chunks: Blob[] = [];
        recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        recorder.onerror = () => fail(take, new Error("麦克风不可用。"));
        recorder.onstop = () => {
          if (current !== take) return;
          if (!take.released) return fail(take, new Error("录音中断，请检查麦克风。"));
          void transcribe(take, chunks);
        };
        recorder.start();
        setStatus(cloud ? "正在听 · 松开传至 DeepSeek" : "正在听 · 松开转文字");
        take.timer = window.setTimeout(() => release(take.origin), 60000);
      } catch (cause) { fail(take, cause); }
    }
    function press(origin: Take["origin"]) {
      setSuggestion(undefined);
      if (current || !field || field.disabled || !field.getClientRects().length) return;
      window.clearTimeout(feedback);
      setError("");
      const take: Take = current = { id: crypto.randomUUID(), origin, original: field.value,
        start: field.selectionStart, end: field.selectionEnd };
      take.timer = window.setTimeout(() => void record(take), holdDelay);
    }
    function release(origin: Take["origin"]) {
      if (!current || current.origin !== origin || current.released) return;
      if (!current.recorder) return cancel();
      current.released = true;
      setStatus(cloud ? "DeepSeek 正在转写…" : "正在转文字…");
      stopMedia(current);
    }
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSuggestion(undefined);
      if (e.key === "Escape" && current) { e.preventDefault(); e.stopPropagation(); return cancel(); }
      if (current && e.code !== shortcut && !e.repeat) cancel();
      if (!shortcut || e.code !== shortcut || !plainPress(e) || e.defaultPrevented || !field.getClientRects().length) return;
      if (e.target !== field && e.target !== mic && !(e.target === document.body && /^F\d+$/.test(shortcut))) return;
      if (e.repeat || e.key.length !== 1 || e.target !== field || current) e.preventDefault();
      if (!e.repeat) press("key");
    };
    const up = (e: KeyboardEvent) => { if (e.code === shortcut) release("key"); };
    const pointer = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault();
      mic.setPointerCapture(e.pointerId);
      press("mouse");
    };
    const end = () => release("mouse");
    const leave = () => { if (current?.origin === "mouse" && !current.released) cancel(); };
    const click = (e: Event) => { if (!mic.parentElement?.contains(e.target as Node)) cancel(); };
    const form = field.form;
    const listeners = new AbortController();
    const opts = { signal: listeners.signal, capture: true };
    window.addEventListener("keydown", down, opts);
    window.addEventListener("keyup", up, opts);
    window.addEventListener("blur", cancel, {signal:listeners.signal});
    document.addEventListener("visibilitychange", cancel, opts);
    document.addEventListener("pointerdown", click, opts);
    form?.addEventListener("submit", cancel, opts);
    field.addEventListener("input", () => setSuggestion(undefined), opts);
    field.addEventListener("compositionstart", cancel, opts);
    mic.addEventListener("pointerdown", pointer, opts);
    mic.addEventListener("pointerup", end, opts);
    mic.addEventListener("lostpointercapture", leave, opts);
    mic.addEventListener("pointercancel", leave, opts);
    return () => {
      listeners.abort();
      window.clearTimeout(feedback);
      cancel();
    };
  }, [input, scope, shortcut, voice, voiceEngine, cloud]);
  if (!voice) return null;
  const acceptTerm = () => {
    const field = input.current;
    setSuggestion(undefined);
    if (!field || field.disabled || !suggestion || field.value !== suggestion.draft) return;
    const { index, from, to, caret } = suggestion;
    const result = insertSpeech(field.value, index, index + from.length, to, field.maxLength);
    update.current(result.value);
    field.focus({preventScroll:true});
    requestAnimationFrame(() => {
      if (field.value === result.value) field.setSelectionRange(caret, caret);
    });
  };
  return <div className="voice-input">
    <button ref={button} type="button" className="icon-button" aria-label="按住说话" data-active={!!status}
      data-engine={voiceEngine}
      title={"按住说话" + (shortcut ? "（长按 " + keyCaption(shortcut) + "）" : "") +
        (cloud ? " · 松开后上传至 DeepSeek" : " · Windows 本机听写")}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" aria-hidden="true">
        <rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10v1.5a7 7 0 0014 0V10M12 19v3M9 22h6"/>
      </svg>
    </button>
    {(status || error) && <span role="status" data-error={!!error}>{error || status}</span>}
    {suggestion && <span className="voice-term" role="status">
      <button type="button" onClick={acceptTerm} title="仅替换本次听写中的这个词">
        {suggestion.from} → {suggestion.to}
      </button>
      <button type="button" aria-label="保留听写原文" onClick={() => setSuggestion(undefined)}>×</button>
    </span>}
  </div>;
}
