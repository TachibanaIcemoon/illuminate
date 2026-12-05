import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectFileStore, projectFilePath } from "./project-file-store.js";

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "illuminate-project-files-"));
  roots.push(root);
  return { root, store: new ProjectFileStore(join(root, "profile")) };
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!root.startsWith(join(tmpdir(), "illuminate-project-files-"))) throw Error("Unexpected fixture path");
    await rm(root, { recursive: true, force: true });
  }
});

describe("project working files", () => {
  it("writes real binary files into nested paths and reads them back per project", async () => {
    const { store } = await fixture();
    expect(await store.list("batch-a")).toEqual([]);
    expect(await store.write("batch-a", "Results/sub/structure.cdx", new Uint8Array([0, 255, 42])))
      .toMatchObject({ path: "Results/sub/structure.cdx", bytesWritten: 3 });
    expect((await store.read("batch-a", "Results\\sub\\structure.cdx")).bytes).toEqual(new Uint8Array([0, 255, 42]));
    expect(await store.list("batch-b")).toEqual([]);
    expect(await store.list("batch-a", "Results/sub")).toMatchObject([{ name: "structure.cdx", size: 3, directory: false }]);
  });
  it("never overwrites an existing result", async () => {
    const { store } = await fixture();
    await store.write("one", "result.txt", new TextEncoder().encode("original"));
    await expect(store.write("one", "result.txt", new TextEncoder().encode("changed"))).rejects.toThrow("同名");
    expect(new TextDecoder().decode((await store.read("one", "result.txt")).bytes)).toBe("original");
  });
  it("copies imported originals and preserves both copies of repeated filenames", async () => {
    const { root, store } = await fixture();
    const source = join(root, "molecule.sdf");
    await writeFile(source, "original molecule");
    const first = await store.import("one", [source]), second = await store.import("one", [source]);
    expect(first[0].path).toBe("Sources/molecule.sdf");
    expect(second[0].path).toBe("Sources/molecule (2).sdf");
    expect(await readFile(source, "utf8")).toBe("original molecule");
  });
  it("rejects system paths, invalid Windows filenames and other project traversal", async () => {
    for (const path of ["../other/file", "C:\\outside.txt", "/tmp/other", "file:stream", "Results/NUL.txt", "Results/end."])
      expect(() => projectFilePath(path)).toThrow();
    const { store } = await fixture();
    await expect(store.read("../other", "file")).rejects.toThrow("项目标识");
  });
  it("preflights every imported source before creating any destination file", async () => {
    const { root, store } = await fixture();
    const original = join(root, "valid.sdf");
    await writeFile(original, "unchanged original");
    await expect(store.import("one", [original, join(root, "missing.sdf")])).rejects.toThrow();
    expect(await store.list("one")).toEqual([]);
    expect(await readFile(original, "utf8")).toBe("unchanged original");
  });
  it("rejects a file where the requested export parent must be a directory", async () => {
    const { store } = await fixture();
    await store.write("one", "result", new Uint8Array([42]));
    await expect(store.write("one", "result/changed.txt", new Uint8Array([1]))).rejects.toThrow("非目录");
    expect((await store.read("one", "result")).bytes).toEqual(new Uint8Array([42]));
  });
});
