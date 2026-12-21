import type { Preferences } from "../../shared/models";
import { bareText, bindingFor, bindingFrom, type ShortcutID, type ShortcutMap } from "../../shared/shortcuts";

// Shared by React handlers, window listeners and the native xterm keyboard adapter.
let active: {shortcuts?: ShortcutMap;voiceKey?: string} = {};
export function setSavedBindings(preferences:Preferences) {
  active = {shortcuts:preferences.shortcuts, voiceKey:preferences.voiceKey};
}
export function shortcutMatches(id:ShortcutID, event:KeyboardEvent, field=false) {
  if (event.defaultPrevented || event.isComposing || event.keyCode===229) return false;
  const key=bindingFrom(event);
  if(!active.shortcuts?.[id] && ((id==="graphIn"&&key==="Shift+Equal") || (id==="zoomIn"&&key==="Ctrl+Shift+Equal")))return true;
  if (!key || key==="off" || key!==bindingFor(id,active))return false;
  if(field && bareText(key))return false;
  return true;
}
export function globalShortcut(event:KeyboardEvent) {
  const target=event.target;
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode===229 ||
    document.querySelector("dialog[open]") || target instanceof Element && target.closest(".terminal-viewport"))return;
  const field=target instanceof HTMLElement && (target.isContentEditable ||
    !!target.closest("input,textarea,select,[role=textbox]"));
  const key=bindingFrom(event);
  if (!key.includes("+") && !/^F\d+$/.test(key) &&
      (field || target instanceof Element && !!target.closest("button,summary,a,[role=separator],[role=button]")))return;
  return (["newChat","search","settings","navigation","shelf","assistant","importPDF","back","forward","prevWorkspace","nextWorkspace","zoomIn","zoomOut","zoomReset","fullscreen","reload"] as const).find(id=>shortcutMatches(id,event));
}
