import { describe, expect, it } from "vitest";
import {
  FARADAY_CONSTANT_C_PER_MOL,
  GAS_CONSTANT_J_PER_MOL_K,
  H2_IDEAL_HHV_KWH_PER_KG,
  H2_IDEAL_LHV_KWH_PER_KG,
  H2_MOLAR_MASS_G_PER_MOL,
  NORMAL_MOLAR_VOLUME_NM3_PER_KMOL,
  WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V,
  WATER_STANDARD_LHV_POTENTIAL_V,
  WATER_STANDARD_REVERSIBLE_POTENTIAL_V,
  computeAreaSpecificResistance,
  computeElectrolyzerVoltageBreakdown,
  computeKineticOverpotential,
  computeWaterReversiblePotential,
  computeWaterSaturationVaporPressureBar,
  decomposeElectrolyzerPolarizationCurve,
  type ElectrolyzerPolarizationSample,
} from "./electrolyzerVoltageBreakdown.js";

describe("electrolyzerVoltageBreakdown numerical engine", () => {
  it("computes exact NIST-JANAF standard & elevated-T/differential-P water reversible potentials", () => {
    // 1. Standard state: 298.15 K, 1 bar dry gases
    const std = computeWaterReversiblePotential({
      temperatureK: 298.15,
      pressureBar: 1.0,
      gasHumidityMode: "dry",
    });

    expect(WATER_STANDARD_REVERSIBLE_POTENTIAL_V).toBeCloseTo(1.228893, 5);
    expect(WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V).toBeCloseTo(1.48121, 5);
    expect(WATER_STANDARD_LHV_POTENTIAL_V).toBeCloseTo(1.253175, 5);
    expect(H2_IDEAL_HHV_KWH_PER_KG).toBeCloseTo(39.385887, 5);
    expect(H2_IDEAL_LHV_KWH_PER_KG).toBeCloseTo(33.322365, 5);

    expect(std.reversiblePotentialV).toBeCloseTo(WATER_STANDARD_REVERSIBLE_POTENTIAL_V, 10);
    expect(std.nernstPressureShiftV).toBeCloseTo(0, 12);
    expect(std.waterSaturationVaporPressureBar).toBeCloseTo(0.031685, 4);

    // 2. 80 °C (353.15 K) differential-pressure PEMWE: 30 bar H2 cathode, 1 bar O2 anode
    const diffPressDry = computeWaterReversiblePotential({
      temperatureK: 353.15,
      cathodePressureBar: 30.0,
      anodePressureBar: 1.0,
      gasHumidityMode: "dry",
    });
    // Exact Kirchhoff thermodynamic identity: DeltaG^0(T) === DeltaH^0(T) - T * DeltaS^0(T)
    expect(diffPressDry.gibbsFreeEnergyStdAtTempJPerMol).toBeCloseTo(
      diffPressDry.enthalpyHhvAtTempJPerMol - 353.15 * diffPressDry.entropyAtTempJPerMolK,
      10,
    );
    expect(diffPressDry.standardReversiblePotentialAtTempV).toBeCloseTo(1.183133, 5);
    const expectedCompressionShiftV =
      ((GAS_CONSTANT_J_PER_MOL_K * 353.15) / (2 * FARADAY_CONSTANT_C_PER_MOL)) * Math.log(30.0);
    expect(diffPressDry.nernstPressureShiftV).toBeCloseTo(expectedCompressionShiftV, 10);
    expect(diffPressDry.reversiblePotentialV).toBeCloseTo(
      diffPressDry.standardReversiblePotentialAtTempV + expectedCompressionShiftV,
      10,
    );

    // 3. Water-vapor saturated gas streams at 80 °C, 1.0 bar symmetric
    const psat80 = computeWaterSaturationVaporPressureBar(353.15);
    expect(psat80).toBeCloseTo(0.4741, 3);
    const wet80 = computeWaterReversiblePotential({
      temperatureK: 353.15,
      pressureBar: 1.0,
      gasHumidityMode: "saturated",
    });
    expect(wet80.h2PartialPressureBar).toBeCloseTo(1.0 - psat80, 10);
    expect(wet80.o2PartialPressureBar).toBeCloseTo(1.0 - psat80, 10);
    expect(wet80.reversiblePotentialV).toBeLessThan(wet80.standardReversiblePotentialAtTempV);
  });

  it("decomposes PEMWE cell voltage with exact loss-share closure, HHV/LHV efficiencies, and kWh/kg H2", () => {
    // 80 °C, 30 bar H2 / 1 bar O2 PEMWE at j = 2.0 A cm^-2
    // Nafion 115: 127 um thickness, 0.10 S cm^-1 conductivity -> R_mem = 0.127 Ohm cm^2
    // Contact resistance: 0.013 Ohm cm^2 -> Total ASR = 0.140 Ohm cm^2 -> eta_ohm = 0.280 V
    const breakdown = computeElectrolyzerVoltageBreakdown({
      mode: "water",
      currentDensityACm2: 2.0,
      waterConditions: {
        temperatureK: 353.15,
        cathodePressureBar: 30.0,
        anodePressureBar: 1.0,
        gasHumidityMode: "dry",
      },
      anodeKineticOverpotentialV: 0.31,
      cathodeKineticOverpotentialV: -0.065, // Signed negative cathodic input -> |eta_cat| = 0.065 V
      asrSpec: {
        membraneThicknessUm: 127,
        membraneConductivitySCm: 0.1,
        contactResistanceOhmCm2: 0.013,
      },
      massTransportOverpotentialV: 0.045,
      faradaicEfficiency: 0.985,
    });

    expect(breakdown.asrBreakdown.membraneResistanceOhmCm2).toBeCloseTo(0.127, 10);
    expect(breakdown.asrOhmCm2).toBeCloseTo(0.14, 10);
    expect(breakdown.ohmicOverpotentialV).toBeCloseTo(0.28, 10);
    expect(breakdown.anodeKineticOverpotentialV).toBeCloseTo(0.31, 10);
    expect(breakdown.cathodeKineticOverpotentialSignedV).toBeCloseTo(-0.065, 10);
    expect(breakdown.absCathodeKineticOverpotentialV).toBeCloseTo(0.065, 10);
    expect(breakdown.totalKineticOverpotentialV).toBeCloseTo(0.375, 10);
    expect(breakdown.massTransportOverpotentialV).toBeCloseTo(0.045, 10);

    // Exact additive closure: V_cell = E_rev(T,P) + eta_an + |eta_cat| + j*ASR + eta_mt
    const expectedVCell =
      breakdown.reversiblePotentialV + 0.31 + 0.065 + 2.0 * 0.14 + 0.045;
    expect(breakdown.cellVoltageV).toBeCloseTo(expectedVCell, 12);
    expect(breakdown.irFreeCellVoltageV).toBeCloseTo(expectedVCell - 0.28, 12);

    // Voltage shares and overpotential shares sum identically to 1.0
    const vs = breakdown.voltageShares;
    expect(vs.reversible + vs.totalKinetic + vs.ohmic + vs.massTransport).toBeCloseTo(1.0, 12);
    expect(vs.anodeKinetic + vs.cathodeKinetic).toBeCloseTo(vs.totalKinetic, 12);

    const os = breakdown.overpotentialShares;
    expect(os.totalKinetic + os.ohmic + os.massTransport).toBeCloseTo(1.0, 12);

    // Exact thermodynamic energy identity: FE * (E_HHV / V_cell) === W_HHV,ideal / W_actual(kWh/kg)
    expect(breakdown.hhvVoltageEfficiency).toBeCloseTo(
      WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V / breakdown.cellVoltageV,
      12,
    );
    expect(breakdown.lhvVoltageEfficiency).toBeCloseTo(
      WATER_STANDARD_LHV_POTENTIAL_V / breakdown.cellVoltageV,
      12,
    );
    expect(breakdown.hhvEnergyEfficiency).toBeCloseTo(
      H2_IDEAL_HHV_KWH_PER_KG / breakdown.specificEnergyKwhPerKg,
      10,
    );
    expect(breakdown.lhvEnergyEfficiency).toBeCloseTo(
      H2_IDEAL_LHV_KWH_PER_KG / breakdown.specificEnergyKwhPerKg,
      10,
    );

    // Volumetric kWh / Nm^3 H2 consistency
    expect(breakdown.specificEnergyKwhPerNm3Gas).not.toBeNull();
    expect(breakdown.specificEnergyKwhPerNm3Gas!).toBeCloseTo(
      (breakdown.specificEnergyKwhPerKg * H2_MOLAR_MASS_G_PER_MOL) /
        NORMAL_MOLAR_VOLUME_NM3_PER_KMOL,
      10,
    );

    // Exothermic operation above E_tn(353.15 K) (~1.472 V)
    expect(breakdown.cellVoltageV).toBeGreaterThan(breakdown.thermoneutralVoltageAtTempV);
    expect(breakdown.netThermalHeatFluxWPerCm2).toBeCloseTo(
      2.0 * (breakdown.cellVoltageV - breakdown.thermoneutralVoltageAtTempV),
      10,
    );
    expect(breakdown.netThermalHeatFluxWPerCm2).toBeGreaterThan(0);
  });

  it("matches symmetric arcsinh Butler-Volmer, general asymmetric Newton-Raphson BV, and high-j Tafel limits", () => {
    const T = 353.15;
    const j0 = 1.0e-4; // A cm^-2
    const rtOverF = (GAS_CONSTANT_J_PER_MOL_K * T) / FARADAY_CONSTANT_C_PER_MOL;

    // 1. Symmetric alpha_a = alpha_c = 0.5: general_bv must equal closed-form arcsinh_bv across 7 decades
    for (const j of [1e-6, 5e-5, 1e-4, 1e-2, 0.5, 2.0, 10.0]) {
      const symArcsinh = computeKineticOverpotential(
        { kind: "arcsinh_bv", exchangeCurrentDensityACm2: j0, chargeTransferCoeff: 0.5 },
        "anode",
        j,
        T,
      );
      const symGeneral = computeKineticOverpotential(
        {
          kind: "general_bv",
          exchangeCurrentDensityACm2: j0,
          anodicTransferCoeff: 0.5,
          cathodicTransferCoeff: 0.5,
        },
        "anode",
        j,
        T,
      );
      expect(symGeneral.magnitudeV).toBeCloseTo(symArcsinh.magnitudeV, 13);
    }

    // 2. Asymmetric general_bv forward substitution check: alpha_a = 1.25, alpha_c = 0.35
    const asymEta = computeKineticOverpotential(
      {
        kind: "general_bv",
        exchangeCurrentDensityACm2: j0,
        anodicTransferCoeff: 1.25,
        cathodicTransferCoeff: 0.35,
      },
      "anode",
      0.85,
      T,
    );
    const reconstructedJ =
      j0 *
      (Math.exp((1.25 * asymEta.magnitudeV) / rtOverF) -
        Math.exp((-0.35 * asymEta.magnitudeV) / rtOverF));
    expect(reconstructedJ).toBeCloseTo(0.85, 12);

    // 3. Micropolarization linear resistance limit at j << j0: eta -> R_ct * j = (R*T / ((alpha_a + alpha_c) * F * j0)) * j
    const microJ = 1.0e-9;
    const microEta = computeKineticOverpotential(
      {
        kind: "general_bv",
        exchangeCurrentDensityACm2: j0,
        anodicTransferCoeff: 1.25,
        cathodicTransferCoeff: 0.35,
      },
      "anode",
      microJ,
      T,
    );
    const expectedLinearEta = (rtOverF / ((1.25 + 0.35) * j0)) * microJ;
    expect(microEta.magnitudeV).toBeCloseTo(expectedLinearEta, 11);

    // 4. High-field Tafel limit at j = 2.0 A cm^-2 >> j0 = 1e-4 A cm^-2
    const highJTafel = computeKineticOverpotential(
      { kind: "tafel", exchangeCurrentDensityACm2: j0, chargeTransferCoeff: 1.25 },
      "anode",
      2.0,
      T,
    );
    const highJGeneral = computeKineticOverpotential(
      {
        kind: "general_bv",
        exchangeCurrentDensityACm2: j0,
        anodicTransferCoeff: 1.25,
        cathodicTransferCoeff: 0.35,
      },
      "anode",
      2.0,
      T,
    );
    expect(highJGeneral.magnitudeV).toBeCloseTo(highJTafel.magnitudeV, 6);
  });

  it("evaluates Fickian limiting-current concentration losses and extracts measured-voltage mass-transport residuals", () => {
    const T = 333.15;
    const j = 1.8; // A cm^-2
    const jLimAn = 2.4;
    const jLimCat = 3.6;

    // Forward model using anode & cathode limiting currents
    const forward = computeElectrolyzerVoltageBreakdown({
      currentDensityACm2: j,
      waterConditions: { temperatureK: T, pressureBar: 1.0 },
      anodeKinetics: {
        kind: "tafel",
        exchangeCurrentDensityACm2: 1e-6,
        tafelSlopeMvPerDec: 60,
      },
      cathodeKinetics: {
        kind: "tafel",
        exchangeCurrentDensityACm2: 1e-3,
        tafelSlopeMvPerDec: 32,
      },
      asrOhmCm2: 0.11,
      massTransport: {
        anodeLimitingCurrentACm2: jLimAn,
        anodeMassTransportElectrons: 4,
        cathodeLimitingCurrentACm2: jLimCat,
        cathodeMassTransportElectrons: 2,
      },
    });

    const rtOverF = (GAS_CONSTANT_J_PER_MOL_K * T) / FARADAY_CONSTANT_C_PER_MOL;
    const expectedMtAn = -(rtOverF / 4) * Math.log(1 - j / jLimAn);
    const expectedMtCat = -(rtOverF / 2) * Math.log(1 - j / jLimCat);

    expect(forward.massTransportSource).toBe("limiting_current");
    expect(forward.anodeMassTransportOverpotentialV).toBeCloseTo(expectedMtAn, 12);
    expect(forward.absCathodeMassTransportOverpotentialV).toBeCloseTo(expectedMtCat, 12);
    expect(forward.massTransportOverpotentialV).toBeCloseTo(expectedMtAn + expectedMtCat, 12);

    // Inverse residual mode: pass forward.cellVoltageV as measuredCellVoltageV with no explicit massTransport
    const inverse = computeElectrolyzerVoltageBreakdown({
      currentDensityMaPerCm2: j * 1000,
      waterConditions: { temperatureK: T, pressureBar: 1.0 },
      anodeKinetics: {
        kind: "tafel",
        exchangeCurrentDensityACm2: 1e-6,
        tafelSlopeMvPerDec: 60,
      },
      cathodeKinetics: {
        kind: "tafel",
        exchangeCurrentDensityACm2: 1e-3,
        tafelSlopeMvPerDec: 32,
      },
      asrOhmCm2: 0.11,
      measuredCellVoltageV: forward.cellVoltageV,
    });

    expect(inverse.massTransportSource).toBe("measured_residual");
    expect(inverse.massTransportOverpotentialV).toBeCloseTo(
      forward.massTransportOverpotentialV,
      12,
    );
    expect(inverse.specificEnergyKwhPerKg).toBeCloseTo(forward.specificEnergyKwhPerKg, 12);
  });

  it("models hybrid HMF -> FDCA || HER electrolysis with <32 kWh/kg H2 and simultaneous FDCA co-production", () => {
    // Hybrid organic-assisted H2 production:
    // Anode: HMF + H2O -> FDCA + 6H+ + 6e- (E^0_an = 0.30 V vs RHE, M_FDCA = 156.093 g/mol, n = 6, FE = 0.96)
    // Cathode: 2H+ + 2e- -> H2 (E^0_cat = 0.00 V vs RHE, M_H2 = 2.01588 g/mol, n = 2, FE = 0.99)
    // Operating at j = 200 mA cm^-2 (0.20 A cm^-2):
    // E_rev = 0.30 V, eta_an = 0.62 V, |eta_cat| = 0.08 V, ASR = 0.65 Ohm cm^2 (eta_ohm = 0.13 V), eta_mt = 0.05 V -> V_cell = 1.18 V
    const res = computeElectrolyzerVoltageBreakdown({
      mode: "paired_organic",
      currentDensityMaPerCm2: 200,
      pairedOrganicConditions: {
        temperatureK: 298.15,
        anodeEquilibriumPotentialV: 0.30,
        cathodeEquilibriumPotentialV: 0.0,
        hhvBenchmarkVoltageV: WATER_STANDARD_HHV_THERMONEUTRAL_POTENTIAL_V,
        lhvBenchmarkVoltageV: WATER_STANDARD_LHV_POTENTIAL_V,
      },
      anodeKineticOverpotentialV: 0.62,
      cathodeKineticOverpotentialV: -0.08,
      asrOhmCm2: 0.65,
      massTransportOverpotentialV: 0.05,
      primaryProduct: {
        name: "H2",
        molarMassGPerMol: H2_MOLAR_MASS_G_PER_MOL,
        electronsPerMolecule: 2,
        faradaicEfficiency: 0.99,
        isGaseousProduct: true,
      },
      coProduct: {
        name: "FDCA",
        molarMassGPerMol: 156.093,
        electronsPerMolecule: 6,
        faradaicEfficiency: 0.96,
        isGaseousProduct: false,
      },
    });

    expect(res.reversiblePotentialV).toBeCloseTo(0.30, 10);
    expect(res.ohmicOverpotentialV).toBeCloseTo(0.13, 10);
    expect(res.cellVoltageV).toBeCloseTo(1.18, 10);

    // Specific H2 energy at 1.18 V (FE = 99%) is ~31.696 kWh/kg H2 — well below water-splitting ideal 39.39 kWh/kg!
    const expectedH2KwhPerKg =
      (2 * FARADAY_CONSTANT_C_PER_MOL * 1.18) / (3600 * 0.99 * H2_MOLAR_MASS_G_PER_MOL);
    expect(res.specificEnergyKwhPerKg).toBeCloseTo(expectedH2KwhPerKg, 10);
    expect(res.specificEnergyKwhPerKg).toBeLessThan(32.0);
    expect(res.hhvVoltageEfficiencyPercent).toBeGreaterThan(125.0);

    // Co-product FDCA specific energy & harmonic-sum paired specific energy
    expect(res.pairedSystem).not.toBeNull();
    const expectedFdcaKwhPerKg =
      (6 * FARADAY_CONSTANT_C_PER_MOL * 1.18) / (3600 * 0.96 * 156.093);
    expect(res.pairedSystem!.coProduct.specificEnergyKwhPerKg).toBeCloseTo(
      expectedFdcaKwhPerKg,
      10,
    );
    expect(res.pairedSystem!.coProduct.specificEnergyKwhPerNm3Gas).toBeNull();
    expect(res.pairedSystem!.totalFaradaicUtilization).toBeCloseTo(1.95, 10);
    expect(res.pairedSystem!.combinedPairedSpecificEnergyKwhPerKg).toBeCloseTo(
      1 / (1 / expectedH2KwhPerKg + 1 / expectedFdcaKwhPerKg),
      10,
    );
  });

  it("evaluates divergent paired organic electrosynthesis (HMF -> FDCA || HMF -> BHMF) with Gibbs, entropy, and Q shifts", () => {
    // Overall stoichiometry: 4 HMF + H2O -> FDCA + 3 BHMF (n_cell = 6 electrons)
    const deltaGKjPerMol = 145.0; // E^0_rev(298.15 K) = 145000 / (6 * F) = 0.25047 V
    const deltaSJPerMolK = -85.0;
    const T = 333.15; // 60 °C
    const Q = 0.25; // Reactant-rich feed lowers E_rev via (R*T / (6*F)) * ln(0.25)

    const res = computeElectrolyzerVoltageBreakdown({
      mode: "paired_organic",
      currentDensityACm2: 0.15,
      pairedOrganicConditions: {
        temperatureK: T,
        referenceTemperatureK: 298.15,
        standardGibbsFreeEnergyKjPerMol: deltaGKjPerMol,
        standardEnthalpyHhvKjPerMol: deltaGKjPerMol + (298.15 * deltaSJPerMolK) / 1000,
        cellElectronNumber: 6,
        entropyChangeJPerMolK: deltaSJPerMolK,
        reactionQuotientQ: Q,
      },
      anodeKineticOverpotentialV: 0.45,
      cathodeKineticOverpotentialV: -0.35,
      asrSpec: {
        membraneThicknessUm: 50,
        membraneConductivityMsPerCm: 40, // 0.040 S/cm -> 0.0050 / 0.040 = 0.125 Ohm cm^2
        electrolyteResistanceOhmCm2: 0.475, // total ASR = 0.60 Ohm cm^2 -> eta_ohm = 0.09 V
      },
      massTransportOverpotentialV: 0.06,
      primaryProduct: {
        name: "FDCA",
        molarMassGPerMol: 156.093,
        electronsPerMolecule: 6,
        faradaicEfficiency: 0.94,
        isGaseousProduct: false,
      },
      coProduct: {
        name: "BHMF",
        molarMassGPerMol: 128.126,
        electronsPerMolecule: 2,
        faradaicEfficiency: 0.91,
        isGaseousProduct: false,
      },
    });

    const sixF = 6 * FARADAY_CONSTANT_C_PER_MOL;
    const expectedERev =
      (deltaGKjPerMol * 1000) / sixF -
      (deltaSJPerMolK / sixF) * (T - 298.15) +
      ((GAS_CONSTANT_J_PER_MOL_K * T) / sixF) * Math.log(Q);

    expect(res.reversiblePotentialV).toBeCloseTo(expectedERev, 10);
    expect(res.asrOhmCm2).toBeCloseTo(0.60, 10);
    expect(res.ohmicOverpotentialV).toBeCloseTo(0.09, 10);
    expect(res.cellVoltageV).toBeCloseTo(expectedERev + 0.45 + 0.35 + 0.09 + 0.06, 10);
    expect(res.specificEnergyKwhPerNm3Gas).toBeNull();

    // Molar production ratio: BHMF (2e-, FE=0.91) vs FDCA (6e-, FE=0.94) = 3 * (0.91 / 0.94)
    expect(
      res.pairedSystem!.coProduct.productionFluxMmolPerCm2PerHour /
        res.primaryProduct.productionFluxMmolPerCm2PerHour,
    ).toBeCloseTo((3 * 0.91) / 0.94, 10);
  });

  it("captures endothermic sub-thermoneutral water electrolysis heat absorption when E_rev < V_cell < E_tn(T)", () => {
    // At 90 °C (363.15 K), E_rev ~ 1.1749 V and E_tn ~ 1.4705 V.
    // Low current density j = 0.05 A cm^-2 with total overpotential = 0.18 V -> V_cell ~ 1.3549 V < E_tn!
    const res = computeElectrolyzerVoltageBreakdown({
      currentDensityACm2: 0.05,
      waterConditions: { temperatureK: 363.15, pressureBar: 1.0 },
      anodeKineticOverpotentialV: 0.14,
      cathodeKineticOverpotentialV: -0.025,
      asrOhmCm2: 0.30, // j * ASR = 0.015 V
    });

    expect(res.cellVoltageV).toBeGreaterThan(res.reversiblePotentialV);
    expect(res.cellVoltageV).toBeLessThan(res.thermoneutralVoltageAtTempV);
    expect(res.reversibleVoltageEfficiency).toBeLessThan(1.0);
    expect(res.thermoneutralVoltageEfficiency).toBeGreaterThan(1.0);
    expect(res.netThermalHeatFluxWPerCm2).toBeLessThan(0);
    expect(res.netThermalHeatFluxWPerCm2).toBeCloseTo(
      0.05 * (res.cellVoltageV - res.thermoneutralVoltageAtTempV),
      12,
    );
  });

  it("decomposes a multi-point experimental PEMWE polarization curve into E_rev, Tafel kinetics, j*HFR, and high-j mass transport", () => {
    const T = 353.15;
    const waterThermo = computeWaterReversiblePotential({ temperatureK: T, pressureBar: 1.0 });
    const eRev = waterThermo.reversiblePotentialV;

    const trueTafelSlopeVPerDec = 0.085; // 85 mV/dec combined cell kinetics
    const trueJ0 = 8.0e-5; // A cm^-2
    const jLim = 3.5; // A cm^-2
    const rtOver2F = (GAS_CONSTANT_J_PER_MOL_K * T) / (2 * FARADAY_CONSTANT_C_PER_MOL);

    const currentGrid = [
      0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.25, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0,
    ];
    const samples: ElectrolyzerPolarizationSample[] = currentGrid.map((j) => {
      const hfr = 0.115 + 0.004 * j; // Slight bubble-induced HFR rise at high j
      const etaKin = trueTafelSlopeVPerDec * Math.log10(j / trueJ0);
      // Negligible below 0.1 A/cm^2, steepening near j_lim = 3.5 A/cm^2
      const etaMt = j <= 0.1 ? 0 : -rtOver2F * Math.log(1 - (j - 0.1) / (jLim - 0.1));
      return {
        currentDensityACm2: j,
        asrOhmCm2: hfr,
        cellVoltageV: eRev + etaKin + j * hfr + etaMt,
      };
    });

    const curve = decomposeElectrolyzerPolarizationCurve({
      points: samples,
      waterConditions: { temperatureK: T, pressureBar: 1.0 },
      kineticFitWindowACm2: [0.005, 0.1],
      faradaicEfficiency: 0.99,
    });

    expect(curve.kineticFitPointCount).toBe(6);
    expect(curve.kineticFitRSquared).toBeCloseTo(1.0, 10);
    expect(curve.kineticTafelSlopeMvPerDec).toBeCloseTo(85.0, 6);
    expect(curve.effectiveExchangeCurrentACm2).toBeCloseTo(trueJ0, 9);

    const highJPoint = curve.decomposedPoints[curve.decomposedPoints.length - 1];
    expect(highJPoint.currentDensityACm2).toBe(3.0);
    expect(highJPoint.ohmicOverpotentialV).toBeCloseTo(3.0 * (0.115 + 0.004 * 3.0), 10);
    expect(highJPoint.kineticOverpotentialV).toBeCloseTo(
      trueTafelSlopeVPerDec * Math.log10(3.0 / trueJ0),
      8,
    );
    const expectedMtAt3A = -rtOver2F * Math.log(1 - (3.0 - 0.1) / (jLim - 0.1));
    expect(highJPoint.massTransportOverpotentialV).toBeCloseTo(expectedMtAt3A, 8);
    expect(
      highJPoint.reversiblePotentialV +
        highJPoint.kineticOverpotentialV +
        highJPoint.ohmicOverpotentialV +
        highJPoint.massTransportOverpotentialV,
    ).toBeCloseTo(highJPoint.cellVoltageV, 10);
  });

  it("enforces physical & thermodynamic validation guardrails on invalid operating inputs", () => {
    // 1. Saturated water vapor pressure exceeds 1.0 bar above 100 °C (378.15 K = 105 °C)
    expect(() =>
      computeWaterReversiblePotential({
        temperatureK: 378.15,
        pressureBar: 1.0,
        gasHumidityMode: "saturated",
      }),
    ).toThrow(/vapor pressure/i);

    // 2. Operating current reaching or exceeding mass-transport limiting current
    expect(() =>
      computeElectrolyzerVoltageBreakdown({
        currentDensityACm2: 2.5,
        massTransport: { anodeLimitingCurrentACm2: 2.5 },
      }),
    ).toThrow(/limiting current/i);

    // 3. Conflicting currentDensityACm2 and currentDensityMaPerCm2
    expect(() =>
      computeElectrolyzerVoltageBreakdown({
        currentDensityACm2: 1.5,
        currentDensityMaPerCm2: 1200,
      }),
    ).toThrow(/Conflicting/i);

    // 4. Unphysical measuredCellVoltageV below E_rev + eta_kin + j*ASR
    expect(() =>
      computeElectrolyzerVoltageBreakdown({
        currentDensityACm2: 1.0,
        anodeKineticOverpotentialV: 0.3,
        asrOhmCm2: 0.15,
        measuredCellVoltageV: 1.4, // < 1.229 + 0.30 + 0.15 = 1.679 V
      }),
    ).toThrow(/measuredCellVoltageV/i);

    // 5. Lumped ASR smaller than component sum or invalid Faradaic efficiency > 1
    expect(() =>
      computeAreaSpecificResistance({
        asrOhmCm2: 0.05,
        membraneThicknessUm: 127,
        membraneConductivitySCm: 0.1, // 0.127 > 0.05
      }),
    ).toThrow(/smaller than sum/i);

    expect(() =>
      computeElectrolyzerVoltageBreakdown({
        currentDensityACm2: 1.0,
        faradaicEfficiency: 1.05,
      }),
    ).toThrow(/faradaicEfficiency/i);
  });
});
