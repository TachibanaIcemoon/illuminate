import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ dialog: { showOpenDialog: vi.fn() } }));
import { WavefunctionEngineService } from "./wavefunction-engine.js";
import { parseBader } from "./wavefunction-reports.js";
import { integral, parseElectronic } from "../src/shared/wavefunction.js";

const resources =
  process.env.ILLUMINATE_WAVEFUNCTION_RESOURCES ??
  join(process.cwd(), "resources/wavefunction-engine");
const reference =
  process.env.ILLUMINATE_BADER_REFERENCE_DIR ??
  join(process.cwd(), "tests/fixtures/bader/NaCl_wcore");
const executableAvailable = existsSync(join(resources, "bader/bader.exe"));
const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

describe.skipIf(process.platform !== "win32")("Native Windows Bader", () => {
  const temporaryPrefix = "illuminate-test-bader-";
  let temporaryDirectory = "";
  beforeAll(async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), temporaryPrefix));
  });
  afterAll(async () => {
    if (!temporaryDirectory) return;
    const target = resolve(temporaryDirectory), temporaryRoot = resolve(tmpdir());
    if (dirname(target) !== temporaryRoot || !basename(target).startsWith(temporaryPrefix) ||
        basename(target).length <= temporaryPrefix.length)
      throw new Error("Refusing to remove a directory outside this Bader test's temporary prefix.");
    await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }, 30000);

  it("reports the missing executable when the release runtime is absent", async () => {
    const service = new WavefunctionEngineService(join(temporaryDirectory, "empty-resources"), join(temporaryDirectory, "missing-runtime"));
    const status = await service.status();
    expect(status.bader.available).toBe(false);
    expect(status.bader.reason).toBeTruthy();
  });

  it.skipIf(!executableAvailable)("discovers the integrity-checked bundled AMD64 executable", async () => {
    const service = new WavefunctionEngineService(
      resources,
      join(temporaryDirectory, "status-check"),
    );
    const status = await service.status();
    expect(status.bader.available, status.bader.reason).toBe(true);
    expect(status.bader.path).toBe(join(resources, "bader/bader.exe"));
    const bytes = readFileSync(status.bader.path!);
    const peOffset = bytes.readUInt32LE(0x3c);
    expect(bytes.toString("ascii", peOffset, peOffset + 4)).toBe("PE\0\0");
    expect(bytes.readUInt16LE(peOffset + 4)).toBe(0x8664);
  });

  it.skipIf(!executableAvailable)("conserves charge on an analytic single-centre test grid without any private pseudopotentials",async()=>{
    // A synthetic periodic grid, not the optional NaCl reference benchmark.
    const size=20;
    function density(exponent:number){
      const samples=Array.from({length:size**3},(_,i)=>{
        const x=i%size-size/2, y=Math.floor(i/size)%size-size/2, z=Math.floor(i/(size*size))-size/2;
        return Math.exp(-exponent*(x*x+y*y+z*z));
      });
      const mean=samples.reduce((sum,n)=>sum+n,0)/samples.length;
      const lines=["Synthetic density","1.0","5 0 0","0 5 0","0 0 5","H","1","Direct","0.5 0.5 0.5","","20 20 20"];
      for(let i=0;i<samples.length;i+=5)
        lines.push(samples.slice(i,i+5).map(value=>(value/mean).toExponential(12)).join(" "));
      const bytes=Buffer.from(lines.join("\n")+"\n");
      const data=parseElectronic(bytes.toString("utf8"),"CHGCAR",sha256(bytes),{kind:"density"});
      if(data.type!=="volume")throw Error("Expected a density grid");
      return data.volume;
    }
    const charge=density(.07),reference=density(.1);
    const service=new WavefunctionEngineService(resources,join(temporaryDirectory,"analytic"));
    const result=await service.bader({jobID:randomUUID(),charge,reference,zval:[1]});
    expect(integral(charge,0)).toBeCloseTo(1,5);
    expect(result.report?.rows).toHaveLength(1);
    expect(result.report!.rows[0].values[0]).toBeCloseTo(1,4);
    expect(result.report!.rows[0].values[3]).toBeCloseTo(0,4);
    expect(result.log).toContain("GRID BASED BADER ANALYSIS");
  },30000);

  // The upstream numerical fixtures are test-only; a checkout without them must not
  // claim the reference calculation ran. The small validation record is bundled.
  it.skipIf(!executableAvailable || !existsSync(join(reference, "CHGCAR_sum")))(
    "reproduces the official NaCl populations and conserves valence electrons through the application service",
    async () => {
      const load = (filename: string) => {
        const bytes = readFileSync(join(reference, filename));
        const parsed = parseElectronic(
          bytes.toString("utf8"),
          "CHGCAR",
          sha256(bytes),
          { kind: "density" },
        );
        if (parsed.type !== "volume")
          throw new Error("Expected CHGCAR density.");
        return parsed.volume;
      };
      const charge = load("CHGCAR"),
        allElectronReference = load("CHGCAR_sum"),
        actualZVAL = Array.from(
          readFileSync(join(reference, "POTCAR"), "utf8").matchAll(
            /ZVAL\s*=\s*([\d.]+)/g,
          ),
          (match) => Number(match[1]),
        );
      expect(actualZVAL).toEqual([1, 7]);
      const output = join(temporaryDirectory, "windows-service"),
        service = new WavefunctionEngineService(resources, output),
        zval = [...Array<number>(4).fill(1), ...Array<number>(4).fill(7)],
        result = await service.bader({
          jobID: randomUUID(),
          charge,
          reference: allElectronReference,
          zval,
        });
      const published = [
        0.1776, 0.1776, 0.1776, 0.1776, 7.8297, 7.8181, 7.8267, 7.8151,
      ];
      const populations = result.report!.rows.map((row) => row.values[0]),
        netCharges = result.report!.rows.map((row) => row.values[3]),
        electrons = integral(charge, 0),
        populationSum = populations.reduce((sum, value) => sum + value, 0),
        netChargeSum = netCharges.reduce((sum, value) => sum + value, 0),
        maxPopulationDifference = Math.max(
          ...populations.map((value, i) => Math.abs(value - published[i])),
        );
      expect(result.manifest.version).toBe("1.05");
      expect(result.log).toContain("GRID BASED BADER ANALYSIS");
      expect(populations).toHaveLength(8);
      expect(maxPopulationDifference).toBeLessThan(0.0001);
      expect(electrons).toBeCloseTo(32, 5);
      expect(populationSum).toBeCloseTo(electrons, 5);
      expect(netChargeSum).toBeCloseTo(0, 5);
      expect(
        parseBader(result.artifacts["ACF.dat"], charge).columns,
      ).not.toContain("净电荷 / e");

      await mkdir(output, { recursive: true });
      for (const [name, bytes] of Object.entries(result.artifacts))
        await writeFile(join(output, name), bytes);
      const record = {
        date: new Date().toISOString(),
        platform: process.platform,
        arch: process.arch,
        sourceCommit: "ede5282a8e6b2a7a45724125043771761ef7f6c0",
        reference: {
          url: "https://raw.githubusercontent.com/henkelmangroup/bader/ede5282a8e6b2a7a45724125043771761ef7f6c0/examples/NaCl_wcore.tar.gz",
          archiveBytes: 32260196,
          archiveSHA256:
            "c280e44d22da8811e3a61f33a7bbf601aabc7dfb760617b840ad0f5769245f06",
          chargeSHA256: charge.source.sha256,
          allElectronReferenceSHA256: allElectronReference.source.sha256,
          pseudopotentialSHA256: sha256(
            readFileSync(join(reference, "POTCAR")),
          ),
          densityIntegralElectrons: electrons,
          allElectronReferenceIntegralElectrons: integral(
            allElectronReference,
            0,
          ),
        },
        engineSHA256: result.manifest.engineSHA256,
        populations,
        published,
        maxPopulationDifference,
        populationSum,
        zval,
        netCharges,
        netChargeSum,
        manifest: result.manifest,
        note: "All-electron reference determines boundaries; valence density is integrated. Net charges use the actual reference POTCAR ZVAL. Input grids and POTCAR are not bundled.",
      };
      await writeFile(
        join(output, "verification.json"),
        JSON.stringify(record, null, 2),
      );
    },
    120000,
  );
});
