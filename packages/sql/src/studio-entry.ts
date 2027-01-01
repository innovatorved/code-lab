/**
 * Dedicated workbench SQL Studio entry point (`dist/chunks/sql-studio.js`).
 *
 * Bundled separately from `@innovatorved/code-lab/sql` so standalone SQL
 * playground embeds do not download workbench-only Schema Explorer, Query
 * History drawer, or studio CSS. Loaded lazily by `src/workbench.ts` via
 * `src/modular-kernel.ts` (`ensureSqlStudioPack`).
 */

import { SQL_EDITOR_CSS, SQL_STUDIO_CSS, SQL_STYLE_TAG_ID } from './styles';
import {
  MAX_SQL_HISTORY_ENTRIES,
  formatSqlIdentifier,
  buildQuickPreviewQuery,
  normalizeSqlSchema,
  introspectSqliteSchema,
  renderSqlSchemaTreeHtml,
  createSqlHistoryEntry,
  appendSqlHistoryEntry,
  serializeSqlHistoryForStorage,
  hydrateSqlHistoryFromStorage,
  renderSqlResultsDrawerHtml,
  handleSqlSchemaTreeKeydown,
  dispatchSqlStudioClick,
  dispatchSqlStudioAction
} from './studio';

export type {
  SqlRunMode,
  SqlHistoryEntry,
  SqlVerificationSnapshot,
  SqlResultSnapshot,
  SqlSchemaRenderOptions,
  SqlDrawerRenderOptions,
  SqliteDatabaseLike,
  SqliteDatabaseCtor,
  SqlStudioHost
} from './studio';

export function ensureSqlStudioStylesInjected(doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head) return;
  const existing =
    typeof targetDoc.getElementById === 'function'
      ? targetDoc.getElementById(SQL_STYLE_TAG_ID)
      : typeof targetDoc.head.querySelector === 'function'
        ? targetDoc.head.querySelector(`#${SQL_STYLE_TAG_ID}`)
        : null;
  if (existing) return;
  const combinedCss = [SQL_EDITOR_CSS.trim(), SQL_STUDIO_CSS.trim()].filter(Boolean).join('\n');
  if (!combinedCss) return;
  const styleEl = targetDoc.createElement('style');
  styleEl.id = SQL_STYLE_TAG_ID;
  styleEl.textContent = combinedCss;
  targetDoc.head.appendChild(styleEl);
}

export {
  MAX_SQL_HISTORY_ENTRIES,
  formatSqlIdentifier,
  buildQuickPreviewQuery,
  normalizeSqlSchema,
  introspectSqliteSchema,
  renderSqlSchemaTreeHtml,
  createSqlHistoryEntry,
  appendSqlHistoryEntry,
  serializeSqlHistoryForStorage,
  hydrateSqlHistoryFromStorage,
  renderSqlResultsDrawerHtml,
  handleSqlSchemaTreeKeydown,
  dispatchSqlStudioClick,
  dispatchSqlStudioAction,
  SQL_EDITOR_CSS,
  SQL_STUDIO_CSS
};

export default {
  MAX_SQL_HISTORY_ENTRIES,
  formatSqlIdentifier,
  buildQuickPreviewQuery,
  normalizeSqlSchema,
  introspectSqliteSchema,
  renderSqlSchemaTreeHtml,
  createSqlHistoryEntry,
  appendSqlHistoryEntry,
  serializeSqlHistoryForStorage,
  hydrateSqlHistoryFromStorage,
  renderSqlResultsDrawerHtml,
  handleSqlSchemaTreeKeydown,
  dispatchSqlStudioClick,
  dispatchSqlStudioAction,
  SQL_EDITOR_CSS,
  SQL_STUDIO_CSS,
  ensureSqlStudioStylesInjected
};
