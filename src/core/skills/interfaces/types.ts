export * from "../../../shared/unified-skills/types";

import type {
  SkillContext,
  SkillExecutionStatus,
  SkillManifest,
  SkillProvenance,
  SkillResult,
} from "../../../shared/unified-skills/types";

/**
 * Structured skill executor signature.
 *
 * Executors MUST accept and return structured JSON objects — never raw
 * natural-language string-concatenated agent transcripts.
 */
export type SkillExecutorFn<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
> = (
  action: string,
  payload: TPayload,
  context: SkillContext,
) => Promise<SkillResult<TResult>> | SkillResult<TResult>;

export interface RegisteredSkillEntry {
  readonly manifest: SkillManifest;
  readonly registeredAt: string;
  readonly order: number;
  executor?: SkillExecutorFn<Record<string, unknown>, unknown>;
}

export interface ResolvedSkillRoute {
  readonly skill: SkillManifest;
  readonly skillId: string;
  readonly workspace: string;
  readonly canonicalRoute: string;
  readonly subpageId?: string;
  readonly matchedBy:
    | "id"
    | "route"
    | "command"
    | "subpage"
    | "workspace"
    | "hidden-alias";
  readonly matchedAlias?: string;
  readonly isLegacyRedirect: boolean;
}

export interface SkillNavigationGroups {
  readonly explore: SkillManifest[];
  readonly data: SkillManifest[];
}

export interface SkillDependencyValidationIssue {
  readonly skillId: string;
  readonly missingDependencyId: string;
  readonly reason: "missing" | "self-dependency";
  readonly message: string;
}

export interface SkillDependencyValidationResult {
  readonly valid: boolean;
  readonly checkedSkillCount: number;
  readonly issues: readonly SkillDependencyValidationIssue[];
}

export interface SkillExecutionTransition {
  readonly from: SkillExecutionStatus | "init";
  readonly to: SkillExecutionStatus;
  readonly timestamp: string;
  readonly note?: string;
}

export interface SkillExecutionRecord {
  readonly executionId: string;
  readonly skillId: string;
  readonly action: string;
  readonly callerId: string;
  readonly projectId: string;
  readonly taskId?: string;
  readonly experimentId?: string;
  readonly campaignId?: string;
  readonly sampleId?: string;
  status: SkillExecutionStatus;
  readonly createdAt: string;
  startedAt?: string;
  updatedAt: string;
  pausedAt?: string;
  waitingApprovalAt?: string;
  finishedAt?: string;
  durationMs?: number;
  readonly inputPayload: Record<string, unknown>;
  outputSummary?: string;
  warnings: string[];
  errors: string[];
  provenance: SkillProvenance[];
  transitions: SkillExecutionTransition[];
}
