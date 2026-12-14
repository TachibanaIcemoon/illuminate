import { FrameSample, yieldToUI, type TrajectorySource } from "./trajectoryStream";
import {
  MAX_ABSOLUTE_COORDINATE, MAX_ATOMS, MoleculeParseError,
  type MoleculeFrame, type Vector3Tuple,
} from "./types";

export interface DcdReadControl {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

const PAGE = 4 * 1024 * 1024;
type RecordKind = "header" | "title" | "count" | "indices" | "cell" | "x" | "y" | "z" | "fourth";

/** Incremental 32-bit Fortran record decoder. A record may cross any page
 * boundary. Keep the first frame of each file for fixed atom coordinates. */
class DcdDecoder {
  private little?: boolean;
  private tail = new Uint8Array(0);
  private kind: RecordKind = "header";
  private declared = 0;
  private frameIndex = 0;
  private start = 0;
  private interval = 0;
  private fixed = 0;
  private free: number[] = [];
  private cell = false;
  private fourth = false;
  private initial?: Vector3Tuple[];
  private positions: [number, number, number][] = [];

  constructor(
    private readonly atoms: number,
    private readonly emit: (frame:MoleculeFrame) => void,
    private readonly control: DcdReadControl,
  ) {
    if (!Number.isSafeInteger(atoms) || atoms < 1 || atoms > MAX_ATOMS)
      throw new MoleculeParseError("INVALID_ATOM", "DCD 需要有效的拓扑原子数量。");
  }

  push(chunk:Uint8Array) {
    this.control.signal?.throwIfAborted();
    let buffer = chunk;
    if (this.tail.length) {
      buffer = new Uint8Array(this.tail.length + chunk.length);
      buffer.set(this.tail);
      buffer.set(chunk, this.tail.length);
    }
    const page = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    let offset = 0;
    while (offset + 4 <= page.byteLength) {
      this.control.signal?.throwIfAborted();
      if (this.little === undefined) {
        if (page.getInt32(0, true) === 84) this.little = true;
        else if (page.getInt32(0, false) === 84) this.little = false;
        else throw new MoleculeParseError("UNSUPPORTED_FORMAT", "此 DCD 不是受支持的 32 位 Fortran 记录格式。");
      }
      const length = page.getInt32(offset, this.little);
      // One coordinate record is at most MAX_ATOMS float32s. Reject corrupt
      // lengths before buffering an entire file as one unfinished record.
      if (length < 0 || length > Math.max(4 * MAX_ATOMS, PAGE))
        throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 记录长度无效。");
      const end = offset + 4 + length;
      if (end + 4 > page.byteLength) break;
      if (page.getInt32(end, this.little) !== length)
        throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 记录结束标记不匹配。");
      this.consume(new DataView(buffer.buffer, buffer.byteOffset + offset + 4, length), this.little);
      offset = end + 4;
    }
    this.tail = new Uint8Array(buffer.subarray(offset));
  }

  private consume(record: DataView, little: boolean) {
    const length = record.byteLength;
    const nextFrame = this.cell ? "cell" : "x";
    switch (this.kind) {
      case "header": {
        if (length !== 84 || record.getUint32(0, false) !== 0x434f5244)
          throw new MoleculeParseError("UNSUPPORTED_FORMAT", "请选择坐标 DCD（CORD）；本版不读取速度轨迹。");
        const field = (i:number) => record.getInt32(4 + 4*i, little);
        this.declared = field(0);
        this.start = field(1);
        this.interval = field(2);
        this.fixed = field(8);
        if (this.fixed < 0 || this.fixed > this.atoms)
          throw new MoleculeParseError("INVALID_ATOM", "DCD 固定原子数量无效。");
        this.cell = field(19) !== 0 && field(10) !== 0;
        this.fourth = field(19) !== 0 && field(11) !== 0;
        this.kind = "title";
        return;
      }
      case "title": this.kind = "count"; return;
      case "count":
        if (length !== 4 || record.getUint32(0,little) !== this.atoms)
          throw new MoleculeParseError("INCONSISTENT_FRAMES", "DCD 与结构的原子数量不一致。");
        this.kind = this.fixed ? "indices" : nextFrame;
        return;
      case "indices": {
        if (length !== 4 * (this.atoms-this.fixed))
          throw new MoleculeParseError("INVALID_ATOM", "DCD 自由原子索引记录无效。");
        const seen = new Set<number>();
        for (let i=0; i<length; i+=4) {
          const index = record.getUint32(i,little) - 1;
          if (index<0 || index>=this.atoms || seen.has(index))
            throw new MoleculeParseError("INVALID_ATOM", "DCD 自由原子索引无效或重复。");
          this.free.push(index);
          seen.add(index);
        }
        this.kind = nextFrame;
        return;
      }
      case "cell":
        if (length !== 48 && length !== 56)
          throw new MoleculeParseError("INVALID_CELL", "DCD 晶胞记录格式不受支持。");
        this.kind = "x";
        return;
      case "fourth": break;
      default: {
        const axis = this.kind === "x" ? 0 : this.kind === "y" ? 1 : 2;
        const subset = this.fixed > 0 && this.frameIndex > 0;
        const count = subset ? this.free.length : this.atoms;
        if (length !== count*4) throw new MoleculeParseError("INCONSISTENT_FRAMES", "DCD 坐标数量与拓扑不一致。");
        if (axis===0) this.positions = subset
          ? this.initial!.map(p=>[p[0],p[1],p[2]])
          : Array.from({length:this.atoms},()=>[0,0,0]);
        for(let i=0;i<count;i++){
          const value=record.getFloat32(i*4,little);
          if (!Number.isFinite(value) || Math.abs(value)>=MAX_ABSOLUTE_COORDINATE)
            throw new MoleculeParseError("INVALID_COORDINATE", "DCD 含无效或超范围坐标。");
          this.positions[subset?this.free[i]:i][axis]=value;
        }
        if (axis<2) {this.kind=axis===0?"y":"z"; return;}
        if (this.fourth) {this.kind="fourth";return;}
      }
    }
    if (!this.frameIndex && this.fixed) this.initial = this.positions;
    const timestep=this.start+this.frameIndex*this.interval;
    this.frameIndex++;
    this.emit({label:"Frame "+this.frameIndex,positions:this.positions,
      timestep:Number.isSafeInteger(timestep)?timestep:undefined});
    this.positions=[];
    this.kind=nextFrame;
  }

  finish() {
    if (this.tail.length || this.kind !== (this.cell?"cell":"x"))
      throw new MoleculeParseError("INCOMPLETE_RECORD","DCD 文件在记录中间被截断。");
    if (!this.frameIndex) throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 中没有坐标帧。");
    if (this.declared>0 && this.frameIndex<this.declared)
      throw new MoleculeParseError("INCOMPLETE_RECORD", "DCD 轨迹不完整：声明 "+this.declared+" 帧，实际只有 "+this.frameIndex+" 帧。");
  }
}

export function parseDcd(buffer: ArrayBuffer, atomCount:number, control:DcdReadControl={}): MoleculeFrame[] {
  const sample = new FrameSample(atomCount,false);
  const decoder = new DcdDecoder(atomCount,frame=>sample.add(frame),control);
  decoder.push(new Uint8Array(buffer));
  decoder.finish();
  return sample.finish().frames;
}

export async function readDcdFiles(files:readonly TrajectorySource[], atomCount:number, control:DcdReadControl={}) {
  const sample=new FrameSample(atomCount);
  for(const {blob,name} of files){
    const decoder=new DcdDecoder(atomCount,frame=>{
      if (files.length>1) frame.label=name+" · "+frame.label;
      sample.add(frame);
    },control);
    for(let offset=0;offset<blob.size;offset+=PAGE){
      control.signal?.throwIfAborted();
      const end=Math.min(offset+PAGE,blob.size);
      const bytes=await blob.slice(offset,end).arrayBuffer();
      decoder.push(new Uint8Array(bytes));
      control.onProgress?.("正在读取 DCD "+name+" · "+(end/blob.size*100).toFixed(1)+"%");
      if(end<blob.size)await yieldToUI(control.signal);
    }
    decoder.finish();
  }
  return sample.finish();
}

export async function readDcd(blob:Blob,atomCount:number,control:DcdReadControl={}) {
  return (await readDcdFiles([{blob,name:"DCD"}],atomCount,control)).frames;
}
