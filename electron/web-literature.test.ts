import { describe,it,expect,vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { paperCount,withoutPaperCount } from "../src/shared/literature/intent.js";
import { literatureChannels } from "../src/shared/literature/types.js";
import { searchWebPapers,searchPassages,responseLinks,webLinks } from "./web-literature.js";
import { webLink } from "./paper-metadata.js";
import { publicIP,findExcerpt,readPublicPDF,articleRecord } from "./public-article.js";

const work=(n:number)=>({id:"https://openalex.org/W"+n,doi:"10.1234/fixture-"+n,title:"Quantum optics "+n,publication_year:2025,
  primary_location:{landing_page_url:"https://journal.example.org/optics/"+n},abstract_inverted_index:{Quantum:[0],optics:[1]}});
const fixture=(total:number):typeof fetch=>async (target,init)=>{
  const url=new URL(String(target));
  expect(init?.credentials).toBe("omit");
  if(url.hostname.endsWith("bing.com"))return new Response("");
  if(url.hostname!=="api.openalex.org")throw Error("Unexpected network");
  const size=Number(url.searchParams.get("per_page")),page=Number(url.searchParams.get("page"));
  expect(page).toBeGreaterThan(0);
  expect(url.searchParams.has("cursor")).toBe(false);
  return Response.json({meta:{count:total},results:Array.from({length:Math.min(size,Math.max(0,total-size*(page-1)))},(_,i)=>work(i+size*(page-1)))});
};

describe("Natural-language paper quantities",()=>{
  for(const [text,count] of [["查论文",12],["2024年的文献",12],["近三年HPLC分析，5组反应",12],["找1篇",1],
    ["找十二篇",12],["给我找二十五篇图神经网络文献",25],["再查一百零三篇",103],["找两百五十篇文章",250],["找２０篇",20],
    ["找2025年发表的３２篇",32],["find 34 recent studies on physics",34],["第5篇的摘要",12],["我要10篇，改为18篇",18],
    ["10.1234/2025",12],["give me 83 papers",83]] as const)it(text,()=>expect(paperCount(text)).toBe(count));
  it("keeps years and scientific parameters while extracting counts",()=>{
    expect(withoutPaperCount("找 2023 年的 23 篇 CO2 论文")).toContain("2023 年的 CO2");
    expect(paperCount("12篇",203)).toBe(203);
    expect(()=>paperCount("",0)).toThrow();
  });
});
describe("Web discovery and public reading",()=>{
  it("removes CLI, saved-login and automatic downloading from IPC",()=>{
    expect(Object.keys(literatureChannels).join(",")).not.toMatch(/enqueue|retryDownload|installOrUpdate|Cli|saveCampusAccount|signInCampusAccount/);
  });
  it("defaults to twelve and continues past multiple pages with duplicate exclusions",async()=>{
    const deps={fetchImpl:fixture(300)};
    const first=await searchWebPapers({query:"quantum optics"},deps);
    expect(first.records).toHaveLength(12);
    const exclude=first.records.map(p=>p.doi);
    const next=await searchWebPapers({query:"quantum optics",maxResults:215,exclude},deps);
    expect(new Set(next.records.map(p=>p.doi)).size).toBe(215);
    expect(next.records.every(p=>!exclude.includes(p.doi))).toBe(true);
    expect(next.records[0].url).toBe("https://journal.example.org/optics/12");
  });
  it("reports actual count when the search runs out",async()=>{
    const result=await searchWebPapers({query:"quantum optics",maxResults:31},{fetchImpl:fixture(3)});
    expect(result.records).toHaveLength(3);
    expect(result.warnings.join("")).toContain("实际找到 3 篇");
  });
  it("reads public metadata and ignores model-supplied links in plain text",async()=>{
    const url="https://journal.example.org/article/1";
    const response={output:[{type:"web_search_call",action:{sources:[{url}]}},{type:"message",content:[
      {text:"[fake](https://fiction.example.org/)",annotations:[{type:"url_citation",url,title:"Quantum optics"}]}]}]};
    expect(responseLinks(response).map(l=>l.url)).toEqual([url]);
    const key=vi.fn(async()=>"synthetic");
    const fetchImpl:typeof fetch=async(input,init)=>{
      if(!String(input).includes("openai.com"))return fixture(0)(input,init);
      expect(String(input)).toBe("https://api.openai.com/v1/responses");
      expect(init?.redirect).toBe("error");
      expect(JSON.parse(String(init?.body))).toMatchObject({store:false,tools:[{type:"web_search"}]});
      expect(String(init?.body)).not.toMatch(/synthetic|Cookie|school|workspace/i);
      return Response.json(response);
    };
    const read=vi.fn(async (link:string)=>({url:link,html:'<meta name="citation_title" content="Quantum optics"><meta name="citation_doi" content="10.1234/xyz">'}));
    const discovered=await searchWebPapers({query:"quantum optics",maxResults:1},{engine:"openai",key,fetchImpl,read});
    expect(discovered.records).toMatchObject([{url,doi:"10.1234/xyz",title:"Quantum optics"}]);
    expect(read).toHaveBeenCalledTimes(1);
    await searchWebPapers({query:"quantum optics"},{key,fetchImpl:fixture(1),read});
    expect(key).toHaveBeenCalledOnce();
    expect(webLinks('<h2><a href="'+url+'">Quantum <strong>optics</strong></a></h2>')).toEqual([{url,title:"Quantum optics"}]);
  });
  it("rejects non-articles and local networks",()=>{
    expect(articleRecord({url:"https://www.example.org/",html:"<title>Home</title>"},"test")).toBeUndefined();
    for(const value of ["http://localhost/test","file:///a","https://127.0.0.1/","https://user:pass@doi.org/",
      "https://test.org/page?ticket=token","https://test.org/page?code=private"])expect(webLink(value)).toBeUndefined();
    for(const ip of ["127.0.0.1","::1","169.254.169.254","192.168.0.1","10.0.0.1","172.16.0.1"])expect(publicIP(ip)).toBe(false);
    expect(publicIP("1.1.1.1")).toBe(true);
  });
  it("keeps the difference between an abstract and a PDF passage with page number",async()=>{
    const doc=await PDFDocument.create();doc.addPage().drawText("Title");
    doc.addPage().drawText("Quantum optics example. This open paper is a synthetic test of matching evidence in a pdf.",{x:10,y:660,size:10});
    const signal=new AbortController().signal;
    const source={...await readPublicPDF(await doc.save(),signal),url:"https://journal.example.org/paper.pdf"};
    expect(findExcerpt(source,"quantum optics")?.section).toBe("PDF 第 2 页");
    const r=await searchPassages({query:"quantum optics",limit:2},{fetchImpl:fixture(2),read:async url=>{
      if(url.endsWith("0"))return source;
      throw Error("subscription");
    }});
    expect(r.items.map(i=>i.contentKind)).toEqual(["body","abstract"]);
  });
});
