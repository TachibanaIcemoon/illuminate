import { FUDAN_UIS_LOGIN, FUDAN_WEBVPN } from "../../shared/literature/fudan";

// A portal is an entry point, never permission to fill a password at that host.
// Keep the existing federated UIS binding. Other providers use the page picker.
export const portalChoices = [
  {id:"fudan", title:"复旦大学 · 统一认证（UIS）",portal:FUDAN_WEBVPN,login:FUDAN_UIS_LOGIN},
  {id:"carsi", title:"CARSI 高校统一认证",portal:"https://ds.carsi.edu.cn/",login:""},
  ...[
    ["pku","北京大学","www.lib.pku.edu.cn"],
    ["tsinghua","清华大学","lib.tsinghua.edu.cn"],
    ["sjtu","上海交通大学","www.lib.sjtu.edu.cn"],
    ["zju","浙江大学","libweb.zju.edu.cn"],
    ["ustc","中国科学技术大学","lib.ustc.edu.cn"],
    ["nju","南京大学","lib.nju.edu.cn"],
    ["whu","武汉大学","www.lib.whu.edu.cn"],
    ["hust","华中科技大学","lib.hust.edu.cn"],
    ["sysu","中山大学","library.sysu.edu.cn"],
    ["xjtu","西安交通大学","www.lib.xjtu.edu.cn"],
    ["hit","哈尔滨工业大学","lib.hit.edu.cn"],
  ].map(([id,name,host])=>({id,title:name+" · 图书馆",portal:"https://"+host+"/",login:""})),
];
