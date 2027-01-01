/**
 * Standalone lazy chunk for `KeybindingsEditorController`, keybindings helpers,
 * and its lazy-injected styles. Bundled to `dist/chunks/keybindings-editor.js`
 * by `tools/bundle.js` and loaded on demand by `src/workbench.ts`.
 */

import {
  KEYBINDINGS_COMPONENT_CSS,
  ensureKeybindingsStylesInjected,
  isLoneModifierKey,
  formatPortableChord,
  parseKeybindingsJsonc,
  serializeKeybindingsJsonc,
  doWhenClausesOverlap,
  findKeybindingConflicts,
  buildKeybindingRows,
  filterKeybindingRows,
  applyKeybindingRebind,
  applyKeybindingUnbind,
  applyKeybindingReset,
  KeybindingsEditorController
} from '../../packages/ui/src/keybindings-editor';

export type {
  KeybindingRowSource,
  KeybindingRow,
  KeybindingConflict,
  ParsedKeybindingsFile,
  KeybindingsEditorOptions
} from '../../packages/ui/src/keybindings-editor';

import {
  MAX_SQL_IMPORT_BYTES,
  DEFAULT_SQL_IMPORT_BATCH_SIZE,
  detectCsvDelimiter,
  parseCsvData,
  parseJsonData,
  inferSqlColumnTypes,
  buildCreateTableSql,
  coerceImportValue,
  buildImportInsertBatches,
  SqlImportWizardController
} from '../../packages/ui/src/sql-import-wizard';

export type {
  SqlImportFormat,
  SqlCsvDelimiter,
  SqlParsedImportData,
  SqlInferredColumn,
  SqlImportColumnMapping,
  SqlImportBatchChunk,
  SqlImportExecutionPlan,
  SqlImportExecutionResult,
  SqlImportWizardOptions
} from '../../packages/ui/src/sql-import-wizard';

export {
  KEYBINDINGS_COMPONENT_CSS,
  ensureKeybindingsStylesInjected,
  isLoneModifierKey,
  formatPortableChord,
  parseKeybindingsJsonc,
  serializeKeybindingsJsonc,
  doWhenClausesOverlap,
  findKeybindingConflicts,
  buildKeybindingRows,
  filterKeybindingRows,
  applyKeybindingRebind,
  applyKeybindingUnbind,
  applyKeybindingReset,
  KeybindingsEditorController,
  MAX_SQL_IMPORT_BYTES,
  DEFAULT_SQL_IMPORT_BATCH_SIZE,
  detectCsvDelimiter,
  parseCsvData,
  parseJsonData,
  inferSqlColumnTypes,
  buildCreateTableSql,
  coerceImportValue,
  buildImportInsertBatches,
  SqlImportWizardController
};

export default {
  KEYBINDINGS_COMPONENT_CSS,
  ensureKeybindingsStylesInjected,
  isLoneModifierKey,
  formatPortableChord,
  parseKeybindingsJsonc,
  serializeKeybindingsJsonc,
  doWhenClausesOverlap,
  findKeybindingConflicts,
  buildKeybindingRows,
  filterKeybindingRows,
  applyKeybindingRebind,
  applyKeybindingUnbind,
  applyKeybindingReset,
  KeybindingsEditorController,
  MAX_SQL_IMPORT_BYTES,
  DEFAULT_SQL_IMPORT_BATCH_SIZE,
  detectCsvDelimiter,
  parseCsvData,
  parseJsonData,
  inferSqlColumnTypes,
  buildCreateTableSql,
  coerceImportValue,
  buildImportInsertBatches,
  SqlImportWizardController
};
