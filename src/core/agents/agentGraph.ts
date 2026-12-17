/** The graph owns scheduling. Application adapters own validated tool calls,
 * UI updates and durable checkpoints. No library data or API handles go into
 * graph state or a remote checkpointer. Each invocation has a private context. */
export type AgentPath = "chat" | "workspace" | "research" | "experiment";
export type Outcome = "next" | "again" | "stop";
export type Operation = () => Promise<Outcome>;
export type Decision = Outcome | Operation;
export type Stage = { decide(turn:number): Promise<Decision> } | { execute: Operation };
export interface AgentPlan {
  path: AgentPath;
  stages: number;
  first?: number;
  maxTurns: number;
  prepare(index:number): Stage | "skip" | "stop" | Promise<Stage | "skip" | "stop">;
  failed?(error:unknown, index:number): Promise<"next" | "stop">;
  finish?(): Promise<void>;
}
export type Route = () => AgentPlan | void | Promise<AgentPlan | void>;
/** Direct actions (e.g. a bound plot or OCR) skip inference, not the tool boundary. */
export function directTask(work:()=>Promise<void>):AgentPlan {
  return {
    path:"chat", stages:1, maxTurns:1,
    prepare:()=>({execute:async()=>{ await work(); return "next"; }}),
  };
}

export interface GraphOptions {
  signal?: AbortSignal;
  onNode?(name:string, stage:number, turn:number): void;
}

export async function runAgentGraph(route:Route, options:GraphOptions = {}):Promise<void> {
  options.signal?.throwIfAborted();
  const { dispatch } = await import("./langGraph");
  await dispatch(route,options);
}
