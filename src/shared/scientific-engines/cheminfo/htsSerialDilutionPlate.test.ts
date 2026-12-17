import { describe, expect, it } from 'vitest';
import {
  evaluateDmsoTolerance,
  formatWellCoordinate,
  getSchemeDilutionFactor,
  listLabwareCoordinates,
  parseWellCoordinate,
  planHtsSerialDilution,
  planMasterStockPreparation,
} from './htsSerialDilutionPlate.js';

describe('htsSerialDilutionPlate', () => {
  it('computes exact mass-balanced 2-fold serial dilution transfer cascades with vehicle control', () => {
    const plan = planHtsSerialDilution({
      compoundId: 'IMATINIB',
      scheme: '2-fold',
      stockConcentrationUm: 10_000, // 10 mM in 100% DMSO
      topConcentrationUm: 100,
      numPoints: 8,
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 0,
      includeVehicleControl: true,
    });

    expect(plan.labwareFormat).toBe('96-well');
    expect(plan.occupiedWellCount).toBe(9);
    expect(plan.emptyWellCount).toBe(87);
    expect(plan.nominalDilutionFactor).toBe(2);
    expect(plan.dmsoCompliance.passed).toBe(true);
    expect(plan.dmsoCompliance.maxObservedAssayDmsoPercentVv).toBeCloseTo(1.0, 10);

    // Step 0 (A1): needs 200 uL at 100 uM -> 2.0 uL of 10 mM stock + 198.0 uL buffer, transfers 100 uL -> A2
    const s0 = plan.steps[0];
    expect(s0.wellId).toBe('A1');
    expect(s0.role).toBe('top-stock');
    expect(s0.transferInVolumeUl).toBeCloseTo(2.0, 10);
    expect(s0.preFillBufferVolumeUl).toBeCloseTo(198.0, 10);
    expect(s0.mixedVolumeBeforeTransferOutUl).toBeCloseTo(200.0, 10);
    expect(s0.transferOutVolumeUl).toBeCloseTo(100.0, 10);
    expect(s0.retainedWellVolumeUl).toBeCloseTo(100.0, 10);
    expect(s0.achievedAssayConcentrationUm).toBeCloseTo(100.0, 10);

    // Steps 1..7 (A2..A8): pre-filled with 100 uL buffer, receive 100 uL from previous well
    for (let k = 1; k < 8; k++) {
      const step = plan.steps[k];
      expect(step.wellId).toBe(`A${k + 1}`);
      expect(step.sourceLabel).toBe(`A${k}`);
      expect(step.preFillBufferVolumeUl).toBeCloseTo(100.0, 10);
      expect(step.transferInVolumeUl).toBeCloseTo(100.0, 10);
      expect(step.retainedWellVolumeUl).toBeCloseTo(100.0, 10);
      expect(step.achievedAssayConcentrationUm).toBeCloseTo(100 / Math.pow(2, k), 10);
      // Verify molar conservation: C_prev * V_in === C_curr * V_mix
      const prevConc = plan.steps[k - 1].achievedPlateConcentrationUm;
      expect(prevConc * step.transferInVolumeUl).toBeCloseTo(
        step.achievedPlateConcentrationUm * step.mixedVolumeBeforeTransferOutUl,
        10,
      );
    }

    // Final dilution well A8 discards 100 uL so retained volume matches A1..A7
    expect(plan.steps[7].discardVolumeUl).toBeCloseTo(100.0, 10);
    expect(plan.reagentTotals.totalDiscardedVolumeUl).toBeCloseTo(100.0, 10);

    // Vehicle control A9: 0 uM compound, 1.0% v/v matched DMSO vehicle (1 uL DMSO + 99 uL buffer)
    const vehicle = plan.steps[8];
    expect(vehicle.wellId).toBe('A9');
    expect(vehicle.role).toBe('vehicle-control');
    expect(vehicle.achievedAssayConcentrationUm).toBe(0);
    expect(vehicle.assayDmsoPercentVv).toBeCloseTo(1.0, 10);
    expect(vehicle.preFillDmsoBackfillVolumeUl).toBeCloseTo(1.0, 10);
    expect(vehicle.preFillBufferVolumeUl).toBeCloseTo(99.0, 10);
  });

  it('generates exact half-log (10^0.5) and 10-fold serial dilution cascades across decades', () => {
    expect(getSchemeDilutionFactor('half-log')).toBeCloseTo(Math.sqrt(10), 12);

    const halfLog = planHtsSerialDilution({
      scheme: 'half-log',
      stockConcentrationUm: 20_000,
      topConcentrationUm: 100,
      numPoints: 7, // 100, 31.6228, 10, 3.1623, 1, 0.3162, 0.1 uM
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 0,
    });

    expect(halfLog.steps[0].achievedAssayConcentrationUm).toBeCloseTo(100, 10);
    expect(halfLog.steps[1].achievedAssayConcentrationUm).toBeCloseTo(100 / Math.sqrt(10), 10);
    expect(halfLog.steps[2].achievedAssayConcentrationUm).toBeCloseTo(10, 10);
    expect(halfLog.steps[4].achievedAssayConcentrationUm).toBeCloseTo(1, 10);
    expect(halfLog.steps[6].achievedAssayConcentrationUm).toBeCloseTo(0.1, 10);

    const expectedHalfLogTransfer = 100 / (Math.sqrt(10) - 1);
    expect(halfLog.steps[1].transferInVolumeUl).toBeCloseTo(expectedHalfLogTransfer, 8);

    const tenFold = planHtsSerialDilution({
      scheme: '10-fold',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 100,
      numPoints: 6,
      targetWellVolumeUl: 90,
      deadVolumeOveragePct: 0,
    });

    // For 10-fold with 90 uL target volume: V_transfer = 90 / (10 - 1) = 10 uL into 90 uL diluent
    expect(tenFold.steps[0].mixedVolumeBeforeTransferOutUl).toBeCloseTo(100, 10);
    expect(tenFold.steps[1].transferInVolumeUl).toBeCloseTo(10, 10);
    expect(tenFold.steps[1].preFillBufferVolumeUl).toBeCloseTo(90, 10);
    expect(tenFold.steps[5].achievedAssayConcentrationUm).toBeCloseTo(0.001, 12);
  });

  it('solves linear dilution series in both well-to-well cascade and parallel working-stock modes', () => {
    const cascadeLinear = planHtsSerialDilution({
      scheme: 'linear',
      linearTransferMode: 'cascade',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 100,
      linearBottomConcentrationUm: 20,
      numPoints: 5, // 100, 80, 60, 40, 20 uM
      targetWellVolumeUl: 50,
      deadVolumeOveragePct: 0,
    });

    const expectedConcs = [100, 80, 60, 40, 20];
    expect(cascadeLinear.steps.map((s) => s.achievedAssayConcentrationUm)).toEqual(
      expectedConcs.map((c) => expect.closeTo(c, 10)),
    );
    // Backward-solved cascade for 50 uL retained: transfers of 100, 75, 50, 25 uL into 25 uL diluent each!
    expect(cascadeLinear.steps[0].mixedVolumeBeforeTransferOutUl).toBeCloseTo(150, 10);
    expect(cascadeLinear.steps[1].transferInVolumeUl).toBeCloseTo(100, 10);
    expect(cascadeLinear.steps[2].transferInVolumeUl).toBeCloseTo(75, 10);
    expect(cascadeLinear.steps[3].transferInVolumeUl).toBeCloseTo(50, 10);
    expect(cascadeLinear.steps[4].transferInVolumeUl).toBeCloseTo(25, 10);
    for (const s of cascadeLinear.steps) {
      expect(s.retainedWellVolumeUl).toBeCloseTo(50, 10);
    }

    const parallelLinear = planHtsSerialDilution({
      compoundId: 'STD-CAL',
      scheme: 'linear',
      linearTransferMode: 'parallel-stock',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 100,
      numPoints: 5, // default bottom = 100/5 = 20 -> 100, 80, 60, 40, 20 uM
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 0,
    });

    expect(parallelLinear.steps.map((s) => s.transferInVolumeUl)).toEqual([100, 80, 60, 40, 20]);
    expect(parallelLinear.steps.map((s) => s.preFillBufferVolumeUl)).toEqual([0, 20, 40, 60, 80]);
    expect(parallelLinear.compoundSummaries[0].workingStockRecipe?.netDispensedVolumeUl).toBeCloseTo(
      300,
      10,
    );
  });

  it('scales retained volumes and stock consumption linearly with configurable dead-volume overage %', () => {
    const basePlan = planHtsSerialDilution({
      scheme: '2-fold',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 50,
      numPoints: 6,
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 0,
    });

    const overagePlan = planHtsSerialDilution({
      scheme: '2-fold',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 50,
      numPoints: 6,
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 20, // +20% dead-volume overage (1.20x)
      reservoirDeadVolumeUl: 500,
    });

    expect(overagePlan.reagentTotals.overageMultiplier).toBeCloseTo(1.2, 12);
    expect(overagePlan.reagentTotals.retainedWellVolumePerWellUl).toBeCloseTo(120, 10);
    expect(overagePlan.reagentTotals.totalMasterStockDispensedUl).toBeCloseTo(
      basePlan.reagentTotals.totalMasterStockDispensedUl * 1.2,
      10,
    );
    expect(overagePlan.reagentTotals.totalBaseBufferDispensedUl).toBeCloseTo(
      basePlan.reagentTotals.totalBaseBufferDispensedUl * 1.2,
      10,
    );
    expect(overagePlan.reagentTotals.recommendedBaseBufferPrepUl).toBeCloseTo(
      overagePlan.reagentTotals.totalBaseBufferDispensedUl * 1.2 + 500,
      10,
    );
  });

  it('enforces DMSO tolerance (<= 1% v/v) and supports intermediate-to-assay stamp dilution factors', () => {
    const failingAudit = evaluateDmsoTolerance({
      stockConcentrationUm: 10_000, // 10 mM in 100% DMSO
      topAssayConcentrationUm: 250, // 2.5% DMSO in 1x assay -> exceeds <= 1%
    });
    expect(failingAudit.passed).toBe(false);
    expect(failingAudit.assayTopDmsoPercentVv).toBeCloseTo(2.5, 10);
    expect(failingAudit.minimumRequiredStockConcentrationMm).toBeCloseTo(25.0, 10);
    expect(failingAudit.maximumCompliantTopAssayConcentrationUm).toBeCloseTo(100.0, 10);

    const failingPlan = planHtsSerialDilution({
      scheme: '2-fold',
      stockConcentrationUm: 10_000,
      topConcentrationUm: 250, // A1 = 2.5% DMSO, A2 = 1.25% DMSO, A3 = 0.625% DMSO
      numPoints: 4,
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 0,
    });

    expect(failingPlan.dmsoCompliance.passed).toBe(false);
    expect(failingPlan.dmsoCompliance.violatingWells).toEqual(['A1', 'A2']);
    expect(
      failingPlan.warnings.filter((w) => w.code === 'DMSO_TOLERANCE_EXCEEDED').map((w) => w.wellId),
    ).toEqual(['A1', 'A2']);

    // 10x intermediate dilution plate from 25 mM stock stamped 1:10 into assay -> 250 uM at exact 1.0% assay DMSO
    const stampedPlan = planHtsSerialDilution({
      scheme: '2-fold',
      stockConcentrationUm: 25_000,
      topConcentrationUm: 250,
      assayDilutionFactor: 10,
      numPoints: 4,
      targetWellVolumeUl: 50,
      deadVolumeOveragePct: 0,
    });
    expect(stampedPlan.steps[0].achievedPlateConcentrationUm).toBeCloseTo(2500, 10);
    expect(stampedPlan.steps[0].plateDmsoPercentVv).toBeCloseTo(10.0, 10);
    expect(stampedPlan.steps[0].achievedAssayConcentrationUm).toBeCloseTo(250, 10);
    expect(stampedPlan.steps[0].assayDmsoPercentVv).toBeCloseTo(1.0, 10);
    expect(stampedPlan.dmsoCompliance.passed).toBe(true);
  });

  it('normalizes constant % v/v DMSO across all dilution steps via pure DMSO backfill', () => {
    const plan = planHtsSerialDilution({
      scheme: '10-fold',
      stockConcentrationUm: 20_000, // 20 mM stock -> 100 uM top well has 0.5% intrinsic DMSO
      topConcentrationUm: 100,
      numPoints: 5,
      targetWellVolumeUl: 90,
      deadVolumeOveragePct: 0,
      normalizeDmso: true,
      targetNormalizedDmsoPercentVv: 0.8, // Backfill to constant 0.8% v/v DMSO everywhere
      includeVehicleControl: true,
    });

    expect(plan.dmsoCompliance.passed).toBe(true);
    for (const step of plan.steps) {
      expect(step.assayDmsoPercentVv).toBeCloseTo(0.8, 10);
    }
    // Well A1 has 100 uL total mixed volume: 0.5 uL stock (100% DMSO) + 0.3 uL pure DMSO backfill + 99.2 uL buffer
    expect(plan.steps[0].transferInVolumeUl).toBeCloseTo(0.5, 10);
    expect(plan.steps[0].preFillDmsoBackfillVolumeUl).toBeCloseTo(0.3, 10);
    expect(plan.steps[0].preFillBufferVolumeUl).toBeCloseTo(99.2, 10);
    // Triggers low-pipette-volume warnings on < 1.0 uL volumes
    expect(plan.warnings.some((w) => w.code === 'LOW_PIPETTE_VOLUME')).toBe(true);
  });

  it('maps a full 96-well plate (A1..H12) with 4 compounds in duplicate and exports valid CSVs', () => {
    const all96 = listLabwareCoordinates('96-well');
    expect(all96).toHaveLength(96);
    expect(all96[0]).toBe('A1');
    expect(all96[95]).toBe('H12');

    const plan = planHtsSerialDilution({
      labwareFormat: '96-well',
      scheme: 'half-log',
      numPoints: 11,
      includeVehicleControl: true, // 11 + 1 = 12 columns (1..12)
      replicates: 2, // 4 compounds * 2 replicates = 8 rows (A..H)
      targetWellVolumeUl: 80,
      deadVolumeOveragePct: 10,
      normalizeDmso: true,
      compounds: [
        { compoundId: 'CMPD-A', stockConcentrationUm: 10_000, topConcentrationUm: 100, molecularWeightGPerMol: 450 },
        { compoundId: 'CMPD-B', stockConcentrationUm: 10_000, topConcentrationUm: 30, molecularWeightGPerMol: 380 },
        { compoundId: 'CMPD-C', stockConcentrationUm: 20_000, topConcentrationUm: 100, molecularWeightGPerMol: 512.4 },
        { compoundId: 'CMPD-D', stockConcentrationUm: 10_000, topConcentrationUm: 10, molecularWeightGPerMol: 295.3 },
      ],
    });

    expect(plan.occupiedWellCount).toBe(96);
    expect(plan.emptyWellCount).toBe(0);
    expect(plan.dmsoCompliance.passed).toBe(true);
    expect(plan.wellMap['A1'].compoundId).toBe('CMPD-A');
    expect(plan.wellMap['B1'].replicate).toBe(2);
    expect(plan.wellMap['H12'].compoundId).toBe('CMPD-D');
    expect(plan.wellMap['H12'].role).toBe('vehicle-control');
    expect(plan.compoundSummaries[0].requiredSolidMassMg).toBeGreaterThan(0);

    const layoutLines = plan.plateLayoutCsv.split('\n');
    expect(layoutLines).toHaveLength(9); // Header + Rows A..H
    expect(layoutLines[0]).toBe('Row,1,2,3,4,5,6,7,8,9,10,11,12');
    for (const coord of ['A1', 'A12', 'D6', 'E7', 'H1', 'H12']) {
      expect(plan.plateLayoutCsv).toContain(`${coord} | `);
    }

    const worklistLines = plan.pipettingWorklistCsv.split('\n');
    expect(worklistLines).toHaveLength(97); // Header + 96 step rows
  });

  it('supports 24-vial (A1..D6) reaction screening blocks and vertical down-rows traversal', () => {
    const coords24 = listLabwareCoordinates('24-vial');
    expect(coords24).toHaveLength(24);
    expect(coords24[0]).toBe('A1');
    expect(coords24[23]).toBe('D6');

    const vialPlan = planHtsSerialDilution({
      labwareFormat: '24-vial',
      direction: 'down-rows',
      scheme: '2-fold',
      numPoints: 4, // occupies A..D in each column
      replicates: 1,
      targetWellVolumeUl: 800, // 800 uL -> 1600 uL mixed in top vial (fits 2000 uL 24-vial, would overflow 300 uL 96-well!)
      deadVolumeOveragePct: 0,
      compounds: [
        { compoundId: 'LIGAND-1', stockConcentrationUm: 50_000, topConcentrationUm: 500 },
        { compoundId: 'LIGAND-2', stockConcentrationUm: 50_000, topConcentrationUm: 500 },
      ],
    });

    expect(vialPlan.steps.map((s) => s.wellId)).toEqual([
      'A1',
      'B1',
      'C1',
      'D1',
      'A2',
      'B2',
      'C2',
      'D2',
    ]);
    expect(vialPlan.warnings.some((w) => w.code === 'WELL_CAPACITY_EXCEEDED')).toBe(false);
    expect(vialPlan.plateLayoutCsv.split('\n')).toHaveLength(5); // Header + Rows A..D
    expect(vialPlan.plateLayoutCsv).toContain('D6 | EMPTY');
  });

  it('solves solid-to-DMSO master stock preparation and validates physical bounds', () => {
    // 4.75 mg of 500 g/mol compound at 95% purity (= 4.5125 mg pure = 9.025 umol) -> 902.5 uL of 10 mM stock
    const fromMass = planMasterStockPreparation({
      molecularWeightGPerMol: 500,
      targetStockConcentrationMm: 10,
      purityPercent: 95,
      weighedMassMg: 5.0,
    });
    expect(fromMass.pureCompoundMicromoles).toBeCloseTo(9.5, 10);
    expect(fromMass.solventVolumeUl).toBeCloseTo(950, 10);

    // Round-trip inverse: desiredVolumeUl = 950 -> requiredMassMg = 5.0 mg
    const fromVolume = planMasterStockPreparation({
      molecularWeightGPerMol: 500,
      targetStockConcentrationMm: 10,
      purityPercent: 95,
      desiredVolumeUl: 950,
    });
    expect(fromVolume.requiredMassMg).toBeCloseTo(5.0, 10);

    expect(formatWellCoordinate(7, 11, '96-well')).toBe('H12');
    expect(parseWellCoordinate('h12', '96-well').isEdgeWell).toBe(true);
    expect(parseWellCoordinate('B2', '96-well').isEdgeWell).toBe(false);

    expect(() => parseWellCoordinate('I1', '96-well')).toThrow(RangeError);
    expect(() => parseWellCoordinate('E1', '24-vial')).toThrow(RangeError);
    expect(() =>
      planHtsSerialDilution({
        scheme: '2-fold',
        stockConcentrationUm: 100,
        topConcentrationUm: 200, // Impossible: exceeds master stock concentration
        numPoints: 4,
        targetWellVolumeUl: 100,
      }),
    ).toThrow(RangeError);
  });
});
