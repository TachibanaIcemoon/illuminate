import { isAbsolute, relative, resolve, sep } from "node:path";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class InputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputValidationError";
  }
}

export function assertSafeId(value: unknown, label = "ID"): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new InputValidationError(`${label} 格式无效。`);
  }
  return value;
}

export function resolveWithinRoot(root: string, ...segments: string[]): string {
  const normalizedRoot = resolve(root);
  const candidate = resolve(normalizedRoot, ...segments);
  const relativePath = relative(normalizedRoot, candidate);
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new InputValidationError("请求的文件路径超出 illuminate 数据目录。 ");
  }
  return candidate;
}
