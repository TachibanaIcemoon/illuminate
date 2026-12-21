import {describe,expect,it,vi} from "vitest";
import {askSelection,numbersDiffer,pageParagraphs,rangeOfPages,targetLanguage,translatePage,
  translationBatches,validateTranslation} from "./translation";
import {askReading,modelText, type ReadingJob} from "./readingModel";
import {paperPageHints,visibleSource} from "./passages";

const sample=["Sample A was monitored for 2 h.","The measured yield was 82%."];
const translations=[{id:2,text:"测得产率为 82%。"},{id:1,text:"对样品 A 监测了 2 h。"}];
const job=(response:string):ReadingJob=>({ask:vi.fn().mockResolvedValue(response),progress:vi.fn(),signal:new AbortController().signal});

describe("paragraphs and page references",()=>{
  it("keeps wrapped lines, headings, and separate column starts in order",()=>{
    const line=(str:string,x:number,y:number,height=12)=>({str,height,transform:[1,0,0,1,x,y],hasEOL:true});
    expect(pageParagraphs([line("Method",40,760,20),line("A sample was",40,720),line("measured.",40,705),
      line("New paragraph.",40,661),line("Right column",300,770)]))
      .toEqual(["Method","A sample was measured.","New paragraph.","Right column"]);
    expect(pageParagraphs([null,{str:"   "}])).toEqual([]);
    const long=pageParagraphs([line("ABC ".repeat(610),12,11)]);
    expect(long.every(s=>s.length<=760)).toBe(true);
    expect(long.join(" ")).toBe("ABC ".repeat(610).trim());
  });
  it("preserves scientific signs and flags any numeric change",()=>{
    expect(numbersDiffer("−0.8 eV at 300 K, yield 80%","300 K 时 -0.8 eV，80 %")).toBe(false);
    expect(numbersDiffer("0.8%","8%")).toBe(true);
    expect(numbersDiffer("80%","80")).toBe(true);
    expect(numbersDiffer("-2","2")).toBe(true);
    expect(numbersDiffer("5e-3","5e+3")).toBe(true);
    expect(numbersDiffer("35 °C after 3 h","3 小时后 35 ℃")).toBe(false);
    expect(numbersDiffer("3 h","3 min")).toBe(true);
    expect(targetLanguage("化学反应动力学")).toBe("en");expect(targetLanguage("Kinetics")).toBe("zh");
  });
  it("navigates valid references only and verifies exact quotes locally",()=>{
    expect(paperPageHints("see [p.2], [p. 9], [p.2] [page 1] [第3页] [p.0]",3)).toEqual([2,1,3]);
    expect(visibleSource("Yield  72%\n at 50 C","72% at 50 C")).toBe("72% at 50 C");
    expect(visibleSource("Yield 72%","83%")).toBeUndefined();
  });
});

describe("bounded, explicit translation",()=>{
  it("joins by segment ID and rejects invented IDs or missing translations",()=>{
    const batch=translationBatches(sample)[0];
    const aligned=validateTranslation(batch,{translations});
    expect(aligned[0].translation).toEqual(translations[1].text);
    expect(aligned.every(pair=>!pair.numericMismatch)).toBe(true);
    for(const bad of [[translations[0]],[translations[1],translations[1]],[translations[0],{id:5,text:"a"}],
      [{id:1,text:""},translations[0]]])expect(()=>validateTranslation(batch,{translations:bad})).toThrow(/编号/);
  });
  it("reuses complete pages, validates ranges and resumes from successful chunks",async()=>{
    expect(rangeOfPages(2,4,5)).toEqual([2,3,4]);
    for(const range of [[0,1],[1,9],[2,1],[1.5,3]])expect(()=>rangeOfPages(range[0],range[1],5)).toThrow();
    const input=job(JSON.stringify({translations}));
    const result=await translatePage(sample,"zh",input,vi.fn());
    const restored=await translatePage(sample,"zh",input,vi.fn(),result);
    expect(restored).toEqual(result);expect(input.ask).toHaveBeenCalledTimes(1);
    expect(translationBatches(Array.from({length:53},()=>"page")).map(b=>b.length)).toEqual([20,20,13]);
    expect(translationBatches(Array.from({length:9},()=>"y".repeat(750)))).toHaveLength(3);
  });
  it("sends only the selection and explicit question",async()=>{
    const input=job("A concise answer");
    const response=await askSelection("question","Selected words","Why?",input);
    expect(response.text).toBe("A concise answer");
    const payload=vi.mocked(input.ask).mock.calls[0][1];
    expect(payload).toEqual({selection:"Selected words",question:"Why?"});
    await expect(askSelection("explain","x".repeat(9001),"",input)).rejects.toThrow(/选段/);
    await expect(askSelection("question","xx"," ",input)).rejects.toThrow(/请输入/);
    expect(input.ask).toHaveBeenCalledTimes(1);
  });
  it("cancels only its own request and discards late output",async()=>{
    let resolve!:(value:string)=>void;
    const ai={cancel:vi.fn().mockResolvedValue(undefined),generate:vi.fn(()=>new Promise<string>(r=>resolve=r))};
    const controller=new AbortController();
    const result=askReading(ai,controller.signal,"test",{content:"hello"});
    controller.abort();resolve("late");
    await expect(result).rejects.toMatchObject({name:"AbortError"});
    const scope=ai.cancel.mock.calls[0][0];
    expect(scope).toMatch(/^desk-[\da-f-]{36}$/);
    expect(ai.generate.mock.calls[0]).toContain(scope);
    expect(ai.cancel).toHaveBeenCalledOnce();
  });
  it("redacts local identities and rejects credential-like text before a call",async()=>{
    expect(modelText("Contact reader@example.invalid or C:\\Users\\priv\\file.pdf")).not.toMatch(/reader|priv/);
    const ai={generate:vi.fn(),cancel:vi.fn()};
    await expect(askReading(ai,new AbortController().signal,"system",{token:"password = dummy"})).rejects.toThrow(/凭据/);
    await expect(askReading(ai,new AbortController().signal,"test",{segment:'"access_token": "private-test"'})).rejects.toThrow(/凭据/);
    expect(modelText("See https://example.invalid/data?sig=private and notes")).not.toMatch(/invalid|private/);
    expect(modelText("Sample at 20 C for 2 h — 3.5 mmol/L")).toContain("3.5 mmol/L");
    for(const prefix of ["github","gitlab"]){
      const dummy=[prefix,"pat","synthetic-value-for-testing"].join("_");
      await expect(askReading(ai,new AbortController().signal,"test",{segment:dummy})).rejects.toThrow(/凭据/);
    }
    expect(ai.generate).not.toHaveBeenCalled();
  });
});
