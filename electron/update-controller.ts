import type { UpdateAction, UpdateChannel, UpdateStatus } from "../src/shared/softwareUpdate.js";
import type { WindowsUpdateRelease } from "./update-release.js";

export interface PreparedUpdate {
  install():Promise<boolean>;
  discard():Promise<void>;
}

interface Dependencies {
  kind: "installer" | "portable";
  check(channel:UpdateChannel):Promise<WindowsUpdateRelease | undefined>;
  prepare(release:WindowsUpdateRelease, progress:(fraction:number)=>void, signal:AbortSignal):Promise<PreparedUpdate>;
  publish(status:UpdateStatus):void;
}

/** One machine per main process. Renderer requests never supply a URL, path, digest or command. */
export class UpdateController {
  private release?:WindowsUpdateRelease;
  private prepared?:PreparedUpdate;
  private controller?:AbortController;
  private state:UpdateStatus;
  private active?:Promise<UpdateStatus>;
  private closed=false;
  constructor(private readonly deps:Dependencies, channel:UpdateChannel, autoCheck=true) {
    this.state={phase:"idle",channel,autoCheck,kind:deps.kind};
  }
  status() { return {...this.state}; }
  private set(patch:Partial<UpdateStatus>) {
    this.state={...this.state,...patch};
    if(!this.closed)this.deps.publish(this.status());
  }
  preferences(channel:UpdateChannel,autoCheck:boolean) {
    const changed=channel!==this.state.channel;
    if(changed && ["installing","ready","downloading"].includes(this.state.phase))
      throw Error("请先取消下载或完成更新，再切换更新渠道。");
    if(changed) {
      this.release=undefined;
      this.set({channel,autoCheck,phase:"idle",version:undefined,bytes:undefined,notes:undefined,checkedAt:undefined,error:undefined});
    } else if(this.state.autoCheck!==autoCheck)this.set({autoCheck});
  }
  background() {
    if(!this.closed && this.state.autoCheck && !this.active && !this.prepared)void this.action("check");
  }
  action(action:UpdateAction):Promise<UpdateStatus> {
    if(action==="cancel" && this.state.phase==="downloading")this.controller?.abort();
    if(this.active)return this.active;
    if(this.closed||this.state.phase==="installing")return Promise.resolve(this.status());
    this.active=Promise.resolve().then(()=>this.perform(action)).catch(error=>{
      const message=error instanceof Error?error.message:"";
      this.set({phase:this.prepared?"ready":"error",error:/GitHub|SHA-256|更新/.test(message)?message:
        this.prepared?"无法启动更新程序，请稍后重试。":"连接失败，请检查网络、代理或磁盘空间后重试。"});
    }).then(()=>this.status()).finally(()=>{this.active=undefined;});
    return this.active;
  }
  private async perform(action:UpdateAction):Promise<void> {
    if(this.closed)return;
    if(action==="check" && !this.prepared) {
      const channel=this.state.channel;
      this.set({phase:"checking",error:undefined});
      const found=await this.deps.check(channel);
      if(this.closed)return;
      if(channel!==this.state.channel)return this.perform("check");
      this.release=found;
      this.set({phase:found?"available":"latest",version:found?.version,bytes:found?.[this.deps.kind].bytes,
        notes:found?.notes,checkedAt:Date.now(),progress:undefined});
    } else if(action==="download" && this.release && !this.prepared) {
      this.controller=new AbortController();
      const signal=this.controller.signal;
      this.set({phase:"downloading",error:undefined,progress:0});
      try {
        const prepared=await this.deps.prepare(this.release,fraction=>{
          const progress=Math.min(99,Math.floor(100*fraction));
          if(progress!==this.state.progress && !signal.aborted)this.set({progress});
        },signal);
        if(signal.aborted||this.closed){await prepared.discard();this.set({phase:"available",progress:undefined});return;}
        this.prepared=prepared;
        this.set({phase:"ready",progress:100});
      }catch(error) {
        if(!signal.aborted)throw error;
        this.set({phase:"available",progress:undefined});
      }finally{this.controller=undefined;}
    } else if(action==="cancel" && this.prepared) {
      await this.prepared.discard();
      this.prepared=undefined;
      this.set({phase:"available",progress:undefined,error:undefined});
    } else if(action==="install" && this.prepared) {
      this.set({phase:"installing",error:undefined});
      if(!await this.prepared.install())this.set({phase:"ready"});
    }
  }
  dispose() {
    this.closed=true;
    this.controller?.abort();
    if(this.prepared && this.state.phase!=="installing")void this.prepared.discard().catch(()=>undefined);
  }
}
