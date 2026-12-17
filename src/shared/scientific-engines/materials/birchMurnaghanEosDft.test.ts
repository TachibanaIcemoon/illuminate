import { describe, expect, it } from "vitest";
import {
  EV_PER_A3_TO_GPA,
  auditDftConvergenceGate,
  auditEncutConvergence,
  auditKMeshConvergence,
  computeEulerianStrain,
  evaluateBirchMurnaghanState,
  fitBirchMurnaghanEos,
  parseKMeshTriplet,
  solveBirchMurnaghanVolumeAtPressure,
} from "./birchMurnaghanEosDft.js";

/**
 * Independent textbook 3rd-order Birch-Murnaghan formula in terms of (V0/V)^(2/3)
 * (Birch, Phys. Rev. 71, 809, 1947) used as an external analytical reference in tests.
 */
function referenceBm3EnergyEv(
  volumeA3: number,
  v0A3: number,
  e0Ev: number,
  b0GPa: number,
  b0Prime: number,
): number {
  const b0EvA3 = b0GPa / EV_PER_A3_TO_GPA;
  const eta = Math.pow(v0A3 / volumeA3, 2 / 3);
  const etaMinus1 = eta - 1;
  return (
    e0Ev +
    ((9 * v0A3 * b0EvA3) / 16) *
      (Math.pow(etaMinus1, 3) * b0Prime + Math.pow(etaMinus1, 2) * (6 - 4 * eta))
  );
}

describe("birchMurnaghanEosDft — 3rd-Order Birch-Murnaghan EOS & DFT Convergence Auditor", () => {
  it("recovers exact diamond-cubic Silicon primitive-cell BM3 parameters and 1 eV/A^3 = 160.21766208 GPa conversion", () => {
    const a0True = 5.468; // Å (DFT-PBE Si conventional lattice constant)
    const v0True = Math.pow(a0True, 3) / 4; // 2-atom primitive FCC-Bravais cell
    const e0True = -10.8424; // eV (2 atoms)
    const b0GPaTrue = 88.6; // GPa
    const b0PrimeTrue = 4.24;

    // Deliberately unsorted volume scan across [-10%, +10%] around V0
    const scaleFactors = [1.06, 0.94, 1.0, 0.9, 1.1, 0.97, 1.03, 0.92, 1.08];
    const points = scaleFactors.map((s, idx) => {
      const v = v0True * s;
      return {
        volumeA3: v,
        energyEv: referenceBm3EnergyEv(v, v0True, e0True, b0GPaTrue, b0PrimeTrue),
        label: `strain-${idx}`,
      };
    });

    const fit = fitBirchMurnaghanEos(points, {
      atomCount: 2,
      cellType: "primitive-fcc",
    });

    expect(EV_PER_A3_TO_GPA).toBe(160.21766208);
    expect(fit.converged).toBe(true);
    expect(fit.eosOrder).toBe(3);
    expect(fit.v0A3).toBeCloseTo(v0True, 9);
    expect(fit.e0Ev).toBeCloseTo(e0True, 10);
    expect(fit.b0GPa).toBeCloseTo(b0GPaTrue, 8);
    expect(fit.b0GPa / fit.b0EvPerA3).toBeCloseTo(160.21766208, 8);
    expect(fit.b0Prime).toBeCloseTo(b0PrimeTrue, 8);
    expect(fit.cubicLatticeConstantA).toBeCloseTo(a0True, 9);
    expect(fit.v0PerAtomA3).toBeCloseTo(v0True / 2, 9);
    expect(fit.e0PerAtomEv).toBeCloseTo(e0True / 2, 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseMeVPerAtom).not.toBeNull();
    expect(fit.rmseMeVPerAtom!).toBeLessThan(1e-8);
    expect(fit.warnings).toHaveLength(0);
    // Points returned sorted ascending by volume
    for (let i = 1; i < fit.points.length; i++) {
      expect(fit.points[i]!.volumeA3).toBeGreaterThan(fit.points[i - 1]!.volumeA3);
    }
  });

  it("satisfies exact thermodynamic derivatives P = -dE/dV, B = -V*(dP/dV), and (dB/dP)|_{V0} = B0'", () => {
    const params = {
      v0A3: 18.72,
      e0Ev: -11.95,
      b0GPa: 162.4,
      b0Prime: 4.18,
    };

    const h = 1e-5; // Å^3 step for 4th-order central finite differences
    for (const scale of [0.88, 1.0, 1.08]) {
      const v = params.v0A3 * scale;
      const st = evaluateBirchMurnaghanState(v, params);

      const eM2 = evaluateBirchMurnaghanState(v - 2 * h, params).energyEv;
      const eM1 = evaluateBirchMurnaghanState(v - h, params).energyEv;
      const eP1 = evaluateBirchMurnaghanState(v + h, params).energyEv;
      const eP2 = evaluateBirchMurnaghanState(v + 2 * h, params).energyEv;
      const dEdV = (eM2 - 8 * eM1 + 8 * eP1 - eP2) / (12 * h);

      expect(st.pressureEvPerA3).toBeCloseTo(-dEdV, 9);
      expect(st.pressureGPa).toBeCloseTo(-dEdV * EV_PER_A3_TO_GPA, 7);

      const pM2 = evaluateBirchMurnaghanState(v - 2 * h, params).pressureGPa;
      const pM1 = evaluateBirchMurnaghanState(v - h, params).pressureGPa;
      const pP1 = evaluateBirchMurnaghanState(v + h, params).pressureGPa;
      const pP2 = evaluateBirchMurnaghanState(v + 2 * h, params).pressureGPa;
      const dPdV = (pM2 - 8 * pM1 + 8 * pP1 - pP2) / (12 * h);

      expect(st.bulkModulusGPa).toBeCloseTo(-v * dPdV, 6);
      expect(st.enthalpyEv).toBeCloseTo(st.energyEv + st.pressureEvPerA3 * v, 12);
    }

    // Check dB/dP at V = V0 equals B0'
    const dv = 1e-4;
    const stComp = evaluateBirchMurnaghanState(params.v0A3 - dv, params);
    const stExp = evaluateBirchMurnaghanState(params.v0A3 + dv, params);
    const dBdPAtV0 =
      (stComp.bulkModulusGPa - stExp.bulkModulusGPa) / (stComp.pressureGPa - stExp.pressureGPa);
    expect(dBdPAtV0).toBeCloseTo(params.b0Prime, 7);
  });

  it("refines noisy DFT energy-volume curves via Levenberg-Marquardt and reports valid 1-sigma uncertainties", () => {
    const v0True = 12.006; // FCC Cu primitive volume (Å^3)
    const e0True = -3.725; // eV
    const b0GPaTrue = 138.5; // GPa
    const b0PrimeTrue = 4.85;

    // Deterministic sub-meV FFT/SCF integration jitter (in eV) across 11 volumes
    const jitterEv = [1.2e-4, -1.5e-4, 0.9e-4, -1.1e-4, 1.4e-4, -0.8e-4, 1.0e-4, -1.3e-4, 0.7e-4, -0.9e-4, 1.1e-4];
    const points = jitterEv.map((noise, i) => {
      const frac = 0.9 + 0.02 * i; // 0.90 .. 1.10
      const v = v0True * frac;
      return {
        volumeA3: v,
        energyEv: referenceBm3EnergyEv(v, v0True, e0True, b0GPaTrue, b0PrimeTrue) + noise,
      };
    });

    const fit = fitBirchMurnaghanEos(points, { atomCount: 1, cellType: "primitive-fcc" });

    expect(fit.converged).toBe(true);
    expect(fit.v0A3).toBeCloseTo(v0True, 2);
    expect(fit.e0Ev).toBeCloseTo(e0True, 3);
    expect(Math.abs(fit.b0GPa - b0GPaTrue)).toBeLessThan(1.5);
    expect(Math.abs(fit.b0Prime - b0PrimeTrue)).toBeLessThan(0.25);
    expect(fit.rSquared).toBeGreaterThan(0.99995);
    expect(fit.rmseMeVPerAtom).not.toBeNull();
    expect(fit.rmseMeVPerAtom!).toBeLessThan(0.2);

    expect(fit.uncertainties).not.toBeNull();
    expect(fit.uncertainties!.v0StdErrA3).toBeGreaterThan(0);
    expect(fit.uncertainties!.v0StdErrA3).toBeLessThan(0.02);
    expect(fit.uncertainties!.b0StdErrGPa).toBeGreaterThan(0);
    expect(fit.uncertainties!.b0StdErrGPa).toBeLessThan(2.0);
    expect(fit.uncertainties!.b0PrimeStdErr).toBeGreaterThan(0);
  });

  it("supports constrained 2nd-order Birch-Murnaghan (fixedB0Prime = 4) and primitive-BCC lattice extraction", () => {
    const a0Bcc = 2.832; // BCC Fe lattice constant (Å)
    const v0Bcc = Math.pow(a0Bcc, 3) / 2;
    const e0Bcc = -8.312;
    const b0Bcc = 186.0;

    const points = [0.92, 0.96, 1.0, 1.04, 1.08].map((s) => {
      const v = v0Bcc * s;
      return {
        volumeA3: v,
        energyEv: referenceBm3EnergyEv(v, v0Bcc, e0Bcc, b0Bcc, 4.0),
      };
    });

    const fit = fitBirchMurnaghanEos(points, {
      fixedB0Prime: 4.0,
      atomCount: 1,
      cellType: "primitive-bcc",
    });

    expect(fit.eosOrder).toBe(2);
    expect(fit.converged).toBe(true);
    expect(fit.v0A3).toBeCloseTo(v0Bcc, 9);
    expect(fit.cubicLatticeConstantA).toBeCloseTo(a0Bcc, 9);
    expect(fit.b0GPa).toBeCloseTo(b0Bcc, 8);
    expect(fit.b0Prime).toBe(4.0);
    expect(fit.uncertainties).not.toBeNull();
    expect(fit.uncertainties!.b0PrimeStdErr).toBe(0);
  });

  it("inverts P(V) for target compression/tension pressures and preserves dH/dP = V enthalpy consistency", () => {
    const params = {
      v0A3: 40.88,
      e0Ev: -10.84,
      b0GPa: 92.0,
      b0Prime: 4.3,
    };

    const at0 = solveBirchMurnaghanVolumeAtPressure(0, params);
    expect(at0.volumeA3).toBeCloseTo(params.v0A3, 10);
    expect(at0.pressureGPa).toBeCloseTo(0, 10);

    const at30 = solveBirchMurnaghanVolumeAtPressure(30.0, params);
    expect(at30.volumeA3).toBeLessThan(params.v0A3);
    expect(at30.eulerianStrainF).toBeGreaterThan(0);
    expect(at30.pressureGPa).toBeCloseTo(30.0, 9);

    const atMinus4 = solveBirchMurnaghanVolumeAtPressure(-4.0, params);
    expect(atMinus4.volumeA3).toBeGreaterThan(params.v0A3);
    expect(atMinus4.eulerianStrainF).toBeLessThan(0);
    expect(atMinus4.pressureGPa).toBeCloseTo(-4.0, 9);

    // Numerical integral of V(P) dP from 0 to 30 GPa must match H(30 GPa) - H(0 GPa)
    const steps = 200;
    const dPGPa = 30.0 / steps;
    let integralEv = 0;
    for (let k = 0; k < steps; k++) {
      const pMid = (k + 0.5) * dPGPa;
      const vMid = solveBirchMurnaghanVolumeAtPressure(pMid, params).volumeA3;
      integralEv += vMid * (dPGPa / EV_PER_A3_TO_GPA);
    }
    expect(at30.enthalpyEv - at0.enthalpyEv).toBeCloseTo(integralEv, 5);

    // Extreme negative pressure past spinodal cavitation limit B(V) <= 0 must throw
    expect(() => solveBirchMurnaghanVolumeAtPressure(-80.0, params)).toThrow(/spinodal|stability|unreachable/i);
  });

  it("emits physical audit warnings when V0 is unbracketed or Eulerian strain |f| exceeds 0.10", () => {
    const v0True = 30.0;
    const e0True = -25.0;
    const b0True = 120.0;
    const b0PrimeTrue = 4.5;

    // Sample purely compressed volumes 0.68*V0 .. 0.88*V0 (V0 unbracketed, f(0.68*V0) ~ 0.146 > 0.10)
    const compressedOnly = [0.68, 0.73, 0.78, 0.83, 0.88].map((s) => {
      const v = v0True * s;
      return {
        volumeA3: v,
        energyEv: referenceBm3EnergyEv(v, v0True, e0True, b0True, b0PrimeTrue),
      };
    });

    expect(computeEulerianStrain(0.68 * v0True, v0True)).toBeGreaterThan(0.14);

    const fit = fitBirchMurnaghanEos(compressedOnly);
    expect(fit.v0A3).toBeCloseTo(v0True, 7);
    expect(fit.b0GPa).toBeCloseTo(b0True, 6);
    expect(fit.warnings.some((w) => w.includes("outside sampled volume bracket"))).toBe(true);
    expect(fit.warnings.some((w) => w.includes("Eulerian strain"))).toBe(true);
  });

  it("audits ENCUT meV/atom tail convergence and enforces 1.3 * ENMAX Pulay-stress EOS cutoff elevation", () => {
    // 8-atom oxide supercell, O_s/O pseudopotential ENMAX = 400 eV => Pulay-safe EOS cutoff = 520 eV
    // Reference total energy at 600 eV = -64.0000 eV (-8.0000 eV/atom)
    const encutScan = [
      { encutEv: 350, totalEnergyEv: -63.84 }, // +20.0 meV/atom
      { encutEv: 400, totalEnergyEv: -63.9744 }, // +3.20 meV/atom (> 1.0)
      { encutEv: 450, totalEnergyEv: -63.9948 }, // +0.65 meV/atom (<= 1.0, fixed-cell converged!)
      { encutEv: 500, totalEnergyEv: -63.998 }, // +0.25 meV/atom
      { encutEv: 550, totalEnergyEv: -63.9994 }, // +0.075 meV/atom
      { encutEv: 600, totalEnergyEv: -64.0 }, // 0.0 meV/atom reference
    ];

    const report = auditEncutConvergence(encutScan, {
      atomCount: 8,
      thresholdMeVPerAtom: 1.0,
      enmaxEv: 400,
    });

    expect(report.converged).toBe(true);
    expect(report.isMonotonicEnergy).toBe(true);
    expect(report.recommendedEncutEv).toBe(450);
    expect(report.residualAtRecommendedMeVPerAtom).toBeCloseTo(0.65, 6);
    expect(report.eosPulaySafeEncutEv).toBeCloseTo(520, 8);
    expect(report.eosPulayGatePassed).toBe(true);
    expect(report.recommendedEosEncutEv).toBeCloseTo(520, 8);

    // If scan stops at 500 eV (< 520 eV Pulay-safe threshold), Pulay EOS gate must block
    const truncatedReport = auditEncutConvergence(encutScan.slice(0, 4), {
      atomCount: 8,
      thresholdMeVPerAtom: 1.0,
      enmaxEv: 400,
    });
    expect(truncatedReport.eosPulayGatePassed).toBe(false);
    expect(truncatedReport.recommendedEosEncutEv).toBeNull();
  });

  it("rejects false zero-crossings in oscillatory metallic k-mesh series via tail-envelope gating", () => {
    // 2-atom hexagonal metal cell: [3.2, 3.2, 5.1] Å, reference at 16x16x12 = -14.20000 eV (-7.10000 eV/atom)
    const eRef = -14.2;
    const kSeries = [
      { kMesh: "4x4x3", totalEnergyEv: eRef + 2 * 0.0125, irreducibleKPoints: 8 }, // +12.50 meV/atom
      { kMesh: [6, 6, 4] as const, totalEnergyEv: eRef + 2 * 0.00025, irreducibleKPoints: 18 }, // +0.25 meV/atom FALSE CROSSING!
      { kMesh: "8×8×6", totalEnergyEv: eRef - 2 * 0.0024, irreducibleKPoints: 40 }, // -2.40 meV/atom SWING OUT!
      { kMesh: "10 10 8", totalEnergyEv: eRef + 2 * 0.00055, irreducibleKPoints: 75 }, // +0.55 meV/atom settled
      { kMesh: [12, 12, 9] as const, totalEnergyEv: eRef - 2 * 0.00018, irreducibleKPoints: 126 }, // -0.18 meV/atom settled
      { kMesh: "16x16x12", totalEnergyEv: eRef, irreducibleKPoints: 288 }, // 0.00 meV/atom reference
    ];

    const report = auditKMeshConvergence(kSeries, {
      atomCount: 2,
      thresholdMeVPerAtom: 1.0,
      latticeLengthsA: [3.2, 3.2, 5.1],
    });

    expect(parseKMeshTriplet("8×8×6")).toEqual([8, 8, 6]);
    expect(report.converged).toBe(true);
    expect(report.isOscillatory).toBe(true);
    // 6x6x4 has local error 0.25 meV/atom, but its tail max is 2.40 meV/atom at 8x8x6 => rejected!
    const pt664 = report.points.find((p) => p.kMeshLabel === "6x6x4")!;
    expect(pt664.absDiffFromRefMeVPerAtom).toBeCloseTo(0.25, 6);
    expect(pt664.tailMaxDiffMeVPerAtom).toBeCloseTo(2.4, 6);
    expect(pt664.withinGate).toBe(false);

    // 10x10x8 is the coarsest grid whose entire denser tail stays within 1.0 meV/atom
    expect(report.recommendedKMeshLabel).toBe("10x10x8");
    expect(report.recommendedKppa).toBe(10 * 10 * 8 * 2);
    expect(report.residualAtRecommendedMeVPerAtom).toBeCloseTo(0.55, 6);
    const expectedSpacing = Math.max(
      (2 * Math.PI) / (3.2 * 10),
      (2 * Math.PI) / (3.2 * 10),
      (2 * Math.PI) / (5.1 * 8),
    );
    expect(report.recommendedMaxKSpacingPerA).toBeCloseTo(expectedSpacing, 10);
  });

  it("evaluates combined auditDftConvergenceGate error bounds and blocks unconverged DFT setups", () => {
    const passingGate = auditDftConvergenceGate({
      atomCount: 4,
      thresholdMeVPerAtom: 1.0,
      enmaxEv: 320, // 1.3 * 320 = 416 eV
      encutSeries: [
        { encutEv: 350, totalEnergyEv: -20.016 }, // +4.0 meV/atom
        { encutEv: 450, totalEnergyEv: -20.0024 }, // +0.60 meV/atom
        { encutEv: 550, totalEnergyEv: -20.0 },
      ],
      kMeshSeries: [
        { kMesh: "4x4x4", totalEnergyEv: -20.012 }, // +3.0 meV/atom
        { kMesh: "6x6x6", totalEnergyEv: -20.0032 }, // +0.80 meV/atom
        { kMesh: "8x8x8", totalEnergyEv: -20.0 },
      ],
    });

    expect(passingGate.gatePassed).toBe(true);
    expect(passingGate.blockingReasons).toHaveLength(0);
    expect(passingGate.combinedLinearErrorBoundMeVPerAtom).toBeCloseTo(0.6 + 0.8, 6);
    expect(passingGate.combinedQuadratureErrorMeVPerAtom).toBeCloseTo(Math.hypot(0.6, 0.8), 6);

    const failingGate = auditDftConvergenceGate({
      atomCount: 4,
      thresholdMeVPerAtom: 0.5, // tighter 0.5 meV/atom phonon/EOS gate
      encutSeries: [
        { encutEv: 400, totalEnergyEv: -20.0036 }, // 0.90 meV/atom > 0.5
        { encutEv: 500, totalEnergyEv: -20.0 }, // only reference point <= 0.5, no higher verification point!
      ],
    });

    expect(failingGate.gatePassed).toBe(false);
    expect(failingGate.combinedLinearErrorBoundMeVPerAtom).toBeNull();
    expect(failingGate.blockingReasons.length).toBeGreaterThan(0);

    // Input guardrails
    expect(() => fitBirchMurnaghanEos([{ volumeA3: 10, energyEv: -1 }])).toThrow(/at least 4/i);
    expect(() => computeEulerianStrain(-5, 20)).toThrow(/positive/i);
    expect(() => parseKMeshTriplet("8x0x8")).toThrow(/positive integers/i);
  });
});
