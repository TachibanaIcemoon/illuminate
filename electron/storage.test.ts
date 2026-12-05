import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { atomicWriteFile } from "./atomic-file.js";
import { CredentialVault } from "./credential-vault.js";
import { LibraryStore } from "./library-store.js";
import { resolveWithinRoot } from "./validation.js";

const temporaryDirectories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  // Windows Store sandbox temp folders can reject rename(), which would make
  // the atomic-write test exercise the sandbox rather than the implementation.
  const directory = await mkdtemp(join(process.cwd(), ".illuminate-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

function versionOneLibrary() {
  return {
    version: 1,
    papers: [],
    preferences: {
      provider: "deepseek",
      configurations: {},
      readerLevel: "researcher",
      outputLanguage: "zh",
      appearance: "light",
    },
    research: [],
  };
}

describe("storage primitives", () => {
  it("atomically replaces an existing file and removes its temporary file", async () => {
    const root = await temporaryDirectory();
    const destination = join(root, "data.json");
    await writeFile(destination, "old");
    await atomicWriteFile(destination, "new");
    expect(await readFile(destination, "utf8")).toBe("new");
    expect(await readdir(root)).toEqual(["data.json"]);
  });

  it("constrains resolved paths to the data root", async () => {
    const root = await temporaryDirectory();
    expect(resolveWithinRoot(root, "Documents", `${randomUUID()}.pdf`)).toContain("Documents");
    expect(() => resolveWithinRoot(root, "..", "escape.txt")).toThrow(/超出/);
  });

  it("backs up v1 bytes before the first v2 save", async () => {
    const root = await temporaryDirectory();
    const store = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await store.initialize();
    const original = `${JSON.stringify(versionOneLibrary(), null, 2)}\n`;
    await writeFile(store.indexPath, original);
    const loaded = await store.load();
    expect(loaded.version).toBe(2);
    await store.save(loaded);
    expect(await readFile(store.migrationBackupPath, "utf8")).toBe(original);
    expect(JSON.parse(await readFile(store.indexPath, "utf8"))).toMatchObject({
      version: 2,
      folders: [],
    });
  });

  it("keeps a corrupt index unchanged", async () => {
    const root = await temporaryDirectory();
    const store = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await store.initialize();
    await writeFile(store.indexPath, "not-json");
    await expect(store.load()).rejects.toThrow(/索引损坏/);
    expect(await readFile(store.indexPath, "utf8")).toBe("not-json");
  });

  it("imports and removes an attachment through the canonical UUID path", async () => {
    const root = await temporaryDirectory();
    const source = join(root, "source.pdf");
    const bytes = Buffer.from("synthetic-pdf-for-mocked-inspector");
    await writeFile(source, bytes);
    const store = new LibraryStore(join(root, "Library"), async () => ({
      pageCount: 7,
      title: "Imported title",
    }));
    const result = await store.importPDFs([source]);
    expect(result.rejected).toEqual([]);
    expect(result.imported).toHaveLength(1);
    const paper = result.imported[0];
    expect(await store.readPDF(paper.id)).toEqual(new Uint8Array(bytes));
    const updated = await store.removePaper(paper.id);
    expect(updated.papers).toEqual([]);
    await expect(store.readPDF(paper.id)).rejects.toThrow(/不存在/);
  });
});

describe("CredentialVault", () => {
  it("round-trips an encrypted value without writing plaintext", async () => {
    const root = await temporaryDirectory();
    const vault = new CredentialVault(root, {
      isAvailable: () => true,
      encrypt: (value) => Buffer.from(`protected:${[...value].reverse().join("")}`),
      decrypt: (value) =>
        Buffer.from(value)
          .toString("utf8")
          .replace(/^protected:/, "")
          .split("")
          .reverse()
          .join(""),
    });
    await vault.write("openai", "sk-test-secret");
    const file = await readFile(vault.filePath, "utf8");
    expect(file).not.toContain("sk-test-secret");
    expect(await vault.read("openai")).toBe("sk-test-secret");
    await vault.write("openai", "");
    expect(await vault.read("openai")).toBe("");
  });
});
