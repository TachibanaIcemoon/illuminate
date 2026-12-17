import { describe, expect, it } from "vitest";
import {
  analyzeTopicBurstTimelines,
  detectTopicCitationBursts,
  type TermYearObservation,
  type TermYearlySeries,
  type YearlyTermBucket,
} from "./kleinbergBurstDetector.js";

describe("kleinbergBurstDetector", () => {
  it("detects a sustained multi-year research frontier burst with exact Poisson LLR strength and ignores steady baselines", () => {
    const yearlyTermCounts = {
      "perovskite solar cell": {
        2012: 2,
        2013: 2,
        2014: 24,
        2015: 30,
        2016: 34,
        2017: 26,
        2018: 3,
        2019: 3,
        2020: 3,
        2021: 3,
      },
      "silicon wafer": {
        2012: 10,
        2013: 11,
        2014: 10,
        2015: 11,
        2016: 10,
        2017: 11,
        2018: 10,
        2019: 11,
        2020: 10,
        2021: 11,
      },
    };

    const bursts = detectTopicCitationBursts(yearlyTermCounts);

    expect(bursts).toHaveLength(1);
    const burst = bursts[0]!;
    expect(burst.term).toBe("perovskite solar cell");
    expect(burst.startYear).toBe(2014);
    expect(burst.endYear).toBe(2017);

    // Total = 130 across T = 10 years -> lambda_0 = 13.0; sum(2014..2017) = 114
    const expectedStrength = 114 * Math.LN2 - 4 * 13.0;
    expect(burst.burstStrength).toBeCloseTo(expectedStrength, 10);
    expect(burst.peakRatio).toBeCloseTo(34 / 13.0, 10);
  });

  it("identifies multiple distinct burst waves for a sleeping-beauty / re-awakening topic", () => {
    const yearlyTermCounts = {
      "neural radiance fields": {
        2010: 1,
        2011: 1,
        2012: 25,
        2013: 28,
        2014: 1,
        2015: 1,
        2016: 1,
        2017: 1,
        2018: 1,
        2019: 1,
        2020: 1,
        2021: 32,
        2022: 35,
        2023: 1,
        2024: 1,
      },
    };

    const bursts = detectTopicCitationBursts(yearlyTermCounts);

    expect(bursts).toHaveLength(2);
    // Stronger second wave (2021-2022) ranks ahead of first wave (2012-2013)
    expect(bursts[0]).toMatchObject({
      term: "neural radiance fields",
      startYear: 2021,
      endYear: 2022,
    });
    expect(bursts[1]).toMatchObject({
      term: "neural radiance fields",
      startYear: 2012,
      endYear: 2013,
    });
    expect(bursts[0]!.burstStrength).toBeGreaterThan(bursts[1]!.burstStrength);
    expect(bursts[0]!.peakRatio).toBeCloseTo(35 / (131 / 15), 10);
    expect(bursts[1]!.peakRatio).toBeCloseTo(28 / (131 / 15), 10);
  });

  it("exhibits true Viterbi hysteresis by bridging a shallow dip under higher gamma and splitting under lower gamma", () => {
    // T = 10 years, total = 80 -> exact lambda_0 = 8.0
    // 2019 dip count = 10 gives LLR = 10 * ln(2) - 8 = -1.068528
    const data = {
      "metal-organic framework": {
        2015: 1,
        2016: 1,
        2017: 1,
        2018: 30,
        2019: 10,
        2020: 32,
        2021: 1,
        2022: 1,
        2023: 1,
        2024: 2,
      },
    };

    // At gamma = 1.0, tau(0->1) = ln(10) ≈ 2.3026 > 1.0685 -> bridges 2019 into [2018, 2020]
    const bridged = detectTopicCitationBursts(data, { s: 2.0, gamma: 1.0 });
    expect(bridged).toHaveLength(1);
    expect(bridged[0]!.startYear).toBe(2018);
    expect(bridged[0]!.endYear).toBe(2020);
    expect(bridged[0]!.burstStrength).toBeCloseTo(72 * Math.LN2 - 3 * 8.0, 10);
    expect(bridged[0]!.peakRatio).toBeCloseTo(4.0, 10);

    // At gamma = 0.2, tau(0->1) = 0.2 * ln(10) ≈ 0.4605 < 1.0685 -> splits at 2019
    const split = detectTopicCitationBursts(data, { s: 2.0, gamma: 0.2 });
    expect(split).toHaveLength(2);
    expect(split[0]).toMatchObject({ startYear: 2020, endYear: 2020, peakRatio: 4.0 });
    expect(split[1]).toMatchObject({ startYear: 2018, endYear: 2018, peakRatio: 3.75 });
  });

  it("normalizes against corpus growth via yearlyTotals so proportional field expansion does not trigger false bursts", () => {
    const yearlyTotals: Record<number, number> = {
      2017: 100,
      2018: 150,
      2019: 220,
      2020: 330,
      2021: 500,
      2022: 750,
      2023: 1100,
      2024: 1600,
    };

    // "heterogeneous catalysis" stays strictly at 10% share every year (10 -> 160)
    // "single-atom electrocatalyst" jumps from ~0.8% share to ~6.5% share in 2023-2024
    const counts = {
      "heterogeneous catalysis": {
        2017: 10,
        2018: 15,
        2019: 22,
        2020: 33,
        2021: 50,
        2022: 75,
        2023: 110,
        2024: 160,
      },
      "single-atom electrocatalyst": {
        2017: 1,
        2018: 1,
        2019: 2,
        2020: 3,
        2021: 4,
        2022: 6,
        2023: 70,
        2024: 105,
      },
    };

    // Without corpus normalization, proportional growth looks like a burst in 2023-2024
    const rawBursts = detectTopicCitationBursts(counts);
    expect(rawBursts.some((b) => b.term === "heterogeneous catalysis")).toBe(true);

    // With yearlyTotals exposure normalization, only the true relative-share frontier bursts
    const normalizedBursts = detectTopicCitationBursts(counts, { yearlyTotals });
    expect(normalizedBursts).toHaveLength(1);
    expect(normalizedBursts[0]).toMatchObject({
      term: "single-atom electrocatalyst",
      startYear: 2023,
      endYear: 2024,
    });
    expect(normalizedBursts[0]!.peakRatio).toBeGreaterThan(1.5);
  });

  it("produces identical deterministic results across all supported input representations and key orderings", () => {
    const mapInput = {
      "crispr-cas9": { 2011: 1, 2012: 2, 2013: 28, 2014: 36, 2015: 32, 2016: 4, 2017: 3 },
      "zinc-finger nuclease": { 2011: 22, 2012: 24, 2013: 5, 2014: 4, 2015: 3, 2016: 2, 2017: 2 },
    };

    // Split observations across multiple entries in shuffled order
    const flatObservations: TermYearObservation[] = [
      { term: "zinc-finger nuclease", year: 2012, count: 24 },
      { term: "crispr-cas9", year: 2014, count: 20 },
      { term: "crispr-cas9", year: 2014, count: 16 },
      { term: "crispr-cas9", year: 2013, count: 28 },
      { term: "zinc-finger nuclease", year: 2011, count: 22 },
      { term: "crispr-cas9", year: 2015, count: 32 },
      { term: "crispr-cas9", year: 2011, count: 1 },
      { term: "crispr-cas9", year: 2012, count: 2 },
      { term: "crispr-cas9", year: 2016, count: 4 },
      { term: "crispr-cas9", year: 2017, count: 3 },
      { term: "zinc-finger nuclease", year: 2013, count: 5 },
      { term: "zinc-finger nuclease", year: 2014, count: 4 },
      { term: "zinc-finger nuclease", year: 2015, count: 3 },
      { term: "zinc-finger nuclease", year: 2016, count: 2 },
      { term: "zinc-finger nuclease", year: 2017, count: 2 },
    ];

    const buckets: YearlyTermBucket[] = [2011, 2012, 2013, 2014, 2015, 2016, 2017].map((year) => ({
      year,
      counts: {
        "crispr-cas9": mapInput["crispr-cas9"][year as keyof (typeof mapInput)["crispr-cas9"]],
        "zinc-finger nuclease":
          mapInput["zinc-finger nuclease"][year as keyof (typeof mapInput)["zinc-finger nuclease"]],
      },
    }));

    const series: TermYearlySeries[] = [
      { term: "zinc-finger nuclease", yearlyCounts: mapInput["zinc-finger nuclease"] },
      { term: "crispr-cas9", yearlyCounts: mapInput["crispr-cas9"] },
    ];

    const expected = detectTopicCitationBursts(mapInput);
    expect(expected).toHaveLength(2);
    expect(detectTopicCitationBursts(flatObservations)).toEqual(expected);
    expect(detectTopicCitationBursts(buckets)).toEqual(expected);
    expect(detectTopicCitationBursts(series)).toEqual(expected);
  });

  it("fills missing intermediate calendar years with zero counts and detects boundary onset/ongoing bursts", () => {
    const sparseInput = {
      "flow chemistry": {
        2015: 25,
        2016: 27,
        2022: 1,
      },
      "foundation model": {
        2015: 1,
        2021: 30,
        2022: 38,
      },
    };

    const bursts = detectTopicCitationBursts(sparseInput);
    expect(bursts).toHaveLength(2);
    // Ongoing frontier burst ending at final year 2022
    expect(bursts[0]).toMatchObject({
      term: "foundation model",
      startYear: 2021,
      endYear: 2022,
    });
    // Early boundary burst starting at initial year 2015
    expect(bursts[1]).toMatchObject({
      term: "flow chemistry",
      startYear: 2015,
      endYear: 2016,
    });
  });

  it("applies minBurstLength, minBurstStrength, minTotalCount, and topK filters deterministically", () => {
    const input = {
      "one-year-flash": { 2018: 1, 2019: 1, 2020: 45, 2021: 1, 2022: 1, 2023: 1 },
      "sustained-front": { 2018: 1, 2019: 28, 2020: 30, 2021: 26, 2022: 1, 2023: 1 },
      "minor-topic": { 2018: 0, 2019: 0, 2020: 4, 2021: 4, 2022: 0, 2023: 0 },
    };

    const sustainedOnly = detectTopicCitationBursts(input, { minBurstLength: 2, minTotalCount: 15 });
    expect(sustainedOnly).toHaveLength(1);
    expect(sustainedOnly[0]!.term).toBe("sustained-front");

    const topOne = detectTopicCitationBursts(input, { topK: 1 });
    expect(topOne).toHaveLength(1);
    expect(detectTopicCitationBursts(input, { topK: 0 })).toEqual([]);

    const highThreshold = detectTopicCitationBursts(input, { minBurstStrength: 100 });
    expect(highThreshold).toEqual([]);
  });

  it("handles empty, single-year, and all-zero timelines gracefully without NaN or false positives", () => {
    expect(detectTopicCitationBursts({})).toEqual([]);
    expect(detectTopicCitationBursts([])).toEqual([]);
    expect(detectTopicCitationBursts({ graphene: { 2024: 150 } })).toEqual([]);
    expect(
      detectTopicCitationBursts({
        dormant: { 2019: 0, 2020: 0, 2021: 0, 2022: 0 },
      }),
    ).toEqual([]);
  });

  it("exposes binary Viterbi state trajectories via analyzeTopicBurstTimelines and validates invalid parameters", () => {
    const timelines = analyzeTopicBurstTimelines({
      photoredox: { 2018: 2, 2019: 2, 2020: 26, 2021: 28, 2022: 2 },
    });

    expect(timelines).toHaveLength(1);
    const tl = timelines[0]!;
    expect(tl.years).toEqual([2018, 2019, 2020, 2021, 2022]);
    expect(tl.states).toEqual([0, 0, 1, 1, 0]);
    expect(tl.transitionCost).toBeCloseTo(Math.log(5), 10);

    expect(() => detectTopicCitationBursts({}, { s: 1.0 })).toThrow(RangeError);
    expect(() => detectTopicCitationBursts({}, { gamma: -0.5 })).toThrow(RangeError);
    expect(() => detectTopicCitationBursts([{ term: "bad", year: 2020, count: -3 }])).toThrow(RangeError);
    expect(() => detectTopicCitationBursts([{ term: "bad-year", year: 2020.5, count: 3 }])).toThrow(
      RangeError,
    );
  });
});
