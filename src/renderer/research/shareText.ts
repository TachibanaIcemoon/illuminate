import {anonymizeText} from "../../shared/anonymize";

// Local reports are assembled from explicit fields. This is a second pass for
// copied paths, identifiers and credentials inside those fields, even if blind review is off.
export function shareText(value:string){
  const text=value.replace(/\r\n?/g,"\n").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\u200b-\u200f\u202a-\u202e\ufeff]/gu,"");
  return anonymizeText(text
    .replace(/https?:\/\/(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s?#<>]+)(?:[?#][^\s<>]+)?/gi,"$1")
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,"〔凭据已隐藏〕")
    .replace(/(?:\b(?:https?|file|sftp|ftp|ssh):\/\/|\\\\[^\\\s]+\\)[^\s<>\n]+/gi,"〔链接已隐藏〕")
    .replace(/[a-z]:[\\/][^，。；|\n<>]*/gi,"〔路径已隐藏〕")
    .replace(/(^|[\s("'“‘：:=])(?:~?\/(?:[^/\s]+\/)+|\/(?:Users|home|mnt|var|tmp|root|etc|Volumes|private|opt|srv)\/)[^，。；|\n<>]*/gim,"$1〔路径已隐藏〕")
    .replace(/(?:\b(?:authorization|pass(?:word|wd)|user(?:name)?|account|login|cookie|secret|[\w.-]*api[_ -]?key|(?:access[_ -]?|refresh[_ -]?)?token)\b|(?:账号|帐号|学号|工号|用户名|姓名|口令|密码|密钥|访问令牌|验证码|手机号|电话|凭据|邮箱|身份证号|身份证号码))["' \t]*[:：=为是 \t]+[^\n]*/gi,"〔身份或凭据已隐藏〕")
    .replace(/(?:bearer\s+|sk-|github[_]pat[_]|gh[pousr]_|xox[baprs]-)[a-z0-9.+/_=-]{5,}/gi,"〔凭据已隐藏〕")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g,"〔凭据已隐藏〕")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,"〔邮箱已隐藏〕")
    .replace(/(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g,"〔电话已隐藏〕")
    .replace(/\bwxid[_][a-z0-9_]+/gi,"〔账号已隐藏〕"));
}

/** A value pasted into the lab notebook must not become a formula on export. */
export function safeCsv(rows:string[][]){
  const cell=(raw:string)=>{
    const value=shareText(raw);
    const guard=/^\s*[=+@-]/.test(value)&&!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value.trim());
    return '"'+(guard?"'":"")+value.replaceAll('"','""')+'"';
  };
  return "\uFEFF"+rows.map(row=>row.map(cell).join(",")).join("\r\n");
}
