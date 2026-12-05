import { APP_NAME } from "./brand.js";

// Read-only compatibility for documents and profiles saved before the rename.
export const LEGACY_DOCUMENT_BRAND = "TimStudy";

export function isApplicationBrand(value: string | undefined): boolean {
  return value === APP_NAME || value === LEGACY_DOCUMENT_BRAND;
}
