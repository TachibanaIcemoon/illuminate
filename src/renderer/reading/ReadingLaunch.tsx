import {useState} from "react";
import type {ResearchController} from "../research/useResearchConversations";
import type {ResearchConversation,ResearchMessage} from "../research/types";
import {Icon} from "../components/Icon";
import "./launch.css";

export function ReadingLaunch({controller,message,thread}:{
  controller:ResearchController;message:ResearchMessage;thread:ResearchConversation;
}){
  const [issue,setIssue]=useState("");
  const link=message.reading;
  if(!link||thread.archivedAt||thread.projectID!==link.projectID)return null;
  const title=link.associate?"项目文献关联":link.clips?"项目摘录":link.bilingual?"双语阅读":link.view==="library"?"文献管理":link.view==="compare"?"文献数据对照":
    link.offline?"查找原文":link.prompt?.includes("综述")?"文献综述":"联合阅读";
  return <div className="reading-launch">
    <button type="button" onClick={()=>{
      setIssue("");
      void controller.openReading(thread.id,message.id).catch(e=>setIssue(e instanceof Error?e.message:"无法打开文献。"));
    }}>
      <span><Icon name={link.clips?"bookmark":link.view==="compare"?"grid":link.view==="library"?"library":"book"} size={19}/></span>
      <span><strong>{title}</strong><small>
        {link.recordID ? "已保存 · "+link.ids.length+" 篇 · "+link.count+" 项" :
        link.bilingual&&link.ids.length ? "查看原文与译文" :
        link.view==="library" ? "打开文献工作台" :
        link.ids.length ? "已选 "+link.ids.length+" 篇 · 核对范围" : "选择本地论文"}
      </small></span>
      <Icon name="chevron" size={16}/>
    </button>
    {issue&&<p role="alert">{issue}</p>}
  </div>;
}
