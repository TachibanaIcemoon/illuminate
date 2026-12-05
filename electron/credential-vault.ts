import { readFile } from "node:fs/promises";
import type { Provider } from "../src/shared/models.js";
import { atomicWriteJson } from "./atomic-file.js";
import { resolveWithinRoot } from "./validation.js";

const providers: readonly Provider[] = ["openai", "claude", "deepseek", "ollama"];

export interface StringProtection {
  isAvailable(): boolean;
  encrypt(value: string): Uint8Array;
  decrypt(value: Uint8Array): string;
}

type CredentialFile = Partial<Record<Provider, string>>;

export class CredentialVault {
  readonly filePath: string;
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(
    root: string,
    private readonly protection: StringProtection,
  ) {
    this.filePath = resolveWithinRoot(root, "credentials.v1.json");
  }

  private validateProvider(provider: unknown): Provider {
    if (typeof provider !== "string" || !providers.includes(provider as Provider)) {
      throw new Error("AI 服务商无效。 ");
    }
    return provider as Provider;
  }

  private async readFile(): Promise<CredentialFile> {
    let text: string;
    try {
      text = await readFile(this.filePath, "utf8");
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return {};
      throw error;
    }
    let value: unknown;
    try {
      value = JSON.parse(text) as unknown;
    } catch {
      throw new Error("凭据文件损坏；原文件已保留。 ");
    }
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("凭据文件格式无效。 ");
    }
    const result: CredentialFile = {};
    for (const [key, encrypted] of Object.entries(value)) {
      const provider = this.validateProvider(key);
      if (typeof encrypted !== "string" || !isCanonicalBase64(encrypted)) {
        throw new Error("凭据文件格式无效。 ");
      }
      result[provider] = encrypted;
    }
    return result;
  }

  async read(providerValue: Provider): Promise<string> {
    const provider = this.validateProvider(providerValue);
    const encrypted = (await this.readFile())[provider];
    if (!encrypted) return "";
    if (!this.protection.isAvailable()) {
      throw new Error("Windows 安全存储当前不可用，无法读取 API Key。 ");
    }
    return this.protection.decrypt(Buffer.from(encrypted, "base64"));
  }

  async write(providerValue: Provider, value: string): Promise<void> {
    const provider = this.validateProvider(providerValue);
    if (typeof value !== "string" || value.length > 65_536) {
      throw new Error("API Key 格式无效。 ");
    }
    const normalized = value.trim();
    const operation = this.mutationQueue.then(async () => {
      const credentials = await this.readFile();
      if (normalized === "") {
        delete credentials[provider];
      } else {
        if (!this.protection.isAvailable()) {
          throw new Error("Windows 安全存储当前不可用，不能保存 API Key。 ");
        }
        credentials[provider] = Buffer.from(this.protection.encrypt(normalized)).toString("base64");
      }
      await atomicWriteJson(this.filePath, credentials);
    });
    this.mutationQueue = operation.catch(() => undefined);
    return operation;
  }
}

function isCanonicalBase64(value: string): boolean {
  if (value === "" || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    return false;
  }
  return Buffer.from(value, "base64").toString("base64") === value;
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
