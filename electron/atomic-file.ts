import { copyFile, open, mkdir, rename, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

// Windows antivirus/indexers briefly lock freshly written files; retry the rename.
async function renameWithRetry(source: string, destination: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || attempt >= 4 || !code || !RETRYABLE_RENAME_CODES.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
    }
  }
}

export async function atomicWriteFile(
  destination: string,
  contents: string | Uint8Array,
  options: { replace?: boolean; beforeCommit?: () => Promise<void> } = {},
): Promise<void> {
  const directory = dirname(destination);
  await mkdir(directory, { recursive: true });
  const temporary = join(
    directory,
    `.${basename(destination)}.${process.pid}.${randomUUID()}.tmp`,
  );
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(contents);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await options.beforeCommit?.();
    if (options.replace === false) await copyFile(temporary, destination, constants.COPYFILE_EXCL);
    else await renameWithRetry(temporary, destination);
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

export async function atomicWriteJson(destination: string, value: unknown): Promise<void> {
  await atomicWriteFile(destination, `${JSON.stringify(value, null, 2)}\n`);
}
