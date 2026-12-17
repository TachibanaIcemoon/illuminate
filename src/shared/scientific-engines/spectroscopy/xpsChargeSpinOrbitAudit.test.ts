import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ADVENTITIOUS_C1S_EV,
  auditSpinOrbitDoublet,
  auditXpsSpectrumFit,
  bindingToKineticEnergy,
  calibrateXpsChargeReference,
  getSpinOrbitBranchingSpec,
  getSpinOrbitReference,
} from './xpsChargeSpinOrbitAudit.js';

describe('xpsChargeSpinOrbitAudit', () => {
  it('calibrates binding energy to adventitious C 1s = 284.80 eV and converts BE to KE', () => {
    const posCharge = calibrateXpsChargeReference({
      measuredC1sEv: 286.35,
      anodeSource: 'Al_Ka_mono',
      peaks: [
        { id: 'O1s_lattice', measuredBindingEnergyEv: 531.55, fwhmEv: 1.15, area: 4200 },
        { id: 'Ti2p3_2', measuredBindingEnergyEv: 460.25, fwhmEv: 1.2, area: 3100 },
      ],
    });

    expect(posCharge.targetReferenceEv).toBe(DEFAULT_ADVENTITIOUS_C1S_EV);
    expect(posCharge.calibrationShiftEv).toBeCloseTo(-1.55, 5);
    expect(posCharge.apparentSurfaceChargingEv).toBeCloseTo(1.55, 5);
    expect(posCharge.chargingRegime).toBe('moderate_positive_charging');
    expect(posCharge.calibratedPeaks[0].calibratedBindingEnergyEv).toBeCloseTo(530.0, 5);
    expect(posCharge.calibratedPeaks[0].calibratedKineticEnergyEv).toBeCloseTo(956.6, 5);
    expect(posCharge.calibratedPeaks[1].calibratedBindingEnergyEv).toBeCloseTo(458.7, 5);
    expect(bindingToKineticEnergy(284.8, 1253.6, 4.4)).toBeCloseTo(964.4, 5);

    const overComp = calibrateXpsChargeReference({
      measuredC1sEv: 282.9,
      measuredC1sFwhmEv: 2.55,
    });
    expect(overComp.calibrationShiftEv).toBeCloseTo(1.9, 5);
    expect(overComp.chargingRegime).toBe('flood_gun_overcompensation');
    expect(overComp.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('computes exact quantum-mechanical (2J + 1) branching ratios for 2p, 3d, and 4f subshells', () => {
    const pSpec = getSpinOrbitBranchingSpec('Cu 2p');
    expect(pSpec.degeneracyHigh).toBe(4);
    expect(pSpec.degeneracyLow).toBe(2);
    expect(pSpec.ratioLabel).toBe('2:1');
    expect(pSpec.theoreticalAreaRatioHighToLow).toBeCloseTo(2.0, 6);

    const dSpec = getSpinOrbitBranchingSpec('Pd 3d');
    expect(dSpec.degeneracyHigh).toBe(6);
    expect(dSpec.degeneracyLow).toBe(4);
    expect(dSpec.ratioLabel).toBe('3:2');
    expect(dSpec.theoreticalAreaRatioHighToLow).toBeCloseTo(1.5, 6);

    const fSpec = getSpinOrbitBranchingSpec('Pt 4f');
    expect(fSpec.degeneracyHigh).toBe(8);
    expect(fSpec.degeneracyLow).toBe(6);
    expect(fSpec.ratioLabel).toBe('4:3');
    expect(fSpec.theoreticalAreaRatioHighToLow).toBeCloseTo(4 / 3, 6);

    expect(() => getSpinOrbitBranchingSpec('C 1s')).toThrow(/s-orbital singlet/i);
  });

  it('passes physically compliant doublets for Cu 2p, Fe 2p, Pd 3d, Pt 4f, Ti 2p, and Ce 3d', () => {
    const compliantCases = [
      {
        coreLevel: 'Cu 2p',
        highJComponent: { bindingEnergyEv: 932.60, area: 2000, fwhmEv: 1.25 },
        lowJComponent: { bindingEnergyEv: 952.40, area: 1000, fwhmEv: 1.45 },
      },
      {
        coreLevel: 'Fe 2p',
        highJComponent: { bindingEnergyEv: 706.75, area: 1800, fwhmEv: 1.30 },
        lowJComponent: { bindingEnergyEv: 719.85, area: 900, fwhmEv: 1.55 },
      },
      {
        coreLevel: 'Pd 3d',
        highJComponent: { bindingEnergyEv: 335.10, area: 1500, fwhmEv: 1.05 },
        lowJComponent: { bindingEnergyEv: 340.36, area: 1000, fwhmEv: 1.08 },
      },
      {
        coreLevel: 'Pt 4f',
        highJComponent: { bindingEnergyEv: 71.10, area: 1600, fwhmEv: 0.95 },
        lowJComponent: { bindingEnergyEv: 74.43, area: 1200, fwhmEv: 0.96 },
      },
      {
        coreLevel: 'Ti 2p',
        highJComponent: { bindingEnergyEv: 458.70, area: 2400, fwhmEv: 1.15 },
        lowJComponent: { bindingEnergyEv: 464.42, area: 1200, fwhmEv: 1.95 },
      },
      {
        coreLevel: 'Ce 3d',
        highJComponent: { bindingEnergyEv: 882.40, area: 1800, fwhmEv: 2.10 },
        lowJComponent: { bindingEnergyEv: 900.90, area: 1200, fwhmEv: 2.15 },
      },
    ];

    for (const doublet of compliantCases) {
      const result = auditSpinOrbitDoublet(doublet);
      expect(result.passed, `${doublet.coreLevel} should pass`).toBe(true);
      expect(result.areaRatioCompliant).toBe(true);
      expect(result.splittingCompliant).toBe(true);
      expect(result.fwhmCompliant).toBe(true);
      expect(result.violations).toHaveLength(0);
    }
  });

  it('flags unconstrained 2J+1 area-ratio violations and computes locked low-J repair targets', () => {
    const badPt4f = auditSpinOrbitDoublet({
      coreLevel: 'Pt 4f',
      highJComponent: { bindingEnergyEv: 71.15, area: 1200, fwhmEv: 1.10 },
      lowJComponent: { bindingEnergyEv: 74.48, area: 1200, fwhmEv: 1.10 }, // 1:1 instead of 4:3
    });

    expect(badPt4f.passed).toBe(false);
    expect(badPt4f.areaRatioCompliant).toBe(false);
    expect(badPt4f.measuredAreaRatioHighToLow).toBeCloseTo(1.0, 5);
    expect(badPt4f.violations.map((v) => v.code)).toContain('area_branching_ratio_mismatch');
    expect(badPt4f.recommendedConstrainedLowJ.area).toBeCloseTo(900, 5);
    expect(badPt4f.recommendedConstrainedLowJ.bindingEnergyEv).toBeCloseTo(71.15 + 3.33, 5);
  });

  it('detects spin-orbit splitting errors including oxidation-state-specific Ti 2p shifts', () => {
    const badCu2p = auditSpinOrbitDoublet({
      coreLevel: 'Cu 2p',
      highJComponent: { bindingEnergyEv: 932.6, area: 2000, fwhmEv: 1.3 },
      lowJComponent: { bindingEnergyEv: 950.2, area: 1000, fwhmEv: 1.4 }, // 17.6 eV instead of 19.8 eV
    });
    expect(badCu2p.passed).toBe(false);
    expect(badCu2p.splittingCompliant).toBe(false);
    expect(badCu2p.violations.map((v) => v.code)).toContain('spin_orbit_splitting_mismatch');

    // Metallic Ti0 splitting (6.10 eV) is invalid when assigned to Ti4+ (TiO2 = 5.72 eV)
    const misassignedTi4 = auditSpinOrbitDoublet({
      coreLevel: 'Ti 2p',
      chemicalState: 'Ti4+',
      highJComponent: { bindingEnergyEv: 458.7, area: 2000, fwhmEv: 1.2 },
      lowJComponent: { bindingEnergyEv: 464.8, area: 1000, fwhmEv: 1.8 },
    });
    expect(misassignedTi4.passed).toBe(false);
    expect(misassignedTi4.splittingCompliant).toBe(false);

    // Same 6.10 eV splitting passes when assigned to metallic Ti0
    const validTi0 = auditSpinOrbitDoublet({
      coreLevel: 'Ti 2p',
      chemicalState: 'Ti0',
      highJComponent: { bindingEnergyEv: 453.9, area: 2000, fwhmEv: 1.1 },
      lowJComponent: { bindingEnergyEv: 460.0, area: 1000, fwhmEv: 1.4 },
    });
    expect(validTi0.passed).toBe(true);
    expect(getSpinOrbitReference('Ti', '2p')?.nominalSplittingEv).toBeCloseTo(5.72, 5);
  });

  it('rejects inverted spin-orbit component ordering where BE(low-J) <= BE(high-J)', () => {
    const invertedCe3d = auditSpinOrbitDoublet({
      coreLevel: 'Ce 3d',
      highJComponent: { bindingEnergyEv: 900.9, area: 1800, fwhmEv: 2.0 },
      lowJComponent: { bindingEnergyEv: 882.4, area: 1200, fwhmEv: 2.0 },
    });

    expect(invertedCe3d.passed).toBe(false);
    expect(invertedCe3d.measuredSplittingEv).toBeCloseTo(-18.5, 5);
    expect(invertedCe3d.violations.map((v) => v.code)).toContain('inverted_spin_orbit_order');
  });

  it('enforces instrumental minimum FWHM and single-state maximum FWHM bounds across anodes', () => {
    const spikeFit = auditSpinOrbitDoublet(
      {
        coreLevel: 'Pd 3d',
        highJComponent: { bindingEnergyEv: 335.10, area: 1500, fwhmEv: 0.62 },
        lowJComponent: { bindingEnergyEv: 340.36, area: 1000, fwhmEv: 0.62 },
      },
      { anodeSource: 'Mg_Ka_nonmono' }, // minFwhmEv = 0.75 eV for non-monochromatic Mg Ka
    );
    expect(spikeFit.passed).toBe(false);
    expect(spikeFit.fwhmCompliant).toBe(false);
    expect(spikeFit.violations.map((v) => v.code)).toContain('fwhm_below_instrument_limit');

    const overBroadFit = auditSpinOrbitDoublet({
      coreLevel: 'Pd 3d',
      highJComponent: { bindingEnergyEv: 335.10, area: 1500, fwhmEv: 3.85 },
      lowJComponent: { bindingEnergyEv: 340.36, area: 1000, fwhmEv: 3.85 },
    });
    expect(overBroadFit.passed).toBe(false);
    expect(overBroadFit.violations.map((v) => v.code)).toContain('fwhm_above_single_state_limit');
  });

  it('distinguishes allowed Coster-Kronig broadening (Ti 2p) from unphysical FWHM asymmetry (Pt 4f)', () => {
    // Ratio 1.75 (2.10 / 1.20) is physically valid for Ti 2p due to L2L3V Coster-Kronig decay
    const validCkTi2p = auditSpinOrbitDoublet({
      coreLevel: 'Ti 2p',
      highJComponent: { bindingEnergyEv: 458.70, area: 2000, fwhmEv: 1.20 },
      lowJComponent: { bindingEnergyEv: 464.42, area: 1000, fwhmEv: 2.10 },
    });
    expect(validCkTi2p.passed).toBe(true);

    // Same 1.75 ratio on Pt 4f (no Coster-Kronig channel) is flagged as unphysical
    const invalidAsymPt4f = auditSpinOrbitDoublet({
      coreLevel: 'Pt 4f',
      highJComponent: { bindingEnergyEv: 71.10, area: 1600, fwhmEv: 1.00 },
      lowJComponent: { bindingEnergyEv: 74.43, area: 1200, fwhmEv: 1.75 },
    });
    expect(invalidAsymPt4f.passed).toBe(false);
    expect(invalidAsymPt4f.violations.map((v) => v.code)).toContain(
      'fwhm_doublet_asymmetry_violation',
    );

    // Narrower low-J than high-J (ratio 0.65 < 0.85) is unphysical even on Coster-Kronig levels
    const reverseAsymFe2p = auditSpinOrbitDoublet({
      coreLevel: 'Fe 2p',
      highJComponent: { bindingEnergyEv: 710.80, area: 2000, fwhmEv: 2.20 },
      lowJComponent: { bindingEnergyEv: 724.35, area: 1000, fwhmEv: 1.43 },
    });
    expect(reverseAsymFe2p.passed).toBe(false);
    expect(reverseAsymFe2p.violations.map((v) => v.code)).toContain(
      'fwhm_doublet_asymmetry_violation',
    );
  });

  it('runs end-to-end charged catalyst spectrum calibration and multi-doublet audit', () => {
    // Sample experiences +1.80 eV positive static charging (raw C 1s = 286.60 eV)
    const report = auditXpsSpectrumFit({
      measuredC1sEv: 286.60,
      measuredC1sFwhmEv: 1.35,
      singlets: [{ id: 'O1s_TiO2', measuredBindingEnergyEv: 531.70, fwhmEv: 1.25, area: 5100 }],
      doublets: [
        {
          id: 'Pt0_4f',
          coreLevel: 'Pt 4f',
          highJComponent: { bindingEnergyEv: 72.90, area: 1600, fwhmEv: 1.05 },
          lowJComponent: { bindingEnergyEv: 76.23, area: 1200, fwhmEv: 1.06 },
        },
        {
          id: 'PdO_3d_bad_fit',
          coreLevel: 'Pd 3d',
          highJComponent: { bindingEnergyEv: 338.60, area: 1500, fwhmEv: 1.20 },
          lowJComponent: { bindingEnergyEv: 343.86, area: 600, fwhmEv: 1.20 }, // 2.5:1 instead of 3:2
        },
      ],
    });

    expect(report.chargeCalibration.calibrationShiftEv).toBeCloseTo(-1.80, 5);
    expect(report.calibratedSinglets[0].calibratedBindingEnergyEv).toBeCloseTo(529.90, 5);
    expect(report.doubletAudits[0].calibratedHighJBeEv).toBeCloseTo(71.10, 5);
    expect(report.doubletAudits[0].measuredSplittingEv).toBeCloseTo(3.33, 5);
    expect(report.doubletAudits[0].passed).toBe(true);

    expect(report.doubletAudits[1].calibratedHighJBeEv).toBeCloseTo(336.80, 5);
    expect(report.doubletAudits[1].passed).toBe(false);

    expect(report.totalDoublets).toBe(2);
    expect(report.passedDoublets).toBe(1);
    expect(report.failedDoublets).toBe(1);
    expect(report.allCompliant).toBe(false);
  });
});
