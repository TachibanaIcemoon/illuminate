// The WebVPN landing page has two independent providers. Use the link
// published under 统一认证, not the local account form at /login.
export const FUDAN_WEBVPN = "https://webvpn.fudan.edu.cn/";
export const FUDAN_CAS_ENTRY = "https://webvpn.fudan.edu.cn/login?cas_login=true";
export const FUDAN_UIS_LOGIN = "https://id.fudan.edu.cn/authserver/login";

export function isFudanWebVPN(address:string):boolean {
  try {return new URL(address).hostname.replace(/\.$/,"")==="webvpn.fudan.edu.cn";}
  catch {return false;}
}

/** Use the federated entry for interactive sign-in only. Quick jump must
 * still load the portal home after authentication. */
export function campusLoginAddress(portal:string):string {
  return isFudanWebVPN(portal)?FUDAN_CAS_ENTRY:portal;
}

export function needsUISBinding(portal:string,loginPage:string):boolean {
  return isFudanWebVPN(loginPage) || (isFudanWebVPN(portal) && loginPage!==FUDAN_UIS_LOGIN);
}

export function isFudanAuthPage(address:URL):boolean {
  return isFudanWebVPN(address.href) && /^\/login\/?$/i.test(address.pathname) ||
    address.origin+address.pathname===FUDAN_UIS_LOGIN;
}
