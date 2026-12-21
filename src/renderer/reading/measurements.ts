export const units=new Set(["%","wt%","mol%","vol%","at%","°C","K","C","s","fs","ps","ns","μs","µs","ms","min","h","hr","d",
  "小时","分钟","秒","天","℃","mV","V","A","mA","μA","W","mW","nm","Å","pm","μm","mm","cm","m",
  "mL","L","μL","kPa","MPa","Pa","atm","bar","mbar","eV","meV","Ha","Ry","kJ/mol","kcal/mol","J/mol",
  "mol","mmol","mol/L","mg/mL","mg/L","μmol","ppm","ppb","g","mg","μg","ng","M","mM","μM","Hz","MHz","GHz",
  "cm⁻¹","cm-1","cm^-1","rpm","a.u."]);
const spellings=new Map([
  ["mol %","mol%"],["wt %","wt%"],["vol %","vol%"],["minutes","min"],["minute","min"],["分钟","min"],["小时","h"],["hr","h"],["hrs","h"],
  ["hours","h"],["hour","h"],["days","d"],["day","d"],["天","d"],["秒","s"],["秒钟","s"],
  ["seconds","s"],["second","s"],["℃","°C"],["° C","°C"],["摄氏度","°C"],["开尔文","K"],
  ["％","%"],["percent","%"],["µs","μs"],["µmol","μmol"],["µm","μm"],["µg","μg"],["µL","μL"],
  ["千克","kg"],["毫克","mg"],["克","g"],["毫升","mL"],["升","L"],["毫摩尔","mmol"],
  ["微秒","μs"],["纳秒","ns"],["皮秒","ps"],["飞秒","fs"],["纳米","nm"],["皮米","pm"]
]);
const phrases=[...new Set([...units,...spellings.keys(),"kg","μmol/L","mmol/L","mg/L","g/L","ng/mL",
  "μg/mL","mmol/g","mL/min","mL/h","cm²","cm³","cm−1","mol %","wt %","vol %","mA/cm²"])]
  .sort((a,b)=>b.length-a.length);
const startUnit=new RegExp("^\\s*("+phrases.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|")+")(?![A-Za-zµμ⁰¹²³⁴⁵⁶⁷⁸⁹])");
export function unitAfter(text:string) {
  const raw=startUnit.exec(text)?.[1];
  return raw?(spellings.get(raw)??raw):"";
}

/** Verify the sign, magnitude, percent and known unit together without converting units. */
export function measurementKeys(raw:string) {
  const text=raw.replace(/−/g,"-").replace(/％/g,"%");
  const out:string[]=[];
  const pattern=/(?:(?:[<>]=|[≤≥<>≈~±])\s*)?(?:[+\-]\s*)?(?:\d+(?:[.,]\d+)?|\.\d+)(?:(?:[Ee][+-]?\d+)|(?:\s*[×x]\s*10\s*\^\s*[+-]?\d+))?/g;
  for(const match of text.matchAll(pattern)){
    const magnitude=match[0].replace(/\s+/g,"").replace(/[×x]10\^/g,"e").replace("E","e");
    const unit=unitAfter(text.slice(match.index+match[0].length,match.index+match[0].length+32));
    out.push(magnitude+"|"+unit);
  }
  return out;
}
