import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyLibrary, type LibraryData, type Paper } from "../src/shared/models.js";
import * as atomicFiles from "./atomic-file.js";
import { LibraryStore } from "./library-store.js";

const workspace = resolve(process.cwd());
const temporaryPrefix = ".illuminate-library-recovery-";
const temporaryDirectories: string[] = [];

async function temporaryStore() {
  const root = await mkdtemp(join(workspace, temporaryPrefix));
  temporaryDirectories.push(root);
  const store = new LibraryStore(root, async () => ({ pageCount: 1 }));
  await store.initialize();
  return { root, store };
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const directory of temporaryDirectories.splice(0)) {
    const target = resolve(directory);
    if (dirname(target) !== workspace || !basename(target).startsWith(temporaryPrefix) ||
        basename(target).length <= temporaryPrefix.length) {
      throw new Error("Refusing to remove a directory outside this test's workspace prefix.");
    }
    await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

function paper(): Paper {
  return {
    id: randomUUID(), filename: "original.pdf", title: "保留原有论文", pageCount: 4,
    addedAt: 812_345_678, lastPage: 2, isFavorite: true, bookmarks: [1, 2],
    messages: [{ id: randomUUID(), role: "user", content: "保留对话" }],
    notes: "不应被恢复操作清空的笔记", reports: { summary: "原有报告" },
  };
}

function libraryWithPaper(): LibraryData {
  return { ...emptyLibrary(), papers: [paper()] };
}

function backupPath(root: string, filename: string | undefined): string {
  expect(filename).toBeTypeOf("string");
  const target = resolve(root, filename!);
  expect(dirname(target)).toBe(resolve(root));
  expect(target).not.toBe(join(root, "library.json"));
  return target;
}

const invalidIndexes = [
  ["null root", " \r\nnull\r\n"],
  ["array root", "[ ]\n"],
  ["double-encoded JSON", JSON.stringify(JSON.stringify({ version: 2, papers: [] }))],
  ["incomplete object", "{}\n"],
  ["malformed JSON", '{"papers":'],
] as const;

describe("explicit library index recovery", () => {
  it.each(invalidIndexes)("keeps %s unchanged during ordinary load", async (_name, raw) => {
    const { store } = await temporaryStore();
    const original = Buffer.from(raw, "utf8");
    await writeFile(store.indexPath, original);
    await expect(store.load()).rejects.toThrow(/原文件已保留/);
    expect(await readFile(store.indexPath)).toEqual(original);
  });

  it.each(invalidIndexes)("backs up %s bytes before resetting, then supports normal saves", async (_name, raw) => {
    const { root, store } = await temporaryStore();
    const original = Buffer.from(raw, "utf8");
    await writeFile(store.indexPath, original);
    const recovered = await store.recoverIndex();
    const backup = backupPath(root, recovered.backupFilename);
    expect(await readFile(backup)).toEqual(original);
    expect(recovered.library).toEqual(emptyLibrary());
    expect(await store.load()).toEqual(emptyLibrary());
    const next = libraryWithPaper();
    await store.save(next);
    expect(await store.load()).toEqual(next);
    expect(await readFile(backup)).toEqual(original);
  });

  it("preserves non-UTF8 corrupt input byte for byte in its backup", async () => {
    const { root, store } = await temporaryStore();
    const original = Buffer.from([0xff, 0x00, 0xfe, 0x7b, 0x22]);
    await writeFile(store.indexPath, original);
    const recovered = await store.recoverIndex();
    expect(await readFile(backupPath(root, recovered.backupFilename))).toEqual(original);
    expect(await store.load()).toEqual(emptyLibrary());
  });

  it("returns an empty library without creating or backing up a missing index", async () => {
    const { root, store } = await temporaryStore();
    const recovered = await store.recoverIndex();
    expect(recovered.library).toEqual(emptyLibrary());
    expect(recovered.backupFilename).toBeUndefined();
    await expect(access(store.indexPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readdir(root)).toEqual(["Documents"]);
  });

  it.each([1, 2])("does not reset or rewrite an existing valid v%i library", async (version) => {
    const { root, store } = await temporaryStore();
    const existing = libraryWithPaper();
    existing.preferences.outputLanguage = "en";
    const original = Buffer.from(`${JSON.stringify({ ...existing, version }, null, 2)}\r\n`);
    await writeFile(store.indexPath, original);
    const recovered = await store.recoverIndex();
    expect(recovered.library).toEqual(existing);
    expect(recovered.backupFilename).toBeUndefined();
    expect(await readFile(store.indexPath)).toEqual(original);
    expect((await readdir(root)).sort()).toEqual(["Documents", "library.json"]);
  });

  it("leaves attachments, projects, IndexedDB, credentials and existing migration backups untouched", async () => {
    const { root, store } = await temporaryStore();
    const sentinels = [
      [join("Documents", "existing.pdf"), Buffer.from("existing attachment bytes")],
      [join("Projects", "existing", "Sources", "input.xyz"), Buffer.from("existing project input")],
      [join("IndexedDB", "existing.leveldb", "000001.ldb"), Buffer.from([0x00, 0x01, 0xfe, 0xff])],
      ["credentials.json", Buffer.from('{"encrypted":"test-only-sentinel"}')],
      ["library.before-folders.json", Buffer.from('{"version":1,"papers":[]}')],
    ] as const;
    for (const [relative, bytes] of sentinels) {
      const target = join(root, relative);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await writeFile(store.indexPath, "null");
    const recovered = await store.recoverIndex();
    expect(await readFile(backupPath(root, recovered.backupFilename), "utf8")).toBe("null");
    for (const [relative, bytes] of sentinels) {
      expect(await readFile(join(root, relative))).toEqual(bytes);
    }
  });

  it("does not replace an invalid index when backing up its bytes fails", async () => {
    const { root, store } = await temporaryStore();
    const original = Buffer.from("null\r\n");
    await writeFile(store.indexPath, original);
    vi.spyOn(atomicFiles, "atomicWriteFile").mockRejectedValueOnce(
      Object.assign(new Error("simulated backup permission denied"), { code: "EACCES" }),
    );
    await expect(store.recoverIndex()).rejects.toThrow(/backup|备份|denied/i);
    expect(await readFile(store.indexPath)).toEqual(original);
    expect((await readdir(root)).sort()).toEqual(["Documents", "library.json"]);
    await expect(store.load()).rejects.toThrow(/原文件已保留/);
  });

  it("serializes concurrent recovery and saving without duplicate backups or lost saved data", async () => {
    const { root, store } = await temporaryStore();
    const original = Buffer.from("null\r\n");
    await writeFile(store.indexPath, original);
    const next = libraryWithPaper();
    const [first, second] = await Promise.all([
      store.recoverIndex(), store.recoverIndex(), store.save(next),
    ]);
    expect(await readFile(backupPath(root, first.backupFilename))).toEqual(original);
    expect(second.backupFilename).toBeUndefined();
    expect(await store.load()).toEqual(next);
    expect((await readdir(root)).filter((name) => name !== "Documents" && name !== "library.json"))
      .toEqual([first.backupFilename]);
  });

  it("uses separate backups for later corrupt indexes without replacing the first backup", async () => {
    const { root, store } = await temporaryStore();
    await writeFile(store.indexPath, "null");
    const first = await store.recoverIndex();
    await writeFile(store.indexPath, "[]\r\n");
    const second = await store.recoverIndex();
    expect(second.backupFilename).not.toBe(first.backupFilename);
    expect(await readFile(backupPath(root, first.backupFilename), "utf8")).toBe("null");
    expect(await readFile(backupPath(root, second.backupFilename), "utf8")).toBe("[]\r\n");
  });

  it("loads valid UTF8 BOM JSON without rewriting or backing it up", async () => {
    const { store } = await temporaryStore();
    const existing = libraryWithPaper();
    const original = Buffer.from(`\uFEFF${JSON.stringify(existing)}`, "utf8");
    await writeFile(store.indexPath, original);
    expect(await store.load()).toEqual(existing);
    expect((await store.recoverIndex()).backupFilename).toBeUndefined();
    expect(await readFile(store.indexPath)).toEqual(original);
  });

  it.each([1, 2])("matches Swift decodeIfPresent for nullable top-level fields in v%i", async (version) => {
    const { store } = await temporaryStore();
    const original = Buffer.from(JSON.stringify({
      version, papers: [], preferences: null, research: null, folders: null,
    }));
    await writeFile(store.indexPath, original);
    expect(await store.load()).toEqual(emptyLibrary());
    expect((await store.recoverIndex()).backupFilename).toBeUndefined();
    expect(await readFile(store.indexPath)).toEqual(original);
  });
});
