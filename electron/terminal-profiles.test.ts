import { mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TerminalProfiles, sessionID, sshTarget, terminalRequest } from "./terminal-profiles.js";

const temporaryDirectories: string[] = [];

async function createProfiles() {
  // Windows Store sandbox temp folders can reject rename(); keep fixtures next to the project.
  const root = await mkdtemp(join(process.cwd(), ".illuminate-test-"));
  temporaryDirectories.push(root);
  return { root, profiles: new TerminalProfiles(root) };
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const passwordTarget = { label: "实验室服务器", host: "lab.example.org", port: 22, username: "chem", auth: "password" as const };
const keyPath = process.platform === "win32" ? "C:\\Users\\chem\\.ssh\\id_ed25519" : "/home/chem/.ssh/id_ed25519";
// save()/remove() validate synchronously; settle() turns that into a rejected promise.
const settle = <T,>(work: () => Promise<T>): Promise<T> => (async () => work())();
const fingerprintA = "SHA256:" + "A".repeat(43);
const fingerprintB = "SHA256:" + "B".repeat(43);

describe("SSH target validation", () => {
  it("accepts hostnames, IPv4, IPv6, zone-id and Unicode host names", () => {
    for (const host of ["lab.example.org", "192.168.1.20", "::1", "2001:db8::1", "fe80::1%eth0", "服务器-01", "my_host"]) {
      expect(sshTarget.safeParse({ ...passwordTarget, host }).success, host).toBe(true);
    }
  });

  it("rejects hosts that could smuggle options, paths, whitespace or shell syntax", () => {
    for (const host of ["", "   ", "-oProxyCommand=x y", "host name", "host/path", "host;rm", "a@b", "ho\nst", "[::1]", "http://lab", "a".repeat(256)]) {
      expect(sshTarget.safeParse({ ...passwordTarget, host }).success, JSON.stringify(host)).toBe(false);
    }
  });

  it("bounds port, label and username and rejects unknown keys", () => {
    for (const port of [0, 65536, -1, 22.5, "22"]) expect(sshTarget.safeParse({ ...passwordTarget, port }).success, String(port)).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, port: 1 }).success).toBe(true);
    expect(sshTarget.safeParse({ ...passwordTarget, port: 65535 }).success).toBe(true);
    expect(sshTarget.safeParse({ ...passwordTarget, label: "   " }).success).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, label: "x".repeat(101) }).success).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, username: "bad\u0007user" }).success).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, auth: "agent" }).success).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, password: "secret" }).success).toBe(false);
  });

  it("requires an absolute private-key path", () => {
    expect(sshTarget.safeParse({ ...passwordTarget, auth: "key", keyPath: "id_rsa" }).success).toBe(false);
    expect(sshTarget.safeParse({ ...passwordTarget, auth: "key", keyPath }).success).toBe(true);
  });

  it("validates terminal requests by session type", () => {
    const id = "0b9f1c5e-3a35-4c3f-9d3e-5f5a9f7a2f10";
    expect(sessionID.safeParse("not-a-uuid").success).toBe(false);
    expect(terminalRequest.safeParse({ id, type: "local", shell: "powershell" }).success).toBe(true);
    expect(terminalRequest.safeParse({ id, type: "local", shell: "bash" }).success).toBe(false);
    expect(terminalRequest.safeParse({ id, type: "ssh", target: passwordTarget, secret: "pw" }).success).toBe(true);
    expect(terminalRequest.safeParse({ id, type: "sftp", target: passwordTarget, secret: "pw" }).success).toBe(true);
    expect(terminalRequest.safeParse({ id, type: "ssh", target: passwordTarget }).success).toBe(false);
    expect(terminalRequest.safeParse({ id, type: "local", shell: "cmd", extra: 1 }).success).toBe(false);
  });
});

describe("SSH profile CRUD", () => {
  it("returns an empty list when nothing has been saved", async () => {
    const { profiles } = await createProfiles();
    await expect(profiles.list()).resolves.toEqual([]);
  });

  it("creates profiles with generated IDs, trims text and sorts by label", async () => {
    const { profiles } = await createProfiles();
    await profiles.save({ ...passwordTarget, label: "  服务器 10 " });
    const saved = await profiles.save({ ...passwordTarget, label: "服务器 2", host: "  second.example.org " });
    expect(saved.map((profile) => profile.label)).toEqual(["服务器 2", "服务器 10"]);
    expect(saved[0]).toMatchObject({ host: "second.example.org", port: 22, auth: "password" });
    expect(saved.every((profile) => sessionID.safeParse(profile.id).success)).toBe(true);
    expect(new Set(saved.map((profile) => profile.id)).size).toBe(2);
    await expect(profiles.list()).resolves.toEqual(saved);
  });

  it("updates an existing profile in place and drops keyPath when switching to password auth", async () => {
    const { profiles } = await createProfiles();
    const [created] = await profiles.save({ ...passwordTarget, auth: "key", keyPath });
    expect(created.keyPath).toBe(keyPath);
    const updated = await profiles.save({ ...passwordTarget, id: created.id, label: "改名后", auth: "password", keyPath });
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({ id: created.id, label: "改名后", auth: "password" });
    expect(updated[0].keyPath).toBeUndefined();
    expect((await profiles.list())[0].keyPath).toBeUndefined();
  });

  it("requires a key path for key authentication and refuses to resurrect removed profiles", async () => {
    const { profiles } = await createProfiles();
    await expect(settle(() => profiles.save({ ...passwordTarget, auth: "key" }))).rejects.toThrow("私钥");
    await expect(profiles.save({ ...passwordTarget, id: "0b9f1c5e-3a35-4c3f-9d3e-5f5a9f7a2f10" })).rejects.toThrow("已移除");
    await expect(profiles.list()).resolves.toEqual([]);
  });

  it("rejects malformed input before touching disk", async () => {
    const { root, profiles } = await createProfiles();
    await expect(settle(() => profiles.save({ ...passwordTarget, host: "bad host" }))).rejects.toThrow();
    await expect(settle(() => profiles.save(null))).rejects.toThrow();
    await expect(readFile(join(root, "Terminal", "hosts.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("removes profiles by UUID and validates the identifier", async () => {
    const { profiles } = await createProfiles();
    const [first] = await profiles.save(passwordTarget);
    await profiles.save({ ...passwordTarget, label: "另一台" });
    await expect(settle(() => profiles.remove("../../etc/passwd"))).rejects.toThrow();
    const remaining = await profiles.remove(first.id);
    expect(remaining.map((profile) => profile.label)).toEqual(["另一台"]);
    await expect(profiles.remove(first.id)).resolves.toHaveLength(1);
  });

  it("serializes concurrent saves so no profile is lost", async () => {
    const { profiles } = await createProfiles();
    await Promise.all(Array.from({ length: 8 }, (_, index) => profiles.save({ ...passwordTarget, label: "并发 " + index })));
    expect(await profiles.list()).toHaveLength(8);
  });

  it("reports unreadable or schema-invalid configuration instead of silently overwriting it", async () => {
    const { root, profiles } = await createProfiles();
    await mkdir(join(root, "Terminal"), { recursive: true });
    await writeFile(join(root, "Terminal", "hosts.json"), "{ not json");
    await expect(profiles.list()).rejects.toThrow("终端连接配置无法读取");
    await expect(profiles.save(passwordTarget)).rejects.toThrow("终端连接配置无法读取");
    await writeFile(join(root, "Terminal", "hosts.json"), JSON.stringify({ version: 2, profiles: [] }));
    await expect(profiles.list()).rejects.toThrow("终端连接配置无法读取");
  });
});

describe("TOFU host fingerprint pins", () => {
  it("starts unpinned, then trusts the first fingerprint seen", async () => {
    const { profiles } = await createProfiles();
    await expect(profiles.fingerprint("lab.example.org", 22)).resolves.toBeUndefined();
    await profiles.rememberFingerprint("lab.example.org", 22, fingerprintA, undefined);
    await expect(profiles.fingerprint("lab.example.org", 22)).resolves.toBe(fingerprintA);
  });

  it("keys pins by case-insensitive host and by port", async () => {
    const { profiles } = await createProfiles();
    await profiles.rememberFingerprint("Lab.Example.ORG", 22, fingerprintA, undefined);
    await expect(profiles.fingerprint("lab.example.org", 22)).resolves.toBe(fingerprintA);
    await expect(profiles.fingerprint("lab.example.org", 2222)).resolves.toBeUndefined();
    await expect(profiles.fingerprint("other.example.org", 22)).resolves.toBeUndefined();
  });

  it("is idempotent when the same fingerprint is remembered again", async () => {
    const { profiles } = await createProfiles();
    await profiles.rememberFingerprint("lab", 22, fingerprintA, undefined);
    await expect(profiles.rememberFingerprint("lab", 22, fingerprintA, undefined)).resolves.toBeUndefined();
    await expect(profiles.rememberFingerprint("lab", 22, fingerprintA, fingerprintA)).resolves.toBeUndefined();
  });

  it("rejects a rotated fingerprint unless the caller saw the currently pinned one", async () => {
    const { profiles } = await createProfiles();
    await profiles.rememberFingerprint("lab", 22, fingerprintA, undefined);
    // A connection that began before the pin existed must not overwrite it.
    await expect(profiles.rememberFingerprint("lab", 22, fingerprintB, undefined)).rejects.toThrow("指纹刚刚发生变更");
    // A stale view of some other fingerprint must not overwrite it either.
    await expect(profiles.rememberFingerprint("lab", 22, fingerprintB, "SHA256:" + "C".repeat(43))).rejects.toThrow("指纹刚刚发生变更");
    await expect(profiles.fingerprint("lab", 22)).resolves.toBe(fingerprintA);
  });

  it("accepts an explicit rotation when previouslySeen matches the pin", async () => {
    const { profiles } = await createProfiles();
    await profiles.rememberFingerprint("lab", 22, fingerprintA, undefined);
    await profiles.rememberFingerprint("lab", 22, fingerprintB, fingerprintA);
    await expect(profiles.fingerprint("lab", 22)).resolves.toBe(fingerprintB);
  });

  it("lets only one of two racing first-contact connections win", async () => {
    const { profiles } = await createProfiles();
    const results = await Promise.allSettled([
      profiles.rememberFingerprint("lab", 22, fingerprintA, undefined),
      profiles.rememberFingerprint("lab", 22, fingerprintB, undefined),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"]);
    await expect(profiles.fingerprint("lab", 22)).resolves.toBe(fingerprintA);
  });

  it("refuses to persist a malformed fingerprint", async () => {
    const { root, profiles } = await createProfiles();
    await expect(profiles.rememberFingerprint("lab", 22, "MD5:aa:bb", undefined)).rejects.toThrow();
    await expect(profiles.fingerprint("lab", 22)).resolves.toBeUndefined();
    await expect(readFile(join(root, "Terminal", "host-keys.json"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("persists pins across instances and flags a corrupted pin file", async () => {
    const { root, profiles } = await createProfiles();
    await profiles.rememberFingerprint("lab", 22, fingerprintA, undefined);
    await expect(new TerminalProfiles(root).fingerprint("lab", 22)).resolves.toBe(fingerprintA);
    await writeFile(join(root, "Terminal", "host-keys.json"), JSON.stringify({ version: 1, pins: { x: "nope" } }));
    await expect(profiles.fingerprint("lab", 22)).rejects.toThrow("终端连接配置无法读取");
  });
});
