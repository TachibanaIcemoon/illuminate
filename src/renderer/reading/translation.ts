import type {PDFDocumentProxy} from "pdfjs-dist";
import {waitForOperation} from "../ai/operation";
import {findPdfTextItemMatches} from "../pdf/pdfReaderUtils";
import {measurementKeys} from "./measurements";
import {locatePassage, quotedText, registerHealedPassageQuote} from "./passages";
import {modelText, parseReply, ReadingError, type ReadingJob} from "./readingModel";

interface TextItem {
  str:string;
  width?:number;
  height?:number;
  transform?:number[];
  hasEOL?:boolean;
  x?:number;
  y?:number;
}
const textItem=(v:unknown):v is TextItem=>!!v&&typeof v==="object"&&"str" in v&&typeof v.str==="string";
export type Language="zh"|"en";
export type SelectionAction="translate"|"explain"|"question";
export type TranslationPair={id:number;original:string;translation:string;numericMismatch:boolean};

function splitLong(text:string, maximum=760){
  const pieces:string[]=[];
  while(text.length>maximum){
    const fragment=text.slice(0,maximum);
    let stop=Math.max(fragment.lastIndexOf(". "),fragment.lastIndexOf("。"),fragment.lastIndexOf("; "))+1;
    if(stop<.35*maximum)stop=fragment.lastIndexOf(" ");
    if(stop<.35*maximum)stop=maximum;
    if(/[\ud800-\udbff]/.test(text[stop-1]))stop--;
    pieces.push(text.slice(0,stop).trim());text=text.slice(stop).trim();
  }
  if(text)pieces.push(text);
  return pieces;
}

// ============================================================================
// Academic Chemistry / Materials PDF Layout, Sub/Superscript & IUPAC Hyphen Engine
// ============================================================================

interface SanitizedAtom {
  readonly itemIndex:number;
  readonly str:string;
  readonly x:number;
  readonly y:number;
  readonly width:number;
  readonly hasExplicitWidth:boolean;
  readonly height:number;
  readonly hasEOL:boolean;
  spaceBefore:boolean;
  spaceAfter:boolean;
}

interface LineFragment {
  readonly text:string;
  readonly left:number;
  right:number;
  readonly hasExplicitWidth:boolean;
  readonly y:number;
  readonly topY:number;
  readonly bottomY:number;
  readonly height:number;
  readonly hasEOL:boolean;
  readonly itemIndices:readonly number[];
}

interface OrderedStreamLine extends LineFragment {
  readonly streamId:string;
}

const PDF_LIGATURE_MAP:Readonly<Record<string,string>>={
  "\uFB00":"ff",
  "\uFB01":"fi",
  "\uFB02":"fl",
  "\uFB03":"ffi",
  "\uFB04":"ffl",
  "\uFB05":"ft",
  "\uFB06":"st",
};

const METAL_AND_ELEMENT_HYPHEN_PREFIXES=new Set([
  "Au","Pd","Pt","Ru","Rh","Ir","Ag","Cu","Fe","Co","Ni","Zn","Mn","Cr","Mo",
  "Ti","Zr","Hf","Ce","La","Al","Ga","In","Sn","Sb","Bi","Li","Na","Cs","Mg",
  "Ca","Sr","Ba","Cd","Si","Ge","Se","Te","Br","Cl",
]);

const SCIENTIFIC_HYPHENATED_PAIRS=new Set([
  "single-atom","dual-atom","double-layer","triple-bond","metal-organic",
  "rate-determining","rate-limiting","space-time","charge-transfer","charge-carrier",
  "first-order","second-order","third-order","first-principles","root-mean","mean-square",
  "high-performance","high-throughput","high-resolution","high-temperature","high-entropy","high-angle","high-spin",
  "low-temperature","low-cost","low-overpotential","low-spin","low-index",
  "solid-state","solid-phase","liquid-phase","gas-phase","gas-diffusion",
  "self-driving","self-assembly","self-supported","self-healing","self-consistent",
  "cross-coupling","cross-linked","cross-linking","cross-section","cross-sectional",
  "co-precipitation","co-doped","co-doping","co-catalyst","co-adsorption","co-feeding",
  "half-wave","half-life","half-cell","half-reaction","open-circuit","closed-shell",
  "one-pot","one-step","two-step","two-electron","four-electron","three-electrode",
  "one-dimensional","two-dimensional","three-dimensional",
  "near-edge","fine-structure","spin-polarized","spin-orbit","plane-wave",
  "gram-scale","large-scale","pilot-scale","atomic-scale","room-temperature",
  "long-term","long-range","long-lived","short-range","short-circuit","real-time","real-space",
  "earth-abundant","solvent-free","metal-free","base-free","acid-base","water-splitting",
  "tert-butyl","tert-amyl","tert-butanol","sec-butyl","sec-butanol",
  "para-xylene","ortho-xylene","meta-xylene","para-nitrophenol","trans-stilbene","cis-stilbene",
  "in-situ","ex-situ","in-plane","out-of-plane","in-operando",
]);

const COMPOUND_HYPHEN_PREFIX_GUARDS:Readonly<Record<string,RegExp>>={
  single:/^(?:t|ts|ton|tons)$/iu,
  double:/^(?:t|ts|d)$/iu,
  triple:/^(?:t|ts|d)$/iu,
  dual:/^(?:ity|ities|ism)$/iu,
  multi:/^(?:pl(?:e|es|y|ied|ying|ier|iers|icity|icities|ication|ications)|layer|layers|functional|component|components|nuclear|metallic)$/iu,
  self:/^(?:ish|ishly|less)$/iu,
  non:/^(?:e)$/iu,
  semi:/^(?:conduct\w*)$/iu,
  quasi:/^$/u,
  pseudo:/^(?:nym\w*)$/iu,
  cross:/^(?:ed|ing|es)$/iu,
  high:/^(?:er|est|ly|light\w*)$/iu,
  low:/^(?:er|ered|ering|est|ly)$/iu,
  solid:/^(?:if\w*|it\w*|arit\w*|s)$/iu,
  liquid:/^(?:at\w*|s)$/iu,
  gas:/^(?:eous|es|if\w*)$/iu,
  metal:/^(?:lic|loid\w*|lurg\w*|lat\w*|s)$/iu,
  open:/^(?:ed|ing|er|ers|ly|ness|s)$/iu,
  closed:/^(?:ness)$/iu,
  well:/^(?:s|ed|ing)$/iu,
  full:/^(?:y|er|est|ness)$/iu,
  half:/^(?:ves)$/iu,
  first:/^(?:ly|s)$/iu,
  second:/^(?:ly|s|ary|arily)$/iu,
  third:/^(?:ly|s)$/iu,
  one:/^(?:s|ness)$/iu,
  two:/^(?:s)$/iu,
  three:/^(?:s)$/iu,
  four:/^(?:th|ths|teen\w*)$/iu,
  rate:/^(?:d|s)$/iu,
  space:/^(?:d|s|r|rs)$/iu,
  time:/^(?:d|s|ly|less|r|rs)$/iu,
  spin:/^(?:el|els|ning|ner|ners|dle|dles)$/iu,
  charge:/^(?:d|s|r|rs)$/iu,
  water:/^(?:s|ed|ing|y)$/iu,
  acid:/^(?:ic|ity|ities|s|if\w*)$/iu,
  base:/^(?:d|s|line|lines|ment|ments)$/iu,
  free:/^(?:ly|ze|zes|zing|dom|r|st)$/iu,
  solvent:/^(?:s)$/iu,
  earth:/^(?:s|ly|y|en)$/iu,
  noble:/^(?:s|r|st|ness)$/iu,
  room:/^(?:s|y)$/iu,
  long:/^(?:er|est|evity|itudin\w*)$/iu,
  short:/^(?:er|est|age|ages|en|ened|ening|ly)$/iu,
  real:/^(?:iz\w*|is\w*|it\w*|ly|m|ms)$/iu,
  gram:/^(?:s|mar\w*)$/iu,
  tert:/^(?:iary)$/iu,
  sec:/^(?:ond\w*|tion\w*|tor\w*|ret\w*|ur\w*)$/iu,
};

const COMPOUND_HYPHEN_SUFFIX_GUARDS:Readonly<Record<string,RegExp>>={
  free:/^(?:care)$/iu,
  based:/^(?:a|de)$/iu,
  driven:/^$/u,
  assisted:/^(?:un)$/iu,
  like:/^(?:un|dis|a)$/iu,
  type:/^(?:proto|stereo|pheno|geno|arche|sub|logo)$/iu,
  rich:/^(?:en)$/iu,
  poor:/^$/u,
  doped:/^(?:un)$/iu,
  supported:/^(?:un)$/iu,
  catalyzed:/^(?:un)$/iu,
  mediated:/^(?:un|inter|im)$/iu,
  induced:/^$/u,
  resolved:/^(?:un)$/iu,
  programmed:/^(?:pre|re|un)$/iu,
  selective:/^(?:chemo|regio|stereo|enantio|diastereo|un|non|bio|photo|electro)$/iu,
  scale:/^(?:nano|micro|macro|meso|multi|up|down|re)$/iu,
  fold:/^(?:un|re|in|en|man|mani|scaf|two|three|four|five|six|seven|eight|nine|ten)$/iu,
  order:/^(?:dis|re|un|sub|pre|in|b)$/iu,
  layer:/^(?:mono|bi|tri|multi|inter|over|under|sub|out|p)$/iu,
  wave:/^(?:micro)$/iu,
  band:/^(?:hus|broad|side|sub|wrist|head)$/iu,
  dependent:/^(?:in|inter|co)$/iu,
  derived:/^(?:un)$/iu,
  modified:/^(?:un)$/iu,
  deficient:/^(?:immun\w*)$/iu,
};

const UNHYPHENATED_IN_EX_WORDS_REGEX=
  /^(?:in(?:vestigat|creas|dicat|troduc|termediat|corporat|itial|depend|fluenc|clud|habit|hibit|ject|organ|sulat|tegrat|tens|teract|terest|terfac|tern|terpret|trins|vit|volv|form|heren|evitab|fer|fin|flam|frared|gredien|spic|spir|stabil|stanc|stant|stead|stitut|struct|strument|sufficien|tak|tuit|cipien|cid|clin|compat|complet|compress|cur|deed|defin|delib|dulg|ert|finit|fus|gest|hal|herit|homogen|house|let|line|put|quir|scrib|sert|sid|sist|solub|spect|stall|stinct|tact|tak|tend|tent|terior|timat|to|tricat|trud|undat|valid|variab|vent|vers|vert|visib|vok)|ex(?:periment|hibit|tract|chang|cellen|ceed|cit|clus|ecut|haust|ist|pand|pans|pect|pens|perien|plain|planat|plicit|ploit|plor|pos|press|tend|tens|tern|trem|amin|ampl|act|agger|alt|cav|cel|cept|cess|claim|clud|curs|cus|empl|empt|ercis|ergon|ert|foliat|hal|hilar|hort|hum|ig|il|it|on|orbit|otherm|otic|pandi|pedi|pel|pir|port|puls|quisit|siccat|solut|temp|termin|tinct|tinguish|tirp|tort|trapolat|trins|trud|uber|ud|ult))/iu;

function expandPdfLigatures(token:string):string {
  return token.replace(/[\uFB00-\uFB06]/gu,(ch)=>PDF_LIGATURE_MAP[ch]??ch);
}

function shouldPreserveHyphenOnLineWrap(
  prefixWord:string,
  suffixWord:string,
  hyphenChar="-",
):boolean {
  if(hyphenChar==="\u2011")return true;
  // Numeric/single-letter/Greek/stereo IUPAC locants ("5-", "2,5-", "1,4-", "N-", "O-", "C-", "p-", "m-", "o-", "α-", "β-", "γ-", "(R)-", "TiO2-")
  if(!/^[A-Za-z]{2,}$/u.test(prefixWord))return true;
  // Acronym or camelCase chemical/material prefix ("DMSO-d6", "pH-dependent", "MOF-derived", "XPS-derived")
  if(/[A-Z]/u.test(prefixWord.slice(1)))return true;
  // Uppercase, digit, or Greek letter starting suffix ("Au-Pd/TiO2", "propan-2-ol", "trans-β-methylstyrene", "5-hydroxymethyl-2-furancarboxylic")
  if(/^[A-Z0-9\u0370-\u03FF]/u.test(suffixWord))return true;
  // Capitalized metal/element symbol prefix ("Au-", "Pd-", "Pt-", "Cu-", "Fe-", "Co-", "Ni-", "Ti-", "Ce-")
  if(METAL_AND_ELEMENT_HYPHEN_PREFIXES.has(prefixWord))return true;

  const pLower=prefixWord.toLowerCase();
  const sLower=suffixWord.toLowerCase();

  if(SCIENTIFIC_HYPHENATED_PAIRS.has(`${pLower}-${sLower}`))return true;

  if(pLower==="co"){
    return /^(?:precipitat|dop|catalys|adsorp|feed|solven|monomer|reactant|exist|depos|crystalliz|assembl|oxidant|reductant)/iu.test(sLower);
  }
  if(pLower==="in"||pLower==="ex"){
    return !UNHYPHENATED_IN_EX_WORDS_REGEX.test(`${pLower}${sLower}`);
  }

  const prefixGuard=COMPOUND_HYPHEN_PREFIX_GUARDS[pLower];
  if(prefixGuard && !prefixGuard.test(sLower)){
    return true;
  }

  const suffixGuard=COMPOUND_HYPHEN_SUFFIX_GUARDS[sLower];
  if(suffixGuard && !suffixGuard.test(pLower)){
    return true;
  }

  return false;
}

function healParagraphLineWraps(rawInput:string):string {
  if(!rawInput)return "";
  const chars:string[]=[];

  const getTrailingHyphenPrefix=():string=>{
    let idx=chars.length-1;
    if(idx>=0 && chars[idx]===")"){
      while(idx>=0 && /[A-Za-z0-9,()'′]/u.test(chars[idx]))idx-=1;
      return chars.slice(idx+1).join("");
    }
    while(idx>=0 && /[A-Za-z0-9,\u0370-\u03FF'′]/u.test(chars[idx]))idx-=1;
    return chars.slice(idx+1).join("").replace(/^[,']+/u,"");
  };

  let cursor=0;
  while(cursor<rawInput.length){
    const ch=rawInput[cursor];

    if(/[\u200B-\u200D\uFEFF]/u.test(ch)){
      cursor+=1;
      continue;
    }

    if(ch==="\u00AD"){
      cursor+=1;
      const softWrap=/^[ \t]*\r?\n[ \t]*(?=[a-z\uFB00-\uFB06])|^[ \t]+(?=[a-z\uFB00-\uFB06])/u.exec(
        rawInput.slice(cursor),
      );
      if(softWrap)cursor+=softWrap[0].length;
      continue;
    }

    const ligature=PDF_LIGATURE_MAP[ch];
    if(ligature){
      for(const c of ligature)chars.push(c);
      cursor+=1;
      continue;
    }

    if(ch==="-"||ch==="\u2010"||ch==="\u2011"){
      const wrapLookahead=
        /^([-‐\u2010\u2011][ \t]*\r?\n[ \t]*)([A-Za-z0-9\u0370-\u03FF\uFB00-\uFB06]+)/u.exec(
          rawInput.slice(cursor),
        );
      const prefixWord=wrapLookahead?getTrailingHyphenPrefix():"";
      if(wrapLookahead && prefixWord.length>0){
        const suffixWord=expandPdfLigatures(wrapLookahead[2]);
        cursor+=wrapLookahead[1].length;
        if(shouldPreserveHyphenOnLineWrap(prefixWord,suffixWord,ch)){
          chars.push("-");
        }
        continue;
      }
    }

    if(/\s/u.test(ch)){
      const wsMatch=/^\s+/u.exec(rawInput.slice(cursor));
      cursor+=wsMatch?wsMatch[0].length:1;
      if(chars.length===0||cursor>=rawInput.length)continue;
      if(chars[chars.length-1]!==" ")chars.push(" ");
      continue;
    }

    const cp=rawInput.codePointAt(cursor)!;
    const glyph=String.fromCodePoint(cp);
    for(const c of glyph)chars.push(c);
    cursor+=glyph.length;
  }

  while(chars.length>0 && chars[chars.length-1]===" ")chars.pop();
  return chars.join("");
}

function estimateTextWidthPt(text:string,fontHeight:number):number {
  let units=0;
  for(let i=0;i<text.length;i+=1){
    const code=text.charCodeAt(i);
    units+=code>0x024f?0.95:0.5;
  }
  return Math.max(fontHeight*0.5,units*fontHeight);
}

function computeMedian(values:readonly number[],fallback:number):number {
  if(values.length===0)return fallback;
  const sorted=[...values].sort((a,b)=>a-b);
  const mid=Math.floor(sorted.length/2);
  return sorted.length%2===1?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
}

const CHEM_SUB_SUP_TOKEN_REGEX=
  /^(?:\d+(?:\.\d+)?(?:[+\-−•*]+)?|[+\-−•]+|\d*[+\-−]\d*|\d+[+-][xyδ]|(?:[δΔ][+\-−])|[•*][+\-−]?|\(\d+[+\-−]?\))$/u;
const CHEM_VAR_SUB_TOKEN_REGEX=/^[nxyδ]$/u;
const CAPTION_OR_SECTION_LABEL_END_REGEX=
  /\b(?:Table|Tables|Figure|Figures|Fig|Figs|Scheme|Schemes|Chart|Charts|Section|Entry|Run|Step|Page)$/iu;
const FORMULA_ELEMENT_CONTINUATION_REGEX=
  /^(?:[([/\-·•+−]|[A-Z][a-z]?(?=$|[^a-z]))/u;
const PROSE_SHORT_CAPITAL_WORD_REGEX=
  /^(?:In|On|At|As|Of|Or|To|By|If|Is|It|We|He|An|No|Up|So|Do|Go|A)(?:$|\s)/u;

function isChemicalSubOrSupToken(raw:string,yOffsetPt:number):boolean {
  const trimmed=raw.trim();
  if(!trimmed||trimmed.length>10)return false;
  if(CHEM_SUB_SUP_TOKEN_REGEX.test(trimmed))return true;
  return yOffsetPt>=1.0 && CHEM_VAR_SUB_TOKEN_REGEX.test(trimmed);
}

function isLeadingIsotopeBeforeNextAtom(
  cleanOut:string,
  prev:SanitizedAtom,
  curr:SanitizedAtom,
  next:SanitizedAtom|undefined,
  gapFromPrev:number,
):boolean {
  if(!next)return false;
  const currTrim=curr.str.trim();
  if(!/^\d{1,3}$/u.test(currTrim))return false;
  // Leading isotope is superscripted relative to either prev or next ("by 13C NMR", "1H NMR")
  const isSuperscript=
    curr.y>next.y+0.8 ||
    curr.y>prev.y+0.8 ||
    curr.height<=next.height*0.88;
  if(!isSuperscript)return false;

  const nextTrimStart=next.str.trimStart();
  if(
    !FORMULA_ELEMENT_CONTINUATION_REGEX.test(nextTrimStart) ||
    PROSE_SHORT_CAPITAL_WORD_REGEX.test(nextTrimStart) ||
    !/^[A-Z]/u.test(nextTrimStart)
  ){
    return false;
  }

  const gapToNext=next.x-(curr.x+curr.width);
  const maxNextGap=curr.hasExplicitWidth?3.8:Math.max(7.5,curr.width*0.7+4);
  if(gapToNext<-2.5||gapToNext>maxNextGap)return false;

  // If explicit widths show a real word-space after prev and tight contact before next, it attaches to next
  if(prev.hasExplicitWidth && curr.hasExplicitWidth && gapFromPrev>gapToNext+1.2 && gapFromPrev>=1.8){
    return true;
  }

  // If prev ends with a normal lowercase English prose word (excluding orbital "sp"), "13" attaches to "C NMR", not "by"
  if(/\b[a-z]{2,}$/u.test(cleanOut) && !/\bsp$/u.test(cleanOut)){
    return true;
  }

  return false;
}

function isHorizontallyAdjacent(
  prev:SanitizedAtom,
  curr:SanitizedAtom,
  maxExplicitGap:number,
):boolean {
  const gap=curr.x-(prev.x+prev.width);
  if(prev.hasExplicitWidth){
    return gap>=-3.5 && gap<=maxExplicitGap;
  }
  const minAllowedX=prev.x+Math.min(2.5,prev.width*0.35);
  const maxAllowedX=prev.x+prev.width*1.45+10;
  return curr.x>=minAllowedX && curr.x<=maxAllowedX;
}

function shouldTightJoinFormulaAtoms(
  outSoFar:string,
  prev:SanitizedAtom,
  curr:SanitizedAtom,
  next:SanitizedAtom|undefined,
):boolean {
  if(prev.spaceAfter||curr.spaceBefore)return false;
  const cleanOut=outSoFar.replace(/[\u200B-\u200D\uFEFF]/gu,"");
  const yDiff=Math.abs(curr.y-prev.y);
  const gap=curr.x-(prev.x+prev.width);

  // Guard against gluing a leading isotope superscript (e.g. "13" before "C NMR") onto a preceding prose word ("by")
  if(isLeadingIsotopeBeforeNextAtom(cleanOut,prev,curr,next,gap)){
    return false;
  }

  // Case 1: curr is a chemical subscript/superscript immediately following a formula/unit/element/paren atom
  const currLooksSubOrSup=
    isChemicalSubOrSupToken(curr.str,yDiff) &&
    (curr.height<=prev.height*0.88 ||
      yDiff>=Math.max(1.0,Math.min(prev.height,curr.height)*0.15));
  if(
    currLooksSubOrSup &&
    isHorizontallyAdjacent(prev,curr,Math.max(4.2,prev.height*0.36)) &&
    /[A-Za-z0-9)\]}•]$/u.test(cleanOut) &&
    !(yDiff<1.0 && curr.height>prev.height*0.88 && CAPTION_OR_SECTION_LABEL_END_REGEX.test(cleanOut))
  ){
    return true;
  }

  // Case 1b: chained sub/superscript pieces at the same shifted baseline/height (e.g. "Cu" + "2" + "+", "cm" + "-" + "1", or stacked "SO" + "4" + "2-")
  const chainedSubSupCharge=
    isChemicalSubOrSupToken(prev.str,1.5) &&
    isChemicalSubOrSupToken(curr.str,1.5) &&
    (/^(?:[+\-−•*]+|\d+[+\-−])$/u.test(curr.str.trim()) ||
      (/^[+\-−]$/u.test(prev.str.trim()) && /^\d+$/u.test(curr.str.trim())));
  if(
    chainedSubSupCharge &&
    (isHorizontallyAdjacent(prev,curr,3.5) || (curr.x>=prev.x-1.5 && curr.x<=prev.x+prev.width+3.5))
  ){
    return true;
  }

  // Case 2: prev was a chemical subscript/superscript and curr continues the formula ("H2" + "O2", "Fe3" + "O4", "13" + "C NMR")
  const prevLooksSubOrSup=
    isChemicalSubOrSupToken(prev.str,yDiff) &&
    (prev.height<=curr.height*0.88 ||
      yDiff>=Math.max(1.0,Math.min(prev.height,curr.height)*0.15));
  const currTrimStart=curr.str.trimStart();
  if(
    prevLooksSubOrSup &&
    isHorizontallyAdjacent(prev,curr,Math.max(2.4,Math.min(prev.height,curr.height)*0.24)) &&
    FORMULA_ELEMENT_CONTINUATION_REGEX.test(currTrimStart) &&
    !PROSE_SHORT_CAPITAL_WORD_REGEX.test(currTrimStart) &&
    !(currTrimStart==="I" && prev.hasExplicitWidth && gap>1.6)
  ){
    return true;
  }

  return false;
}

function sanitizeAtomInlineText(raw:string):string {
  // Preserve embedded line-break hyphens ("5-hydroxymethyl-\nfurfural") for healParagraphLineWraps,
  // while collapsing horizontal tabs/multiple spaces cleanly.
  return raw
    .replace(/[ \t]+/g," ")
    .replace(/ *\r?\n */g,"\n");
}

function joinAtomsOnSingleLine(atoms:readonly SanitizedAtom[]):string {
  if(atoms.length===0)return "";
  let out=sanitizeAtomInlineText(atoms[0].str).trim();

  for(let i=1;i<atoms.length;i+=1){
    const prev=atoms[i-1];
    const curr=atoms[i];
    const next=atoms[i+1];
    const currClean=sanitizeAtomInlineText(curr.str);
    const prevEndsWithSpace=prev.spaceAfter||/[ \t]$/u.test(prev.str);
    const currStartsWithSpace=curr.spaceBefore||/^[ \t]/u.test(curr.str);
    const currTrimmed=currClean.trim();
    if(!currTrimmed)continue;

    if(prevEndsWithSpace||currStartsWithSpace){
      out=`${out.trimEnd()} ${currTrimmed}`;
      continue;
    }

    if(shouldTightJoinFormulaAtoms(out,prev,curr,next)){
      out+=currTrimmed;
      continue;
    }

    const gap=curr.x-(prev.x+prev.width);
    if(prev.hasExplicitWidth){
      const minSpaceGap=Math.max(1.2,Math.min(prev.height,curr.height)*0.14);
      if(gap>minSpaceGap && !/^[,.;:!?)%\]]/u.test(currTrimmed)){
        out+=` ${currTrimmed}`;
      }else{
        out+=currTrimmed;
      }
    }else if(!/^[,.;:!?)%\]]/u.test(currTrimmed) && !/[-/([]$/u.test(out)){
      out+=` ${currTrimmed}`;
    }else{
      out+=currTrimmed;
    }
  }

  return out.trim();
}

function computeRowReferenceStats(row:readonly SanitizedAtom[]):{refY:number;refH:number} {
  const maxH=Math.max(...row.map((a)=>a.height));
  const dominant=row.filter((a)=>a.height>=maxH*0.85);
  const basis=dominant.length>0?dominant:row;
  return {
    refY:computeMedian(basis.map((a)=>a.y),basis[0].y),
    refH:computeMedian(basis.map((a)=>a.height),maxH),
  };
}

function absorbAdjacentChemicalSubSupRows(rawRows:SanitizedAtom[][]):SanitizedAtom[][] {
  if(rawRows.length<=1)return rawRows;
  const rowStats=rawRows.map((row)=>computeRowReferenceStats(row));

  for(let rIdx=0;rIdx<rawRows.length;rIdx+=1){
    const candRow=rawRows[rIdx];
    if(candRow.length===0)continue;

    candRow.sort((a,b)=>a.x-b.x);
    const remainingInCandRow:SanitizedAtom[]=[];

    for(const subAtom of candRow){
      const subTrim=subAtom.str.trim();
      if(!subTrim||subTrim.length>10){
        remainingInCandRow.push(subAtom);
        continue;
      }

      let bestParentIdx=-1;
      let bestDy=Infinity;

      const ownStats=rowStats[rIdx];
      if(candRow.length>1 && subAtom.height<=ownStats.refH*0.88){
        bestDy=Math.abs(subAtom.y-ownStats.refY);
      }

      for(let pIdx=0;pIdx<rawRows.length;pIdx+=1){
        if(pIdx===rIdx||rawRows[pIdx].length===0)continue;
        const pStats=rowStats[pIdx];
        const dy=Math.abs(subAtom.y-pStats.refY);
        if(dy>pStats.refH*0.66)continue;
        // Allow either smaller font height OR a clear sub-line baseline shift when height is default/uniform
        if(subAtom.height>pStats.refH*0.90 && !(dy>=1.0 && subAtom.height<=pStats.refH*1.02)){
          continue;
        }
        if(!isChemicalSubOrSupToken(subTrim,dy))continue;

        const parentRow=rawRows[pIdx];
        let hasAdjacentFormulaHost=false;

        for(const host of parentRow){
          const hostTrimEnd=host.str.trimEnd();
          if(isHorizontallyAdjacent(host,subAtom,Math.max(4.2,host.height*0.36))){
            const hostEndsFormulaChar=
              /[A-Za-z)\]}•]$/u.test(hostTrimEnd) &&
              !CAPTION_OR_SECTION_LABEL_END_REGEX.test(hostTrimEnd);
            const hostIsChainedSubDigit=
              /^\d+$/u.test(hostTrimEnd) &&
              /^(?:[+\-−•*]+|\d+[+\-−])$/u.test(subTrim);
            const stackedIonCharge=
              /^\d+$/u.test(hostTrimEnd) &&
              /^\d*[+\-−]$/u.test(subTrim) &&
              subAtom.x>=host.x-1.5 &&
              subAtom.x<=host.x+host.width+3.5;
            if(hostEndsFormulaChar||hostIsChainedSubDigit||stackedIonCharge){
              hasAdjacentFormulaHost=true;
              break;
            }
          }

          // Leading isotope superscripts ("13" + "C NMR", "1" + "H NMR")
          if(/^\d{1,3}$/u.test(subTrim) && subAtom.y>pStats.refY+0.8){
            const hostTrimStart=host.str.trimStart();
            if(
              isHorizontallyAdjacent(subAtom,host,3.8) &&
              FORMULA_ELEMENT_CONTINUATION_REGEX.test(hostTrimStart) &&
              !PROSE_SHORT_CAPITAL_WORD_REGEX.test(hostTrimStart)
            ){
              hasAdjacentFormulaHost=true;
              break;
            }
          }
        }

        if(hasAdjacentFormulaHost && dy<bestDy){
          bestDy=dy;
          bestParentIdx=pIdx;
        }
      }

      if(bestParentIdx>=0){
        rawRows[bestParentIdx].push(subAtom);
      }else{
        remainingInCandRow.push(subAtom);
      }
    }

    rawRows[rIdx]=remainingInCandRow;
  }

  return rawRows.filter((row)=>row.length>0);
}

function sortAtomsWithinBaselineRow(row:SanitizedAtom[],refY:number):void {
  row.sort((a,b)=>{
    if(Math.abs(a.x-b.x)<=1.5 && a.y!==b.y){
      const aSub=a.y<refY-0.8;
      const bSup=b.y>refY+0.8;
      if(aSub&&bSup)return -1;
      const bSub=b.y<refY-0.8;
      const aSup=a.y>refY+0.8;
      if(bSub&&aSup)return 1;
    }
    return a.x-b.x || a.itemIndex-b.itemIndex;
  });
}

const CAPTION_VERB_EXCLUSION_REGEX=
  /^(?:Fig(?:ure)?s?\.?|Tables?|Schemes?|Charts?)\s*(?:S?\d+[A-Za-z]?|[IVX]+)\s+(?:shows?|summarizes?|lists?|compares?|illustrates?|presents?|depicts?|demonstrates?|indicates?|reveals?|confirms?|displays?|gives?|provides?|is|are|was|were)\b/i;

const CAPTION_START_REGEX=
  /^(?:(?:Fig(?:ure)?s?\.?|Tables?|Schemes?|Charts?)\s*(?:S?\d+[A-Za-z]?|[IVX]+)\s*(?:[:.|—\-–(]|\s+[A-Z0-9])|(?:图|表|方案)\s*S?\d+\s*(?:[:：.、—\-–]|\s+\S))/u;

const STANDALONE_HEADING_REGEX=
  /^(?:(?:\d+(?:\.\d+){0,2}\.?|[IVX]{1,4}\.)\s+)?(?:Abstract|Introduction|Background|Experimental(?:\s+Section|\s+Procedures?|\s+Details|\s+Methods?)?|Materials?\s+(?:and|&)\s+Methods?|Methods?|Methodology|Results?(?:\s+(?:and|&)\s+Discussions?)?|Discussions?|Conclusions?(?:\s+(?:and|&)\s+Outlook)?|Summary|Supporting\s+Information|Acknowledg(?:e)?ments?|References?|摘要|引言|实验部分|实验方法|材料与方法|结果与讨论|结论|致谢|参考文献)\s*[:：]?$/iu;

function isCaptionText(text:string):boolean {
  const trimmed=quotedText(text);
  if(!trimmed)return false;
  if(CAPTION_VERB_EXCLUSION_REGEX.test(trimmed))return false;
  return CAPTION_START_REGEX.test(trimmed);
}

function isStandaloneHeadingText(text:string):boolean {
  const trimmed=quotedText(text);
  if(!trimmed||trimmed.length>88||/[.?!;,。？！；，]$/u.test(trimmed))return false;
  if(STANDALONE_HEADING_REGEX.test(trimmed))return true;
  return (
    /^(?:\d+(?:\.\d+){1,2}\.?)\s+[A-Z\u4e00-\u9fff][\w\s,()/+-]{2,68}$/u.test(trimmed) &&
    !/\b(?:was|were|is|are|have|has|had|showed|demonstrated|stirred|heated|afforded)\b/i.test(trimmed)
  );
}

function buildBaselineFragments(atoms:readonly SanitizedAtom[]):LineFragment[] {
  if(atoms.length===0)return [];

  const sorted=[...atoms].sort((a,b)=>{
    if(Math.abs(b.y-a.y)>1.5)return b.y-a.y;
    return a.x-b.x || a.itemIndex-b.itemIndex;
  });

  const primaryRows:SanitizedAtom[][]=[];
  for(const atom of sorted){
    let placed=false;
    for(let idx=primaryRows.length-1;idx>=Math.max(0,primaryRows.length-4);idx-=1){
      const row=primaryRows[idx];
      const stats=computeRowReferenceStats(row);
      const yTol=Math.max(3.5,Math.min(atom.height,stats.refH)*0.48);
      if(Math.abs(atom.y-stats.refY)<=yTol){
        row.push(atom);
        placed=true;
        break;
      }
    }
    if(!placed)primaryRows.push([atom]);
  }

  const baselineRows=absorbAdjacentChemicalSubSupRows(primaryRows);
  const fragments:LineFragment[]=[];

  for(const row of baselineRows){
    const stats=computeRowReferenceStats(row);
    sortAtomsWithinBaselineRow(row,stats.refY);
    const rowHeight=stats.refH;

    let largeGapCount=0;
    let maxGap=0;
    for(let i=1;i<row.length;i+=1){
      const prev=row[i-1];
      const curr=row[i];
      const gap=curr.x-(prev.x+prev.width);
      if(gap>maxGap)maxGap=gap;
      if(gap>=Math.max(16,rowHeight*1.5))largeGapCount+=1;
    }
    const avgAtomChars=row.reduce((sum,a)=>sum+a.str.trim().length,0)/row.length;
    const isMultiColumnTableRow=largeGapCount>=3 && avgAtomChars<=10 && maxGap<85;

    const groups:SanitizedAtom[][]=[[row[0]]];
    const maxRightOverrides=new Map<number,number>();

    if(!isMultiColumnTableRow){
      for(let i=1;i<row.length;i+=1){
        const prev=row[i-1];
        const curr=row[i];
        const currentGroup=groups[groups.length-1];
        const colSplitThreshold=Math.max(18,rowHeight*1.85);
        let isColSplit=false;

        if(prev.hasExplicitWidth){
          const gap=curr.x-(prev.x+prev.width);
          if(gap>=colSplitThreshold)isColSplit=true;
        }else{
          const estGap=curr.x-(prev.x+prev.width);
          if(estGap>=colSplitThreshold){
            isColSplit=true;
          }else if(
            (curr.x-prev.x>=160 && prev.str.trim().length>=10 && curr.str.trim().length>=3) ||
            (prev.hasEOL && curr.x-currentGroup[0].x>=140 && curr.x-prev.x>=24)
          ){
            isColSplit=true;
            maxRightOverrides.set(groups.length-1,curr.x-16);
          }
        }

        if(isColSplit)groups.push([curr]);
        else currentGroup.push(curr);
      }
    }else{
      groups[0]=row;
    }

    groups.forEach((group,groupIdx)=>{
      const text=joinAtomsOnSingleLine(group);
      if(!text)return;
      const left=Math.min(...group.map((a)=>a.x));
      let right=Math.max(...group.map((a)=>a.x+a.width));
      const overrideRight=maxRightOverrides.get(groupIdx);
      if(typeof overrideRight==="number"){
        right=Math.min(right,Math.max(left+20,overrideRight));
      }
      const maxH=Math.max(...group.map((a)=>a.height));
      const dominantAtoms=group.filter((a)=>a.height>=maxH*0.85);
      const yBasis=dominantAtoms.length>0?dominantAtoms:group;
      const meanY=yBasis.reduce((s,a)=>s+a.y,0)/yBasis.length;
      const dominantHeight=computeMedian(yBasis.map((a)=>a.height),maxH);
      const topY=Math.max(...group.map((a)=>a.y+a.height));
      const bottomY=Math.min(...group.map((a)=>a.y));
      const allExplicit=group.every((a)=>a.hasExplicitWidth);
      const hasEOL=group.some((a)=>a.hasEOL);

      fragments.push({
        text,
        left,
        right,
        hasExplicitWidth:allExplicit,
        y:meanY,
        topY,
        bottomY,
        height:dominantHeight,
        hasEOL,
        itemIndices:group.map((a)=>a.itemIndex),
      });
    });
  }

  return fragments;
}

function detectTwoColumnSplitX(fragments:LineFragment[]):number|null {
  if(fragments.length<4)return null;

  const minLeft=Math.min(...fragments.map((f)=>f.left));
  const rightStartCandidates=fragments.filter((f)=>f.left>=minLeft+150);
  const leftStartCandidates=fragments.filter((f)=>f.left<=minLeft+75);

  if(rightStartCandidates.length>=1 && leftStartCandidates.length>=2){
    const rightColMinLeft=Math.min(...rightStartCandidates.map((f)=>f.left));
    const rightMinY=Math.min(...rightStartCandidates.map((f)=>f.bottomY));
    const rightMaxY=Math.max(...rightStartCandidates.map((f)=>f.topY));
    const hasSideBySideOverlap=leftStartCandidates.some(
      (f)=>f.topY>=rightMinY-24 && f.bottomY<=rightMaxY+24,
    );
    if(hasSideBySideOverlap){
      for(const frag of leftStartCandidates){
        if(frag.hasExplicitWidth||isCaptionText(frag.text))continue;
        const hasRightOnSameBand=rightStartCandidates.some(
          (r)=>Math.abs(r.y-frag.y)<=Math.max(frag.height,r.height)*1.35,
        );
        const barelyCrossesGutter=
          frag.bottomY<=rightMaxY+8 &&
          frag.topY>=rightMinY-12 &&
          frag.right>rightColMinLeft-12 &&
          frag.right<=rightColMinLeft+65;
        if((hasRightOnSameBand && frag.right>rightColMinLeft-12)||barelyCrossesGutter){
          frag.right=Math.max(frag.left+40,rightColMinLeft-16);
        }
      }
    }
  }

  const maxRight=Math.max(...fragments.map((f)=>f.right));
  const span=maxRight-minLeft;
  if(span<190)return null;

  const zoneLow=minLeft+span*0.28;
  const zoneHigh=minLeft+span*0.72;
  const candidates=new Set<number>();
  for(let step=0;step<=24;step+=1){
    candidates.add(zoneLow+((zoneHigh-zoneLow)*step)/24);
  }
  for(const frag of fragments){
    if(frag.right>=zoneLow && frag.right<=zoneHigh)candidates.add(frag.right+4);
    if(frag.left>=zoneLow && frag.left<=zoneHigh)candidates.add(frag.left-4);
  }

  let bestSplitX:number|null=null;
  let bestScore=-Infinity;

  for(const candX of candidates){
    const leftFrags:LineFragment[]=[];
    const rightFrags:LineFragment[]=[];
    const spanningFrags:LineFragment[]=[];

    for(const frag of fragments){
      if(frag.right<=candX+5)leftFrags.push(frag);
      else if(frag.left>=candX-5)rightFrags.push(frag);
      else spanningFrags.push(frag);
    }

    const maxLeftRight=leftFrags.length>0?Math.max(...leftFrags.map((f)=>f.right)):0;
    const minRightLeft=rightFrags.length>0?Math.min(...rightFrags.map((f)=>f.left)):0;
    const gutterWidth=minRightLeft-maxLeftRight;

    const balancedPair=leftFrags.length>=2 && rightFrags.length>=2;
    const asymmetricColumnStart=
      leftFrags.length+rightFrags.length>=4 &&
      leftFrags.length>=1 &&
      rightFrags.length>=1 &&
      gutterWidth>=55 &&
      spanningFrags.length===0 &&
      !rightFrags.every((f)=>/^\d{1,4}$/u.test(f.text.trim()));

    if(!balancedPair && !asymmetricColumnStart)continue;
    if(gutterWidth<-4)continue;

    const leftMinY=Math.min(...leftFrags.map((f)=>f.bottomY));
    const leftMaxY=Math.max(...leftFrags.map((f)=>f.topY));
    const rightMinY=Math.min(...rightFrags.map((f)=>f.bottomY));
    const rightMaxY=Math.max(...rightFrags.map((f)=>f.topY));

    const verticalOverlap=Math.min(leftMaxY,rightMaxY)-Math.max(leftMinY,rightMinY);
    if(verticalOverlap<(asymmetricColumnStart?-12:-18))continue;

    const twoColBottom=Math.min(leftMinY,rightMinY);
    const twoColTop=Math.max(leftMaxY,rightMaxY);
    const interiorSpanning=spanningFrags.filter(
      (f)=>f.y<twoColTop-8 && f.y>twoColBottom+8,
    );
    const nonCaptionInteriorSpanning=interiorSpanning.filter(
      (f)=>!isCaptionText(f.text),
    );
    const colTotal=leftFrags.length+rightFrags.length;
    if(
      interiorSpanning.length>=colTotal ||
      nonCaptionInteriorSpanning.length>Math.max(1,Math.floor(colTotal*0.25))
    ){
      continue;
    }

    const balance=Math.min(leftFrags.length,rightFrags.length);
    const centerBias=1-Math.abs(candX-(minLeft+span/2))/span;
    const score=
      colTotal*10+
      balance*8+
      Math.min(40,Math.max(0,gutterWidth))-
      interiorSpanning.length*25+
      centerBias*4;

    if(score>bestScore){
      bestScore=score;
      bestSplitX=gutterWidth>0?(maxLeftRight+minRightLeft)/2:candX;
    }
  }

  return bestSplitX;
}

function orderFragmentsInReadingOrder(
  fragments:LineFragment[],
  splitX:number|null,
):OrderedStreamLine[] {
  if(fragments.length===0)return [];

  const sortTopDown=(list:readonly LineFragment[]):LineFragment[]=>
    [...list].sort((a,b)=>{
      if(Math.abs(b.y-a.y)>2)return b.y-a.y;
      return a.left-b.left;
    });

  if(splitX===null){
    return sortTopDown(fragments).map((frag)=>({
      ...frag,
      streamId:"single-col",
    }));
  }

  const isPhysicallySpanning=(f:LineFragment):boolean=>
    f.left<splitX-6 && f.right>splitX+6;

  // Also detect short left-aligned captions sitting inside a full-width cross-column figure void
  const isCrossBandCaptionInVoid=(f:LineFragment):boolean=>{
    if(isPhysicallySpanning(f)||!isCaptionText(f.text))return false;
    const hasNearNeighbor=fragments.some(
      (other)=>other!==f && Math.abs(other.y-f.y)<=Math.max(f.height,other.height)*1.9,
    );
    if(hasNearNeighbor)return false;
    const leftAbove=fragments.some((o)=>o!==f && (o.left+o.right)/2<=splitX && o.y>f.y+18);
    const rightAbove=fragments.some((o)=>o!==f && (o.left+o.right)/2>splitX && o.y>f.y+18);
    const leftBelow=fragments.some((o)=>o!==f && (o.left+o.right)/2<=splitX && o.y<f.y-18);
    const rightBelow=fragments.some((o)=>o!==f && (o.left+o.right)/2>splitX && o.y<f.y-18);
    return (leftAbove && rightAbove && (leftBelow||rightBelow)) || (leftBelow && rightBelow && (leftAbove||rightAbove));
  };

  const spanSet=new Set<LineFragment>();
  for(const frag of fragments){
    if(isPhysicallySpanning(frag)||isCrossBandCaptionInVoid(frag)){
      spanSet.add(frag);
    }
  }

  // Absorb short wrapped trailing continuation lines belonging to a multi-line spanning header or caption
  const allSortedTopDown=sortTopDown(fragments);
  for(let i=1;i<allSortedTopDown.length;i+=1){
    const prev=allSortedTopDown[i-1];
    const curr=allSortedTopDown[i];
    if(!spanSet.has(prev)||spanSet.has(curr))continue;
    const dy=prev.y-curr.y;
    const sameFontAndMargin=
      dy>0 &&
      dy<=Math.max(prev.height,curr.height)*1.55 &&
      Math.abs(curr.height-prev.height)<=1.5 &&
      Math.abs(curr.left-prev.left)<=16;
    if(!sameFontAndMargin)continue;
    const hasRightCounterpart=fragments.some(
      (other)=>
        other!==curr &&
        !spanSet.has(other) &&
        (other.left+other.right)/2>splitX &&
        Math.abs(other.y-curr.y)<=Math.max(curr.height,other.height)*1.4,
    );
    if(!hasRightCounterpart){
      spanSet.add(curr);
    }
  }

  const colFrags=fragments.filter((f)=>!spanSet.has(f));
  const spanFrags=fragments.filter((f)=>spanSet.has(f));

  if(colFrags.length===0){
    return sortTopDown(fragments).map((frag)=>({
      ...frag,
      streamId:"single-col",
    }));
  }

  const twoColTop=Math.max(...colFrags.map((f)=>f.y));
  const twoColBottom=Math.min(...colFrags.map((f)=>f.y));

  const topSpan=sortTopDown(spanFrags.filter((f)=>f.y>=twoColTop-4));
  const bottomSpan=sortTopDown(spanFrags.filter((f)=>f.y<twoColTop-4));

  const lowestTopBannerY=
    topSpan.length>0?Math.min(...topSpan.map((f)=>f.y)):Infinity;

  const headerLines:LineFragment[]=[...topSpan];
  const bodyColFrags:LineFragment[]=[];

  for(const frag of colFrags){
    if(topSpan.length>0 && frag.y>lowestTopBannerY+2){
      headerLines.push(frag);
    }else{
      bodyColFrags.push(frag);
    }
  }

  const midOrBottomSpan=sortTopDown(bottomSpan.filter((f)=>f.y<=twoColTop));
  const spanClusters:LineFragment[][]=[];
  for(const spanLine of midOrBottomSpan){
    const prevCluster=spanClusters.at(-1);
    if(!prevCluster){
      spanClusters.push([spanLine]);
      continue;
    }
    const prevBottomLine=prevCluster[prevCluster.length-1];
    const hasBodyColBetween=bodyColFrags.some(
      (f)=>f.y<prevBottomLine.y-2 && f.y>spanLine.y+2,
    );
    if(!hasBodyColBetween)prevCluster.push(spanLine);
    else spanClusters.push([spanLine]);
  }

  const isWideMidSpanDivider=(f:LineFragment):boolean=>
    (f.left<splitX-18 && f.right>splitX+18) || isCrossBandCaptionInVoid(f);

  const ordered:OrderedStreamLine[]=[];
  for(const line of sortTopDown(headerLines)){
    ordered.push({...line,streamId:"banner-top"});
  }

  let remainingColFrags=[...bodyColFrags];
  const trailingSpanLines:LineFragment[]=[];
  let bandIdx=0;
  let midBannerIdx=0;

  for(const cluster of spanClusters){
    const clusterTopY=Math.max(...cluster.map((f)=>f.y));
    const clusterBottomY=Math.min(...cluster.map((f)=>f.y));
    const hasWideSpan=cluster.some(isWideMidSpanDivider);
    const colLinesAbove=remainingColFrags.filter((f)=>f.y>clusterTopY+4);
    const colLinesBelow=remainingColFrags.filter((f)=>f.y<clusterBottomY-4);

    if(hasWideSpan && colLinesAbove.length>=1 && colLinesBelow.length>=1){
      const midCutY=(clusterTopY+clusterBottomY)/2;
      const bandFrags=remainingColFrags.filter((f)=>f.y>=midCutY);
      remainingColFrags=remainingColFrags.filter((f)=>f.y<midCutY);

      const bandLeft=sortTopDown(
        bandFrags.filter((f)=>(f.left+f.right)/2<=splitX),
      );
      const bandRight=sortTopDown(
        bandFrags.filter((f)=>(f.left+f.right)/2>splitX),
      );

      for(const line of bandLeft){
        ordered.push({...line,streamId:`col-left-b${bandIdx}`});
      }
      for(const line of bandRight){
        ordered.push({...line,streamId:`col-right-b${bandIdx}`});
      }
      for(const line of sortTopDown(cluster)){
        ordered.push({...line,streamId:`banner-mid-${midBannerIdx}`});
      }

      bandIdx+=1;
      midBannerIdx+=1;
    }else{
      trailingSpanLines.push(...cluster);
    }
  }

  if(midBannerIdx===0){
    const leftCol=sortTopDown(
      bodyColFrags.filter((f)=>(f.left+f.right)/2<=splitX),
    );
    const rightCol=sortTopDown(
      bodyColFrags.filter((f)=>(f.left+f.right)/2>splitX),
    );
    for(const line of leftCol)ordered.push({...line,streamId:"col-left"});
    for(const line of rightCol)ordered.push({...line,streamId:"col-right"});
    for(const line of midOrBottomSpan){
      ordered.push({
        ...line,
        streamId:line.y<twoColBottom+6?"banner-bottom":"banner-span",
      });
    }
    return ordered;
  }

  const finalLeft=sortTopDown(
    remainingColFrags.filter((f)=>(f.left+f.right)/2<=splitX),
  );
  const finalRight=sortTopDown(
    remainingColFrags.filter((f)=>(f.left+f.right)/2>splitX),
  );
  for(const line of finalLeft){
    ordered.push({...line,streamId:`col-left-b${bandIdx}`});
  }
  for(const line of finalRight){
    ordered.push({...line,streamId:`col-right-b${bandIdx}`});
  }
  for(const line of sortTopDown(trailingSpanLines)){
    ordered.push({
      ...line,
      streamId:line.y<twoColBottom+6?"banner-bottom":"banner-span",
    });
  }

  return ordered;
}

/** Order paragraphs across 1- or 2-column bands while preserving click-to-locate round-trip mapping. */
export function pageParagraphs(items:readonly unknown[]) {
  const atoms:SanitizedAtom[]=[];
  const rawStrings:string[]=[];
  let pendingSpaceBefore=false;
  let pendingSpaceY=0;
  let pendingSpaceH=12;

  items.forEach((item,itemIndex)=>{
    if(!textItem(item)){
      rawStrings.push("");
      return;
    }
    rawStrings.push(item.str);
    const tx=item.transform?.[4];
    const ty=item.transform?.[5];
    const x=typeof tx==="number"&&Number.isFinite(tx)?tx:typeof item.x==="number"&&Number.isFinite(item.x)?item.x:0;
    const y=typeof ty==="number"&&Number.isFinite(ty)?ty:typeof item.y==="number"&&Number.isFinite(item.y)?item.y:0;
    const height=typeof item.height==="number"&&Number.isFinite(item.height)&&item.height>0?Math.max(1,item.height):12;
    const hasExplicitWidth=typeof item.width==="number"&&Number.isFinite(item.width)&&item.width>0;

    if(!quotedText(item.str)){
      if(/\s/u.test(item.str)){
        const prevAtom=atoms.at(-1);
        if(prevAtom && Math.abs(y-prevAtom.y)<=Math.max(height,prevAtom.height)*0.7){
          prevAtom.spaceAfter=true;
        }
        pendingSpaceBefore=true;
        pendingSpaceY=y;
        pendingSpaceH=height;
      }
      if(item.hasEOL)pendingSpaceBefore=false;
      return;
    }

    const width=hasExplicitWidth?(item.width as number):estimateTextWidthPt(item.str,height);
    const spaceBefore=
      pendingSpaceBefore && Math.abs(y-pendingSpaceY)<=Math.max(height,pendingSpaceH)*0.7;
    pendingSpaceBefore=false;

    atoms.push({
      itemIndex,
      str:item.str,
      x,
      y,
      width,
      hasExplicitWidth,
      height,
      hasEOL:Boolean(item.hasEOL),
      spaceBefore,
      spaceAfter:false,
    });
  });

  if(atoms.length===0)return [];

  const fragments=buildBaselineFragments(atoms);
  const splitX=detectTwoColumnSplitX(fragments);
  const orderedLines=orderFragmentsInReadingOrder(fragments,splitX);

  const byStream=new Map<string,OrderedStreamLine[]>();
  for(const line of orderedLines){
    const arr=byStream.get(line.streamId)??[];
    arr.push(line);
    byStream.set(line.streamId,arr);
  }

  const streamStats=new Map<string,{baseLeft:number;typicalStep:number;hasDenseSteps:boolean;lineCount:number}>();
  for(const [streamId,sLines] of byStream){
    const sortedLefts=[...sLines.map((l)=>l.left)].sort((a,b)=>a-b);
    const baseLeft=sortedLefts[Math.floor(sortedLefts.length*0.15)]??sortedLefts[0];
    const steps:number[]=[];
    for(let i=1;i<sLines.length;i+=1){
      const dy=sLines[i-1].y-sLines[i].y;
      if(dy>2 && dy<Math.max(sLines[i-1].height,sLines[i].height)*2.5){
        steps.push(dy);
      }
    }
    const medianH=computeMedian(sLines.map((l)=>l.height),12);
    const typicalStep=computeMedian(steps,medianH*1.32);
    streamStats.set(streamId,{
      baseLeft,
      typicalStep,
      hasDenseSteps:steps.length>=3,
      lineCount:sLines.length,
    });
  }

  const parts:string[]=[];
  let chunkRaw="";
  let chunkLines:OrderedStreamLine[]=[];
  let prev:OrderedStreamLine|undefined;

  const flushChunk=()=>{
    if(!chunkRaw)return;
    const healed=healParagraphLineWraps(chunkRaw);
    const pieces=splitLong(healed);
    for(const piece of pieces){
      if(!piece)continue;
      parts.push(piece);
      if(findPdfTextItemMatches(rawStrings,piece).length===0){
        const located=locatePassage(items,piece,1);
        if(located && located.quote){
          registerHealedPassageQuote(piece,located.quote);
        }else if(chunkLines.length>0){
          const fallbackRaw=quotedText(
            chunkLines[0].itemIndices.map((idx)=>rawStrings[idx]).join(" "),
          );
          if(fallbackRaw){
            registerHealedPassageQuote(piece,fallbackRaw);
          }
        }
      }
    }
    chunkRaw="";
    chunkLines=[];
  };

  for(const row of orderedLines){
    if(prev){
      const stats=streamStats.get(row.streamId)!;
      const maxH=Math.max(row.height,prev.height);
      const gapThreshold=stats.hasDenseSteps
        ? Math.min(maxH*1.73,Math.max(stats.typicalStep*1.42,maxH*1.36))
        : maxH*1.73;
      const healedSoFar=healParagraphLineWraps(chunkRaw);
      const prevEndsWithWrapHyphen=/[-‐\u2010\u00AD]$/u.test(prev.text.trimEnd());
      const isIndentedNewParagraph=
        row.streamId===prev.streamId &&
        stats.lineCount>=3 &&
        row.left-stats.baseLeft>=Math.max(9,row.height*0.8) &&
        row.left-prev.left>=Math.max(8,row.height*0.7) &&
        /[.!?。？！]["')\]»]*$/u.test(prev.text);

      if(
        row.streamId!==prev.streamId ||
        prev.y-row.y>gapThreshold ||
        row.y-prev.y>prev.height*0.5 ||
        Math.abs(prev.height-row.height)>2.5 ||
        Math.abs(row.left-prev.left)>64 ||
        isIndentedNewParagraph ||
        isStandaloneHeadingText(prev.text) ||
        isStandaloneHeadingText(row.text) ||
        isCaptionText(row.text) ||
        (!prevEndsWithWrapHyphen &&
          (healedSoFar.length>520 ||
            (healedSoFar.length>240 && /[.!?。？！]$/u.test(healedSoFar)))) ||
        healedSoFar.length>700
      ){
        flushChunk();
      }
    }
    chunkRaw=chunkRaw?`${chunkRaw}\n${row.text}`:row.text;
    chunkLines.push(row);
    prev=row;
  }
  flushChunk();

  return parts.filter(Boolean);
}

export async function readParagraphs(pdf:PDFDocumentProxy,n:number,signal:AbortSignal) {
  signal.throwIfAborted();
  if(!Number.isInteger(n)||n<1||n>pdf.numPages)throw new ReadingError("PDF 页码已失效，请核对原文。");
  const page=await waitForOperation(pdf.getPage(n),signal);
  const content=await waitForOperation(page.getTextContent(),signal);
  signal.throwIfAborted();
  return pageParagraphs(content.items);
}

export function targetLanguage(text:string):Language{
  const cjk=(text.match(/[\u3400-\u9fff]/gu)??[]).length;
  const latin=(text.match(/[a-z]/gi)??[]).length;
  return cjk*3>latin?"en":"zh";
}

export const numbersDiffer=(source:string,target:string)=>
  JSON.stringify(measurementKeys(source).sort())!==JSON.stringify(measurementKeys(target).sort());

type Slice={id:number;text:string};
export function translationBatches(paragraphs:readonly string[]){
  const groups:Slice[][]=[];
  let size=0;
  paragraphs.forEach((text,i)=>{
    if(!text.trim())return;
    if(!groups.length || size+text.length>3200 || groups.at(-1)!.length>=20) {
      groups.push([]);size=0;
    }
    groups.at(-1)!.push({id:i+1,text});size+=text.length;
  });
  return groups;
}

export function validateTranslation(batch:Slice[],data:unknown):TranslationPair[]{
  const raw=data&&typeof data==="object"&&"translations" in data?data.translations:null;
  const error="译文段落缺失、重复或编号不符，未套用这批译文。";
  if(!Array.isArray(raw)||raw.length!==batch.length)throw new ReadingError(error);
  const mapped=new Map<number,string>();
  for(const item of raw){
    if(!Number.isInteger(item?.id)||mapped.has(item.id)||typeof item.text!=="string"||
        !item.text.trim()||item.text.length>6500)throw new ReadingError(error);
    mapped.set(item.id,item.text.trim());
  }
  return batch.map(({id,text})=>{
    const translation=mapped.get(id);
    if(!translation)throw new ReadingError(error);
    return {id,original:text,translation,numericMismatch:numbersDiffer(text,translation)};
  });
}

const translateSystem = "你是科研论文逐段翻译助手。逐项翻译为 target 的语言，保留段落编号和所有数值、负号、单位、化学式、专有名词和上下标。已使用目标语言的内容照录。禁止改写结论、增删段落或补充知识。仅返回 JSON 对象 {\"translations\":[{\"id\":1,\"text\":\"译文\"}]}。";
export const langName=(lang:Language)=>lang==="zh"?"简体中文":"English";
export async function translatePage(input:readonly string[],language:Language,job:ReadingJob,
  onProgress:(done:number,total:number)=>void,previous:readonly TranslationPair[]=[],onPartial?:(pairs:TranslationPair[])=>void) {
  const batches=translationBatches(input);
  if(!batches.length)throw new ReadingError("这一页没有可选文字，请先进行 OCR。");
  const finished:TranslationPair[]=[];
  for(const [i,batch] of batches.entries()){
    job.signal.throwIfAborted();
    const cached=batch.map(row=>previous.find(old=>old.id===row.id&&old.original===row.text));
    if(cached.every((p):p is TranslationPair=>!!p))finished.push(...cached);
    else {
      onProgress(i+1,batches.length);
      const response=await job.ask(translateSystem,{target:langName(language),segments:batch},6000);
      job.signal.throwIfAborted();
      finished.push(...validateTranslation(batch,parseReply(response)));
      onPartial?.([...finished]);
    }
  }
  return finished;
}

export function rangeOfPages(first:number,last:number,total:number){
  if(!Number.isInteger(first)||!Number.isInteger(last)||first<1||last<first||last>total)
    throw new ReadingError("请选择有效的起止页，结束页不能早于起始页。");
  return Array.from({length:last-first+1},(_,i)=>first+i);
}

export async function askSelection(action:SelectionAction,text:string,question:string,job:ReadingJob) {
  const selected=quotedText(text);
  if(!selected)throw new ReadingError("请先选中文字。");
  if(selected.length>9000)throw new ReadingError("选段过长，请缩短选区或使用双语分段阅读。");
  if(action==="question"&&!question.trim())throw new ReadingError("请输入关于这段原文的问题。");
  const prompts={
    translate:"你是科研选段翻译助手。仅输出"+langName(targetLanguage(selected))+"译文。保留所有数字、符号、单位、专有名词和公式，不补充结论。",
    explain:"你是科研选段解释助手。用中文简短解释术语、上下文和作者的意思。明确区分原句与补充解释，不能补写原文未报告的数据。",
    question:"你是科研选段问答助手。只根据选中的原句回答问题，证据不足时明确指出。不要声称读过全文，不要输出未提供的引文与页码。"
  };
  const answer=await job.ask(prompts[action],{selection:selected,...(action==="question"?{question:question.trim()}:{})},3400,false);
  job.signal.throwIfAborted();
  return {text:answer,numericMismatch:action==="translate"&&numbersDiffer(modelText(selected),answer)};
}
