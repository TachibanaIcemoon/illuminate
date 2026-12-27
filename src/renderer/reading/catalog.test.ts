import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it,vi} from "vitest";
import {parseLibraryData} from "../../../electron/library-schema";
import type {Paper} from "../../shared/models";
import {PreviewReaderWorkspace} from "../modules/preview/reader";
import {ReferenceButton} from "../modules/preview/reader/ReferenceButton";
import {LibraryTable} from "./LibraryTable";
import {
  CITATION_EXPORT_META,
  applyCatalogChange,
  bibliography,
  catalogPapers,
  duplicateHints,
  parseTags,
  stateOf,
  suggestedTags,
  shortCitation,
  type BibliographicPaper,
  type CitationExportFormat,
} from "./catalog";
const paper:Paper={id:"32000000-0000-4000-8000-000000000001",filename:"lab.pdf",title:"Research paper A",addedAt:1,pageCount:2,lastPage:0,
  notes:"private notes",isFavorite:false,bookmarks:[],messages:[],reports:{},authors:["A & B"],doi:"10.9999/first",year:2025};
const other={...paper, id:"32000000-0000-4000-8000-000000000002",title:"Research paper B",notes:"",lastPage:1,doi:"10.9999/second",year:2026};
describe("library catalogue",()=>{
  it("round-trips tags and state without modifying the old library or notes",()=>{
    const input=parseLibraryData({version:2,papers:[paper,other]});
    expect(input.papers[0]).toEqual(paper);
    const withTags=applyCatalogChange(input.papers,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"tag",tags:[" Catalysis ","catalysis","#组会"]},[]);
    const papers=applyCatalogChange(withTags,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"status",state:"done"},[]);
    const parsed=parseLibraryData({...input,papers});
    expect(parsed.papers[1]).toMatchObject({readingState:"done",tags:["Catalysis","组会"],lastPage:1});
    expect(parsed.papers[0]).toEqual(paper);
    expect(input.papers[1]).toEqual(other);
    expect(applyCatalogChange(papers,new Set(["32000000-0000-4000-8000-000000000002"]),{kind:"untag",tags:["CATALYSIS"]},[])[1].tags).toEqual(["组会"]);
  });
  it("rejects invalid metadata and stale selections before writing",()=>{
    for (const bad of [{readingState:"x"},{tags:["32000000-0000-4000-8000-000000000001".repeat(49)]},{tags:[123]}])
      expect(()=>parseLibraryData({version:2,papers:[{...paper,...bad}]})).toThrow();
    expect(()=>parseTags(Array.from({length:41},(_,i)=>String(i)))).toThrow();
    expect(()=>applyCatalogChange([paper],new Set(["32000000-0000-4000-8000-000000000001","missing"]),{kind:"status",state:"done"},[])).toThrow();
    expect(()=>applyCatalogChange([paper],new Set(["32000000-0000-4000-8000-000000000001"]),{kind:"folder",folder:"missing"},[])).toThrow();
  });
  it("keeps duplicate hints separate from related supplements",()=>{
    const clone={...other,doi:"https://doi.org/10.9999/FIRST"};
    const result=duplicateHints([paper,clone,{...paper,id:"si",attachmentRole:"supplement",parentPaperId:"32000000-0000-4000-8000-000000000001"}]);
    expect(result.size).toBe(2);
    expect(result.get("32000000-0000-4000-8000-000000000002")?.basis).toBe("DOI");
    expect(duplicateHints([paper,{...other,title:"  Research paper A."}]).get("32000000-0000-4000-8000-000000000001")?.basis).toBe("题名");
    expect(duplicateHints([paper,other]).size).toBe(0);
  });
  it("ranks and filters within the chosen scope and keeps checked ids separate",()=>{
    const all=[paper,{...other,tags:["Material"]}];
    expect(stateOf({...paper,notes:""})).toBe("inbox");
    expect(stateOf(other)).toBe("reading");
    expect(catalogPapers(all,{shelf:"project",order:"year",query:""},new Set(["32000000-0000-4000-8000-000000000001"]))).toEqual([paper]);
    expect(catalogPapers(all,{shelf:"all",order:"year",query:""},new Set())[0].id).toBe("32000000-0000-4000-8000-000000000002");
    expect(catalogPapers(all,{shelf:"all",order:"title",query:"2026 10.9999",tag:"material"},new Set())).toHaveLength(1);
  });
  it("suggests new concepts without writing them silently",()=>{
    const result=suggestedTags({...paper,tags:["DFT"],analysis:{concepts:[{name:"dft",definition:""},{name:"水合",definition:""}],
      summary:"",model:"fixture",createdAt:0,sourceTruncated:false}});
    expect(result).toEqual(["水合"]);
  });
  it("offers a short citation and consistent keys without collisions in the same file",()=>{
    expect(shortCitation(paper)).toEqual("A & B (2025). Research paper A. https://doi.org/10.9999/first");
    const key=(p:Paper[])=>[...bibliography(p,"bib").matchAll(/@\w+\{(\w+),/g)].map(m=>m[1]);
    expect(key([other,paper])[1]).toBe(key([paper])[0]);
    expect(new Set(key([other,paper,{...paper,id:"other"}])).size).toEqual(3);
    expect(shortCitation({...paper,authors:["A\nB"],title:"Title."})).not.toMatch(/[\r\n]|\.\./);
  });
  it("exports metadata only and blocks line injection",()=>{
    const p={...paper,title:"One\nER  - injected",journal:"Journal A",authors:["A & B","C"]};
    const bib=bibliography([p],"bib"),ris=bibliography([p],"ris");
    expect(bib).toContain("A \\& B and C");
    expect(ris).toContain("DO  - 10.9999/first");
    expect(ris.match(/^ER  -/gm)).toHaveLength(1);
    expect(bib+ris).not.toMatch(/lab\.pdf|private notes/);
  });
  it("supports all 7 citation export formats with strict privacy and page-range normalization",()=>{
    const richPaper:BibliographicPaper={
      ...paper,
      filename:"C:\\Users\\alice\\Desktop\\secret-catalyst.pdf",
      supplementPaths:["C:\\Users\\alice\\Desktop\\si-table.xlsx","/Users/alice/raw.fid"],
      notes:"UNSELECTED_PRIVATE_NOTE do not leak",
      title:"Photocatalytic \\ce{CO2} Reduction over <i>TiO<sub>2</sub></i>",
      authors:["Erwin Schr{\\\"o}dinger","Lin Chen"],
      journal:"Journal of the American Chemical Society",
      year:2025,
      volume:"147",
      issue:"12",
      pages:"1234–1242",
      doi:"https://doi.org/10.1021/jacs.5c00123",
    };
    const eIdPaper:BibliographicPaper={
      ...other,
      title:"Single-Atom \\textbf{Electrolysis}",
      authors:["Jane Doe"],
      journal:"Angewandte Chemie International Edition",
      year:2026,
      pages:"e2401122",
      doi:"10.1002/anie.202601122",
    };

    const allFormats:readonly CitationExportFormat[]=[
      "bib","ris","enw","gbt7714","acs","apa","csljson",
    ];
    expect(Object.keys(CITATION_EXPORT_META)).toEqual(allFormats);
    expect(CITATION_EXPORT_META.bib.ext).toBe("bib");
    expect(CITATION_EXPORT_META.ris.ext).toBe("ris");
    expect(CITATION_EXPORT_META.enw.ext).toBe("enw");
    expect(CITATION_EXPORT_META.gbt7714.ext).toBe("txt");
    expect(CITATION_EXPORT_META.acs.ext).toBe("txt");
    expect(CITATION_EXPORT_META.apa.ext).toBe("txt");
    expect(CITATION_EXPORT_META.csljson.ext).toBe("json");

    for(const fmt of allFormats){
      const out=bibliography([richPaper,eIdPaper],fmt,{
        iso4Abbrev:true,
        cleanLatexAndChem:true,
      });
      expect(out).not.toMatch(/UNSELECTED|private notes|Users|secret-catalyst|si-table|raw\.fid/);
    }

    const polishedBib=bibliography([richPaper,eIdPaper],"bib",{
      iso4Abbrev:true,
      cleanLatexAndChem:true,
    });
    expect(polishedBib).toContain("  pages = {1234--1242}");
    expect(polishedBib).toContain("  pages = {e2401122}");
    expect(polishedBib).toContain("  journal = {J. Am. Chem. Soc.}");
    expect(polishedBib).toContain("  journal = {Angew. Chem. Int. Ed.}");
    expect(polishedBib).toContain("{CO2}");
    expect(polishedBib).toContain("{TiO2}");
    expect(polishedBib).toContain('Schr{\\"o}dinger');

    const enw=bibliography([richPaper],"enw",{iso4Abbrev:true,cleanLatexAndChem:true});
    expect(enw).toContain("%0 Journal Article");
    expect(enw).toContain("%T Photocatalytic CO₂ Reduction over TiO₂");
    expect(enw).toContain("%A Schrödinger, Erwin");
    expect(enw).toContain("%J J. Am. Chem. Soc.");
    expect(enw).toContain("%P 1234–1242");
    expect(enw).toContain("%R 10.1021/jacs.5c00123");

    const gbt=bibliography([richPaper],"gbt7714",{iso4Abbrev:true,cleanLatexAndChem:true});
    expect(gbt).toMatch(/^\[1\] SCHRÖDINGER E, CHEN L\./);
    expect(gbt).toContain("Photocatalytic CO₂ Reduction over TiO₂[J/OL]. J. Am. Chem. Soc., 2025, 147(12): 1234–1242.");

    const acs=bibliography([richPaper],"acs",{iso4Abbrev:true,cleanLatexAndChem:true});
    expect(acs).toContain("Schrödinger, E.; Chen, L. Photocatalytic CO₂ Reduction over TiO₂. J. Am. Chem. Soc., 2025, 147 (12), 1234–1242.");

    const apa=bibliography([richPaper],"apa",{iso4Abbrev:true,cleanLatexAndChem:true});
    expect(apa).toContain("(2025). Photocatalytic CO₂ Reduction over TiO₂. J. Am. Chem. Soc., 147(12), 1234–1242. https://doi.org/10.1021/jacs.5c00123");

    const csl=JSON.parse(bibliography([richPaper],"csljson",{iso4Abbrev:true,cleanLatexAndChem:true})) as Array<Record<string,unknown>>;
    expect(csl).toHaveLength(1);
    expect(csl[0]).toMatchObject({
      type:"article-journal",
      title:"Photocatalytic CO₂ Reduction over TiO₂",
      "container-title":"J. Am. Chem. Soc.",
      DOI:"10.1021/jacs.5c00123",
    });

    expect(shortCitation(richPaper,{iso4Abbrev:true,cleanLatexAndChem:true})).toContain(
      "Photocatalytic CO₂ Reduction over TiO₂. J. Am. Chem. Soc.",
    );
  });
  it("renders PreviewReaderWorkspace linkage bar, ReferenceButton trigger, and LibraryTable chemical subscripts",()=>{
    const localOnlyPaper:Paper={
      id:"32000000-0000-4000-8000-000000000010",
      filename:"catalyst.pdf",
      title:"Photocatalytic CO2 Reduction over TiO2/CeO2",
      addedAt:10,
      pageCount:12,
      lastPage:0,
      notes:"",
      isFavorite:false,
      bookmarks:[],
      messages:[],
      reports:{},
    };
    const previewHtml=renderToStaticMarkup(
      createElement(PreviewReaderWorkspace,{
        papers:[localOnlyPaper],
        selectedPaper:localOnlyPaper,
        desktopAvailable:false,
        hideProjectBar:true,
        onImport:vi.fn(),
        onPageChange:vi.fn(),
        onToggleBookmark:vi.fn(),
      }),
    );
    expect(previewHtml).toContain('class="preview-linkage-bar"');
    expect(previewHtml).toContain('aria-label="查看与复制题录"');
    expect(previewHtml).toContain('data-testid="preview-open-in-lookup-btn"');
    expect(previewHtml).toContain('title="在论文查阅台追踪引文与核验题录 (/lookup)"');
    expect(previewHtml).toContain(">查阅台<");
    expect(previewHtml.toLowerCase()).not.toContain("<kbd");

    const refBtnHtml=renderToStaticMarkup(
      createElement(ReferenceButton,{paper:{...paper,journal:"ACS Catalysis"}}),
    );
    expect(refBtnHtml).toContain('aria-label="查看与复制题录"');
    expect(refBtnHtml).toContain("ACS Catalysis · 2025");
    expect(refBtnHtml).toContain("DOI 10.9999/first");

    const tableHtml=renderToStaticMarkup(
      createElement(LibraryTable,{
        papers:[localOnlyPaper],
        folders:[],
        projectIDs:new Set<string>(),
        picked:[localOnlyPaper],
        filter:{shelf:"all",query:"",order:"recent"},
        updateFilter:vi.fn(),
        pick:vi.fn(),
        edit:vi.fn().mockResolvedValue(undefined),
        readOnly:false,
        active:false,
        model:"deepseek-chat",
        graph:vi.fn(),
        importPDFs:vi.fn(),
        direct:[],
        projectName:"Test Project",
        associate:vi.fn().mockResolvedValue(undefined),
        openPaper:vi.fn(),
        changeView:vi.fn(),
      }),
    );
    expect(tableHtml).toContain('class="rr-paper-title"');
    expect(tableHtml).toMatch(/CO<sub[^>]*>2<\/sub> Reduction over TiO<sub[^>]*>2<\/sub>\/CeO<sub[^>]*>2<\/sub>/);
    expect(tableHtml).toContain('title="Photocatalytic CO2 Reduction over TiO2/CeO2"');
    expect(tableHtml.toLowerCase()).not.toContain("<kbd");
  });
});
