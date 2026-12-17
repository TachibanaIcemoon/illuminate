import { describe, expect, it } from "vitest";
import { encodeMono, insertSpeech, isDedicatedVoiceKey, keyCaption, plainPress, speechSuggestion, voiceKeyAllowed } from "./dictation";

describe("dictation controls", () => {
  it("offers a term suggestion separately and keeps the original until accepted", () => {
    const text = "请比较二苯甲酮和二苯甲醇的封面机。";
    const suggestion = speechSuggestion(text)!;
    expect(suggestion.from).toBe("封面机");
    expect(text).toContain("封面机");
    const draft = "QA-007 0.05 mg/mL ";
    const index = draft.length + suggestion.index;
    expect(insertSpeech(draft + text, index, index + suggestion.from.length, suggestion.to, 30000).value)
      .toBe(draft + "请比较二苯甲酮和二苯甲醇的峰面积。");
    expect(speechSuggestion("检查封面机器")).toBeUndefined();
    expect(speechSuggestion("保留时间是5.76分钟，浓度0.05 mg/mL。")).toBeUndefined();
    expect(speechSuggestion("请比较二苯甲酮和二苯甲醇的封面肌 HPLC 保留时间")).toMatchObject({ from: "封面肌", to: "峰面积" });
    expect(speechSuggestion("帮我画一个本缺")).toMatchObject({ from: "本缺", to: "苯炔" });
    expect(isDedicatedVoiceKey("F8")).toBe(true);
    expect(isDedicatedVoiceKey("ControlRight")).toBe(true);
    expect(isDedicatedVoiceKey("KeyV")).toBe(false);
    expect(isDedicatedVoiceKey("Space")).toBe(false);
  });
  it("keeps editing keys, modifiers and IME out of normal triggers", () => {
    for (const code of ["F8","F9","KeyV","Digit3","Space","ControlRight","Slash"]) expect(voiceKeyAllowed(code)).toBe(true);
    for (const code of ["Enter","Escape","Tab","Backspace","Delete","MetaLeft","ControlLeft","off"]) expect(voiceKeyAllowed(code)).toBe(false);
    expect(keyCaption("KeyV")).toBe("V");
    expect(keyCaption("Space")).toBe("空格");
    expect(plainPress({code:"KeyV",ctrlKey:true} as KeyboardEvent)).toBe(false);
    expect(plainPress({code:"Space",isComposing:true} as KeyboardEvent)).toBe(false);
  });
  it("replaces a selection and protects the surrounding draft", () => {
    expect(insertSpeech("前待替换后",1,4,"新文字",5)).toEqual({value:"前新文字后",caret:4});
    expect(()=>insertSpeech("前后",1,1,"新文字",4)).toThrow(/过长/);
  });
  it("saturates signed 16-bit samples, rejects taps and bounds IPC size", () => {
    const samples = new Float32Array(16000 * 61);
    samples.set([-1.1,0,1.1]);
    const bytes=encodeMono(samples);
    expect([...bytes.slice(0,6)]).toEqual([0,128,0,0,255,127]);
    expect(bytes.length).toBe(1920000);
    expect(()=>encodeMono(samples.slice(0,100))).toThrow(/太短/);
  });
});
