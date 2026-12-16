export const defaultVoiceKey = "F8";
export const holdDelay = 300;
export const dedicatedHoldDelay = 45;
export const tailPaddingMs = 150;

export function voiceKeyAllowed(code: string) {
  return /^(?:F(?:[1-9]|1[0-9]|2[0-4])|Key[A-Z]|Digit[0-9]|Numpad[0-9]|Space|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Insert|ScrollLock|Pause|ControlRight|ShiftRight)$/.test(code);
}

/** Non-character hotkeys that can safely trigger dictation from anywhere in the workspace. */
export function isDedicatedVoiceKey(code: string) {
  return /^(?:F(?:[1-9]|1[0-9]|2[0-4])|Insert|ScrollLock|Pause|ControlRight|ShiftRight)$/.test(code);
}

export function keyCaption(code: string) {
  const labels: Record<string, string> = { Space: "空格", ControlRight: "右 Ctrl", ShiftRight: "右 Shift",
    Minus: "-", Equal: "=", Backquote: "`", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
    Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/" };
  return labels[code] ?? code.replace(/^(Key|Digit)/, "");
}

export function plainPress(event: KeyboardEvent) {
  return !event.isComposing && !event.metaKey && !event.altKey &&
    (!event.shiftKey || event.code === "ShiftRight") && (!event.ctrlKey || event.code === "ControlRight");
}

export function insertSpeech(value: string, start: number, end: number, text: string, max: number) {
  const updated = value.slice(0, start) + text + value.slice(end);
  if (max > 0 && updated.length > max) throw new Error("输入内容过长，请缩短后再试。");
  return { value: updated, caret: start + text.length };
}

const HOMOPHONE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/封面机(?!器|构|械)|封面肌|封面几|蜂面积|峰面机|峰面集|封面积/, "峰面积"],
  [/本缺|苯缺/, "苯炔"],
  [/二本甲酮|二人甲虫|二人甲酮|二苯甲同/, "二苯甲酮"],
  [/二本甲醇|二人甲醇/, "二苯甲醇"],
  [/洗脱机(?!器|构|械)|洗脱记/, "洗脱剂"],
];

// Offer a reviewable alternative for homophones. Never edit the ASR result,
// the surrounding draft, chemical names or measurements without user input.
export function speechSuggestion(text: string) {
  let earliest: { from: string; to: string; index: number } | undefined;
  for (const [pattern, replacement] of HOMOPHONE_RULES) {
    const match = pattern.exec(text);
    if (match && (!earliest || match.index < earliest.index)) {
      earliest = { from: match[0], to: replacement, index: match.index };
    }
  }
  return earliest;
}

export function encodeMono(samples: Float32Array) {
  const length = Math.min(samples.length, 60 * 16000);
  if (length < 1600) throw new Error("录音太短，请在听写提示出现后说话。");
  const bytes = new Uint8Array(length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return bytes;
}

export async function toSpeechPCM(audio: Blob) {
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const decoded = await ctx.decodeAudioData(await audio.arrayBuffer());
  if (decoded.numberOfChannels <= 1) {
    return encodeMono(decoded.getChannelData(0));
  }
  const channels = decoded.numberOfChannels;
  const mixed = new Float32Array(decoded.length);
  for (let ch = 0; ch < channels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < decoded.length; i++) {
      mixed[i] += data[i] / channels;
    }
  }
  return encodeMono(mixed);
}
