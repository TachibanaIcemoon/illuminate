import {createContext, useCallback, useMemo, type ReactNode} from "react";
import {configurationFor} from "../../shared/models";
import type {LibraryState} from "../app/useLibrary";
import type {ReaderNavigation} from "./trace";
import {ReadingError} from "./readingModel";

interface ReadingActions {
  append?:(id:string,text:string)=>Promise<void>;
  model:string;
  navigation?:ReaderNavigation;
  clipProject?:string;
  identity:string;
}

export const ReadingContext=createContext<ReadingActions>({model:"当前模型",identity:""});
export const flushReadingNote="illuminate:flush-reading-note";

/** Let a visible notes editor commit its in-progress draft before appending a passage. */
export function ReadingProvider({state,children,navigation,clipProject}:{state:LibraryState;children:ReactNode;navigation?:ReaderNavigation;clipProject?:string}) {
  const {library,libraryRef,editPaper,saveQueueRef}=state;
  const preferences=library.preferences;
  const configuration=configurationFor(preferences);
  const append=useCallback(async (id:string,text:string)=>{
    window.dispatchEvent(new CustomEvent(flushReadingNote,{detail:id}));
    const paper=libraryRef.current.papers.find(p=>p.id===id);
    if(!paper)throw new ReadingError("论文已从资料库移除。");
    const snippet=text.trim();
    if(!snippet||snippet.length>100000)throw new ReadingError("笔记内容为空或过长。");
    if(!paper.notes.endsWith(snippet)) {
      if(paper.notes.length+snippet.length+2>10_000_000)throw new ReadingError("论文笔记已满，请先导出。");
      editPaper(id,p=>({...p,notes:[p.notes,snippet].filter(Boolean).join("\n\n")}));
    }
    await saveQueueRef.current;
  },[editPaper,libraryRef,saveQueueRef]);
  const value=useMemo(()=>({
    append,navigation,clipProject:navigation?.readOnly?undefined:clipProject,model:configuration.model,
    identity:JSON.stringify([preferences.provider,configuration.baseURL,configuration.model,preferences.blindReviewMode,
      preferences.blindReviewTerms])
  }),[append,navigation,clipProject,configuration.model,configuration.baseURL,preferences.provider,preferences.blindReviewMode,preferences.blindReviewTerms]);
  return <ReadingContext.Provider value={value}>{children}</ReadingContext.Provider>;
}
