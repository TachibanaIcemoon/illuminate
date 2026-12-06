import type { FileEntry, SFTPWrapper } from "ssh2";
import { describe, expect, it, vi } from "vitest";
import { listSftp, makeSftpDirectory, remoteName, remotePath, renameSftpFile, safeDownloadName } from "./terminal-files.js";

describe("safeDownloadName", () => {
  it("keeps ordinary file names", () => {
    expect(safeDownloadName("/home/chem/results.csv")).toBe("results.csv");
    expect(safeDownloadName("报告 final.v2.xlsx")).toBe("报告 final.v2.xlsx");
  });

  it("strips directory components and path traversal", () => {
    expect(safeDownloadName("../../etc/passwd")).toBe("passwd");
    expect(safeDownloadName("/var/log/../../secret.txt")).toBe("secret.txt");
    expect(safeDownloadName("dir/sub/")).toBe("sub");
  });

  it("neutralises backslashes, drive letters and Windows-illegal characters", () => {
    expect(safeDownloadName("..\\..\\Windows\\win.ini")).toBe(".._.._Windows_win.ini");
    expect(safeDownloadName("C:\\temp\\a.txt")).toBe("C__temp_a.txt");
    expect(safeDownloadName("a<b>c:d\"e|f?g*h.txt")).toBe("a_b_c_d_e_f_g_h.txt");
    expect(safeDownloadName("tab\tname\u0001.txt")).toBe("tab_name_.txt");
  });

  it("prefixes Windows reserved device names, with or without extension and in any case", () => {
    for (const name of ["CON", "con", "NUL", "nul.txt", "PRN", "AUX.log", "COM1", "com9.tar.gz", "LPT1", "lpt9.txt", "COM¹", "LPT²"]) {
      expect(safeDownloadName("/x/" + name), name).toBe("SFTP-" + name);
    }
  });

  it("does not over-match names that merely start like a device name", () => {
    for (const name of ["console.log", "nullable.txt", "COM0", "com10", "aux2", "lpt", "CON_"]) {
      expect(safeDownloadName(name), name).toBe(name);
    }
  });

  it("removes trailing dots and spaces, which Windows silently drops", () => {
    expect(safeDownloadName("report.txt. . ")).toBe("report.txt");
    expect(safeDownloadName("CON ")).toBe("SFTP-CON");
    expect(safeDownloadName("nul.")).toBe("SFTP-nul");
  });

  it("falls back to a placeholder for empty or dot-only names", () => {
    for (const path of ["", "/", "..", ".", "...", "  ", "dir/.."]) expect(safeDownloadName(path), JSON.stringify(path)).toBe("SFTP-file");
  });
});

describe("remote path and name validation", () => {
  it("accepts typical remote paths, including spaces and Unicode", () => {
    for (const value of ["/", ".", "~/data", "/home/chem/我的 数据/run 1", "relative/path", "a".repeat(4096)]) {
      expect(remotePath.safeParse(value).success, value.slice(0, 20)).toBe(true);
    }
  });

  it("rejects empty, over-long and control-character remote paths", () => {
    for (const value of ["", "a".repeat(4097), "bad\u0000path", "line\nbreak", "tab\tpath", "del\u007fpath", 42, null]) {
      expect(remotePath.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
  });

  it("accepts plain remote file names", () => {
    for (const value of ["data.csv", "我的文件.txt", ".hidden", "...", "name with spaces", "a".repeat(255)]) {
      expect(remoteName.safeParse(value).success, value.slice(0, 20)).toBe(true);
    }
  });

  it("rejects slashes, dot segments, control characters and bad lengths in remote names", () => {
    for (const value of ["", ".", "..", "a/b", "/abs", "dir/", "bad\u0000name", "new\nline", "x\u007f", "a".repeat(256)]) {
      expect(remoteName.safeParse(value).success, JSON.stringify(value)).toBe(false);
    }
    const message = remoteName.safeParse("a/b").error?.issues[0]?.message;
    expect(message).toContain("斜杠");
  });
});

function fakeSftp(overrides: Partial<Record<keyof SFTPWrapper, unknown>> = {}) {
  const calls: string[] = [];
  const base = {
    realpath: vi.fn((path: string, done: (error: Error | undefined, resolved: string) => void) => done(undefined, path === "." ? "/home/chem" : path)),
    readdir: vi.fn(),
    lstat: vi.fn((_path: string, done: (error: Error & { code?: number }) => void) => done(Object.assign(new Error("No such file"), { code: 2 }))),
    mkdir: vi.fn((path: string, done: (error?: Error) => void) => { calls.push("mkdir " + path); done(); }),
    rename: vi.fn((from: string, to: string, done: (error?: Error) => void) => { calls.push("rename " + from + " -> " + to); done(); }),
  };
  const sftp = { ...base, ...overrides } as typeof base;
  return { sftp: sftp as unknown as SFTPWrapper, raw: sftp, calls };
}

const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
const S_IFLNK = 0o120000;
const entry = (filename: string, mode: number, size = 1, mtime?: number) => ({ filename, longname: filename, attrs: { mode, size, mtime } }) as unknown as FileEntry;

describe("SFTP directory operations", () => {
  it("lists resolved directories with folders first, natural ordering and no dot entries", async () => {
    const { sftp, raw } = fakeSftp();
    raw.readdir.mockImplementation((_path: string, done: (error: undefined, entries: FileEntry[]) => void) => done(undefined, [
      entry("file10.txt", S_IFREG, 5, 10),
      entry(".", S_IFDIR),
      entry("file2.txt", S_IFREG, 7),
      entry("..", S_IFDIR),
      entry("zeta", S_IFDIR),
      entry("link", S_IFLNK),
      entry("socket", 0o140000),
    ]));
    const listing = await listSftp(sftp, ".");
    expect(listing.path).toBe("/home/chem");
    expect(raw.readdir).toHaveBeenCalledWith("/home/chem", expect.any(Function));
    expect(listing.entries.map((item) => [item.name, item.kind])).toEqual([
      ["zeta", "directory"], ["file2.txt", "file"], ["file10.txt", "file"], ["link", "link"], ["socket", "other"],
    ]);
    expect(listing.entries.find((item) => item.name === "file10.txt")).toMatchObject({ size: 5, modifiedAt: 10_000 });
    expect(listing.entries.find((item) => item.name === "file2.txt")?.modifiedAt).toBeUndefined();
  });

  it("creates a directory only when the destination name is free", async () => {
    const { sftp, calls } = fakeSftp();
    await makeSftpDirectory(sftp, "/data", "results");
    expect(calls).toEqual(["mkdir /data/results"]);

    const taken = fakeSftp({ lstat: vi.fn((_path: string, done: (error: null) => void) => done(null)) });
    await expect(makeSftpDirectory(taken.sftp, "/data", "results")).rejects.toThrow("同名");
    expect(taken.calls).toEqual([]);
  });

  it("propagates non-ENOENT lstat failures instead of overwriting", async () => {
    const failing = fakeSftp({ lstat: vi.fn((_path: string, done: (error: Error & { code: number }) => void) => done(Object.assign(new Error("denied"), { code: 3 }))) });
    await expect(makeSftpDirectory(failing.sftp, "/data", "x")).rejects.toThrow("denied");
    expect(failing.calls).toEqual([]);
  });

  it("renames inside the resolved directory and refuses existing destinations", async () => {
    const { sftp, calls } = fakeSftp();
    await renameSftpFile(sftp, "/data", "a.txt", "b.txt");
    expect(calls).toEqual(["rename /data/a.txt -> /data/b.txt"]);

    const noop = fakeSftp();
    await renameSftpFile(noop.sftp, "/data", "same.txt", "same.txt");
    expect(noop.raw.rename).not.toHaveBeenCalled();

    const taken = fakeSftp({ lstat: vi.fn((_path: string, done: (error: null) => void) => done(null)) });
    await expect(renameSftpFile(taken.sftp, "/data", "a", "b")).rejects.toThrow("同名");
    expect(taken.raw.rename).not.toHaveBeenCalled();
  });
});
