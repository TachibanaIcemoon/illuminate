import { normalizeTerm } from "./catalog";

/** Conservative query expansions. They are not identity assertions about a paper's terminology. */
export const aliases = [
  ["DFT","密度泛函理论","密度泛函方法","density functional theory"],
  ["AIMD","从头算分子动力学","第一性原理分子动力学","ab initio molecular dynamics"],
  ["HPLC","高效液相色谱","高效液相色谱法","high performance liquid chromatography","high-performance liquid chromatography"],
  ["NMR","核磁共振","nuclear magnetic resonance"],
  ["XPS","X射线光电子能谱","x-ray photoelectron spectroscopy"],
  ["XRD","X射线衍射","x-ray diffraction"],
  ["GC-MS","气相色谱质谱联用","gas chromatography-mass spectrometry"],
  ["MD","分子动力学","molecular dynamics"],
  ["RDF","径向分布函数","radial distribution function"],
  ["MSD","均方位移","mean squared displacement","mean square displacement"],
  ["RMSD","均方根偏差","root mean square deviation","root-mean-square deviation"],
  ["GNN","图神经网络","graph neural networks","graph neural network"],
  ["ML","机器学习","machine learning"],
  ["BO","贝叶斯优化","bayesian optimization"],
  ["HMF","羟甲基糠醛","5-羟甲基糠醛","5-hydroxymethylfurfural"],
  ["反应产率","产率","收率","yield","yields"],
  ["选择性","selectivity"],["转化率","conversion"],["溶剂","solvent","solvents"],
  ["溶剂化","solvation"],["反应时间","reaction time"],["反应温度","温度","temperature"],
  ["光催化","photocatalysis","photocatalytic"],["电催化","electrocatalysis","electrocatalytic"],
  ["催化剂","catalyst","catalysts"],["催化","catalysis","catalytic"],
  ["质子转移","proton transfer"],["电子转移","electron transfer"],["电荷转移","charge transfer"],
  ["氢键","hydrogen bond","hydrogen bonding"],["界面","interface","interfacial"],
  ["自由能","free energy"],["势垒","energy barrier"],["过渡态","transition state"],
  ["基组","basis set"],["泛函","functional"],["截断能","cutoff energy","plane-wave cutoff"],
  ["反应机理","反应机制","reaction mechanism"],["实验条件","反应条件","reaction conditions"],
  ["计算方法","computational methods"],["吸附","adsorption"],["氧化","oxidation"]
] as const;

const ignored = new Set(["文献","这篇","论文","这些","比较","实验","哪些","一下","给出","结果","作者","关于","不同",
  "分析","对照","研究","什么","如何","主要","工作","the","and","for","from","with","have","that","study","paper","compare"]);

function includesTerm(doc:string,term:string) {
  if(!term)return false;
  if(/^[a-z\d -]+$/.test(term)&&term.length<6){
    let at=-1;
    while((at=doc.indexOf(term,at+1))>=0){
      if(!/[a-z\d]/.test(doc[at-1]??"")&&!/[a-z\d]/.test(doc[at+term.length]??""))return true;
    }
    return false;
  }
  return doc.includes(term);
}
export function canonicalTerm(input:string) {
  const term=normalizeTerm(input);
  const group=aliases.find(g=>g.some(t=>normalizeTerm(t)===term));
  return group?.[0]??input.trim();
}

export function queryTerms(query:string) {
  const q=normalizeTerm(query).slice(0,1000);
  const words=new Set<string>();
  const expanded=new Set<string>();
  for(const token of q.match(/[a-z\d][a-z\d.+\-]*|[\u3400-\u9fff]+/g)??[]){
    if(token.length<2||ignored.has(token))continue;
    if(!/^[\u3400-\u9fff]{3,}$/.test(token))words.add(token);
    else {
      if (token.length<10)words.add(token);
      for(let i=0;i<token.length-1;i++){
        const pair=token.slice(i,i+2);
        if(!ignored.has(pair))words.add(pair);
      }
    }
  }
  for(const group of aliases){
    if(!group.some(s=>includesTerm(q,normalizeTerm(s))))continue;
    for(const s of group){
      const term=normalizeTerm(s);
      if(!words.has(term)&&!q.includes(term))expanded.add(term);
    }
  }
  return {query:q,words:[...words].slice(0,80),expanded:[...expanded].slice(0,80)};
}

export function scoreText(raw:string,terms:ReturnType<typeof queryTerms>) {
  const text=normalizeTerm(raw);
  const exact=includesTerm(text,terms.query);
  const used=terms.words.filter(term=>includesTerm(text,term));
  const related=terms.expanded.filter(term=>includesTerm(text,term));
  const weight=(sum:number,word:string)=>sum+Math.min(10,word.length+1);
  return {exact,used,related,score:(exact?25:0)+used.reduce(weight,0)+related.reduce(weight,0)*.85};
}
