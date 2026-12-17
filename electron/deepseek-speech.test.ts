import { describe, expect, it, vi } from "vitest";
import { defaultPreferences, type Preferences } from "../src/shared/models.js";
import { parsePreferences } from "./library-schema.js";
import { transcribeDeepSeek } from "./deepseek-speech.js";

const pcm = new Uint8Array(32000);
pcm.set([255, 127, 0, 128, 0, 0]);
const draft = "HPLC 峰面积 5.76 min，浓度 0.05 mg/mL，样品 QA-007。";
function setup() {
  const settings: Preferences = { ...defaultPreferences, voiceEngine: "deepseek" };
  const key = vi.fn(async () => "fake-speech-key");
  const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({text: draft, duration_ms:1000}));
  const controller = new AbortController();
  const run = (bytes: Uint8Array = pcm) => transcribeDeepSeek(bytes, controller.signal, {
    key, preferences: async () => settings, fetchImpl,
  });
  return {settings,key,controller,fetchImpl,run};
}

describe("DeepSeek speech input", () => {
  it("keeps local defaults and requires a saved opt-in", async () => {
    const {settings,run,key,fetchImpl} = setup();
    expect(parsePreferences(settings).voiceEngine).toBe("deepseek");
    expect(parsePreferences({...settings,voiceEngine:"windows"}).voiceEngine).toBe("windows");
    expect(parsePreferences({...settings,voiceEngine:"sensevoice"}).voiceEngine).toBe("sensevoice");
    expect(parsePreferences({...settings,voiceEngine:"other"}).voiceEngine).toBeUndefined();
    for (const choice of [undefined, "windows"] as const) {
      settings.voiceEngine = choice;
      await expect(run()).rejects.toThrow("未开启");
    }
    expect(key).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts one WAV, no transcript or chat, and returns unedited dictation independently of chat provider", async () => {
    const {run,settings,fetchImpl} = setup();
    settings.provider="openai";
    await expect(run()).resolves.toBe(draft);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, request] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe("https://api.deepseek.com/v1/tools/asr");
    expect(request).toMatchObject({
      method:"POST", credentials:"omit", redirect:"error", cache:"no-store",
      headers:{authorization:"Bearer fake-speech-key"},
    });
    const body = request!.body as FormData;
    expect([...body.keys()]).toEqual(["file"]);
    const file = body.get("file") as File;
    expect(file.type).toBe("audio/wav");
    expect(file.name).toBe("dictation.wav");
    const wav = Buffer.from(await file.arrayBuffer());
    expect(wav.toString("ascii",0,4)).toBe("RIFF");
    expect(wav.readUInt32LE(4)).toBe(wav.length-8);
    expect(wav.toString("ascii",8,16)).toBe("WAVEfmt ");
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.toString("ascii",36,40)).toBe("data");
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it.each(["https://third-party.test/v1","https://api.deepseek.com.evil.test/v1","http://api.deepseek.com/v1",
    "https://api.deepseek.com:8443/v1","https://other@api.deepseek.com/v1","not-a-url"])(
    "never reads credentials or posts when DeepSeek uses a different base %s", async baseURL => {
      const {settings,key,fetchImpl,run}=setup();
      settings.configurations={deepseek:{baseURL,model:"ignored"}};
      await expect(run()).rejects.toThrow("官方地址");
      expect(key).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  it("does not send invalid PCM, cancelled requests or keyless recordings", async () => {
    const {run,controller,fetchImpl,key}=setup();
    for (const size of [0,3,1920002]) await expect(run(new Uint8Array(size))).rejects.toThrow("录音");
    expect(key).not.toHaveBeenCalled();
    key.mockResolvedValueOnce("  ");
    await expect(run()).rejects.toThrow("API Key");
    key.mockImplementationOnce(async () => { controller.abort(); return "do-not-send"; });
    await expect(run()).rejects.toMatchObject({name:"AbortError"});
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("ignores a late server result after cancellation", async () => {
    const {run,controller,fetchImpl}=setup();
    fetchImpl.mockImplementationOnce(async (_url,req)=>{
      controller.abort();
      expect(req?.signal?.aborted).toBe(true);
      return Response.json({text:"must not be inserted"});
    });
    await expect(run()).rejects.toMatchObject({name:"AbortError"});
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it.each([400,401,402,403,408,413,429,503,504])("reports HTTP %d without raw content or repeats", async status=>{
    const {run,fetchImpl}=setup();
    fetchImpl.mockResolvedValueOnce(new Response("private upstream data",{status}));
    const failure = await run().catch((e:Error)=>e.message);
    expect(failure).toContain(String(status));
    expect(failure).not.toMatch(/fake-speech-key|private/);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("distinguishes an empty transcript from an invalid response and network errors",async()=>{
    const {run,fetchImpl}=setup();
    fetchImpl.mockResolvedValueOnce(Response.json({text:" "}))
      .mockResolvedValueOnce(new Response("not json"))
      .mockRejectedValueOnce(new TypeError("net::ERR_PROXY_CONNECTION_FAILED private-proxy"));
    await expect(run()).rejects.toThrow("没有识别到语音");
    await expect(run()).rejects.toThrow("转写文本");
    await expect(run()).rejects.toThrow("系统代理");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
