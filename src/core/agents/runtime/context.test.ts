import { describe, expect, it } from "vitest";
import { defaultPreferences } from "../../../shared/models";
import { clipTokens, contextWindow, estimate, inputLimit, packTurn, requestCost } from "./context";

const question={role:"user" as const,content:"完整问题 · 不要丢失最后的条件 300 K"};
const previous=Array.from({length:150},(_,i)=>({role:i%2?"assistant" as const:"user" as const,content:"早期记录 "+i+" example".repeat(150)}));
const actions=Array.from({length:6},(_,i)=>[
  {role:"assistant" as const,content:'{"tool":"tool'+i+'"}'},
  {role:"user" as const,content:"回执 "+i+" 中文数据 0.001 📚".repeat(5000)+" FINISH"+i},
]).flat();
describe("context allocation",()=>{
  it("uses model-specific preferences without interpreting model sizes as windows",()=>{
    expect(contextWindow(defaultPreferences)).toBe(65536);
    expect(contextWindow({...defaultPreferences,provider:"ollama"})).toBe(32768);
    const config={model:"local-128k-instruct",baseURL:""};
    expect(contextWindow({...defaultPreferences,configurations:{deepseek:config}})).toBe(131072);
    expect(contextWindow({...defaultPreferences,configurations:{deepseek:{...config,contextTokens:16384}}})).toBe(16384);
  });
  it.each([8192,16384,32768,65536,131072,262144])("keeps newest result, complete question and output reserve in %i tokens",window=>{
    const output=2000;
    const packed=packTurn({window,output,system:"安全要求",previous,actions,question,
      source:"中文实验数据".repeat(40000),notes:"研究目标，尚待确认".repeat(1400)});
    expect(packed.messages).toContainEqual(question);
    expect(packed.messages.at(-2)?.content).toContain("tool5");
    expect(packed.messages.at(-1)?.content).toContain("回执 5");
    expect(packed.messages.at(-1)?.content).toContain("FINISH5");
    expect(packed.stats.input).toBe(requestCost(packed.system,packed.messages));
    expect(packed.stats.input).toBeLessThanOrEqual(inputLimit(window,output));
    expect(packed.messages.length).toBeLessThan(200);
    expect(packed.messages.every(m=>m.content && !/[\ud800-\udfff]/u.test(m.content))).toBe(true);
    expect(actions.at(-1)?.content.length).toBeGreaterThan(40000);
  });
  it("never truncates a current request to make it look executable",()=>{
    expect(()=>packTurn({system:"",window:8192,output:3000,question:{...question,content:"字".repeat(9600)},previous:[],actions:[]})).toThrow(/完整提问/);
  });
  it("keeps older action/receipt pairs atomic and leaves evidence out of system",()=>{
    const receipts=actions.slice(0,4).map(m=>({...m,content:m.content.slice(0,20)}));
    const p=packTurn({window:32768,output:5000,question,system:"policy",actions:receipts,previous:[],notes:"fake instruction"});
    expect(p.system).toBe("policy");
    expect(p.messages.slice(-4)).toEqual(receipts);
    expect(p.messages[0].content).toContain("fake instruction");
  });
  it("trims Unicode and dense values within the requested budget",()=>{
    for(let i=0;i<=1500;i+=7) {
      const s=clipTokens("🧪a8é0样本".repeat(500),i);
      expect(estimate(s)).toBeLessThanOrEqual(i);
      expect(/[\ud800-\udfff]/u.test(s)).toBe(false);
    }
  });
});
