import { useCallback, useEffect, useRef } from "react";
import type { LiteratureAPI } from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import { WorkspaceModuleShell } from "../modules/shared/WorkspaceProjectBar";
import { LookupCitationsView } from "./LookupCitationsView";
import { LookupComparisonMatrixView } from "./LookupComparisonMatrixView";
import { LookupLocalSearchView } from "./LookupLocalSearchView";
import { LookupSnowballDrawer } from "./LookupSnowballDrawer";
import { LookupWebSearchView } from "./LookupWebSearchView";
import {
  getPaperLookupTabShortcutHint,
  resolvePaperLookupKeyAction,
} from "./lookupKeyboardShortcuts";
import type { PaperLookupTabID } from "./lookupViewTypes";
import type { PublicLiteratureCapableAPI } from "./paperLookupEngine";
import {
  useLookupWorkspaceState,
  type PaperLookupWorkspaceProps as BasePaperLookupWorkspaceProps,
} from "./useLookupWorkspaceState";
import "./paper-lookup.css";

export type { PaperLookupTabID };

export interface PaperLookupWorkspaceProps
  extends Omit<BasePaperLookupWorkspaceProps, "onOpenPaper"> {
  readonly embedded?: boolean;
  readonly api?: LiteratureAPI & PublicLiteratureCapableAPI;
  readonly onOpenPaper?: (
    paperID: string,
    pageNumber?: number,
    searchQuery?: string,
  ) => void;
  readonly onOpenInPreview?: (paperId: string, folderId?: string) => void;
}

export function PaperLookupWorkspace(props: PaperLookupWorkspaceProps) {
  const {
    embedded = false,
    api,
    papers,
    folders,
    onNavigateWorkspace,
    onOpenSettings,
    onSaveNotes,
    onOpenPaper,
    onOpenInPreview,
    onOpenInLiterature,
    onImport,
    ...chrome
  } = props;

  const pendingOpenMetaRef = useRef<
    { pageNumber?: number; searchQuery?: string } | undefined
  >(undefined);
  const queryHintRef = useRef<string>("");

  const handleBridgedOpenPaper = useCallback(
    (resolvedPaperId: string) => {
      const meta = pendingOpenMetaRef.current;
      if (onOpenPaper) {
        onOpenPaper(
          resolvedPaperId,
          meta?.pageNumber,
          meta?.searchQuery ?? (queryHintRef.current || undefined),
        );
      } else {
        onOpenInPreview?.(resolvedPaperId);
      }
    },
    [onOpenInPreview, onOpenPaper],
  );

  const state = useLookupWorkspaceState({
    ...props,
    literature: props.literature ?? api,
    onOpenPaper:
      onOpenPaper || onOpenInPreview ? handleBridgedOpenPaper : undefined,
  });
  queryHintRef.current = (
    state.webResponse?.query ||
    state.webQuery ||
    state.query
  )
    .trim()
    .slice(0, 60);

  const openLocalPaperReader = useCallback(
    (paperId: string, pageNumber?: number, searchQuery?: string) => {
      pendingOpenMetaRef.current = { pageNumber, searchQuery };
      try {
        state.handleOpenLocalPaperReader(paperId, pageNumber, searchQuery);
      } finally {
        pendingOpenMetaRef.current = undefined;
      }
    },
    [state.handleOpenLocalPaperReader],
  );

  const {
    scrub,
    activeTab,
    setActiveTab,
    effectiveProjectID,
    resolvedLiterature,
    workspaceRootRef,
    webSearchInputRef,
    localSearchInputRef,
    bibTextareaRef,
    bibFileInputRef,
    feedbackBanner,
    setFeedbackBanner,
    showSettingsActionInBanner,
    setShowSettingsActionInBanner,
    enabledSources,
    webSearching,
    incrementalWatching,
    indexing,
    indexProgress,
    indexStats,
    runFullTextIndex,
    handleForceRefreshPdfCache,
    handleRunPublicWebLookup,
    handleRunBibVerify,
    bibVerifying,
    snowballOpen,
    setSnowballOpen,
  } = state;

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || event.defaultPrevented) {
        return;
      }
      const action = resolvePaperLookupKeyAction(event, {
        hasOpenDrawer: snowballOpen,
      });
      if (!action) return;

      if (action.type === "switch-tab") {
        event.preventDefault();
        setActiveTab(action.tab);
        return;
      }

      if (action.type === "focus-search") {
        const targetInput =
          activeTab === "web-lookup"
            ? webSearchInputRef.current
            : activeTab === "lookup"
              ? localSearchInputRef.current
              : activeTab === "citations"
                ? bibTextareaRef.current
                : (workspaceRootRef.current?.querySelector<
                    HTMLInputElement | HTMLTextAreaElement
                  >(
                    'input[type="search"]:not(:disabled), input[type="text"]:not(:disabled), textarea:not(:disabled)',
                  ) ?? null);
        if (targetInput) {
          event.preventDefault();
          targetInput.focus();
        }
        return;
      }

      if (action.type === "execute-active-search") {
        if (activeTab === "web-lookup") {
          if (!webSearching) {
            event.preventDefault();
            void handleRunPublicWebLookup();
          }
          return;
        }
        if (activeTab === "lookup") {
          event.preventDefault();
          if (
            !indexing &&
            papers.length > 0 &&
            indexStats.indexedPdfCount === 0
          ) {
            void runFullTextIndex(false);
          }
          localSearchInputRef.current?.focus();
          return;
        }
        if (activeTab === "citations" && !bibVerifying) {
          event.preventDefault();
          void handleRunBibVerify();
        }
        return;
      }

      if (action.type === "dismiss-active-drawer" && snowballOpen) {
        event.preventDefault();
        setSnowballOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    activeTab,
    bibTextareaRef,
    bibVerifying,
    handleRunBibVerify,
    handleRunPublicWebLookup,
    indexStats.indexedPdfCount,
    indexing,
    localSearchInputRef,
    papers.length,
    runFullTextIndex,
    setActiveTab,
    setSnowballOpen,
    snowballOpen,
    webSearchInputRef,
    webSearching,
    workspaceRootRef,
  ]);

  const content = (
    <div
      ref={workspaceRootRef}
      className="paper-lookup-root"
      data-embedded={embedded ? "true" : undefined}
      data-testid={embedded ? "paper-lookup-embedded" : "paper-lookup-workspace"}
    >
      <header
        className="paper-lookup-glass-header"
        data-embedded={embedded ? "true" : undefined}
      >
        {!embedded && (
          <div className="paper-lookup-brand">
            <span className="paper-lookup-brand-icon">
              <Icon name="search" size={18} />
            </span>
            <div className="paper-lookup-brand-copy">
              <h1>论文查阅（论文查阅台）</h1>
              <p>
                七大免密钥公开学术接口渐进流式查阅 · Europe PMC 开放全文片段 ·
                双栏双语/表格精读联动 · 纯净题录与 Zotero 同步
              </p>
            </div>
          </div>
        )}

        <div
          className="paper-lookup-tabs"
          role="tablist"
          aria-label="论文查阅功能分区"
        >
          <button
            type="button"
            role="tab"
            className="paper-lookup-tab"
            aria-selected={activeTab === "web-lookup"}
            aria-keyshortcuts={
              getPaperLookupTabShortcutHint("web-lookup").ariaKeyShortcuts
            }
            title={getPaperLookupTabShortcutHint("web-lookup").tooltip}
            onClick={() => setActiveTab("web-lookup")}
          >
            <Icon name="spark" size={14} />
            <span>全网公开接口查阅</span>
            {state.webResponse && (
              <span className="paper-lookup-tab-count">
                {state.webResponse.items.length}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            className="paper-lookup-tab"
            aria-selected={activeTab === "lookup"}
            aria-keyshortcuts={
              getPaperLookupTabShortcutHint("lookup").ariaKeyShortcuts
            }
            title={getPaperLookupTabShortcutHint("lookup").tooltip}
            onClick={() => setActiveTab("lookup")}
          >
            <Icon name="search" size={14} />
            <span>本地 PDF 跨篇原文检索</span>
            {state.query.trim() && (
              <span className="paper-lookup-tab-count">
                {state.passageHits.length}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            className="paper-lookup-tab"
            aria-selected={activeTab === "matrix"}
            aria-keyshortcuts={
              getPaperLookupTabShortcutHint("matrix").ariaKeyShortcuts
            }
            title={getPaperLookupTabShortcutHint("matrix").tooltip}
            onClick={() => setActiveTab("matrix")}
          >
            <Icon name="grid" size={14} />
            <span>多篇横向对比矩阵</span>
            <span className="paper-lookup-tab-count">
              {state.selectedMatrixIds.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            className="paper-lookup-tab"
            aria-selected={activeTab === "citations"}
            aria-keyshortcuts={
              getPaperLookupTabShortcutHint("citations").ariaKeyShortcuts
            }
            title={getPaperLookupTabShortcutHint("citations").tooltip}
            onClick={() => setActiveTab("citations")}
          >
            <Icon name="book" size={14} />
            <span>标准引文与题录导出</span>
          </button>
        </div>

        <div className="paper-lookup-index-bar">
          <span
            className="paper-lookup-index-pill"
            role="status"
            title="七大公开接口渐进流式直连 + 本地 PDF 逐页全文 IndexedDB 持久化缓存"
          >
            <span
              className="paper-lookup-index-dot"
              data-busy={
                indexing || webSearching || incrementalWatching
                  ? "true"
                  : "false"
              }
            />
            <span>
              {webSearching || incrementalWatching
                ? `正在并发检索 ${enabledSources.length} 大公开学术库…`
                : indexing
                  ? `正在索引 ${indexProgress.done}/${indexProgress.total} 篇 PDF…`
                  : `7 大公开源就绪 · 本地已索引 ${indexStats.indexedPdfCount}/${indexStats.totalPapers} 篇 PDF`}
            </span>
          </span>
          {activeTab === "lookup" && (
            <button
              type="button"
              className="paper-lookup-action-btn"
              disabled={indexing || papers.length === 0}
              onClick={() => void handleForceRefreshPdfCache()}
            >
              <Icon name="refresh" size={13} />
              <span>刷新全文索引缓存</span>
            </button>
          )}
        </div>
      </header>

      {feedbackBanner && (
        <div className="paper-lookup-banner" role="status">
          <span>{feedbackBanner}</span>
          <div className="paper-lookup-matrix-actions">
            {showSettingsActionInBanner && onOpenSettings && (
              <button
                type="button"
                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                onClick={onOpenSettings}
              >
                <Icon name="settings" size={12} />
                <span>打开 AI 模型设置</span>
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              aria-label="关闭提示"
              onClick={() => {
                setFeedbackBanner("");
                setShowSettingsActionInBanner(false);
              }}
            >
              <Icon name="close" size={13} />
            </button>
          </div>
        </div>
      )}

      <div className="paper-lookup-body">
        {activeTab === "web-lookup" && (
          <LookupWebSearchView
            webSearchInputRef={webSearchInputRef}
            scrub={scrub}
            papers={papers}
            literatureRecords={state.literatureRecords}
            effectiveProjectID={effectiveProjectID}
            resolvedLiterature={resolvedLiterature}
            webQuery={state.webQuery}
            onWebQueryChange={state.setWebQuery}
            enabledSources={enabledSources}
            onTogglePublicSource={state.togglePublicSource}
            webOpenAccessOnly={state.webOpenAccessOnly}
            onWebOpenAccessOnlyChange={state.setWebOpenAccessOnly}
            webYearFromInput={state.webYearFromInput}
            onWebYearFromChange={state.setWebYearFromInput}
            webYearToInput={state.webYearToInput}
            onWebYearToChange={state.setWebYearToInput}
            disciplineTemplates={state.disciplineTemplates}
            webSearching={webSearching}
            webStageLabel={state.webStageLabel}
            webStrategyNote={state.webStrategyNote}
            webPlannerUsedAI={state.webPlannerUsedAI}
            webPlannedQueries={state.webPlannedQueries}
            webResponse={state.webResponse}
            sourceTraceSummary={state.sourceTraceSummary}
            streamingProgress={state.streamingProgress}
            lookupSnapshots={state.lookupSnapshots}
            activeSnapshotId={state.activeSnapshotId}
            incrementalWatching={incrementalWatching}
            incrementalNewKeys={state.incrementalNewKeys}
            onRestoreSnapshot={state.handleRestoreSnapshot}
            onTogglePinSnapshot={state.handleTogglePinSnapshot}
            onDeleteSnapshot={state.handleDeleteSnapshot}
            onRunIncrementalWatch={() => void state.handleRunIncrementalWatch()}
            onMergeWatchItems={state.handleMergeWatchItems}
            onMergeSingleWatchItem={state.handleMergeSingleWatchItem}
            webSynthesisMarkdown={state.webSynthesisMarkdown}
            webSynthesisUsedAI={state.webSynthesisUsedAI}
            webSynthesizingAI={state.webSynthesizingAI}
            onRunPublicWebLookup={(q) => void handleRunPublicWebLookup(q)}
            onCancelPublicWebLookup={state.handleCancelPublicWebLookup}
            onRunAiWebSynthesis={() => void state.handleRunAiWebSynthesis()}
            onExportWebLookupReport={state.handleExportWebLookupReport}
            onLoadTopPapersToMatrix={(topIds) => {
              state.setSelectedMatrixIds(topIds);
              setActiveTab("matrix");
            }}
            webFilterText={state.webFilterText}
            onWebFilterTextChange={state.setWebFilterText}
            webSortBy={state.webSortBy}
            onWebSortByChange={state.setWebSortBy}
            fetchedPreviewMap={state.fetchedPreviewMap}
            fetchingPdfIds={state.fetchingPdfIds}
            fetchErrorMap={state.fetchErrorMap}
            selectedMatrixIds={state.selectedMatrixIds}
            citationStyle={state.citationStyle}
            snowballLoading={state.snowballLoading}
            snowballSlot={
              <LookupSnowballDrawer
                scrub={scrub}
                selectedMatrixCount={state.selectedMatrixIds.length}
                selectedSnowballSeeds={state.selectedSnowballSeeds}
                snowballOpen={snowballOpen}
                snowballLoading={state.snowballLoading}
                snowballResponse={state.snowballResponse}
                snowballSeedTitles={state.snowballSeedTitles}
                fetchingPdfIds={state.fetchingPdfIds}
                onRunSnowball={(seeds) => void state.handleRunSnowball(seeds)}
                onCloseSnowball={() => setSnowballOpen(false)}
                onSendToKnowledgeNetwork={state.handleSendToKnowledgeNetwork}
                onMergeDiscoveredPaper={state.handleMergeDiscoveredPaper}
                onFetchPublicPdfAndRead={(item) =>
                  void state.handleFetchPublicPdfAndRead(item)
                }
                onOpenInLiterature={onOpenInLiterature}
              />
            }
            onOpenLocalPaperReader={openLocalPaperReader}
            onFetchPublicPdfAndRead={(item) =>
              void state.handleFetchPublicPdfAndRead(item)
            }
            onToggleMatrixPaper={state.toggleMatrixPaper}
            onRunSnowball={(seeds) => void state.handleRunSnowball(seeds)}
            onFeedback={setFeedbackBanner}
            onOpenInLiterature={onOpenInLiterature}
            formatSingleCitation={state.formatSingleWebItemCitation}
          />
        )}

        {activeTab === "lookup" && (
          <LookupLocalSearchView
            localSearchInputRef={localSearchInputRef}
            scrub={scrub}
            papers={papers}
            folders={folders}
            literatureRecords={state.literatureRecords}
            scopeFilter={state.scopeFilter}
            onScopeFilterChange={state.setScopeFilter}
            yearFromInput={state.yearFromInput}
            onYearFromChange={state.setYearFromInput}
            yearToInput={state.yearToInput}
            onYearToChange={state.setYearToInput}
            includeLiteratureRecords={state.includeLiteratureRecords}
            onIncludeLiteratureRecordsChange={
              state.setIncludeLiteratureRecords
            }
            pdfCacheStats={state.pdfCacheStats}
            indexStats={indexStats}
            indexing={indexing}
            query={state.query}
            onQueryChange={state.setQuery}
            passageHits={state.passageHits}
            selectedMatrixIds={state.selectedMatrixIds}
            quotedHitKeys={state.quotedHitKeys}
            onForceRefreshPdfCache={handleForceRefreshPdfCache}
            onImport={onImport}
            onSwitchToWebLookup={() => setActiveTab("web-lookup")}
            onLoadHitPapersToMatrix={(hitIds) => {
              state.setSelectedMatrixIds(hitIds);
              setActiveTab("matrix");
            }}
            onOpenLocalPaperReader={openLocalPaperReader}
            onOpenInLiterature={onOpenInLiterature}
            onSaveNotesAvailable={Boolean(onSaveNotes)}
            onQuoteToPaperNote={state.handleQuoteToPaperNote}
            onToggleMatrixPaper={state.toggleMatrixPaper}
          />
        )}

        {activeTab === "matrix" && (
          <LookupComparisonMatrixView
            scrub={scrub}
            papers={papers}
            literatureRecords={state.literatureRecords}
            allKnownPublicItems={state.allKnownPublicItems}
            selectedMatrixIds={state.selectedMatrixIds}
            onSetSelectedMatrixIds={state.setSelectedMatrixIds}
            onToggleMatrixPaper={state.toggleMatrixPaper}
            matrixRows={state.matrixRows}
            citationStyle={state.citationStyle}
            aiSynthesizing={state.aiSynthesizing}
            aiSynthesisText={state.aiSynthesisText}
            deterministicCrossSynthesis={state.deterministicCrossSynthesis}
            onClearAiSynthesis={() => state.setAiSynthesisText("")}
            onRunAiComparison={() => void state.handleRunAiComparison()}
            onCancelAiComparison={state.handleCancelAiComparison}
            onSaveMatrixToProjectNote={() =>
              void state.handleSaveMatrixToProjectNote()
            }
            onOpenLocalPaperReader={openLocalPaperReader}
            onConceptClick={(concept, sourceType) => {
              if (sourceType === "public-lookup") {
                void handleRunPublicWebLookup(concept);
                setActiveTab("web-lookup");
              } else {
                state.setQuery(concept);
                setActiveTab("lookup");
              }
            }}
            extractedReactionConditions={state.extractedReactionConditions}
            onHandoffConditionsToDesign={state.handleHandoffConditionsToDesign}
            effectiveProjectID={effectiveProjectID}
            topicQuery={
              state.webQuery.trim() ||
              state.webResponse?.query ||
              state.query.trim() ||
              "文献催化反应体系"
            }
            siAndTableSources={state.siAndTableSources}
            onNavigateWorkspace={onNavigateWorkspace}
            onFeedback={setFeedbackBanner}
          />
        )}

        {activeTab === "citations" && (
          <LookupCitationsView
            bibTextareaRef={bibTextareaRef}
            bibFileInputRef={bibFileInputRef}
            scrub={scrub}
            citationStyle={state.citationStyle}
            onCitationStyleChange={state.setCitationStyle}
            citationPolishOptions={state.citationPolishOptions}
            onToggleCitationPolishOption={
              state.handleToggleCitationPolishOption
            }
            citationPolishResult={state.citationPolishResult}
            matrixRows={state.matrixRows}
            onCopyAllCitations={() => void state.handleCopyAllCitations()}
            onDownloadCitations={state.handleDownloadCitations}
            onDownloadEndNoteEnw={state.handleDownloadEndNoteEnw}
            onExportPrismaReview={state.handleExportPrismaReview}
            availableWebItemsCount={
              state.webResponse?.items.length ??
              state.allKnownPublicItems.length
            }
            availableLocalPapersCount={papers.length}
            onQuickLoadWebItems={state.handleQuickLoadWebItemsToCitations}
            onQuickLoadLocalPapers={
              state.handleQuickLoadLocalPapersToCitations
            }
            onOpenInLiterature={onOpenInLiterature}
            onFeedback={setFeedbackBanner}
            zoteroSyncItems={state.zoteroSyncItems}
            resolvedLiterature={resolvedLiterature}
            bibRawInput={state.bibRawInput}
            onBibRawInputChange={state.setBibRawInput}
            bibVerifying={bibVerifying}
            bibVerifyResponse={state.bibVerifyResponse}
            onClearBibVerify={() => {
              state.setBibRawInput("");
              state.setBibVerifyResponse(null);
            }}
            onRunBibVerify={() => void handleRunBibVerify()}
            onBibFilePicked={(file) => void state.handleBibFilePicked(file)}
            onMergeDiscoveredPaper={state.handleMergeDiscoveredPaper}
            onFetchPublicPdfAndRead={(item) =>
              void state.handleFetchPublicPdfAndRead(item)
            }
          />
        )}
      </div>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <WorkspaceModuleShell
      title="论文查阅"
      command="/lookup"
      icon="search"
      categoryLabel="文献与资料 · 论文查阅"
      chrome={chrome}
    >
      {content}
    </WorkspaceModuleShell>
  );
}
