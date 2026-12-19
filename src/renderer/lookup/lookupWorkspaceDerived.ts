import type { LookupZoteroSyncItemInput } from "../../shared/literature/advancedLookupContracts";
import {
  extractReactionConditionsFromSources,
  type ConditionExtractionSourceInput,
} from "../../shared/literature/designHandoff";
import {
  PUBLIC_ACADEMIC_SOURCES,
  type PublicAcademicSourceID,
  type PublicLookupPaperItem,
  type PublicPaperLookupResponse,
  type PublicSnowballSeed,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import type { LookupSiSourceInput } from "./LookupSiAndZoteroPanel";
import {
  buildSafeExternalPaperUrl,
  formatVenueMetricNote,
  normalizeLookupSyncDoi,
  normalizeLookupSyncTitle,
  type SourceTraceLiveStatus,
  type SourceTraceSummaryItem,
} from "./lookupViewTypes";
import {
  PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS,
  findMatchingLocalPaperForLookupItem,
  getCachedPaperPages,
  resolvePaperMetadata,
  type PaperComparisonRow,
} from "./paperLookupEngine";

export function buildSourceTraceSummary(params: {
  readonly webResponse: PublicPaperLookupResponse | null;
  readonly enabledSources: readonly PublicAcademicSourceID[];
  readonly webSearching: boolean;
  readonly pendingSourceIds: readonly PublicAcademicSourceID[];
}): SourceTraceSummaryItem[] {
  const { webResponse, enabledSources, webSearching, pendingSourceIds } = params;
  const traces = webResponse?.traces ?? [];
  const queried = webResponse?.sourcesQueried ?? enabledSources;
  const pendingSet = new Set(pendingSourceIds);

  return PUBLIC_ACADEMIC_SOURCES.map((src) => {
    const matching = traces.filter((t) => t.source === src.id);
    const isEnabled =
      queried.includes(src.id) ||
      (webSearching && enabledSources.includes(src.id));
    const totalHits = matching.reduce((acc, t) => acc + t.count, 0);
    const maxDurationMs =
      matching.length > 0 ? Math.max(...matching.map((t) => t.durationMs)) : 0;
    const hasOk = matching.some((t) => t.status === "ok");
    const status: SourceTraceLiveStatus =
      matching.length === 0
        ? webSearching && pendingSet.has(src.id)
          ? "pending"
          : "idle"
        : hasOk
          ? "ok"
          : matching[0]!.status;

    return {
      ...src,
      shortLabel: PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[src.id],
      isEnabled,
      callCount: matching.length,
      totalHits,
      maxDurationMs,
      status,
    };
  });
}

export function buildDeterministicCrossSynthesis(
  matrixRows: readonly PaperComparisonRow[],
): string {
  if (matrixRows.length === 0) return "";
  const years = matrixRows
    .map((r) => r.year)
    .filter((y): y is number => typeof y === "number");
  const yearSpan =
    years.length >= 2
      ? `${Math.min(...years)}–${Math.max(...years)} 年`
      : years.length === 1
        ? `${years[0]} 年`
        : "年份待补充";

  const conceptFreq = new Map<string, number>();
  for (const row of matrixRows) {
    for (const c of row.keyConcepts) {
      conceptFreq.set(c, (conceptFreq.get(c) ?? 0) + 1);
    }
  }
  const sharedConcepts = Array.from(conceptFreq.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name}（${count} 篇共享）`);

  const papersWithMetrics = matrixRows.filter(
    (r) => r.detectedMetrics.length > 0,
  );
  const publicRowCount = matrixRows.filter(
    (r) => r.sourceType === "public-lookup",
  ).length;

  return [
    `**离线确定性横向归纳**（共对比 **${matrixRows.length}** 篇文献${
      publicRowCount > 0 ? `，含 ${publicRowCount} 篇公开接口实时检索文献` : ""
    }，时间跨度：${yearSpan}）：`,
    sharedConcepts.length > 0
      ? `- **跨篇共享核心概念**：${sharedConcepts.slice(0, 6).join("、")}`
      : "- **核心概念分布**：各篇侧重不同子方向（详见下表「核心概念」列）",
    papersWithMetrics.length > 0
      ? `- **原文定量证据覆盖**：已在 ${papersWithMetrics.length}/${matrixRows.length} 篇文献中提取实测产率/选择性/反应条件指标（本地 PDF 点击任意 \`[p.X]\` 可直达原页核对）。`
      : "- **原文定量证据覆盖**：当前所选文献暂未检出数值型指标，可拉取 OA PDF 或点击右上角「建立/刷新全文索引」提取全文页码。",
  ].join("\n");
}

export function buildSelectedSnowballSeeds(params: {
  readonly selectedMatrixIds: readonly string[];
  readonly allKnownPublicItems: readonly PublicLookupPaperItem[];
  readonly papers: readonly Paper[];
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
  readonly webResponse: PublicPaperLookupResponse | null;
}): PublicSnowballSeed[] {
  const {
    selectedMatrixIds,
    allKnownPublicItems,
    papers,
    literatureRecords,
    webResponse,
  } = params;
  const seeds: PublicSnowballSeed[] = [];
  const seen = new Set<string>();

  for (const matId of selectedMatrixIds) {
    if (matId.startsWith("pub:")) {
      const pubId = matId.slice(4);
      const found = allKnownPublicItems.find((it) => it.id === pubId);
      if (found && !seen.has(found.title)) {
        seen.add(found.title);
        seeds.push({
          id: found.id,
          title: found.title,
          doi: found.doi,
          openAlexId: found.openAlexId,
          pmid: found.pmid,
          arxivId: found.arxivId,
          referencedOpenAlexIds: found.referencedOpenAlexIds,
        });
      }
    } else {
      const localPaper = papers.find((p) => p.id === matId);
      if (localPaper) {
        const meta = resolvePaperMetadata(localPaper, literatureRecords);
        const matchedPub = allKnownPublicItems.find(
          (it) =>
            it.localPreviewPaperId === localPaper.id ||
            (meta.doi && it.doi === meta.doi),
        );
        if (!seen.has(meta.title)) {
          seen.add(meta.title);
          seeds.push({
            id: localPaper.id,
            title: meta.title,
            doi: meta.doi,
            openAlexId: matchedPub?.openAlexId,
            pmid: matchedPub?.pmid,
            arxivId: matchedPub?.arxivId,
            referencedOpenAlexIds: matchedPub?.referencedOpenAlexIds,
          });
        }
      }
    }
  }

  if (seeds.length > 0) return seeds.slice(0, 6);
  return (webResponse?.items ?? []).slice(0, 3).map((it) => ({
    id: it.id,
    title: it.title,
    doi: it.doi,
    openAlexId: it.openAlexId,
    pmid: it.pmid,
    arxivId: it.arxivId,
    referencedOpenAlexIds: it.referencedOpenAlexIds,
  }));
}

export function buildConditionSources(params: {
  readonly matrixRows: readonly PaperComparisonRow[];
  readonly papers: readonly Paper[];
  readonly allKnownPublicItems: readonly PublicLookupPaperItem[];
}): ConditionExtractionSourceInput[] {
  const { matrixRows, papers, allKnownPublicItems } = params;
  if (matrixRows.length === 0) return [];
  const sources: ConditionExtractionSourceInput[] = [];

  matrixRows.forEach((row, rIdx) => {
    const refNum = rIdx + 1;
    if (row.sourceType === "paper") {
      const paperObj = papers.find((p) => p.id === row.paperId);
      const cachedPages = paperObj ? (getCachedPaperPages(paperObj) ?? []) : [];
      let addedPageSource = false;
      if (cachedPages.length > 0) {
        const perPageRows = extractReactionConditionsFromSources(
          cachedPages.map((pg) => ({
            sourceRef: `[#${refNum} p.${pg.pageNumber}]`,
            paperTitle: row.title,
            doi: row.doi,
            paperId: row.paperId,
            pageNumber: pg.pageNumber,
            texts: [pg.text],
          })),
        );
        for (const matchedPage of perPageRows.slice(0, 2)) {
          const pgText =
            cachedPages.find((p) => p.pageNumber === matchedPage.pageNumber)
              ?.text ?? matchedPage.evidenceSnippet;
          sources.push({
            sourceRef: matchedPage.sourceRef,
            paperTitle: row.title,
            doi: row.doi,
            paperId: row.paperId,
            pageNumber: matchedPage.pageNumber,
            texts: [pgText],
          });
          addedPageSource = true;
        }
      }
      if (!addedPageSource) {
        sources.push({
          sourceRef: row.coreSummaryPage
            ? `[#${refNum} p.${row.coreSummaryPage}]`
            : `[#${refNum}]`,
          paperTitle: row.title,
          doi: row.doi,
          paperId: row.paperId,
          pageNumber: row.coreSummaryPage,
          texts: [
            paperObj?.analysis?.summary ?? "",
            paperObj?.notes ?? "",
            row.coreSummary,
            ...row.detectedMetricItems.map((m) => m.expression),
          ],
        });
      }
      return;
    }

    if (row.sourceType === "public-lookup") {
      const pubItem = allKnownPublicItems.find(
        (it) =>
          `pub:${it.id}` === row.paperId ||
          it.localPreviewPaperId === row.paperId ||
          (row.doi && it.doi === row.doi),
      );
      sources.push({
        sourceRef: `[#${refNum}]`,
        paperTitle: row.title,
        doi: row.doi,
        texts: pubItem
          ? [
              ...pubItem.fullTextSnippets.map((s) => s.text),
              pubItem.abstract ?? "",
            ]
          : [row.coreSummary],
      });
      return;
    }

    sources.push({
      sourceRef: `[#${refNum}]`,
      paperTitle: row.title,
      doi: row.doi,
      texts: [row.coreSummary],
    });
  });

  return sources;
}

export function buildSiAndTableSources(params: {
  readonly conditionSources: readonly ConditionExtractionSourceInput[];
  readonly matrixRows: readonly PaperComparisonRow[];
  readonly papers: readonly Paper[];
  readonly allKnownPublicItems: readonly PublicLookupPaperItem[];
  readonly fetchedPreviewMap: Readonly<Record<string, string>>;
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
}): LookupSiSourceInput[] {
  const {
    conditionSources,
    matrixRows,
    papers,
    allKnownPublicItems,
    fetchedPreviewMap,
    literatureRecords,
  } = params;
  const out: LookupSiSourceInput[] = [];
  const seen = new Set<string>();

  const pushSource = (entry: LookupSiSourceInput) => {
    const trimmed = entry.text.trim();
    if (!trimmed) return;
    const dedupKey = `${entry.paperId ?? entry.paperTitle}::${entry.pageNumber ?? "meta"}::${trimmed.slice(0, 180)}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    out.push({ ...entry, text: trimmed });
  };

  for (const src of conditionSources) {
    pushSource({
      sourceRef: src.sourceRef,
      paperId: src.paperId,
      paperTitle: src.paperTitle,
      pageNumber: src.pageNumber,
      text: src.texts.filter(Boolean).join("\n"),
    });
  }

  matrixRows.forEach((row, rIdx) => {
    const refNum = rIdx + 1;
    let localPaper: Paper | undefined;
    if (row.sourceType === "paper") {
      localPaper = papers.find((p) => p.id === row.paperId);
    } else if (row.sourceType === "public-lookup") {
      const pubItem = allKnownPublicItems.find(
        (it) =>
          `pub:${it.id}` === row.paperId ||
          it.localPreviewPaperId === row.paperId ||
          (row.doi && it.doi === row.doi),
      );
      if (pubItem) {
        const localId =
          fetchedPreviewMap[pubItem.id] ??
          pubItem.localPreviewPaperId ??
          findMatchingLocalPaperForLookupItem(
            pubItem,
            papers,
            literatureRecords,
          )?.id;
        if (localId) {
          localPaper = papers.find((p) => p.id === localId);
        }
        const pubText = [
          ...pubItem.fullTextSnippets.map((s) => s.text),
          pubItem.abstract ?? "",
        ]
          .filter(Boolean)
          .join("\n");
        pushSource({
          sourceRef: `[#${refNum}]`,
          paperId: localPaper?.id,
          paperTitle: row.title,
          text: pubText,
        });
      }
    }

    if (localPaper) {
      const meta = resolvePaperMetadata(localPaper, literatureRecords);
      const cachedPages = getCachedPaperPages(localPaper) ?? [];
      for (const pg of cachedPages.slice(0, 40)) {
        pushSource({
          sourceRef: `[#${refNum} p.${pg.pageNumber}]`,
          paperId: localPaper.id,
          paperTitle: row.title,
          pageNumber: pg.pageNumber,
          text: pg.text,
        });
      }

      const linkedSupplements = papers.filter(
        (p) => p.id !== localPaper!.id && p.parentPaperId === localPaper!.id,
      );
      for (const supp of linkedSupplements) {
        const suppPages = getCachedPaperPages(supp) ?? [];
        for (const pg of suppPages.slice(0, 40)) {
          pushSource({
            sourceRef: `[#${refNum} SI p.${pg.pageNumber}]`,
            paperId: supp.id,
            paperTitle: supp.title || row.title,
            pageNumber: pg.pageNumber,
            text: pg.text,
          });
        }
        if (supp.notes?.trim()) {
          pushSource({
            sourceRef: `[#${refNum} SI]`,
            paperId: supp.id,
            paperTitle: supp.title || row.title,
            text: supp.notes,
          });
        }
      }

      const metaAndNotes = [
        meta.abstract ?? "",
        localPaper.analysis?.summary ?? "",
        localPaper.analysis?.figures ?? "",
        localPaper.notes ?? "",
      ]
        .filter(Boolean)
        .join("\n");
      pushSource({
        sourceRef: `[#${refNum}]`,
        paperId: localPaper.id,
        paperTitle: row.title,
        text: metaAndNotes,
      });
    }
  });

  return out;
}

export function buildZoteroSyncItems(params: {
  readonly matrixRows: readonly PaperComparisonRow[];
  readonly allKnownPublicItems: readonly PublicLookupPaperItem[];
  readonly webItems: readonly PublicLookupPaperItem[];
  readonly extractedReactionConditions: ReadonlyArray<{
    readonly paperId?: string;
    readonly doi?: string;
    readonly paperTitle: string;
    readonly sourceRef: string;
    readonly catalyst?: string;
    readonly catalystLoading?: string;
    readonly solvent?: string;
    readonly temperatureRaw?: string;
    readonly timeRaw?: string;
    readonly lightOrOxidant?: string;
    readonly yieldOrSelectivity?: string;
  }>;
  readonly fetchedPreviewMap: Readonly<Record<string, string>>;
  readonly papers: readonly Paper[];
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
}): LookupZoteroSyncItemInput[] {
  const {
    matrixRows,
    allKnownPublicItems,
    webItems,
    extractedReactionConditions,
    fetchedPreviewMap,
    papers,
    literatureRecords,
  } = params;
  const out: LookupZoteroSyncItemInput[] = [];
  const seenDois = new Set<string>();
  const seenTitles = new Set<string>();

  const buildProtocolNotesForPaper = (p: {
    readonly paperId?: string;
    readonly normDoi: string;
    readonly normTitle: string;
  }): string | undefined => {
    const matching = extractedReactionConditions.filter((cond) => {
      if (p.paperId && cond.paperId && cond.paperId === p.paperId) return true;
      if (
        p.normDoi &&
        cond.doi &&
        normalizeLookupSyncDoi(cond.doi) === p.normDoi
      ) {
        return true;
      }
      if (
        p.normTitle &&
        normalizeLookupSyncTitle(cond.paperTitle) === p.normTitle
      ) {
        return true;
      }
      return false;
    });
    if (matching.length === 0) return undefined;
    const lines = matching.slice(0, 4).map((cond) => {
      const parts = [
        cond.sourceRef,
        [cond.catalyst, cond.catalystLoading].filter(Boolean).join(" "),
        cond.solvent ? `溶剂 ${cond.solvent}` : "",
        cond.temperatureRaw ? `温度 ${cond.temperatureRaw}` : "",
        cond.timeRaw ? `时间 ${cond.timeRaw}` : "",
        cond.lightOrOxidant ? `气氛/光源 ${cond.lightOrOxidant}` : "",
        cond.yieldOrSelectivity ? `结果 ${cond.yieldOrSelectivity}` : "",
      ].filter(Boolean);
      return `- ${parts.join(" · ")}`;
    });
    return `## 文献实验条件摘录\n${lines.join("\n")}`;
  };

  const resolveLocalPdfPath = (p: {
    readonly localPaper?: Paper;
    readonly pubItem?: PublicLookupPaperItem;
    readonly normDoi: string;
    readonly normTitle: string;
  }): string | undefined => {
    if (p.pubItem?.localPdfPath?.trim()) {
      return p.pubItem.localPdfPath.trim();
    }
    const runtimePaperPath = (
      p.localPaper as (Paper & { readonly filePath?: string }) | undefined
    )?.filePath;
    if (runtimePaperPath?.trim()) {
      return runtimePaperPath.trim();
    }
    const matchedRecord = literatureRecords.find((rec) => {
      if (
        p.localPaper?.literatureRecordId &&
        rec.id === p.localPaper.literatureRecordId
      ) {
        return true;
      }
      if (p.localPaper && rec.previewPaperId === p.localPaper.id) return true;
      if (p.normDoi && normalizeLookupSyncDoi(rec.doi) === p.normDoi) {
        return true;
      }
      if (p.normTitle && normalizeLookupSyncTitle(rec.title) === p.normTitle) {
        return true;
      }
      return false;
    });
    return matchedRecord?.pdfPath?.trim() || undefined;
  };

  const tryAdd = (
    entry: LookupZoteroSyncItemInput,
    normDoi: string,
    normTitle: string,
  ) => {
    if (out.length >= 50) return;
    if (normDoi && seenDois.has(normDoi)) return;
    if (normTitle && seenTitles.has(normTitle)) return;
    if (normDoi) seenDois.add(normDoi);
    if (normTitle) seenTitles.add(normTitle);
    out.push(entry);
  };

  for (const row of matrixRows) {
    if (out.length >= 50) break;
    const normDoi = normalizeLookupSyncDoi(row.doi);
    const normTitle = normalizeLookupSyncTitle(row.title);
    if (!normTitle && !normDoi) continue;

    const pubItem =
      row.sourceType === "public-lookup"
        ? allKnownPublicItems.find(
            (it) =>
              `pub:${it.id}` === row.paperId ||
              it.localPreviewPaperId === row.paperId ||
              (normDoi && normalizeLookupSyncDoi(it.doi) === normDoi),
          )
        : allKnownPublicItems.find(
            (it) =>
              it.localPreviewPaperId === row.paperId ||
              (normDoi && normalizeLookupSyncDoi(it.doi) === normDoi),
          );

    const localPaper =
      row.sourceType === "paper"
        ? papers.find((p) => p.id === row.paperId)
        : pubItem
          ? (papers.find(
              (p) =>
                p.id ===
                (fetchedPreviewMap[pubItem.id] ?? pubItem.localPreviewPaperId),
            ) ??
            findMatchingLocalPaperForLookupItem(
              pubItem,
              papers,
              literatureRecords,
            ))
          : undefined;

    const isRetracted =
      Boolean(row.isRetracted) ||
      Boolean(
        row.editorialAlerts?.some(
          (a) => a.kind === "retracted" || a.kind === "withdrawn",
        ),
      );
    const editorialAlertLabels =
      row.editorialAlerts && row.editorialAlerts.length > 0
        ? row.editorialAlerts.map((a) => a.label)
        : undefined;

    tryAdd(
      {
        doi: row.doi,
        title: row.title,
        authors: [...row.authors],
        journal: row.journal,
        year: row.year,
        volume: row.volume,
        issue: row.issue,
        pages: row.pages,
        url:
          row.url ??
          buildSafeExternalPaperUrl({ doi: row.doi, url: row.url }),
        localPdfPath: resolveLocalPdfPath({
          localPaper,
          pubItem,
          normDoi,
          normTitle,
        }),
        isRetracted: isRetracted || undefined,
        editorialAlertLabels,
        protocolNotesMarkdown: buildProtocolNotesForPaper({
          paperId: localPaper?.id ?? row.paperId,
          normDoi,
          normTitle,
        }),
        venueMetricNote: formatVenueMetricNote(row.venueMetrics),
      },
      normDoi,
      normTitle,
    );
  }

  for (const pubItem of webItems) {
    if (out.length >= 50) break;
    const normDoi = normalizeLookupSyncDoi(pubItem.doi);
    const normTitle = normalizeLookupSyncTitle(pubItem.title);
    if (!normTitle && !normDoi) continue;

    const matchedLocalPaper =
      papers.find(
        (p) =>
          p.id ===
          (fetchedPreviewMap[pubItem.id] ?? pubItem.localPreviewPaperId),
      ) ??
      findMatchingLocalPaperForLookupItem(
        pubItem,
        papers,
        literatureRecords,
      );

    const isRetracted =
      Boolean(pubItem.isRetracted) ||
      Boolean(
        pubItem.editorialAlerts?.some(
          (a) => a.kind === "retracted" || a.kind === "withdrawn",
        ),
      );
    const editorialAlertLabels =
      pubItem.editorialAlerts && pubItem.editorialAlerts.length > 0
        ? pubItem.editorialAlerts.map((a) => a.label)
        : undefined;

    tryAdd(
      {
        doi: pubItem.doi,
        title: pubItem.title,
        authors: [...pubItem.authors],
        journal: pubItem.journal,
        year: pubItem.year,
        volume: pubItem.volume,
        issue: pubItem.issue,
        pages: pubItem.pages,
        url:
          pubItem.url ??
          buildSafeExternalPaperUrl({
            doi: pubItem.doi,
            url: pubItem.url,
          }),
        localPdfPath: resolveLocalPdfPath({
          localPaper: matchedLocalPaper,
          pubItem,
          normDoi,
          normTitle,
        }),
        isRetracted: isRetracted || undefined,
        editorialAlertLabels,
        protocolNotesMarkdown: buildProtocolNotesForPaper({
          paperId: matchedLocalPaper?.id,
          normDoi,
          normTitle,
        }),
        venueMetricNote: formatVenueMetricNote(pubItem.venueMetrics),
      },
      normDoi,
      normTitle,
    );
  }

  return out;
}
