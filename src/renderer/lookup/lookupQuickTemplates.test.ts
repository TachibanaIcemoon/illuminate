import { afterEach, describe, expect, it } from "vitest";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
} from "../../shared/literature/publicLookupTypes";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import {
  PAPER_LOOKUP_DISCIPLINE_TEMPLATES,
  buildWatchPresetFromTemplate,
  findLookupDisciplineTemplate,
  isValidIssnChecksum,
  listLookupDisciplineTemplates,
} from "./lookupQuickTemplates";
import {
  DEFAULT_WATCH_INTERVAL_HOURS,
  buildWatchLookupQuery,
  clearProjectWatchStore,
  listWatchSubscriptions,
  upsertWatchSubscription,
} from "./topicWatchStore";

const VALID_SOURCE_IDS = new Set<PublicAcademicSourceID>(
  PUBLIC_ACADEMIC_SOURCES.map((source) => source.id),
);

describe("lookupQuickTemplates", () => {
  afterEach(() => {
    clearProjectWatchStore();
  });

  describe("PAPER_LOOKUP_DISCIPLINE_TEMPLATES catalog integrity", () => {
    it("covers all 6 major experimental and computational research domains", () => {
      expect(PAPER_LOOKUP_DISCIPLINE_TEMPLATES).toHaveLength(6);

      expect(
        PAPER_LOOKUP_DISCIPLINE_TEMPLATES.map((tpl) => ({
          disciplineLabel: tpl.disciplineLabel,
          title: tpl.title,
        })),
      ).toEqual([
        {
          disciplineLabel: "多相与生物质催化",
          title: "HMF -> DFF / FDCA 选择性氧化",
        },
        {
          disciplineLabel: "光催化与电催化合成",
          title: "可见光自由基偶联 / CO₂ 电还原",
        },
        {
          disciplineLabel: "电池与储能材料",
          title: "固态电解质界面 SEI / 高镍正极",
        },
        {
          disciplineLabel: "有机方法学与不对称催化",
          title: "手性配体交叉偶联 / % ee 对映选择性",
        },
        {
          disciplineLabel: "计算化学与 AI4Science",
          title: "DFT 决速步能垒 / 贝叶斯反应优化",
        },
        {
          disciplineLabel: "生物医药与化学生物学",
          title: "PROTAC 靶向蛋白降解 / 构效关系",
        },
      ]);
    });

    it("enforces unique IDs, 3 expanded queries, valid public sources, verified ISSNs, and focus metrics", () => {
      const ids = new Set<string>();
      const issns = new Set<string>();

      for (const tpl of PAPER_LOOKUP_DISCIPLINE_TEMPLATES) {
        expect(tpl.id.trim().length).toBeGreaterThan(3);
        expect(ids.has(tpl.id)).toBe(false);
        ids.add(tpl.id);

        expect(tpl.sampleQuery.trim().length).toBeGreaterThan(15);

        expect(tpl.expandedQueries).toHaveLength(3);
        const uniqueExpanded = new Set(
          tpl.expandedQueries.map((q) => q.trim()),
        );
        expect(uniqueExpanded.size).toBe(3);
        for (const query of tpl.expandedQueries) {
          expect(query.trim().length).toBeGreaterThan(10);
          expect(/[A-Za-z]/.test(query)).toBe(true);
        }

        expect(tpl.recommendedSources.length).toBeGreaterThanOrEqual(3);
        const uniqueSources = new Set(tpl.recommendedSources);
        expect(uniqueSources.size).toBe(tpl.recommendedSources.length);
        for (const sourceId of tpl.recommendedSources) {
          expect(VALID_SOURCE_IDS.has(sourceId)).toBe(true);
        }

        expect(tpl.sampleJournalTitle.trim().length).toBeGreaterThan(2);
        expect(isValidIssnChecksum(tpl.sampleJournalIssn)).toBe(true);
        expect(issns.has(tpl.sampleJournalIssn)).toBe(false);
        issns.add(tpl.sampleJournalIssn);

        expect(tpl.comparisonFocusMetrics.length).toBeGreaterThanOrEqual(4);
        for (const metric of tpl.comparisonFocusMetrics) {
          expect(metric.trim().length).toBeGreaterThan(2);
        }
      }

      // Explicitly verify flagship catalysis & organic methodology ISSNs
      const catalysis = findLookupDisciplineTemplate(
        "heterogeneous-biomass-catalysis",
      );
      expect(catalysis?.sampleJournalTitle).toBe("ACS Catalysis");
      expect(catalysis?.sampleJournalIssn).toBe("2155-5435");

      const organic = findLookupDisciplineTemplate(
        "organic-asymmetric-catalysis",
      );
      expect(organic?.sampleJournalTitle).toBe(
        "Angewandte Chemie International Edition",
      );
      expect(organic?.sampleJournalIssn).toBe("1433-7851");
    });
  });

  describe("isValidIssnChecksum", () => {
    it("validates ISO 3297 numeric and X check-digit ISSNs and rejects corrupted ones", () => {
      expect(isValidIssnChecksum("2155-5435")).toBe(true);
      expect(isValidIssnChecksum("1433-7851")).toBe(true);
      expect(isValidIssnChecksum("2434-561X")).toBe(true);
      expect(isValidIssnChecksum(" 2434-561x ")).toBe(true);

      expect(isValidIssnChecksum("2155-5436")).toBe(false);
      expect(isValidIssnChecksum("1433-7850")).toBe(false);
      expect(isValidIssnChecksum("21555435")).toBe(false);
      expect(isValidIssnChecksum("")).toBe(false);
    });
  });

  describe("listLookupDisciplineTemplates & findLookupDisciplineTemplate", () => {
    it("returns defensive copies so caller mutations never corrupt the shared catalog", () => {
      const firstBatch = listLookupDisciplineTemplates();
      expect(firstBatch).toEqual(PAPER_LOOKUP_DISCIPLINE_TEMPLATES);

      firstBatch[0]!.expandedQueries[0] = "MUTATED_QUERY";
      firstBatch[0]!.recommendedSources.push("dblp");
      firstBatch[0]!.comparisonFocusMetrics.pop();
      firstBatch.pop();

      const secondBatch = listLookupDisciplineTemplates();
      expect(secondBatch).toHaveLength(6);
      expect(secondBatch[0]!.expandedQueries[0]).not.toBe("MUTATED_QUERY");
      expect(secondBatch[0]!.recommendedSources).toEqual([
        "openalex",
        "crossref",
        "europepmc",
        "semanticscholar",
      ]);
      expect(secondBatch[0]!.comparisonFocusMetrics).toHaveLength(5);
    });

    it("resolves templates by ID (case-insensitive, trimmed), exact disciplineLabel, or title", () => {
      const byExactId = findLookupDisciplineTemplate(
        "computational-chemistry-ai4s",
      );
      expect(byExactId?.disciplineLabel).toBe("计算化学与 AI4Science");
      expect(byExactId?.sampleJournalIssn).toBe("1549-9618");

      const byNormalizedId = findLookupDisciplineTemplate(
        "  BIOMEDICINE-CHEMICAL-BIOLOGY  ",
      );
      expect(byNormalizedId?.id).toBe("biomedicine-chemical-biology");
      expect(byNormalizedId?.sampleJournalIssn).toBe("0022-2623");

      const byDisciplineLabel =
        findLookupDisciplineTemplate("电池与储能材料");
      expect(byDisciplineLabel?.id).toBe("battery-energy-storage");

      const byTitle = findLookupDisciplineTemplate(
        "可见光自由基偶联 / CO₂ 电还原",
      );
      expect(byTitle?.id).toBe("photo-electrocatalytic-synthesis");

      expect(findLookupDisciplineTemplate("")).toBeUndefined();
      expect(findLookupDisciplineTemplate("   ")).toBeUndefined();
      expect(
        findLookupDisciplineTemplate("non-existent-discipline"),
      ).toBeUndefined();
    });
  });

  describe("buildWatchPresetFromTemplate", () => {
    it("builds a default topic watch preset from a template object or ID", () => {
      const template = PAPER_LOOKUP_DISCIPLINE_TEMPLATES[0]!;
      const preset = buildWatchPresetFromTemplate(template);

      expect(preset.templateId).toBe("heterogeneous-biomass-catalysis");
      expect(preset.projectId).toBe(DEFAULT_PROJECT_ID);
      expect(preset.kind).toBe("topic");
      expect(preset.label).toBe(
        "多相与生物质催化 · HMF -> DFF / FDCA 选择性氧化",
      );
      expect(preset.queryOrIdentifier).toBe(template.sampleQuery);
      expect(preset.enabled).toBe(true);
      expect(preset.intervalHours).toBe(DEFAULT_WATCH_INTERVAL_HOURS);
      expect(preset.expandedQueries).toEqual(template.expandedQueries);
      expect(preset.recommendedSources).toEqual(template.recommendedSources);
      expect(preset.sampleJournalIssn).toBe("2155-5435");
      expect(preset.sampleJournalTitle).toBe("ACS Catalysis");
    });

    it("builds a journal ISSN watch preset via options object or kind shorthand", () => {
      const byOptions = buildWatchPresetFromTemplate(
        "organic-asymmetric-catalysis",
        {
          projectId: "proj-asymmetric",
          kind: "journal",
          intervalHours: 24,
          enabled: false,
        },
      );

      expect(byOptions.templateId).toBe("organic-asymmetric-catalysis");
      expect(byOptions.projectId).toBe("proj-asymmetric");
      expect(byOptions.kind).toBe("journal");
      expect(byOptions.label).toBe(
        "Angewandte Chemie International Edition (1433-7851)",
      );
      expect(byOptions.queryOrIdentifier).toBe("1433-7851");
      expect(byOptions.intervalHours).toBe(24);
      expect(byOptions.enabled).toBe(false);
      expect(byOptions.expandedQueries).toEqual([
        "1433-7851",
        "1433-7851[jour]",
        'ISSN:"1433-7851"',
      ]);

      const byShorthand = buildWatchPresetFromTemplate(
        "heterogeneous-biomass-catalysis",
        "journal",
      );
      expect(byShorthand.kind).toBe("journal");
      expect(byShorthand.queryOrIdentifier).toBe("2155-5435");
      expect(byShorthand.label).toBe("ACS Catalysis (2155-5435)");
    });

    it("normalizes custom overrides, invalid intervals, and returns undefined for unknown IDs", () => {
      const customized = buildWatchPresetFromTemplate(
        "computational-chemistry-ai4s",
        {
          projectId: "   ",
          label: "  AI4S 贝叶斯优化周报  ",
          intervalHours: -12,
        },
      );

      expect(customized.projectId).toBe(DEFAULT_PROJECT_ID);
      expect(customized.label).toBe("AI4S 贝叶斯优化周报");
      expect(customized.intervalHours).toBe(DEFAULT_WATCH_INTERVAL_HOURS);

      const unknownId: string = "unknown-template-slug";
      expect(buildWatchPresetFromTemplate(unknownId)).toBeUndefined();
    });

    it("integrates directly with topicWatchStore upsertWatchSubscription and buildWatchLookupQuery", () => {
      const topicPreset = buildWatchPresetFromTemplate(
        "biomedicine-chemical-biology",
        { projectId: "proj-protac-watch" },
      );
      const journalPreset = buildWatchPresetFromTemplate(
        "biomedicine-chemical-biology",
        { projectId: "proj-protac-watch", kind: "journal" },
      );

      const createdTopicSub = upsertWatchSubscription(topicPreset);
      const createdJournalSub = upsertWatchSubscription(journalPreset);

      const stored = listWatchSubscriptions("proj-protac-watch");
      expect(stored).toHaveLength(2);
      expect(createdTopicSub.kind).toBe("topic");
      expect(createdJournalSub.kind).toBe("journal");
      expect(createdJournalSub.queryOrIdentifier).toBe("0022-2623");

      const journalLookup = buildWatchLookupQuery(createdJournalSub);
      expect(journalLookup.query).toBe("0022-2623");
      expect(journalLookup.expandedQueries).toContain("0022-2623[jour]");
    });
  });
});
