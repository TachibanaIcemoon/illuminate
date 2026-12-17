import { describe, expect, it } from "vitest";
import {
  ANGSTROM3_TO_CM3,
  AVOGADRO_CONSTANT_PER_MOL,
  CU_KALPHA1_WAVELENGTH_A,
  MO_KALPHA1_WAVELENGTH_A,
  analyzeUnitCellCrystallography,
  computeDhklBatch,
  computeDhklSpacing,
  computeTheoreticalDensityAndPorosity,
  computeUnitCellMetrics,
  solveFormulaUnitsZ,
} from "./unitCellMetricTensorDensity.js";

describe("unitCellMetricTensorDensity crystallographic engine", () => {
  it("evaluates diamond-cubic silicon (NIST SRM 640f) G, G*, d_hkl, 2theta, rho_calc, and tetrahedral void porosity", () => {
    const aSi = 5.4311946;
    const molarMassSi = 28.085;
    const rCovalentSi = (Math.sqrt(3) / 8) * aSi; // exact nearest-neighbor contact d_nn / 2 = sqrt(3)*a/8

    const report = analyzeUnitCellCrystallography({
      cell: { a: aSi },
      reflections: [
        [1, 1, 1],
        [2, 2, 0],
        [3, 1, 1],
        [4, 0, 0],
      ],
      wavelengthA: CU_KALPHA1_WAVELENGTH_A,
      formulaMolarMassGPerMol: molarMassSi,
      formulaUnitsZ: 8,
      atomSpheres: [{ label: "Si", radiusA: rCovalentSi, countPerUnitCell: 8 }],
    });

    const { metrics, reflections, densityAndPorosity } = report;
    expect(metrics.metricCrystalSystem).toBe("cubic");
    expect(metrics.volumeA3).toBeCloseTo(aSi ** 3, 10);
    expect(metrics.inversionIdentityResidual).toBeLessThan(1e-15);

    // Exact zero off-diagonal entries for 90° orthogonal axes
    expect(metrics.directMetricTensorA2[0][1]).toBe(0);
    expect(metrics.directMetricTensorA2[0][2]).toBe(0);
    expect(metrics.directMetricTensorA2[1][2]).toBe(0);
    expect(metrics.reciprocalMetricTensorInvA2[0][1]).toBe(0);
    expect(metrics.directMetricTensorA2[0][0]).toBeCloseTo(aSi * aSi, 10);
    expect(metrics.reciprocalMetricTensorInvA2[0][0]).toBeCloseTo(
      1 / (aSi * aSi),
      12,
    );

    const expectedH2K2L2 = [3, 8, 11, 16];
    expectedH2K2L2.forEach((nSq, idx) => {
      const expectedD = aSi / Math.sqrt(nSq);
      const expectedTwoTheta =
        (2 *
          Math.asin(CU_KALPHA1_WAVELENGTH_A / (2 * expectedD)) *
          180) /
        Math.PI;
      expect(reflections[idx].dSpacingA).toBeCloseTo(expectedD, 12);
      expect(reflections[idx].isObservable).toBe(true);
      expect(reflections[idx].twoThetaDeg).toBeCloseTo(expectedTwoTheta, 10);
    });

    expect(densityAndPorosity).not.toBeNull();
    const expectedRhoSi =
      (8 * molarMassSi) /
      (AVOGADRO_CONSTANT_PER_MOL * aSi ** 3 * ANGSTROM3_TO_CM3);
    expect(densityAndPorosity!.rhoCalcGPerCm3).toBeCloseTo(expectedRhoSi, 10);
    expect(densityAndPorosity!.rhoCalcGPerCm3).toBeCloseTo(2.329, 3);

    const expectedDiamondApf = (Math.sqrt(3) * Math.PI) / 16;
    expect(densityAndPorosity!.atomicPackingFactor).toBeCloseTo(
      expectedDiamondApf,
      12,
    );
    expect(densityAndPorosity!.crystallographicVoidFraction).toBeCloseTo(
      1 - expectedDiamondApf,
      12,
    );
    expect(densityAndPorosity!.voidPorosityFraction).toBeCloseTo(
      1 - expectedDiamondApf,
      12,
    );
  });

  it("matches independent 3D Cartesian vector & cross-product algebra for general triclinic chalcanthite (CuSO4·5H2O)", () => {
    const a = 6.12;
    const b = 10.7;
    const c = 5.97;
    const alpha = 82.27;
    const beta = 107.26;
    const gamma = 102.67;

    const metrics = computeUnitCellMetrics({
      a,
      b,
      c,
      alpha,
      beta,
      gamma,
    });

    expect(metrics.metricCrystalSystem).toBe("triclinic");
    expect(metrics.inversionIdentityResidual).toBeLessThan(1e-15);

    // Construct direct 3D Cartesian basis vectors {aVec, bVec, cVec} independently
    const deg = Math.PI / 180;
    const cosA = Math.cos(alpha * deg);
    const cosB = Math.cos(beta * deg);
    const cosG = Math.cos(gamma * deg);
    const sinG = Math.sin(gamma * deg);

    const aVec = [a, 0, 0] as const;
    const bVec = [b * cosG, b * sinG, 0] as const;
    const cx = c * cosB;
    const cy = (c * (cosA - cosB * cosG)) / sinG;
    const cz = Math.sqrt(c * c - cx * cx - cy * cy);
    const cVec = [cx, cy, cz] as const;

    const dot = (u: readonly number[], v: readonly number[]): number =>
      u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const cross = (
      u: readonly number[],
      v: readonly number[],
    ): readonly [number, number, number] => [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];

    const basis = [aVec, bVec, cVec];
    const tripleProductV = dot(aVec, cross(bVec, cVec));
    expect(metrics.volumeA3).toBeCloseTo(tripleProductV, 10);
    expect(metrics.detDirectMetricA6).toBeCloseTo(tripleProductV ** 2, 7);

    const aStarVec = cross(bVec, cVec).map((x) => x / tripleProductV);
    const bStarVec = cross(cVec, aVec).map((x) => x / tripleProductV);
    const cStarVec = cross(aVec, bVec).map((x) => x / tripleProductV);
    const recBasis = [aStarVec, bStarVec, cStarVec];

    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        expect(metrics.directMetricTensorA2[i][j]).toBeCloseTo(
          dot(basis[i], basis[j]),
          10,
        );
        expect(metrics.reciprocalMetricTensorInvA2[i][j]).toBeCloseTo(
          dot(recBasis[i], recBasis[j]),
          12,
        );
      }
    }

    expect(metrics.reciprocalCell.aStarInvA).toBeCloseTo(
      Math.hypot(...aStarVec),
      12,
    );
    expect(metrics.reciprocalCell.bStarInvA).toBeCloseTo(
      Math.hypot(...bStarVec),
      12,
    );
    expect(metrics.reciprocalCell.cStarInvA).toBeCloseTo(
      Math.hypot(...cStarVec),
      12,
    );

    // Verify mixed-sign triclinic reflections against |h*a* + k*b* + l*c*|
    for (const [h, k, l] of [
      [1, -2, 1],
      [-2, 1, 2],
      [1, 3, -1],
    ] as const) {
      const gHklVec = [
        h * aStarVec[0] + k * bStarVec[0] + l * cStarVec[0],
        h * aStarVec[1] + k * bStarVec[1] + l * cStarVec[1],
        h * aStarVec[2] + k * bStarVec[2] + l * cStarVec[2],
      ];
      const expectedD = 1 / Math.hypot(...gHklVec);
      const res = computeDhklSpacing({
        cell: metrics,
        hkl: { h, k, l },
        wavelengthA: CU_KALPHA1_WAVELENGTH_A,
      });
      expect(res.dSpacingA).toBeCloseTo(expectedD, 12);
      expect(res.scatteringVectorQInvA).toBeCloseTo(
        (2 * Math.PI) / expectedD,
        11,
      );
    }

    const density = computeTheoreticalDensityAndPorosity({
      cell: metrics,
      formulaMolarMassGPerMol: 249.685, // CuSO4·5H2O
      formulaUnitsZ: 2,
    });
    const expectedChalcanthiteRho =
      (2 * 249.685) /
      (AVOGADRO_CONSTANT_PER_MOL * tripleProductV * ANGSTROM3_TO_CM3);
    expect(density.rhoCalcGPerCm3).toBeCloseTo(expectedChalcanthiteRho, 12);
    expect(density.rhoCalcGPerCm3).toBeCloseTo(2.283, 3);
  });

  it("computes hexagonal alpha-Al2O3 (corundum) gamma*=60°, closed-form d_hkl, and sintered ceramic bulk porosity", () => {
    const a = 4.759;
    const c = 12.991;
    const metrics = computeUnitCellMetrics({
      a,
      b: a,
      c,
      alphaDeg: 90,
      betaDeg: 90,
      gammaDeg: 120,
    });

    expect(metrics.metricCrystalSystem).toBe("hexagonal");
    expect(metrics.volumeA3).toBeCloseTo((Math.sqrt(3) / 2) * a * a * c, 10);
    expect(metrics.reciprocalCell.alphaStarDeg).toBe(90);
    expect(metrics.reciprocalCell.betaStarDeg).toBe(90);
    expect(metrics.reciprocalCell.gammaStarDeg).toBeCloseTo(60, 11);

    const hkls: ReadonlyArray<readonly [number, number, number]> = [
      [1, 0, 4],
      [1, 1, 6],
      [0, 1, 2],
      [1, 1, 3],
    ];
    const sorted = computeDhklBatch(metrics, hkls, {
      sortByDSpacingDesc: true,
    });
    // Sorted descending by d_hkl => (012) > (104) > (113) > (116)
    expect([sorted[0].h, sorted[0].k, sorted[0].l]).toEqual([0, 1, 2]);
    expect([sorted[3].h, sorted[3].k, sorted[3].l]).toEqual([1, 1, 6]);

    for (const r of sorted) {
      const expectedInvD2 =
        (4 / 3) * ((r.h * r.h + r.h * r.k + r.k * r.k) / (a * a)) +
        (r.l * r.l) / (c * c);
      expect(r.invDSquaredInvA2).toBeCloseTo(expectedInvD2, 12);
      expect(r.dSpacingA).toBeCloseTo(1 / Math.sqrt(expectedInvD2), 12);
    }

    const sinteredBulkDensity = 3.748; // ~94.0% dense sintered alumina pellet
    const dens = computeTheoreticalDensityAndPorosity({
      cell: metrics,
      formulaMolarMassGPerMol: 101.961,
      formulaUnitsZ: 6,
      bulkOrMeasuredDensityGPerCm3: sinteredBulkDensity,
    });
    expect(dens.rhoCalcGPerCm3).toBeCloseTo(3.987, 3);
    expect(dens.relativeDensityFraction).toBeCloseTo(
      sinteredBulkDensity / dens.rhoCalcGPerCm3,
      12,
    );
    expect(dens.bulkVoidPorosityFraction).toBeCloseTo(
      1 - sinteredBulkDensity / dens.rhoCalcGPerCm3,
      12,
    );
    expect(dens.voidPorosityFraction).toBeCloseTo(
      1 - sinteredBulkDensity / dens.rhoCalcGPerCm3,
      12,
    );
  });

  it("resolves monoclinic baddeleyite ZrO2 (-1 1 1) vs (1 1 1) Bragg peak splitting", () => {
    const a = 5.1477;
    const b = 5.203;
    const c = 5.3156;
    const beta = 99.23;

    const metrics = computeUnitCellMetrics({ a, b, c, betaDeg: beta });
    expect(metrics.metricCrystalSystem).toBe("monoclinic");
    expect(metrics.volumeA3).toBeCloseTo(
      a * b * c * Math.sin((beta * Math.PI) / 180),
      10,
    );
    expect(metrics.reciprocalCell.betaStarDeg).toBeCloseTo(180 - beta, 10);

    const minus111 = computeDhklSpacing({ cell: metrics, hkl: [-1, 1, 1] });
    const plus111 = computeDhklSpacing({ cell: metrics, hkl: [1, 1, 1] });

    // Closed-form monoclinic 1/d^2 = (h^2/a^2 + l^2/c^2 - 2hl cos(beta)/(ac))/sin^2(beta) + k^2/b^2
    const sinB = Math.sin((beta * Math.PI) / 180);
    const cosB = Math.cos((beta * Math.PI) / 180);
    const monoInvD2 = (h: number, k: number, l: number): number =>
      (1 / (sinB * sinB)) *
        ((h * h) / (a * a) + (l * l) / (c * c) - (2 * h * l * cosB) / (a * c)) +
      (k * k) / (b * b);

    expect(minus111.invDSquaredInvA2).toBeCloseTo(monoInvD2(-1, 1, 1), 12);
    expect(plus111.invDSquaredInvA2).toBeCloseTo(monoInvD2(1, 1, 1), 12);

    // Classic diagnostic m-ZrO2 signature: d_(-111) ~ 3.1628 Å (2θ ~ 28.19°) > d_(111) ~ 2.8394 Å (2θ ~ 31.48°)
    const expectedDMinus111 = 1 / Math.sqrt(monoInvD2(-1, 1, 1));
    const expectedDPlus111 = 1 / Math.sqrt(monoInvD2(1, 1, 1));
    expect(minus111.dSpacingA).toBeCloseTo(expectedDMinus111, 12);
    expect(plus111.dSpacingA).toBeCloseTo(expectedDPlus111, 12);
    expect(minus111.dSpacingA).toBeCloseTo(3.1628, 4);
    expect(plus111.dSpacingA).toBeCloseTo(2.8394, 4);
    expect(minus111.twoThetaDeg!).toBeCloseTo(
      (2 * Math.asin(CU_KALPHA1_WAVELENGTH_A / (2 * expectedDMinus111)) * 180) /
        Math.PI,
      10,
    );
    expect(plus111.twoThetaDeg!).toBeCloseTo(
      (2 * Math.asin(CU_KALPHA1_WAVELENGTH_A / (2 * expectedDPlus111)) * 180) /
        Math.PI,
      10,
    );
  });

  it("classifies tetragonal, orthorhombic, and trigonal (rhombohedral) metric symmetries accurately", () => {
    const rutile = computeUnitCellMetrics({ a: 4.5937, b: 4.5937, c: 2.9587 });
    expect(rutile.metricCrystalSystem).toBe("tetragonal");
    expect(rutile.volumeA3).toBeCloseTo(4.5937 * 4.5937 * 2.9587, 10);

    const olivine = computeUnitCellMetrics({ a: 4.756, b: 10.207, c: 5.98 });
    expect(olivine.metricCrystalSystem).toBe("orthorhombic");
    expect(olivine.volumeA3).toBeCloseTo(4.756 * 10.207 * 5.98, 10);

    const bfoRhombohedral = computeUnitCellMetrics({
      a: 5.634,
      b: 5.634,
      c: 5.634,
      alpha: 59.35,
      beta: 59.35,
      gamma: 59.35,
    });
    expect(bfoRhombohedral.metricCrystalSystem).toBe("trigonal");
    const cosR = Math.cos((59.35 * Math.PI) / 180);
    const expectedRhomboVol =
      5.634 ** 3 * Math.sqrt(1 - 3 * cosR * cosR + 2 * cosR ** 3);
    expect(bfoRhombohedral.volumeA3).toBeCloseTo(expectedRhomboVol, 10);
  });

  it("solves integer formula units Z from experimental pycnometric density for NaCl and monoclinic paracetamol", () => {
    // Rock-salt NaCl: a = 5.6402 Å, M = 58.443 g/mol, rho_meas = 2.163 g/cm3 => Z = 4
    const naclZ = solveFormulaUnitsZ({
      cell: { a: 5.6402 },
      formulaMolarMassGPerMol: 58.443,
      measuredDensityGPerCm3: 2.163,
    });
    expect(naclZ.zRounded).toBe(4);
    expect(naclZ.zExact).toBeCloseTo(4, 2);
    expect(naclZ.theoreticalDensityAtRoundedZGPerCm3).toBeCloseTo(2.1637, 3);

    // Monoclinic Paracetamol Form I: a=7.10, b=9.38, c=11.71 Å, beta=97.4°, M=151.163 g/mol, rho_meas=1.293 g/cm3 => Z = 4
    const paracetamol = computeTheoreticalDensityAndPorosity({
      cell: { a: 7.1, b: 9.38, c: 11.71, beta: 97.4 },
      formulaMolarMassGPerMol: 151.163,
      bulkOrMeasuredDensityGPerCm3: 1.293,
    });
    expect(paracetamol.zWasInferredFromDensity).toBe(true);
    expect(paracetamol.formulaUnitsZ).toBe(4);
    expect(paracetamol.zFromBulkOrMeasuredDensity!).toBeCloseTo(4, 1);
    expect(paracetamol.rhoCalcGPerCm3).toBeCloseTo(1.298, 2);
  });

  it("reproduces exact analytical hard-sphere packing and void porosity fractions for SC, BCC, and FCC Bravais lattices", () => {
    const a = 4.0;

    const sc = computeTheoreticalDensityAndPorosity({
      cell: { a },
      formulaMolarMassGPerMol: 100,
      formulaUnitsZ: 1,
      atomSpheres: [{ radiusA: a / 2, countPerUnitCell: 1 }],
    });
    expect(sc.atomicPackingFactor).toBeCloseTo(Math.PI / 6, 12);
    expect(sc.voidPorosityFraction).toBeCloseTo(1 - Math.PI / 6, 12);

    const bcc = computeTheoreticalDensityAndPorosity({
      cell: { a },
      formulaMolarMassGPerMol: 100,
      formulaUnitsZ: 2,
      atomSpheres: [{ radiusA: (Math.sqrt(3) / 4) * a, countPerUnitCell: 2 }],
    });
    expect(bcc.atomicPackingFactor).toBeCloseTo(
      (Math.sqrt(3) * Math.PI) / 8,
      12,
    );
    expect(bcc.voidPorosityFraction).toBeCloseTo(
      1 - (Math.sqrt(3) * Math.PI) / 8,
      12,
    );

    const fcc = computeTheoreticalDensityAndPorosity({
      cell: { a },
      formulaMolarMassGPerMol: 100,
      formulaUnitsZ: 4,
      atomSpheres: [{ radiusA: (Math.sqrt(2) / 4) * a, countPerUnitCell: 4 }],
    });
    expect(fcc.atomicPackingFactor).toBeCloseTo(
      Math.PI / (3 * Math.sqrt(2)),
      12,
    );
    expect(fcc.voidPorosityFraction).toBeCloseTo(
      1 - Math.PI / (3 * Math.sqrt(2)),
      12,
    );
  });

  it("evaluates microporous MOF-5 (Zn4O(BDC)3) crystal density, specific pore volume, and compacted pellet total void porosity", () => {
    const aMof5 = 25.832;
    const vCell = aMof5 ** 3;
    const frameworkOccupiedFraction = 0.208; // 79.2% intracrystalline void fraction
    const pelletBulkDensity = 0.45; // g/cm3 compacted MOF-5 pellet with interparticle macropores

    const res = computeTheoreticalDensityAndPorosity({
      cell: { a: aMof5 },
      formulaMolarMassGPerMol: 769.87, // Zn4O(C8H4O4)3
      formulaUnitsZ: 8,
      occupiedVolumePerCellA3: frameworkOccupiedFraction * vCell,
      bulkOrMeasuredDensityGPerCm3: pelletBulkDensity,
    });

    expect(res.rhoCalcGPerCm3).toBeCloseTo(0.5935, 3);
    expect(res.crystallographicVoidFraction).toBeCloseTo(0.792, 12);
    expect(res.specificCrystallographicVoidVolumeCm3PerG).toBeCloseTo(
      0.792 / res.rhoCalcGPerCm3,
      10,
    );

    const expectedBulkPorosity = 1 - pelletBulkDensity / res.rhoCalcGPerCm3;
    expect(res.bulkVoidPorosityFraction).toBeCloseTo(expectedBulkPorosity, 12);
    // Hierarchical total void fraction = 1 - (1 - phi_bulk) * (1 - phi_crystal)
    expect(res.voidPorosityFraction).toBeCloseTo(
      1 - (1 - expectedBulkPorosity) * frameworkOccupiedFraction,
      12,
    );
  });

  it("flags reflections outside the Cu Kalpha1 Ewald sphere while resolving them under Mo Kalpha1 and rejects non-physical cells", () => {
    const siCell = { a: 5.4311946 };

    // Si (800): d_800 = 0.6789 Å < lambda_Cu / 2 = 0.7703 Å => outside Cu Kalpha1 Ewald sphere
    const cu800 = computeDhklSpacing({
      cell: siCell,
      hkl: [8, 0, 0],
      wavelengthA: CU_KALPHA1_WAVELENGTH_A,
    });
    expect(cu800.dSpacingA).toBeCloseTo(5.4311946 / 8, 12);
    expect(cu800.sinTheta).toBeGreaterThan(1);
    expect(cu800.isObservable).toBe(false);
    expect(cu800.thetaDeg).toBeNull();
    expect(cu800.twoThetaDeg).toBeNull();

    // Under Mo Kalpha1 (0.709319 Å), lambda_Mo / 2 = 0.3547 Å < d_800 => observable!
    const mo800 = computeDhklSpacing({
      cell: siCell,
      hkl: [8, 0, 0],
      wavelengthA: MO_KALPHA1_WAVELENGTH_A,
    });
    expect(mo800.isObservable).toBe(true);
    expect(mo800.twoThetaDeg).not.toBeNull();
    expect(mo800.twoThetaDeg!).toBeCloseTo(62.99, 2);

    // Coplanar angles: alpha + beta + gamma = 360° => V = 0
    expect(() =>
      computeUnitCellMetrics({
        a: 5,
        b: 5,
        c: 5,
        alpha: 120,
        beta: 120,
        gamma: 120,
      }),
    ).toThrow(RangeError);

    // Violated trihedral triangle inequality: alpha + beta < gamma
    expect(() =>
      computeUnitCellMetrics({
        a: 5,
        b: 5,
        c: 5,
        alpha: 30,
        beta: 40,
        gamma: 80,
      }),
    ).toThrow(RangeError);

    // Origin (0, 0, 0) has no interplanar spacing
    expect(() => computeDhklSpacing({ cell: siCell, hkl: [0, 0, 0] })).toThrow(
      RangeError,
    );

    // Occupied volume exceeding unit-cell volume
    expect(() =>
      computeTheoreticalDensityAndPorosity({
        volumeA3: 100,
        formulaMolarMassGPerMol: 50,
        formulaUnitsZ: 2,
        occupiedVolumePerCellA3: 105,
      }),
    ).toThrow(RangeError);
  });
});
