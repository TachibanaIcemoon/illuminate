import { z } from "zod";
import type {
  SkillContext,
  SkillManifest,
  SkillProvenance,
  SkillResult,
  SkillSchemaDescriptor,
} from "../interfaces/types";

export class SkillPayloadValidationError extends Error {
  readonly direction: "input" | "output";
  readonly skillId?: string;

  constructor(
    message: string,
    direction: "input" | "output" = "input",
    skillId?: string,
  ) {
    super(message);
    this.name = "SkillPayloadValidationError";
    this.direction = direction;
    this.skillId = skillId;
  }
}

export const skillCategorySchema = z.enum([
  "explore",
  "data",
  "experiment-subskill",
  "utility",
]);

export const skillStatusSchema = z.enum(["ready", "beta", "development"]);

export const skillExecutionStatusSchema = z.enum([
  "pending",
  "running",
  "waiting_approval",
  "paused",
  "completed",
  "failed",
]);

export const skillSchemaPropertySchema = z.object({
  type: z.string().min(1),
  description: z.string().optional(),
  enum: z.array(z.string()).readonly().optional(),
});

export const skillSchemaDescriptorSchema: z.ZodType<SkillSchemaDescriptor> = z.object({
  type: z.literal("object"),
  title: z.string().optional(),
  description: z.string().optional(),
  required: z.array(z.string().min(1)).readonly().optional(),
  properties: z.record(z.string(), skillSchemaPropertySchema).optional(),
});

export const skillMenuItemSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  zhLabel: z.string().min(1).optional(),
  route: z.string().min(1).startsWith("/"),
  icon: z.string().min(1).optional(),
  description: z.string().optional(),
  subskillId: z.string().min(1).optional(),
  badge: z.string().optional(),
});

export const skillHiddenAliasSchema = z.object({
  alias: z.string().min(1),
  targetSubpage: z.string().min(1).optional(),
  note: z.string().optional(),
});

export const skillManifestSchema: z.ZodType<SkillManifest> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  zhName: z.string().min(1).optional(),
  description: z.string().min(1),
  category: skillCategorySchema,
  route: z.string().min(1).startsWith("/"),
  workspace: z.string().min(1),
  defaultSubpage: z.string().min(1).optional(),
  icon: z.string().min(1),
  version: z.string().min(1),
  status: skillStatusSchema,
  commands: z.array(z.string().min(2).startsWith("/")).min(1).readonly(),
  hiddenAliases: z.array(skillHiddenAliasSchema).readonly().optional(),
  children: z.array(skillMenuItemSchema).readonly(),
  capabilities: z.array(z.string().min(1)).readonly(),
  callableBy: z.array(z.string().min(1)).min(1).readonly(),
  dependencies: z.array(z.string().min(1)).readonly().optional(),
  quickPrompts: z.array(z.string().min(1)).readonly().optional(),
  inputSchema: skillSchemaDescriptorSchema.optional(),
  outputSchema: skillSchemaDescriptorSchema.optional(),
});

export const skillContextSchema: z.ZodType<SkillContext> = z.object({
  projectId: z.string().min(1),
  taskId: z.string().min(1).optional(),
  experimentId: z.string().min(1).optional(),
  campaignId: z.string().min(1).optional(),
  sampleId: z.string().min(1).optional(),
  userId: z.string().min(1).optional(),
  sourceIds: z.array(z.string().min(1)).optional(),
  callerId: z.string().min(1).optional(),
});

export const skillProvenanceSchema: z.ZodType<SkillProvenance> = z.object({
  sourceType: z.enum([
    "skill",
    "instrument-file",
    "literature-doi",
    "experiment-record",
    "doe-matrix",
    "spectrum-quant",
    "tlc-image",
    "bo-engine",
    "user-edit",
  ]),
  sourceId: z.string().min(1),
  label: z.string().min(1),
  timestamp: z.string().min(1),
  engine: z.string().optional(),
  version: z.string().optional(),
  note: z.string().optional(),
});

function isPlainJsonObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertDeepJsonSerializable(
  value: unknown,
  path: string,
  visited: Set<object>,
): void {
  if (value === null || value === undefined) {
    return;
  }
  const valueType = typeof value;
  if (valueType === "string" || valueType === "boolean") {
    return;
  }
  if (valueType === "number") {
    if (!Number.isFinite(value as number)) {
      throw new SkillPayloadValidationError(
        `Non-finite number (${String(value)}) is not valid JSON at "${path}".`,
      );
    }
    return;
  }
  if (
    valueType === "function" ||
    valueType === "symbol" ||
    valueType === "bigint"
  ) {
    throw new SkillPayloadValidationError(
      `Unsupported non-JSON value of type "${valueType}" at "${path}".`,
    );
  }
  if (Array.isArray(value)) {
    if (visited.has(value)) {
      throw new SkillPayloadValidationError(
        `Circular reference detected in JSON payload at "${path}".`,
      );
    }
    visited.add(value);
    for (let i = 0; i < value.length; i += 1) {
      assertDeepJsonSerializable(value[i], `${path}[${i}]`, visited);
    }
    visited.delete(value);
    return;
  }
  if (!isPlainJsonObject(value)) {
    throw new SkillPayloadValidationError(
      `Non-plain object instance is not permitted in structured JSON payload at "${path}".`,
    );
  }
  if (visited.has(value)) {
    throw new SkillPayloadValidationError(
      `Circular reference detected in JSON payload at "${path}".`,
    );
  }
  visited.add(value);
  for (const [key, entry] of Object.entries(value)) {
    assertDeepJsonSerializable(entry, path ? `${path}.${key}` : key, visited);
  }
  visited.delete(value);
}

/**
 * Keys explicitly forbidden as unstructured natural-language agent-to-agent
 * prompt concatenation dumps when undeclared by `SkillSchemaDescriptor`.
 */
const PROHIBITED_RAW_CONCAT_KEYS = new Set([
  "__rawPrompt",
  "rawPromptConcatenation",
  "promptConcatenation",
  "rawAgentTranscript",
  "concatenatedConversation",
]);

function matchesDescriptorType(value: unknown, expectedType: string): boolean {
  switch (expectedType) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainJsonObject(value);
    case "any":
    case "unknown":
      return true;
    default:
      if (expectedType.includes("|")) {
        return expectedType
          .split("|")
          .map((item) => item.trim())
          .some((part) => matchesDescriptorType(value, part));
      }
      return true;
  }
}

export const structuredJsonPayloadSchema = z
  .custom<Record<string, unknown>>(
    (value) => isPlainJsonObject(value),
    "Skill payload must be a structured plain JSON object (raw natural-language strings, primitives, and arrays are prohibited).",
  )
  .superRefine((value, ctx) => {
    try {
      assertDeepJsonSerializable(value, "$", new Set<object>());
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message:
          error instanceof Error
            ? error.message
            : "Payload is not valid structured JSON.",
      });
    }
  });

export const skillResultSchema: z.ZodType<SkillResult<unknown>> = z.object({
  success: z.boolean(),
  skillId: z.string().min(1),
  action: z.string().min(1),
  status: skillExecutionStatusSchema,
  data: z.unknown(),
  summary: z.string(),
  warnings: z.array(z.string()).optional(),
  errors: z.array(z.string()).optional(),
  provenance: z.array(skillProvenanceSchema),
  startedAt: z.string().min(1),
  finishedAt: z.string().min(1),
  durationMs: z.number().nonnegative(),
});

export function createSkillResultSchema<TData extends z.ZodTypeAny>(
  dataSchema: TData,
) {
  return z.object({
    success: z.boolean(),
    skillId: z.string().min(1),
    action: z.string().min(1),
    status: skillExecutionStatusSchema,
    data: dataSchema,
    summary: z.string(),
    warnings: z.array(z.string()).optional(),
    errors: z.array(z.string()).optional(),
    provenance: z.array(skillProvenanceSchema),
    startedAt: z.string().min(1),
    finishedAt: z.string().min(1),
    durationMs: z.number().nonnegative(),
  });
}

/**
 * Validates that an input or output payload is a structured JSON object
 * (never a raw natural-language string or prompt concatenation dump) and
 * conforms to the optional `SkillSchemaDescriptor`.
 */
export function validateStructuredPayload(
  payload: unknown,
  options: {
    direction?: "input" | "output";
    skillId?: string;
    descriptor?: SkillSchemaDescriptor;
  } = {},
): Record<string, unknown> {
  const direction = options.direction ?? "input";
  const prefix = options.skillId
    ? `[Skill:${options.skillId} ${direction}]`
    : `[Skill ${direction}]`;

  if (typeof payload === "string") {
    throw new SkillPayloadValidationError(
      `${prefix} Raw natural-language string payloads are strictly prohibited; pass a structured JSON object.`,
      direction,
      options.skillId,
    );
  }

  if (!isPlainJsonObject(payload)) {
    const actualType =
      payload === null
        ? "null"
        : Array.isArray(payload)
          ? "array"
          : typeof payload;
    throw new SkillPayloadValidationError(
      `${prefix} Expected a structured plain JSON object, received ${actualType}.`,
      direction,
      options.skillId,
    );
  }

  try {
    assertDeepJsonSerializable(payload, "$", new Set<object>());
  } catch (error) {
    throw new SkillPayloadValidationError(
      `${prefix} ${error instanceof Error ? error.message : String(error)}`,
      direction,
      options.skillId,
    );
  }

  const declaredProps = options.descriptor?.properties ?? {};
  for (const key of Object.keys(payload)) {
    if (PROHIBITED_RAW_CONCAT_KEYS.has(key) && !(key in declaredProps)) {
      throw new SkillPayloadValidationError(
        `${prefix} Unstructured prompt-concatenation field "${key}" is prohibited; exchange typed domain fields instead.`,
        direction,
        options.skillId,
      );
    }
  }

  if (options.descriptor) {
    for (const requiredKey of options.descriptor.required ?? []) {
      if (
        !(requiredKey in payload) ||
        payload[requiredKey] === undefined ||
        payload[requiredKey] === null
      ) {
        throw new SkillPayloadValidationError(
          `${prefix} Missing required JSON field "${requiredKey}".`,
          direction,
          options.skillId,
        );
      }
    }

    if (options.descriptor.properties) {
      for (const [propKey, propSpec] of Object.entries(
        options.descriptor.properties,
      )) {
        const value = payload[propKey];
        if (value === undefined) continue;
        if (!matchesDescriptorType(value, propSpec.type)) {
          throw new SkillPayloadValidationError(
            `${prefix} Field "${propKey}" expected type "${propSpec.type}", received "${Array.isArray(value) ? "array" : typeof value}".`,
            direction,
            options.skillId,
          );
        }
        if (
          propSpec.enum &&
          typeof value === "string" &&
          !propSpec.enum.includes(value)
        ) {
          throw new SkillPayloadValidationError(
            `${prefix} Field "${propKey}" value "${value}" must be one of [${propSpec.enum.join(", ")}].`,
            direction,
            options.skillId,
          );
        }
      }
    }
  }

  return payload;
}

export function validateSkillManifest(manifest: unknown): SkillManifest {
  return skillManifestSchema.parse(manifest);
}

export function validateSkillContext(context: unknown): SkillContext {
  return skillContextSchema.parse(context);
}
