import {describe,expect,it} from "vitest";
import {emptyLayout,fitPanels,togglePanel,closePanel,panelLimit} from "./panelLayout";

describe("workspace columns",()=>{
  it("shares a single track between the two left views",()=>{
    const a=togglePanel(emptyLayout,"navigation",true);
    const b=togglePanel(a,"assistant",true);
    const c=togglePanel(b,"shelf",true);
    expect(c).toEqual({left:"shelf",assistant:true,last:"shelf"});
    expect(closePanel(c,"navigation")).toBe(c);
    expect(closePanel(c,"shelf")).toEqual({assistant:true,last:"assistant"});
    expect(closePanel(c,"assistant")).toEqual({assistant:false,left:"shelf",last:"shelf"});
  });
  it("preserves the most recent side at narrow sizes and never reopens a closed pane",()=>{
    const left=togglePanel(emptyLayout,"shelf",true);
    const both=togglePanel(left,"assistant",true);
    const right=fitPanels(both,false);
    expect(right).toEqual({assistant:true,last:"assistant"});
    expect(fitPanels(right,true)).toBe(right);
    expect(togglePanel(right,"shelf",false)).toEqual(left);
    expect(togglePanel(left,"shelf",true)).toEqual(emptyLayout);
    expect(fitPanels(togglePanel(both,"navigation",true),false).left).toBe("navigation");
    expect(togglePanel(right,"assistant",false,true)).toEqual(right);
  });
  it("reserves space for work even at the maximum width of both resize handles",()=>{
    for(const w of [1240,1280,1390,1440,1600,1990]){
      expect(w-panelLimit(w,true,"left")-panelLimit(w,true,"right")-40).toBeGreaterThanOrEqual(540);
    }
  });
});
