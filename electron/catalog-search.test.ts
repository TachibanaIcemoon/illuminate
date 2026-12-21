import { describe, expect, it, vi } from "vitest";
import { catalogDois } from "./doi-lookup.js";

const record={DOI:"10.9999/XYZ",title:["Model sample"],author:[{given:"Anne",family:"Test"}],
  issued:{"date-parts":[[2024,10,15]]},abstract:"<jats:p>Test abstract.</jats:p>","container-title":["Test journal"]};

describe("built-in public metadata",()=>{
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
