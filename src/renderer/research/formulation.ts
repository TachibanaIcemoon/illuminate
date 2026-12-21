import type { ScreeningAxis } from "./screening";

export const roles=["底物","反应试剂","催化剂","配体","助催化剂","碱","酸","添加剂","氧化剂","还原剂","光敏剂","金属盐","待确认"] as const;
export type Role=typeof roles[number];
const aliases:Record<string,Role>={
  反应物:"底物",试剂:"反应试剂",共催化剂:"助催化剂",主催化剂:"催化剂",主底物:"底物",金属催化剂:"催化剂",
  助剂:"添加剂",催化体系:"待确认",催化组分:"待确认",组分:"待确认",催化剂体系:"待确认",
  substrate:"底物",reactant:"底物",reagent:"反应试剂",catalyst:"催化剂",ligand:"配体",base:"碱",additive:"添加剂",cocatalyst:"助催化剂",
};
const roleLabels=[...roles,...Object.keys(aliases)].sort((a,b)=>b.length-a.length).join("|");
const asRole=(v:string):Role=>aliases[v.toLowerCase()]??v as Role;
const namedRole=new RegExp("^(?:(?:以|用|加入|使用|选用|采用)\\s*)?(.{1,64}?)\\s*(?:作为|作|为)\\s*("+roleLabels+")$","i");
const header=new RegExp("^("+roleLabels+")\\s*[:：=为]\\s*","i");
const annotated=new RegExp("[（(]("+roleLabels+")[)）](?=\\s*(?:$|[-.\\d]))","i");
const skipName=/^(?:无|不需要|未指定|未知|待定|待补充|待确认|不使用|无催化剂|不适用|无需|略|none|n\/a|-+)(?:$|[，,（( ])/i;
export const componentKey=(s:string)=>s.normalize("NFKC").replace(/\s+/g,"");
export interface Component {
  name:string;role:Role;suggested:boolean;start:number;end:number;
}
type Fragment={text:string;start:number;end:number};
export interface ConditionPart extends Fragment {
  section:"fixed"|"other"|"variable"|"raw";
  body:string;
  offset:number;
}
const variableHead=/^(?:考察变量|筛选变量|调节变量|自变量|变量|考察项|变量范围)\s*[:：]\s*/;
const fixedHead=/^(?:固定条件|固定组分|固定用量|固定参数|固定)\s*[:：]\s*/;
const otherHead=/^(?:目标产物|检测|检测方法|评价方法|对照|测定|备注|参考条件)\s*[:：]\s*/;
export const quantities={
  浓度:["mM","M","μM","nM","mol/L","mmol/L","μmol/L","mg/mL","g/L","μg/mL"],
  负载量:["mol%"],当量:["eq"],用量:["mmol","μmol","nmol","mol","mg","g","μg","mL","μL","L"],
} as const;
export type Measure=keyof typeof quantities;
export function amountUnit(value:string){
  const unit=value.normalize("NFKC").replace(/\s+/g,"").replace(/^u(?=M|g|L|mol)/,"μ");
  if(/^(?:eq(?:uiv)?\.?|当量)$/i.test(unit))return "eq";
  if(/^(?:μ|m|n)?m$/.test(unit)||unit==="MM")return unit;
  return Object.values(quantities).flat().find(u=>u.toLowerCase()===unit.toLowerCase())??unit;
}
export function defaultMeasure(role:Role):Measure{
  return ["催化剂","助催化剂","光敏剂","金属盐"].includes(role)?"负载量":
    ["反应试剂","碱","酸","氧化剂","还原剂","添加剂","配体"].includes(role)?"当量":"浓度";
}
const unitPattern=/(?:[μµu]mol\s*\/\s*[lL]|mmol\s*\/\s*[lL]|mol\s*\/\s*[lL]|[μµu]g\s*\/\s*mL|mg\s*\/\s*mL|g\s*\/\s*[lL]|mol\s*%|[μµu]mol|mmol|nmol|mol|[μµu]M|mM|nM|M|[μµu]g|mg|g|[μµu]L|mL|L|equiv\.?|eq\.?|当量)/.source;
const number=/-?(?:\d+(?:\.\d+)?|\.\d+)/.source;
const numericToken=number+"\\s*"+unitPattern+"?";
const numericTail=new RegExp("("+numericToken+"(?:\\s*(?:-|至|到|to|、|\\||,|和|及)\\s*"+numericToken+")*)\\s*$","i");
const token=new RegExp("^("+number+")\\s*("+unitPattern+")?","i");
const measureEnd=/(初始浓度|初浓度|终浓度|质量浓度|摩尔浓度|浓度|负载量|投料量|添加量|用量|当量|物质的量|质量|体积|loading|concentration|equivalents?)$/i;
const choices=/^(催化剂(?:种类|类型)?|溶剂(?:种类)?|配体|碱|酸|添加剂|光敏剂|金属盐|气氛|底物(?:种类)?|试剂|反应试剂|助催化剂|氧化剂|还原剂|catalyst|solvent|ligand|base|additive)\s*(?:取值|分别为|选择|选用|选|为|用|=|:|\s)\s*:?\s*(.+)$/i;
export const normalizeCondition=(s:string)=>s.normalize("NFKC").replace(/[–~～—−]/g,"-");
const endsWithAmount=new RegExp("\\d\\s*"+unitPattern+"\\s*$","i");
export function categoryChoices(raw:string,inVariables=false) {
  const text=normalizeCondition(raw).trim();
  const clean=text.replace(/^(?:考察变量|筛选变量|调节变量|自变量|变量|考察|比较|调节|研究|筛选)\s*:?\s*/,"");
  const match=choices.exec(clean);
  if(!match||!/、|\||或/.test(match[2])||endsWithAmount.test(text))return;
  // A colon introduces a recipe, not a choice. An explicit selection is required.
  if(!(inVariables||clean!==text||/种类|类型|取值|分别为|选择|选用|选|或|\|/.test(text)))return;
  return {label:match[1],values:[...new Set(match[2].split(/、|\||或(?:者)?/).map(s=>s.trim()).filter(Boolean))]};
}

// Preserve offsets so editing a value does not discard the rest of a user's prose.
function fragments(raw:string,roster=false){
  const rows:Fragment[]=[];
  let start=0,depth=0;
  function push(end:number){
    const src=raw.slice(start,end),text=src.trim();
    if(text)rows.push({text,start:start+src.indexOf(text),end:start+src.trimEnd().length});
    start=end+1;
  }
  for(let i=0;i<raw.length;i++){
    const c=raw[i];
    if(c==="\n"){push(i);depth=0;continue;}
    if("（([{".includes(c))depth++;
    if("）)]}".includes(c))depth=Math.max(0,depth-1);
    if(depth)continue;
    if("。；;".includes(c)){push(i);continue;}
    if(!"、，,+＋/和与及".includes(c))continue;
    const left=raw.slice(start,i).trimEnd(),right=raw.slice(i+1).trimStart();
    // Keep locants in N,N-DMF and 2,2'-bipyridine together.
    if(c===","&&/(?:^|[\s:：-])(?:N|O|S|\d+)$/.test(left)&&/^(?:[NOS]|\d+)['′-]/.test(right))continue;
    if(roster){
      if(c==="/" && (/(?:mol|mg|μg|g)$/i.test(left)&&/^m?l\b/i.test(right) || /\d$/.test(left)&&/^\d/.test(right)))continue;
      if(c==="+"&&(!right||/^[、，,+]|\d/.test(right)))continue;
      if(/^(?:\d|\.)/.test(right)&&/\d$/.test(left)&&!/^[0-9]+[a-z]/i.test(right))continue;
      push(i);
    }else if("，,、和及与".includes(c)){
      if(/^(?:步长|间隔)/.test(right))continue;
      const numericEnd=endsWithAmount.test(left)||/\d\s*(?:°C|℃|度|分钟|小时|h|min|nm|%)?\s*[）)]?$/i.test(left);
      if(numericEnd&&/^(?:\d|\.)/.test(right)&&!/^(\d+)\s*组/.test(right)&&!header.test(left))continue;
      if("、和及与".includes(c)&&(!numericEnd||/^(?:考察变量[:：])?(?:催化剂|底物|试剂|溶剂|配体|碱|酸|金属盐|添加剂)(?:种类|选)/.test(left)))continue;
      push(i);
    }
  }
  push(raw.length);
  return rows;
}
export function conditionParts(raw:string):ConditionPart[]{
  let section:ConditionPart["section"]="raw",previousEnd=0;
  return fragments(raw).map(part=>{
    if(/[\n。]/.test(raw.slice(previousEnd,part.start)))section="raw";
    previousEnd=part.end;
    const variable=part.text.match(variableHead),fixed=part.text.match(fixedHead);
    if(variable)section="variable";
    else if(fixed)section="fixed";
    else if(/^目标产物\s*[:：]/.test(part.text))return {...part,section:"other" as const,offset:part.start,body:part.text};
    else if(otherHead.test(part.text))section="other";
    else if(header.test(part.text)||/^(考察|筛选|比较|调控|改变|调节)/.test(part.text))section="raw";
    const offset=part.start+(variable?.[0].length??fixed?.[0].length??0);
    return {...part,section,offset,body:raw.slice(offset,part.end)};
  });
}

const generic=/^(?:反应|底物|试剂|催化剂|反应物|配体|碱|酸|添加剂|金属盐|助催化剂|氧化剂|还原剂)?$/;
const trimLabel=(text:string)=>text.trim()
  .replace(/^(?:(?:请|帮我|我想|我要|希望|同时|只|分别|主要|再|单独|重点|另外|将|把|以|对|改变|调节|调控|考察|筛选|比较|研究|探究|调整|固定|选择|优化|设置|控制|调|设定|的)\s*)+/,"")
  .replace(/(?:固定为|固定在|固定|范围为|范围是|范围|取值|分别为|限制为|设为|为|在|从|选择|选|取|:|=|\s)+$/,"").trim();
export type Amount={name:string;label:string;unit:string;measure:Measure;values:number[];range:boolean;basis?:string};
export function parseAmount(input:string,components:readonly Component[]=[]):Amount|undefined{
  const text=normalizeCondition(input).replace(/之间$/,"").replace(/\(\s*(\d[\d.]*\s*(?:mM|M|mol\s*%|eq|mmol|mg|μmol))\s*\)$/i," $1").replace(/([,;]\s*)?(?:\(\s*)?(?:步长|间隔|每隔).*$/,"").trim();
  const tail=numericTail.exec(text);
  if(!tail)return;
  const prefixWithBasis=trimLabel(text.slice(0,tail.index)).replace(new RegExp("\\(("+roleLabels+")\\)","i"),"");
  const relative=prefixWithBasis.match(/\(相对\s*(.+)\)$/);
  const parenthesized=prefixWithBasis.match(/\((mM|M|μM|nM|mol%|eq|mmol|mol|mg|g|μmol|mmol\/L|mol\/L)\)$/);
  const basis=relative?.[1].trim();
  const prefix=(relative||parenthesized)?prefixWithBasis.slice(0,(relative??parenthesized)?.index).trim():prefixWithBasis;
  const measure=measureEnd.exec(prefix)?.[1];
  let name=measure?prefix.slice(0,-measure.length).replace(/(?:的|\s)+$/,""):prefix;
  if(!measure&&/^(?:温度|时间|转速|波长|压力|电流|pH|光强|产率|转化率|选择性|共|第|编号)/i.test(name))return;
  if(name&&!generic.test(name)&&!components.some(c=>componentKey(c.name)===componentKey(name)))name=name.replace(/^(?:底物|试剂|反应物|反应试剂|催化剂|配体|助催化剂|添加剂|碱|酸|氧化剂|还原剂|金属盐)(?:\s*[:=]\s*|\s+|(?=[A-Za-z\[]))/,"").trim();
  if(name==="反应")name="";
  const values:number[]=[],units=new Set<string>();
  let range=false,remain=tail[1];
  while(remain){
    const hit=token.exec(remain);
    if(!hit)return;
    values.push(Number(hit[1]));
    if(hit[2])units.add(amountUnit(hit[2]));
    remain=remain.slice(hit[0].length).trim();
    if(!remain)break;
    const separator=remain.match(/^(?:-|至|到|to|、|\||,|和|及)/i);
    if(!separator)return;
    if(/^(-|至|到|to)$/i.test(separator[0]))range=true;
    remain=remain.slice(separator[0].length).trim();
  }
  if(parenthesized)units.add(amountUnit(parenthesized[1]));
  const changing=values.length>1;
  if(!units.size&&/当量|equivalents?/i.test(measure??""))units.add("eq");
  if(!units.size){
    if(changing&&measure)throw Error("请注明「"+prefix+"」的单位。");
    return;
  }
  const unit=[...units][0];
  const property=(Object.keys(quantities) as Measure[]).find(m=>quantities[m].some(u=>u===unit));
  if(!property||(!measure&&!name))return;
  if(name.length>80||/[，。；;\n、|<>]/.test(name)||/^[=+@-]/.test(name))return;
  if(units.size!==1)throw Error("请统一「"+prefix+"」的数值单位。");
  if(range&&values.length!==2)throw Error("请将「"+prefix+"」的范围和离散水平分开填写。");
  if(values.some(n=>!Number.isFinite(n)||n<0||n>1e9))throw Error(prefix+" 用量不能为负或超出有效范围。");
  const expected=/浓度|concentration/i.test(measure??"")?"浓度":/负载量|loading/i.test(measure??"")?"负载量":/当量|equivalents?/i.test(measure??"")?"当量":undefined;
  if(expected&&expected!==property)throw Error(prefix+" 的单位与"+expected+"不符。");
  if(!generic.test(name)){
    const known=components.find(c=>componentKey(c.name)===componentKey(name))??
      components.filter(c=>componentKey(name).endsWith(componentKey(c.name))&&/考察|调节|调控|筛选|调整|改变/.test(name)).sort((a,b)=>b.name.length-a.name.length)[0];
    if(known)name=known.name;
  }
  if(name===""&&changing&&components.length>1)throw Error("请写明调节哪种组分的"+property+"。");
  if(generic.test(name)&&name&&components.length){
    const matches=components.filter(c=>c.role===asRole(name));
    if(matches.length===1)name=matches[0].name;
    if(matches.length>1&&changing)throw Error("有多个"+name+"，请在"+property+"前写明对应的物质名称。");
  }
  const title=generic.test(name)?(name+(measure==="用量"?"用量":property)):name+" "+property;
  if(basis){
    if(!["负载量","当量"].includes(property)||componentKey(basis)===componentKey(name))
      throw Error("相对用量请选择另一种组分为参照。");
    if(components.length&&!components.some(c=>componentKey(c.name)===componentKey(basis)))
      throw Error("未找到参照物「"+basis+"」，请检查配方。");
  }
  return {name,measure:property,unit,label:title+(basis?"（相对 "+basis+"）":""),values,range,basis};
}

function guess(name:string,role:string,multiple:boolean,context:string):Role{
  if(role==="反应物"&&multiple)role="组分";
  if(!["催化剂","催化体系","催化组分","催化剂体系","组分","catalyst"].includes(role.toLowerCase()))return asRole(role);
  // Suggestions only. A molecule can play another role in a different reaction.
  const key=componentKey(name);
  if(/^(?:\(?MeO\)?bpy|bpy|phen|BINAP|PPh3|Xantphos|dtbbpy)$/i.test(key))return "配体";
  if(/Cu|铜/.test(context)&&/^(?:ABNO|TEMPO|AZADO|keto-ABNO)$/i.test(key))return "助催化剂";
  if(/^(?:DMAP|NMI)$/i.test(key)&&/ABNO|TEMPO/i.test(context))return "添加剂";
  if(/^(?:K2CO3|Cs2CO3|Na2CO3|Et3N|DIPEA|NaOH|KOH|DBU)$/i.test(key))return "碱";
  if(/^(?:\[?(?:Cu|Pd|Ru|Ni|Ir|Fe|Co|Pt|Rh|Au|Ag|Mn|Zn)(?:[A-Z\d([)\]]|$)|铜盐|钯盐)/.test(key))return "催化剂";
  return multiple?"待确认":asRole(role);
}
export function readComponents(raw:string){
  const rows=new Map<string,Component>();
  let current="",multiple=false,lastEnd=0;
  for(const part of fragments(raw,true)){
    if(/[\n。；;]/.test(raw.slice(lastEnd,part.start)))current="";
    lastEnd=part.end;
    const stated=namedRole.exec(part.text);
    if(stated&&!/[:：]|候选|调节|考察|筛选/.test(stated[1])){
      const name=stated[1].trim(),start=part.start+part.text.indexOf(name);
      rows.set(componentKey(name),{name,start,end:part.end,role:asRole(stated[2]),suggested:false});
      current="";continue;
    }
    const head=header.exec(part.text);
    if(head){
      current=head[1];
      const line=raw.slice(part.start).split(/[\n;；。]/,1)[0];
      const roster=line.slice(head[0].length).split(/[,，](?=\s*(?:考察|固定|温度|时间|检测|目标|变量|催化剂|配体|反应物|底物|试剂|碱|添加剂))/,1)[0];
      multiple=/、|[,，]|[+＋/]|与|和|及/.test(roster);
      if(categoryChoices(head[0]+roster)||/^(?:选|分别|可选|择一)/.test(roster)){current="";continue;}
    }
    if(!current)continue;
    const start=part.start+(head?.[0].length??0);
    const value=raw.slice(start,part.end);
    if(!value||skipName.test(value)||/[:：=]|^(?:固定|检测|考察|温度|时间|浓度|目标|共\d|分\d|室温|空气|气氛|溶剂|用量|保持|比较|变量|加入|不变|待定)/.test(value)){
      current="";continue;
    }
    const role=value.match(annotated);
    let name=value.slice(0,role?.index??value.length).trim().replace(/[（(]\s*[-\d.]+\s*(?:mM|M|mol\s*%|eq|mmol|mg|μmol)\s*[）)]$/i,"").trim();
    if(!name||name.length>80||/[<>\n]/.test(name))continue;
    try{const amount=parseAmount(name);if(amount?.name&&name.startsWith(amount.name))name=amount.name;}catch{/* validate the typed amount separately */}
    if(!name||skipName.test(name)||/^(?:\d+(?:\.\d+)?\s*组|[\d.]+)$/.test(name))continue;
    const key=componentKey(name);
    if(!rows.has(key)||role)rows.set(key,{name,role:role?asRole(role[1]):guess(name,current,multiple,raw),
      suggested:!role&&(multiple||/体系|组分/.test(current)),start,end:role?start+role.index!+role[0].length:start+name.length});
  }
  // A user can also start with named numeric factors and no separate roster.
  for(const part of conditionParts(raw)){
    if(part.section==="other")continue;
    try{
      const amount=parseAmount(part.body);
      if(!amount?.name||generic.test(amount.name)||/条件|混合|检测|加入|溶液|定容|合计|总体积|反应液|溶剂|样品编号/.test(amount.name))continue;
      const key=componentKey(amount.name);
      if(!rows.has(key)&&!header.test(part.text))rows.set(key,{
        name:amount.name,role:guess(amount.name,"组分",true,raw),suggested:true,start:-1,end:-1});
    }catch{/* Invalid ranges are handled by extractAxes. */}
  }
  return [...rows.values()];
}

export function axisName(axis:ScreeningAxis){return axis.label.replace(/ \([^()]*\)$/,"");}
export function formatAxis(axis:ScreeningAxis){
  const name=axisName(axis),unit=axis.label.slice(name.length).replace(/^ \(|\)$/g,"");
  if(axis.kind==="levels")return name+(axis.numeric?" ":"选 ")+axis.values.join("、")+(unit?" "+unit:"");
  return name+" "+axis.min+"–"+axis.max+(unit?" "+unit:"")+(axis.step?"（步长 "+axis.step+(unit?" "+unit:"")+"）":"");
}

export type Binding=Amount&{part:ConditionPart;step?:string};
export function amountBindings(text:string,components=readComponents(text)){
  const map=new Map<string,Binding>();
  for(const part of conditionParts(text)){
    if(part.section==="other")continue;
    try {
      const result=parseAmount(part.body,components);
      if(!result?.name)continue;
      const step=normalizeCondition(part.body).match(/(?:步长|间隔|每隔)\s*[为是:=]?\s*([\d.]+)/)?.[1];
      map.set(componentKey(result.name),{...result,part,step});
    }catch{/* Keep the editor usable. validateBrief displays the first problem. */}
  }
  return map;
}

export function changeRole(text:string,c:Component,role:Role){
  // Scope edits to a single roster token, never replace substrings in another name.
  if(c.start<0)return text+"\n组分："+c.name+"（"+role+"）";
  if(namedRole.test(text.slice(c.start,c.end)))
    return text.slice(0,c.start)+c.name+"作为"+role+text.slice(c.end);
  return text.slice(0,c.start)+c.name+"（"+role+"）"+text.slice(c.end);
}

function removeAmount(text:string,c:Component,part:ConditionPart){
  if(c.start>=part.start&&c.end<=part.end){
    return text.slice(0,c.end)+text.slice(part.end);
  }
  let from=part.offset,to=part.end;
  if(/^[,，、;；]/.test(text.slice(to)))to++;
  else if(from>0&&/[,，、;；]/.test(text[from-1]))from--;
  else if(part.offset!==part.start)from=part.start;
  if((!from||text[from-1]==="\n")&&text[to]==="\n")to++;
  return (text.slice(0,from)+text.slice(to)).trim();
}

export function setComponentAmount(text:string,c:Component,parameter:string){
  const old=amountBindings(text).get(componentKey(c.name));
  const clause=c.name+" "+parameter.trim();
  const value=parameter.trim()?parseAmount(clause):undefined;
  if(parameter.trim()&&!value)throw Error("请填写完整的数值和单位。");
  if(old){
    if(value&&(old.values.length>1)===(value.values.length>1)&&!header.test(old.part.text)&&!(c.start>=old.part.start&&c.end<=old.part.end))
      return text.slice(0,old.part.offset)+clause+text.slice(old.part.end);
    text=removeAmount(text,c,old.part);
  }
  if(!value)return text;
  const heading=value.values.length>1?"考察变量":"固定用量";
  const lines=text.split("\n");
  const index=lines.findIndex(line=>line.trim().startsWith(heading+"：")||line.trim().startsWith(heading+":"));
  if(index>=0){
    const content=lines[index].replace(/^[^:：]+[:：]\s*/,"").trim();
    if(!content||/^(?:待定|待确认|待补充|未指定|无)$/.test(content))lines[index]=heading+"："+clause;
    else if(!/[。；;：:]/.test(content))lines[index]+="，"+clause;
    else lines.splice(index+1,0,heading+"："+clause);
  }else{
    const before=lines.findIndex(line=>/^(?:检测|评价方法|测定|考察变量)[:：]/.test(line));
    lines.splice(before===-1?lines.length:before,0,heading+"："+clause);
  }
  return lines.join("\n");
}

export function componentPayload(text:string){
  const components=readComponents(text);
  const amounts=amountBindings(text,components);
  return components.map(c=>{
    const binding=amounts.get(componentKey(c.name));
    return {name:c.name,role:c.role,suggested:c.suggested,
      parameter:binding?.measure,basis:binding?.basis,unit:binding?.unit,values:binding?.values,variable:(binding?.values.length??0)>1};
  });
}
