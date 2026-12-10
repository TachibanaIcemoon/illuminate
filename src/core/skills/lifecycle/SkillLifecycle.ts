import type {
  SkillContext,
  SkillExecutionRecord,
  SkillExecutionStatus,
  SkillProvenance,
} from "../interfaces/types";

export class SkillExecutionCancelledError extends Error {
  readonly executionId: string;
  readonly reason: string;

  constructor(executionId: string, reason = "Skill execution cancelled.") {
    super(reason);
    this.name = "SkillExecutionCancelledError";
    this.executionId = executionId;
    this.reason = reason;
  }
}

export interface CreateSkillProvenanceParams {
  sourceType?: SkillProvenance["sourceType"];
  sourceId: string;
  label: string;
  timestamp?: string;
  engine?: string;
  version?: string;
  note?: string;
}

export function createSkillProvenance(
  params: CreateSkillProvenanceParams,
): SkillProvenance {
  return {
    sourceType: params.sourceType ?? "skill",
    sourceId: params.sourceId,
    label: params.label,
    timestamp: params.timestamp ?? new Date().toISOString(),
    ...(params.engine ? { engine: params.engine } : {}),
    ...(params.version ? { version: params.version } : {}),
    ...(params.note ? { note: params.note } : {}),
  };
}

export function mergeSkillProvenance(
  existing: readonly SkillProvenance[] | undefined,
  additions: readonly SkillProvenance[] | undefined,
): SkillProvenance[] {
  const merged: SkillProvenance[] = [];
  const seen = new Set<string>();

  for (const item of [...(existing ?? []), ...(additions ?? [])]) {
    const key = `${item.sourceType}::${item.sourceId}::${item.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

export type SkillTokenListener = (
  status: SkillExecutionStatus,
  note?: string,
) => void;

/**
 * Cooperative pause / resume / approval / cancellation control token
 * attached to each skill lifecycle execution record.
 */
export class SkillExecutionControlToken {
  readonly executionId: string;
  private currentStatus: SkillExecutionStatus;
  private cancelled = false;
  private cancelReason?: string;
  private abortController = new AbortController();
  private resumeWaiters: Array<{
    resolve: () => void;
    reject: (reason: unknown) => void;
  }> = [];
  private listeners = new Set<SkillTokenListener>();

  constructor(
    executionId: string,
    initialStatus: SkillExecutionStatus = "pending",
  ) {
    this.executionId = executionId;
    this.currentStatus = initialStatus;
  }

  get status(): SkillExecutionStatus {
    return this.currentStatus;
  }

  get isPaused(): boolean {
    return (
      this.currentStatus === "paused" ||
      this.currentStatus === "waiting_approval"
    );
  }

  get isWaitingApproval(): boolean {
    return this.currentStatus === "waiting_approval";
  }

  get isCancelled(): boolean {
    return this.cancelled;
  }

  get cancellationReason(): string | undefined {
    return this.cancelReason;
  }

  get signal(): AbortSignal {
    return this.abortController.signal;
  }

  onChange(listener: SkillTokenListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(status: SkillExecutionStatus, note?: string): void {
    this.currentStatus = status;
    for (const listener of this.listeners) {
      listener(status, note);
    }
  }

  markRunning(note?: string): void {
    if (this.cancelled) return;
    this.emit("running", note);
    this.flushWaiters();
  }

  pause(note?: string): void {
    if (
      this.cancelled ||
      this.currentStatus === "completed" ||
      this.currentStatus === "failed"
    ) {
      return;
    }
    this.emit("paused", note);
  }

  requestApproval(note?: string): void {
    if (
      this.cancelled ||
      this.currentStatus === "completed" ||
      this.currentStatus === "failed"
    ) {
      return;
    }
    this.emit("waiting_approval", note);
  }

  resume(note?: string): void {
    if (this.cancelled) return;
    if (
      this.currentStatus === "paused" ||
      this.currentStatus === "waiting_approval" ||
      this.currentStatus === "pending"
    ) {
      this.emit("running", note);
      this.flushWaiters();
    }
  }

  approve(note?: string): void {
    this.resume(note ?? "Approved");
  }

  cancel(reason = "Skill execution cancelled by user."): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.cancelReason = reason;
    this.emit("failed", reason);
    this.abortController.abort(reason);
    const error = new SkillExecutionCancelledError(this.executionId, reason);
    const waiters = this.resumeWaiters.splice(0);
    for (const waiter of waiters) {
      waiter.reject(error);
    }
  }

  markCompleted(note?: string): void {
    if (this.cancelled) return;
    this.emit("completed", note);
    this.flushWaiters();
  }

  markFailed(note?: string): void {
    this.emit("failed", note);
    this.flushWaiters();
  }

  throwIfCancelled(): void {
    if (this.cancelled) {
      throw new SkillExecutionCancelledError(
        this.executionId,
        this.cancelReason,
      );
    }
  }

  async waitIfPaused(): Promise<void> {
    this.throwIfCancelled();
    if (!this.isPaused) return;
    await new Promise<void>((resolve, reject) => {
      this.resumeWaiters.push({ resolve, reject });
    });
    this.throwIfCancelled();
  }

  private flushWaiters(): void {
    const waiters = this.resumeWaiters.splice(0);
    for (const waiter of waiters) {
      waiter.resolve();
    }
  }
}

export interface SkillExecutionFilter {
  skillId?: string;
  projectId?: string;
  taskId?: string;
  experimentId?: string;
  status?: SkillExecutionStatus;
}

export type SkillLifecycleListener = (record: SkillExecutionRecord) => void;

let executionCounter = 0;

function generateExecutionId(skillId: string): string {
  executionCounter += 1;
  return `exec-${skillId}-${Date.now()}-${executionCounter}`;
}

export class SkillLifecycleTracker {
  private readonly records = new Map<string, SkillExecutionRecord>();
  private readonly tokens = new Map<string, SkillExecutionControlToken>();
  private readonly listeners = new Set<SkillLifecycleListener>();
  private readonly maxRecords: number;

  constructor(maxRecords = 500) {
    this.maxRecords = maxRecords;
  }

  createExecution(params: {
    executionId?: string;
    skillId: string;
    action: string;
    payload: Record<string, unknown>;
    context: SkillContext;
    initialStatus?: SkillExecutionStatus;
    note?: string;
  }): { record: SkillExecutionRecord; token: SkillExecutionControlToken } {
    const now = new Date().toISOString();
    const executionId =
      params.executionId ?? generateExecutionId(params.skillId);
    const initialStatus = params.initialStatus ?? "pending";
    const record: SkillExecutionRecord = {
      executionId,
      skillId: params.skillId,
      action: params.action,
      callerId: params.context.callerId ?? "user",
      projectId: params.context.projectId,
      taskId: params.context.taskId,
      experimentId: params.context.experimentId,
      campaignId: params.context.campaignId,
      sampleId: params.context.sampleId,
      status: initialStatus,
      createdAt: now,
      startedAt: initialStatus === "running" ? now : undefined,
      updatedAt: now,
      inputPayload: structuredCloneSafe(params.payload),
      warnings: [],
      errors: [],
      provenance: [],
      transitions: [
        {
          from: "init",
          to: initialStatus,
          timestamp: now,
          ...(params.note ? { note: params.note } : {}),
        },
      ],
    };

    const token = new SkillExecutionControlToken(executionId, initialStatus);
    this.records.set(executionId, record);
    this.tokens.set(executionId, token);
    this.pruneOverflow();
    this.notify(record);
    return { record, token };
  }

  private transition(
    executionId: string,
    nextStatus: SkillExecutionStatus,
    note?: string,
  ): SkillExecutionRecord {
    const record = this.requireRecord(executionId);
    const now = new Date().toISOString();
    const prevStatus = record.status;
    record.status = nextStatus;
    record.updatedAt = now;

    if (nextStatus === "running" && !record.startedAt) {
      record.startedAt = now;
    }
    if (nextStatus === "paused") {
      record.pausedAt = now;
    }
    if (nextStatus === "waiting_approval") {
      record.waitingApprovalAt = now;
    }
    if (nextStatus === "completed" || nextStatus === "failed") {
      record.finishedAt = now;
      const startMs = Date.parse(record.startedAt ?? record.createdAt);
      const endMs = Date.parse(now);
      record.durationMs =
        Number.isFinite(startMs) && Number.isFinite(endMs)
          ? Math.max(0, endMs - startMs)
          : 0;
    }

    if (prevStatus !== nextStatus || note) {
      record.transitions.push({
        from: prevStatus,
        to: nextStatus,
        timestamp: now,
        ...(note ? { note } : {}),
      });
    }
    return record;
  }

  markRunning(executionId: string, note?: string): SkillExecutionRecord {
    const record = this.transition(executionId, "running", note);
    this.tokens.get(executionId)?.markRunning(note);
    this.notify(record);
    return record;
  }

  markWaitingApproval(
    executionId: string,
    note?: string,
  ): SkillExecutionRecord {
    const record = this.transition(executionId, "waiting_approval", note);
    this.tokens.get(executionId)?.requestApproval(note);
    this.notify(record);
    return record;
  }

  pause(executionId: string, note?: string): SkillExecutionRecord {
    const record = this.transition(executionId, "paused", note);
    this.tokens.get(executionId)?.pause(note);
    this.notify(record);
    return record;
  }

  resume(executionId: string, note?: string): SkillExecutionRecord {
    const record = this.transition(executionId, "running", note);
    this.tokens.get(executionId)?.resume(note);
    this.notify(record);
    return record;
  }

  cancel(
    executionId: string,
    reason = "Skill execution cancelled.",
  ): SkillExecutionRecord {
    const record = this.transition(executionId, "failed", reason);
    if (!record.errors.includes(reason)) {
      record.errors.push(reason);
    }
    this.tokens.get(executionId)?.cancel(reason);
    this.notify(record);
    return record;
  }

  markCompleted(
    executionId: string,
    summary: string,
    provenance?: readonly SkillProvenance[],
    warnings?: readonly string[],
    durationMsOverride?: number,
  ): SkillExecutionRecord {
    const record = this.transition(executionId, "completed", summary);
    record.outputSummary = summary;
    if (typeof durationMsOverride === "number" && durationMsOverride >= 0) {
      record.durationMs = durationMsOverride;
    }
    if (warnings?.length) {
      record.warnings = Array.from(new Set([...record.warnings, ...warnings]));
    }
    if (provenance?.length) {
      record.provenance = mergeSkillProvenance(record.provenance, provenance);
    }
    this.tokens.get(executionId)?.markCompleted(summary);
    this.notify(record);
    return record;
  }

  markFailed(
    executionId: string,
    errors: readonly string[] | string,
    provenance?: readonly SkillProvenance[],
    durationMsOverride?: number,
  ): SkillExecutionRecord {
    const errorList = typeof errors === "string" ? [errors] : [...errors];
    const record = this.transition(
      executionId,
      "failed",
      errorList[0] ?? "Skill execution failed.",
    );
    if (typeof durationMsOverride === "number" && durationMsOverride >= 0) {
      record.durationMs = durationMsOverride;
    }
    record.errors = Array.from(new Set([...record.errors, ...errorList]));
    if (provenance?.length) {
      record.provenance = mergeSkillProvenance(record.provenance, provenance);
    }
    this.tokens.get(executionId)?.markFailed(errorList[0]);
    this.notify(record);
    return record;
  }

  appendProvenance(
    executionId: string,
    provenance: SkillProvenance | readonly SkillProvenance[],
  ): SkillExecutionRecord {
    const record = this.requireRecord(executionId);
    const additions = Array.isArray(provenance)
      ? provenance
      : [provenance as SkillProvenance];
    record.provenance = mergeSkillProvenance(record.provenance, additions);
    record.updatedAt = new Date().toISOString();
    this.notify(record);
    return record;
  }

  getRecord(executionId: string): SkillExecutionRecord | undefined {
    return this.records.get(executionId);
  }

  getToken(executionId: string): SkillExecutionControlToken | undefined {
    return this.tokens.get(executionId);
  }

  listRecords(filter?: SkillExecutionFilter): SkillExecutionRecord[] {
    const all = Array.from(this.records.values());
    if (!filter) return all;
    return all.filter((record) => {
      if (filter.skillId && record.skillId !== filter.skillId) return false;
      if (filter.projectId && record.projectId !== filter.projectId) {
        return false;
      }
      if (filter.taskId && record.taskId !== filter.taskId) return false;
      if (filter.experimentId && record.experimentId !== filter.experimentId) {
        return false;
      }
      if (filter.status && record.status !== filter.status) return false;
      return true;
    });
  }

  subscribe(listener: SkillLifecycleListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.records.clear();
    this.tokens.clear();
  }

  private requireRecord(executionId: string): SkillExecutionRecord {
    const record = this.records.get(executionId);
    if (!record) {
      throw new Error(`Unknown skill execution record "${executionId}".`);
    }
    return record;
  }

  private pruneOverflow(): void {
    while (this.records.size > this.maxRecords) {
      const oldestKey = this.records.keys().next().value;
      if (!oldestKey) break;
      this.records.delete(oldestKey);
      this.tokens.delete(oldestKey);
    }
  }

  private notify(record: SkillExecutionRecord): void {
    for (const listener of this.listeners) {
      listener(record);
    }
  }
}

function structuredCloneSafe<T extends Record<string, unknown>>(payload: T): T {
  try {
    return JSON.parse(JSON.stringify(payload)) as T;
  } catch {
    return { ...payload };
  }
}

export const skillLifecycle = new SkillLifecycleTracker();
