// The app runs with Chromium's DOM. This small test adapter uses the existing XML parser in Node.
import { DOMParser as Parser, XMLSerializer as Serializer } from "@xmldom/xmldom";
import { vi } from "vitest";
export function installXMLDOM() {
  const descendants = (n: any): any[] => Array.from(n.childNodes ?? []).flatMap((c: any) => [c,...descendants(c)]);
  const matches = (n: any, selector: string): boolean => {
    const parts = selector.trim().split(/\s+/), last = parts.pop()!;
    if (!(last === "[id]" ? n.hasAttribute?.("id") : n.tagName === last)) return false;
    let parent = n.parentNode;
    while (parts.length) { const want = parts.pop()!; while (parent && parent.tagName !== want) parent = parent.parentNode; if (!parent) return false; parent = parent.parentNode; }
    return true;
  };
  const decorate = (doc: any) => {
    for (const n of [doc,...descendants(doc)]) {
      if(n.nodeType===1 && !n.__browserAttribute){const get=n.getAttribute.bind(n);n.getAttribute=(name:string)=>n.hasAttribute(name)?get(name):null;n.__browserAttribute=true;}
      Object.defineProperty(n,"children",{configurable:true,get:()=>Array.from(n.childNodes ?? []).filter((c:any)=>c.nodeType===1)});
      Object.defineProperty(n,"parentElement",{configurable:true,get:()=>n.parentNode?.nodeType===1?n.parentNode:null});
      Object.defineProperty(n,"id",{configurable:true,get:()=>n.getAttribute?.("id") ?? ""});
      n.querySelectorAll = (s:string) => descendants(n).filter((c:any)=>c.nodeType===1 && s.split(",").some((part)=>matches(c,part)));
      n.querySelector = (s:string) => n.querySelectorAll(s)[0] ?? null;
      n.closest = (s:string) => {let c=n;while(c){if(matches(c,s))return c;c=c.parentNode;}return null;};
      n.remove = () => n.parentNode?.removeChild(n);
      n.replaceWith = (...values:any[]) => {for(const v of values)n.parentNode.insertBefore(v,n);n.remove();};
      n.contains = (c:any) => n===c || descendants(n).includes(c);
    }
    if(doc.importNode){const imp=doc.importNode.bind(doc); doc.importNode=(n:any,deep:boolean)=>{const r=imp(n,deep);decorate({childNodes:[r]});return r;};}
    if(doc.createElement){const create=doc.createElement.bind(doc);doc.createElement=(name:string)=>{const r=create(name);decorate({childNodes:[r]});return r;};}
    return doc;
  };
  vi.stubGlobal("DOMParser",class { parseFromString(text:string,type:any) {return decorate(new Parser().parseFromString(text,type));} });
  vi.stubGlobal("XMLSerializer",Serializer);
}
