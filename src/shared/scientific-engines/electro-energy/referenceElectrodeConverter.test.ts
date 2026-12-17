import { describe, expect, it } from 'vitest';
import {
  FARADAY_CONSTANT_F,
  FC_SOLVENT_POTENTIALS_VS_SHE,
  GAS_CONSTANT_R,
  REFERENCE_ELECTRODE_SPECS,
  calibrateReferenceAgainstRhe,
  computeElectrodePotentialVsShe,
  computeNernstDecadicSlope,
  convertPotentialSeries,
  convertReferencePotential,
  normalizeReferenceElectrodeId,
} from './referenceElectrodeConverter.js';

describe('referenceElectrodeConverter', () => {
  it('computes exact CODATA Nernst decadic slope and converts Ag/AgCl (sat., 3.0M, 1.0M) & SCE to RHE at 25 °C', () => {
    const expectedSlope298 =
      ((GAS_CONSTANT_R * 298.15) / FARADAY_CONSTANT_F) * Math.LN10;
    expect(computeNernstDecadicSlope(298.15)).toBeCloseTo(0.0591593497, 9);
    expect(computeNernstDecadicSlope(298.15)).toBeCloseTo(expectedSlope298, 12);

    // CO2RR cathode at -1.000 V vs Ag/AgCl (sat. KCl) in CO2-saturated 0.1 M KHCO3 (pH = 6.8)
    const satResult = convertReferencePotential({
      potentialV: -1.0,
      from: 'Ag/AgCl (sat. KCl)',
      to: 'RHE',
      pH: 6.8,
      temperatureC: 25,
    });
    const expectedRheFromSat = -1.0 + 0.197 + 6.8 * expectedSlope298;
    expect(satResult.from).toBe('Ag/AgCl_sat');
    expect(satResult.to).toBe('RHE');
    expect(satResult.convertedPotentialV).toBeCloseTo(expectedRheFromSat, 9);
    expect(satResult.potentialVsSheV).toBeCloseTo(-0.803, 9);
    expect(satResult.nernstPhShiftV).toBeCloseTo(6.8 * expectedSlope298, 9);

    // Same physical SHE potential (-0.803 V vs SHE) expressed in Ag/AgCl (3.0M), Ag/AgCl (1.0M), and SCE
    expect(satResult.allScalesV['Ag/AgCl_3.0M']).toBeCloseTo(-0.803 - 0.21, 9);
    expect(satResult.allScalesV['Ag/AgCl_1.0M']).toBeCloseTo(-0.803 - 0.235, 9);
    expect(satResult.allScalesV.SCE).toBeCloseTo(-0.803 - 0.2412, 9);

    // Converting back from SCE to RHE yields identical RHE potential
    const sceToRhe = convertReferencePotential({
      potentialV: satResult.allScalesV.SCE!,
      from: 'SCE',
      to: 'RHE',
      pH: 6.8,
    });
    expect(sceToRhe.convertedPotentialV).toBeCloseTo(expectedRheFromSat, 9);
  });

  it('accurately converts alkaline Hg/HgO (1.0M KOH & 0.1M KOH) benchmarks and flags alkaline chloride warnings', () => {
    const slope = computeNernstDecadicSlope(298.15);

    // Alkaline OER at +0.632 V vs Hg/HgO (1.0M KOH) in 1.0 M KOH (pH = 14.0)
    const oer1M = convertReferencePotential({
      potentialV: 0.632,
      from: 'Hg/HgO (1.0M KOH)',
      to: 'RHE',
      pH: 14.0,
    });
    expect(oer1M.from).toBe('Hg/HgO_1.0M');
    expect(oer1M.convertedPotentialV).toBeCloseTo(0.632 + 0.098 + 14.0 * slope, 9);
    expect(oer1M.warnings).toHaveLength(0);

    // Alkaline ORR half-wave potential at -0.084 V vs Hg/HgO (0.1M KOH) in 0.1 M KOH (pH = 13.0)
    const orr01M = convertReferencePotential({
      potentialV: -0.084,
      from: 'Hg/HgO (0.1M KOH)',
      to: 'RHE',
      pH: 13.0,
    });
    expect(orr01M.from).toBe('Hg/HgO_0.1M');
    expect(orr01M.convertedPotentialV).toBeCloseTo(-0.084 + 0.165 + 13.0 * slope, 9);

    // Using Ag/AgCl in 1.0 M KOH (pH 14) emits an alkaline incompatibility warning
    const improperAgAgCl = convertReferencePotential({
      potentialV: 0.5,
      from: 'Ag/AgCl_sat',
      to: 'RHE',
      pH: 14.0,
    });
    expect(improperAgAgCl.warnings.length).toBeGreaterThan(0);
    expect(improperAgAgCl.warnings[0]).toContain('Hg/HgO');
  });

  it('maintains exact bidirectional round-trip invertibility across Hg/Hg2SO4 and all 11 reference scales', () => {
    // Acidic chloride-free Pt ORR at +0.900 V vs RHE in 0.1 M HClO4 (pH = 1.0)
    const rheToMse = convertReferencePotential({
      potentialV: 0.9,
      from: 'RHE',
      to: 'Hg/Hg2SO4',
      pH: 1.0,
      temperatureK: 298.15,
    });
    const slope = computeNernstDecadicSlope(298.15);
    expect(rheToMse.convertedPotentialV).toBeCloseTo(0.9 - slope * 1.0 - 0.64, 9);

    const scales = Object.keys(REFERENCE_ELECTRODE_SPECS);
    for (const target of scales) {
      const forward = convertReferencePotential({
        potentialV: 0.35,
        from: 'SHE',
        to: target,
        pH: 7.2,
        temperatureK: 310.15,
      });
      const backward = convertReferencePotential({
        potentialV: forward.convertedPotentialV,
        from: target,
        to: 'SHE',
        pH: 7.2,
        temperatureK: 310.15,
      });
      expect(backward.convertedPotentialV).toBeCloseTo(0.35, 11);
    }
  });

  it('compensates elevated-temperature Nernst slope (80 °C) and distinguishes immersed vs external 25 °C bridge probes', () => {
    const tempK = 353.15; // 80.0 °C PEM/alkaline electrolyzer operating temperature
    const slope353 = computeNernstDecadicSlope(tempK);
    expect(slope353).toBeCloseTo(0.0700725284, 9);

    // Case A: Reference probe immersed isothermally at 80 °C (dE/dT = -1.01 mV/K for Ag/AgCl sat.)
    const immersed = convertReferencePotential({
      potentialV: -0.25,
      from: 'Ag/AgCl_sat',
      to: 'RHE',
      pH: 1.0,
      temperatureC: 80,
      includeElectrodeThermalDrift: true,
    });
    const expectedImmersedAgAgCl = 0.197 + -1.01e-3 * (353.15 - 298.15);
    expect(immersed.sourceReferenceVsSheV).toBeCloseTo(expectedImmersedAgAgCl, 9);
    expect(immersed.convertedPotentialV).toBeCloseTo(-0.25 + expectedImmersedAgAgCl + slope353, 9);

    // Case B: Reference probe kept at 25 °C via external Luggin capillary while working cell is at 80 °C
    const externalBridge = convertReferencePotential({
      potentialV: -0.25,
      from: 'Ag/AgCl_sat',
      to: 'RHE',
      pH: 1.0,
      temperatureC: 80,
      includeElectrodeThermalDrift: false,
    });
    expect(externalBridge.referenceTemperatureK).toBe(298.15);
    expect(externalBridge.sourceReferenceVsSheV).toBeCloseTo(0.197, 9);
    // Cell Nernst pH slope STILL uses 80 °C (353.15 K)!
    expect(externalBridge.convertedPotentialV).toBeCloseTo(-0.25 + 0.197 + slope353, 9);
  });

  it('converts battery Li/Li+ potentials with unit and non-unit Li+ thermodynamic activity', () => {
    // LiFePO4 plateau at +3.420 V vs Li/Li+ (a_Li+ = 1.0, 25 °C) -> +0.3799 V vs SHE
    const lfp = convertReferencePotential({
      potentialV: 3.42,
      from: 'Li/Li+',
      to: 'SHE',
      temperatureK: 298.15,
    });
    expect(lfp.convertedPotentialV).toBeCloseTo(3.42 - 3.0401, 9);

    // Dilute 0.10 activity Li+ shifts E(Li/Li+ vs SHE) by +(R*T/F)*ln(0.10) = -59.159 mV
    const diluteLiRef = computeElectrodePotentialVsShe('Li/Li+', {
      temperatureK: 298.15,
      liIonActivity: 0.1,
    });
    expect(diluteLiRef).toBeCloseTo(-3.0401 - computeNernstDecadicSlope(298.15), 9);
  });

  it('supports multi-solvent Fc/Fc+ conversions and computes IUPAC absolute vacuum electron energy', () => {
    // 0.000 V vs Fc/Fc+ in MeCN (+0.624 V vs SHE) -> E_vac = -(0.624 + 4.44) = -5.064 eV
    const mecn = convertReferencePotential({
      potentialV: 0.0,
      from: 'Fc/Fc+',
      to: 'SHE',
    });
    expect(mecn.convertedPotentialV).toBeCloseTo(FC_SOLVENT_POTENTIALS_VS_SHE.MeCN, 9);
    expect(mecn.vacuumEnergyEv).toBeCloseTo(-5.064, 6);

    // Converting a molecular catalyst reduction peak (-1.450 V vs Fc/Fc+ in DMF) to SCE
    const dmfToSce = convertReferencePotential({
      potentialV: -1.45,
      from: 'Fc/Fc+',
      to: 'SCE',
      fcSolvent: 'DMF',
    });
    expect(dmfToSce.convertedPotentialV).toBeCloseTo(-1.45 + 0.678 - 0.2412, 9);
  });

  it('applies exact H2 partial-pressure Nernst correction to RHE in humidified/high-altitude cells', () => {
    // At 80 °C, saturated water vapor reduces dry H2 partial pressure to ~0.53925 bar in a 1 atm bubbler
    const pH2 = 0.53925;
    const tempK = 353.15;
    const expectedPressureTerm =
      ((GAS_CONSTANT_R * tempK) / (2 * FARADAY_CONSTANT_F)) * Math.log(pH2);

    const humidRhe = convertReferencePotential({
      potentialV: 0.0,
      from: 'SHE',
      to: 'RHE',
      pH: 0.0,
      temperatureK: tempK,
      hydrogenPartialPressureBar: pH2,
    });
    expect(humidRhe.hydrogenPressureShiftV).toBeCloseTo(expectedPressureTerm, 10);
    // Lower P_H2 shifts E(RHE vs SHE) slightly positive (+9.40 mV), so 0 V vs SHE is -9.40 mV vs RHE
    expect(humidRhe.convertedPotentialV).toBeCloseTo(expectedPressureTerm, 10);
    expect(humidRhe.convertedPotentialMv).toBeCloseTo(-9.401, 2);
  });

  it('calibrates laboratory reference probes from Pt/H2 RHE crossover and batch-converts sweep series', () => {
    const slope = computeNernstDecadicSlope(298.15);
    // Nominal Ag/AgCl (3.0M) in 0.5 M H2SO4 (pH = 0.30): ideal crossover is -(0.210 + 0.30 * 0.059159) = -0.22775 V
    // Suppose probe has +3.2 mV drift -> measured crossover = -0.23095 V
    const cal = calibrateReferenceAgainstRhe({
      electrode: 'Ag/AgCl (3.0M)',
      measuredRheZeroCurrentVsRefV: -(0.2132 + 0.3 * slope),
      pH: 0.3,
      temperatureK: 298.15,
    });
    expect(cal.electrode).toBe('Ag/AgCl_3.0M');
    expect(cal.calibratedPotentialVsSheV).toBeCloseTo(0.2132, 7);
    expect(cal.driftFromNominalMv).toBeCloseTo(3.2, 5);
    expect(cal.healthStatus).toBe('healthy');

    // Degraded probe with -22 mV drift triggers replace_or_refill
    const degraded = calibrateReferenceAgainstRhe({
      electrode: 'SCE',
      measuredRheZeroCurrentVsRefV: -(0.2192 + 1.0 * slope),
      pH: 1.0,
    });
    expect(degraded.driftFromNominalMv).toBeCloseTo(-22.0, 4);
    expect(degraded.healthStatus).toBe('replace_or_refill');

    // Batch LSV sweep conversion matches individual point conversions
    const lsvSweep = [-0.2, 0.0, 0.2, 0.4, 0.6];
    const convertedSweep = convertPotentialSeries(lsvSweep, {
      from: 'Ag/AgCl_3.0M',
      to: 'RHE',
      pH: 0.3,
      customPotentialsVsShe: { 'Ag/AgCl_3.0M': cal.calibratedPotentialVsSheV },
    });
    expect(convertedSweep).toHaveLength(5);
    for (let i = 0; i < lsvSweep.length; i++) {
      expect(convertedSweep[i]).toBeCloseTo(lsvSweep[i]! + cal.directShiftToRheV, 10);
    }
  });

  it('normalizes aliases and rejects missing RHE pH or conflicting/non-physical thermodynamic inputs', () => {
    expect(normalizeReferenceElectrodeId('NHE')).toBe('SHE');
    expect(normalizeReferenceElectrodeId('MSE')).toBe('Hg/Hg2SO4');
    expect(normalizeReferenceElectrodeId('Ag/AgCl (1.0M KCl)')).toBe('Ag/AgCl_1.0M');
    expect(normalizeReferenceElectrodeId('Fc+/Fc')).toBe('Fc/Fc+');

    expect(() =>
      convertReferencePotential({ potentialV: 0.1, from: 'SCE', to: 'RHE' }),
    ).toThrow(/pH is required/i);

    expect(() =>
      convertReferencePotential({
        potentialV: 0.1,
        from: 'SCE',
        to: 'SHE',
        temperatureK: 300,
        temperatureC: 25,
      }),
    ).toThrow(/Conflicting temperature/i);

    expect(() =>
      convertReferencePotential({
        potentialV: 0.1,
        from: 'SCE',
        to: 'SHE',
        temperatureK: -10,
      }),
    ).toThrow(RangeError);

    expect(() => normalizeReferenceElectrodeId('Cu/CuSO4_unknown')).toThrow(/Unsupported/i);
  });
});
