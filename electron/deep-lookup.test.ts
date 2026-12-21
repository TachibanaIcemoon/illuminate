import { describe, expect, it, vi } from "vitest";
import {deepLookup} from "./deep-lookup.js";
import type { DeepLookup } from "../src/shared/deep-research.js";

const request:DeepLookup={channel:"web",requestId:"example",query:"regression analysis"};
const link="https://example.org/report";
const html='<h2><a href="'+link+'">Study</a></h2><h2><a href="https://localhost/not-public">Do not open</a></h2>';
const excerpt="Linear regression analysis can model a relationship under the following assumptions.";

describe("public discovery for deep research",()=>{
  it("reads only returned, safe web pages and reports PDF pages",async()=>{
    const read=vi.fn(async (url:string)=>({url,pages:["Introduction",excerpt]}));
    const fetchImpl=vi.fn<typeof fetch>(async()=>new Response(html));
    const result=await deepLookup(request,{read,fetchImpl});
    expect(result.sources).toMatchObject([{kind:"pdf",url:link,page:2,text:excerpt}]);
    expect(read).toHaveBeenCalledOnce();expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0][1]?.credentials).toBe("omit");
    expect((await deepLookup({...request,exclude:[link]},{read,fetchImpl})).sources).toHaveLength(0);
    expect(read).toHaveBeenCalledOnce();
  });
  it("does not treat a login challenge, unrelated page, or search snippet as evidence",async()=>{
    for(const text of ["Verify you are human "+excerpt,"A page entirely about a different topic with no relevant terms.", ""]){
      const result=await deepLookup(request,{read:async url=>({url,html:text}),fetchImpl:async()=>new Response(html)});
      expect(result.sources).toEqual([]);
    }
  });
  it("keeps papers as abstract or title when the publisher provides no content",async()=>{
    const fetchImpl:typeof fetch=async target=>String(target).includes("openalex")?Response.json({results:[
      {doi:"10.9999/abc",title:"Regression analysis",abstract_inverted_index:{Regression:[0],notes:[1]}},
      {doi:"10.9999/second",title:"Regression models"}]}):new Response("");
    const result=await deepLookup({...request,channel:"papers"},{fetchImpl,read:async()=>{throw Error("login");}});
    expect(result.sources.map(s=>s.kind)).toEqual(["abstract","title"]);
    expect(result.sources[1].text).toBe("");
  });
  it("does not start network requests for private input or cancelled jobs",async()=>{
    const fetchImpl=vi.fn<typeof fetch>();
    for(const query of ["https://domain.example/article","someone@example.com","password=abc","test github-pat-example","c:\\private\\report.pdf"])
      await expect(deepLookup({...request,query},{fetchImpl})).rejects.toThrow();
    await expect(deepLookup(request,{fetchImpl,signal:AbortSignal.abort()})).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
