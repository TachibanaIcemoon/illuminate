import type { PdfSearchMatch } from "../pdf/pdfReaderUtils";

export interface Passage extends PdfSearchMatch {
  quote:string;
}
export function passage(pageNumber:number, original:string): Passage {
  const quote=original.replace(/\s+/g," ").trim();
  return {pageNumber,quote,start:0,length:quote.length};
}

/** Page-only citations can be navigated, but cannot attest a quote. */
export function paperPageHints(value:string, pageCount:number) {
  const pages=new Set<number>();
  for(const match of value.matchAll(/\[(?:p(?:age)?\.?\s*|第\s*)(\d{1,6})(?:\s*页)?\]/gi)) {
    const n=Number(match[1]);
    if(n>=1&&n<=pageCount)pages.add(n);
  }
  return [...pages];
}

export const quotedText = (text:string)=>text.replace(/\s+/gu," ").trim();

export function visibleSource(text:string, quote:unknown) {
  if(typeof quote!=="string")return;
  const value=quotedText(quote);
  if(!value||value.length>1600||!quotedText(text).includes(value))return;
  return value;
}
