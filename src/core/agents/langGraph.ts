import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import type { AgentPath, AgentPlan, GraphOptions, Operation, Outcome, Route, Stage } from "./agentGraph";

type Node = "prepare" | "model" | "tool" | "advance" | "finish" | "done";
const control = Annotation.Root({
  path: Annotation<AgentPath | "route">(),
  index: Annotation<number>(),
  turn: Annotation<number>(),
  next: Annotation<Node>(),
});
type State = typeof control.State;
interface Session extends GraphOptions {
  route: Route;
  plan?: AgentPlan;
  stage?: Stage;
  operation?: Operation;
}
const scope = Annotation.Root({ session: Annotation<Session>() });

function node(name:string, run:(session:Session,state:State)=>Promise<Partial<State>>) {
  return async (state:State, runtime:{ context?:typeof scope.State }) => {
    const session=runtime.context!.session;
    session.signal?.throwIfAborted();
    session.onNode?.(name,state.index,state.turn);
    try {
      return await run(session,state);
    } catch (error) {
      session.signal?.throwIfAborted();
      if (!session.plan?.failed || (name!=="model" && name!=="tool")) throw error;
      return outcome(await session.plan.failed(error,state.index));
    }
  };
}
function outcome(status:Outcome): Partial<State> {
  return {next:status==="again" ? "model" : status==="next" ? "advance" : "done"};
}
const choose = (s:State)=>s.next;

// Only control fields traverse edges. A prepared operation is consumed once,
// never retried by the runtime. Failed writes can only be retried by the user.
const graph = new StateGraph(control,scope)
  .addNode("route",node("route",async session=>{
    const plan=await session.route();
    if(!plan)return {next:"done"};
    session.plan=plan;
    const index=plan.first??0;
    return {path:plan.path,index,next:index<plan.stages?"prepare":"finish"};
  }))
  .addNode("prepare",node("prepare",async (session,{index})=>{
    const stage=await session.plan!.prepare(index);
    if(stage==="stop" || stage==="skip")return {next:stage==="stop"?"done":"advance"};
    session.stage=stage;
    session.operation="execute" in stage?stage.execute:undefined;
    return {turn:0,next:session.operation?"tool":"model"};
  }))
  .addNode("model",node("model",async (session,{turn})=>{
    if (!session.stage || !("decide" in session.stage)) throw Error("当前步骤没有模型。");
    if (turn>=session.plan!.maxTurns) throw Error("本轮工具步骤已达上限，已有结果已保存。请继续提问。");
    const decision=await session.stage.decide(turn);
    if(typeof decision!=="function")return {turn:turn+1,...outcome(decision)};
    session.operation=decision;
    return {turn:turn+1,next:"tool"};
  }))
  .addNode("tool",node("tool",async session=>{
    const run=session.operation;
    session.operation=undefined;
    if(!run)throw Error("没有可执行的工具指令。");
    return outcome(await run());
  }))
  .addNode("advance",node("advance",async (session,{index})=>{
    session.stage=undefined;
    return {index:index+1,turn:0,next:index+1<session.plan!.stages?"prepare":"finish"};
  }))
  .addNode("finish",node("finish",async session=>{
    await session.plan!.finish?.();
    return {next:"done"};
  }))
  .addEdge(START,"route")
  .addConditionalEdges("route",choose,{prepare:"prepare",finish:"finish",done:END})
  .addConditionalEdges("prepare",choose,{model:"model",tool:"tool",advance:"advance",done:END})
  .addConditionalEdges("model",choose,{model:"model",tool:"tool",advance:"advance",done:END})
  .addConditionalEdges("tool",choose,{model:"model",advance:"advance",done:END})
  .addConditionalEdges("advance",choose,{prepare:"prepare",finish:"finish"})
  .addEdge("finish",END)
  .compile();

export async function dispatch(route:Route, options:GraphOptions) {
  const session:Session={...options,route};
  await graph.invoke({path:"route",index:0,turn:0}, {
    context:{session}, recursionLimit:1024, runName:"illuminate",
  });
}
