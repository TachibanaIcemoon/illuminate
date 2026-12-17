import { describe, expect, it } from 'vitest';
import {
  BUFFER_CATALOG,
  computeIonicStrengthActivityFactor,
  computePolyproticSpeciation,
  computeSpeciationCurve,
  computeWaterDebyeHuckelParams,
  correctPkaForTemperatureAndIonicStrength,
  getBufferById,
  listBuffers,
  prepareBufferRecipe,
  recommendBuffersForPh,
  solveIsoelectricPh,
} from './bufferHendersonSpeciation.js';

describe('bufferHendersonSpeciation engine', () => {
  it('exposes an authentic 25-buffer catalog with all required biochemical systems and valid charge ladders', () => {
    const catalog = listBuffers();
    expect(catalog).toHaveLength(25);
    expect(BUFFER_CATALOG).toHaveLength(25);

    const ids = new Set(catalog.map((b) => b.id));
    expect(ids.size).toBe(25);

    const requiredNames = [
      'Phosphate PBS',
      'Tris',
      'HEPES',
      'MES',
      'MOPS',
      'PIPES',
      'Acetate',
      'Citrate',
      'Borate',
      'Carbonate',
    ];
    for (const name of requiredNames) {
      const entry = getBufferById(name);
      expect(entry, `Expected catalog to resolve "${name}"`).toBeDefined();
    }

    // Alias lookups
    expect(getBufferById('PBS')?.id).toBe('phosphate-pbs');
    expect(getBufferById('Tris-HCl')?.id).toBe('tris');
    expect(getBufferById('sodium bicarbonate')?.id).toBe('carbonate');

    for (const entry of catalog) {
      expect(entry.pKa25.length).toBeGreaterThanOrEqual(1);
      expect(entry.dpKadT).toHaveLength(entry.pKa25.length);
      expect(entry.speciesCharges).toHaveLength(entry.pKa25.length + 1);
      expect(entry.speciesLabels).toHaveLength(entry.pKa25.length + 1);

      for (let k = 0; k < entry.pKa25.length; k++) {
        if (k > 0) {
          expect(entry.pKa25[k]).toBeGreaterThan(entry.pKa25[k - 1]);
        }
        expect(entry.speciesCharges[k + 1]).toBe(entry.speciesCharges[k] - 1);
      }
    }
  });

  it('computes accurate water Debye-Huckel A(T), B(T), and Harned-Robinson pKw(T) benchmarks across 0..37 °C', () => {
    const w0 = computeWaterDebyeHuckelParams(0);
    const w25 = computeWaterDebyeHuckelParams(25);
    const w37 = computeWaterDebyeHuckelParams(37);

    expect(w0.debyeHuckelA).toBeCloseTo(0.4918, 3);
    expect(w0.pKw).toBeCloseTo(14.943, 2);

    expect(w25.dielectricConstant).toBeCloseTo(78.3, 1);
    expect(w25.waterDensityGPerCm3).toBeCloseTo(0.997, 3);
    expect(w25.debyeHuckelA).toBeCloseTo(0.5108, 3);
    expect(w25.debyeHuckelB).toBeCloseTo(0.3287, 3);
    expect(w25.pKw).toBeCloseTo(13.997, 3);

    expect(w37.debyeHuckelA).toBeCloseTo(0.5215, 3);
    expect(w37.pKw).toBeCloseTo(13.621, 2);
  });

  it('applies Davies and Debye-Huckel ionic-strength pKa′ corrections with exact charge-sign physics', () => {
    const I = 0.15;
    // Phosphate step 2: H2PO4- (-1) -> HPO4(2-) (-2), (2*z_acid - 1) = -3 -> strong downward shift
    const phos = correctPkaForTemperatureAndIonicStrength({
      pKa25: [2.148, 7.198, 12.35],
      speciesCharges: [0, -1, -2, -3],
      temperatureC: 25,
      ionicStrengthM: I,
      model: 'davies',
    });
    const fDavies = computeIonicStrengthActivityFactor(I, 'davies');
    const A = phos.waterParams.debyeHuckelA;
    expect(phos.pKaApparent[1]).toBeCloseTo(7.198 - 3 * A * fDavies, 6);
    expect(phos.pKaApparent[1]).toBeLessThan(6.86);

    // Acetate: CH3COOH (0) -> CH3COO- (-1), (2*z_acid - 1) = -1 -> moderate downward shift
    const acetate = correctPkaForTemperatureAndIonicStrength({
      pKa25: [4.756],
      speciesCharges: [0, -1],
      temperatureC: 25,
      ionicStrengthM: I,
      model: 'davies',
    });
    expect(acetate.pKaApparent[0]).toBeCloseTo(4.756 - 1 * A * fDavies, 6);

    // Cationic TrisH+ (+1) -> Tris (0), (2*z_acid - 1) = +1 -> upward pKa' shift with added salt!
    const trisDavies = correctPkaForTemperatureAndIonicStrength({
      pKa25: [8.072],
      speciesCharges: [1, 0],
      temperatureC: 25,
      ionicStrengthM: I,
      model: 'davies',
    });
    expect(trisDavies.pKaApparent[0]).toBeCloseTo(8.072 + 1 * A * fDavies, 6);
    expect(trisDavies.pKaApparent[0]).toBeGreaterThan(8.072);
    // Concentration constant pKa^c for z_base = 0 has gamma_H+ cancelling gamma_BH+
    expect(trisDavies.pKaConcentration[0]).toBeCloseTo(8.072, 6);

    // Extended vs Limiting Debye-Huckel ordering: f_limiting > f_extended at I = 0.1 M
    const fExt = computeIonicStrengthActivityFactor(0.1, 'debye-huckel', phos.waterParams.debyeHuckelB);
    const fLim = computeIonicStrengthActivityFactor(0.1, 'debye-huckel-limiting');
    expect(fLim).toBeGreaterThan(fExt);
    expect(computeIonicStrengthActivityFactor(0.1, 'none')).toBe(0);
  });

  it('captures Tris strong temperature drift (dpKa/dT = -0.028 K^-1) between 4 °C and 37 °C', () => {
    const tris4 = prepareBufferRecipe({
      bufferId: 'Tris',
      targetPh: 8.0,
      totalConcentrationM: 0.05,
      finalVolumeMl: 1000,
      temperatureC: 4,
      ionicStrengthModel: 'none',
    });
    const tris37 = prepareBufferRecipe({
      bufferId: 'Tris',
      targetPh: 8.0,
      totalConcentrationM: 0.05,
      finalVolumeMl: 1000,
      temperatureC: 37,
      ionicStrengthModel: 'none',
    });

    // At 4 °C: pKa = 8.072 + (-0.028)*(-21) = 8.660 -> pH 8.0 requires mostly Tris-HCl acid
    expect(tris4.pKaAtTemp[0]).toBeCloseTo(8.66, 5);
    expect(tris4.baseToAcidRatio).toBeCloseTo(Math.pow(10, 8.0 - 8.66), 5);
    expect(tris4.drySolidRecipe.acidMoles).toBeGreaterThan(tris4.drySolidRecipe.baseMoles);

    // At 37 °C: pKa = 8.072 + (-0.028)*(+12) = 7.736 -> pH 8.0 requires mostly Tris free base
    expect(tris37.pKaAtTemp[0]).toBeCloseTo(7.736, 5);
    expect(tris37.baseToAcidRatio).toBeCloseTo(Math.pow(10, 8.0 - 7.736), 5);
    expect(tris37.drySolidRecipe.baseMoles).toBeGreaterThan(tris37.drySolidRecipe.acidMoles);
  });

  it('evaluates exact polyprotic alpha_0..alpha_n(pH) fractional distributions and coupled Van Slyke capacity', () => {
    const phosPkas = [2.148, 7.198, 12.35];

    // At pH = pKa2 = 7.198, alpha_1 (H2PO4-) and alpha_2 (HPO4^2-) must be virtually identical
    const atPka2 = computePolyproticSpeciation(phosPkas, 7.198, {
      speciesCharges: [0, -1, -2, -3],
      totalConcentrationM: 0.1,
    });
    const sumAlpha = atPka2.alphas.reduce((acc, v) => acc + v, 0);
    expect(sumAlpha).toBeCloseTo(1.0, 12);
    expect(atPka2.alphas[1]).toBeCloseTo(atPka2.alphas[2], 5);
    expect(atPka2.alphas[1]).toBeCloseTo(0.5, 4);
    expect(atPka2.averageCharge).toBeCloseTo(-1.5, 4);
    // Monoprotic-isolated peak Van Slyke capacity: ln(10) * 0.25 * 0.1 = 0.0575646 M/pH
    expect(atPka2.bufferCapacityM).toBeCloseTo(Math.LN10 * 0.25 * 0.1, 4);

    // At amphiprotic midpoint pH = 0.5*(pKa1 + pKa2) = 4.673, alpha_0 === alpha_2 and H2PO4- dominates (>99%)
    const mid12 = 0.5 * (phosPkas[0] + phosPkas[1]);
    const atMid = computePolyproticSpeciation(phosPkas, mid12, {
      speciesCharges: [0, -1, -2, -3],
    });
    expect(atMid.alphas[0]).toBeCloseTo(atMid.alphas[2], 12);
    expect(atMid.dominantSpeciesIndex).toBe(1);
    expect(atMid.alphas[1]).toBeGreaterThan(0.99);

    // Overlapping triprotic Citrate (3.128, 4.761, 6.396) at pH = pKa2 = 4.761 has exact alpha_1 === alpha_2
    // and higher coupled buffer capacity than isolated monoprotic 0.25*ln(10)*C
    const citMid = computePolyproticSpeciation([3.128, 4.761, 6.396], 4.761, {
      totalConcentrationM: 0.1,
    });
    expect(citMid.alphas[1]).toBeCloseTo(citMid.alphas[2], 12);
    expect(citMid.alphas[3] / citMid.alphas[0]).toBeCloseTo(
      Math.pow(10, 3 * 4.761 - (3.128 + 4.761 + 6.396)),
      12,
    );
    expect(citMid.bufferCapacityM).toBeGreaterThan(Math.LN10 * 0.25 * 0.1);
  });

  it('solves multi-protic amphoteric isoelectric point pI and generates normalized speciation curves', () => {
    const glycine = getBufferById('glycine')!;
    const pIGly = solveIsoelectricPh(glycine.pKa25, glycine.speciesCharges);
    expect(pIGly).not.toBeNull();
    expect(pIGly!).toBeCloseTo(0.5 * (2.35 + 9.778), 6);

    const histidine = getBufferById('histidine')!;
    const pIHis = solveIsoelectricPh(histidine.pKa25, histidine.speciesCharges);
    expect(pIHis).not.toBeNull();
    expect(pIHis!).toBeCloseTo(0.5 * (6.04 + 9.17), 3);
    const hisAtPi = computePolyproticSpeciation(histidine.pKa25, pIHis!, {
      speciesCharges: histidine.speciesCharges,
    });
    expect(hisAtPi.averageCharge).toBeCloseTo(0, 9);

    // Purely anionic acid has no isoelectric point
    const phosphate = getBufferById('Phosphate PBS')!;
    expect(solveIsoelectricPh(phosphate.pKa25, phosphate.speciesCharges)).toBeNull();

    const curve = computeSpeciationCurve(phosphate.pKa25, { minPh: 0, maxPh: 14, stepPh: 1 });
    expect(curve).toHaveLength(15);
    expect(curve[0].dominantSpeciesIndex).toBe(0);
    expect(curve[14].dominantSpeciesIndex).toBe(3);
    for (const pt of curve) {
      expect(pt.alphas.reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 12);
    }
  });

  it('computes self-consistent 1x Phosphate PBS bench recipe (g + mL) with background NaCl/KCl ionic strength', () => {
    const pbs = prepareBufferRecipe({
      bufferId: 'Phosphate PBS',
      targetPh: 7.4,
      totalConcentrationM: 0.01,
      finalVolumeMl: 1000,
      temperatureC: 25,
      ionicStrengthModel: 'davies',
      includePbsSalts: true,
    });

    // Total phosphate moles = 0.010 mol in 1.0 L
    expect(pbs.drySolidRecipe.acidMoles + pbs.drySolidRecipe.baseMoles).toBeCloseTo(0.01, 10);
    expect(pbs.drySolidRecipe.naclMassGrams).toBeCloseTo(0.137 * 58.44, 5);
    expect(pbs.drySolidRecipe.kclMassGrams).toBeCloseTo(0.0027 * 74.55, 5);

    // Verify ionic strength consistency: I = 0.1397 + 1*C_H2PO4- + 3*C_HPO4(2-)
    const expectedI =
      0.1397 +
      pbs.drySolidRecipe.acidConcentrationM * 1 +
      pbs.drySolidRecipe.baseConcentrationM * 3;
    expect(pbs.ionicStrengthM).toBeCloseTo(expectedI, 5);

    // Because Davies shifts pKa2' from 7.198 down to ~6.83 at I ≈ 0.165 M, base/acid ratio > 3.5 (vs 1.59 ideal)
    expect(pbs.activePkaApparent).toBeCloseTo(6.83, 1);
    expect(pbs.baseToAcidRatio).toBeGreaterThan(3.5);

    // Volumetric stock solution recipe sums accurately to 1000 mL
    const stock = pbs.stockSolutionRecipe;
    expect(stock.feasibleWithinFinalVolume).toBe(true);
    expect(
      stock.acidStockVolumeMl + stock.baseStockVolumeMl + stock.diluentWaterVolumeMl,
    ).toBeCloseTo(1000, 8);

    // Titration recipe equivalence: 1 M NaOH mL equals baseMoles * 1000
    expect(pbs.titrationRecipe.naohVolumeMl).toBeCloseTo(pbs.drySolidRecipe.baseMoles * 1000, 8);
  });

  it('solves full-span triprotic Citrate (H3Cit + Na3Cit·2H2O) and neat liquid Acetate recipes accurately', () => {
    // 50 mM Citrate buffer, 500 mL, pH 4.80 at 25 °C
    const citrate = prepareBufferRecipe({
      bufferId: 'Citrate',
      targetPh: 4.8,
      totalConcentrationM: 0.05,
      finalVolumeMl: 500,
      temperatureC: 25,
      ionicStrengthModel: 'davies',
    });

    // Total moles = 0.05 M * 0.5 L = 0.025 mol
    expect(citrate.drySolidRecipe.acidMoles + citrate.drySolidRecipe.baseMoles).toBeCloseTo(
      0.025,
      10,
    );
    // Proton conservation: 3 * f_base === nu_bar(pH)
    expect(3 * citrate.baseMoleFraction).toBeCloseTo(
      citrate.speciation.averageDeprotonation,
      8,
    );
    expect(citrate.drySolidRecipe.acidMassGrams).toBeGreaterThan(0);
    expect(citrate.drySolidRecipe.baseMassGrams).toBeGreaterThan(0);

    // 100 mM Acetate buffer, 250 mL, pH 5.00 -> glacial acetic acid reports neat liquid volume (g / 1.049 g/mL)
    const acetate = prepareBufferRecipe({
      bufferId: 'Acetate',
      targetPh: 5.0,
      totalConcentrationM: 0.1,
      finalVolumeMl: 250,
      temperatureC: 25,
    });
    expect(acetate.drySolidRecipe.acidNeatLiquidVolumeMl).not.toBeNull();
    expect(acetate.drySolidRecipe.acidNeatLiquidVolumeMl!).toBeCloseTo(
      acetate.drySolidRecipe.acidMassGrams / 1.049,
      8,
    );
  });

  it('recommends optimal buffers for target pH and filters out primary amines for NHS-ester workflows', () => {
    const allAt8 = recommendBuffersForPh(8.0, {
      temperatureC: 25,
      ionicStrengthM: 0.1,
      excludePrimaryAmines: false,
    });
    expect(allAt8.some((r) => r.buffer.id === 'tris')).toBe(true);

    const amineFreeAt8 = recommendBuffersForPh(8.0, {
      temperatureC: 25,
      ionicStrengthM: 0.1,
      excludePrimaryAmines: true,
    });
    expect(amineFreeAt8.length).toBeGreaterThan(0);
    expect(amineFreeAt8.some((r) => r.buffer.id === 'tris')).toBe(false);
    expect(amineFreeAt8.some((r) => r.buffer.id === 'glycine')).toBe(false);
    expect(amineFreeAt8.some((r) => r.buffer.id === 'hepes' || r.buffer.id === 'tricine')).toBe(
      true,
    );

    // Sorted descending by Van Slyke buffer capacity
    for (let i = 1; i < amineFreeAt8.length; i++) {
      expect(amineFreeAt8[i - 1].bufferCapacityVanSlykeM).toBeGreaterThanOrEqual(
        amineFreeAt8[i].bufferCapacityVanSlykeM - 1e-9,
      );
    }
  });
});
