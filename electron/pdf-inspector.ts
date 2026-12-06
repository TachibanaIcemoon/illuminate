import { getDocument, type PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface PDFInspection {
  pageCount: number;
  title?: string;
}

export async function inspectPDF(bytes: Uint8Array): Promise<PDFInspection> {
  const loadingTask = getDocument({
    // Buffer is a Uint8Array subclass, but PDF.js deliberately rejects Buffer.
    data: Uint8Array.from(bytes),
    stopAtErrors: true,
    useSystemFonts: true,
    useWorkerFetch: false,
    // pdfjs-dist 6 has no eval/new Function font path (isEvalSupported was removed).
  });
  let document: PDFDocumentProxy | undefined;
  try {
    document = await new Promise<PDFDocumentProxy>((resolve, reject) => {
      loadingTask.onPassword = () => reject(new Error("ENCRYPTED_PDF"));
      loadingTask.promise.then(resolve, reject);
    });
    if (!Number.isInteger(document.numPages) || document.numPages < 1) {
      throw new Error("EMPTY_PDF");
    }
    const metadata = await document.getMetadata();
    const info = metadata.info as Record<string, unknown> | null | undefined;
    const rawTitle = info?.Title;
    const title = typeof rawTitle === "string" ? rawTitle.trim() : undefined;
    return {
      pageCount: document.numPages,
      ...(title ? { title } : {}),
    };
  } finally {
    await document?.cleanup().catch(() => undefined);
    await loadingTask.destroy().catch(() => undefined);
  }
}
