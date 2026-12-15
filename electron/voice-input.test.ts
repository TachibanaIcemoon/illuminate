import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import type { WebContents } from "electron";
import { allowMicrophone, armVoice, cancelVoice, recognizeSpeech, speechResult, transcribeVoice } from "./voice-input.js";

describe("dictation results", () => {
  it("joins completed phrases and distinguishes silence from a missing recognizer", () => {
    expect(speechResult(0,"第一句\r\n第二句\r\n","")).toBe("第一句 第二句");
    expect(() => speechResult(0,"  ","")).toThrow("没有识别到语音");
    expect(() => speechResult(11,"","")).toThrow("未检测到 Windows 听写引擎");
  });
  it.each([1,10,12,13,14,15,null])("does not recommend installing a language pack for exit %s", code => {
    const run = () => speechResult(code,"","private details");
    expect(run).toThrow();
    expect(run).not.toThrow(/安装|语言包|private details/);
  });
  it("only returns the diagnostic code from the recognizer", () => {
    const run = () => speechResult(14,"","private details\rspeech:0x80004005\r\n");
    expect(run).toThrow(/听写（0x80004005）/);
    expect(run).not.toThrow(/private/);
  });
});

// Native regression test for Windows machines with Chinese TTS and dictation.
// Supply PCM in memory. The test never opens the user's microphone.
it.runIf(process.platform === "win32" && process.env.ILLUMINATE_WINDOWS_SPEECH_TEST === "1")(
  "keeps a final short phrase, multiple phrases, and speech after leading silence", async () => {
    const synthesis = String.raw`
      $ErrorActionPreference = 'Stop'
      $ProgressPreference = 'SilentlyContinue'
      Add-Type -AssemblyName System.Speech
      $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
      $language = [Globalization.CultureInfo]::GetCultureInfo('zh-CN')
      $voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, $language)
      $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
      $out = [IO.MemoryStream]::new()
      $voice.SetOutputToAudioStream($out, $format)
      $voice.Speak('今天天气很好')
      $voice.SetOutputToNull()
      $voice.Dispose()
      $out.WriteTo([Console]::OpenStandardOutput())
      $out.Dispose()
    `;
    const pcm = execFileSync(join(process.env.SystemRoot!, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(synthesis,"utf16le").toString("base64")],
      {windowsHide:true,timeout:12000});
    const recognize = (data: Buffer) => recognizeSpeech(data,new AbortController().signal);
    const silence = (seconds:number) => Buffer.alloc(32000*seconds);
    await expect(recognize(pcm.subarray(0,64000))).resolves.toContain("天气");
    await expect(recognize(Buffer.concat([pcm,silence(2),pcm]))).resolves.toMatch(/天气.*天气/);
    await expect(recognize(Buffer.concat([silence(6),pcm]))).resolves.toContain("天气");
    await expect(recognize(silence(1))).rejects.toThrow("没有识别到语音");
  }, 45000,
);

describe.runIf(process.platform === "win32")("dictation capture permission", () => {
  const id = "30eb4b3c-2a75-45c3-9ecb-fabed325ac18";
  afterEach(() => { cancelVoice(); vi.useRealTimers(); });
  it("treats cancellation as a normal IPC result without returning a late transcript", async () => {
    const owner = Object.assign(new EventEmitter(), { isFocused: () => true }) as unknown as WebContents;
    for (const reason of ["cancel", "destroyed"]) {
      armVoice(owner,id);
      const result = transcribeVoice(owner,id,new Uint8Array(3200),async (_bytes,signal) => {
        if (reason === "cancel") cancelVoice(id);
        else owner.emit("destroyed");
        if (reason === "cancel") signal.throwIfAborted();
        return "late transcription";
      });
      await expect(result).resolves.toBeUndefined();
      expect(owner.listenerCount("destroyed")).toBe(0);
    }
  });
  it("only grants the foreground owner's main frame a single audio request", () => {
    const owner = { isFocused: () => true } as WebContents;
    expect(allowMicrophone(owner,true,["audio"])).toBe(false);
    armVoice(owner,id);
    expect(allowMicrophone({} as WebContents,true,["audio"])).toBe(false);
    expect(allowMicrophone(owner,false,["audio"])).toBe(false);
    expect(allowMicrophone(owner,true,["video","audio"])).toBe(false);
    expect(allowMicrophone(owner,true,["audio"])).toBe(true);
    expect(allowMicrophone(owner,true,["audio"])).toBe(false);
  });
  it("revokes on timeout, cancellation and focus loss", () => {
    vi.useFakeTimers();
    let focus = true;
    const owner = { isFocused: () => focus } as WebContents;
    armVoice(owner,id);
    vi.advanceTimersByTime(11000);
    expect(allowMicrophone(owner,true,["audio"])).toBe(false);
    armVoice(owner,id); cancelVoice(id);
    expect(allowMicrophone(owner,true,["audio"])).toBe(false);
    armVoice(owner,id); focus = false;
    expect(allowMicrophone(owner,true,["audio"])).toBe(false);
  });
});
