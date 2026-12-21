import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ dialog: { showOpenDialog: vi.fn() } }));
import { WavefunctionEngineService } from "./wavefunction-engine.js";
import {
  integral,
  type WavefunctionOperation,
} from "../src/shared/wavefunction.js";
const resources = join(process.cwd(), "resources/wavefunction-engine");
const executableAvailable = existsSync(join(resources, "Multiwfn.exe"));
describe.skipIf(process.platform !== "win32")(
  "Official Windows Multiwfn integration",
  () => {
    const temporaryPrefix = "illuminate-test-multiwfn-";
    let temporaryDirectory = "";
    beforeAll(async () => {
      temporaryDirectory = await mkdtemp(join(tmpdir(), temporaryPrefix));
    });
    afterAll(async () => {
      if (!temporaryDirectory) return;
      const target = resolve(temporaryDirectory), temporaryRoot = resolve(tmpdir());
      if (dirname(target) !== temporaryRoot || !basename(target).startsWith(temporaryPrefix) ||
          basename(target).length <= temporaryPrefix.length)
        throw new Error("Refusing to remove a directory outside this Multiwfn test's temporary prefix.");
      await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }, 30000);

    it("reports the missing release runtime", async () => {
      const service = new WavefunctionEngineService(join(temporaryDirectory, "empty-resources"), join(temporaryDirectory, "missing-runtime"));
      const status = await service.status();
      expect(status.multiwfn.available).toBe(false);
      expect(status.multiwfn.reason).toBeTruthy();
    });

    it.skipIf(!executableAvailable)("computes real normalized orbitals, scalar grids, charges, bond orders and topology from the original FCHK", async () => {
      const bytes = new Uint8Array(
          readFileSync(
            join(
              process.cwd(),
              "src/renderer/wavefunction/reference/Gaussian/water_sto3g_hf_g03.fchk",
            ),
          ),
        ),
        sha = createHash("sha256").update(bytes).digest("hex"),
        service = new WavefunctionEngineService(
          resources,
          join(temporaryDirectory, "service"),
        );
      expect((await service.status()).multiwfn.available).toBe(true);
      const operations: WavefunctionOperation[] = [
        "orbital",
        "density",
        "spinDensity",
        "elf",
        "lol",
        "potential",
        "rdg",
        "interactionDensity",
        "mulliken",
        "lowdin",
        "hirshfeld",
        "cm5",
        "mayer",
        "wiberg",
        "qtaim",
        "espSurface",
        "nci",
        "igmh",
      ];
      for (const operation of operations) {
        const r = await service.calculate({
          jobID: randomUUID(),
          bytes,
          filename: "water.fchk",
          expectedSHA256: sha,
          operation,
          quality: 1,
          orbital: 5,
          fragments: [[1], [2, 3]],
        });
        expect(r.manifest.version).toBe("2026.10.18");
        expect(r.manifest.inputSHA256).toEqual([sha]);
        expect(r.log).toContain("Loaded input.fchk successfully!");
        if (operation === "orbital")
          expect(integral(r.volumes[0], 0, true)).toBeCloseTo(1, 2);
        if (operation === "density")
          expect(Math.abs(integral(r.volumes[0], 0) - 10)).toBeLessThan(0.7);
        if (operation === "spinDensity")
          expect(
            r.volumes[0].fields[0].values.every((v) => Math.abs(v) < 1e-9),
          ).toBe(true);
        if (["mulliken", "lowdin", "hirshfeld", "cm5"].includes(operation)) {
          expect(r.report!.rows).toHaveLength(3);
          expect(
            Math.abs(r.report!.rows.reduce((s, a) => s + a.values[0], 0)),
          ).toBeLessThan(0.002);
        }
        if (operation === "mulliken")
          expect(r.report!.rows[0].values[0]).toBeCloseTo(-0.38189777, 7);
        if (operation === "mayer")
          expect(r.report!.rows[0].values[0]).toBeCloseTo(0.94726545, 7);
        if (operation === "qtaim") {
          expect(
            r.report!.criticalPoints!.filter((c) => c.type === 2),
          ).toHaveLength(2);
          expect(r.report!.paths).toHaveLength(4);
        }
        if (["espSurface", "nci", "igmh"].includes(operation))
          expect(r.volumes[0].fields).toHaveLength(
            operation === "igmh" ? 4 : 2,
          );
      }
    }, 180000);
  },
);
