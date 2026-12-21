import {measurementKeys,unitAfter} from "./measurements";
import {quotedText, visibleSource} from "./passages";
import type {Extract,Proof} from "./sources";

export const isObject=(value:unknown):value is Record<string,unknown>=>
  value!==null&&typeof value==="object"&&!Array.isArray(value);

/** Match original spans, including signs, ranges and scientific notation. No numeric coercion. */
export function literalInQuote(quote:string, value:string){
  if(!value)return false;
  for(let i=quote.indexOf(value);i>=0;i=quote.indexOf(value,i+1)){
    const before=quote.slice(0,i),after=quote.slice(i+value.length);
    if(/^[+−-]\s*\d/.test(value)&&/\d\s*(?:[Ee]|\^|×\s*10|[–-])?\s*$/.test(before))continue;
    if(/^[\d.]/.test(value)){
      if(/[\d.]$/.test(before)||/\d[,，.]$/.test(before)||/\d\s*(?:to|至|到|~)\s*$/i.test(before)||
        /[+−±≤≥<>~≈–—-]\s*$/.test(before)||/\d\s*(?:[eE]|[x×]\s*10\s*\^?)\s*$/.test(before))continue;
    }
    if(/\d$/.test(value)&&unitAfter(after))continue;
    if(/\d$/.test(value)&&/^(?:\d|[.,]\d|[Ee][+−-]?\d|\s*[%％]|\s*[x×]\s*10\b|\s*(?:±|–|−|-|~|至|到|to\s)\s*\d)/.test(after))continue;
    if(/\d\s*(?:[a-zμµ]+|%|°C)$/i.test(value)&&/^(?:\/|⁻|⁰|¹|²|³|⁴|⁵|⁶|⁷|⁸|⁹|[-−]\d)/.test(after))continue;
    if(/^\d/.test(value)&&/[A-Za-z]$/.test(before))continue;
    if(/^[a-z]/i.test(value)&&/[a-z\d]$/i.test(before))continue;
    if(/[a-z]$/i.test(value)&&/^[a-z\d]/i.test(after))continue;
    return true;
  }
  return false;
}

export function proofFor(raw:unknown, pool:ReadonlyMap<string,Extract>):Proof|undefined {
  if(!isObject(raw)||typeof raw.id!=="string")return;
  const source=pool.get(raw.id);
  if(!source||raw.page!==undefined&&raw.page!==source.page)return;
  const quote=visibleSource(source.text,raw.quote);
  if(!quote||quote.length<8)return;
  // Prevent a quote from starting halfway through an original number.
  if(!literalInQuote(source.text,quote))return;
  return {ref:source.ref,page:source.page,quote};
}
export const proofKey=(p:Proof)=>JSON.stringify([p.ref.id,p.page,p.quote]);
export const uniqueProofs=(refs:Proof[])=>[...new Map(refs.map(p=>[proofKey(p),p])).values()];

export function groundedFigures(claim:string,sources:Proof[]) {
  const got=new Set(sources.flatMap(s=>measurementKeys(s.quote)));
  return measurementKeys(claim).every(token=>got.has(token));
}

export function safeClaim(text:unknown,refs:Proof[]){
  if(typeof text!=="string")return;
  const body=quotedText(text);
  if(!body||body.length>1200||!refs.length||/(?:\[p\.?\s*\d+|https?:\/\/|10\.\d{4,9}\/|\[\d+\])/i.test(body))return;
  if(!groundedFigures(body,refs))return;
  return body;
}
