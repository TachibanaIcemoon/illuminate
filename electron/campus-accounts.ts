import { randomUUID } from "node:crypto";
import { lstat, readFile, unlink } from "node:fs/promises";
import type { CampusAccountInfo, CampusAccountInput } from "../src/shared/literature/types.js";
import { atomicWriteFile } from "./atomic-file.js";
import { checkedProfile, schoolUrl } from "./campus-download.js";
import { FUDAN_UIS_LOGIN, FUDAN_WEBVPN, isFudanWebVPN, needsUISBinding } from "../src/shared/literature/fudan.js";
import { resolveWithinRoot } from "./validation.js";

export interface AccountCipher {
  available(): Promise<boolean>;
  encrypt(value: string): Promise<Buffer>;
  decrypt(bytes: Buffer): Promise<string>;
}

const context="illuminate.school.v1";
const unavailable="Windows 加密存储不可用，未保存学校账号。仍可手动登录。";
const unreadable="无法解密已保存的学校账号。请在原 Windows 用户下重试，或清除后重新保存。";
interface Entry extends CampusAccountInput {
  context: typeof context;
  enabled: boolean;
  id: string;
}

/** Compare the actual top-level address, never the title or a redirect parameter. */
export function pageAddress(value:string) {
  const url=schoolUrl(value);
  return url.origin+url.pathname;
}

// Read v0.17.0 records without rewriting them or granting their old
// permission to a different site.
function parseEntry(input: CampusAccountInput): CampusAccountInput {
  if(!input || typeof input!=="object" || typeof input.submit!=="boolean" ||
    typeof input.username!=="string" || !input.username.trim() || input.username.length>180 ||
    typeof input.password!=="string" || !input.password || input.password.length>1024 ||
    /[\u0000-\u001f\u007f]/.test(input.username+input.password))throw Error("请输入有效的学校账号和密码。");
  const url=schoolUrl(input.loginPage);
  if(url.search || url.hash || url.href.length>750 || /;|%3b|\/(?:ticket|session|token|oauth|saml)\//i.test(url.pathname))
    throw Error("请填写登录页的固定地址，不要包含跳转参数、登录票据或验证码。");
  return {profile:checkedProfile(input.profile),loginPage:pageAddress(url.href),
    username:input.username.trim(),password:input.password,submit:input.submit};
}

export function accountInput(input: CampusAccountInput): CampusAccountInput {
  const valid=parseEntry(input);
  if(needsUISBinding(valid.profile.portal,valid.loginPage))
    throw Error("复旦 WebVPN 请使用左侧统一认证，账号只能绑定至复旦 UIS 登录页。");
  return valid;
}

/** The renderer can write or erase this entry. Its only read surface is a masked summary. */
export class CampusAccounts {
  readonly path:string;
  private current?:CampusAccountInfo;
  private generation?:string;
  private error?:string;
  private ready=false;
  private serial=Promise.resolve();

  constructor(root:string, private readonly cipher:AccountCipher) {
    this.path=resolveWithinRoot(root,"school-account.v1.bin");
  }

  private publish(entry?:Entry) {
    this.generation=entry?.id;
    const pending=entry && needsUISBinding(entry.profile.portal,entry.loginPage);
    this.current=entry?{
      loginPage:entry.loginPage,profile:entry.profile,enabled:entry.enabled,submit:!pending&&entry.submit,
      ...(pending?{requiresUISBinding:true}:{}),
      usernameHint:entry.username.length>4 ? "••••"+entry.username.slice(-2) : "••••",
    }:undefined;
    this.error=undefined;
  }

  status() {
    return {
      secureStorage:this.ready,
      ...(this.current?{account:{...this.current,profile:{...this.current.profile}}}:{}),
      ...(this.error?{accountIssue:this.error}:{}),
    };
  }

  get activeID() { return this.current?.enabled&&!this.current.requiresUISBinding?this.generation:undefined; }

  private async exists() {
    const info=await lstat(this.path).catch(err=>{
      if(err?.code==="ENOENT")return undefined;
      throw Error(unreadable);
    });
    if(info && (!info.isFile() || info.isSymbolicLink() || info.nlink!==1 || info.size>64*1024))
      throw Error(unreadable);
    return !!info;
  }

  private async load():Promise<Entry> {
    try{
      if(!this.ready||!(await this.exists()))throw Error(unreadable);
      const parsed=JSON.parse(await this.cipher.decrypt(await readFile(this.path))) as Entry;
      if(parsed.context!==context || typeof parsed.id!=="string" || !/^[a-f0-9-]{36}$/.test(parsed.id) ||
        typeof parsed.enabled!=="boolean")throw Error(unreadable);
      return {...parseEntry(parsed),enabled:parsed.enabled,id:parsed.id,context};
    }catch{throw Error(unreadable);}
  }

  async initialize() {
    try{
      this.ready=await this.cipher.available();
      if(await this.exists())this.publish(await this.load());
    }catch{this.error=unreadable;}
  }

  private change(write:()=>Promise<void>) {
    const operation=this.serial.then(write);
    this.serial=operation.catch(()=>undefined);
    return operation;
  }

  private async persist(entry:Entry) {
    if(!this.ready || !(await this.cipher.available().catch(()=>false)))throw Error(unavailable);
    try {
      const protectedData=await this.cipher.encrypt(JSON.stringify(entry));
      if(!protectedData.length)throw Error(unavailable);
      await atomicWriteFile(this.path,protectedData,{beforeCommit:async()=>{await this.exists();}});
    }catch{throw Error("无法加密或保存学校账号，请检查 Windows 用户和存储权限。");}
    this.publish(entry);
  }

  save(input:CampusAccountInput) {
    return this.change(async()=>{
      const valid=accountInput(input);
      await this.persist({...valid,enabled:true,id:randomUUID(),context});
    });
  }

  enable(enabled:boolean) {
    return this.change(async()=>{
      if(typeof enabled!=="boolean")throw Error("账号选项无效。");
      const entry=await this.load();
      await this.persist({...entry,enabled,id:randomUUID()});
    });
  }

  // Deliberately no caller-supplied destination, credentials or submit flag.
  // A rebind only affects local storage. Login requires a separate action.
  bindFudanUIS() {
    return this.change(async()=>{
      const entry=await this.load();
      if(!this.current?.requiresUISBinding || this.generation!==entry.id ||
         !isFudanWebVPN(entry.profile.portal) || !isFudanWebVPN(entry.loginPage))
        throw Error("请重新选择统一认证并在设置中填写账号。");
      await this.persist({...entry,id:randomUUID(),loginPage:FUDAN_UIS_LOGIN,submit:false,
        profile:{...entry.profile,portal:FUDAN_WEBVPN}});
    });
  }

  forget() {
    return this.change(async()=>{
      try{
        const info=await lstat(this.path);
        if(!info.isFile()||info.isSymbolicLink())throw Error();
        await unlink(this.path);
      }catch(error){if((error as NodeJS.ErrnoException)?.code!=="ENOENT")throw Error("未能清除账号，请检查文件权限。");}
      this.publish(undefined);
    });
  }

  /** Only a validated, still-current sign-in attempt may request the values. */
  async forSignIn(id:string, location:string) {
    await this.serial;
    if(!id || id!==this.activeID || !this.current || isFudanWebVPN(location) ||
      pageAddress(location)!==this.current.loginPage)return;
    const entry=await this.load();
    if(id!==this.activeID || id!==entry.id || !entry.enabled || needsUISBinding(entry.profile.portal,entry.loginPage) ||
       pageAddress(location)!==entry.loginPage)return;
    return {username:entry.username,password:entry.password,submit:entry.submit,loginPage:entry.loginPage};
  }
}
