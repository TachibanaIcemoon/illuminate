export const ILLUMINATE_PDF_JUMP_EVENT = "illuminate:pdf-jump-to-page" as const;
export const ILLUMINATE_PDF_SELECTION_ACTION_EVENT =
  "illuminate:pdf-selection-action" as const;
export const ILLUMINATE_OPEN_PAPER_AT_PAGE_EVENT =
  "illuminate:open-paper-at-page" as const;
export const ILLUMINATE_PAPER_LOOKUP_NAV_EVENT =
  "illuminate:paper-lookup-navigate" as const;

export interface PdfJumpToPageDetail {
  readonly paperId?: string;
  /** 1-based page number. */
  readonly pageNumber: number;
  /** Optional query string to highlight in PdfReader search layer upon landing. */
  readonly searchQuery?: string;
}

export type PdfSelectionLookupAction =
  | "quote-to-note"
  | "extract-protocol"
  | "ask-explain"
  | "ask-translate";

export interface PdfSelectionActionDetail {
  readonly paperId: string;
  /** 1-based page number where text was selected. */
  readonly pageNumber: number;
  readonly text: string;
  readonly action: PdfSelectionLookupAction;
}

export interface OpenPaperAtPageDetail {
  readonly paperId: string;
  /** 1-based page number to open in Preview PDF Reader. */
  readonly pageNumber: number;
  readonly searchQuery?: string;
  readonly folderId?: string;
}

export interface PaperLookupNavigateDetail {
  readonly tab?: "web-lookup" | "lookup" | "matrix" | "citations";
  readonly query?: string;
  readonly autoRun?: boolean;
  readonly requestToken?: number;
}

export function dispatchPdfJumpToPage(detail: PdfJumpToPageDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<PdfJumpToPageDetail>(ILLUMINATE_PDF_JUMP_EVENT, { detail }),
  );
}

export function dispatchPdfSelectionAction(
  detail: PdfSelectionActionDetail,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<PdfSelectionActionDetail>(
      ILLUMINATE_PDF_SELECTION_ACTION_EVENT,
      { detail },
    ),
  );
}

export function dispatchOpenPaperAtPage(detail: OpenPaperAtPageDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<OpenPaperAtPageDetail>(
      ILLUMINATE_OPEN_PAPER_AT_PAGE_EVENT,
      { detail },
    ),
  );
}

export function dispatchPaperLookupNavigate(
  detail: PaperLookupNavigateDetail,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<PaperLookupNavigateDetail>(
      ILLUMINATE_PAPER_LOOKUP_NAV_EVENT,
      {
        detail: {
          ...detail,
          requestToken: detail.requestToken ?? Date.now(),
        },
      },
    ),
  );
}
