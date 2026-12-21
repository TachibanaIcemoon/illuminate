import { useState, type ReactNode } from "react";
import type { LiteratureAPI } from "../../shared/literature/types";
import { MarkdownText } from "../components/MarkdownText";
import type { ResearchPaperSearchResult } from "../../shared/ipc";
import { extractDoiQuery } from "../../shared/literature/dedup";
import { paperURL } from "../../shared/literature/intent";

export function ArticleLink({record,children,api=typeof window==='undefined'?undefined:window.illuminate?.literature,className}:{
  record:{url?:string;doi?:string};children:ReactNode;api?:LiteratureAPI;className?:string;
}){
  const href=paperURL(record);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  if(!href)return <strong>{children}</strong>;
  return <><a href={href} className={className} rel="noopener noreferrer" target="_blank"
    aria-busy={busy} title="打开论文原站 · 已登录时使用 WebVPN"
    onClick={e=>{
      if(!api?.openArticle)return;
      e.preventDefault();if(busy)return;
      setError("");setBusy(true);
      void api.openArticle({url:href,doi:record.doi}).catch(err=>setError(err instanceof Error?
        err.message.replace(/^Error invoking remote method .*?Error: /,""):"暂时无法打开原站")).finally(()=>setBusy(false));
    }}>{children} <span aria-hidden="true">{busy?"…":"↗"}</span></a>
    {error&&<small role="alert">{error}</small>}</>;
}

/** Use the original tool receipts for the generated bibliography. Links supplied
 * in the model's own text stay in the normal browser and never enter WebVPN. */
export function ResearchMarkdown({text,citations}:{text:string;citations?:readonly ResearchPaperSearchResult[]}){
  const marker="\n\n### 检索来源（摘要/元数据）\n\n";
  const split=text.lastIndexOf(marker);
  if(!citations?.length||split<0)return <MarkdownText text={text}/>;
  return <><MarkdownText text={text.slice(0,split)}/>
    <div className="markdown-text"><h4>检索来源（摘要/元数据）</h4><ol>
      {citations.map((p,i)=><li key={i}><ArticleLink record={{url:p.url,doi:extractDoiQuery(p.paperId??"")}}>{p.title}</ArticleLink>
        {p.year?" ("+p.year+")":""}</li>)}
    </ol></div></>;
}
