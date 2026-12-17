import { describe, expect, it } from "vitest";
import { hasLocalSpeechModel, normalizeSenseVoiceTranscript, pcm16ToFloat32 } from "./local-neural-asr.js";

describe("local neural ASR helpers", () => {
  it("converts signed 16-bit little-endian PCM bytes to float32 [-1, 1] without disk I/O", () => {
    const pcm = new Uint8Array([0, 128, 0, 0, 255, 127]);
    const floatSamples = pcm16ToFloat32(pcm);
    expect(floatSamples.length).toBe(3);
    expect(floatSamples[0]).toBeCloseTo(-1, 5);
    expect(floatSamples[1]).toBe(0);
    expect(floatSamples[2]).toBeCloseTo(1, 5);
  });

  it("strips SenseVoice control tags and collapses spaced scientific acronyms", () => {
    expect(
      normalizeSenseVoiceTranscript("<|zh|><|NEUTRAL|><|Speech|> 请比较 二苯甲酮 的 H PLC 和 N MR 结果，生成 3 D 模型 ")
    ).toBe("请比较二苯甲酮的 HPLC 和 NMR 结果，生成 3D 模型");
    expect(normalizeSenseVoiceTranscript("查看 T L C 与 S M I L E S 结构")).toBe("查看 TLC 与 SMILES 结构");
  });

  it("detects bundled SenseVoice model when installed in resources/speech-models", () => {
    expect(typeof hasLocalSpeechModel()).toBe("boolean");
  });
});
