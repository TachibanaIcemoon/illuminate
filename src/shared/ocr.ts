export const ocrChannels = { recognize: "ocr:recognize", cancel: "ocr:cancel" } as const;
export const ocrLanguages = ["chi_sim+eng", "chi_sim", "eng"] as const;
export type OcrLanguage = typeof ocrLanguages[number];
export const maxOcrPages = 6;
export const maxOcrBytes = 64 * 1024 * 1024;

export interface OcrRequest {
  jobID: string;
  bytes: Uint8Array;
  kind: "pdf" | "image";
  language: OcrLanguage;
  from: number;
  to?: number;
}

export interface OcrResult {
  pageCount: number;
  pages: { page: number; text: string; confidence: number | null }[];
  truncated: boolean;
}

export interface OcrAPI {
  recognize(request: OcrRequest): Promise<OcrResult>;
  cancel(jobID: string): Promise<void>;
}
