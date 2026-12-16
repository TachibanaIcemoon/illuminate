import { describe, expect, it, vi } from "vitest";
import { articleAddress, campusArticle, CampusError, checkedProfile, checkPdf, defaultCampus, pdfLinks, schoolUrl, type CampusRead, type CampusReply } from "./campus-download.js";
import { downloadIssue } from "../src/shared/literature/downloadIssue.js";

const doi="10.9999/test.1";
const page=new URL("https://journal.example.edu/article/a");
const pdf=Buffer.from("%PDF-1.7\nsample\n%%EOF\n");
const pageReply=(body:string):CampusReply=>({status:200,contentType:"text/html",bytes:Buffer.from(body)});
const signal=()=>new AbortController().signal;
describe("official campus sessions",()=>{
  it("uses the configured institutional resolver and the encoded user-selected DOI alone",()=>{
    const config=checkedProfile({portal:"https://sso.example.edu",resolver:"https://library.example.edu/login?url={url}"});
    expect(articleAddress("https://doi.org/10.9999/test.1",config).href).toBe("https://library.example.edu/login?url=https%3A%2F%2Fdoi.org%2F10.9999%2Ftest.1");
    expect(articleAddress(doi,{...config,resolver:"https://library.example.edu/find/{doi}"}).pathname).toBe("/find/10.9999%2Ftest.1");
    expect(()=>articleAddress("../../credentials",config)).toThrow();
    expect(()=>checkedProfile({portal:"https://foo.test/sso?ticket=never-store"})).toThrow();
    expect(()=>checkedProfile({portal:config.portal,resolver:"https://library.example.edu/?token=x&url={url}"})).toThrow();
  });
  it.each(["file:///C:/x","https://127.0.0.1","http://login.example.edu","https://user:secret@example.edu/",
    "https://localhost","https://[::1]","https://intranet.local","data:text/plain,...","javascript:alert(1)"])("rejects %s",url=>{
    expect(()=>schoolUrl(url)).toThrow(CampusError);
  });
  it("follows a DOI redirect, validates evidence and resolves the publisher's own relative PDF link",async()=>{
    const read=vi.fn<CampusRead>()
      .mockResolvedValueOnce({...pageReply(""),status:302,location:page.href})
      .mockResolvedValueOnce(pageReply('<meta content="10.9999/test.1" name="citation_doi"><meta content="../files/a.pdf?source=doi&amp;lang=en" name="citation_pdf_url">'))
      .mockResolvedValueOnce({status:200,contentType:"application/pdf",bytes:pdf});
    const result=await campusArticle(defaultCampus,doi,read,signal());
    expect(result).toEqual({host:page.host,bytes:pdf});
    expect(read.mock.calls.map(([url])=>url.href)).toEqual(["https://doi.org/"+doi,page.href,"https://journal.example.edu/files/a.pdf?source=doi&lang=en"]);
  });
  it("will not save login pages, corrupt content, a different DOI or ambiguous links",async()=>{
    expect(pdfLinks('<a href="full.pdf"><span>Download PDF</span> (1 MB)</a>',page,doi)[0]?.href).toBe("https://journal.example.edu/article/full.pdf");
    expect(pdfLinks('<a href="/other">Supplementary PDF</a><a href="https://cdn.example.net/doc">PDF</a>',page,doi)).toEqual([]);
    expect(pdfLinks('<a href="/one">PDF</a><a href="/two">PDF</a>',page,doi)).toEqual([]);
    expect(checkPdf(Buffer.from("<html>sign in</html>"))).toBe(false);
    expect(checkPdf(Buffer.from("%PDF-1.7\ntruncated"))).toBe(false);
    expect(()=>pdfLinks('<meta name="citation_doi" content="10.9999/other">',page,doi)).toThrow(/不一致/);
    expect(pdfLinks('<a type="application/pdf" href="/a.pdf"/><a type="application/pdf" href="/b.pdf"/>',page,doi)).toEqual([]);
    expect(pdfLinks('<meta name="citation_pdf_url" content="http://localhost:3000/private">',page,doi)).toEqual([]);
    expect(pdfLinks('<script>let v=`<meta name="citation_pdf_url" content="/ad.pdf">`;</script>',page,doi)).toEqual([]);
    const login=vi.fn<CampusRead>().mockResolvedValue(pageReply('<input type="password">'));
    await expect(campusArticle(defaultCampus,doi,login,signal())).rejects.toMatchObject({code:"login"});
  });
  it("accepts a PDF returned directly by a campus link resolver",async()=>{
    const profile={portal:"https://library.example.edu/",resolver:"https://library.example.edu/login?url={url}"};
    const direct=vi.fn<CampusRead>().mockResolvedValue({status:200,contentType:"application/pdf",bytes:pdf});
    await expect(campusArticle(profile,doi,direct,signal())).resolves.toMatchObject({host:"library.example.edu"});
  });
  it("only follows a school-issued URL and never forwards arbitrary targets to a jump control",async()=>{
    const profile={portal:"https://library.example.edu/",quickJump:true};
    const direct=vi.fn<CampusRead>().mockResolvedValue({status:200,contentType:"application/pdf",bytes:pdf});
    const jump=vi.fn(async(_url:URL)=>new URL("/article",profile.portal));
    await campusArticle(profile,doi,direct,signal(),jump);
    expect(jump.mock.calls[0][0].href).toBe("https://doi.org/"+doi);
    expect(direct.mock.calls[0][0].href).toBe(profile.portal+"article");
    await expect(campusArticle(profile,"not-a-doi",direct,signal(),jump)).rejects.toThrow();
    expect(jump).toHaveBeenCalledOnce();
    await expect(campusArticle(profile,doi,direct,signal(),async()=>page)).rejects.toMatchObject({code:"address"});
    await expect(campusArticle(profile,doi,direct,signal(),async()=>{throw new CampusError("login");})).rejects.toMatchObject({code:"login"});
    expect(direct).toHaveBeenCalledOnce();
    await campusArticle(profile,doi,direct,signal(),async()=>{throw new CampusError("portal");});
    expect(direct.mock.calls[1][0].href).toBe("https://doi.org/"+doi);
  });
  it.each([[401,"login"],[403,"access"],[429,"limit"],[503,"limit"],[504,"timeout"]] as const)(
    "uses an actionable reason for HTTP %s and no blind retries",async(status,code)=>{
      const read=vi.fn<CampusRead>().mockResolvedValue({...pageReply(""),status});
      await expect(campusArticle(defaultCampus,doi,read,signal())).rejects.toMatchObject({code});
      expect(read).toHaveBeenCalledTimes(1);
      const error=new CampusError(code);
      const issue=downloadIssue({useEntitledAccess:true,attempts:[{stage:"campus",status:"error",code,message:error.message}]});
      expect(issue.title).toBe(error.message);
    });
  it("does not fetch a second hop after cancellation or an unsafe redirect",async()=>{
    const read=vi.fn<CampusRead>().mockResolvedValue({...pageReply(""),status:302,location:"file:///tmp/private.pdf"});
    await expect(campusArticle(defaultCampus,doi,read,signal())).rejects.toMatchObject({code:"address"});
    const c=new AbortController();c.abort();
    await expect(campusArticle(defaultCampus,doi,read,c.signal)).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
