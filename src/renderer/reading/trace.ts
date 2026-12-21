import {useEffect,useState} from "react";
import type {Paper} from "../../shared/models";
import {requestPage} from "../desk/evidence";
import {proofKey,uniqueProofs} from "./proofs";
import {samePaper,type Proof} from "./sources";
import type {RecordPayload} from "./records";
import {showReadingRoom,type ReadingRequest} from "./roomRoute";

export type TrailItem=Proof&{rowID?:string};
export interface SourceTrail {
  kind:"read"|"compare"|"clips";
  query?:string;
  items:TrailItem[];
  cursor:number;
  resultID:string;
}
export interface ReaderNavigation {
  current:Proof;
  cursor:number;
  count:number;
  label:string;
  readOnly?:boolean;
  close():void;
  jump:(offset:-1|1)=>void;
  resume():void;
}

/** Only keep existing proofs from this visible result. No persistence, networking or model calls. */
export function sourceTrail(result:RecordPayload,selected:Proof,visibleRows?:readonly string[]):SourceTrail|undefined{
  if(!selected.quote)return;
  const visible=visibleRows?new Set(visibleRows):undefined;
  const items:TrailItem[]=result.kind==="read"?
    uniqueProofs([...result.data.summary.flatMap(c=>c.proofs),...result.data.claims.flatMap(c=>c.proofs),...result.data.matches]):
    result.data.rows.filter(row=>!visible||visible.has(row.id)).map(row=>({
      ref:row.ref,page:row.page,quote:row.quote,rowID:row.id
    }));
  const cursor=items.findIndex(p=>p.rowID&&"id" in selected?p.rowID===selected.id:proofKey(p)===proofKey(selected));
  if(cursor<0)return;
  return {kind:result.kind,items,cursor,resultID:result.data.id};
}

export function validDestination(proof:Proof,paper?:Paper) {
  return samePaper(proof.ref,paper)&&Number.isInteger(proof.page)&&proof.page>=1&&proof.page<=proof.ref.pageCount;
}

type Route=SourceTrail&Pick<ReadingRequest,"projectID"|"readOnly"|"offline">;
export function useSourceTrail(projectID:string,id:string|undefined,papers:readonly Paper[],openPaper:(id:string)=>void,
  request?:ReadingRequest) {
  const [route,setRoute]=useState<Route>();
  const current=route?.items[route.cursor];
  const active=!!route&&!request&&route.projectID===projectID&&current?.ref.id===id;
  useEffect(()=>{if(!active&&route)setRoute(undefined);},[active,route]);
  const visit=(id:string,page?:number,quote?:string,trail?:SourceTrail)=>{
    if(page)requestPage(id,page,quote);
    const target=trail?.items[trail.cursor];
    setRoute(trail&&target?.ref.id===id&&target.page===page&&target.quote===quote?
      {...trail,projectID,readOnly:request?.readOnly,offline:request?.offline}:undefined);
    openPaper(id);
  };
  const resume=()=>{
    if(!active||!current)return;
    if(route.kind==="clips"){
      showReadingRoom({projectID,readOnly:route.readOnly,clips:{id:current.rowID,query:route.query}});
      return;
    }
    showReadingRoom({projectID,readOnly:route.readOnly,offline:route.offline,
      resume:{id:route.resultID,rowID:current.rowID,proof:proofKey(current)}});
  };
  const navigation:ReaderNavigation|undefined=!active||!current?undefined:{
    current,cursor:route.cursor,count:route.items.length,readOnly:route.readOnly,
    label:route.kind==="clips"?"返回摘录":route.kind==="read"?"返回联合阅读":"返回对照表",
    resume,close:()=>setRoute(undefined),
    jump:offset=>{
      const cursor=route.cursor+offset;
      const next=route.items[cursor];
      if(!next)return;
      if(!validDestination(next,papers.find(p=>p.id===next.ref.id))){resume();return;}
      setRoute({...route,cursor});
      requestPage(next.ref.id,next.page,next.quote);
      openPaper(next.ref.id);
    },
  };
  return {navigation,visit};
}
