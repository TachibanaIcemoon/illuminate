// Dedicated sandbox. This preload only receives a canonical DOI address
// after navigation to the account owner's configured school portal.
import {ipcRenderer} from "electron";

if(process.isMainFrame && process.contextIsolated) {
  const visible=(el:HTMLElement)=>el.getClientRects().length>0 && el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const label=(text:string)=>{
    const items=Array.from(document.querySelectorAll<HTMLElement>('button,[role="button"],a,div,span,li')).filter(el=>
      el.childElementCount<4 && visible(el)&&el.innerText?.trim().replace(/\s+/g,"")===text&&
      !el.matches(':disabled,[aria-disabled="true"]'));
    const matches=items.filter(el=>!items.some(other=>el!==other&&el.contains(other)));
    return matches.length===1?matches[0]:undefined;
  };
  ipcRenderer.once("campus-portal:open",(_e,nonce:string,origin:string,url:string)=>{
    const send=(step:"jump"|"missing"|"login")=>ipcRenderer.send("campus-portal:state",nonce,step);
    if(location.protocol!=="https:" || location.origin!==origin || !/^https:\/\/doi\.org\/10\.\d{4,9}\//.test(url))return;
    let shown=false,tries=0;
    const locate=()=>{
      if(location.origin!==origin)return;
      if(Array.from(document.querySelectorAll<HTMLInputElement>('input[type=password],[autocomplete="one-time-code"]')).some(visible))
        return send("login");
      if(++tries>25)return send("missing");
      const jump=label("立即跳转");
      if(!jump){
        const toggle=label("快速跳转");
        if(toggle&&!shown){shown=true;toggle.click();}
        setTimeout(locate,200);return;
      }
      // Only an unambiguous address field near the portal's own jump button.
      let area=jump.parentElement,field:HTMLInputElement|undefined;
      for(let i=0;i<6&&area&&area!==document.body;i++,area=area?.parentElement??null){
        const inputs=Array.from(area.querySelectorAll<HTMLInputElement>("input"))
          .filter(el=>visible(el)&&["text","url","search"].includes(el.type)&&!el.disabled&&!el.readOnly);
        if(inputs.length===1){field=inputs[0];break;}
        if(inputs.length>1)return send("missing");
      }
      if(!area||!field||field.value||field.autocomplete==="username")return send("missing");
      const selector=Array.from(area.querySelectorAll("select")).find(el=>visible(el)&&
        Array.from(el.options).some(v=>/^https(:\/\/)?$/i.test(v.text.trim())));
      let target=url;
      if(selector){
        const https=Array.from(selector.options).find(opt=>/^https(:\/\/)?$/i.test(opt.text.trim()));
        if(!https||https.disabled)return send("missing");
        selector.value=https.value;selector.dispatchEvent(new Event("change",{bubbles:true}));
        target=url.slice(8);
      }else if(/https?:\/\//i.test(area.innerText)){
        if(!/https:\/\//i.test(area.innerText)||/http:\/\//i.test(area.innerText))return send("missing");
        target=url.slice(8);
      }
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(field,target);
      field.dispatchEvent(new Event("input",{bubbles:true}));
      field.dispatchEvent(new Event("change",{bubbles:true}));
      send("jump");
      setTimeout(()=>{
        if(field?.value!==target||!field.isConnected||!jump.isConnected||!visible(jump)||location.origin!==origin)return send("missing");
        jump.click();
      },60);
    };
    locate();
  });
}
