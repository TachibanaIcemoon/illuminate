import type {
  SkillContext,
  SkillExecutionRecord,
  SkillResult,
} from "../interfaces/types";
import {
  type SkillExecutionControlToken,
  SkillLifecycleTracker,
  createSkillProvenance,
  mergeSkillProvenance,
  skillLifecycle,
} from "../lifecycle/SkillLifecycle";
import { SkillRegistry, skillRegistry } from "../registry/SkillRegistry";
import {
  SkillPayloadValidationError,
  validateSkillContext,
  validateStructuredPayload,
} from "../schemas/skillSchemas";

export class SkillNotFoundError extends Error {
  readonly skillId: string;

  constructor(skillId: string) {
    super(`Skill "${skillId}" is not registered in SkillRegistry.`);
    this.name = "SkillNotFoundError";
    this.skillId = skillId;
  }
}

export class SkillPermissionError extends Error {
  readonly callerId: string;
  readonly targetSkillId: string;

  constructor(
    callerId: string,
    targetSkillId: string,
    allowedCallers: readonly string[],
  ) {
    super(
      `Caller "${callerId}" is not permitted to invoke skill "${targetSkillId}". Allowed callers: [${allowedCallers.join(", ")}].`,
    );
    this.name = "SkillPermissionError";
    this.callerId = callerId;
    this.targetSkillId = targetSkillId;
  }
}

export class SkillMissingExecutorError extends Error {
  readonly skillId: string;

  constructor(skillId: string) {
    super(`Skill "${skillId}" has no registered runtime executor.`);
    this.name = "SkillMissingExecutorError";
    this.skillId = skillId;
  }
}

export interface SkillExecuteOptions {
  /** Optional external pause/resume/cancel lifecycle control token. */
  controlToken?: SkillExecutionControlToken;
}

/**
 * Unified Skill Runtime enforcing:
 * 1. `canInvoke(callerId, skillId)` permission checks (`callableBy`),
 * 2. Strict structured JSON input & output validation (raw natural-language
 *    string concatenation payloads are rejected with `SkillPayloadValidationError`),
 * 3. Automatic provenance attachment & deduplication,
 * 4. Full execution lifecycle history (`SkillLifecycleTracker`).
 */
export class SkillRuntime {
  readonly registry: SkillRegistry;
  readonly lifecycle: SkillLifecycleTracker;

  constructor(
    registry: SkillRegistry = skillRegistry,
    lifecycle: SkillLifecycleTracker = skillLifecycle,
  ) {
    this.registry = registry;
    this.lifecycle = lifecycle;
  }

  async execute<T = unknown>(
    skillId: string,
    action: string,
    payload: Record<string, unknown>,
    context: SkillContext,
    options?: SkillExecuteOptions,
  ): Promise<SkillResult<T>> {
    const normalizedSkillId = skillId.trim();
    const normalizedAction = action.trim();
    if (!normalizedAction) {
      throw new SkillPayloadValidationError(
        `[Skill:${normalizedSkillId || "unknown"}] Action name must be a non-empty string.`,
        "input",
        normalizedSkillId,
      );
    }

    const validatedContext = validateSkillContext(context);
    const callerId = validatedContext.callerId ?? "user";

    const manifest = this.registry.get(normalizedSkillId);
    if (!manifest) {
      throw new SkillNotFoundError(normalizedSkillId);
    }

    // Strictly validate structured JSON payload BEFORE executing (rejects raw NL strings!)
    const validatedInput = validateStructuredPayload(payload, {
      direction: "input",
      skillId: manifest.id,
      descriptor: manifest.inputSchema,
    });

    if (!this.registry.canInvoke(callerId, manifest.id)) {
      const { record } = this.lifecycle.createExecution({
        skillId: manifest.id,
        action: normalizedAction,
        payload: validatedInput,
        context: { ...validatedContext, callerId },
      });
      const permissionErr = new SkillPermissionError(
        callerId,
        manifest.id,
        manifest.callableBy,
      );
      this.lifecycle.markFailed(record.executionId, permissionErr.message);
      throw permissionErr;
    }

    const executor = this.registry.getExecutor(manifest.id);
    if (!executor) {
      throw new SkillMissingExecutorError(manifest.id);
    }

    const { record, token } = this.lifecycle.createExecution({
      skillId: manifest.id,
      action: normalizedAction,
      payload: validatedInput,
      context: { ...validatedContext, callerId },
    });

    const activeToken = options?.controlToken ?? token;
    const startPerf = performance.now();
    const startedAt = new Date().toISOString();
    this.lifecycle.markRunning(
      record.executionId,
      `Executing ${manifest.id}.${normalizedAction}`,
    );

    const runtimeProvenance = createSkillProvenance({
      sourceType: "skill",
      sourceId: `${manifest.id}:${normalizedAction}`,
      label: `${manifest.name} · ${normalizedAction}`,
      timestamp: startedAt,
      engine: manifest.id,
      version: manifest.version,
      note: `Invoked by ${callerId} in project ${validatedContext.projectId}`,
    });

    try {
      await activeToken.waitIfPaused();
      activeToken.throwIfCancelled();

      const rawResult = await executor(normalizedAction, validatedInput, {
        ...validatedContext,
        callerId,
      });

      await activeToken.waitIfPaused();
      activeToken.throwIfCancelled();

      const finishedAt = new Date().toISOString();
      const durationMs = Math.max(
        0,
        typeof rawResult?.durationMs === "number" && rawResult.durationMs > 0
          ? rawResult.durationMs
          : Math.round(performance.now() - startPerf),
      );

      // Enforce structured JSON output (never raw NL string concatenation!)
      if (rawResult.success) {
        validateStructuredPayload(rawResult.data, {
          direction: "output",
          skillId: manifest.id,
          descriptor: manifest.outputSchema,
        });
      } else if (typeof rawResult.data === "string") {
        throw new SkillPayloadValidationError(
          `[Skill:${manifest.id} output] Raw string data output is prohibited; return a structured JSON object even on failure.`,
          "output",
          manifest.id,
        );
      }

      const mergedProvenance = mergeSkillProvenance(rawResult.provenance, [
        runtimeProvenance,
      ]);

      const normalizedStatus =
        rawResult.status ?? (rawResult.success ? "completed" : "failed");

      const finalResult: SkillResult<T> = {
        success: rawResult.success,
        skillId: manifest.id,
        action: normalizedAction,
        status: normalizedStatus,
        data: rawResult.data as T,
        summary: rawResult.summary,
        ...(rawResult.warnings?.length ? { warnings: rawResult.warnings } : {}),
        ...(rawResult.errors?.length ? { errors: rawResult.errors } : {}),
        provenance: mergedProvenance,
        startedAt: rawResult.startedAt || startedAt,
        finishedAt: rawResult.finishedAt || finishedAt,
        durationMs,
      };

      if (normalizedStatus === "waiting_approval") {
        this.lifecycle.appendProvenance(record.executionId, mergedProvenance);
        this.lifecycle.markWaitingApproval(
          record.executionId,
          finalResult.summary,
        );
      } else if (normalizedStatus === "paused") {
        this.lifecycle.appendProvenance(record.executionId, mergedProvenance);
        this.lifecycle.pause(record.executionId, finalResult.summary);
      } else if (finalResult.success) {
        this.lifecycle.markCompleted(
          record.executionId,
          finalResult.summary,
          mergedProvenance,
          finalResult.warnings,
          durationMs,
        );
      } else {
        this.lifecycle.markFailed(
          record.executionId,
          finalResult.errors?.length
            ? finalResult.errors
            : [finalResult.summary || "Skill execution returned success=false."],
          mergedProvenance,
          durationMs,
        );
      }

      return finalResult;
    } catch (error) {
      const durationMs = Math.max(
        0,
        Math.round(performance.now() - startPerf),
      );
      const message = error instanceof Error ? error.message : String(error);
      this.lifecycle.markFailed(
        record.executionId,
        [message],
        [runtimeProvenance],
        durationMs,
      );
      throw error;
    }
  }

  getExecutionHistory(projectId?: string): SkillExecutionRecord[] {
    return this.lifecycle.listRecords(
      projectId ? { projectId } : undefined,
    );
  }
}

export const skillRuntime = new SkillRuntime(skillRegistry, skillLifecycle);
