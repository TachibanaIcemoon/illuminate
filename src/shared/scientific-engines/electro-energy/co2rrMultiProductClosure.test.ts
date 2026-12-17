import { describe, expect, it } from 'vitest';
import {
  FARADAY_CONSTANT,
  GAS_CONSTANT_R,
  STANDARD_ATM_PA,
  STANDARD_TEMP_273K,
  STANDARD_TEMP_298K,
  computeGasProductFaradaicEfficiency,
  computeLiquidProductFaradaicEfficiency,
  convertGasFlowToMolarRate,
  evaluateCo2rrMultiProductClosure,
  resolveProductSpec,
} from './co2rrMultiProductClosure.js';

describe('co2rrMultiProductClosure', () => {
  it('converts volumetric sccm gas flow across STP vs ambient standards and calibrates raw GC peak area', () => {
    const flowAmbient = convertGasFlowToMolarRate({
      sccm: 20,
      referenceStandard: 'AMBIENT_298K_1ATM',
    });
    const expectedAmbient =
      (STANDARD_ATM_PA * ((20 * 1e-6) / 60)) / (GAS_CONSTANT_R * STANDARD_TEMP_298K);
    expect(flowAmbient).toBeCloseTo(expectedAmbient, 12);

    const flowStp = convertGasFlowToMolarRate({
      sccm: 20,
      referenceStandard: 'TRADITIONAL_STP_273K_1ATM',
    });
    const expectedStp =
      (STANDARD_ATM_PA * ((20 * 1e-6) / 60)) / (GAS_CONSTANT_R * STANDARD_TEMP_273K);
    expect(flowStp).toBeCloseTo(expectedStp, 12);
    expect(flowStp / flowAmbient).toBeCloseTo(298.15 / 273.15, 8);

    // Raw GC TCD/FID peak area calibration: Area = 2.5 * ppm + 120 -> for 5000 ppm CO, Area = 12620
    const coRes = computeGasProductFaradaicEfficiency({
      product: 'CO',
      peakArea: 12620,
      calibrationSlopeAreaPerPpm: 2.5,
      calibrationInterceptArea: 120,
      gasFlow: { molarFlowRateMolPerS: 1.5e-5 },
      totalCurrentMa: -50,
      electrodeAreaCm2: 2.0,
    });

    expect(coRes.concentrationPpm).toBeCloseTo(5000, 8);
    expect(coRes.moleFraction).toBeCloseTo(0.005, 10);
    const expectedCurrentA = 2 * FARADAY_CONSTANT * (0.005 * 1.5e-5);
    expect(coRes.partialCurrentA).toBeCloseTo(expectedCurrentA, 9);
    expect(coRes.partialCurrentDensityMaPerCm2).toBeCloseTo((expectedCurrentA * 1000) / 2.0, 7);
    expect(coRes.faradaicEfficiencyPercent).toBeCloseTo((expectedCurrentA / 0.05) * 100, 6);
  });

  it('closes multi-product Cu GDE CO2RR gas (H2, CO, CH4, C2H4) + liquid (formate, EtOH, acetate) charge balance', () => {
    const I_A = 0.2; // 200 mA total cathodic current
    const areaCm2 = 1.0;
    const durationS = 1800; // 30 min -> Q = 360 C
    const nGas = 1.5e-5; // mol/s outlet flow
    const catholyteMl = 25.0; // 0.025 L

    // Construct exact concentrations corresponding to known FEs:
    // Gas: H2=12%, CO=8%, CH4=4%, C2H4=45% (sum gas = 69%)
    const ppmH2 = ((0.12 * I_A) / (2 * FARADAY_CONSTANT * nGas)) * 1e6;
    const pctCO = ((0.08 * I_A) / (2 * FARADAY_CONSTANT * nGas)) * 100;
    const ppmCH4 = ((0.04 * I_A) / (8 * FARADAY_CONSTANT * nGas)) * 1e6;
    const pctC2H4 = ((0.45 * I_A) / (12 * FARADAY_CONSTANT * nGas)) * 100;

    // Liquid: formate=6%, EtOH=19%, acetate=5% (sum liquid = 30%, total = 99%)
    const Q = I_A * durationS;
    const mmFormate = (((0.06 * Q) / (2 * FARADAY_CONSTANT)) / 0.025) * 1000;
    const mmEtOH = (((0.19 * Q) / (12 * FARADAY_CONSTANT)) / 0.025) * 1000;
    const mmAcetate = (((0.05 * Q) / (8 * FARADAY_CONSTANT)) / 0.025) * 1000;

    const closure = evaluateCo2rrMultiProductClosure({
      totalCurrentMa: -200,
      electrodeAreaCm2: areaCm2,
      electrolysisDurationS: durationS,
      catholyteVolumeMl: catholyteMl,
      gasFlow: { molarFlowRateMolPerS: nGas },
      gasProducts: [
        { product: 'H2', concentrationPpm: ppmH2 },
        { product: 'CO', concentrationPercent: pctCO },
        { product: 'CH4', concentrationPpm: ppmCH4 },
        { product: 'C2H4', concentrationPercent: pctC2H4 },
      ],
      liquidProducts: [
        { product: 'formate', concentrationMm: mmFormate },
        { product: 'EtOH', concentrationMm: mmEtOH },
        { product: 'acetate', concentrationMm: mmAcetate },
      ],
      targetProducts: ['C2H4', 'ethanol'],
    });

    expect(closure.faradaicClosure.gasFaradaicEfficiencyPercent).toBeCloseTo(69.0, 6);
    expect(closure.faradaicClosure.liquidFaradaicEfficiencyPercent).toBeCloseTo(30.0, 6);
    expect(closure.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(99.0, 6);
    expect(closure.faradaicClosure.unaccountedFaradaicEfficiencyPercent).toBeCloseTo(1.0, 6);
    expect(closure.faradaicClosure.unaccountedCurrentDensityMaPerCm2).toBeCloseTo(2.0, 6);
    expect(closure.faradaicClosure.herFaradaicEfficiencyPercent).toBeCloseTo(12.0, 6);
    expect(closure.faradaicClosure.c1FaradaicEfficiencyPercent).toBeCloseTo(18.0, 6);
    expect(closure.faradaicClosure.c2PlusFaradaicEfficiencyPercent).toBeCloseTo(69.0, 6);
    expect(closure.faradaicClosure.co2rrFaradaicEfficiencyPercent).toBeCloseTo(87.0, 6);
    expect(closure.faradaicClosure.c2PlusToC1FaradaicRatio).toBeCloseTo(69.0 / 18.0, 6);
    expect(closure.faradaicClosure.targetFaradaicEfficiencyPercent).toBeCloseTo(64.0, 6);
    expect(closure.faradaicClosure.status).toBe('closed');
    expect(closure.faradaicClosure.isBalanced).toBe(true);
    expect(closure.faradaicClosure.warnings).toHaveLength(0);

    const c2h4 = closure.products.find((p) => p.productId === 'C2H4')!;
    const etoh = closure.products.find((p) => p.productId === 'EtOH')!;
    expect(c2h4.partialCurrentDensityMaPerCm2).toBeCloseTo(90.0, 6);
    expect(etoh.partialCurrentDensityMaPerCm2).toBeCloseTo(38.0, 6);
  });

  it('computes half-cell cathodic EE% (raw & iR-corrected), full-cell EE% (terminal & iR-free), and kWh/kg', () => {
    const I_A = 0.2;
    const nGas = 2.0e-5;
    // 70% FE C2H4, 30% FE H2
    const yC2H4 = (0.7 * I_A) / (12 * FARADAY_CONSTANT * nGas);
    const yH2 = (0.3 * I_A) / (2 * FARADAY_CONSTANT * nGas);

    const result = evaluateCo2rrMultiProductClosure({
      totalCurrentA: -I_A,
      electrodeAreaCm2: 1.0,
      gasFlow: { molarFlowRateMolPerS: nGas },
      gasProducts: [
        { product: 'C2H4', moleFraction: yC2H4 },
        { product: 'H2', moleFraction: yH2 },
      ],
      cathodePotentialV_RHE: -0.75,
      uncompensatedResistanceOhm: 1.0, // E_iR = -0.75 + 0.2 * 1.0 = -0.55 V vs RHE
      irCompensationFraction: 1.0,
      fullCellVoltageV: -2.5,
      fullCellResistanceOhm: 1.25, // V_iR_free = 2.5 - 0.2 * 1.25 = 2.25 V
      anodeEquilibriumPotentialV_RHE: 1.229,
      targetProducts: ['C2H4'],
    });

    expect(result.operatingSummary.cathodePotentialIrCorrectedV_RHE).toBeCloseTo(-0.55, 8);
    expect(result.operatingSummary.halfCellDrivingVoltageRawV).toBeCloseTo(1.979, 8);
    expect(result.operatingSummary.halfCellDrivingVoltageIrCorrectedV).toBeCloseTo(1.779, 8);
    expect(result.operatingSummary.fullCellVoltageV).toBeCloseTo(2.5, 8);
    expect(result.operatingSummary.fullCellVoltageIrFreeV).toBeCloseTo(2.25, 8);

    const c2h4 = result.products.find((p) => p.productId === 'C2H4')!;
    // E^0_C2H4 = 0.079 V -> deltaE^0 = 1.229 - 0.079 = 1.150 V; eta = 0.079 - (-0.55) = 0.629 V
    expect(c2h4.thermodynamicCellVoltageV).toBeCloseTo(1.15, 8);
    expect(c2h4.cathodicOverpotentialV).toBeCloseTo(0.629, 8);
    expect(c2h4.halfCellCathodicEePercent).toBeCloseTo((1.15 / 1.779) * 70, 5);
    expect(c2h4.halfCellCathodicEeUncompensatedPercent).toBeCloseTo((1.15 / 1.979) * 70, 5);
    expect(c2h4.fullCellEePercent).toBeCloseTo((1.15 / 2.5) * 70, 5);
    expect(c2h4.fullCellEeIrFreePercent).toBeCloseTo((1.15 / 2.25) * 70, 5);

    const expectedKwhPerKg =
      (2.5 * 12 * FARADAY_CONSTANT) / (3600 * 28.0532 * 0.7);
    expect(c2h4.specificEnergyKwhPerKg).toBeCloseTo(expectedKwhPerKg, 5);

    expect(result.energyEfficiency.halfCellC2PlusEePercent).toBeCloseTo((1.15 / 1.779) * 70, 5);
    expect(result.energyEfficiency.fullCellTargetEePercent).toBeCloseTo((1.15 / 2.5) * 70, 5);
    // Total full-cell EE includes H2 (deltaE^0 = 1.229 V, FE = 30%)
    expect(result.energyEfficiency.fullCellTotalEePercent).toBeCloseTo(
      (1.15 / 2.5) * 70 + (1.229 / 2.5) * 30,
      5,
    );
  });

  it('evaluates NO3RR electroreduction to NH3 + NO2- + H2 with blank subtraction and N-mass-balance closure', () => {
    const I_A = 0.1; // 100 mA
    const durationS = 3600; // 1 h -> Q = 360 C
    const Q = I_A * durationS;
    const volL = 0.04; // 40 mL catholyte

    // Target: NH3 FE = 84% (z=8), NO2- FE = 8% (z=2), H2 FE = 8% (z=2) -> sum = 100%
    const netNh3Mol = (0.84 * Q) / (8 * FARADAY_CONSTANT);
    const blankUm = 25.0; // 25 uM ambient NH3 blank in 40 mL -> 1.0e-6 mol
    const blankMol = blankUm * 1e-6 * volL;
    const measuredNh3MgPerL = ((netNh3Mol + blankMol) / volL) * 17.0305 * 1000;

    const no2Mol = (0.08 * Q) / (2 * FARADAY_CONSTANT);
    const no2Mm = (no2Mol / volL) * 1000;

    const nGas = 1.0e-5;
    const ppmH2 = ((0.08 * I_A) / (2 * FARADAY_CONSTANT * nGas)) * 1e6;

    const initialNitrateMol = 2.0e-3; // 2.0 mmol initial NO3-
    const consumedNitrateMol = netNh3Mol + no2Mol;
    const finalNitrateMol = initialNitrateMol - consumedNitrateMol;

    const res = evaluateCo2rrMultiProductClosure({
      totalCurrentA: -I_A,
      electrolysisDurationS: durationS,
      electrodeAreaCm2: 2.0,
      catholyteVolumeMl: 40,
      gasFlow: { molarFlowRateMolPerS: nGas },
      gasProducts: [{ product: 'H2', concentrationPpm: ppmH2 }],
      liquidProducts: [
        {
          product: 'NH4+',
          concentrationMgPerL: measuredNh3MgPerL,
          blankConcentrationUm: blankUm,
        },
        {
          product: 'NO2-',
          concentrationMm: no2Mm,
        },
      ],
      cathodePotentialV_RHE: -0.25,
      nitrateBalance: {
        initialNitrateMolesMol: initialNitrateMol,
        finalNitrateMolesMol: finalNitrateMol,
      },
    });

    const nh3 = res.products.find((p) => p.productId === 'NH3')!;
    expect(nh3.faradaicEfficiencyPercent).toBeCloseTo(84.0, 5);
    expect(nh3.accumulatedMolesMol!).toBeCloseTo(netNh3Mol, 9);
    // NH3 half-cell EE: E^0_anode = 1.229, E^0_NH3 = 0.690 -> deltaE^0 = 0.539 V; driving = 1.229 - (-0.25) = 1.479 V
    expect(nh3.halfCellCathodicEePercent).toBeCloseTo((0.539 / 1.479) * 84.0, 5);

    expect(res.faradaicClosure.no3rrFaradaicEfficiencyPercent).toBeCloseTo(92.0, 5);
    expect(res.faradaicClosure.herFaradaicEfficiencyPercent).toBeCloseTo(8.0, 5);
    expect(res.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(100.0, 5);
    expect(res.faradaicClosure.isBalanced).toBe(true);

    expect(res.massBalance.nitrateConversionPercent).toBeCloseTo(
      (consumedNitrateMol / initialNitrateMol) * 100,
      6,
    );
    expect(res.massBalance.ammoniaMolarSelectivityFromNitratePercent).toBeCloseTo(
      (netNh3Mol / consumedNitrateMol) * 100,
      6,
    );
    expect(res.massBalance.nitrogenMassBalanceClosurePercent).toBeCloseTo(100.0, 6);
  });

  it('recovers AEM anolyte formate crossover to resolve under-closure into closed charge balance', () => {
    const Q = 200; // C
    const durationS = 1000; // I_avg = 0.2 A
    // Suppose CO accounts for 60% FE, and formate accounts for 39% FE total:
    // 21% in catholyte (30 mL) and 18% crossed over AEM into anolyte (30 mL)
    const nGas = 1.2e-5;
    const yCO = (0.6 * 0.2) / (2 * FARADAY_CONSTANT * nGas);
    const cathFormateMm = (((0.21 * Q) / (2 * FARADAY_CONSTANT)) / 0.03) * 1000;
    const anolFormateMm = (((0.18 * Q) / (2 * FARADAY_CONSTANT)) / 0.03) * 1000;

    const withoutCrossover = evaluateCo2rrMultiProductClosure({
      totalChargeC: Q,
      electrolysisDurationS: durationS,
      catholyteVolumeMl: 30,
      gasFlow: { molarFlowRateMolPerS: nGas },
      gasProducts: [{ product: 'CO', moleFraction: yCO }],
      liquidProducts: [{ product: 'HCOO-', concentrationMm: cathFormateMm }],
    });

    expect(withoutCrossover.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(81.0, 5);
    expect(withoutCrossover.faradaicClosure.status).toBe('under_closed');
    expect(withoutCrossover.faradaicClosure.isBalanced).toBe(false);
    expect(withoutCrossover.faradaicClosure.warnings.length).toBeGreaterThan(0);

    const withCrossover = evaluateCo2rrMultiProductClosure({
      totalChargeC: Q,
      electrolysisDurationS: durationS,
      catholyteVolumeMl: 30,
      anolyteVolumeMl: 30,
      gasFlow: { molarFlowRateMolPerS: nGas },
      gasProducts: [{ product: 'CO', moleFraction: yCO }],
      liquidProducts: [
        {
          product: 'HCOO-',
          concentrationMm: cathFormateMm,
          anolyteConcentrationMm: anolFormateMm,
        },
      ],
    });

    expect(withCrossover.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(99.0, 5);
    expect(withCrossover.faradaicClosure.status).toBe('closed');
    expect(withCrossover.faradaicClosure.isBalanced).toBe(true);
  });

  it('audits single-pass CO2 conversion efficiency (SPCE%) and alkaline carbonate loss mass balance', () => {
    // Inlet CO2 = 1.0e-4 mol/s; Outlet total gas = 6.0e-5 mol/s containing 75% unreacted CO2 (4.5e-5 mol/s)
    // Products: C2H4 (2 carbons) at 5.0e-6 mol/s -> 1.0e-5 mol C/s + CO (1 carbon) at 5.0e-6 mol/s -> 5.0e-6 mol C/s
    // Total product carbon = 1.5e-5 mol C/s -> SPCE = 15.0%
    // Outlet CO2 + product C = 4.5e-5 + 1.5e-5 = 6.0e-5 mol/s -> Carbon closure = 60%, carbonate loss = 4.0e-5 mol/s
    const nOut = 6.0e-5;
    const I_A = (12 * 5.0e-6 + 2 * 5.0e-6) * FARADAY_CONSTANT; // exact 100% FE current

    const res = evaluateCo2rrMultiProductClosure({
      totalCurrentA: I_A,
      gasFlow: {
        molarFlowRateMolPerS: nOut,
        inletCo2MolarFlowMolPerS: 1.0e-4,
        outletCo2ConcentrationPercent: 75.0,
      },
      gasProducts: [
        { product: 'C2H4', moleFraction: 5.0e-6 / nOut },
        { product: 'CO', moleFraction: 5.0e-6 / nOut },
      ],
    });

    expect(res.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(100.0, 6);
    expect(res.massBalance.totalCarbonConversionRateMolPerS).toBeCloseTo(1.5e-5, 11);
    expect(res.massBalance.singlePassCarbonConversionPercent).toBeCloseTo(15.0, 6);
    expect(res.massBalance.carbonMassBalanceClosurePercent).toBeCloseTo(60.0, 6);
    expect(res.massBalance.estimatedCarbonateLossRateMolPerS).toBeCloseTo(4.0e-5, 11);
  });

  it('flags over_closed status when overestimated outlet gas flow drives sum(FE) above 100 + tolerance%', () => {
    // True outlet flow is 12 sccm, but analyst mistakenly entered 18 sccm inlet flow -> 1.5x inflation on 75% gas FE = 112.5%
    const trueFlow = 1.0e-5;
    const inflatedFlow = 1.5e-5;
    const I_A = 0.1;
    const yCO = (0.75 * I_A) / (2 * FARADAY_CONSTANT * trueFlow);

    const res = evaluateCo2rrMultiProductClosure({
      totalCurrentA: I_A,
      gasFlow: { molarFlowRateMolPerS: inflatedFlow },
      gasProducts: [{ product: 'CO', moleFraction: yCO }],
    });

    expect(res.faradaicClosure.totalFaradaicEfficiencyPercent).toBeCloseTo(112.5, 6);
    expect(res.faradaicClosure.unaccountedFaradaicEfficiencyPercent).toBeCloseTo(-12.5, 6);
    expect(res.faradaicClosure.status).toBe('over_closed');
    expect(res.faradaicClosure.isBalanced).toBe(false);
    expect(res.faradaicClosure.warnings[0]).toContain('exceeds');
  });

  it('supports C-N coupling urea, custom product specs (oxalate), standalone liquid helper, and input guardrails', () => {
    const ureaSpec = resolveProductSpec('CO(NH2)2', 'liquid');
    expect(ureaSpec.canonicalId).toBe('urea');
    expect(ureaSpec.electronsTransferred).toBe(16);
    expect(ureaSpec.category).toBe('CN_COUPLING');

    // Custom oxalate (2 CO2 + 2 e- -> C2O4^2-)
    const oxalateLiq = computeLiquidProductFaradaicEfficiency({
      product: 'oxalate',
      electronsTransferred: 2,
      carbonAtoms: 2,
      molarMassGPerMol: 88.019,
      micromoles: 500, // 5e-4 mol -> Q_i = 2 * F * 5e-4 = 96.48533212 C
      totalChargeC: 192.97066424, // -> 50% FE
      electrolysisDurationS: 1000,
      electrodeAreaCm2: 2.0,
    });
    expect(oxalateLiq.faradaicEfficiencyPercent).toBeCloseTo(50.0, 6);
    expect(oxalateLiq.partialCurrentDensityMaPerCm2).toBeCloseTo(
      ((96.48533212 / 1000) * 1000) / 2.0,
      5,
    );

    expect(() =>
      evaluateCo2rrMultiProductClosure({
        totalCurrentA: 0,
      }),
    ).toThrow();

    expect(() =>
      resolveProductSpec('mystery_species', 'liquid'),
    ).toThrow(/Unknown product/);

    expect(() =>
      computeGasProductFaradaicEfficiency({
        product: 'H2',
        concentrationPercent: 120,
        gasFlow: { molarFlowRateMolPerS: 1e-5 },
        totalCurrentA: 0.1,
      }),
    ).toThrow(/mole fraction exceeds 1\.0/);
  });
});
