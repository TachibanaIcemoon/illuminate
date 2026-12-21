import { Icon, type IconName } from "../components/Icon";
import type { WorkspaceID } from "../components/libraryState";
import { workspaceForContext, type ResearchMessage } from "./types";
import type { ScientificOutput } from "./chatFiles";
import { toolLinks } from "./toolLinks";
import { ReactioDrawingCard } from "./ReactioDrawingCard";
import { ModelResultCard } from "./ModelResultCard";

function MiniPlot({series}: {series: NonNullable<ScientificOutput["series"]>}) {
  if (series.values.length<2) return null;
  const xs=series.values.map(p=>p[0]),ys=series.values.map(p=>p[1]);
  const lo=Math.min(...xs), bottom=Math.min(...ys,series.kind==="bar"?0:Infinity);
  const w=Math.max(...xs)-lo || 1, h=Math.max(...ys,series.kind==="bar"?0:-Infinity)-bottom || 1;
  const points=series.values.map(([x,y])=>[4+(x-lo)*172/w,51-(y-bottom)*46/h]);
  return <svg viewBox="0 0 180 56" className="output-chart" role="img" aria-label={series.label}>
    <path d="M4 51H176 M4 28H176 M4 5H176" stroke="var(--line)" strokeWidth={0.8}/>
    {series.kind==="bar" ? points.map(([x,y],i)=><line key={i} x1={x} y1={51+bottom*46/h} x2={x} y2={y} stroke="currentColor" strokeWidth={Math.min(16,96/points.length)}/>) :
      series.kind==="scatter" ? points.map(([x,y],i)=><circle key={i} cx={x} cy={y} r={2} fill="currentColor" />) :
        <polyline points={points.map(p=>p.join(",")).join(" ")} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" />}
  </svg>;
}

const icons: Partial<Record<ScientificOutput["context"]["kind"],IconName>>={
  file:"document",data:"chart",spectrum:"spectrum",molecule:"molecule",modeling:"cube",wavefunction:"wave",
  calculator:"calculator",
};

export function OutputCards({message,projectID,onNavigate}:{
  message:ResearchMessage; projectID:string;
  onNavigate:(workspace:WorkspaceID,id?:string,namespace?:string,projectID?:string)=>void;
}) {
  const links=toolLinks(message.tools);
  const models=links.filter(link=>link.page==="modeling" && !!link.id);
  const drawing=message.drawing?.namespace==="reactio-draw" ? message.drawing : undefined;
  if (!message.outputs?.length && !links.length && !drawing) return null;
  return <div className="output-cards">
    {(drawing || models.length>0) && <div className="chat-structures" data-paired={!!drawing && models.length>0}>
      {drawing && <ReactioDrawingCard projectID={projectID} id={drawing.id} title={drawing.title}
        onOpen={()=>onNavigate("drawing",drawing.id,"reactio-draw",projectID)}/>}
      {models.map(link=><ModelResultCard key={link.id} id={link.id!} projectID={projectID}
        onOpen={()=>onNavigate("modeling",link.id,"modeling",projectID)}/>)}
    </div>}
    {links.filter(link=>!models.includes(link)).map(link=><button key={[link.page,link.namespace,link.id].join(":")} type="button" className="result-tile"
      onClick={()=>onNavigate(link.page,link.id,link.namespace,projectID)}>
      <Icon name={link.page==="experiment"?"flask":link.page==="terminal"?"terminal":link.page==="modeling"?"cube":"document"}/>
      <span><strong>{link.label}</strong></span><Icon name="chevron" size={15}/>
    </button>)}
    {message.outputs?.map(({context,title,caption,facts,series,summary,mathPreview},index)=><div key={context.sourceID+":"+index} className="output-card">
      <button className="result-tile" type="button" onClick={()=>{
        if (context.kind==="file") onNavigate("research-runs",context.sourceID,"file-preview",projectID);
        else onNavigate(workspaceForContext(context),context.sourceID,context.namespace,projectID);
      }}>
        <Icon name={icons[context.kind] ?? "document"}/>
        <span><strong>{title}</strong><small>{caption}</small></span>
        {series && <MiniPlot series={series}/>}
        {mathPreview&&<svg className="output-chart" role="img" aria-label="计算结果预览" viewBox="0 0 176 54">
          <path d="M0 27H176 M88 0V54" stroke="var(--line)" strokeWidth={1}/>
          {mathPreview.layers.map((layer,i)=><path key={i} d={layer.path} stroke={layer.color}
            strokeDasharray={layer.dashed?"5 3":undefined} fill="none" strokeWidth={1.8}/>)}
          {mathPreview.dots.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={2} fill="var(--system-blue-strong)"/>)}
        </svg>}
        <span>打开结果</span><Icon name="chevron" size={15}/>
      </button>
      {!!facts?.length && <dl>{facts.map(({name,value},i)=><div key={i}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
      <details><summary>{context.kind==="file" ? "提取片段" : "计算明细"}</summary><pre>{summary}</pre></details>
    </div>)}
  </div>;
}
