import type {Comparison} from "./comparison";
import type {Shelf} from "./catalog";

export type ReadingView = "library" | "read" | "compare";
export interface ReadingRequest {
  view?: ReadingView;
  projectID: string;
  folderID?: string;
  shelf?: Shelf;
  ids?: string[];
  prompt?: string;
  query?: string;
  readOnly?: boolean;
  organize?:boolean;
  associate?:"add"|"remove";
  clips?:{id?:string;query?:string};
  related?:boolean;
  offline?: boolean;
  resume?:{id:string;rowID?:string;proof:string};
  table?: Comparison;
  initial?:import("./records").ReadingRecord;
  origin?:{threadID:string;messageID:string};
}
export const roomEvent = "illuminate:reading-room";
export function showReadingRoom(request:ReadingRequest) {
  window.dispatchEvent(new CustomEvent(roomEvent,{detail:request}));
}
