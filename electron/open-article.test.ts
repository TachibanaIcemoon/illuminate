import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openArticle, openIndexedArticle, openRepositoryArticle, readArchiveSupplement } from "./open-article.js";

const doi = "10.9999/fixture";
const pdf = Buffer.from("%PDF-1.5\nQA synthetic file\n%%EOF\n");
const metadata = {
  doi, pmcid:"PMC98765", version:3, is_pmc_openaccess:true, is_retracted:false, is_manuscript:false,
  pdf_url:"s3://pmc-oa-opendata/PMC98765.3/PMC98765.3.pdf?md5="+createHash("md5").update(pdf).digest("hex"),
};

function provider(overrides = {}) {
  return vi.fn(async (input: RequestInfo|URL, init?: RequestInit) => {
    expect(init?.redirect).toBe("error");
    expect(init?.credentials).toBe("omit");
    const url = new URL(String(input));
    expect(url.hostname).toBe("pmc-oa-opendata.s3.amazonaws.com");
    if (url.pathname==="/") return new Response("<Prefix>PMC98765.2/</Prefix><Prefix>PMC98765.3/</Prefix>");
    if (url.pathname.endsWith(".json")) return Response.json({...metadata,...overrides});
    expect(url.pathname).toBe("/PMC98765.3/PMC98765.3.pdf");
    return new Response(pdf);
  });
}

describe("open-access download for a selected citation",()=>{
  let directory:string;
  beforeEach(async()=>{
    directory=await mkdtemp(join(await realpath(tmpdir()),"illuminate-open-article-"));
  });
  afterEach(async()=>{
    const dir=await realpath(directory);
    if (dir!==directory || dirname(dir)!==await realpath(tmpdir()) ||
      !basename(dir).startsWith("illuminate-open-article-")) throw Error("Unexpected test path");
    await rm(dir,{recursive:true,maxRetries:4});
  });
  it("chooses the newest PMC version, verifies the PDF and reuses identical content",async()=>{
    const fetcher=provider();
    const result=await openArticle(fetcher,doi,"PMC98765",directory);
    expect(result?.source).toBe("pmc-open-access");
    expect(await readFile(result!.path)).toEqual(pdf);
    expect((await openArticle(fetcher,doi,"PMC98765",directory))?.path).toBe(result!.path);
  });
  it.each([{doi:"10.9999/wrong"},{is_pmc_openaccess:false},{is_manuscript:true},{is_retracted:true},
    {version:1},{pdf_url:"https://example.test/other.pdf"}])("rejects mismatched or unavailable metadata %o",async patch=>{
    const fetcher=provider(patch);
    expect(await openArticle(fetcher,doi,"PMC98765",directory)).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("rejects damaged, truncated or non-PDF replies and never overwrites another file",async()=>{
    const corrupt=provider({pdf_url:metadata.pdf_url.replace(/md5=.+/,"md5="+"0".repeat(32))});
    await expect(openArticle(corrupt,doi,"PMC98765",directory)).rejects.toThrow("校验");
    const article="10.21105/joss.00024";
    await expect(openArticle(async()=>new Response("<html/>"),article,undefined,directory)).rejects.toThrow("PDF");
    const saved=await openArticle(async()=>new Response(pdf),article,undefined,directory);
    await expect(openArticle(async()=>new Response("%PDF-1.5\nother\n%%EOF"),article,undefined,directory)).rejects.toThrow();
    expect(await readFile(saved!.path)).toEqual(pdf);
  });
  it("does not fetch untrusted identifiers or canceled tasks",async()=>{
    const fetcher=provider();
    expect(await openArticle(fetcher,doi,"PMC1234/../../",directory)).toBeUndefined();
    await expect(openArticle(fetcher,doi,"PMC98765",directory,AbortSignal.abort())).rejects.toMatchObject({name:"AbortError"});
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("resolves an arXiv DOI to the official preprint endpoint",async()=>{
    const fetcher=vi.fn(async()=>new Response(pdf));
    const saved=await openArticle(fetcher,"10.48550/arXiv.1511.08458",undefined,directory);
    expect(fetcher).toHaveBeenCalledWith("https://arxiv.org/pdf/1511.08458",
      expect.objectContaining({redirect:"error",credentials:"omit"}));
    expect(saved?.source).toBe("arxiv");
    expect(await readFile(saved!.path)).toEqual(pdf);
  });
  it("pins Research Square downloads to the cited version even when the metadata advertises latest.pdf",async()=>{
    const doi="10.21203/rs.3.rs-123456/v2";
    const base="https://www.researchsquare.com/article/rs-123456";
    const asset="https://assets-eu.researchsquare.com/files/rs-123456/v2/00000000-0000-4000-abcd-000000000001.pdf?c=1789001234";
    const hops:string[]=[];
    const mock=async(input:RequestInfo|URL,options?:RequestInit)=>{
      const url=String(input);
      hops.push(url);
      expect(options).toMatchObject({credentials:"omit",redirect:"manual"});
      if (url===base+"/v2") return new Response('<meta name="citation_doi" content="'+doi+'">'+
        '<meta name="citation_pdf_url" content="'+base+'/latest.pdf">');
      if (url===base+"/v2.pdf") return Response.redirect(asset,302);
      if (url===asset) return new Response(pdf);
      throw Error("unexpected resource");
    };
    const result=await openRepositoryArticle(mock,doi,directory);
    expect(hops).toEqual([base+"/v2",base+"/v2.pdf",asset]);
    expect(result).toMatchObject({source:"researchsquare",isPreprint:true});
    expect(await readFile(result!.path)).toEqual(pdf);
  });
  it("rejects an unrelated Research Square page, a different version, or an unverified redirect",async()=>{
    const doi="10.21203/rs.3.rs-123456/v1";
    const asset="https://assets-eu.researchsquare.com/files/rs-123456/v1/00000000-0000-4000-abcd-000000000001.pdf";
    const page='<meta name="citation_doi" content="'+doi+'">';
    const wrong=vi.fn(async()=>new Response(page.replace("v1","v2")));
    await expect(openRepositoryArticle(wrong,doi,directory)).rejects.toMatchObject({code:"source_mismatch"});
    await expect(openRepositoryArticle(wrong,doi+"/other",directory)).resolves.toBeUndefined();
    expect(wrong).toHaveBeenCalledTimes(1);
    for (const location of [asset.replace("/v1/","/v2/"),asset.replace("rs-123456","rs-654321"),
      asset.replace(".com/",".com.example.org/"),asset.replace("https:","http:"),asset+"?url=https://example.org",
      "https://example.org/a.pdf"]) {
      const get=vi.fn(async(input:RequestInfo|URL)=>String(input).endsWith(".pdf")?
        Response.redirect(location):new Response(page));
      await expect(openRepositoryArticle(get,doi,directory)).rejects.toMatchObject({code:"source_mismatch"});
      expect(get).toHaveBeenCalledTimes(2);
    }
    const again=vi.fn(async(input:RequestInfo|URL)=>String(input).endsWith(".pdf")?
      Response.redirect(asset):new Response(page));
    await expect(openRepositoryArticle(again,doi,directory)).rejects.toMatchObject({code:"site_html"});
    expect(again).toHaveBeenCalledTimes(3);
  });
  it("opens the official JSS Paper file only after matching article DOI and slug",async()=>{
    const doi="10.18637/jss.v046.i07";
    const landing=(id:string)=>new Response('<meta name="citation_doi" content="'+id+'">'+
      '<a href="https://www.jstatsoft.org/article/view/v046i07/899">Data</a>'+
      '<a href="https://www.jstatsoft.org/index.php/jss/article/view/v046i07/561"><i class="fa-file-pdf"></i>Paper</a>');
    const fetcher=vi.fn(async(url:RequestInfo|URL)=>{
      if(String(url)==="https://www.jstatsoft.org/article/view/v046i07")return landing(doi);
      expect(String(url)).toBe("https://www.jstatsoft.org/article/download/v046i07/561");
      return new Response(pdf);
    });
    const saved=await openRepositoryArticle(fetcher,doi,directory);
    expect(saved?.source).toBe("jss");
    await expect(openRepositoryArticle(async()=>landing("10.18637/jss.v046.i08"),doi,directory)).rejects.toMatchObject({code:"source_mismatch"});
  });
  it("reuses a TMU PDF only after both DOI routes resolve to the same version",async()=>{
    const base="10.32920/ryerson.14650011", uuid="00000000-0000-4000-b000-000000000001";
    const site="https://torontomu.scholaris.ca";
    const fetcher=async(input:RequestInfo|URL,init?:RequestInit)=>{
      expect(init).toMatchObject({credentials:"omit",redirect:"manual"});
      const url=String(input);
      if(url.startsWith("https://doi.org/"))return Response.redirect(site+"/items/"+uuid,302);
      if(url===site+"/items/"+uuid)return new Response('<meta name="citation_doi" content="'+base+'.v1">'+
        '<meta name="citation_pdf_url" content="'+site+'/bitstreams/'+uuid+'/download">');
      expect(url).toBe(site+"/server/api/core/bitstreams/"+uuid+"/content");
      return new Response(pdf);
    };
    const saved=await openRepositoryArticle(fetcher,base,directory);
    expect((await openRepositoryArticle(fetcher,base+".v1",directory))?.path).toBe(saved?.path);
    await expect(openRepositoryArticle(fetcher,base+".v2",directory)).rejects.toMatchObject({code:"source_mismatch"});
  });
  it("does not follow off-site redirects or treat a website refusal as lack of entitlement",async()=>{
    const foreign=vi.fn(async()=>Response.redirect("https://example.test/other",302));
    await expect(openRepositoryArticle(foreign,"10.32920/ryerson.14650011",directory)).rejects.toMatchObject({code:"source_mismatch"});
    expect(foreign).toHaveBeenCalledTimes(1);
    const doi="10.36227/techrxiv.174889082.24174240/v1";
    await expect(openRepositoryArticle(async()=>new Response("No",{status:403}),doi,directory)).rejects.toMatchObject({code:"site_denied"});
    await expect(openRepositoryArticle(async()=>new Response("<html>"),doi,directory)).rejects.toMatchObject({code:"site_html"});
    await expect(openRepositoryArticle(foreign,doi+"/other",directory)).resolves.toBeUndefined();
    expect(foreign).toHaveBeenCalledTimes(1);
  });
  it("requires an archived Iowa item, exact DOI and a single original PDF with a valid digest",async()=>{
    const doi="10.31274/cc-20240624-269", uuid="00000000-0000-4000-b000-000000000002";
    const endpoint="https://dr.lib.iastate.edu/server/api/core/";
    const file={uuid,name:"doc.pdf",checkSum:{checkSumAlgorithm:"MD5",value:createHash("md5").update(pdf).digest("hex")}};
    const get=(withdrawn:boolean,files:unknown[])=>async(input:RequestInfo|URL)=>{
      const url=String(input);
      if(url.startsWith("https://doi.org/"))return Response.redirect(endpoint+"items/"+uuid);
      if(url===endpoint+"items/"+uuid)return Response.json({withdrawn,inArchive:true,metadata:{"dc.identifier.doi":[{value:doi}]}});
      if(url.endsWith("/bundles"))return Response.json({_embedded:{bundles:[{name:"ORIGINAL",uuid}]}});
      if(url.endsWith("/bitstreams"))return Response.json({_embedded:{bitstreams:files}});
      expect(url).toBe(endpoint+"bitstreams/"+uuid+"/content");
      return new Response(pdf);
    };
    for(const fetcher of [get(true,[file]),get(false,[file,file])])
      await expect(openRepositoryArticle(fetcher,doi,directory)).rejects.toMatchObject({code:"source_mismatch"});
    const bad={...file,checkSum:{...file.checkSum,value:"0".repeat(32)}};
    await expect(openRepositoryArticle(get(false,[bad]),doi,directory)).rejects.toThrow("校验");
    expect((await openRepositoryArticle(get(false,[file]),doi,directory))?.source).toBe("iastate");
  });
  it("checks DOI and public status before downloading an indexed copy",async()=>{
    const good={doi:"https://doi.org/"+doi,is_retracted:false,open_access:{is_oa:true},
      locations:[{is_oa:true,pdf_url:"https://proceedings.mlr.press/v9/example.pdf"}]};
    for(const item of [
      {...good,doi:"10.9999/not-the-same"},{...good,is_retracted:true},{...good,open_access:{is_oa:false}},
      {...good,locations:[{is_oa:false,pdf_url:good.locations[0].pdf_url}]},
    ]) {
      const fetcher=vi.fn(async()=>Response.json(item));
      await expect(openIndexedArticle(fetcher,doi,directory)).resolves.toBeUndefined();
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    // A listed link outside the supported sources is different from no link.
    // Neither case should make any request to the untrusted host.
    for (const pdf_url of ["http://arxiv.org/pdf/1111.2222","https://example.test/x.pdf","https://arxiv.org/x.pdf",
      "https://127.0.0.1/x.pdf","https://proceedings.mlr.press.example.org/x.pdf"]) {
      const fetcher=vi.fn(async()=>Response.json({...good,locations:[{is_oa:true,pdf_url}]}));
      await expect(openIndexedArticle(fetcher,doi,directory)).rejects.toMatchObject({code:"unsupported_link"});
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher=vi.fn(async(input:RequestInfo|URL,opts?:RequestInit)=>{
      expect(opts?.redirect).toBe("error");
      expect(opts?.credentials).toBe("omit");
      if(String(input).startsWith("https://api.openalex.org/"))return Response.json(good);
      expect(String(input)).toBe(good.locations[0].pdf_url);
      return new Response(pdf);
    });
    const result=await openIndexedArticle(fetcher,doi,directory);
    expect(result?.source).toBe("openalex-oa");
    expect(await readFile(result!.path)).toEqual(pdf);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("does not take an HTML landing page for a PDF or fetch a cancelled request",async()=>{
    const fetcher=vi.fn(async(input:RequestInfo|URL)=>String(input).includes("openalex.org")?
      Response.json({doi,is_retracted:false,open_access:{is_oa:true},
        best_oa_location:{is_oa:true,pdf_url:"https://arxiv.org/pdf/1511.08458"}}):new Response("<html>Sign in</html>"));
    await expect(openIndexedArticle(fetcher,doi,directory,AbortSignal.abort())).rejects.toMatchObject({name:"AbortError"});
    expect(fetcher).not.toHaveBeenCalled();
    await expect(openIndexedArticle(fetcher,doi,directory)).rejects.toThrow("未取得完整 PDF");
  });
  it("includes only verified same-version supplemental PDFs and checks their contents",async()=>{
    const url=metadata.pdf_url.replace("PMC98765.3.pdf","example_MOESM1_ESM.pdf");
    const data=await openArticle(provider({media_urls:[url,url,url.replace("PMC98765.3/","PMC98765.2/"),
      url.replace("example_MOESM1_ESM.pdf","image.jpg")]}),doi,"PMC98765",directory);
    expect(data!.supplements).toHaveLength(1);
    const si=data!.supplements[0];
    expect(await readArchiveSupplement(si,async()=>new Response(pdf))).toEqual(pdf);
    await expect(readArchiveSupplement(si,async()=>new Response("corrupt"))).rejects.toThrow("完整性");
  });
  it("joins verified ranges, rejecting a changed response instead of saving a mixed file",async()=>{
    const body=Buffer.concat([Buffer.from("%PDF-1.5\n"),Buffer.alloc(770000,65),Buffer.from("\n%%EOF")]);
    const meta=provider({pdf_url:metadata.pdf_url.replace(/md5=.+/,"md5="+createHash("md5").update(body).digest("hex"))});
    let changed=true;
    const source=async(input:RequestInfo|URL,init?:RequestInit)=>{
      if(!String(input).endsWith(".pdf"))return meta(input,init);
      const headers=new Headers(init?.headers);
      const request=headers.get("Range")!.match(/bytes=(\d+)-(\d+)/)!;
      const lo=Number(request[1]),hi=Number(request[2]);
      if(lo>0) expect(headers.get("If-Match")).toBe('"v1"');
      return new Response(body.subarray(lo,hi+1),{status:206,headers:{
        "Content-Range":"bytes "+lo+"-"+hi+"/"+body.length,ETag:lo>0 && changed ? '"v2"' : '"v1"',
      }});
    };
    await expect(openArticle(source,doi,"PMC98765",directory)).rejects.toThrow("区间");
    changed=false;
    const article=await openArticle(source,doi,"PMC98765",directory);
    expect((await readFile(article!.path)).equals(body)).toBe(true);
  });
});
