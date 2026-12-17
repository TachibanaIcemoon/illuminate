import { describe, expect, it, vi } from "vitest";
import { catalogDois, catalogSearch } from "./catalog-search.js";

const record={DOI:"10.9999/XYZ",title:["Model sample"],author:[{given:"Anne",family:"Test"}],
  issued:{"date-parts":[[2024,10,15]]},abstract:"<jats:p>Test abstract.</jats:p>","container-title":["Test journal"]};

describe("built-in public metadata",()=>{
  it("retains verified DOI and authors and honors search restrictions",async()=>{
    const request=vi.fn<typeof fetch>(async()=>Response.json({message:{items:[record,record,{},null]}}));
    const output=await catalogSearch({query:"Model sample",mode:"title",author:"Test",year:"2021-2024"},request);
    expect(output.records).toHaveLength(1);
    expect(output.records[0]).toMatchObject({title:"Model sample",year:2024,authors:["Anne Test"],verified:{doiVerified:true}});
    const url=new URL(String(request.mock.calls[0][0]));
    expect(url.hostname).toBe("api.crossref.org");
    expect(url.searchParams.get("filter")).toContain("until-pub-date:2024");
    expect(url.searchParams.get("query.title")).toBe("Model sample");
    expect(request.mock.calls[0][1]?.credentials).toBe("omit");
    await expect(catalogSearch({query:"private",sources:["cnki"]},request)).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
  it("distinguishes not found, mismatched identifiers and temporary network errors",async()=>{
    const request=vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({message:record}))
      .mockResolvedValueOnce(new Response(null,{status:404}))
      .mockResolvedValueOnce(Response.json({message:record}))
      .mockResolvedValueOnce(new Response(null,{status:429}));
    const result=await catalogDois([record.DOI,record.DOI,"10.9999/notfound","10.9999/wrong","10.9999/busy","10.9999/remainder"],request);
    expect(request).toHaveBeenCalledTimes(4);
    expect(result.found.length).toBe(1);
    expect(result.notFound).toEqual(["10.9999/notfound"]);
    expect(result.lookupFailed).toEqual(["10.9999/wrong","10.9999/busy","10.9999/remainder"]);
  });
});
