/**
 * Complete 128-Engine Verified Sample Preset Atlas (`8 domains × 16 engines = 128`).
 *
 * Guarantees every single engine in `SCIENTIFIC_ENGINE_CATALOG` has a domain-authentic,
 * ready-to-run default sample argument tuple and Chinese parameter hints so users and
 * AI tools never encounter empty `[]` placeholders.
 */

import {
  CHEMINFO_AND_CHEMOMETRICS_PRESETS,
  type EnginePresetSpec,
} from "./cheminfoAndChemometricsPresets.js";
import { KINETICS_AND_ELECTRO_PRESETS } from "./kineticsAndElectroPresets.js";
import { LITERATURE_AND_BIO_PRESETS } from "./literatureAndBioPresets.js";
import { SPECTROSCOPY_AND_MATERIALS_PRESETS } from "./spectroscopyAndMaterialsPresets.js";

export type { EnginePresetSpec };

export const ALL_SCIENTIFIC_ENGINE_PRESETS: readonly EnginePresetSpec[] = [
  ...LITERATURE_AND_BIO_PRESETS,
  ...KINETICS_AND_ELECTRO_PRESETS,
  ...SPECTROSCOPY_AND_MATERIALS_PRESETS,
  ...CHEMINFO_AND_CHEMOMETRICS_PRESETS,
];

const PRESET_BY_ENGINE_ID = new Map<string, EnginePresetSpec>();
for (const spec of ALL_SCIENTIFIC_ENGINE_PRESETS) {
  PRESET_BY_ENGINE_ID.set(spec.engineId.toLowerCase(), spec);
  PRESET_BY_ENGINE_ID.set(`${spec.domain}/${spec.engineId}`.toLowerCase(), spec);
}

export function getPresetForEngine(engineId: string): EnginePresetSpec | undefined {
  return PRESET_BY_ENGINE_ID.get(engineId.trim().toLowerCase());
}
