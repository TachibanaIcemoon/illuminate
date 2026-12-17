import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CampusAccounts, accountInput, pageAddress, type AccountCipher } from "./campus-accounts.js";
import type { CampusAccountInput } from "../src/shared/literature/types.js";
import { campusLoginAddress, FUDAN_UIS_LOGIN, FUDAN_WEBVPN, isFudanAuthPage } from "../src/shared/literature/fudan.js";

const folders:string[]=[];
afterEach(async()=>{
  for(const dir of folders.splice(0)) {
    if(dirname(dir)!==process.cwd() || !dir.startsWith(join(process.cwd(),".illuminate-account-")))throw Error("Bad temporary directory");
    await rm(dir,{recursive:true,force:true,maxRetries:4});
  }
});

const entry:CampusAccountInput={
  username:"test-only-019", password:" leading+符号 and trailing ", loginPage:"https://auth.example.edu/identity/login",
  submit:true,profile:{portal:"https://library.example.edu/"}
};
async function setup() {
  const folder=await mkdtemp(join(process.cwd(),".illuminate-account-"));
  folders.push(folder);
  const memory=new Map<string,string>();
  const cipher:AccountCipher={
    available:vi.fn(async()=>true),
    encrypt:vi.fn(async value=>{const id=randomUUID();memory.set(id,value);return Buffer.from(id);}),
    decrypt:vi.fn(async data=>{const value=memory.get(data.toString());if(!value)throw Error("Decryption failed");return value;}),
  };
  const accounts=new CampusAccounts(folder,cipher);
  await accounts.initialize();
  return {folder,cipher,accounts};
}

describe("campus account boundary",()=>{
  it("uses the published left CAS link only for interactive WebVPN sign-in",()=>{
    const cas="https://webvpn.fudan.edu.cn/login?cas_login=true";
    for(const path of ["","login","login/"])expect(campusLoginAddress(FUDAN_WEBVPN+path)).toBe(cas);
    expect(campusLoginAddress("https://webvpn.fudan.edu.cn.example.org/")).toBe("https://webvpn.fudan.edu.cn.example.org/");
    expect(campusLoginAddress("https://ds.carsi.edu.cn/")).toBe("https://ds.carsi.edu.cn/");
    expect(isFudanAuthPage(new URL(cas))).toBe(true);
    expect(isFudanAuthPage(new URL(FUDAN_UIS_LOGIN+"?service=webvpn"))).toBe(true);
    expect(isFudanAuthPage(new URL(FUDAN_WEBVPN+"portal"))).toBe(false);
    const profile={portal:FUDAN_WEBVPN,quickJump:true};
    expect(accountInput({...entry,profile,loginPage:FUDAN_UIS_LOGIN}).profile).toEqual(profile);
    for(const loginPage of [FUDAN_WEBVPN+"login",FUDAN_WEBVPN+"login/",FUDAN_WEBVPN,
      "https://id.fudan.edu.cn.other.example/authserver/login",FUDAN_UIS_LOGIN+"/different"]) {
      expect(()=>accountInput({...entry,profile,loginPage})).toThrow(/统一认证/);
    }
    expect(()=>accountInput({...entry,loginPage:FUDAN_WEBVPN+"login"})).toThrow(/统一认证/);
  });

  it.each([true,false])("quarantines old local logins until a user-approved rebind, enabled=%s",async enabled=>{
    const {accounts,cipher,folder}=await setup();
    const old={...entry,id:randomUUID(),enabled,context:"illuminate.school.v1",
      profile:{portal:FUDAN_WEBVPN,quickJump:true},loginPage:FUDAN_WEBVPN+"login"};
    const bytes=await cipher.encrypt(JSON.stringify(old));
    await writeFile(accounts.path,bytes);
    await accounts.initialize();
    expect(accounts.status().account).toMatchObject({enabled,requiresUISBinding:true,submit:false});
    expect(accounts.activeID).toBeUndefined();
    expect(await accounts.forSignIn(old.id,old.loginPage)).toBeUndefined();
    expect(await accounts.forSignIn(old.id,FUDAN_UIS_LOGIN)).toBeUndefined();
    expect(await readFile(accounts.path)).toEqual(bytes);
    await accounts.bindFudanUIS();
    const reopened=new CampusAccounts(folder,cipher);
    await reopened.initialize();
    expect(reopened.status().account).toMatchObject({enabled,submit:false,loginPage:FUDAN_UIS_LOGIN,profile:old.profile});
    await expect(reopened.bindFudanUIS()).rejects.toThrow();
    if(!enabled){expect(reopened.activeID).toBeUndefined();await reopened.enable(true);}
    expect(reopened.activeID).not.toBe(old.id);
    expect(await reopened.forSignIn(old.id,FUDAN_UIS_LOGIN)).toBeUndefined();
    expect(await reopened.forSignIn(reopened.activeID!,old.loginPage)).toBeUndefined();
    expect(await reopened.forSignIn(reopened.activeID!,FUDAN_UIS_LOGIN+"?service=webvpn"))
      .toMatchObject({username:entry.username,password:entry.password,submit:false});
    expect(JSON.stringify(reopened.status())).not.toContain(entry.username);
  });
  it("cannot rebind an unrelated account to UIS",async()=>{
    const {accounts}=await setup();
    await accounts.save(entry);
    await expect(accounts.bindFudanUIS()).rejects.toThrow();
    expect(accounts.status().account?.loginPage).toBe(entry.loginPage);
  });

  it("separates the encrypted entry from public settings and never exposes the username or password",async()=>{
    const {accounts,folder,cipher}=await setup();
    await accounts.save(entry);
    expect(accounts.status().account).toMatchObject({enabled:true,usernameHint:"••••19",submit:true});
    const restored=new CampusAccounts(folder,cipher);
    await restored.initialize();
    expect(restored.status()).toEqual(accounts.status());
    const data=await readFile(restored.path,"utf8");
    for(const secret of [entry.username,entry.password.trim()]){
      expect(data).not.toContain(secret);
      expect(JSON.stringify(restored.status())).not.toContain(secret);
    }
    expect((await restored.forSignIn(restored.activeID!,entry.loginPage+"?service=resource"))?.password).toBe(entry.password);
  });

  it("only supplies values for the original HTTPS scheme, host, port and path of the active account",async()=>{
    const {accounts,cipher}=await setup();
    await accounts.save(entry);
    const generation=accounts.activeID!;
    for(const url of [
      "https://auth.example.edu/identity/login/other","https://auth.example.edu:9443/identity/login",
      "https://other.example.edu/identity/login","https://example.edu/?next="+entry.loginPage,
      "https://auth.example.edu.other.test/identity/login",
    ])expect(await accounts.forSignIn(generation,url)).toBeUndefined();
    expect(cipher.decrypt).not.toHaveBeenCalled();
    expect(pageAddress(entry.loginPage+"?ticket=x#step1")).toBe(entry.loginPage);
    expect(()=>pageAddress("http://auth.example.edu/identity/login")).toThrow();
    await accounts.enable(false);
    expect(await accounts.forSignIn(generation,entry.loginPage)).toBeUndefined();
    await accounts.enable(true);
    expect(accounts.activeID).not.toBe(generation);
    await accounts.save({...entry,password:"replacement",submit:false});
    expect(await accounts.forSignIn(generation,entry.loginPage)).toBeUndefined();
    expect(await accounts.forSignIn(accounts.activeID!,entry.loginPage)).toMatchObject({submit:false,password:"replacement"});
  });

  it("fails closed without system encryption and does not echo encryption errors",async()=>{
    const {accounts,folder,cipher}=await setup();
    vi.mocked(cipher.available).mockResolvedValueOnce(false);
    await expect(accounts.save(entry)).rejects.toThrow("不可用");
    expect(await readdir(folder)).toEqual([]);
    await accounts.save(entry);
    const previous=await readFile(accounts.path);
    vi.mocked(cipher.encrypt).mockRejectedValueOnce(Error(entry.password));
    await expect(accounts.save(entry)).rejects.toThrow("无法加密");
    expect(await readFile(accounts.path)).toEqual(previous);
    await accounts.forget();
    expect(await readdir(folder)).toEqual([]);
  });

  it("leaves a damaged vault intact and allows explicit deletion",async()=>{
    const {accounts,folder,cipher}=await setup();
    await writeFile(accounts.path,"broken");
    const restored=new CampusAccounts(folder,cipher);
    await restored.initialize();
    expect(restored.status().account).toBeUndefined();
    expect(restored.status().accountIssue).toMatch(/解密/);
    expect(await readFile(accounts.path,"utf8")).toBe("broken");
    await restored.forget();
    expect(restored.status().accountIssue).toBeUndefined();
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([
    {username:"  "},{password:""},{password:"invalid\nline"},{submit:1},
    {loginPage:"http://auth.example.edu/login"},{loginPage:"https://user@auth.example.edu/login"},
    {loginPage:entry.loginPage+"?ticket=single-use"},{loginPage:entry.loginPage+"#pass"},
    {loginPage:entry.loginPage+";jsessionid=one"},{loginPage:"https://127.0.0.1/login"},
    {profile:{portal:"file:///C:/login"}},{profile:{portal:entry.profile.portal,resolver:"https://example.edu/?key=x&url={url}"}},
  ])("rejects an invalid session profile or input #%#",patch=>{
    expect(()=>accountInput({...entry,...patch} as CampusAccountInput)).toThrow();
  });
});
