import { describe, expect, it } from 'vitest';
import {
  compareBatchVsMicroflowPhotoreactor,
  computeBeerLambertPenetration,
  computeDecadicAbsorbedFraction,
  computeEinsteinPhotonEnergy,
  computeSpatialIntensityProfile,
  planPhotoreactorScaleUp,
} from './photoreactorBeerLambertFlux.js';

describe('photoreactorBeerLambertFlux', () => {
  it('computes exact Beer-Lambert l_90 / l_99 penetration depths and flags batch-flask dark-zone starvation', () => {
    // Classic Ru(bpy)3Cl2 photoredox catalysis at 452 nm: epsilon = 14,600 M^-1 cm^-1, c = 1.0 mM (1 mol% on 0.1 M substrate)
    // In a 50 mL batch round-bottom flask with 4.5 cm effective optical diameter:
    const res = computeBeerLambertPenetration({
      epsilonMolarCm: 14600,
      concentrationM: 0.001,
      pathLengthCm: 4.5,
      reactorType: 'batch-flask',
      illuminationGeometry: 'one-sided',
    });

    // alpha = 14.6 cm^-1 -> l_90 = 1/14.6 cm = 0.6849 mm, l_99 = 2/14.6 cm = 1.3699 mm
    expect(res.primaryAttenuationPerCm).toBeCloseTo(14.6, 8);
    expect(res.totalAbsorbance).toBeCloseTo(65.7, 8);
    expect(res.l90Cm).toBeCloseTo(1 / 14.6, 8);
    expect(res.l99Cm).toBeCloseTo(2 / 14.6, 8);
    expect(res.l99Mm).toBeCloseTo(20 / 14.6, 6);
    expect(res.totalAbsorbedFraction).toBeCloseTo(1.0, 12);
    expect(res.transmittanceFraction).toBeCloseTo(0, 12);

    // Over 96.9% of the 4.5 cm flask optical path is beyond l_99!
    expect(res.hasDarkZone).toBe(true);
    expect(res.darkZoneMixingStarvation).toBe(true);
    expect(res.opticalRegime).toBe('severe-dark-zone-starvation');
    expect(res.linearDarkZoneFraction).toBeCloseTo(1 - (2 / 14.6) / 4.5, 8);
    expect(res.recommendedMicroflowIdMm).toBe(1.0);
    expect(res.warnings.some((w) => w.includes('Dark-zone mixing starvation'))).toBe(true);
  });

  it('eliminates dark-zone starvation in matched microflow PFA tubing under one-sided and radial-symmetric illumination', () => {
    // alpha = 10 cm^-1 -> l_90 = 1.0 mm, l_99 = 2.0 mm
    const oneSidedFlow = computeBeerLambertPenetration({
      epsilonMolarCm: 10000,
      concentrationM: 0.001,
      pathLengthCm: 0.1, // 1.0 mm ID PFA tubing -> A = 1.0
      reactorType: 'microflow-tubing',
      illuminationGeometry: 'one-sided',
    });

    expect(oneSidedFlow.totalAbsorbance).toBeCloseTo(1.0, 10);
    expect(oneSidedFlow.transmittanceFraction).toBeCloseTo(0.1, 10);
    expect(oneSidedFlow.totalAbsorbedFraction).toBeCloseTo(0.9, 10);
    expect(oneSidedFlow.hasDarkZone).toBe(false);
    expect(oneSidedFlow.volumetricDarkZoneFraction).toBe(0);
    expect(oneSidedFlow.darkZoneMixingStarvation).toBe(false);
    expect(oneSidedFlow.opticalRegime).toBe('optimal-uniform-penetration');

    // 3.2 mm (1/4" OD FEP) tubing with l_99 = 2.0 mm has mild one-sided gradient,
    // but 0% dark core under 360° radial-symmetric wrap-around LED illumination (R = 1.6 mm < l_99 = 2.0 mm)!
    const radialFlow = computeBeerLambertPenetration({
      epsilonMolarCm: 10000,
      concentrationM: 0.001,
      pathLengthCm: 0.32,
      reactorType: 'microflow-tubing',
      illuminationGeometry: 'radial-symmetric',
    });

    expect(radialFlow.hasDarkZone).toBe(false);
    expect(radialFlow.volumetricDarkZoneFraction).toBe(0);
    expect(radialFlow.darkZoneMixingStarvation).toBe(false);
    expect(radialFlow.recommendedMicroflowIdMm).toBe(4.0);
  });

  it('maintains precision in optically thin photon-slip and extreme optical-density regimes', () => {
    // Ultra-small absorbance A = 1e-13: 1 - 10^(-A) ~= A * ln(10) without float64 cancellation
    const tinyA = 1e-13;
    expect(computeDecadicAbsorbedFraction(tinyA)).toBeCloseTo(tinyA * Math.LN10, 20);
    expect(computeDecadicAbsorbedFraction(0)).toBe(0);
    expect(computeDecadicAbsorbedFraction(400)).toBe(1);

    const thin = computeBeerLambertPenetration({
      epsilonMolarCm: 150,
      concentrationM: 0.002, // alpha = 0.30 cm^-1
      pathLengthCm: 0.5, // A = 0.15 < 0.301
      reactorType: 'microflow-tubing',
    });
    expect(thin.opticalRegime).toBe('photon-slip-optically-thin');
    expect(thin.totalAbsorbedFraction).toBeCloseTo(1 - Math.pow(10, -0.15), 10);
    expect(thin.warnings.some((w) => w.includes('photon-slip'))).toBe(true);
  });

  it('quantifies inner-filter competitive photon partitioning and stretches required irradiation time', () => {
    // Primary photocatalyst: alpha_primary = 5000 * 0.002 = 10 cm^-1
    // Colored byproduct/substrate competitor: alpha_comp = 300 * 0.10 = 30 cm^-1
    // Total alpha = 40 cm^-1 -> primary gets only 10 / 40 = 25% of absorbed photons!
    const cleanPlan = planPhotoreactorScaleUp({
      wavelengthNm: 420,
      epsilonMolarCm: 5000,
      chromophoreConcentrationM: 0.002,
      pathLengthCm: 1.0, // A_clean = 10 -> ~100% total absorption
      reactionVolumeMl: 20,
      substrateConcentrationM: 0.1, // 2.0 mmol substrate
      targetPhotonEquivalents: 2.0,
      incidentPhotonFluxEinsteinPerS: 4.0e-5,
    });

    const screenedPlan = planPhotoreactorScaleUp({
      wavelengthNm: 420,
      epsilonMolarCm: 5000,
      chromophoreConcentrationM: 0.002,
      pathLengthCm: 1.0, // A_total = 40 -> ~100% total absorption, 25% partition
      reactionVolumeMl: 20,
      substrateConcentrationM: 0.1,
      targetPhotonEquivalents: 2.0,
      incidentPhotonFluxEinsteinPerS: 4.0e-5,
      competingAbsorbers: [
        { name: 'Colored imine intermediate', epsilonMolarCm: 300, concentrationM: 0.1 },
      ],
    });

    expect(screenedPlan.optics.primaryPhotonPartitionFraction).toBeCloseTo(0.25, 10);
    expect(screenedPlan.optics.productiveAbsorbedFraction).toBeCloseTo(0.25, 9);
    expect(screenedPlan.optics.innerFilterLossFraction).toBeCloseTo(0.75, 9);
    expect(screenedPlan.optics.l99Cm).toBeCloseTo(2 / 40, 10);
    expect(screenedPlan.optics.intrinsicPrimaryL99Cm).toBeCloseTo(2 / 10, 10);
    // Required absorbed-basis irradiation time increases 4x due to 75% parasitic inner-filter loss
    expect(
      screenedPlan.requiredIrradiationTimeSec / cleanPlan.requiredIrradiationTimeSec,
    ).toBeCloseTo(4.0, 6);
    expect(
      screenedPlan.optics.warnings.some((w) => w.includes('inner-filter')),
    ).toBe(true);
  });

  it('computes exact Planck-Einstein monochromatic photon energies and coupled LED photon flux', () => {
    const blue450 = computeEinsteinPhotonEnergy(450);
    const uva365 = computeEinsteinPhotonEnergy(365);

    // Standard photochemistry benchmarks: 450 nm = 265.837 kJ/einstein (2.7552 eV), 365 nm = 327.744 kJ/einstein
    expect(blue450.einsteinEnergyKjPerMol).toBeCloseTo(265.8368, 3);
    expect(blue450.photonEnergyEv).toBeCloseTo(2.7552, 3);
    expect(uva365.einsteinEnergyKjPerMol).toBeCloseTo(327.744, 3);

    // 20 W LED at 450 nm with 50% geometric coupling -> 10 W effective incident radiant flux
    const plan = planPhotoreactorScaleUp({
      wavelengthNm: 450,
      epsilonMolarCm: 12000,
      chromophoreConcentrationM: 0.001,
      pathLengthCm: 1.0,
      reactionVolumeMl: 50,
      substrateConcentrationM: 0.2,
      targetPhotonEquivalents: 1.5,
      opticalPowerW: 20,
      opticalCouplingEfficiency: 0.5,
    });

    expect(plan.effectiveIncidentOpticalPowerW).toBeCloseTo(10.0, 10);
    expect(plan.incidentPhotonFluxEinsteinPerS).toBeCloseTo(
      10.0 / blue450.einsteinEnergyJPerMol,
      10,
    );
  });

  it('plans campaign irradiation duration, coil residence time, and pump flow rate from target photon equivalents', () => {
    // alpha = 10 cm^-1, tubing ID = 0.10 cm (1.0 mm) -> A = 1.0 -> productiveAbsorbedFraction = 0.90
    // Campaign: 100 mL of 0.10 M substrate = 0.010 mol substrate; target = 2.5 einstein/mol
    // Required absorbed photons = 0.025 einstein; incident flux = 5.0e-5 einstein/s -> absorbed flux = 4.5e-5 einstein/s
    // Tubing length = 12.732395447 m of 1.0 mm ID -> active coil volume = 10.0 mL
    const tubingLengthM = 10 / (Math.PI * 0.05 * 0.05 * 100);
    const plan = planPhotoreactorScaleUp({
      wavelengthNm: 456,
      epsilonMolarCm: 10000,
      chromophoreConcentrationM: 0.001,
      pathLengthCm: 0.1,
      reactionVolumeMl: 100,
      substrateConcentrationM: 0.1,
      targetPhotonEquivalents: 2.5,
      incidentPhotonFluxEinsteinPerS: 5.0e-5,
      reactorType: 'microflow-tubing',
      flowTubingLengthM: tubingLengthM,
    });

    expect(plan.substrateMoles).toBeCloseTo(0.01, 10);
    expect(plan.requiredAbsorbedPhotonsEinstein).toBeCloseTo(0.025, 10);
    expect(plan.requiredIncidentPhotonsEinstein).toBeCloseTo(0.025 / 0.9, 10);
    expect(plan.irradiationTimeAbsorbedBasisSec).toBeCloseTo(555.555556, 4);
    expect(plan.irradiationTimeIncidentBasisSec).toBeCloseTo(500.0, 6);
    expect(plan.requiredIrradiationTimeSec).toBeCloseTo(555.555556, 4);
    expect(plan.activeIrradiatedVolumeMl).toBeCloseTo(10.0, 6);
    expect(plan.flowResidenceTimeSec).toBeCloseTo(55.555556, 4);
    expect(plan.recommendedFlowRateMlPerMin).toBeCloseTo(10.8, 5);
    expect(plan.molarProductivityMmolPerHour).toBeCloseTo(64.8, 5);
  });

  it('derives photon equivalents from quantum yield (closed photoredox vs radical chain) and computes mass throughput', () => {
    // Radical chain reaction with Phi = 4.0 at 90% target conversion -> chi_target = 0.90 / 4.0 = 0.225 einstein/mol
    const chainPlan = planPhotoreactorScaleUp({
      wavelengthNm: 390,
      epsilonMolarCm: 8000,
      chromophoreConcentrationM: 0.002,
      pathLengthCm: 0.2, // A = 3.2 -> 99.937% absorbed
      reactionVolumeMl: 250,
      substrateMoles: 0.05, // 50 mmol in 250 mL -> 0.20 M
      quantumYield: 4.0,
      targetConversionFraction: 0.9,
      photonEquivalentsBasis: 'incident',
      incidentPhotonFluxEinsteinPerS: 1.0e-4,
      productMolarMassGPerMol: 250.0,
      expectedChemicalYieldFraction: 0.88,
    });

    expect(chainPlan.substrateConcentrationM).toBeCloseTo(0.2, 10);
    expect(chainPlan.targetPhotonEquivalents).toBeCloseTo(0.225, 10);
    // Incident basis: required incident photons = 0.05 * 0.225 = 0.01125 einstein -> t = 112.5 s
    expect(chainPlan.requiredIrradiationTimeSec).toBeCloseTo(112.5, 6);
    // Isolated molar throughput = (50 mmol * 0.88 / 112.5 s) * 3600 s/h = 1408 mmol/h = 1.408 mol/h
    expect(chainPlan.molarProductivityMmolPerHour).toBeCloseTo(1408, 5);
    // Mass throughput = 1.408 mol/h * 250 g/mol = 352 g/h = 8448 g/day
    expect(chainPlan.massProductivityGPerHour).toBeCloseTo(352, 5);
    expect(chainPlan.massProductivityGPerDay).toBeCloseTo(8448, 4);
  });

  it('compares batch flask vs microflow coil scale-up and computes spatial Beer-Lambert profiles', () => {
    const cmp = compareBatchVsMicroflowPhotoreactor({
      wavelengthNm: 450,
      epsilonMolarCm: 14600,
      chromophoreConcentrationM: 0.001, // l_99 = 1.37 mm
      substrateConcentrationM: 0.1,
      campaignVolumeMl: 500,
      targetPhotonEquivalents: 2.0,
      batchDiameterCm: 8.0, // 80 mm round-bottom flask
      batchOpticalPowerW: 15,
      microflowTubingIdMm: 1.6, // 1/8" OD x 1.6 mm ID PFA coil under 360° LED wrap
      microflowCoilVolumeMl: 25,
      microflowOpticalPowerW: 45,
    });

    expect(cmp.batch.optics.darkZoneMixingStarvation).toBe(true);
    expect(cmp.microflow.optics.darkZoneMixingStarvation).toBe(false);
    expect(cmp.microflow.optics.volumetricDarkZoneFraction).toBe(0);
    expect(cmp.eliminatesDarkZoneStarvation).toBe(true);
    expect(cmp.volumetricDarkZoneReduction).toBeGreaterThan(0.95);
    expect(cmp.productivityGainFactor).toBeGreaterThan(2.5);
    expect(cmp.recommendation).toContain('eliminates batch dark-zone starvation');

    // Spatial irradiance profile across [0, l_99] (depth 0 -> 50% of l_99 = l_90 -> l_99)
    const profile = computeSpatialIntensityProfile(
      {
        epsilonMolarCm: 1000,
        concentrationM: 0.01, // alpha = 10 cm^-1 -> l_99 = 0.20 cm
        pathLengthCm: 0.2,
      },
      3,
    );
    expect(profile).toHaveLength(3);
    expect(profile[0]!.relativeIrradiance).toBeCloseTo(1.0, 12);
    expect(profile[1]!.depthCm).toBeCloseTo(0.1, 12); // l_90
    expect(profile[1]!.relativeIrradiance).toBeCloseTo(0.1, 10);
    expect(profile[2]!.depthCm).toBeCloseTo(0.2, 12); // l_99
    expect(profile[2]!.relativeIrradiance).toBeCloseTo(0.01, 10);
    expect(profile[2]!.cumulativeAbsorbedFraction).toBeCloseTo(0.99, 10);
  });

  it('rejects non-physical inputs and inconsistent substrate mole/concentration specifications', () => {
    expect(() =>
      computeBeerLambertPenetration({
        epsilonMolarCm: 0,
        concentrationM: 0.001,
        pathLengthCm: 1,
      }),
    ).toThrow(RangeError);

    expect(() =>
      planPhotoreactorScaleUp({
        wavelengthNm: 450,
        epsilonMolarCm: 10000,
        chromophoreConcentrationM: 0.001,
        pathLengthCm: 1,
        reactionVolumeMl: 100, // 0.1 L * 0.2 M = 0.02 mol, inconsistent with 0.05 mol!
        substrateConcentrationM: 0.2,
        substrateMoles: 0.05,
        targetPhotonEquivalents: 2,
        opticalPowerW: 10,
      }),
    ).toThrow(RangeError);

    expect(() =>
      planPhotoreactorScaleUp({
        wavelengthNm: 450,
        epsilonMolarCm: 10000,
        chromophoreConcentrationM: 0.001,
        pathLengthCm: 1,
        reactionVolumeMl: 50,
        substrateConcentrationM: 0.1,
        opticalPowerW: 10,
      }),
    ).toThrow(/targetPhotonEquivalents or quantumYield/);

    expect(() =>
      computeSpatialIntensityProfile(
        { epsilonMolarCm: 1000, concentrationM: 0.001, pathLengthCm: 1 },
        1,
      ),
    ).toThrow(RangeError);
  });
});
