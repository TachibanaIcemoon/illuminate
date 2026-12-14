/** Research Square has a mutable "latest.pdf". Only resolve a versioned DOI. */
export function researchSquareVersion(doi:string) {
  return /^10\.21203\/rs\.3\.(rs-[1-9]\d{0,11}\/v[1-9]\d{0,3})$/i.exec(doi)?.[1].toLowerCase();
}

export function articleProvider(doi: string) {
  if (researchSquareVersion(doi)) return "researchsquare";
  if (/^10\.18637\/jss\.v\d{1,5}\.i\d{1,4}$/.test(doi)) return "jss";
  if (/^10\.32920\/(?:ryerson|tmu)\.\d{4,12}(?:\.v\d{1,4})?$/.test(doi)) return "tmu";
  if (/^10\.31274\/[a-z0-9][a-z0-9._-]{1,120}$/.test(doi)) return "iastate";
  if (/^10\.36227\/techrxiv\.\d+(?:\.\d+)*(?:\/v\d+)?$/.test(doi)) return "techrxiv";
  if (/^10\.5281\/zenodo\.([1-9]\d{0,14})$/i.test(doi)) return "zenodo";
  if (/^10\.1101\/(?:\d{4}\.\d{2}\.\d{2}\.)?\d{5,10}(?:v[1-9]\d{0,2})?$/i.test(doi)) return "biorxiv";
  if (/^10\.312(?:19|24|34)\/osf\.io\/([a-z0-9]{5,12})$/i.test(doi)) return "osf";
  if (/^10\.26434\/chemrxiv[-.][a-z0-9._/-]{3,80}$/i.test(doi)) return "chemrxiv";
}

export const articleSources: Record<string,string> = {
  researchsquare:"Research Square",
  techrxiv:"TechRxiv", tmu:"多伦多都会大学资料库", iastate:"爱荷华州立大学资料库",
  jss:"JSS 期刊官网", arxiv:"arXiv", "pmc-open-access":"PubMed Central", joss:"JOSS 期刊官网",
  "openalex-oa":"公开存档",
  zenodo:"Zenodo 开放档案", biorxiv:"bioRxiv / medRxiv", osf:"OSF Preprints", chemrxiv:"ChemRxiv 化学预印本",
};
