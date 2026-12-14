import type { IlluminateAPI } from "../../shared/ipc";
import type { ParsedElectronic } from "../../shared/wavefunction";
import type { TlcPlateAnalysis } from "../../shared/unified-skills/types";
import type { ProjectFile } from "../projects/types";
import { saveDocumentBatch } from "../workbench/persistence";
import { numberLabel } from "../scientific/types";
import { fileName, type FileKind, type Upload, type ScientificOutput } from "./chatFiles";
import { processTable } from "./dataActions";
import { asBlob as blobOf, asBytes, byteLength, type FileSource } from "../utils/fileSources";

export interface ReadingFile extends ProjectFile {
  extractedText: string;
  method: string;
  truncated: boolean;
  tlc?: TlcPlateAnalysis;
}
interface ReadOptions {
  projectID: string;
  question: string;
  api: IlluminateAPI;
  signal: AbortSignal;
  localOnly?: boolean;
  onProgress?: (message:string) => void;
}

const fact=(name:string,n:string|number)=>({name,value:String(n)});

async function readPlate(file:FileSource,options:ReadOptions):Promise<ScientificOutput>{
  const {analyzeTlcImagePixels}=await import("../../shared/unified-skills/separate-engine");
  const title=fileName(file),blob=blobOf(file),id=crypto.randomUUID();
  if(!/\.(?:png|jpe?g)$/i.test(title))throw Error("TLC 识别支持 PNG 和 JPEG 板图。");
  const image=await createImageBitmap(blob);
  try {
    if(Math.min(image.width,image.height)<40)throw Error("板图过小，请提供能看清起点和前沿的照片。");
    const scale=Math.min(1,480/Math.max(image.width,image.height));
    const width=Math.round(image.width*scale),height=Math.round(image.height*scale);
    if(Math.min(width,height)<16)throw Error("请先裁出完整的薄层板区域。");
    const canvas=new OffscreenCanvas(width,height);
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    if(!ctx)throw Error("无法读取图片像素。");
    ctx.drawImage(image,0,0,width,height);
    const tlc=analyzeTlcImagePixels({width,height,rgba:ctx.getImageData(0,0,width,height).data},
      {imageName:title,eluentSystem:"未指定",eluentRatio:"未指定"});
    const caption="薄层板 · "+tlc.spots.length+" 个候选斑点";
    const extractedText=[caption,"基线与前沿为自动估计，须核对后再使用 Rf。未识别化合物身份或流动相。",
      ...tlc.spots.map((p,i)=>(i+1)+" · 泳道 "+p.laneIndex+" · Rf "+p.rf.toFixed(3))].join("\n");
    const record:ReadingFile={id,filename:title,title,blob,method:"TLC 图像分析",updatedAt:Date.now(),extractedText,truncated:false,tlc};
    await saveDocumentBatch("files",options.projectID,[],[record],options.signal);
    return {title,caption,summary:extractedText,context:{title,sourceID:id,kind:"file",namespace:"files"}};
  } finally { image.close(); }
}

async function readDocument(file:FileSource, asScan:boolean, options: ReadOptions):Promise<ScientificOutput> {
  const {projectID,api,signal}=options;
  const {extractPdfBytes,PdfTextUnavailableError}=await import("../ai/paperAI");
  const name=fileName(file), source=blobOf(file);
  const {decodeText}=await import("../scientific/archive");
  let method="文本", text="", truncated=false;
  const pdf=/\.pdf$/i.test(name);
  let bytes:Uint8Array|undefined;
  if (pdf && !asScan) {
    bytes=(await asBytes(file,signal)).bytes;
    try {
      const data=await extractPdfBytes(bytes,80_000,signal,undefined,160);
      method="PDF · "+data.pageCount+" 页"; text=data.text; truncated=data.truncated;
    } catch (error) {
      if (!(error instanceof PdfTextUnavailableError)) throw error;
      asScan=true;
    }
  } else if (/\.docx$/i.test(name)) {
    const {extractDocx}=await import("./docx");
    const content=await extractDocx((await asBytes(file,signal)).bytes);
    text=content.text;method="Word 正文与表格";
  } else if (!asScan) {
    // The text reader persists at most 80k characters alongside the full source.
    const prefix=source.slice(0,4*80_000+4);
    truncated=prefix.size<source.size;
    text=decodeText(new Uint8Array(await prefix.arrayBuffer()),truncated);
  }
  if (asScan) {
    if (!api.ocr || !/\.(?:png|jpg|jpeg|pdf)$/i.test(name)) throw Error("扫描件识别需要桌面版和 PDF、PNG 或 JPEG。");
    const jobID=crypto.randomUUID();
    const cancel=()=>{void api.ocr?.cancel(jobID).catch(()=>undefined);};
    signal.throwIfAborted();
    signal.addEventListener("abort",cancel,{once:true});
    try {
      bytes??=(await asBytes(file,signal)).bytes;
      const r=await api.ocr.recognize({jobID,bytes,kind:pdf?"pdf":"image",from:1,language:"chi_sim+eng"});
      text=r.pages.map(p=>"[p."+p.page+"]\n"+p.text).join("\n\n");
      method="OCR · 已读 "+r.pages.length+" / "+r.pageCount+" 页";
      truncated=r.truncated;
    } finally { signal.removeEventListener("abort",cancel); }
  }
  signal.throwIfAborted();
  if (!text.replace(/\[p\.\d+\]/g,"").trim()) throw Error("没有可读取的文字，请检查文件或指定 OCR 识别。");
  const id=crypto.randomUUID();
  const record:ReadingFile={id,updatedAt:Date.now(),title:name,filename:name,blob:source,
    extractedText:text.slice(0,80_000),truncated:truncated||text.length>80_000,method};
  await saveDocumentBatch("files",projectID,[],[record],signal);
  const caption=method+" · "+record.extractedText.length+" 字符"+(record.truncated?" · 部分内容":"");
  return {title:name,caption,summary:caption+"\n以下是实际提取的片段：\n"+text.slice(0,8_000),
    context:{kind:"file",sourceID:id,title:name,namespace:"files"}};
}

async function readSpectrum(file:FileSource, options:ReadOptions):Promise<ScientificOutput> {
  const {readSpectralFile}=await import("../spectroscopy/parsers");
  const {settingsForSpectrum,spectrumKinds}=await import("../spectroscopy/types");
  const {analyzeSpectrum,spectralSummary}=await import("../spectroscopy/processing");
  const {sampled}=await import("../scientific/math");
  const title=fileName(file), source=blobOf(file), id=crypto.randomUUID();
  const spectra=await readSpectralFile(source,title,options.signal);
  if (!spectra.length) throw Error("未能提取数值谱。");
  const spectrum=spectra[0],settings=settingsForSpectrum(spectrum);
  const r=analyzeSpectrum(spectrum,settings);
  const doc={title,sourceName:title,source,id,spectra,spectrumIndex:0,settings:{[spectrum.id]:settings},updatedAt:new Date().toISOString()};
  await saveDocumentBatch("spectroscopy",options.projectID,[],[doc],options.signal);
  const caption=spectrumKinds[spectrum.kind].title+" · "+spectra.length+" 条谱 · 首条 "+spectrum.points.length+" 点";
  return {
    title,caption,summary:caption+"\n"+spectralSummary(r).slice(0,3400),
    facts:[fact("检测峰",r.peaks.length),fact("积分",numberLabel(r.integral)),fact("横轴",spectrum.xLabel)],
    series:{label:spectrum.yLabel+" / "+spectrum.xLabel,values:sampled(r.processed,120).map(p=>[p.x,p.y])},
    context:{kind:"spectrum",sourceID:id,title,namespace:"spectroscopy"},
  };
}

export async function readMolecule(files:FileSource[],options:ReadOptions):Promise<ScientificOutput> {
  const {readMoleculeFiles}=await import("../molecule/moleculeFiles");
  const {createMoleculeProjectID,defaultMoleculeProjectStore}=await import("../molecule/projectStore");
  const {scopedMoleculeProjectStore}=await import("../molecule/scopedProjectStore");
  const {trajectoryMetrics}=await import("../molecule/analysis");
  const {buildMoleculeContext}=await import("../molecule/molecularAssistant");
  const {lengthUnitLabel}=await import("../molecule/types");
  const {signal,projectID}=options;
  const sources=files.map(file=>({name:fileName(file),blob:blobOf(file)}));
  const dataset=await readMoleculeFiles(sources,{},{signal,onProgress:options.onProgress});
  signal.throwIfAborted();
  const title=sources[0].name,id=createMoleculeProjectID("molecule");
  const store=scopedMoleculeProjectStore(defaultMoleculeProjectStore(),projectID);
  signal.throwIfAborted();
  const originalFrames=dataset.sampling?.sourceFrameCount??dataset.frames.length;
  const sampled=originalFrames>dataset.frames.length;
  const frameLabel=sampled?"自动采样 "+dataset.frames.length+" / "+originalFrames+" 帧":dataset.frames.length+" 帧";
  const caption="结构与轨迹 · "+dataset.atoms.length+" 个原子 · "+frameLabel;
  options.onProgress?.("计算已载入帧的 RMSD 和回转半径 · "+frameLabel);
  const points=trajectoryMetrics(dataset);
  const last=points.at(-1);
  const summary=buildMoleculeContext(dataset,{projectTitle:title,frameIndex:0,selectedSerials:[]});
  const {atomInventory}=await import("../molecule/trajectoryView");
  const types=atomInventory(dataset,0).counts;
  const stride=Math.max(1,Math.ceil(points.length/10));
  const samples=points.filter((_,i)=>i%stride===0 || i===points.length-1)
    .map(p=>[p.frameIndex+1,Number(p.rmsd.toFixed(5)),Number(p.radiusOfGyration.toFixed(5))]);
  options.onProgress?.("保存本地轨迹项目 · "+frameLabel);
  signal.throwIfAborted();
  await store.putProject({id,title,filename:title,filenames:sources.map(f=>f.name),createdAt:Date.now(),
    atomCount:dataset.atoms.length,frameCount:dataset.frames.length,importOptions:{},source:sources[0].blob,sources,dataset});
  return {title,caption,summary:frameLabel+"\n"+summary.slice(0,2700)+"\n末帧统计 "+JSON.stringify(last)+
    "\n载入帧抽样 [帧号, RMSD, 回转半径]，长度"+lengthUnitLabel(dataset)+"："+JSON.stringify(samples),
    facts:[fact("原子",dataset.atoms.length),fact("帧数",dataset.frames.length),
      ...(types.size ? [fact("首帧原子类型",types.size)] : []),
      ...(last ? [fact("末帧 RMSD",numberLabel(last.rmsd)+" "+lengthUnitLabel(dataset))] : [])],
    context:{kind:"molecule",sourceID:id,title,namespace:"molecules"}};
}

async function readModel(file:Upload,options:ReadOptions):Promise<ScientificOutput>{
  const {readModelFile}=await import("../modeling/modelFiles");
  const {runAtomic}=await import("../modeling/engine");
  const title=fileName(file),id=crypto.randomUUID();
  const result=await readModelFile(title,file.bytes,(request,signal)=>runAtomic(request,options,signal),options.signal);
  const structure={...result,id,title,originals:[{name:title,blob:blobOf(file)}]};
  await saveDocumentBatch("modeling",options.projectID,[],[structure],options.signal);
  const caption="三维模型 · "+result.atoms.length+" 个原子 · "+result.bonds.length+" 条键";
  return {title,caption,summary:caption+"\n"+JSON.stringify({cell:result.cell,pbc:result.pbc,warnings:result.warnings}),
    context:{kind:"modeling",sourceID:id,title,namespace:"modeling"}};
}

async function readElectronic(file:FileSource,options:ReadOptions):Promise<ScientificOutput>{
  const {runWavefunctionWorker}=await import("../wavefunction/documents");
  const {MAX_BYTES}=await import("../../shared/wavefunction");
  const title=fileName(file),id=crypto.randomUUID();
  if (byteLength(file)>MAX_BYTES) throw Error("波函数解析器当前支持单文件最多 "+(MAX_BYTES/1048576)+" MiB。");
  const {parsed,bytes}=await runWavefunctionWorker<{parsed:ParsedElectronic;bytes:Uint8Array}>(
    {action:"parse-file",source:blobOf(file),filename:title,options:{kind:"unknown"}},options.signal);
  const doc={id,title,updatedAt:Date.now(),original:{filename:title,bytes},parsed,results:[],aiMessages:[]};
  const caption=parsed.type==="checkpoint"
    ? "FCHK · "+parsed.checkpoint.atoms.length+" 个原子 · "+parsed.checkpoint.basisFunctions+" 个基函数"
    : "场网格 · "+parsed.volume.dimensions.join(" × ")+" · "+parsed.volume.fields.length+" 个场";
  const summary=parsed.type==="checkpoint" ? JSON.stringify({basis:parsed.checkpoint.basis,method:parsed.checkpoint.method,
    totalEnergy:parsed.checkpoint.totalEnergy,electrons:parsed.checkpoint.electrons,charge:parsed.checkpoint.charge}) :
    JSON.stringify(await runWavefunctionWorker({action:"analyze",volume:parsed.volume,field:0,axis:2},options.signal)).slice(0,3200);
  await saveDocumentBatch("wavefunction",options.projectID,[],[doc],options.signal);
  return {title,caption,summary:caption+"\n"+summary,context:{kind:"wavefunction",sourceID:id,title,namespace:"wavefunction"}};
}

export async function readAttachment(file:FileSource,kind:FileKind,options:ReadOptions):Promise<ScientificOutput> {
  options.signal.throwIfAborted();
  switch(kind) {
    case "data": return (await processTable({...options,ai:options.localOnly ? undefined : options.api.ai,writable:true},file)).output;
    case "document": case "ocr": return readDocument(file,kind==="ocr",options);
    case "tlc": return readPlate(file,options);
    case "wavefunction": return readElectronic(file,options);
    case "spectrum": return readSpectrum(file,options);
    case "molecule": return readMolecule([file],options);
    case "modeling": return readModel(await asBytes(file,options.signal),options);
    default: throw Error("请单独发送 HPLC 批次或 CDX/CDXML 图稿。");
  }
}
