import type { GraphPosition } from "./graphData";
import type { ProjectedGraphNode } from "./labelLayout";

export interface ConceptMark {
  name: string;
  neighbours: ReadonlySet<string>;
  component: number;
  degree: number;
  radius: number;
}

/** Colour connected components, never inferred links. Unlinked concepts stay neutral. */
export function conceptMarks(adjacency: ReadonlyMap<string, ReadonlySet<string>>) {
  const groups: string[][] = [];
  const visited = new Set<string>();
  for (const name of [...adjacency.keys()].sort()) {
    if (visited.has(name)) continue;
    const group = [name];
    visited.add(name);
    for (const current of group) {
      for (const next of adjacency.get(current) ?? []) {
        if (visited.has(next)) continue;
        visited.add(next);
        group.push(next);
      }
    }
    groups.push(group);
  }
  groups.sort((a,b) => b.length - a.length);
  const marks = new Map<string, ConceptMark>();
  const density = Math.min(1, Math.sqrt(64 / Math.max(1, adjacency.size)));
  groups.forEach((group, index) => {
    for (const name of group) {
      const degree = adjacency.get(name)?.size ?? 0;
      const radius = (degree ? 5.5 + 3.6 * Math.sqrt(Math.min(10, degree)) : 5.2) * density;
      marks.set(name, { name, neighbours: adjacency.get(name)!, component: degree ? index : -1, degree, radius });
    }
  });
  return marks;
}

export function graphInsets(width: number, height: number) {
  const x = Math.min(width * .2, Math.max(52, width * .085));
  const y = Math.min(height * .29, Math.max(height * .11, height < 420 ? 60 : 82));
  return { x, y };
}

type Point = {x:number; y:number; z:number};
type Region = {x:number; y:number; w:number; h:number};

/** Give each connected group its own region in the opening view.
 * Keep isolated nodes on their original force layout unless they collide. */
function separateGroups(points: Point[], marks: readonly ConceptMark[], halfX: number, halfY: number) {
  const groups: number[][] = [];
  marks.forEach(({component},i)=>{
    if (component >= 0) (groups[component] ??= []).push(i);
  });
  if (groups.length < 2) return;

  function place(group: number[], area: Region) {
    const cx = area.x + area.w / 2;
    const cy = area.y + area.h / 2;
    const w = area.w * .44, h = area.h * .44;
    if (group.length === 2) {
      // Keep the orientation of a pair even in very narrow cells.
      const [a,b] = group.map(i=>points[i]);
      const angle = Math.atan2(a.y-b.y,a.x-b.x);
      const dx = Math.cos(angle)*w*.72, dy = Math.sin(angle)*h*.72;
      a.x = cx+dx; a.y = cy+dy; b.x = cx-dx; b.y = cy-dy;
      return;
    }
    // Linearly fit each cluster, keeping its internal proximity and depth.
    for (const axis of ["x","y"] as const) {
      const values = group.map(i=>points[i][axis]);
      const lo = Math.min(...values), hi = Math.max(...values);
      const centre = axis === "x" ? cx : cy;
      const extent = axis === "x" ? w : h;
      group.forEach(i=>{
        const t = (2*points[i][axis] - lo - hi) / Math.max(hi-lo,.0001);
        points[i][axis] = centre + t * extent;
      });
    }
  }

  function divide(items:number[][], area:Region) {
    if (items.length === 1) return place(items[0],area);
    const total = items.reduce((sum,group)=>sum+group.length,0);
    let split = 1, used = items[0].length;
    while (split < items.length-1 && used + items[split].length / 2 < total/2) {
      used += items[split++].length;
    }
    const share = Math.min(.82,Math.max(.18,used / total));
    if (area.w >= area.h) {
      const w = area.w*share;
      divide(items.slice(0,split),{...area,w});
      divide(items.slice(split),{...area,x:area.x + w,w:area.w - w});
    } else {
      const h = area.h*share;
      divide(items.slice(0,split),{...area,h});
      divide(items.slice(split),{...area,y:area.y + h,h:area.h - h});
    }
  }
  divide(groups,{x:-halfX, y:-halfY, w:halfX*2, h:halfY*2});
}

/**
 * Fit a force layout to the actual canvas. Keep the data order and depth.
 * A small screen-space separation pass makes nearby points individually hittable.
 */
export function framePoints(points: readonly (readonly number[])[], width: number, height: number, marks?: readonly ConceptMark[]) {
  const insets = graphInsets(width, height);
  const halfX = Math.max(1, width / 2 - insets.x);
  const halfY = Math.max(1, height / 2 - insets.y);
  const bounds = (axis: number) => {
    let min = Infinity, max = -Infinity;
    for (const point of points) {
      const v = point[axis] ?? 0;
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    const middle = (min + max) / 2;
    return (point: readonly number[]) => max - min > 1e-6
      ? 2 * ((point[axis] ?? 0) - middle) / (max - min) : 0;
  };
  const nx = bounds(0), ny = bounds(1), nz = bounds(2);
  const result = points.map(p => ({x: nx(p) * halfX, y: ny(p) * halfY, z: nz(p)}));
  if (points.length === 2) {
    // Two points do not define a cloud. Leave breathing room on both sides.
    return result.map((p,i) => ({ x: (i ? 1 : -1) * halfX * .56, y: 0, z: p.z * .4 }));
  }
  const gap = Math.min(88, .65 * Math.sqrt(4 * halfX * halfY / Math.max(1, result.length)));
  // Very large 2D unions already get collision resolution in the plane solver.
  if (result.length > 240) return result;
  if (marks && marks.length === result.length) separateGroups(result,marks,halfX,halfY);
  for (let pass = 0; pass < 10; pass++) {
    let moved = false;
    for (let a = 0; a < result.length; a++) {
      const p = result[a];
      for (let b = a+1; b < result.length; b++) {
        const q = result[b];
        let dx = p.x-q.x, dy = p.y-q.y;
        if (Math.abs(dx) >= gap || Math.abs(dy) >= gap) continue;
        const distance = Math.hypot(dx,dy);
        if (distance >= gap - .1) continue;
        if (distance < .001) { dx = 1; dy = 0; }
        const k = (gap - distance) / (2 * (distance < .001 ? 1 : distance));
        p.x = Math.max(-halfX,Math.min(halfX,p.x + dx*k));
        q.x = Math.max(-halfX,Math.min(halfX,q.x - dx*k));
        p.y = Math.max(-halfY,Math.min(halfY,p.y + dy*k));
        q.y = Math.max(-halfY,Math.min(halfY,q.y - dy*k));
        moved = true;
      }
    }
    if (!moved) break;
  }
  if (marks && marks.length === result.length) keepUnlinkedClear(result, marks, halfX, halfY);
  return result;
}

/** An isolated point on a line would look like evidence for a link that does not exist. */
function keepUnlinkedClear(points: Point[], marks: readonly ConceptMark[], halfX: number, halfY: number) {
  if (!marks.some(mark => !mark.degree)) return;
  const byName = new Map(marks.map((mark,i)=>[mark.name,points[i]]));
  for (let i = 0; i < marks.length; i++) {
    const a = points[i];
    for (const other of marks[i].neighbours) {
      if (other <= marks[i].name) continue;
      const b = byName.get(other);
      if (!b) continue;
      const vx = b.x - a.x, vy = b.y - a.y;
      const length = Math.hypot(vx,vy);
      if (length < 1) continue;
      for (let j = 0; j < marks.length; j++) {
        if (marks[j].degree) continue;
        const p = points[j];
        const dx = p.x - a.x, dy = p.y - a.y;
        const along = (dx*vx + dy*vy) / length;
        const distance = (vx*dy - vy*dx) / length;
        if (along < 0 || along > length || Math.abs(distance) >= 19) continue;
        const side = distance < 0 ? -1 : 1;
        for (const offset of [side*21-distance,-side*21-distance]) {
          const x = p.x - vy*offset / length;
          const y = p.y + vx*offset / length;
          if (Math.abs(x) > halfX || Math.abs(y) > halfY) continue;
          if (points.some(q => p !== q && Math.hypot(x-q.x,y-q.y)<26)) continue;
          p.x=x; p.y=y;
          break;
        }
      }
    }
  }
}

/** Perspective projection must fit both wide and portrait workspaces at rest. */
export function fitCloud(points: readonly GraphPosition[], width: number, height: number, distance: number, marks?: readonly ConceptMark[]) {
  const w = Math.max(1, width), h = Math.max(1, height);
  const tangent = .48 * h / Math.max(w, h);
  const positions = framePoints(points, w, h, marks).map(({x,y,z}): GraphPosition => {
    const depth = z * distance * .29;
    const unit = 2 * (distance - depth) * tangent / h;
    return [x*unit, y*unit, depth];
  });
  return { positions, fov: Math.atan(tangent) * 360 / Math.PI };
}

/**
 * Frame a selected neighbourhood in camera space. A fixed "zoom to 78%" clips
 * long edges and puts nodes below the detail card. For a point (x, y, z),
 * its screen x offset is f * (x - dx) / (d - z). Intersect all bounds on
 * dx and dy to choose the smallest feasible distance and a stable target.
 * The origin is the selection, positive y is up, and positive z faces the eye.
 */
export function fitSelection(points:readonly GraphPosition[],width:number,height:number,fov:number,base:number){
  const w=Math.max(1,width),h=Math.max(1,height);
  const f=h/(2*Math.tan(fov*Math.PI/360));
  const wide=w>=680;
  const left=Math.min(62,w*.13),right=wide?332:left;
  const bottom=Math.min(98,h*.19);
  const top=wide?Math.min(100,h*.2):
    Math.min(h*.56,(w<=480?92:60)+Math.min(182,h*.32)+32);
  const bounds=(i:0|1,size:number,near:number,far:number)=>{
    const low=(near-size/2)/f, high=(size/2-far)/f;
    let lower=0,upper=0;
    for(const p of points){
      lower=Math.max(lower,p[i]+high*p[2]);
      upper=Math.min(upper,p[i]+low*p[2]);
    }
    return {
      required:(lower-upper)/(high-low),
      offset:(d:number)=>{
        const min=lower-high*d,max=upper-low*d;
        const ideal=-d*(low+high)/2;
        return Math.min(max,Math.max(min,.7*ideal+.15*(min+max)));
      }
    };
  };
  const x=bounds(0,w,left,right),y=bounds(1,h,bottom,top);
  const nearest=points.reduce((m,p)=>Math.max(m,p[2]),0);
  const distance=Math.max(8,.78*base,nearest+4,x.required,y.required);
  return {distance,x:x.offset(distance),y:y.offset(distance)};
}

/** Label hubs first. Opening a dense graph should not produce a wall of text. */
export function keyLabels(nodes: readonly ProjectedGraphNode[], marks: ReadonlyMap<string, ConceptMark>,
  width: number, height: number, matches: ReadonlySet<string>) {
  const budget = Math.max(3, Math.min(17, Math.round(width * height / 39000)));
  const sorted = nodes.filter(n => n.x >= 0 && n.y >= 0 && n.x <= width && n.y <= height && Math.abs(n.depth) <= 1)
    .sort((a,b) => Number(matches.has(b.name)) - Number(matches.has(a.name)) ||
      (marks.get(b.name)?.degree ?? 0) - (marks.get(a.name)?.degree ?? 0) || a.name.localeCompare(b.name));
  const linked = sorted.filter(node => (marks.get(node.name)?.degree ?? 0) > 0).length;
  const count = Math.min(budget, Math.max(5, linked, Math.ceil(sorted.length * .46)));
  return new Set(sorted.slice(0, count).map(n=>n.name));
}
