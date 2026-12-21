import { it,expect } from "vitest";
import { actions,bindingFor,bindingFrom,conflict,shortcuts,sanitizeShortcuts,validBinding } from "./shortcuts.js";
it("validates single codes and normalized modifier combinations",()=>{
  for(const id of actions)expect(validBinding(shortcuts[id][2],id),id).toBe(true);
  expect(bindingFor("voice",{})).toBe("Space");
  expect(bindingFor("voice",{voiceKey:"F9"})).toBe("F9");
  expect(bindingFrom({code:"KeyK",ctrlKey:true,altKey:true,shiftKey:true} as KeyboardEvent)).toBe("Ctrl+Alt+Shift+KeyK");
  expect(bindingFrom({key:" ",code:"Space",isComposing:true} as KeyboardEvent)).toBe("");
  expect(sanitizeShortcuts({newChat:"F7",settings:"off",back:"Ctrl+Ctrl+KeyJ",assistant:"Alt+F4",voice:"KeyS",unknown:"X"})).toEqual({newChat:"F7",settings:"off"});
});
it("detects conflicts in the same context and keeps separate tools independent",()=>{
  expect(conflict("voice","Ctrl+KeyK",{})).toBe("search");
  expect(conflict("search","Space",{})).toBe("voice");
  expect(conflict("play","Space",{})).toBeUndefined();
  expect(conflict("search","F9",{voiceKey:"F9"})).toBe("voice");
  expect(conflict("settings","Ctrl+KeyK",{shortcuts:{search:"off"}})).toBeUndefined();
});
it("reserves edge shortcuts without stealing existing custom bindings",()=>{
  expect(bindingFor("navigation",{})).toBe("Ctrl+KeyB");
  expect(bindingFor("shelf",{})).toBe("Ctrl+KeyL");
  expect(conflict("settings","Ctrl+KeyL",{})).toBe("shelf");
  expect(bindingFor("navigation",{voiceKey:"Ctrl+KeyB"})).toBe("off");
  expect(bindingFor("shelf",{shortcuts:{assistant:"Ctrl+KeyL"}})).toBe("off");
  expect(bindingFor("shelf",{shortcuts:{shelf:"F8"}})).toBe("F8");
  expect(bindingFor("navigation",{shortcuts:{navigation:"off"}})).toBe("off");
});
