import { describe, expect, it } from "vitest";
import {
  ELEMENTARY_CHARGE_C,
  HC_EV_NM,
  IUPAC_NHE_VACUUM_OFFSET_EV,
  VACUUM_PERMITTIVITY_F_PER_CM,
  analyzeMottSchottkyBandDiagram,
  computeEffectiveDensityOfStatesCm3,
  computeSemiconductorBandEdges,
  computeThermalVoltageV,
  type MottSchottkyPointInput,
} from "./mottSchottkyBandDiagram.js";

/**
 * Helper to synthesize exact physical space-charge areal capacitance C_sc/A (F cm^-2)
 * from the Poisson-Boltzmann depletion Mott-Schottky equation.
 */
function synthesizeDepletionCapacitanceFPerCm2(params: {
  potentialV: number;
  flatBandV: number;
  carrierDensityCm3: number;
  dielectricConstant: number;
  carrierType: "n-type" | "p-type";
  temperatureK?: number;
}): number {
  const vt = computeThermalVoltageV(params.temperatureK ?? 298.15);
  const deltaPhi =
    params.carrierType === "n-type"
      ? params.potentialV - params.flatBandV - vt
      : params.flatBandV - params.potentialV - vt;
  if (deltaPhi <= 0) {
    throw new Error("Test potential does not lie inside the depletion regime.");
  }
  const invC2 =
    (2 /
      (params.dielectricConstant *
        VACUUM_PERMITTIVITY_F_PER_CM *
        ELEMENTARY_CHARGE_C *
        params.carrierDensityCm3)) *
    deltaPhi;
  return 1 / Math.sqrt(invC2);
}

describe("mottSchottkyBandDiagram scientific engine", () => {
  it("recovers n-type TiO2 flat-band potential (with -k_B T / e shift), donor density N_D, and water-splitting band straddling", () => {
    const temperatureK = 298.15;
    const pH = 6.8;
    const epsR = 55.0; // Anatase TiO2
    const trueEfbVsAgAgCl = -0.62; // V vs Ag/AgCl (sat. KCl, +0.197 V vs NHE)
    const trueNdCm3 = 2.5e19;
    const ncCm3 = 2.5e20; // N_C / N_D = 10 => ΔE_CB = V_T * ln(10)
    const bandGapEv = 3.2;

    const potentialsVsAgAgCl = [-0.4, -0.3, -0.2, -0.1, 0.0, 0.15, 0.3];
    const points: MottSchottkyPointInput[] = potentialsVsAgAgCl.map((eV) => {
      const cFPerCm2 = synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: trueEfbVsAgAgCl,
        carrierDensityCm3: trueNdCm3,
        dielectricConstant: epsR,
        carrierType: "n-type",
        temperatureK,
      });
      return {
        potentialV: eV,
        capacitanceUfPerCm2: cFPerCm2 * 1e6,
      };
    });

    const result = analyzeMottSchottkyBandDiagram({
      points,
      dielectricConstant: epsR,
      referenceElectrode: "Ag/AgCl_sat",
      pH,
      temperatureK,
      bandGapEv,
      effectiveDensityOfStatesCm3: ncCm3,
      materialName: "Anatase TiO2",
    });

    const vt = computeThermalVoltageV(temperatureK);
    const nernstSlope = vt * Math.LN10;
    const expectedEfbNhe = trueEfbVsAgAgCl + 0.197;
    const expectedEfbRhe = expectedEfbNhe + nernstSlope * pH;

    expect(result.conductivityType).toBe("n-type");
    expect(result.primaryBranch.rSquared).toBeCloseTo(1.0, 10);
    expect(result.primaryBranch.xInterceptPotentialV).toBeCloseTo(
      trueEfbVsAgAgCl + vt,
      9,
    );
    expect(result.primaryBranch.appliedThermalShiftV).toBeCloseTo(-vt, 10);
    expect(result.primaryBranch.flatBandPotentialV).toBeCloseTo(
      trueEfbVsAgAgCl,
      9,
    );
    expect(result.primaryBranch.flatBandPotentialVvsNHE).toBeCloseTo(
      expectedEfbNhe,
      9,
    );
    expect(result.primaryBranch.flatBandPotentialVvsRHE).toBeCloseTo(
      expectedEfbRhe,
      9,
    );
    expect(
      Math.abs(result.primaryBranch.carrierDensityCm3 - trueNdCm3) / trueNdCm3,
    ).toBeLessThan(1e-9);
    expect(result.primaryBranch.donorDensityCm3! / trueNdCm3).toBeCloseTo(
      1.0,
      10,
    );
    expect(result.primaryBranch.acceptorDensityCm3).toBeNull();
    expect(result.primaryBranch.debyeLengthNm).toBeGreaterThan(1.5);
    expect(result.primaryBranch.debyeLengthNm).toBeLessThan(2.5);

    // Band-edge check: N_C / N_D = 10 => E_CB = E_fb - V_T * ln(10)
    expect(result.bandEdges).not.toBeNull();
    expect(result.bandEdges!.majorityCarrierBandOffsetV).toBeCloseTo(
      nernstSlope,
      9,
    );
    expect(result.bandEdges!.conductionBandVvsNHE).toBeCloseTo(
      expectedEfbNhe - nernstSlope,
      9,
    );
    expect(result.bandEdges!.valenceBandVvsNHE).toBeCloseTo(
      expectedEfbNhe - nernstSlope + bandGapEv,
      9,
    );
    expect(result.bandEdges!.conductionBandEvVsVacuum).toBeCloseTo(
      -IUPAC_NHE_VACUUM_OFFSET_EV - (expectedEfbNhe - nernstSlope),
      9,
    );
    expect(result.canDriveHer).toBe(true);
    expect(result.canDriveOer).toBe(true);
    expect(result.straddlesOverallWaterSplitting).toBe(true);
  });

  it("recovers p-type Cu2O acceptor density N_A and +k_B T / e flat-band potential from single-frequency EIS (-Z'') data", () => {
    const temperatureK = 298.15;
    const pH = 7.0;
    const epsR = 7.6; // Cu2O
    const areaCm2 = 0.25;
    const frequencyHz = 1000;
    const trueEfbVsRhe = 0.45; // V vs RHE
    const trueNaCm3 = 4.0e17;
    const bandGapEv = 2.05;
    const fixedOffsetV = 0.12;

    // p-type depletion lies at E < E_fb - V_T
    const potentialsVsRhe = [-0.25, -0.15, -0.05, 0.05, 0.15, 0.25, 0.32];
    const points: MottSchottkyPointInput[] = potentialsVsRhe.map((eV) => {
      const cAreal = synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: trueEfbVsRhe,
        carrierDensityCm3: trueNaCm3,
        dielectricConstant: epsR,
        carrierType: "p-type",
        temperatureK,
      });
      const cTotal = cAreal * areaCm2;
      const zImagNegOhm = 1 / (2 * Math.PI * frequencyHz * cTotal);
      return {
        potentialV: eV,
        zImagNegOhm,
      };
    });

    const result = analyzeMottSchottkyBandDiagram({
      points,
      dielectricConstant: epsR,
      areaCm2,
      frequencyHz,
      referenceElectrode: "RHE",
      pH,
      temperatureK,
      bandGapEv,
      majorityBandOffsetV: fixedOffsetV,
      redoxPreset: "co2rr",
      materialName: "p-Cu2O",
    });

    const vt = computeThermalVoltageV(temperatureK);
    expect(result.conductivityType).toBe("p-type");
    expect(result.primaryBranch.slopeCm4PerF2V).toBeLessThan(0);
    expect(result.primaryBranch.xInterceptPotentialV).toBeCloseTo(
      trueEfbVsRhe - vt,
      9,
    );
    expect(result.primaryBranch.appliedThermalShiftV).toBeCloseTo(vt, 10);
    expect(result.primaryBranch.flatBandPotentialV).toBeCloseTo(
      trueEfbVsRhe,
      9,
    );
    expect(
      Math.abs(result.primaryBranch.carrierDensityCm3 - trueNaCm3) / trueNaCm3,
    ).toBeLessThan(1e-9);
    expect(result.primaryBranch.acceptorDensityCm3! / trueNaCm3).toBeCloseTo(
      1.0,
      10,
    );
    expect(result.primaryBranch.donorDensityCm3).toBeNull();

    // p-Cu2O band edges: E_VB = 0.45 + 0.12 = +0.57 V vs RHE (< 1.229 V OER!), E_CB = 0.57 - 2.05 = -1.48 V vs RHE
    expect(result.bandEdges!.valenceBandVvsRHE).toBeCloseTo(0.57, 8);
    expect(result.bandEdges!.conductionBandVvsRHE).toBeCloseTo(-1.48, 8);
    expect(result.canDriveHer).toBe(true);
    expect(result.canDriveOer).toBe(false);
    expect(result.straddlesOverallWaterSplitting).toBe(false);

    const co2ToCo = result.redoxCouples.find((c) => c.id === "CO2_CO")!;
    const oer = result.redoxCouples.find((c) => c.id === "OER")!;
    expect(co2ToCo.potentialVvsRHE).toBeCloseTo(-0.106, 6);
    expect(co2ToCo.thermodynamicallyFeasible).toBe(true);
    expect(co2ToCo.drivingForceEv).toBeCloseTo(-0.106 - -1.48, 6);
    expect(oer.thermodynamicallyFeasible).toBe(false);
    expect(oer.drivingForceEv).toBeLessThan(0);
  });

  it("detects V-shaped p-n heterojunction (p-Cu2O / n-TiO2), extracts dual carrier densities, V_bi, Anderson depletion widths, and Type-II staggered alignment", () => {
    const temperatureK = 298.15;
    const pH = 7.0;
    const epsP = 7.6;
    const epsN = 55.0;
    const trueNa = 5.0e17;
    const trueNd = 2.0e18;
    const trueEfbPNhe = 0.35; // V vs NHE
    const trueEfbNNhe = -0.45; // V vs NHE

    // Left p-type branch (E < 0.35 - V_T) and Right n-type branch (E > -0.45 + V_T shifted to positive bias region)
    // Wait: let trueEfbNNhe = +0.18 V vs NHE and trueEfbPNhe = +0.22 V? No: in p-n heterojunction V-shape,
    // left scan [-0.30..+0.10 V] probes p-domain depletion (E < E_fb,p = +0.35 V) while right scan [+0.30..+0.70 V]
    // probes n-domain depletion (E > E_fb,n = -0.45 V)!
    const pPotentials = [-0.3, -0.2, -0.1, 0.0, 0.1];
    const nPotentials = [0.3, 0.4, 0.5, 0.6, 0.7];

    const pPoints: MottSchottkyPointInput[] = pPotentials.map((eV) => ({
      potentialV: eV,
      capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: trueEfbPNhe,
        carrierDensityCm3: trueNa,
        dielectricConstant: epsP,
        carrierType: "p-type",
        temperatureK,
      }),
    }));
    const nPoints: MottSchottkyPointInput[] = nPotentials.map((eV) => ({
      potentialV: eV,
      capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: trueEfbNNhe,
        carrierDensityCm3: trueNd,
        dielectricConstant: epsN,
        carrierType: "n-type",
        temperatureK,
      }),
    }));

    const result = analyzeMottSchottkyBandDiagram({
      points: [...nPoints, ...pPoints], // deliberately unsorted to verify internal potential sorting
      dielectricConstant: epsN,
      nTypeDielectricConstant: epsN,
      pTypeDielectricConstant: epsP,
      referenceElectrode: "NHE",
      pH,
      temperatureK,
      nTypeBandGapEv: 3.2,
      pTypeBandGapEv: 2.05,
      majorityBandOffsetV: 0.1,
      nTypeLabel: "n-TiO2",
      pTypeLabel: "p-Cu2O",
    });

    expect(result.conductivityType).toBe("p-n_heterojunction");
    expect(result.nTypeBranch).not.toBeNull();
    expect(result.pTypeBranch).not.toBeNull();
    expect(result.pTypeBranch!.flatBandPotentialVvsNHE).toBeCloseTo(
      trueEfbPNhe,
      8,
    );
    expect(result.nTypeBranch!.flatBandPotentialVvsNHE).toBeCloseTo(
      trueEfbNNhe,
      8,
    );
    expect(
      Math.abs(result.pTypeBranch!.acceptorDensityCm3! - trueNa) / trueNa,
    ).toBeLessThan(1e-8);
    expect(
      Math.abs(result.nTypeBranch!.donorDensityCm3! - trueNd) / trueNd,
    ).toBeLessThan(1e-8);

    expect(result.heterojunction).not.toBeNull();
    expect(result.heterojunction!.profileTopology).toBe(
      "V_shape_p_left_n_right",
    );
    expect(result.heterojunction!.builtInPotentialV).toBeCloseTo(0.8, 8);
    // Charge neutrality across abrupt p-n junction: N_D * x_n === N_A * x_p
    expect(
      (result.heterojunction!.nSideDepletionWidthNm * trueNd) /
        (result.heterojunction!.pSideDepletionWidthNm * trueNa),
    ).toBeCloseTo(1.0, 12);
    expect(result.heterojunction!.alignmentType).toBe("type_II_staggered");
    expect(result.straddlesOverallWaterSplitting).toBe(true);
  });

  it("detects inverted-V p-n heterojunction profiles and classifies Type-I straddling vs Type-III broken-gap alignments", () => {
    const epsR = 25.0;
    const trueNd = 1.0e18;
    const trueNa = 1.2e18;
    const efbN = -0.9; // n-branch active on [-0.75..-0.35 V] (rising 1/C^2)
    const efbP = 0.5; // p-branch active on [-0.15..+0.25 V] (falling 1/C^2)

    const leftN = [-0.75, -0.65, -0.55, -0.45, -0.35].map((eV) => ({
      potentialV: eV,
      capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: efbN,
        carrierDensityCm3: trueNd,
        dielectricConstant: epsR,
        carrierType: "n-type",
      }),
    }));
    const rightP = [-0.15, -0.05, 0.05, 0.15, 0.25].map((eV) => ({
      potentialV: eV,
      capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
        potentialV: eV,
        flatBandV: efbP,
        carrierDensityCm3: trueNa,
        dielectricConstant: epsR,
        carrierType: "p-type",
      }),
    }));

    // Wide-gap n-phase (-0.90 .. +2.60 V) encloses narrow-gap p-phase (-0.70 .. +0.50 V) => Type-I straddling
    const typeIResult = analyzeMottSchottkyBandDiagram({
      points: [...leftN, ...rightP],
      dielectricConstant: epsR,
      bandOffsetMode: "zero",
      nTypeBandGapEv: 3.5,
      pTypeBandGapEv: 1.2,
    });

    expect(typeIResult.conductivityType).toBe("p-n_heterojunction");
    expect(typeIResult.heterojunction!.profileTopology).toBe(
      "inverted_V_n_left_p_right",
    );
    expect(typeIResult.heterojunction!.alignmentType).toBe("type_I_straddling");

    // Broken-gap Type-III check via standalone band positioner where E_CB,n (+0.60 V) > E_VB,p (+0.40 V)
    const deepNBand = computeSemiconductorBandEdges({
      label: "Deep-Workfunction n-Oxide",
      carrierType: "n-type",
      flatBandPotentialVvsNHE: 0.6,
      carrierDensityCm3: 1e19,
      bandGapEv: 2.2,
      bandOffsetMode: "zero",
    });
    const shallowPBand = computeSemiconductorBandEdges({
      label: "Shallow p-Chalcogenide",
      carrierType: "p-type",
      flatBandPotentialVvsNHE: 0.4,
      carrierDensityCm3: 1e19,
      bandGapEv: 1.5,
      bandOffsetMode: "zero",
    });
    expect(deepNBand.conductionBandVvsNHE).toBeGreaterThan(
      shallowPBand.valenceBandVvsNHE,
    );
  });

  it("isolates the linear depletion window while rejecting flat accumulation and deep-depletion saturation tails", () => {
    const epsR = 68.0; // BiVO4
    const trueNd = 8.0e18;
    const trueEfb = 0.08; // V vs RHE
    const depletionPotentials = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7];

    const linearPoints: MottSchottkyPointInput[] = depletionPotentials.map(
      (eV) => ({
        potentialV: eV,
        capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
          potentialV: eV,
          flatBandV: trueEfb,
          carrierDensityCm3: trueNd,
          dielectricConstant: epsR,
          carrierType: "n-type",
        }),
      }),
    );

    const maxLinearInvC2 =
      1 / Math.pow(linearPoints[linearPoints.length - 1].capacitanceFPerCm2!, 2);

    // Prepend 3 flat accumulation points (high C ~ 35 uF/cm^2 => near-zero 1/C^2) and append 2 saturated plateau points
    const distortedScan: MottSchottkyPointInput[] = [
      { potentialV: -0.1, capacitanceUfPerCm2: 36.0 },
      { potentialV: 0.0, capacitanceUfPerCm2: 34.5 },
      { potentialV: 0.06, capacitanceUfPerCm2: 32.0 },
      ...linearPoints,
      {
        potentialV: 0.85,
        invCapacitanceSqCm4PerF2: maxLinearInvC2 * 1.015,
      },
      {
        potentialV: 1.0,
        invCapacitanceSqCm4PerF2: maxLinearInvC2 * 1.025,
      },
    ];

    const result = analyzeMottSchottkyBandDiagram({
      points: distortedScan,
      dielectricConstant: epsR,
      referenceElectrode: "RHE",
      autoSelectDepletionWindow: true,
    });

    expect(result.conductivityType).toBe("n-type");
    expect(result.primaryBranch.linearWindowPotentialV).toEqual([0.2, 0.7]);
    expect(result.primaryBranch.linearWindowPointCount).toBe(6);
    expect(result.primaryBranch.rSquared).toBeGreaterThan(0.999999);
    expect(result.primaryBranch.flatBandPotentialV).toBeCloseTo(trueEfb, 6);
    expect(
      Math.abs(result.primaryBranch.donorDensityCm3! - trueNd) / trueNd,
    ).toBeLessThan(1e-6);
    expect(
      result.evaluatedPoints.filter((p) => p.assignedBranch === "excluded")
        .length,
    ).toBe(5);
  });

  it("decouples Helmholtz double-layer series capacitance (1/C_sc = 1/C_meas - 1/C_H) for heavily doped photoanodes", () => {
    const epsR = 32.0; // alpha-Fe2O3
    const trueNd = 1.5e20;
    const trueEfb = 0.42; // V vs RHE
    const cHelmholtzUfPerCm2 = 25.0;
    const cHelmholtzFPerCm2 = cHelmholtzUfPerCm2 * 1e-6;

    const potentials = [0.6, 0.75, 0.9, 1.05, 1.2, 1.35];
    const seriesMeasuredPoints: MottSchottkyPointInput[] = potentials.map(
      (eV) => {
        const cSc = synthesizeDepletionCapacitanceFPerCm2({
          potentialV: eV,
          flatBandV: trueEfb,
          carrierDensityCm3: trueNd,
          dielectricConstant: epsR,
          carrierType: "n-type",
        });
        // Series interfacial capacitance: 1/C_meas = 1/C_sc + 1/C_H
        const cMeas = 1 / (1 / cSc + 1 / cHelmholtzFPerCm2);
        return {
          potentialV: eV,
          capacitanceFPerCm2: cMeas,
        };
      },
    );

    const uncorrected = analyzeMottSchottkyBandDiagram({
      points: seriesMeasuredPoints,
      dielectricConstant: epsR,
      referenceElectrode: "RHE",
    });

    const corrected = analyzeMottSchottkyBandDiagram({
      points: seriesMeasuredPoints,
      dielectricConstant: epsR,
      referenceElectrode: "RHE",
      helmholtzCapacitanceUfPerCm2: cHelmholtzUfPerCm2,
    });

    // Uncorrected series C_meas artificially depresses E_fb negatively due to +1/C_H^2 + 2/(C_sc*C_H) offset
    expect(uncorrected.primaryBranch.flatBandPotentialV).toBeLessThan(
      trueEfb - 0.15,
    );

    // Helmholtz series decoupling recovers exact true E_fb and N_D
    expect(corrected.primaryBranch.flatBandPotentialV).toBeCloseTo(trueEfb, 8);
    expect(
      Math.abs(corrected.primaryBranch.donorDensityCm3! - trueNd) / trueNd,
    ).toBeLessThan(1e-8);
    expect(corrected.primaryBranch.rSquared).toBeCloseTo(1.0, 10);
  });

  it("handles absorptionOnsetWavelengthNm -> E_g, degenerate doping clamping, and pH-independent O2/·O2- vs PCET ·OH/H2O couples", () => {
    const onsetNm = 459.2; // g-C3N4 (~2.700 eV)
    const expectedEg = HC_EV_NM / onsetNm;
    const degenerateNd = 8.0e19; // > free-electron N_C(298.15 K) ≈ 2.486e19 cm^-3
    const epsR = 8.0;
    const trueEfbNhe = -1.15;
    const pH = 7.0;

    const points: MottSchottkyPointInput[] = [-0.8, -0.6, -0.4, -0.2, 0.0].map(
      (eV) => ({
        potentialV: eV,
        capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
          potentialV: eV,
          flatBandV: trueEfbNhe,
          carrierDensityCm3: degenerateNd,
          dielectricConstant: epsR,
          carrierType: "n-type",
        }),
      }),
    );

    const result = analyzeMottSchottkyBandDiagram({
      points,
      dielectricConstant: epsR,
      referenceElectrode: "NHE",
      pH,
      absorptionOnsetWavelengthNm: onsetNm,
      redoxPreset: "ros_photocatalysis",
    });

    const nc298 = computeEffectiveDensityOfStatesCm3(298.15, 1.0);
    expect(nc298 / 2.48623598e19).toBeCloseTo(1.0, 7);
    expect(result.bandEdges!.bandGapEv).toBeCloseTo(expectedEg, 9);
    expect(result.bandEdges!.isDegenerateDoping).toBe(true);
    expect(result.bandEdges!.majorityCarrierBandOffsetV).toBe(0);
    expect(result.bandEdges!.conductionBandVvsNHE).toBeCloseTo(trueEfbNhe, 8);
    expect(result.bandEdges!.valenceBandVvsNHE).toBeCloseTo(
      trueEfbNhe + expectedEg,
      8,
    );

    // O2/·O2- (m = 0, n = 1) is pH-independent vs NHE (-0.33 V), whereas ·OH/H2O (m = 1, n = 1) shifts by -0.05916*7 vs NHE
    const superoxide = result.redoxCouples.find(
      (c) => c.id === "O2_SUPEROXIDE",
    )!;
    const ohRadical = result.redoxCouples.find((c) => c.id === "OH_RADICAL")!;
    expect(superoxide.potentialVvsNHE).toBeCloseTo(-0.33, 8);
    expect(superoxide.potentialVvsRHE).toBeCloseTo(
      -0.33 + result.nernstPhSlopeV * pH,
      8,
    );
    expect(superoxide.thermodynamicallyFeasible).toBe(true);

    // g-C3N4 E_VB ≈ +1.55 V vs NHE < E(·OH/H2O at pH 7 ≈ +2.316 V vs NHE) => cannot directly oxidize H2O to ·OH
    expect(ohRadical.potentialVvsRHE).toBeCloseTo(2.73, 8);
    expect(ohRadical.potentialVvsNHE).toBeCloseTo(
      2.73 - result.nernstPhSlopeV * pH,
      8,
    );
    expect(ohRadical.thermodynamicallyFeasible).toBe(false);
  });

  it("renders valid SVG diagrams with correct top-to-bottom electrochemical energy ordering and XML escaping", () => {
    const points: MottSchottkyPointInput[] = [-0.2, 0.0, 0.2, 0.4, 0.6].map(
      (eV) => ({
        potentialV: eV,
        capacitanceFPerCm2: synthesizeDepletionCapacitanceFPerCm2({
          potentialV: eV,
          flatBandV: -0.55,
          carrierDensityCm3: 2.5e18,
          dielectricConstant: 55,
          carrierType: "n-type",
        }),
      }),
    );

    const result = analyzeMottSchottkyBandDiagram({
      points,
      dielectricConstant: 55,
      referenceElectrode: "NHE",
      pH: 7.0,
      bandGapEv: 3.2,
      effectiveDensityOfStatesCm3: 2.5e19,
      materialName: 'TiO2 <script>alert("xss")</script> & Co',
    });

    for (const svgDoc of [
      result.svg,
      result.bandAlignmentSvg,
      result.mottSchottkySvg,
    ]) {
      expect(svgDoc.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(
        true,
      );
      expect(svgDoc.endsWith("</svg>")).toBe(true);
      expect(svgDoc).not.toContain("<script>");
    }

    expect(result.svg).toContain('data-panel="mott-schottky"');
    expect(result.svg).toContain('data-panel="band-alignment"');
    expect(result.svg).toContain("&lt;script&gt;");

    // Verify top-to-bottom pixel Y coordinate ordering in bandAlignmentSvg:
    // y(E_CB) < y(E_fb) < y(HER) < y(OER) < y(E_VB)
    const extractLineY = (pattern: RegExp): number => {
      const match = result.bandAlignmentSvg.match(pattern);
      expect(match).not.toBeNull();
      return Number(match![1]);
    };

    const yCb = extractLineY(/data-edge="E_CB"[^>]*y1="([0-9.]+)"/);
    const yFb = extractLineY(/data-edge="E_fb"[^>]*y1="([0-9.]+)"/);
    const yVb = extractLineY(/data-edge="E_VB"[^>]*y1="([0-9.]+)"/);
    const yHer = extractLineY(
      /data-couple-id="HER"[\s\S]*?<line[^>]*y1="([0-9.]+)"/,
    );
    const yOer = extractLineY(
      /data-couple-id="OER"[\s\S]*?<line[^>]*y1="([0-9.]+)"/,
    );

    expect(yCb).toBeLessThan(yFb);
    expect(yFb).toBeLessThan(yHer);
    expect(yHer).toBeLessThan(yOer);
    expect(yOer).toBeLessThan(yVb);
  });

  it("enforces strict validation guardrails on malformed electrochemical and semiconductor inputs", () => {
    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [{ potentialV: 0.1, capacitanceUfPerCm2: 3.0 }],
        dielectricConstant: 55,
      }),
    ).toThrow(/at least 2/i);

    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [
          { potentialV: 0.2, capacitanceUfPerCm2: 3.0 },
          { potentialV: 0.2, capacitanceUfPerCm2: 2.5 },
        ],
        dielectricConstant: 55,
      }),
    ).toThrow(/distinct/i);

    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [
          { potentialV: 0.1, capacitanceUfPerCm2: 3.0 },
          { potentialV: 0.3, capacitanceUfPerCm2: 2.0 },
        ],
        dielectricConstant: -10,
      }),
    ).toThrow(/dielectricConstant/i);

    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [
          { potentialV: 0.1, zImagNegOhm: 500 },
          { potentialV: 0.3, zImagNegOhm: 800 },
        ],
        dielectricConstant: 55,
      }),
    ).toThrow(/frequencyHz/i);

    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [
          { potentialV: 0.1, capacitanceUfPerCm2: 28.0 },
          { potentialV: 0.3, capacitanceUfPerCm2: 18.0 },
        ],
        dielectricConstant: 55,
        helmholtzCapacitanceUfPerCm2: 25.0,
      }),
    ).toThrow(/Helmholtz/i);

    expect(() =>
      analyzeMottSchottkyBandDiagram({
        points: [
          { potentialV: 0.1, capacitanceUfPerCm2: 5.0 },
          { potentialV: 0.2, capacitanceUfPerCm2: 4.0 },
          { potentialV: 0.3, capacitanceUfPerCm2: 3.3 },
          { potentialV: 0.4, capacitanceUfPerCm2: 2.8 },
          { potentialV: 0.5, capacitanceUfPerCm2: 2.5 },
        ],
        dielectricConstant: 55,
        junctionMode: "pn_heterojunction",
      }),
    ).toThrow(/opposite-slope/i);
  });
});
