/**
 * Standalone lazy chunk for modal/tab UI dialog controllers (`SettingsDialogController`
 * and `KeybindingsEditorController`). Bundled to `dist/chunks/ui-dialogs.js` by
 * `tools/bundle.js` and loaded on demand by `src/workbench.ts`.
 */

import {
  SETTINGS_COMPONENT_CSS,
  SettingsDialogController
} from '../../packages/ui/src/settings-dialog';
import {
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
  SettingsScope,
  SettingsInlineMountOptions,
  SettingsOpenOptions,
  SettingsResetAllConfirmationInfo,
  SettingsDialogOptions
} from '../../packages/ui/src/settings-dialog';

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
  SETTINGS_COMPONENT_CSS,
  SettingsDialogController,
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
  SETTINGS_COMPONENT_CSS,
  SettingsDialogController,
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
