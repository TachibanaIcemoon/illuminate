import {describe,expect,it,vi} from "vitest";
import {findPdfTextItemMatches} from "../pdf/pdfReaderUtils";
import {askSelection,numbersDiffer,pageParagraphs,rangeOfPages,targetLanguage,translatePage,
  translationBatches,validateTranslation} from "./translation";
import {askReading,modelText, type ReadingJob} from "./readingModel";
import {locatePassage,paperPageHints,passage,quotedText,visibleSource} from "./passages";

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
  it("glues chemical subscripts, ionic charges, leading isotopes, and inverse-unit superscripts without breaking lines",()=>{
    const atom=(str:string,x:number,y:number,height=12,width?:number,hasEOL=false)=>({
      str,
      ...(width!==undefined?{width}:{}),
      height,
      transform:[1,0,0,1,x,y],
      hasEOL,
    });
    const items=[
      // Leading 13C NMR at start of line + TiO2 + H2O2 + Fe3O4 + Cu2+ + 1650 cm-1
      atom("13",40,724.5,7.5,8),
      atom("C NMR confirmed that TiO",48.4,720,12,132),
      atom("2",180.6,716.2,7.5,4.2),
      atom(" and Fe",185,720,12,36),
      atom("3",221.2,716.2,7.5,4.2),
      atom("O",225.6,720,12,8.5),
      atom("4",234.2,716.2,7.5,4.2),
      atom(" activated H",238.6,720,12,58),
      atom("2",296.8,716.2,7.5,4.2),
      atom("O",301.2,720,12,8.5),
      atom("2",309.9,716.2,7.5,4.2,true),
      // Second line of same paragraph: Cu2+, prose word before 13C NMR, and cm-1
      atom("with Cu",40,705,12,39),
      atom("2+",79.3,709.6,7.5,8.2),
      atom(" sites tracked by",88,705,12,84),
      atom("13",176,709.6,7.5,8),
      atom("C NMR at 1650 cm",184.3,705,12,92),
      atom("-1",276.5,709.6,7.5,8,true),
      atom(".",284.7,705,12,3,true),
    ];

    const paragraphs=pageParagraphs(items);
    expect(paragraphs).toEqual([
      "13C NMR confirmed that TiO2 and Fe3O4 activated H2O2 with Cu2+ sites tracked by 13C NMR at 1650 cm-1.",
    ]);
    expect(numbersDiffer(paragraphs[0],"13C NMR 证实 TiO2 与 Fe3O4 活化 H2O2，Cu2+ 位点在 1650 cm-1 处由 13C NMR 表征。")).toBe(false);
  });
  it("segments 2-column pages interrupted by full-width headers and mid-page figure captions into horizontal bands",()=>{
    const item=(str:string,x:number,y:number,width:number,height=11)=>({
      str,
      width,
      height,
      transform:[1,0,0,1,x,y],
      hasEOL:true,
    });
    // Deliberately interleave left and right columns row-by-row as real PDF streams often do
    const items=[
      item("Selective Photocatalytic Oxidation of Biomass Furans over Bimetallic Oxides",50,760,490,16),
      item("Abstract: Bimetallic single-atom and alloy catalysts enable mild aqueous oxidation with high yield.",50,730,490,10.5),
      // Upper band (y = 690..676): row-interleaved left (x=50..270) and right (x=305..535)
      item("Upper-left band discusses catalyst preparation",50,690,220),
      item("Upper-right band compares turnover frequency",305,690,225),
      item("via incipient wetness impregnation.",50,676,185),
      item("across different calcination temperatures.",305,676,215),
      // Mid-page full-width spanning figure caption (y = 530..516)
      item("Figure 1. Full-width HAADF-STEM characterization and reaction coordinate diagram across both columns",50,530,490,10),
      item("under 1 MPa O2 at 80 °C.",50,516,145,10),
      // Lower band (y = 470..456): row-interleaved left and right
      item("Lower-left band reports recyclability over",50,470,215),
      item("Lower-right band summarizes DFT adsorption",305,470,220),
      item("five consecutive catalytic runs.",50,456,175),
      item("barriers on the active interface.",305,456,185),
    ];

    expect(pageParagraphs(items)).toEqual([
      "Selective Photocatalytic Oxidation of Biomass Furans over Bimetallic Oxides",
      "Abstract: Bimetallic single-atom and alloy catalysts enable mild aqueous oxidation with high yield.",
      "Upper-left band discusses catalyst preparation via incipient wetness impregnation.",
      "Upper-right band compares turnover frequency across different calcination temperatures.",
      "Figure 1. Full-width HAADF-STEM characterization and reaction coordinate diagram across both columns under 1 MPa O2 at 80 °C.",
      "Lower-left band reports recyclability over five consecutive catalytic runs.",
      "Lower-right band summarizes DFT adsorption barriers on the active interface.",
    ]);
  });
  it("preserves IUPAC chemical locants and compound hyphens while healing broken English words across wrapped lines",()=>{
    const line=(str:string,x:number,y:number,height=11)=>({str,height,transform:[1,0,0,1,x,y],hasEOL:true});
    const items=[
      line("The photocata-",40,740),
      line("lytic oxidation of 5-hydroxymethyl-",40,726),
      line("furfural and 5-",40,712),
      line("hydroxymethylfurfural over single-",40,698),
      line("atom and Au-",40,684),
      line("Pd/TiO2 catalysts in propan-",40,670),
      line("2-ol or 1,4-",40,656),
      line("dioxane showed high selec-",40,642),
      line("tivity during trans-",40,628),
      line("fer hydrogenation.",40,614),
    ];

    expect(pageParagraphs(items)).toEqual([
      "The photocatalytic oxidation of 5-hydroxymethylfurfural and 5-hydroxymethylfurfural over single-atom and Au-Pd/TiO2 catalysts in propan-2-ol or 1,4-dioxane showed high selectivity during transfer hydrogenation.",
    ]);
  });
  it("round-trips healed paragraphs and excerpts back to raw PDF text layer items via passage and locatePassage",()=>{
    const atom=(str:string,x:number,y:number,height=11,width?:number,hasEOL=false)=>({
      str,
      ...(width!==undefined?{width}:{}),
      height,
      transform:[1,0,0,1,x,y],
      hasEOL,
    });
    const items=[
      atom("The photocata-",40,720,11,76,true),
      atom("lytic conversion of 5-hydroxymethyl-",40,706,11,178,true),
      atom("furfural over Au-",40,692,11,92,true),
      atom("Pd/TiO",40,678,11,36,false),
      atom("2",76.3,674.8,7.5,4.2,false),
      atom(" gave 96% selec-",81,678,11,84,true),
      atom("tivity at 1650 cm",40,664,11,88,false),
      atom("-1",128.3,668.2,7.5,7.5,false),
      atom(".",136,664,11,3,true),
    ];
    const rawLayerStrings=items.map(i=>i.str);

    const paragraphs=pageParagraphs(items);
    expect(paragraphs).toEqual([
      "The photocatalytic conversion of 5-hydroxymethylfurfural over Au-Pd/TiO2 gave 96% selectivity at 1650 cm-1.",
    ]);

    // 1. PdfReader -> PdfPage click-to-locate flow: passage(page, pair.original) -> findPdfTextItemMatches(snapshot.textItems, target.quote)
    const target=passage(3,paragraphs[0]);
    expect(target.pageNumber).toBe(3);
    const pdfLayerMatches=findPdfTextItemMatches(rawLayerStrings,target.quote);
    expect(pdfLayerMatches).toHaveLength(1);
    expect(pdfLayerMatches[0].segments[0].itemIndex).toBe(0);
    expect(pdfLayerMatches[0].segments.at(-1)?.itemIndex).toBe(items.length-1);

    // 2. Direct locatePassage on arbitrary healed sub-quotes (both overload orders)
    const locatedChem=locatePassage(items,"5-hydroxymethylfurfural over Au-Pd/TiO2 gave 96% selectivity",3);
    expect(locatedChem?.pageNumber).toBe(3);
    expect(locatedChem?.matches).toHaveLength(1);
    expect(findPdfTextItemMatches(rawLayerStrings,locatedChem!.quote)).toHaveLength(1);

    const locatedByPageFirst=locatePassage(3,"photocatalytic conversion of 5-hydroxymethylfurfural",rawLayerStrings);
    expect(locatedByPageFirst?.matches).toHaveLength(1);
    expect(locatedByPageFirst?.matches[0].segments.map(s=>s.itemIndex)).toEqual([0,1,2]);
    expect(findPdfTextItemMatches(rawLayerStrings,locatedByPageFirst!.quote)).toHaveLength(1);

    // 3. Rejects altered numbers / unattested quotes
    expect(locatePassage(items,"Au-Pd/TiO2 gave 99% selectivity",3)).toBeUndefined();

    // 4. Interleaved 2-column stream round-trip without bleeding into the neighboring column
    const twoColItems=[
      atom("Left column cata-",40,700,11,95,true),
      atom("Right column unrelated text.",310,700,11,150,true),
      atom("lytic yield was 88%.",40,686,11,110,true),
      atom("Right column second line.",310,686,11,140,true),
    ];
    const twoColParagraphs=pageParagraphs(twoColItems);
    expect(twoColParagraphs).toEqual([
      "Left column catalytic yield was 88%.",
      "Right column unrelated text. Right column second line.",
    ]);
    const leftLocated=locatePassage(twoColItems,twoColParagraphs[0],2);
    expect(leftLocated?.matches[0].segments.map(s=>s.itemIndex)).toEqual([0,2]);
    const leftTarget=passage(2,twoColParagraphs[0]);
    expect(findPdfTextItemMatches(twoColItems.map(i=>i.str),leftTarget.quote).length).toBeGreaterThan(0);

    // 5. visibleSource accepts healed line-wrap quotes and maps to verbatim source text
    expect(visibleSource("The photocata-\nlytic yield was 72% at 50 C.","photocatalytic yield was 72%"))
      .toBe("photocata- lytic yield was 72%");
    expect(visibleSource("The photocata-\nlytic yield was 72% at 50 C.","photocatalytic yield was 85%"))
      .toBeUndefined();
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
