import { Annotation, END, START, StateGraph } from "@langchain/langgraph/web";
import type { AgentPlan, GraphOptions, Operation, Outcome, Route, Stage } from "./agentGraph";
import type { Node, Terminal } from "./runtime/events";
import type { Run } from "./runtime/kernel";

// LangGraph owns routing. Stage, turn and limits come from the event projection,
// never from a separate counter in a React component or in the graph state.
type Next = Exclude<Node, "route"> | "done";
const control = Annotation.Root({ next: Annotation<Next>() });
interface Session {
  route: Route;
  run: Run;
  options: GraphOptions;
  plan?: AgentPlan;
  stage?: Stage;
  operation?: Operation;
  terminal?: Terminal;
}
const scope = Annotation.Root({ session: Annotation<Session>() });
function node(name: Node, action: (session: Session) => Promise<Next>) {
  return async (_state: typeof control.State, runtime: { context?: typeof scope.State }) => {
    const s = runtime.context!.session;
    const { run } = s;
    run.check();
    const { turn, index } = run.state;
    s.options.onNode?.(name, index, turn);
    run.emit({ type: "node", node: name });
    run.check();
    try {
      const next = await action(s);
      run.check();
      return { next };
    } catch (error) {
      run.check();
      if (!s.plan?.failed || (name !== "model" && name !== "tool")) throw error;
      run.emit({ type: "recover" });
      run.check();
      const decision = await s.plan.failed(error, index);
      if (decision === "stop") s.terminal = "failed";
      return { next: outcome(s, decision) };
    }
  };
}
function outcome(s: Session, status: Outcome): Next {
  if (status === "stop") {
    s.terminal ??= "paused";
    return "done";
  }
  if (status === "again") return "model";
  if (status === "next") return "advance";
  throw Error("步骤返回了未知的调度指令。");
}
const choose = (state: typeof control.State) => state.next;
const graph = new StateGraph(control, scope)
  .addNode(
    "route",
    node("route", async (s) => {
      const plan = await s.route(s.run);
      if (!plan) return "done";
      const first = plan.first ?? 0;
      s.plan = plan;
      s.run.emit({
        type: "plan",
        path: plan.path === "chat" && s.options.path === "workspace" ? "workspace" : plan.path,
        stages: plan.stages,
        first,
        limit: plan.maxTurns,
      });
      return first < plan.stages ? "prepare" : "finish";
    }),
  )
  .addNode(
    "prepare",
    node("prepare", async (s) => {
      const stage = await s.plan!.prepare(s.run.state.index);
      if (stage === "stop") return outcome(s, "stop");
      if (stage === "skip") {
        s.run.emit({ type: "skip" });
        return "advance";
      }
      s.stage = stage;
      s.operation = "execute" in stage ? stage.execute : undefined;
      return s.operation ? "tool" : "model";
    }),
  )
  .addNode(
    "model",
    node("model", async (s) => {
      if (!s.stage || !("decide" in s.stage)) throw Error("当前步骤没有模型。");
      const { turn, limit } = s.run.state;
      if (turn >= limit) throw Error("本轮工具步骤已达上限，已有结果已保存。请继续提问。");
      s.run.emit({ type: "decision" });
      await s.run.checkpoint();
      s.run.check();
      const decision = await s.stage.decide(turn);
      if (typeof decision !== "function") return outcome(s, decision);
      s.operation = decision;
      return "tool";
    }),
  )
  .addNode(
    "tool",
    node("tool", async (s) => {
      // Consume first, then persist the execution boundary and check cancellation
      // again. Neither a failed tool nor a replay can re-dispatch the closure.
      const work = s.operation;
      s.operation = undefined;
      if (!work) throw Error("没有可执行的工具指令。");
      await s.run.checkpoint();
      s.run.check();
      return outcome(s, await work());
    }),
  )
  .addNode(
    "advance",
    node("advance", async (s) => {
      s.stage = undefined;
      s.operation = undefined;
      await s.run.checkpoint();
      return s.run.state.index < s.run.state.stages ? "prepare" : "finish";
    }),
  )
  .addNode(
    "finish",
    node("finish", async (s) => {
      await s.plan!.finish?.();
      return "done";
    }),
  )
  .addEdge(START, "route")
  .addConditionalEdges("route", choose, { prepare: "prepare", finish: "finish", done: END })
  .addConditionalEdges("prepare", choose, { model: "model", tool: "tool", advance: "advance", done: END })
  .addConditionalEdges("model", choose, { model: "model", tool: "tool", advance: "advance", done: END })
  .addConditionalEdges("tool", choose, { model: "model", advance: "advance", done: END })
  .addConditionalEdges("advance", choose, { prepare: "prepare", finish: "finish" })
  .addEdge("finish", END)
  .compile();

export async function dispatch(run: Run, route: Route, options: GraphOptions) {
  const session: Session = { run, route, options };
  await graph.invoke({ next: "done" }, { context: { session }, recursionLimit: 1024, runName: "illuminate" });
  return session.terminal;
}
