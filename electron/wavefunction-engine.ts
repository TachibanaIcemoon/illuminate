import { dialog, type BrowserWindow } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  readFile,
  writeFile,
  mkdir,
  mkdtemp,
  rm,
  stat,
  open,
} from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { gunzipSync } from "node:zlib";
import {
  BOHR,
  MAX_BYTES,
  checkedCheckpoint,
  det,
  exportVaspDensity,
  integral,
  length,
  numberValue,
  parseElectronic,
  pointCount,
  sameAtoms,
  sameGrid,
  sub,
  validateVolume,
  voxelVolume,
  type BaderEngineRequest,
  type ElectronicReport,
  type ElectronicVolume,
  type EngineManifest,
  type FieldKind,
  type GaussianCheckpoint,
  type Vec3,
  type WavefunctionEngineRequest,
  type WavefunctionEngineResult,
  type WavefunctionEngineStatus,
  type WavefunctionOperation,
} from "../src/shared/wavefunction.js";

const VERSION = "2026.10.18";
const BADER_VERSION = "1.05";
const BADER_COMMIT = "ede5282a8e6b2a7a45724125043771761ef7f6c0";
const citations = [
  "Tian Lu, Feiwu Chen, J. Comput. Chem. 33, 580–592 (2012). DOI:10.1002/jcc.22885.",
  "Tian Lu, J. Chem. Phys. 161, 082503 (2024). DOI:10.1063/5.0216272.",
];
const hash = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Tool = "multiwfn" | "bader";
type Config = Partial<Record<Tool, { path: string; sha256: string }>>;
import { plan } from "./wavefunction-plans.js";
import { parseReport, parseBader } from "./wavefunction-reports.js";
export class WavefunctionEngineService {
  private jobs = new Map<
    string,
    { child?: ChildProcess; cancelled: boolean }
  >();
  constructor(
    private resourcesDirectory: string,
    private userDataDirectory: string,
  ) {}
  private get configPath() {
    return join(this.userDataDirectory, "wavefunction-engines.json");
  }
  private async config(): Promise<Config> {
    try {
      return JSON.parse(await readFile(this.configPath, "utf8")) as Config;
    } catch {
      return {};
    }
  }
  private async executable(
    tool: Tool,
  ): Promise<{ path: string; sha256: string }> {
    const external = (await this.config())[tool];
    if (external) {
      if (!existsSync(external.path))
        throw new Error("已配置的引擎文件不存在，请重新选择。");
      const bytes = await this.exeBytes(external.path);
      if (hash(bytes) !== external.sha256)
        throw new Error("配置的引擎文件已变化，请重新选择并核实版本。");
      return external;
    }
    if (tool === "bader") {
      const directory = join(this.resourcesDirectory, "bader"),
        path = join(directory, "bader.exe");
      if (!existsSync(path) || !existsSync(join(directory, "manifest.json")))
        throw new Error(
          "未安装 Bader 电荷分析引擎（可选组件）。请在“引擎设置”中选择官方源码编译的 bader.exe，或使用完整发布包。",
        );
      const manifest = JSON.parse(
          await readFile(join(directory, "manifest.json"), "utf8"),
        ) as {
          version: string;
          platform: string;
          arch: string;
          source: { commit: string };
          files: Record<string, string>;
        };
      if (
        manifest.version !== BADER_VERSION ||
        manifest.platform !== "win32" ||
        manifest.arch !== "x64" ||
        manifest.source.commit !== BADER_COMMIT
      )
        throw new Error("随附Windows Bader版本或来源不符。");
      for (const name of ["bader.exe", "Bader-source.zip", "COPYING"]) {
        if (!existsSync(join(directory, name)))
          throw new Error("Bader 引擎文件不完整，缺少：" + name + "。请使用完整发布包。");
        if (
          hash(await readFile(join(directory, name))) !== manifest.files[name]
        )
          throw new Error("Bader引擎文件校验失败：" + name);
      }
      const bytes = await this.exeBytes(path),
        offset = bytes.readUInt32LE(0x3c);
      if (
        offset < 64 ||
        offset + 24 > bytes.length ||
        bytes.toString("ascii", offset, offset + 4) !== "PE\0\0" ||
        bytes.readUInt16LE(offset + 4) !== 0x8664
      )
        throw new Error("随附Bader不是原生Windows AMD64程序。");
      return { path, sha256: manifest.files["bader.exe"] };
    }
    const path = join(this.resourcesDirectory, "Multiwfn.exe");
    if (!existsSync(path) || !existsSync(join(this.resourcesDirectory, "manifest.json")))
      throw new Error(
        "未安装 Multiwfn 波函数引擎（可选组件）。请在“引擎设置”中选择 Multiwfn.exe，或使用完整发布包。",
      );
    const manifest = JSON.parse(
        await readFile(join(this.resourcesDirectory, "manifest.json"), "utf8"),
      ) as { version: string; files: Record<string, string> };
    if (manifest.version !== VERSION) throw new Error("随附Multiwfn版本不符。");
    for (const name of ["Multiwfn.exe", "libiomp5md.dll", "settings.ini"]) {
      if (!existsSync(join(this.resourcesDirectory, name)))
        throw new Error("Multiwfn 引擎文件不完整，缺少：" + name + "。请使用完整发布包。");
      if (
        hash(await readFile(join(this.resourcesDirectory, name))) !==
        manifest.files[name]
      )
        throw new Error("引擎文件校验失败：" + name);
    }
    await this.exeBytes(path);
    return { path, sha256: manifest.files["Multiwfn.exe"] };
  }
  private async exeBytes(path: string): Promise<Buffer> {
    const s = await stat(path);
    if (!s.isFile() || s.size < 512 || s.size > 128 * 1024 * 1024)
      throw new Error("请选择Windows计算引擎EXE。");
    const bytes = await readFile(path);
    if (bytes[0] !== 77 || bytes[1] !== 90)
      throw new Error("不是Windows PE程序，Mac/Linux二进制不能在此执行。");
    return bytes;
  }
  async status(): Promise<WavefunctionEngineStatus> {
    const one = async (tool: Tool) => {
      try {
        const e = await this.executable(tool);
        return {
          available: true,
          path: e.path,
          ...(tool === "multiwfn"
            ? {
                version:
                  e.path === join(this.resourcesDirectory, "Multiwfn.exe")
                    ? VERSION
                    : "外部程序（运行时核验" + VERSION + "）",
              }
            : {}),
        };
      } catch (e) {
        return { available: false, reason: message(e) };
      }
    };
    return { multiwfn: await one("multiwfn"), bader: await one("bader") };
  }
  async configure(
    tool: Tool,
    parent?: BrowserWindow,
  ): Promise<WavefunctionEngineStatus> {
    if (tool !== "multiwfn" && tool !== "bader") throw new Error("未知引擎。");
    const opts = {
      title:
        tool === "multiwfn"
          ? `选择Multiwfn ${VERSION} Windows版`
          : "选择官方源码编译的Windows bader.exe",
      properties: ["openFile"] as ["openFile"],
      filters: [{ name: "Windows计算引擎", extensions: ["exe"] }],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, opts)
      : await dialog.showOpenDialog(opts);
    if (!result.canceled && result.filePaths[0]) {
      const path = result.filePaths[0],
        bytes = await this.exeBytes(path);
      if (
        basename(path).toLowerCase() !==
        (tool === "multiwfn" ? "multiwfn.exe" : "bader.exe")
      )
        throw new Error(
          "引擎文件名应为" +
            (tool === "multiwfn" ? "Multiwfn.exe" : "bader.exe"),
        );
      const c = await this.config();
      c[tool] = { path, sha256: hash(bytes) };
      await mkdir(this.userDataDirectory, { recursive: true });
      await writeFile(this.configPath, JSON.stringify(c, null, 2));
    }
    return this.status();
  }
  async cancel(jobID: string): Promise<void> {
    const job = this.jobs.get(jobID);
    if (job) {
      job.cancelled = true;
      job.child?.kill();
    }
  }
  /** Kills every running engine process. Never throws; safe to call on quit. */
  dispose(): void {
    for (const job of this.jobs.values()) {
      job.cancelled = true;
      try { job.child?.kill(); } catch { /* already exited */ }
    }
  }
  cancelAll(): void {
    this.dispose();
  }
  private begin(jobID: string) {
    if (!/^[a-zA-Z0-9-]{1,100}$/.test(jobID) || this.jobs.has(jobID))
      throw new Error("任务ID无效或重复。");
    if (this.jobs.size) throw new Error("已有波函数计算运行，请先完成或取消。");
    this.jobs.set(jobID, { cancelled: false });
  }
  private check(jobID: string) {
    if (this.jobs.get(jobID)?.cancelled) throw new Error("计算已取消。");
  }
  private async execute(
    jobID: string,
    exe: string,
    args: string[],
    cwd: string,
    script = "",
  ): Promise<string> {
    this.check(jobID);
    // Use real redirected files for the fixed menu script and complete engine log.
    const nonce = randomUUID(),
      stdinPath = join(cwd, nonce + ".stdin"),
      logPath = join(cwd, nonce + ".log");
    await writeFile(stdinPath, script);
    const input = await open(stdinPath, "r"),
      output = await open(logPath, "w");
    let reason = "",
      code: number | null = null;
    try {
      code = await new Promise<number | null>((resolve, reject) => {
        const child = spawn(exe, args, {
          cwd,
          windowsHide: true,
          shell: false,
          stdio: [input.fd, output.fd, output.fd],
          env: {
            ...process.env,
            LANG: "C",
            LC_ALL: "C",
            OMP_NUM_THREADS: "2",
            OMP_STACKSIZE: "128M",
            Multiwfnpath: cwd,
          },
        });
        this.jobs.get(jobID)!.child = child;
        const timeout = setTimeout(() => {
          reason = "计算超过15分钟，已停止。";
          child.kill();
        }, 900000);
        const monitor = setInterval(() => {
          void stat(logPath)
            .then((s) => {
              if (s.size > 16 * 1024 * 1024) {
                reason = "引擎日志异常增长，已停止。";
                child.kill();
              }
            })
            .catch(() => {});
        }, 500);
        const clear = () => {
          clearTimeout(timeout);
          clearInterval(monitor);
        };
        child.on("error", (e) => {
          clear();
          reject(e);
        });
        child.on("close", (exit) => {
          clear();
          resolve(exit);
        });
      });
    } finally {
      await input.close();
      await output.close();
    }
    const file = await open(logPath, "r");
    let log: string;
    try {
      const size = (await file.stat()).size,
        buffer = Buffer.alloc(Math.min(size, 16 * 1024 * 1024));
      await file.read(buffer, 0, buffer.length, 0);
      log = buffer.toString("utf8");
    } finally {
      await file.close();
    }
    const logs = join(this.userDataDirectory, "wavefunction-jobs");
    await mkdir(logs, { recursive: true });
    const savedLog = join(logs, jobID + ".log");
    await writeFile(savedLog, log, { flag: "a" });
    if (this.jobs.get(jobID)?.cancelled)
      throw new Error("计算已取消。日志：" + savedLog);
    if (reason) throw new Error(reason + " 日志：" + savedLog);
    if (code !== 0)
      throw new Error(
        `计算引擎退出(${code})：` + log.slice(-1800) + "\n日志：" + savedLog,
      );
    return log;
  }
  private async outputs(
    folder: string,
    names: string[],
  ): Promise<Record<string, Uint8Array>> {
    const out: Record<string, Uint8Array> = {};
    let size = 0;
    for (const name of names) {
      const p = join(folder, name),
        s = await stat(p);
      size += s.size;
      if (!s.isFile() || s.size > MAX_BYTES || size > MAX_BYTES)
        throw new Error("输出文件为空间过大或无效。");
      out[name] = new Uint8Array(await readFile(p));
    }
    return out;
  }
  async calculate(
    request: WavefunctionEngineRequest,
  ): Promise<WavefunctionEngineResult> {
    this.begin(request.jobID);
    let folder: string | undefined;
    const start = Date.now();
    try {
      if (
        !(request.bytes instanceof Uint8Array) ||
        request.bytes.length > MAX_BYTES
      )
        throw new Error("FCHK输入无效或超过512MB。");
      let bytes = Buffer.from(request.bytes);
      if (bytes[0] === 31 && bytes[1] === 139)
        bytes = gunzipSync(bytes, { maxOutputLength: MAX_BYTES });
      const inputSHA = hash(bytes);
      if (inputSHA !== request.expectedSHA256)
        throw new Error("FCHK校验值变化，请重新导入。");
      const parsed = parseElectronic(
        bytes.toString("utf8"),
        "input.fchk",
        inputSHA,
      );
      if (parsed.type !== "checkpoint") throw new Error("需FCHK波函数。");
      const cp = parsed.checkpoint;
      checkedCheckpoint(cp);
      const p = plan(request, cp),
        exe = await this.executable("multiwfn");
      this.check(request.jobID);
      folder = await mkdtemp(join(tmpdir(), "illuminate-wfn-"));
      await writeFile(join(folder, "input.fchk"), bytes);
      let settings = await readFile(
        join(dirname(exe.path), "settings.ini"),
        "utf8",
      ).catch(() =>
        readFile(join(this.resourcesDirectory, "settings.ini"), "utf8"),
      );
      settings = settings
        .replace(/\r\n?/g, "\n")
        .replace(/^[ \t]*nthreads[ \t]*=[^\n]*$/m, "  nthreads= 2")
        .replace(/^[ \t]*isilent[ \t]*=[^\n]*$/m, "  isilent= 1")
        .replace(/^[ \t]*iaddprefix[ \t]*=[^\n]*$/m, "  iaddprefix= 0");
      await writeFile(join(folder, "settings.ini"), settings);
      let log = await this.execute(
        request.jobID,
        exe.path,
        ["input.fchk"],
        folder,
        p.script,
      );
      if (
        !log.includes("Version " + VERSION) ||
        !log.includes("Loaded input.fchk successfully!") ||
        /wavefunction is incorrect|Error:/i.test(log)
      )
        throw new Error("引擎版本或输入载入验证失败：" + log.slice(-1800));
      if (request.operation === "qtaim") {
        const cps = await readFile(join(folder, "CPs.txt"), "utf8");
        if (
          cps
            .split(/\r?\n/)
            .slice(1)
            .some((l) => l.trim().split(/\s+/).at(-1) === "2")
        )
          log +=
            "\n=== Bond paths ===\n" +
            (await this.execute(
              request.jobID,
              exe.path,
              ["input.fchk"],
              folder,
              "2\n-4\n5\nCPs.txt\n0\n8\n-5\n4\n0\n-10\nq\n",
            ));
        else await writeFile(join(folder, "paths.txt"), "0\n");
      }
      this.check(request.jobID);
      const artifacts = await this.outputs(folder, p.outputs);
      artifacts["engine.log"] = new TextEncoder().encode(log);
      const volumes: ElectronicVolume[] = [];
      if (p.grids) {
        let combined: ElectronicVolume | undefined;
        for (const [name, kind, title] of p.grids) {
          const result = parseElectronic(
            new TextDecoder().decode(artifacts[name]),
            name,
            hash(artifacts[name]),
            { kind },
          );
          if (result.type !== "volume") throw new Error("引擎未输出网格。");
          const next = result.volume;
          next.fields[0].title = title;
          if (combined) {
            if (!sameGrid(combined, next) || !sameAtoms(combined, next))
              throw new Error("联合网格的原子/网格不一致，未映射。");
            combined.fields.push({
              ...next.fields[0],
              id: "field-" + combined.fields.length,
            });
          } else combined = next;
        }
        combined!.source.format = "Multiwfn " + VERSION;
        combined!.source.transformations.push(
          "FCHK SHA256：" + inputSHA,
          "操作：" + request.operation + "；HF/KS轨道及其占据数",
        );
        combined!.source.sha256 = hash(
          p.outputs.map((n) => hash(artifacts[n])).join("\n"),
        );
        if (["nci", "igmh"].includes(request.operation))
          combined!.source.warnings.push(
            "sign(λ₂)ρ颜色不等同结合能；检查网格与片段收敛。",
          );
        volumes.push(validateVolume(combined!));
      }
      const report = p.grids
        ? undefined
        : parseReport(request.operation, artifacts, cp);
      const manifest: EngineManifest = {
        engine: "Multiwfn",
        version: VERSION,
        engineSHA256: exe.sha256,
        inputSHA256: [inputSHA],
        outputSHA256: Object.fromEntries(
          Object.entries(artifacts).map(([n, b]) => [n, hash(b)]),
        ),
        parameters: {
          operation: request.operation,
          quality: request.quality,
          orbital: request.orbital,
          beta: request.beta,
          fragments: request.fragments,
        },
        durationSeconds: (Date.now() - start) / 1000,
        date: new Date().toISOString(),
        citations: [...citations],
      };
      if (request.operation === "nci")
        manifest.citations.push(
          "E. R. Johnson et al., J. Am. Chem. Soc. 132, 6498–6506 (2010). DOI:10.1021/ja100936w.",
        );
      if (request.operation === "igmh")
        manifest.citations.push(
          "T. Lu, Q. Chen, J. Comput. Chem. 43, 539 (2022). DOI:10.1002/jcc.26812; erratum DOI:10.26434/chemrxiv-2022-g1m34.",
        );
      return { volumes, report, artifacts, log, manifest };
    } finally {
      this.jobs.delete(request.jobID);
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  }
  async bader(request: BaderEngineRequest): Promise<WavefunctionEngineResult> {
    this.begin(request.jobID);
    let folder: string | undefined;
    const start = Date.now();
    try {
      const { charge, reference, zval } = request;
      validateVolume(charge);
      validateVolume(reference);
      if (
        !charge.periodic ||
        !sameGrid(charge, reference) ||
        !sameAtoms(charge, reference) ||
        det(charge.steps) <= 0 ||
        [charge, reference].some(
          (v) =>
            v.fields[0].kind !== "density" ||
            v.fields[0].unit !== "electronsPerAngstrom3" ||
            v.fields[0].values.some((n) => n < -1e-12),
        )
      )
        throw new Error(
          "Bader需要相同原子、右手周期晶胞和网格的非负总密度及全电子参考。",
        );
      if (
        zval &&
        (zval.length !== charge.atoms.length ||
          zval.some((n) => !Number.isFinite(n) || n <= 0 || n > 118))
      )
        throw new Error("ZVAL需逐原子对应实际赝势价电子数。");
      const exe = await this.executable("bader");
      folder = await mkdtemp(join(tmpdir(), "illuminate-bader-"));
      const input = exportVaspDensity(charge, 0),
        ref = exportVaspDensity(reference, 0);
      await writeFile(join(folder, "CHGCAR"), input);
      await writeFile(join(folder, "REFERENCE"), ref);
      const log = await this.execute(
        request.jobID,
        exe.path,
        ["CHGCAR", "-ref", "REFERENCE", "-vac", "off"],
        folder,
      );
      const version = log.match(/\(Version\s+([\d.]+)\s+[^)\r\n]*\)/)?.[1];
      if (!version)
        throw new Error("未识别到Henkelman Bader版本，见原始运行日志。");
      if (
        exe.path === join(this.resourcesDirectory, "bader", "bader.exe") &&
        version !== BADER_VERSION
      )
        throw new Error("随附Bader运行版本与清单不一致。");
      const artifacts = await this.outputs(folder, [
        "ACF.dat",
        "BCF.dat",
        "AVF.dat",
      ]);
      artifacts["CHGCAR"] = new TextEncoder().encode(input);
      artifacts["REFERENCE"] = new TextEncoder().encode(ref);
      artifacts["engine.log"] = new TextEncoder().encode(log);
      const report = parseBader(artifacts["ACF.dat"], charge, zval);
      return {
        volumes: [],
        report,
        artifacts,
        log,
        manifest: {
          engine: "Henkelman Bader",
          version,
          engineSHA256: exe.sha256,
          inputSHA256: [charge.source.sha256, reference.source.sha256],
          outputSHA256: Object.fromEntries(
            Object.entries(artifacts).map(([n, b]) => [n, hash(b)]),
          ),
          parameters: {
            reference: "explicit all-electron density",
            algorithm: "neargrid (upstream default)",
            vacuum: "off",
            zval,
            sourceCommit:
              exe.path === join(this.resourcesDirectory, "bader", "bader.exe")
                ? BADER_COMMIT
                : undefined,
          },
          durationSeconds: (Date.now() - start) / 1000,
          date: new Date().toISOString(),
          citations: [
            "W. Tang, E. Sanville, G. Henkelman, J. Phys.: Condens. Matter 21, 084204 (2009). DOI:10.1088/0953-8984/21/8/084204.",
          ],
        },
      };
    } finally {
      this.jobs.delete(request.jobID);
      if (folder) await rm(folder, { recursive: true, force: true });
    }
  }
}
