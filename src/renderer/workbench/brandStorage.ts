import { APP_NAME } from "../../shared/brand";
import { LEGACY_DOCUMENT_BRAND } from "../../shared/legacy-format";

function legacyName(name: string) {
  return LEGACY_DOCUMENT_BRAND.toLowerCase() + name.slice(APP_NAME.length);
}

export function readBrandedStorage(storage: Storage, name: string): string | null {
  const value = storage.getItem(name);
  if (value !== null) return value;
  const saved = storage.getItem(legacyName(name));
  if (saved !== null) {
    try { storage.setItem(name, saved); } catch { /* Keep using the saved value if storage is full. */ }
  }
  return saved;
}

export function clearBrandedStorage(storage: Storage, name: string): void {
  storage.removeItem(name);
  storage.removeItem(legacyName(name));
}

export async function brandedDatabaseName(factory: IDBFactory, name: string): Promise<string> {
  if (typeof factory.databases !== "function" || !name.startsWith(APP_NAME + "-")) return name;
  const legacy = legacyName(name);
  const databases = await factory.databases().catch(() => []);
  if (databases.some((database) => database.name === name)) return name;
  // Keep existing databases in place so older releases and imported records keep working.
  return databases.some((database) => database.name === legacy) ? legacy : name;
}
