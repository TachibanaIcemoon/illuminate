import {describe, expect, it} from "vitest";
import {buildAdjacency, createDeterministicLayout, generateGraphEdges, type GraphPosition} from "./graphData";
import {conceptMarks, fitCloud, fitSelection, framePoints, graphInsets, keyLabels} from "./graphPresentation";
import {placeGraphLabels, type ProjectedGraphNode} from "./labelLayout";

const concepts = Array.from({length:29}, (_,i) => ({
  name:"C"+i, definition:"", related_concepts: i === 0 ? ["C1","C2","C3","C4"] :
    i >= 5 && i < 13 ? ["C"+(i+1)] : [],
}));
const edges = generateGraphEdges(concepts);
const marks = conceptMarks(buildAdjacency(concepts,edges));
const names = concepts.map(c=>c.name);
const layout = createDeterministicLayout(names,edges);

describe("knowledge graph presentation",()=>{
  it("keeps isolated concepts separate and sizes hubs by real neighbours",()=>{
    expect(edges).toHaveLength(12);
    expect(marks.size).toBe(29);
    expect(marks.get("C0")?.degree).toEqual(4);
    expect(marks.get("C0")!.radius).toBeGreaterThan(marks.get("C1")!.radius);
    expect(marks.get("C4")!.component).toBe(marks.get("C0")!.component);
    expect(marks.get("C0")!.component).not.toBe(marks.get("C7")!.component);
    expect(marks.get("C28")!.component).toBe(-1);
    expect(conceptMarks(buildAdjacency([...concepts].reverse(),edges))).toEqual(marks);
  });

  it.each([[1220,800],[900,525],[470,610],[360,340]])("frames 29 real nodes in %i × %i",(w,h)=>{
    const distance = 39;
    const camera = fitCloud(names.map(n=>layout[n]),w,h,distance,names.map(n=>marks.get(n)!));
    const focal = h / (2 * Math.tan(camera.fov*Math.PI/360));
    const x = camera.positions.map(([x,,z])=>x*focal/(distance-z)+w/2);
    const y = camera.positions.map(([,y,z])=>h/2-y*focal/(distance-z));
    const pad=graphInsets(w,h);
    expect(Math.min(...x)).toBeGreaterThanOrEqual(pad.x-.1);
    expect(Math.max(...x)).toBeLessThanOrEqual(w-pad.x+.1);
    expect(Math.min(...y)).toBeGreaterThanOrEqual(pad.y-.1);
    expect(Math.max(...y)).toBeLessThanOrEqual(h-pad.y+.1);
    expect(Math.max(...x)-Math.min(...x)).toBeGreaterThan(w*.66);
    expect(Math.max(...y)-Math.min(...y)).toBeGreaterThan(h*.56);
    expect(new Set(camera.positions.map(p=>p[2])).size).toBeGreaterThan(4);
  });

  it("frames tiny networks and separates coincident projections",()=>{
    const origin:GraphPosition=[0,0,0];
    expect(framePoints([],0,0)).toEqual([]);
    expect(framePoints([origin],810,620)).toEqual([{x:0,y:0,z:0}]);
    const pair=framePoints([origin,origin],810,620);
    expect(pair[0].x).toBeLessThan(0);expect(pair[1].x).toBeGreaterThan(0);
    const sparse=framePoints([origin,origin,[20,30,9]],810,620);
    expect(Math.abs(sparse[0].x-sparse[1].x)).toBeGreaterThan(20);
  });

  it("does not draw an isolated node on a real edge",()=>{
    const vertices = new Map([["a",new Set(["b"])],["b",new Set(["a"])],["c",new Set<string>()]]);
    const styles=conceptMarks(vertices);
    const [a,b,c]=framePoints([[-20,0],[20,0],[0,0]],800,620,[...vertices.keys()].map(k=>styles.get(k)!));
    expect(a.y).toBeCloseTo(b.y);
    expect(Math.abs(c.y-a.y)).toBeGreaterThan(19);
  });

  it("uses an unoccupied side of the hub for a label",()=>{
    const nodes:ProjectedGraphNode[]=[
      {name:"hub", x:200, y:150, radius:9, depth:0, emphasis:"normal"},
      {name:"peer",x:200, y:25, radius:6, depth:0, emphasis:"normal"}
    ];
    const [label]=placeGraphLabels(nodes,{width:400,height:300,showAll:false,
      featured:new Set(["hub"]),edges:[{source:"hub",target:"peer"}]});
    expect(label.y).toBeGreaterThan(150);
  });
  it("prioritises named results and hubs without labelling everything",()=>{
    const nodes:ProjectedGraphNode[]=names.map((name,i)=>({
      name,depth:0,emphasis:"normal",radius:6,x:60+i%6*120,y:45+Math.floor(i/6)*90
    }));
    const featured=keyLabels(nodes,marks,730,500,new Set(["C28"]));
    expect([...featured][0]).toBe("C28");expect(featured.has("C0")).toBe(true);
    expect(featured.size).toBeLessThan(nodes.length/2);
    const labels=placeGraphLabels(nodes,{width:730,height:500,featured,showAll:false});
    expect(labels.every(l=>featured.has(l.name))).toBe(true);
    expect(labels.length).toBeGreaterThan(2);
  });
});

describe("perspective focus",()=>{
  it.each([[1024,740],[680,510],[1280,550],[540,780],[420,660],[340,450]])(
    "keeps related nodes clear of controls in a %i by %i canvas",(w,h)=>{
      const points:GraphPosition[]=[[0,0,0],[-13,12,-3],[12,2,8],[4,-14,5],[6,12,-9]];
      const {x,y,distance}=fitSelection(points,w,h,46,32);
      const f=h/(2*Math.tan(46*Math.PI/360));
      for(const [dx,dy,z] of points){
        const left=w/2+f*(dx-x)/(distance-z), top=h/2-f*(dy-y)/(distance-z);
        expect(left).toBeGreaterThan(35);
        expect(left).toBeLessThan(w-(w>=680?320:35));
        expect(top).toBeGreaterThan(w>=680?80:Math.min(h*.55,(w<=480?92:60)+Math.min(182,h*.32)));
        expect(top).toBeLessThan(h-73);
      }
    });
  it("stays finite for a single point on a tiny canvas during resize",()=>{
    const v=fitSelection([],0,0,40,17);
    expect([v.x,v.y,v.distance].every(Number.isFinite)).toBe(true);
    expect(v.distance).toBeGreaterThan(8);
  });
});
