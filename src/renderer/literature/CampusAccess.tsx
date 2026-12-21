export interface PaperProject {
  projectID:string;
  projectName?:string;
  local?:boolean;
  previewFolderID?:string;
  openProject?:(id:string)=>void;
}
const eventName="illuminate:campus-session";
export const notifyCampusChanged=()=>window.dispatchEvent(new Event(eventName));
export const openCampusSettings=()=>window.dispatchEvent(new Event("illuminate:campus-settings"));
