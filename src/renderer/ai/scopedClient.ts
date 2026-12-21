import type { IlluminateAPI } from "../../shared/ipc";

type AIClient = IlluminateAPI["ai"];
interface RequestOwner {
  client: AIClient;
  cancelling: boolean;
}
interface Coordinator {
  clients: Map<string, AIClient>;
  active?: RequestOwner;
}
const coordinators = new WeakMap<AIClient, Coordinator>();
const originalClients = new WeakMap<AIClient, AIClient>();

/** One backend request at a time; one workspace cannot stop another workspace's request. */
export function scopedAIClient(
  api: AIClient | undefined,
  scope: string,
): AIClient | undefined {
  if (!api) return undefined;
  const backend = originalClients.get(api) ?? api;
  let coordinator = coordinators.get(backend);
  if (!coordinator) {
    coordinator = { clients: new Map() };
    coordinators.set(backend, coordinator);
  }
  const existing = coordinator.clients.get(scope);
  if (existing) return existing;
  const state = coordinator;
  const client: AIClient = {
    async generate(system, messages, maxTokens, onProgress, responseFormat, scopeID, onUsage) {
      if (state.active)
        throw new Error(
          "另一个分析任务正在使用模型，请完成或停止该任务后重试。",
        );
      const request: RequestOwner = { client, cancelling: false };
      state.active = request;
      try {
        return await backend.generate(system, messages, maxTokens, onProgress ? (progress) => {
          if (state.active === request && !request.cancelling) onProgress(progress);
        } : undefined, responseFormat,scopeID,onUsage);
      } finally {
        if (state.active === request && !request.cancelling)
          state.active = undefined;
      }
    },
    async cancel() {
      const request = state.active;
      if (!request || request.client !== client) return;
      if (request.cancelling) return;
      request.cancelling = true;
      try {
        await backend.cancel();
      } finally {
        if (state.active === request) state.active = undefined;
      }
    },
  };
  state.clients.set(scope, client);
  originalClients.set(client, backend);
  return client;
}
