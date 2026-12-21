import type {Paper} from "../../shared/models";
import type {StudySource} from "../research/studyRoute";
import type {LiteratureDownloadTask,UnifiedLiteratureRecord} from "../../shared/literature/types";
import {doiKey} from "./catalog";

/** Cross-check imported identifiers in the current project, never by fuzzy title. */
export function matchDownloaded(projectID:string,papers:readonly Paper[]){
  const byID=new Map<string,Paper>();
  const uniqueDoi=new Map<string,Paper|undefined>();
  for(const paper of papers){
    if(paper.attachmentRole==="supplement"||paper.parentPaperId)continue;
    byID.set(paper.id,paper);
    const key=doiKey(paper);
    if(key)uniqueDoi.set(key,uniqueDoi.has(key)?undefined:paper);
  }
  return (source:Pick<StudySource,"localId"|"doi">,job?:Pick<LiteratureDownloadTask,"projectID"|"previewPaperID"|"status">,
    record?:Pick<UnifiedLiteratureRecord,"previewPaperId">)=>{
    const doi=doiKey(source);
    const taskID=job?.projectID===projectID&&(job.status==="succeeded"||job.status==="partial")?
      job.previewPaperID:undefined;
    const ids=[taskID,source.localId,record?.previewPaperId];
    for(const id of ids){
      const paper=id&&byID.get(id);
      if(!paper)continue;
      if(doi&&doiKey(paper)&&doiKey(paper)!==doi)continue;
      return paper;
    }
    return doi?uniqueDoi.get(doi):undefined;
  };
}
