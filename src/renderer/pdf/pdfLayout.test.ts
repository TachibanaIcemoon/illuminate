import { expect, describe, it } from "vitest";
import { passageCard, canvasScale, layoutPages, PAGE_GAP, PAGE_MARGIN, pageAt, remapPosition, visiblePages } from "./pdfLayout";

const portrait = {width: 600, height: 800};
const landscape = {width: 900, height: 450};
const mixed = new Map([[2, landscape]]);
const pageWidth = 600 + PAGE_MARGIN * 2;

describe("continuous PDF scrolling", () => {
  it("places selection results away from the highlighted passage", () => {
    const view={left:20,right:1220,top:120,bottom:920};
    expect(passageCard(view,{left:120,right:1140,top:241,bottom:285})).toHaveProperty("top");
    expect(passageCard(view,{left:120,right:1140,top:760,bottom:795})).toHaveProperty("bottom");
    expect(passageCard(view,{left:830,right:1150,top:230,bottom:860})).toMatchObject({left:14});
    expect(passageCard(view,{left:58,right:490,top:230,bottom:860})).toMatchObject({right:22});
  });
  it("centres the initial reading column without overriding explicit fit or manual zoom", () => {
    const [normal, wide] = layoutPages(2, portrait, mixed, 1520, null, 0, true).sheets;
    expect(normal.width).toBe(960);
    expect(normal.left).toBe(280);
    expect(wide.width).toBe(1488);
    expect(layoutPages(1,portrait,mixed,1520,null,0).sheets[0].width).toBe(1488);
    expect(layoutPages(1,portrait,mixed,1520,2,0,true).sheets[0].width).toBe(1200);
    expect(layoutPages(1,portrait,mixed,632,null,0,true).sheets[0].width).toBe(600);
  });

  it("centres mixed paper sizes and fits each sheet without horizontal overflow", () => {
    const doc = layoutPages(3, portrait, mixed, pageWidth, null, 0);
    const [a,b,c] = doc.sheets;
    expect(a.height).toBe(800);
    expect(b.height).toBe(300);
    expect(b.top).toBe(a.top + a.height + PAGE_GAP);
    expect(c.top).toBe(b.top + b.height + PAGE_GAP);
    expect(doc.height).toBe(c.top + c.height + PAGE_MARGIN);
    expect(doc.width).toBe(pageWidth);
    expect(b.left).toBe(PAGE_MARGIN);
    expect(a.left).toBe(PAGE_MARGIN);
    const fixed = layoutPages(3, portrait, mixed, pageWidth, 1, 0);
    expect(fixed.width).toBe(900 + 2 * PAGE_MARGIN);
    expect(fixed.sheets[0].left).toBe(PAGE_MARGIN + 150);
  });

  it("tracks the viewport centre across the gap, and respects start and end", () => {
    const doc = layoutPages(3, portrait, mixed, pageWidth, 1, 0);
    const mid = doc.sheets[1].top - PAGE_GAP / 2;
    expect(pageAt(doc.sheets, -1)).toBe(1);
    expect(pageAt(doc.sheets, doc.height + 40)).toBe(3);
    for (const d of [-1, 1, -2]) {
      expect(visiblePages(doc, mid - 225 + d, 450).current).toBe(d < 0 ? 1 : 2);
    }
    expect(visiblePages(doc, 0, 1600).current).toBe(1);
    expect(visiblePages(doc, doc.height - 1750, 1750).current).toBe(3);
  });

  it("keeps a small mounted window on a large document and when jumping back", () => {
    const doc = layoutPages(2000, portrait, mixed, 1400, .5, 0);
    const target = doc.sheets[1322];
    const view = visiblePages(doc, target.top + 50, 600);
    expect(view).toEqual({first:1322, current:1323, last:1325});
    expect(visiblePages(doc, 0, 600)).toEqual({first:1, current:1, last:3});
    expect(visiblePages(doc, doc.height - 600, 600)).toEqual({first:1998, current:2000, last:2000});
  });

  it("keeps the cursor anchor through zoom and changes to earlier page sizes", () => {
    const a = layoutPages(4, portrait, new Map(), pageWidth, 1, 0);
    const b = layoutPages(4, portrait, mixed, pageWidth, 1.5, 0);
    const point = {x: a.sheets[2].left + 120, y: a.sheets[2].top + 510};
    const to = remapPosition(a,b,point);
    expect(to).toEqual({x: b.sheets[2].left + 180, y: b.sheets[2].top + 765});
    expect(remapPosition(b,a,to)).toEqual(point);
    expect(remapPosition(a,b,{x:0,y:a.sheets[2].top-4}).y).toBe(b.sheets[2].top-4);
  });

  it("rotates all sheets and bounds the backing store, even for oversized scans", () => {
    for (const rotation of [90,270]) {
      const doc = layoutPages(3,portrait,mixed,pageWidth,1,rotation);
      expect(doc.sheets[0]).toMatchObject({width:800,height:600});
      expect(doc.sheets[1]).toMatchObject({width:450,height:900});
    }
    expect(canvasScale(700,900,2)).toBe(2);
    const scale = canvasScale(24000,18000,3);
    expect(24000*18000*scale**2).toBeLessThanOrEqual(8_388_609);
    expect(canvasScale(45000,300,3)*45000).toBeLessThanOrEqual(8192);
  });
});
