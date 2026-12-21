import {memo,useId} from "react";

/** Decorative contours are outside the log and never intercept native selection or drops. */
export const ConversationLight=memo(function ConversationLight(){
  const id=useId();
  const line="url(#"+id+"-line)";
  const veil="url(#"+id+"-veil)";
  return <svg aria-hidden="true" focusable="false" className="conversation-light" viewBox="0 0 1200 800" preserveAspectRatio="none">
    <defs>
      <linearGradient id={id+"-line"} x1="0%" x2="100%" y1="0%" y2="0%">
        <stop offset="0%" stopColor="#3a91ff" stopOpacity=".08"/>
        <stop offset="28%" stopColor="#3b91fe" stopOpacity=".7"/>
        <stop offset="64%" stopColor="#18b5e9"/>
        <stop offset="100%" stopColor="#4385ee" stopOpacity=".3"/>
      </linearGradient>
      <linearGradient id={id+"-veil"} x1="0%" x2="52%" y1="0%" y2="91%">
        <stop stopColor="#4d91ff" stopOpacity=".17"/>
        <stop offset="56%" stopColor="#63d7ff" stopOpacity=".19"/>
        <stop offset="100%" stopColor="#e3f8ff" stopOpacity="0"/>
      </linearGradient>
    </defs>
    <g className="conversation-light-low">
      <path d="M 264 827 C 627 462, 816 948, 1128 526 S 1343 740, 1384 832 L 264 850Z" fill={veil}/>
      {Array.from({length:11},(_,i)=><path key={i}
        d={"M 270 "+(825+i*5)+" C 650 "+(430+i*20)+", "+(800+i*11)+" "+(955-i*12)+", 1130 "+(528+i*14)+" S 1360 705 1410 880"}
        stroke={line} strokeWidth={i===0?1.6:.8} opacity={i===0 ? .83 : .48-i*.035} fill="none"/>)}
    </g>
    <g className="conversation-light-high">
      <path d="M -64 379 C 101 332, 56 129, 331 124 S 611 30, 729 -85 L -60 -120Z" fill={veil}/>
      {Array.from({length:8},(_,i)=><path key={i}
        d={"M -64 "+(376-i*13)+" C "+(101-i*5)+" "+(332-i*17)+", "+(56+i*12)+" "+(129+i*6)+", 331 "+(124-i*10)+" S 611 30 729 -85"}
        stroke={line} strokeWidth={i===0?1.55:.8} opacity={i===0 ? .76 : .44-i*.04} fill="none"/>)}
    </g>
  </svg>;
});
