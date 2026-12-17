/**
 * Battery Galvanostatic Charge/Discharge (GCD) & Smoothed Differential Capacity (dQ/dV) Engine
 *
 * Pure deterministic electrochemical algorithms for:
 * - Specific capacity (mAh/g) & areal capacity (mAh/cm^2) from (t, I, V), (Q_mAh, V), or (q_mAh/g, V)
 * - Gravimetric specific energy (Wh/kg === mWh/g) via capacity-trapezoidal voltage integration
 * - Coulombic efficiency (CE%), energy efficiency (EE%), and voltage efficiency (VE%)
 * - Capacity-weighted average charge/discharge voltages & voltage hysteresis (DeltaV)
 * - Single-cycle & multi-cycle capacity/energy retention %, fade rate, and polarization growth
 * - Charge-conserving voltage-binned & doubly-stochastic Gaussian-smoothed dQ/dV redox plateau peak extraction
 */

export interface GcdSamplePoint {
  /** Cell or working-electrode potential E (V). */
  voltageV: number;
  /** Cumulative specific capacity (mAh/g), if already normalized by active mass. */
  specificCapacityMahPerG?: number;
  /** Cumulative absolute capacity (mAh); requires activeMassMg or activeMassG. */
  capacityMah?: number;
  /** Elapsed step or test time (s); integrated with currentMa when capacity is omitted. */
  timeSec?: number;
  /** Applied current (mA) at this sample (sign is ignored; magnitude integrates branch capacity). */
  currentMa?: number;
}

export interface DqDvOptions {
  /** Target uniform voltage bin width DeltaV (V). Default: 0.005 (5 mV). */
  voltageBinWidthV?: number;
  /** Gaussian kernel half-window in bins (0 disables smoothing). Default: 3. */
  smoothingHalfWindowBins?: number;
  /** Gaussian kernel standard deviation in bins. Default: max(0.8, smoothingHalfWindowBins / 2). */
  smoothingSigmaBins?: number;
  /** Minimum peak prominence relative to branch max |dQ/dV| (0..1). Default: 0.05 (5%). */
  minPeakProminenceFraction?: number;
  /** Minimum absolute peak prominence in mAh/(g*V). Default: 0. */
  minPeakProminenceMahPerGV?: number;
  /** Minimum voltage separation (V) between reported peaks on the same branch. Default: 0.02 (20 mV). */
  minPeakDistanceV?: number;
  /** Maximum |V_pa - V_pc| separation (V) when pairing anodic/cathodic redox couples. Default: 0.5. */
  maxRedoxPairSeparationV?: number;
}

export interface DqDvCurvePoint {
  /** Bin center potential (V). */
  voltageV: number;
  /** Unsmoothed binned differential capacity magnitude |dQ/dV| (mAh/(g*V)). */
  rawMagnitudeMahPerGV: number;
  /** Smoothed differential capacity magnitude |dQ/dV| (mAh/(g*V)). */
  dqDvMagnitudeMahPerGV: number;
  /** Signed differential capacity (+|dQ/dV| on charge, -|dQ/dV| on discharge) in mAh/(g*V). */
  signedDqDvMahPerGV: number;
  /** Smoothed incremental specific capacity in this voltage bin (mAh/g). */
  binCapacityMahPerG: number;
}

export interface DqDvPeak {
  branch: "charge" | "discharge";
  /** Sub-bin parabolic-refined peak potential (V). */
  voltageV: number;
  /** Peak differential capacity magnitude |dQ/dV| (mAh/(g*V)). */
  dqDvMagnitudeMahPerGV: number;
  /** Signed peak differential capacity (+ on charge, - on discharge) in mAh/(g*V). */
  signedDqDvMahPerGV: number;
  /** Topographic prominence above the higher adjacent saddle valley (mAh/(g*V)). */
  prominenceMahPerGV: number;
  /** Full width at half prominence (V). */
  fwhmV: number;
  /** Specific capacity integrated across this peak's valley-partitioned plateau region (mAh/g). */
  integratedCapacityMahPerG: number;
  /** Lower voltage boundary of the partitioned plateau region (V). */
  valleyLowVoltageV: number;
  /** Upper voltage boundary of the partitioned plateau region (V). */
  valleyHighVoltageV: number;
}

export interface RedoxCouplePair {
  /** Charge (oxidation / anodic) dQ/dV peak potential V_pa (V). */
  anodicPeakVoltageV: number;
  /** Discharge (reduction / cathodic) dQ/dV peak potential V_pc (V). */
  cathodicPeakVoltageV: number;
  /** Midpoint formal potential E_1/2 = 0.5 * (V_pa + V_pc) (V). */
  formalPotentialV: number;
  /** Peak-to-peak plateau polarization DeltaE_p = V_pa - V_pc (V). */
  peakSeparationV: number;
  /** Anodic peak differential capacity (mAh/(g*V)). */
  anodicDqDvMahPerGV: number;
  /** Cathodic peak differential capacity magnitude |dQ/dV| (mAh/(g*V)). */
  cathodicDqDvMagnitudeMahPerGV: number;
}

export interface GcdBranchOptions {
  /** Active material mass in mg (e.g. 3.2 mg). */
  activeMassMg?: number;
  /** Active material mass in g (alternative to activeMassMg). */
  activeMassG?: number;
  /** Branch constant galvanostatic current (mA), used with timeSec points. */
  currentMa?: number;
  /** Optional geometric electrode area (cm^2) for areal capacity (mAh/cm^2). */
  electrodeAreaCm2?: number;
  /** Differential capacity binning & peak extraction options. */
  dqDvOptions?: DqDvOptions;
}

export interface GcdBranchMetrics {
  branch: "charge" | "discharge";
  sampleCount: number;
  /** Total branch specific capacity (mAh/g === Ah/kg). */
  specificCapacityMahPerG: number;
  /** Total branch gravimetric specific energy (Wh/kg === mWh/g). */
  specificEnergyWhPerKg: number;
  /** Absolute capacity (mAh), populated whenever active mass is supplied. */
  capacityMah?: number;
  /** Absolute energy (mWh), populated whenever active mass is supplied. */
  energyMwh?: number;
  /** Areal capacity (mAh/cm^2), populated whenever active mass and electrodeAreaCm2 are supplied. */
  arealCapacityMahPerCm2?: number;
  /** Capacity-weighted mean voltage E_spec / Q_spec (V). */
  averageVoltageV: number;
  minVoltageV: number;
  maxVoltageV: number;
  /** Instantaneous initial ohmic drop |V_1 - V_0| if point 0 -> 1 is a zero-capacity current step (V). */
  irDropV: number;
  /** Uniformly voltage-binned & smoothed dQ/dV curve ordered by ascending voltage. */
  dqDvCurve: DqDvCurvePoint[];
  /** Integral of |dQ/dV| dV across the voltage grid (mAh/g), verifying charge conservation. */
  integratedDqDvCapacityMahPerG: number;
  /** Prominent redox plateau peaks sorted by ascending peak potential. */
  peaks: DqDvPeak[];
}

export type CoulombicEfficiencyConvention = "discharge-over-charge" | "charge-over-discharge";

export interface GcdCycleInput {
  cycleNumber?: number;
  chargePoints: readonly GcdSamplePoint[];
  dischargePoints: readonly GcdSamplePoint[];
  /** Active material mass in mg. */
  activeMassMg?: number;
  /** Active material mass in g (alternative to activeMassMg). */
  activeMassG?: number;
  /** Constant galvanostatic charge current (mA) when chargePoints use timeSec. */
  chargeCurrentMa?: number;
  /** Constant galvanostatic discharge current (mA) when dischargePoints use timeSec. */
  dischargeCurrentMa?: number;
  /** Optional electrode area (cm^2) for areal capacity calculation. */
  electrodeAreaCm2?: number;
  /** Optional theoretical specific capacity (mAh/g) for C-rate and utilization %. */
  theoreticalCapacityMahPerG?: number;
  /** Optional reference discharge specific capacity (mAh/g) for capacity retention %. */
  referenceDischargeCapacityMahPerG?: number;
  /** Optional reference discharge specific energy (Wh/kg) for energy retention %. */
  referenceDischargeEnergyWhPerKg?: number;
  /** Ratio convention for CE%: standard full/cathode (Q_dis / Q_chg) vs anode half-cell (Q_chg / Q_dis). */
  coulombicEfficiencyConvention?: CoulombicEfficiencyConvention;
  /** Voltage-binned dQ/dV & peak detection settings. */
  dqDvOptions?: DqDvOptions;
}

export interface GcdCycleAnalysisResult {
  cycleNumber: number;
  activeMassG?: number;
  chargeSpecificCapacityMahPerG: number;
  dischargeSpecificCapacityMahPerG: number;
  /** First-cycle / per-cycle irreversible capacity difference Q_chg - Q_dis (mAh/g). */
  irreversibleCapacityLossMahPerG: number;
  chargeSpecificEnergyWhPerKg: number;
  dischargeSpecificEnergyWhPerKg: number;
  coulombicEfficiencyPct: number;
  energyEfficiencyPct: number;
  voltageEfficiencyPct: number;
  averageChargeVoltageV: number;
  averageDischargeVoltageV: number;
  averageMidpointVoltageV: number;
  /** Average voltage hysteresis (polarization) DeltaV = V_avg,chg - V_avg,dis (V). */
  voltageHysteresisV: number;
  /** Unsigned magnitude |V_avg,chg - V_avg,dis| (V). */
  voltageHysteresisMagnitudeV: number;
  capacityRetentionPct: number;
  energyRetentionPct: number;
  effectiveChargeCRate?: number;
  effectiveDischargeCRate?: number;
  dischargeUtilizationPct?: number;
  charge: GcdBranchMetrics;
  discharge: GcdBranchMetrics;
  redoxCouples: RedoxCouplePair[];
  warnings: string[];
}

export interface MultiCycleGcdInput {
  cycles: readonly Omit<
    GcdCycleInput,
    "referenceDischargeCapacityMahPerG" | "referenceDischargeEnergyWhPerKg"
  >[];
  activeMassMg?: number;
  activeMassG?: number;
  chargeCurrentMa?: number;
  dischargeCurrentMa?: number;
  electrodeAreaCm2?: number;
  theoreticalCapacityMahPerG?: number;
  coulombicEfficiencyConvention?: CoulombicEfficiencyConvention;
  dqDvOptions?: DqDvOptions;
  /** Zero-based reference cycle index for capacity & energy retention % (default: 0). */
  referenceCycleIndex?: number;
}

export interface MultiCycleGcdResult {
  cycles: GcdCycleAnalysisResult[];
  referenceCycleIndex: number;
  referenceCycleNumber: number;
  initialDischargeCapacityMahPerG: number;
  finalDischargeCapacityMahPerG: number;
  capacityRetentionPct: number;
  energyRetentionPct: number;
  /** Linear fade per elapsed cycle from reference cycle to final cycle (mAh/g/cycle). */
  capacityFadePerCycleMahPerG: number;
  /** Relative capacity fade rate (% of reference capacity per cycle). */
  capacityFadeRatePctPerCycle: number;
  meanCoulombicEfficiencyPct: number;
  meanEnergyEfficiencyPct: number;
  /** Change in average voltage hysteresis DeltaV_final - DeltaV_ref (V). */
  voltageHysteresisGrowthV: number;
}

const MAX_DQDV_BINS = 20_000;
const EPS = 1e-12;

interface NormalizedTrajectoryPoint {
  qMahPerG: number;
  voltageV: number;
  currentMa?: number;
}

function resolveActiveMassG(activeMassMg?: number, activeMassG?: number): number | undefined {
  if (activeMassG !== undefined) {
    if (!Number.isFinite(activeMassG) || activeMassG <= 0) {
      throw new Error(`activeMassG must be a positive finite number, got ${activeMassG}.`);
    }
    if (activeMassMg !== undefined) {
      if (!Number.isFinite(activeMassMg) || activeMassMg <= 0) {
        throw new Error(`activeMassMg must be a positive finite number, got ${activeMassMg}.`);
      }
      const converted = activeMassMg / 1000;
      if (Math.abs(converted - activeMassG) / activeMassG > 1e-3) {
        throw new Error(
          `Conflicting activeMassG (${activeMassG} g) and activeMassMg (${activeMassMg} mg).`,
        );
      }
    }
    return activeMassG;
  }
  if (activeMassMg !== undefined) {
    if (!Number.isFinite(activeMassMg) || activeMassMg <= 0) {
      throw new Error(`activeMassMg must be a positive finite number, got ${activeMassMg}.`);
    }
    return activeMassMg / 1000;
  }
  return undefined;
}

function buildNormalizedTrajectory(
  points: readonly GcdSamplePoint[],
  branch: "charge" | "discharge",
  activeMassG: number | undefined,
  branchCurrentMa: number | undefined,
): NormalizedTrajectoryPoint[] {
  if (points.length < 2) {
    throw new Error(`At least 2 GCD sample points are required for ${branch} branch.`);
  }

  for (let i = 0; i < points.length; i++) {
    if (!Number.isFinite(points[i].voltageV)) {
      throw new Error(`Non-finite voltageV at ${branch} sample index ${i}.`);
    }
  }

  const allHaveSpecificQ = points.every(
    (p) => p.specificCapacityMahPerG !== undefined && Number.isFinite(p.specificCapacityMahPerG),
  );
  const allHaveAbsQ = points.every(
    (p) => p.capacityMah !== undefined && Number.isFinite(p.capacityMah),
  );
  const allHaveTime = points.every((p) => p.timeSec !== undefined && Number.isFinite(p.timeSec));

  if (allHaveSpecificQ) {
    let cumQ = 0;
    const traj: NormalizedTrajectoryPoint[] = [
      {
        qMahPerG: 0,
        voltageV: points[0].voltageV,
        currentMa: points[0].currentMa ?? branchCurrentMa,
      },
    ];
    for (let i = 1; i < points.length; i++) {
      const dq =
        (points[i].specificCapacityMahPerG as number) -
        (points[i - 1].specificCapacityMahPerG as number);
      if (dq < -1e-6) {
        throw new Error(
          `Cumulative specificCapacityMahPerG must be non-decreasing along ${branch} branch (index ${i}: delta=${dq}).`,
        );
      }
      cumQ += Math.max(0, dq);
      traj.push({
        qMahPerG: cumQ,
        voltageV: points[i].voltageV,
        currentMa: points[i].currentMa ?? branchCurrentMa,
      });
    }
    return traj;
  }

  if (allHaveAbsQ) {
    if (activeMassG === undefined) {
      throw new Error(
        `activeMassMg or activeMassG is required to normalize capacityMah on ${branch} branch.`,
      );
    }
    let cumQ = 0;
    const traj: NormalizedTrajectoryPoint[] = [
      {
        qMahPerG: 0,
        voltageV: points[0].voltageV,
        currentMa: points[0].currentMa ?? branchCurrentMa,
      },
    ];
    for (let i = 1; i < points.length; i++) {
      const dMah = (points[i].capacityMah as number) - (points[i - 1].capacityMah as number);
      if (dMah < -1e-6) {
        throw new Error(
          `Cumulative capacityMah must be non-decreasing along ${branch} branch (index ${i}: delta=${dMah}).`,
        );
      }
      cumQ += Math.max(0, dMah) / activeMassG;
      traj.push({
        qMahPerG: cumQ,
        voltageV: points[i].voltageV,
        currentMa: points[i].currentMa ?? branchCurrentMa,
      });
    }
    return traj;
  }

  if (allHaveTime) {
    if (activeMassG === undefined) {
      throw new Error(
        `activeMassMg or activeMassG is required when integrating timeSec + currentMa on ${branch} branch.`,
      );
    }
    let cumQ = 0;
    const firstI = points[0].currentMa ?? branchCurrentMa;
    if (firstI === undefined || !Number.isFinite(firstI)) {
      throw new Error(
        `currentMa (per-point or branch-level) is required when integrating timeSec on ${branch} branch.`,
      );
    }
    const traj: NormalizedTrajectoryPoint[] = [
      { qMahPerG: 0, voltageV: points[0].voltageV, currentMa: firstI },
    ];
    for (let i = 1; i < points.length; i++) {
      const dt = (points[i].timeSec as number) - (points[i - 1].timeSec as number);
      if (dt < -1e-9) {
        throw new Error(
          `timeSec must be monotonically non-decreasing on ${branch} branch (index ${i}: dt=${dt}).`,
        );
      }
      const prevI = points[i - 1].currentMa ?? branchCurrentMa;
      const currI = points[i].currentMa ?? branchCurrentMa;
      if (
        prevI === undefined ||
        currI === undefined ||
        !Number.isFinite(prevI) ||
        !Number.isFinite(currI)
      ) {
        throw new Error(`Missing finite currentMa at ${branch} sample index ${i}.`);
      }
      const avgAbsCurrentMa = 0.5 * (Math.abs(prevI) + Math.abs(currI));
      const dMah = (avgAbsCurrentMa * Math.max(0, dt)) / 3600;
      cumQ += dMah / activeMassG;
      traj.push({
        qMahPerG: cumQ,
        voltageV: points[i].voltageV,
        currentMa: currI,
      });
    }
    return traj;
  }

  throw new Error(
    `Each sample in ${branch} branch must consistently provide specificCapacityMahPerG, capacityMah, or timeSec.`,
  );
}

/**
 * Half-sample symmetric boundary reflection onto [0, length - 1].
 * Makes symmetric convolution strictly doubly stochastic (preserves constants AND exact total integral).
 */
function reflectHalfSampleIndex(index: number, length: number): number {
  let idx = index;
  while (idx < 0 || idx >= length) {
    if (idx < 0) {
      idx = -1 - idx;
    } else {
      idx = 2 * length - 1 - idx;
    }
  }
  return idx;
}

function smoothDoublyStochasticGaussian(
  raw: readonly number[],
  halfWindowBins: number,
  sigmaBins: number,
): number[] {
  const n = raw.length;
  if (n === 0 || halfWindowBins <= 0) {
    return [...raw];
  }
  const w = Math.floor(halfWindowBins);
  const sigma = Math.max(1e-6, sigmaBins);
  const weights: number[] = [];
  let weightSum = 0;
  for (let d = -w; d <= w; d++) {
    const val = Math.exp(-(d * d) / (2 * sigma * sigma));
    weights.push(val);
    weightSum += val;
  }
  for (let k = 0; k < weights.length; k++) {
    weights[k] /= weightSum;
  }

  const smoothed = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let d = -w; d <= w; d++) {
      const reflected = reflectHalfSampleIndex(i + d, n);
      acc += weights[d + w] * raw[reflected];
    }
    smoothed[i] = acc;
  }
  return smoothed;
}

interface CandidatePeak {
  index: number;
  leftIndex: number;
  rightIndex: number;
  refinedVoltageV: number;
  refinedHeightMahPerGV: number;
  prominenceMahPerGV: number;
  baseLevelMahPerGV: number;
  leftWalkStopIndex: number;
  rightWalkStopIndex: number;
}

function detectDqDvPeaks(
  centersV: readonly number[],
  ySmooth: readonly number[],
  binWidthV: number,
  branch: "charge" | "discharge",
  options: Required<
    Pick<
      DqDvOptions,
      "minPeakProminenceFraction" | "minPeakProminenceMahPerGV" | "minPeakDistanceV"
    >
  >,
): DqDvPeak[] {
  const m = ySmooth.length;
  if (m < 3) {
    return [];
  }

  let maxY = 0;
  for (let i = 0; i < m; i++) {
    if (ySmooth[i] > maxY) {
      maxY = ySmooth[i];
    }
  }
  if (maxY <= EPS) {
    return [];
  }

  const minProminence = Math.max(
    1e-9,
    options.minPeakProminenceMahPerGV,
    options.minPeakProminenceFraction * maxY,
  );

  const candidates: CandidatePeak[] = [];
  let i = 1;
  while (i < m - 1) {
    let right = i;
    while (right + 1 < m - 1 && Math.abs(ySmooth[right + 1] - ySmooth[i]) <= 1e-12 * maxY) {
      right++;
    }
    const left = i;
    if (left > 0 && right < m - 1 && ySmooth[left] > ySmooth[left - 1] && ySmooth[right] > ySmooth[right + 1]) {
      const p = Math.floor((left + right) / 2);
      const yp = ySmooth[p];

      // Topographic prominence walk left
      let minLeft = yp;
      let leftStop = 0;
      for (let j = left - 1; j >= 0; j--) {
        if (ySmooth[j] > yp) {
          leftStop = j;
          break;
        }
        if (ySmooth[j] < minLeft) {
          minLeft = ySmooth[j];
        }
      }

      // Topographic prominence walk right
      let minRight = yp;
      let rightStop = m - 1;
      for (let j = right + 1; j < m; j++) {
        if (ySmooth[j] > yp) {
          rightStop = j;
          break;
        }
        if (ySmooth[j] < minRight) {
          minRight = ySmooth[j];
        }
      }

      const base = Math.max(minLeft, minRight);
      const prominence = yp - base;

      if (prominence >= minProminence) {
        // Sub-bin quadratic / flat-top midpoint refinement
        const midV = 0.5 * (centersV[left] + centersV[right]);
        let refinedV = midV;
        let refinedY = yp;
        if (left > 0 && right < m - 1) {
          const yL = ySmooth[left - 1];
          const yR = ySmooth[right + 1];
          const denom = yL - 2 * yp + yR;
          if (Math.abs(denom) > EPS) {
            const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (yL - yR)) / denom));
            refinedV = midV + delta * binWidthV;
            if (left === right) {
              refinedY = Math.max(yp, yp - 0.25 * (yL - yR) * delta);
            }
          }
        }

        candidates.push({
          index: p,
          leftIndex: left,
          rightIndex: right,
          refinedVoltageV: refinedV,
          refinedHeightMahPerGV: refinedY,
          prominenceMahPerGV: prominence,
          baseLevelMahPerGV: base,
          leftWalkStopIndex: leftStop,
          rightWalkStopIndex: rightStop,
        });
      }
    }
    i = right + 1;
  }

  // Enforce minPeakDistanceV greedily in descending order of prominence (tie-break by height)
  candidates.sort(
    (a, b) =>
      b.prominenceMahPerGV - a.prominenceMahPerGV ||
      b.refinedHeightMahPerGV - a.refinedHeightMahPerGV,
  );

  const selected: CandidatePeak[] = [];
  for (const cand of candidates) {
    const tooClose = selected.some(
      (sel) => Math.abs(sel.refinedVoltageV - cand.refinedVoltageV) < options.minPeakDistanceV,
    );
    if (!tooClose) {
      selected.push(cand);
    }
  }

  // Sort final peaks by ascending voltage
  selected.sort((a, b) => a.index - b.index);
  if (selected.length === 0) {
    return [];
  }

  // Partition plateau valleys between adjacent selected peaks so integrated capacities partition cleanly
  const valleySplitIndices: number[] = [];
  for (let r = 0; r < selected.length - 1; r++) {
    const startIdx = selected[r].index;
    const endIdx = selected[r + 1].index;
    let minIdx = startIdx;
    let minVal = ySmooth[startIdx];
    for (let b = startIdx + 1; b <= endIdx; b++) {
      if (ySmooth[b] < minVal) {
        minVal = ySmooth[b];
        minIdx = b;
      }
    }
    valleySplitIndices.push(minIdx);
  }

  const sign = branch === "charge" ? 1 : -1;
  const peaks: DqDvPeak[] = [];

  for (let r = 0; r < selected.length; r++) {
    const pk = selected[r];
    const halfLevel = pk.baseLevelMahPerGV + 0.5 * pk.prominenceMahPerGV;

    // Guaranteed left half-prominence crossing inside [leftWalkStopIndex, pk.leftIndex]
    let leftCrossV = centersV[0] - 0.5 * binWidthV;
    for (let j = pk.leftIndex; j > pk.leftWalkStopIndex; j--) {
      if (ySmooth[j - 1] <= halfLevel && ySmooth[j] >= halfLevel) {
        const dy = ySmooth[j] - ySmooth[j - 1];
        const frac = dy > EPS ? (halfLevel - ySmooth[j - 1]) / dy : 0.5;
        leftCrossV = centersV[j - 1] + frac * binWidthV;
        break;
      }
    }

    // Guaranteed right half-prominence crossing inside [pk.rightIndex, rightWalkStopIndex]
    let rightCrossV = centersV[m - 1] + 0.5 * binWidthV;
    for (let j = pk.rightIndex; j < pk.rightWalkStopIndex; j++) {
      if (ySmooth[j + 1] <= halfLevel && ySmooth[j] >= halfLevel) {
        const dy = ySmooth[j] - ySmooth[j + 1];
        const frac = dy > EPS ? (ySmooth[j] - halfLevel) / dy : 0.5;
        rightCrossV = centersV[j] + frac * binWidthV;
        break;
      }
    }

    const fwhmV = Math.max(binWidthV * 0.25, rightCrossV - leftCrossV);

    // Valley-partitioned integrated capacity (half-sharing interior valley split bins)
    const lowSplitIdx = r === 0 ? 0 : valleySplitIndices[r - 1];
    const highSplitIdx = r === selected.length - 1 ? m - 1 : valleySplitIndices[r];

    let integratedQ = 0;
    for (let b = lowSplitIdx; b <= highSplitIdx; b++) {
      let weight = 1;
      if (r > 0 && b === lowSplitIdx) {
        weight *= 0.5;
      }
      if (r < selected.length - 1 && b === highSplitIdx) {
        weight *= 0.5;
      }
      integratedQ += weight * ySmooth[b] * binWidthV;
    }

    const valleyLowV =
      r === 0 ? centersV[0] - 0.5 * binWidthV : centersV[lowSplitIdx];
    const valleyHighV =
      r === selected.length - 1 ? centersV[m - 1] + 0.5 * binWidthV : centersV[highSplitIdx];

    peaks.push({
      branch,
      voltageV: pk.refinedVoltageV,
      dqDvMagnitudeMahPerGV: pk.refinedHeightMahPerGV,
      signedDqDvMahPerGV: sign * pk.refinedHeightMahPerGV,
      prominenceMahPerGV: pk.prominenceMahPerGV,
      fwhmV,
      integratedCapacityMahPerG: integratedQ,
      valleyLowVoltageV: valleyLowV,
      valleyHighVoltageV: valleyHighV,
    });
  }

  return peaks;
}

function computeDqDvFromTrajectory(
  traj: readonly NormalizedTrajectoryPoint[],
  branch: "charge" | "discharge",
  dqDvOptions?: DqDvOptions,
): {
  curve: DqDvCurvePoint[];
  peaks: DqDvPeak[];
  integratedCapacityMahPerG: number;
} {
  const requestedBinWidthV = dqDvOptions?.voltageBinWidthV ?? 0.005;
  if (!Number.isFinite(requestedBinWidthV) || requestedBinWidthV <= 0) {
    throw new Error(`voltageBinWidthV must be a positive finite number, got ${requestedBinWidthV}.`);
  }

  const halfWindowBins = dqDvOptions?.smoothingHalfWindowBins ?? 3;
  if (!Number.isFinite(halfWindowBins) || halfWindowBins < 0) {
    throw new Error(
      `smoothingHalfWindowBins must be a non-negative finite number, got ${halfWindowBins}.`,
    );
  }
  const sigmaBins =
    dqDvOptions?.smoothingSigmaBins ?? (halfWindowBins > 0 ? Math.max(0.8, halfWindowBins / 2) : 1);
  if (!Number.isFinite(sigmaBins) || sigmaBins <= 0) {
    throw new Error(`smoothingSigmaBins must be a positive finite number, got ${sigmaBins}.`);
  }

  const minPromFrac = dqDvOptions?.minPeakProminenceFraction ?? 0.05;
  const minPromAbs = dqDvOptions?.minPeakProminenceMahPerGV ?? 0;
  const minPeakDistV = dqDvOptions?.minPeakDistanceV ?? 0.02;

  let vMin = Infinity;
  let vMax = -Infinity;
  for (const pt of traj) {
    if (pt.voltageV < vMin) vMin = pt.voltageV;
    if (pt.voltageV > vMax) vMax = pt.voltageV;
  }

  const totalQ = traj[traj.length - 1].qMahPerG;
  const sign = branch === "charge" ? 1 : -1;

  // Degenerate zero-span voltage trajectory guard
  if (vMax - vMin < 1e-9) {
    const mag = totalQ / requestedBinWidthV;
    return {
      curve: [
        {
          voltageV: vMin,
          rawMagnitudeMahPerGV: mag,
          dqDvMagnitudeMahPerGV: mag,
          signedDqDvMahPerGV: sign * mag,
          binCapacityMahPerG: totalQ,
        },
      ],
      peaks:
        totalQ > 0
          ? [
              {
                branch,
                voltageV: vMin,
                dqDvMagnitudeMahPerGV: mag,
                signedDqDvMahPerGV: sign * mag,
                prominenceMahPerGV: mag,
                fwhmV: requestedBinWidthV,
                integratedCapacityMahPerG: totalQ,
                valleyLowVoltageV: vMin - 0.5 * requestedBinWidthV,
                valleyHighVoltageV: vMin + 0.5 * requestedBinWidthV,
              },
            ]
          : [],
      integratedCapacityMahPerG: totalQ,
    };
  }

  const spanV = vMax - vMin;
  const binCount = Math.min(
    MAX_DQDV_BINS,
    Math.max(5, Math.round(spanV / requestedBinWidthV)),
  );
  const binWidthV = spanV / binCount;
  const binCap = new Array<number>(binCount).fill(0);

  // Exact sub-segment proportional voltage-overlap allocation (conserves 100% of totalQ)
  for (let k = 1; k < traj.length; k++) {
    const dq = traj[k].qMahPerG - traj[k - 1].qMahPerG;
    if (dq <= 0) {
      continue;
    }
    const v0 = traj[k - 1].voltageV;
    const v1 = traj[k].voltageV;
    const vLo = Math.min(v0, v1);
    const vHi = Math.max(v0, v1);
    const segSpan = vHi - vLo;

    if (segSpan <= 1e-12) {
      const b = Math.min(binCount - 1, Math.max(0, Math.floor((vLo - vMin) / binWidthV)));
      binCap[b] += dq;
    } else {
      const bStart = Math.min(
        binCount - 1,
        Math.max(0, Math.floor((vLo - vMin) / binWidthV)),
      );
      const bEnd = Math.min(
        binCount - 1,
        Math.max(bStart, Math.floor((vHi - vMin) / binWidthV)),
      );
      for (let b = bStart; b <= bEnd; b++) {
        const edgeLo = vMin + b * binWidthV;
        const edgeHi = b === binCount - 1 ? vMax : vMin + (b + 1) * binWidthV;
        const overlap = Math.max(0, Math.min(vHi, edgeHi) - Math.max(vLo, edgeLo));
        if (overlap > 0) {
          binCap[b] += dq * (overlap / segSpan);
        }
      }
    }
  }

  const rawMag = binCap.map((q) => q / binWidthV);
  const smoothMag = smoothDoublyStochasticGaussian(rawMag, halfWindowBins, sigmaBins);
  const centersV = new Array<number>(binCount);
  const curve: DqDvCurvePoint[] = new Array<DqDvCurvePoint>(binCount);
  let integratedQ = 0;

  for (let b = 0; b < binCount; b++) {
    const centerV = vMin + (b + 0.5) * binWidthV;
    centersV[b] = centerV;
    const binQ = smoothMag[b] * binWidthV;
    integratedQ += binQ;
    curve[b] = {
      voltageV: centerV,
      rawMagnitudeMahPerGV: rawMag[b],
      dqDvMagnitudeMahPerGV: smoothMag[b],
      signedDqDvMahPerGV: sign * smoothMag[b],
      binCapacityMahPerG: binQ,
    };
  }

  const peaks = detectDqDvPeaks(centersV, smoothMag, binWidthV, branch, {
    minPeakProminenceFraction: minPromFrac,
    minPeakProminenceMahPerGV: minPromAbs,
    minPeakDistanceV: minPeakDistV,
  });

  return {
    curve,
    peaks,
    integratedCapacityMahPerG: integratedQ,
  };
}

/**
 * Standalone voltage-binned & Gaussian-smoothed differential capacity (dQ/dV) curve and redox peak extractor.
 */
export function extractSmoothedDqDv(
  points: readonly GcdSamplePoint[],
  branch: "charge" | "discharge",
  options?: GcdBranchOptions,
): {
  curve: DqDvCurvePoint[];
  peaks: DqDvPeak[];
  integratedCapacityMahPerG: number;
} {
  const activeMassG = resolveActiveMassG(options?.activeMassMg, options?.activeMassG);
  const traj = buildNormalizedTrajectory(points, branch, activeMassG, options?.currentMa);
  return computeDqDvFromTrajectory(traj, branch, options?.dqDvOptions);
}

/**
 * Pairs charge (anodic) and discharge (cathodic) dQ/dV redox plateau peaks into matched redox couples.
 */
export function pairRedoxCouples(
  chargePeaks: readonly DqDvPeak[],
  dischargePeaks: readonly DqDvPeak[],
  maxSeparationV = 0.5,
): RedoxCouplePair[] {
  if (chargePeaks.length === 0 || dischargePeaks.length === 0) {
    return [];
  }

  interface CandidatePair {
    cIdx: number;
    dIdx: number;
    absDiffV: number;
  }

  const candidatePairs: CandidatePair[] = [];
  for (let c = 0; c < chargePeaks.length; c++) {
    for (let d = 0; d < dischargePeaks.length; d++) {
      const signedSep = chargePeaks[c].voltageV - dischargePeaks[d].voltageV;
      const absDiff = Math.abs(signedSep);
      // Allow tiny negative separation (-20 mV) only for near-reversible numerical jitter, otherwise V_pa >= V_pc
      if (signedSep >= -0.02 && absDiff <= maxSeparationV) {
        candidatePairs.push({ cIdx: c, dIdx: d, absDiffV: absDiff });
      }
    }
  }

  candidatePairs.sort((a, b) => a.absDiffV - b.absDiffV);
  const usedCharge = new Set<number>();
  const usedDischarge = new Set<number>();
  const couples: RedoxCouplePair[] = [];

  for (const pair of candidatePairs) {
    if (usedCharge.has(pair.cIdx) || usedDischarge.has(pair.dIdx)) {
      continue;
    }
    usedCharge.add(pair.cIdx);
    usedDischarge.add(pair.dIdx);
    const pa = chargePeaks[pair.cIdx];
    const pc = dischargePeaks[pair.dIdx];
    couples.push({
      anodicPeakVoltageV: pa.voltageV,
      cathodicPeakVoltageV: pc.voltageV,
      formalPotentialV: 0.5 * (pa.voltageV + pc.voltageV),
      peakSeparationV: pa.voltageV - pc.voltageV,
      anodicDqDvMahPerGV: pa.dqDvMagnitudeMahPerGV,
      cathodicDqDvMagnitudeMahPerGV: pc.dqDvMagnitudeMahPerGV,
    });
  }

  couples.sort((a, b) => a.formalPotentialV - b.formalPotentialV);
  return couples;
}

/**
 * Analyzes a single galvanostatic charge or discharge branch.
 */
export function analyzeGcdBranch(
  points: readonly GcdSamplePoint[],
  branch: "charge" | "discharge",
  options?: GcdBranchOptions,
): GcdBranchMetrics {
  const activeMassG = resolveActiveMassG(options?.activeMassMg, options?.activeMassG);
  if (options?.electrodeAreaCm2 !== undefined) {
    if (!Number.isFinite(options.electrodeAreaCm2) || options.electrodeAreaCm2 <= 0) {
      throw new Error(
        `electrodeAreaCm2 must be a positive finite number, got ${options.electrodeAreaCm2}.`,
      );
    }
  }

  const traj = buildNormalizedTrajectory(points, branch, activeMassG, options?.currentMa);
  const specificCapacityMahPerG = traj[traj.length - 1].qMahPerG;

  // Trapezoidal integration of E(q) dq: 1 V * (mAh/g) === 1 mWh/g === 1 Wh/kg
  let specificEnergyWhPerKg = 0;
  let minV = traj[0].voltageV;
  let maxV = traj[0].voltageV;
  for (let i = 1; i < traj.length; i++) {
    const v = traj[i].voltageV;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    const dq = traj[i].qMahPerG - traj[i - 1].qMahPerG;
    specificEnergyWhPerKg += 0.5 * (traj[i - 1].voltageV + v) * dq;
  }

  const averageVoltageV =
    specificCapacityMahPerG > EPS
      ? specificEnergyWhPerKg / specificCapacityMahPerG
      : 0.5 * (traj[0].voltageV + traj[traj.length - 1].voltageV);

  // Detect instantaneous initial IR drop if point 0 -> 1 has negligible capacity increment (<0.05% of total Q)
  const firstStepDq = traj[1].qMahPerG - traj[0].qMahPerG;
  const irDropV =
    specificCapacityMahPerG > EPS && firstStepDq <= 5e-4 * specificCapacityMahPerG
      ? Math.abs(traj[1].voltageV - traj[0].voltageV)
      : 0;

  const dqDv = computeDqDvFromTrajectory(traj, branch, options?.dqDvOptions);

  const capacityMah =
    activeMassG !== undefined ? specificCapacityMahPerG * activeMassG : undefined;
  const energyMwh =
    activeMassG !== undefined ? specificEnergyWhPerKg * activeMassG : undefined;
  const arealCapacityMahPerCm2 =
    capacityMah !== undefined && options?.electrodeAreaCm2 !== undefined
      ? capacityMah / options.electrodeAreaCm2
      : undefined;

  return {
    branch,
    sampleCount: traj.length,
    specificCapacityMahPerG,
    specificEnergyWhPerKg,
    capacityMah,
    energyMwh,
    arealCapacityMahPerCm2,
    averageVoltageV,
    minVoltageV: minV,
    maxVoltageV: maxV,
    irDropV,
    dqDvCurve: dqDv.curve,
    integratedDqDvCapacityMahPerG: dqDv.integratedCapacityMahPerG,
    peaks: dqDv.peaks,
  };
}

function estimateMeanAbsCurrentMa(
  points: readonly GcdSamplePoint[],
  fallbackCurrentMa?: number,
): number | undefined {
  let sum = 0;
  let count = 0;
  for (const pt of points) {
    const val = pt.currentMa ?? fallbackCurrentMa;
    if (val !== undefined && Number.isFinite(val) && Math.abs(val) > 0) {
      sum += Math.abs(val);
      count++;
    }
  }
  return count > 0 ? sum / count : undefined;
}

/**
 * Analyzes a complete galvanostatic charge/discharge cycle, computing specific capacities (mAh/g),
 * gravimetric energies (Wh/kg), CE%, EE%, VE%, average voltage hysteresis DeltaV, retention %,
 * and paired dQ/dV redox plateau peaks.
 */
export function analyzeGcdCycle(input: GcdCycleInput): GcdCycleAnalysisResult {
  const activeMassG = resolveActiveMassG(input.activeMassMg, input.activeMassG);

  if (
    input.theoreticalCapacityMahPerG !== undefined &&
    (!Number.isFinite(input.theoreticalCapacityMahPerG) || input.theoreticalCapacityMahPerG <= 0)
  ) {
    throw new Error(
      `theoreticalCapacityMahPerG must be a positive finite number, got ${input.theoreticalCapacityMahPerG}.`,
    );
  }

  const charge = analyzeGcdBranch(input.chargePoints, "charge", {
    activeMassG,
    currentMa: input.chargeCurrentMa,
    electrodeAreaCm2: input.electrodeAreaCm2,
    dqDvOptions: input.dqDvOptions,
  });

  const discharge = analyzeGcdBranch(input.dischargePoints, "discharge", {
    activeMassG,
    currentMa: input.dischargeCurrentMa,
    electrodeAreaCm2: input.electrodeAreaCm2,
    dqDvOptions: input.dqDvOptions,
  });

  if (charge.specificCapacityMahPerG <= EPS) {
    throw new Error("Charge specific capacity must be strictly positive.");
  }
  if (discharge.specificCapacityMahPerG <= EPS) {
    throw new Error("Discharge specific capacity must be strictly positive.");
  }
  if (charge.specificEnergyWhPerKg <= EPS) {
    throw new Error("Charge specific energy must be strictly positive.");
  }

  const convention = input.coulombicEfficiencyConvention ?? "discharge-over-charge";
  const coulombicEfficiencyPct =
    convention === "discharge-over-charge"
      ? (discharge.specificCapacityMahPerG / charge.specificCapacityMahPerG) * 100
      : (charge.specificCapacityMahPerG / discharge.specificCapacityMahPerG) * 100;

  const energyEfficiencyPct =
    (discharge.specificEnergyWhPerKg / charge.specificEnergyWhPerKg) * 100;

  const voltageEfficiencyPct =
    charge.averageVoltageV > EPS
      ? (discharge.averageVoltageV / charge.averageVoltageV) * 100
      : 0;

  const voltageHysteresisV = charge.averageVoltageV - discharge.averageVoltageV;
  const voltageHysteresisMagnitudeV = Math.abs(voltageHysteresisV);
  const averageMidpointVoltageV = 0.5 * (charge.averageVoltageV + discharge.averageVoltageV);

  const refCap =
    input.referenceDischargeCapacityMahPerG ?? discharge.specificCapacityMahPerG;
  if (!Number.isFinite(refCap) || refCap <= 0) {
    throw new Error(
      `referenceDischargeCapacityMahPerG must be a positive finite number, got ${refCap}.`,
    );
  }
  const capacityRetentionPct = (discharge.specificCapacityMahPerG / refCap) * 100;

  const refEnergy =
    input.referenceDischargeEnergyWhPerKg ?? discharge.specificEnergyWhPerKg;
  if (!Number.isFinite(refEnergy) || refEnergy <= 0) {
    throw new Error(
      `referenceDischargeEnergyWhPerKg must be a positive finite number, got ${refEnergy}.`,
    );
  }
  const energyRetentionPct = (discharge.specificEnergyWhPerKg / refEnergy) * 100;

  let effectiveChargeCRate: number | undefined;
  let effectiveDischargeCRate: number | undefined;
  let dischargeUtilizationPct: number | undefined;

  if (input.theoreticalCapacityMahPerG !== undefined) {
    dischargeUtilizationPct =
      (discharge.specificCapacityMahPerG / input.theoreticalCapacityMahPerG) * 100;
    if (activeMassG !== undefined) {
      const meanChgI = estimateMeanAbsCurrentMa(input.chargePoints, input.chargeCurrentMa);
      const meanDisI = estimateMeanAbsCurrentMa(input.dischargePoints, input.dischargeCurrentMa);
      if (meanChgI !== undefined) {
        effectiveChargeCRate =
          meanChgI / activeMassG / input.theoreticalCapacityMahPerG;
      }
      if (meanDisI !== undefined) {
        effectiveDischargeCRate =
          meanDisI / activeMassG / input.theoreticalCapacityMahPerG;
      }
    }
  }

  const maxPairSep = input.dqDvOptions?.maxRedoxPairSeparationV ?? 0.5;
  const redoxCouples = pairRedoxCouples(charge.peaks, discharge.peaks, maxPairSep);

  const warnings: string[] = [];
  if (coulombicEfficiencyPct > 102) {
    warnings.push(
      `Coulombic efficiency (${coulombicEfficiencyPct.toFixed(2)}%) exceeds 102%; check parasitic side reactions, pre-lithiation, or half-cell convention.`,
    );
  }
  if (voltageHysteresisV < 0) {
    warnings.push(
      `Average charge voltage (${charge.averageVoltageV.toFixed(3)} V) is below average discharge voltage (${discharge.averageVoltageV.toFixed(3)} V); verify charge/discharge branch labels.`,
    );
  }

  return {
    cycleNumber: input.cycleNumber ?? 1,
    activeMassG,
    chargeSpecificCapacityMahPerG: charge.specificCapacityMahPerG,
    dischargeSpecificCapacityMahPerG: discharge.specificCapacityMahPerG,
    irreversibleCapacityLossMahPerG:
      charge.specificCapacityMahPerG - discharge.specificCapacityMahPerG,
    chargeSpecificEnergyWhPerKg: charge.specificEnergyWhPerKg,
    dischargeSpecificEnergyWhPerKg: discharge.specificEnergyWhPerKg,
    coulombicEfficiencyPct,
    energyEfficiencyPct,
    voltageEfficiencyPct,
    averageChargeVoltageV: charge.averageVoltageV,
    averageDischargeVoltageV: discharge.averageVoltageV,
    averageMidpointVoltageV,
    voltageHysteresisV,
    voltageHysteresisMagnitudeV,
    capacityRetentionPct,
    energyRetentionPct,
    effectiveChargeCRate,
    effectiveDischargeCRate,
    dischargeUtilizationPct,
    charge,
    discharge,
    redoxCouples,
    warnings,
  };
}

/**
 * Evaluates a multi-cycle GCD aging dataset, computing per-cycle retention %,
 * capacity fade rate, Coulombic/energy efficiency statistics, and polarization growth.
 */
export function analyzeMultiCycleGcd(input: MultiCycleGcdInput): MultiCycleGcdResult {
  if (input.cycles.length === 0) {
    throw new Error("At least 1 cycle is required in analyzeMultiCycleGcd.");
  }

  const refIdx = input.referenceCycleIndex ?? 0;
  if (!Number.isInteger(refIdx) || refIdx < 0 || refIdx >= input.cycles.length) {
    throw new Error(
      `referenceCycleIndex (${refIdx}) must be an integer within [0, ${input.cycles.length - 1}].`,
    );
  }

  // First pass on reference cycle to obtain baseline discharge capacity & energy
  const refInput = input.cycles[refIdx];
  const refAnalyzed = analyzeGcdCycle({
    ...refInput,
    cycleNumber: refInput.cycleNumber ?? refIdx + 1,
    activeMassMg: refInput.activeMassMg ?? input.activeMassMg,
    activeMassG: refInput.activeMassG ?? input.activeMassG,
    chargeCurrentMa: refInput.chargeCurrentMa ?? input.chargeCurrentMa,
    dischargeCurrentMa: refInput.dischargeCurrentMa ?? input.dischargeCurrentMa,
    electrodeAreaCm2: refInput.electrodeAreaCm2 ?? input.electrodeAreaCm2,
    theoreticalCapacityMahPerG:
      refInput.theoreticalCapacityMahPerG ?? input.theoreticalCapacityMahPerG,
    coulombicEfficiencyConvention:
      refInput.coulombicEfficiencyConvention ?? input.coulombicEfficiencyConvention,
    dqDvOptions: refInput.dqDvOptions ?? input.dqDvOptions,
  });

  const refDischargeCap = refAnalyzed.dischargeSpecificCapacityMahPerG;
  const refDischargeEnergy = refAnalyzed.dischargeSpecificEnergyWhPerKg;

  const results: GcdCycleAnalysisResult[] = [];
  let sumCe = 0;
  let sumEe = 0;

  for (let idx = 0; idx < input.cycles.length; idx++) {
    if (idx === refIdx) {
      results.push(refAnalyzed);
      sumCe += refAnalyzed.coulombicEfficiencyPct;
      sumEe += refAnalyzed.energyEfficiencyPct;
      continue;
    }
    const cyc = input.cycles[idx];
    const analyzed = analyzeGcdCycle({
      ...cyc,
      cycleNumber: cyc.cycleNumber ?? idx + 1,
      activeMassMg: cyc.activeMassMg ?? input.activeMassMg,
      activeMassG: cyc.activeMassG ?? input.activeMassG,
      chargeCurrentMa: cyc.chargeCurrentMa ?? input.chargeCurrentMa,
      dischargeCurrentMa: cyc.dischargeCurrentMa ?? input.dischargeCurrentMa,
      electrodeAreaCm2: cyc.electrodeAreaCm2 ?? input.electrodeAreaCm2,
      theoreticalCapacityMahPerG:
        cyc.theoreticalCapacityMahPerG ?? input.theoreticalCapacityMahPerG,
      coulombicEfficiencyConvention:
        cyc.coulombicEfficiencyConvention ?? input.coulombicEfficiencyConvention,
      dqDvOptions: cyc.dqDvOptions ?? input.dqDvOptions,
      referenceDischargeCapacityMahPerG: refDischargeCap,
      referenceDischargeEnergyWhPerKg: refDischargeEnergy,
    });
    results.push(analyzed);
    sumCe += analyzed.coulombicEfficiencyPct;
    sumEe += analyzed.energyEfficiencyPct;
  }

  const finalCycle = results[results.length - 1];
  const elapsedCycles = Math.max(
    0,
    finalCycle.cycleNumber - refAnalyzed.cycleNumber || results.length - 1 - refIdx,
  );

  const totalFadeMahPerG =
    refDischargeCap - finalCycle.dischargeSpecificCapacityMahPerG;
  const capacityFadePerCycleMahPerG =
    elapsedCycles > 0 ? totalFadeMahPerG / elapsedCycles : 0;
  const capacityFadeRatePctPerCycle =
    elapsedCycles > 0 ? ((totalFadeMahPerG / refDischargeCap) * 100) / elapsedCycles : 0;

  return {
    cycles: results,
    referenceCycleIndex: refIdx,
    referenceCycleNumber: refAnalyzed.cycleNumber,
    initialDischargeCapacityMahPerG: refDischargeCap,
    finalDischargeCapacityMahPerG: finalCycle.dischargeSpecificCapacityMahPerG,
    capacityRetentionPct: finalCycle.capacityRetentionPct,
    energyRetentionPct: finalCycle.energyRetentionPct,
    capacityFadePerCycleMahPerG,
    capacityFadeRatePctPerCycle,
    meanCoulombicEfficiencyPct: sumCe / results.length,
    meanEnergyEfficiencyPct: sumEe / results.length,
    voltageHysteresisGrowthV:
      finalCycle.voltageHysteresisV - refAnalyzed.voltageHysteresisV,
  };
}
