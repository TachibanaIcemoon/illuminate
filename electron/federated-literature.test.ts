import { describe, expect, it, vi } from "vitest";
import { publisherPdf } from "./campus-download.js";
import { lookupPaperCitations, verifyPaperDois } from "./paper-metadata.js";
import {searchWebPapers} from "./web-literature.js";

const doi = "10.9999/test-hplc";
const title = "HPLC methods for chromatography";
const work = {
  id:"https://openalex.org/W123", doi:"https://doi.org/"+doi, display_name:title,
  authorships:[{author:{display_name:"Lin Lee"}}], publication_year:2024, cited_by_count:8,
  abstract_inverted_index:{chromatography:[1],HPLC:[0]},
  primary_location:{source:{display_name:"Analysis"},landing_page_url:"https://example.org/?ticket=private"},
  best_oa_location:{pdf_url:"https://127.0.0.1/paper.pdf"},
};

function network() {
  const requests:URL[] = [];
  const fetchImpl:typeof fetch = async(input,init)=>{
    const url=new URL(String(input));
    requests.push(url);
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    if(url.hostname==="api.openalex.org")return Response.json({results:[work]});
    if(url.hostname==="api.crossref.org")return Response.json({message:{items:[{DOI:doi.toUpperCase(),title:[title],issued:{"date-parts":[[2024]]}}]}});
    if(url.hostname==="www.ebi.ac.uk")return Response.json({resultList:{result:[
      {doi,title,pubYear:"2024",pmid:"775",pmcid:"PMC123"},
    ]}});
    if(url.hostname==="eutils.ncbi.nlm.nih.gov")return Response.json(url.pathname.includes("esearch")?
      {esearchresult:{idlist:["775"]}}:{result:{"775":{title,pubdate:"2024 May",articleids:[{idtype:"doi",value:doi}]}}});
    if(url.hostname==="export.arxiv.org")return new Response('<feed><entry><id>http://arxiv.org/abs/2401.12345v1</id><title>Simulated HPLC peaks</title><published>2021-07-07</published></entry></feed>');
    throw Error("unexpected source");
  };
  return {requests,fetchImpl};
}

describe("native literature sources",()=>{
  it("matches DOI by value, not order, distinguishing a missing identifier and an unavailable registry",async()=>{
    const fetchImpl:typeof fetch=async input=>{
      const u=new URL(String(input));
      if(u.hostname==="api.openalex.org")return Response.json({results:[{...work,doi:"10.1234/other"},work]});
      if(u.hostname==="www.ebi.ac.uk")return Response.json({resultList:{result:[]}});
      return new Response("",{status:u.pathname.endsWith("missing")?404:503});
    };
    const result=await verifyPaperDois(["10.9999/missing",doi,doi.toUpperCase(),"10.9999/busy"],{fetchImpl});
    expect(result.found.map(i=>i.doi)).toEqual([doi]);
    expect(result.found[0].verified?.verifiedSources).toEqual(["openalex"]);
    expect(result.notFound).toEqual(["10.9999/missing"]);
    expect(result.lookupFailed).toEqual(["10.9999/busy"]);
  });
  it("reports the Crossref citation count without inventing papers",async()=>{
    const fetchImpl:typeof fetch=async input=>String(input).includes("openalex")?new Response("",{status:503}):
      Response.json({message:{DOI:doi,title:[title],"is-referenced-by-count":9,reference:[{DOI:"10.9999/ref"}]}});
    const result=await lookupPaperCitations({doi,relation:"both"},{fetchImpl});
    expect(result.citations).toMatchObject({provider:"crossref",total:9,papers:[]});
    expect(result.references?.papers[0].doi).toBe("10.9999/ref");
  });
  it("does not start a search after cancellation",async()=>{
    const fetchImpl=vi.fn(network().fetchImpl);
    await expect(searchWebPapers({query:"HPLC"},{fetchImpl,signal:AbortSignal.abort()})).rejects.toHaveProperty("name","AbortError");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("limits publisher PDF hints to known publisher and DOI pairs",()=>{
    const page = new URL("https://www.nature.com/articles/abc");
    expect(publisherPdf(page,"10.1038/abc")?.href).toBe(page.href+".pdf");
    expect(publisherPdf(page,"10.1002/abc")).toBeUndefined();
    expect(publisherPdf(new URL("https://www.nature.com.example.org/"),"10.1038/abc")).toBeUndefined();
    expect(publisherPdf(new URL("https://link.springer.com"),"10.1007/../invalid")).toBeUndefined();
  });
});
