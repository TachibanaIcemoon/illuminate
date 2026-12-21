import { agentKernel, type AgentKernel, type Execution, type RunOptions } from "./runtime/kernel";
import type { AgentPath } from "./runtime/events";
export type { AgentPath } from "./runtime/events";
export type { Execution } from "./runtime/kernel";
/** The graph owns scheduling. Application adapters own validated tool calls,
 * UI updates and durable checkpoints. No library data or API handles go into
 * graph state or a remote checkpointer. Each invocation has a private context. */
/** Decision budgets count turns including the final answer. Tool bodies and
 * service retries have independent bounds in their own execution contexts. */
export const turnLimits = Object.freeze({
  chat: 7,
  workspace: 7,
  research: 3,
  background: 1,
  experiment: 1,
} satisfies Record<AgentPath, number>);
export type Outcome = "next" | "again" | "stop";
export type Operation = () => Promise<Outcome>;
export type Decision = Outcome | Operation;
export type Stage = { decide(turn: number): Promise<Decision> } | { execute: Operation };
export interface AgentPlan {
  path: AgentPath;
  stages: number;
  first?: number;
  maxTurns: number;
  prepare(index: number): Stage | "skip" | "stop" | Promise<Stage | "skip" | "stop">;
  failed?(error: unknown, index: number): Promise<"next" | "stop">;
  finish?(): Promise<void>;
}
export type Route = (execution: Execution) => AgentPlan | void | Promise<AgentPlan | void>;
/** Direct actions (e.g. a bound plot or OCR) skip inference, not the tool boundary. */
export function directTask(work: () => Promise<void>): AgentPlan {
  return {
    path: "chat",
    stages: 1,
    maxTurns: 1,
    prepare: () => ({
      execute: async () => {
        await work();
        return "next";
      },
    }),
  };
}

export interface GraphOptions extends RunOptions {
  kernel?: AgentKernel;
  onNode?(name: string, stage: number, turn: number): void;
}

export function runAgentGraph(route: Route, options: GraphOptions = {}): Promise<void> {
  return (options.kernel ?? agentKernel).start(options, async (run) => {
    const { dispatch } = await import("./langGraph");
    run.check();
    return dispatch(run, route, options);
  });
}
