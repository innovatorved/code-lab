import {
  normalizeSqlResultSets,
  serializeSqlResultToCsv,
  serializeSqlResultToJson,
  serializeSqlResultToMarkdown
} from './results-export';
import { ensureSqlStylesInjected } from './styles';
import { buildTableDmlBatch, resolveTableRowKey, validateCellValue } from './table-editor';
import { escapeSqlHtml } from './tokenizer';
import type {
  SqlColumnSchema,
  SqlExportAction,
  SqlExportFormat,
  SqlNormalizedResultSet,
  SqlResultsViewerInstance,
  SqlResultsViewerOptions,
  SqlRunnerResult,
  SqlTableEditorConfig,
  SqlTableQueryState,
  SqlTableRowKey
} from './types';

let viewerSeq = 0;

const RESULTS_STYLE_TAG_ID = 'codelab-sql-results-styles';

const SQL_RESULTS_CSS = `.cl-sql-results-panel{--r-fg:var(--cl-fg,#f4f4f5);--r-muted:var(--cl-fg-muted,#a1a1aa);--r-bd:var(--cl-border,#27272a);--r-panel:var(--cl-bg-panel,#161618);--r-bg:var(--cl-bg-elevated,#121213);--r-font:var(--cl-font-sans,system-ui,sans-serif);--r-mono:var(--cl-font-mono,ui-monospace,monospace);display:flex;flex-direction:column;gap:8px;color:var(--r-fg);font-family:var(--r-font)}
.cl-sql-verification{margin-bottom:2px}
.cl-sql-results-toolbar,.cl-sql-results-toolbar-left,.cl-sql-results-toolbar-right{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.cl-sql-results-toolbar{justify-content:space-between}
.cl-sql-results-tabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:6px;border:1px solid var(--r-bd);background:var(--r-panel)}
.cl-sql-results-tab{appearance:none;border:1px solid transparent;background:transparent;color:var(--r-muted);font:500 .75rem/1.3 var(--r-font);padding:3px 9px;border-radius:4px;cursor:pointer;white-space:nowrap}
.cl-sql-results-tab:hover{color:var(--r-fg);background:var(--cl-surface-hover,#1f1f22)}
.cl-sql-results-tab[aria-selected="true"]{background:var(--cl-surface,#18181a);border-color:var(--cl-border-strong,var(--r-bd));color:var(--r-fg);font-weight:600}
.cl-sql-results-tab:focus-visible,.cl-sql-export-item:focus-visible,.cl-sql-te-sort:focus-visible,.cl-sql-te-cell:focus-visible{outline:2px solid var(--cl-focus-ring,#f4f4f5);outline-offset:-2px}
.cl-sql-results-meta,.cl-sql-results-note{font-size:.75rem;color:var(--r-muted);font-variant-numeric:tabular-nums}
.cl-sql-results-note{padding:8px 2px}
.cl-sql-export-wrap{position:relative;display:inline-flex}
.cl-sql-export-trigger:disabled,.cl-sql-btn:disabled{opacity:.45;cursor:not-allowed}
.cl-sql-export-menu{position:fixed;top:0;left:0;z-index:10000;min-width:170px;padding:4px;border-radius:8px;border:1px solid var(--r-bd);background:var(--r-bg);color:var(--r-fg);box-shadow:0 12px 32px rgba(0,0,0,.4);display:none;flex-direction:column;gap:2px}
.cl-sql-export-menu[data-open="true"]{display:flex}
.cl-sql-export-item{appearance:none;width:100%;text-align:left;border:0;background:transparent;color:var(--r-fg);font:500 .75rem/1.35 var(--r-font);padding:6px 10px;border-radius:5px;cursor:pointer;white-space:nowrap}
.cl-sql-export-item:hover,.cl-sql-export-item:focus-visible{background:var(--cl-surface-hover,#28282b)}
.cl-sql-export-sep{height:1px;margin:3px 4px;background:var(--r-bd)}
.cl-sql-results-wrapper{overflow:auto;max-inline-size:100%;max-block-size:min(460px,65vh);container-type:inline-size;border:1px solid var(--r-bd);border-radius:6px;background:var(--r-bg)}
.cl-sql-results-table{width:100%;border-collapse:separate;border-spacing:0;font:12px/1.45 var(--r-mono);text-align:left}
.cl-sql-results-caption{padding:6px 10px;text-align:left;font:11.5px/1.4 var(--r-font);color:var(--r-muted);background:var(--r-panel);border-bottom:1px solid var(--r-bd)}
.cl-sql-results-table thead{position:sticky;inset-block-start:0;z-index:1}
.cl-sql-results-table thead th{padding:6px 8px;background:var(--r-panel);color:var(--r-muted);font-weight:600;font-size:11px;border-bottom:1px solid var(--r-bd);white-space:nowrap}
.cl-sql-results-table tbody td{padding:5px 8px;border-bottom:1px solid var(--cl-border-subtle,var(--r-bd));color:var(--r-fg);white-space:nowrap}
.cl-sql-results-table tbody tr:last-child td{border-bottom:none}
.cl-sql-null{opacity:.55;font-style:italic}
.cl-sql-empty-rows{color:var(--r-muted);font-style:italic}
.cl-sql-results-error{padding:8px 10px;border-radius:6px;border:1px solid rgba(248,113,113,.32);background:rgba(239,68,68,.11);color:var(--cl-sql-error,#f87171);font:.75rem/1.45 var(--r-mono);white-space:pre-wrap}
.cl-sql-plan-section{margin-top:2px}
.cl-sql-plan-box{margin:4px 0 0;padding:8px 10px;border-radius:6px;border:1px solid var(--r-bd);background:var(--r-panel);font:.75rem/1.45 var(--r-mono);overflow:auto;white-space:pre-wrap}
.cl-sql-te-banner{padding:7px 10px;border-radius:6px;border:1px solid rgba(251,191,36,.3);background:rgba(245,158,11,.11);color:#fbbf24;font-size:.75rem}
.cl-sql-te-sort{appearance:none;border:0;background:0;color:inherit;font:inherit;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:4px}
.cl-sql-te-filter-row th{padding:4px 6px!important;background:var(--r-bg)!important}
.cl-sql-te-filter,.cl-sql-cell-input{width:100%;min-width:64px;padding:2px 6px;border-radius:4px;border:1px solid var(--r-bd);background:var(--r-panel);color:var(--r-fg);font:11px var(--r-mono)}
.cl-sql-cell-input{border-color:var(--cl-accent,#f4f4f5);background:var(--r-bg);font-size:12px}
.cl-sql-te-cell{cursor:cell}
.cl-sql-cell-dirty{background:rgba(245,158,11,.14)!important;box-shadow:inset 2px 0 0 #fbbf24}
.cl-sql-cell-invalid{background:rgba(239,68,68,.16)!important;box-shadow:inset 2px 0 0 #f87171}
.cl-sql-row-inserted td{background:rgba(16,185,129,.1)}
.cl-sql-row-deleted td{background:rgba(239,68,68,.1);text-decoration:line-through;opacity:.7}
.cl-sql-cell-editor{display:inline-flex;align-items:center;gap:4px;min-width:110px}
.cl-sql-null-btn{padding:1px 5px;border-radius:4px;border:1px solid var(--r-bd);background:var(--cl-surface,#18181a);color:var(--r-muted);font:600 10px var(--r-mono);cursor:pointer}
.cl-sql-null-btn[aria-pressed="true"]{background:var(--cl-accent,#f4f4f5);color:var(--cl-accent-fg,#0f0f10)}
.cl-sql-badge--pk{padding:1px 4px;border-radius:3px;font:600 9.5px var(--r-mono);border:1px solid #fbbf24;color:#fbbf24}
.cl-sql-te-pager{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.75rem;color:var(--r-muted)}
@container (width < 520px){.cl-sql-results-panel:not(.is-table-editor) :is(.cl-sql-results-table,.cl-sql-results-caption,tbody,tr,td){display:block}.cl-sql-results-panel:not(.is-table-editor) thead{display:none}.cl-sql-results-panel:not(.is-table-editor) tbody tr{margin:8px;border:1px solid var(--r-bd);border-radius:6px}.cl-sql-results-panel:not(.is-table-editor) tbody td{white-space:normal;word-break:break-word}.cl-sql-results-panel:not(.is-table-editor) tbody td::before{content:attr(data-col-label) ': ';font-weight:600;color:var(--r-muted)}}`;

function ensureSqlResultsStylesInjected(doc?: Document): void {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head) return;
  const existing =
    typeof targetDoc.getElementById === 'function'
      ? targetDoc.getElementById(RESULTS_STYLE_TAG_ID)
      : typeof targetDoc.head.querySelector === 'function'
        ? targetDoc.head.querySelector(`#${RESULTS_STYLE_TAG_ID}`)
        : null;
  if (existing) return;
  const styleEl = targetDoc.createElement('style');
  styleEl.id = RESULTS_STYLE_TAG_ID;
  styleEl.textContent = SQL_RESULTS_CSS;
  targetDoc.head.appendChild(styleEl);
}

function resolveExecMs(result: SqlRunnerResult | null): number | undefined {
  if (!result) return undefined;
  if (typeof result.execMs === 'number' && Number.isFinite(result.execMs)) {
    return result.execMs;
  }
  const legacy = (result as { readonly durationMs?: unknown }).durationMs;
  if (typeof legacy === 'number' && Number.isFinite(legacy)) {
    return legacy;
  }
  return undefined;
}

function formatErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { readonly message?: unknown }).message;
    if (typeof msg === 'string' && msg.length > 0) return msg;
  }
  return String(error);
}

function formatCellHtml(value: unknown): string {
  if (value === null || value === undefined) {
    return '<span class="cl-sql-null">NULL</span>';
  }
  if (value instanceof Date) {
    return escapeSqlHtml(value.toISOString());
  }
  if (typeof value === 'object') {
    try {
      return escapeSqlHtml(JSON.stringify(value));
    } catch (err) {
      return escapeSqlHtml(err instanceof Error ? String(value) : String(value));
    }
  }
  return escapeSqlHtml(String(value));
}

function sanitizeColumnLabel(col: string): string {
  return String(col ?? '').replace(/[\r\n\f\u0000-\u001f]+/g, ' ');
}

function copyTextFallback(text: string, doc: Document): boolean {
  try {
    if (!doc || !doc.body) return false;
    const textarea = doc.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    if (textarea.style) {
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      textarea.style.opacity = '0';
    }
    doc.body.appendChild(textarea);
    if (typeof textarea.select === 'function') {
      textarea.select();
    }
    const ok = typeof doc.execCommand === 'function' ? Boolean(doc.execCommand('copy')) : false;
    if (textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    return ok;
  } catch (err) {
    return err instanceof Error ? false : false;
  }
}

async function copyTextDefault(text: string, doc: Document): Promise<void> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (err) {
      if (err !== undefined) {
        copyTextFallback(text, doc);
        return;
      }
    }
  }
  copyTextFallback(text, doc);
}

function downloadFileDefault(
  content: string,
  filename: string,
  mimeType: string,
  doc: Document
): void {
  if (
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    !doc
  ) {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  if (doc.body && typeof doc.body.appendChild === 'function') {
    doc.body.appendChild(anchor);
  }
  if (typeof anchor.click === 'function') {
    anchor.click();
  }
  if (anchor.parentNode) {
    anchor.parentNode.removeChild(anchor);
  }
  if (typeof setTimeout === 'function' && typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
}

function findClosest(el: EventTarget | null, attrName: string): HTMLElement | null {
  let node = el as HTMLElement | null;
  while (node && typeof node.getAttribute === 'function') {
    if (node.getAttribute(attrName) !== null) {
      return node;
    }
    node = node.parentNode as HTMLElement | null;
  }
  return null;
}

export function createSqlResultsViewer(
  containerEl: HTMLElement,
  options: SqlResultsViewerOptions = {}
): SqlResultsViewerInstance {
  if (!containerEl) {
    throw new Error('createSqlResultsViewer requires a valid container element');
  }

  const ownerDoc =
    containerEl.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined);
  ensureSqlStylesInjected(ownerDoc);
  ensureSqlResultsStylesInjected(ownerDoc);
  const docFactory = ownerDoc ?? document;

  const uid = options.idPrefix ? `${options.idPrefix}-sqlres` : `cl-sqlres-${++viewerSeq}`;
  const filenamePrefix = options.filenamePrefix || 'query-result';
  const emptyMessage = options.emptyMessage || 'Run a query to view results.';

  let currentResult: SqlRunnerResult | null = options.result ?? null;
  let tableEditor: SqlTableEditorConfig | null = options.tableEditor ?? null;
  let resultSets: SqlNormalizedResultSet[] = normalizeSqlResultSets(currentResult);
  let activeIndex = 0;
  let menuOpen = false;
  let destroyed = false;

  let teCellEdits = new Map<number, Map<string, unknown>>();
  let teInsertedRows: Array<{ id: number; values: Record<string, unknown> }> = [];
  let teNextInsertId = 1;
  let teDeletedRows = new Set<number>();
  let teSelectedRows = new Set<string>();
  let teValidationErrors = new Map<string, string>();
  let teEditingCell: {
    kind: 'e' | 'n';
    id: number;
    col: string;
    isNull: boolean;
    draft: string;
  } | null = null;
  let teIsSaving = false;
  let teCommitError: string | null = null;
  let teFilters: Record<string, string> = tableEditor?.filters ? { ...tableEditor.filters } : {};
  let teSort = tableEditor?.sort ?? null;
  let tePage = tableEditor?.page ?? 1;
  let tePageSize = tableEditor?.pageSize ?? 50;

  const resetTe = (): void => {
    teCellEdits = new Map();
    teInsertedRows = [];
    teDeletedRows = new Set();
    teSelectedRows = new Set();
    teValidationErrors = new Map();
    teEditingCell = null;
    teCommitError = null;
  };

  const getRowKey = (): SqlTableRowKey | null =>
    tableEditor
      ? (tableEditor.rowKey ?? resolveTableRowKey(tableEditor.table, tableEditor.dialect))
      : null;

  const parseCellKey = (key: string): { kind: 'e' | 'n'; id: number; col: string } | null => {
    const a = key.indexOf(':');
    const b = key.indexOf(':', a + 1);
    if (a < 0 || b < 0) return null;
    const id = Number(key.slice(a + 1, b));
    const col = key.slice(b + 1);
    return Number.isInteger(id) && col
      ? { kind: key.slice(0, a) === 'n' ? 'n' : 'e', id, col }
      : null;
  };

  const focusCell = (kind: 'e' | 'n', id: number, col: string): void => {
    const el = rootEl.querySelector(
      `[data-te-cell="${kind}:${id}:${col.replace(/"/g, '\\"')}"]`
    ) as HTMLElement | null;
    el?.focus?.();
  };

  const getOrigVal = (rowIdx: number, col: string): unknown => {
    const rs = resultSets[activeIndex];
    const ci = rs ? rs.columns.indexOf(col) : -1;
    return ci >= 0 && rs.rows[rowIdx] ? rs.rows[rowIdx][ci] : null;
  };

  const getCurVal = (kind: 'e' | 'n', id: number, col: string): unknown => {
    if (kind === 'n') return teInsertedRows.find((r) => r.id === id)?.values[col] ?? null;
    const m = teCellEdits.get(id);
    return m && m.has(col) ? m.get(col) : getOrigVal(id, col);
  };

  const stageVal = (kind: 'e' | 'n', id: number, col: string, raw: unknown): boolean => {
    const schema = tableEditor?.table.columns.find((c) => c.name === col) ?? {
      name: col,
      type: 'TEXT'
    };
    const k = `${kind}:${id}:${col}`;
    const res = validateCellValue(schema, raw, kind === 'n');
    if (!res.valid) teValidationErrors.set(k, res.error || `Invalid ${col}`);
    else teValidationErrors.delete(k);
    const v = res.valid ? res.value : raw;
    if (kind === 'n') {
      const ins = teInsertedRows.find((r) => r.id === id);
      if (ins) ins.values[col] = v;
    } else {
      const orig = getOrigVal(id, col);
      let m = teCellEdits.get(id);
      if (v === orig && res.valid) {
        if (m) {
          m.delete(col);
          if (!m.size) teCellEdits.delete(id);
        }
      } else {
        if (!m) teCellEdits.set(id, (m = new Map()));
        m.set(col, v);
      }
    }
    teCommitError = null;
    return res.valid;
  };

  const commitEdit = (refocus = false): void => {
    if (!teEditingCell) return;
    const { kind, id, col, isNull, draft } = teEditingCell;
    const inp = rootEl.querySelector('[data-te-input="1"]') as HTMLInputElement | null;
    const ok = stageVal(kind, id, col, isNull ? null : inp ? inp.value : draft);
    teEditingCell = null;
    render();
    if (!ok) announce(teValidationErrors.get(`${kind}:${id}:${col}`) || 'Validation error');
    if (refocus) focusCell(kind, id, col);
  };

  const startEdit = (kind: 'e' | 'n', id: number, col: string): void => {
    const rk = getRowKey();
    if (!rk?.editable || (kind === 'e' && teDeletedRows.has(id))) return;
    const v = getCurVal(kind, id, col);
    const isNull = v === null || v === undefined;
    teEditingCell = {
      kind,
      id,
      col,
      isNull,
      draft: isNull ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    };
    render();
    const inp = rootEl.querySelector('[data-te-input="1"]') as HTMLInputElement | null;
    inp?.focus?.();
    inp?.select?.();
  };

  const emitQuery = (next: Partial<SqlTableQueryState>): void => {
    if (!tableEditor?.onQuery) return;
    if (next.page !== undefined) tePage = next.page;
    if (next.pageSize !== undefined) tePageSize = next.pageSize;
    if (next.sort !== undefined) teSort = next.sort;
    if (next.filters !== undefined) teFilters = { ...next.filters };
    void tableEditor.onQuery({
      page: tePage,
      pageSize: tePageSize,
      sort: teSort,
      filters: { ...teFilters }
    });
  };

  const failTe = (msg: string, notify = false): void => {
    teIsSaving = false;
    teCommitError = msg;
    render();
    announce(msg);
    if (notify) options.onNotify?.(msg, 'error');
  };

  const saveChanges = async (): Promise<void> => {
    if (!tableEditor?.onCommit || teIsSaving) return;
    if (teEditingCell) commitEdit(false);
    const rk = getRowKey();
    if (!rk?.editable) return;
    for (const ins of teInsertedRows) {
      for (const c of tableEditor.table.columns) stageVal('n', ins.id, c.name, ins.values[c.name]);
    }
    if (teValidationErrors.size) {
      failTe(teValidationErrors.values().next().value || 'Fix validation errors before saving.');
      return;
    }
    const rs = resultSets[activeIndex];
    let batch;
    try {
      batch = buildTableDmlBatch({
        table: tableEditor.table,
        dialect: tableEditor.dialect,
        rowKey: rk,
        originalColumns: rs ? rs.columns : tableEditor.table.columns.map((c) => c.name),
        originalRows: rs ? rs.rows : [],
        cellEdits: teCellEdits,
        insertedRows: teInsertedRows.map((r) => r.values),
        deletedRowIndices: teDeletedRows
      });
    } catch (err) {
      failTe(formatErrorMessage(err));
      return;
    }
    if (!batch.statements.length) return;
    teIsSaving = true;
    teCommitError = null;
    render();
    try {
      const res = await tableEditor.onCommit(batch);
      if (!res?.ok) {
        failTe(res?.error || 'Failed to save changes.', true);
        return;
      }
      teIsSaving = false;
      const { inserts, updates, deletes } = batch.summary;
      const msg = `Saved ${tableEditor.table.name}: ${inserts} inserted, ${updates} updated, ${deletes} deleted`;
      resetTe();
      render();
      announce(msg);
      options.onNotify?.(msg, 'success');
    } catch (err) {
      failTe(formatErrorMessage(err), true);
    }
  };

  const rootEl = docFactory.createElement('div');
  rootEl.className = 'cl-sql-results-panel';
  containerEl.innerHTML = '';
  containerEl.appendChild(rootEl);

  function announce(message: string): void {
    const statusEl = rootEl.querySelector('[data-role="results-status"]');
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  function getMenuItems(): HTMLElement[] {
    return Array.from(rootEl.querySelectorAll('[role="menuitem"]')) as HTMLElement[];
  }

  function getTabButtons(): HTMLElement[] {
    return Array.from(rootEl.querySelectorAll('[role="tab"]')) as HTMLElement[];
  }

  function setMenuOpen(open: boolean, focusTarget?: 'first' | 'last' | 'trigger'): void {
    menuOpen = open;
    const trigger = rootEl.querySelector('[data-action="toggle-export"]') as HTMLElement | null;
    const menu = rootEl.querySelector('.cl-sql-export-menu') as HTMLElement | null;
    if (trigger) {
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (menu) {
      menu.setAttribute('data-open', open ? 'true' : 'false');
      if (open) {
        menu.removeAttribute('hidden');
        if (
          trigger &&
          typeof trigger.getBoundingClientRect === 'function' &&
          typeof window !== 'undefined' &&
          menu.style
        ) {
          const rect = trigger.getBoundingClientRect();
          const menuWidth = menu.offsetWidth || 176;
          const menuHeight = menu.offsetHeight || 168;
          const spaceBelow = window.innerHeight - rect.bottom - 8;
          const top =
            spaceBelow >= menuHeight ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4);
          const left = Math.max(
            8,
            Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
          );
          menu.style.top = `${Math.round(top)}px`;
          menu.style.left = `${Math.round(left)}px`;
        }
      } else {
        menu.setAttribute('hidden', '');
      }
    }
    if (open && (focusTarget === 'first' || focusTarget === 'last')) {
      const items = getMenuItems();
      const target = focusTarget === 'last' ? items[items.length - 1] : items[0];
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    } else if (!open && focusTarget === 'trigger') {
      if (trigger && typeof trigger.focus === 'function') {
        trigger.focus();
      }
    }
  }

  function renderExportMenuHtml(menuId: string, canExport: boolean): string {
    return (
      `<div class="cl-sql-export-wrap">` +
      `<button type="button" class="cl-sql-btn cl-sql-export-trigger" data-action="toggle-export" aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" aria-label="Export results"${canExport ? '' : ' disabled'}>Export ▾</button>` +
      `<div id="${menuId}" class="cl-sql-export-menu" role="menu" aria-label="Export query results" data-open="false" hidden>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="download-csv" tabindex="-1">Download CSV</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="download-json" tabindex="-1">Download JSON</button>` +
      `<div class="cl-sql-export-sep" role="separator"></div>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-csv" tabindex="-1">Copy as CSV</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-json" tabindex="-1">Copy as JSON</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-markdown" tabindex="-1">Copy as Markdown</button>` +
      `</div></div>`
    );
  }

  function renderTableEditorBody(
    activeSet: SqlNormalizedResultSet | null,
    captionId: string,
    rowSummary: string,
    menuId: string,
    canExport: boolean
  ): { toolbarHtml: string; bannerHtml: string; bodyHtml: string; pagerHtml: string } {
    const cfg = tableEditor!;
    const rk = getRowKey()!;
    const ed = rk.editable;
    const esc = escapeSqlHtml;
    let pending = teInsertedRows.length + teDeletedRows.size;
    for (const [r, m] of teCellEdits) if (!teDeletedRows.has(r)) pending += m.size;
    const firstErr = teValidationErrors.values().next().value || '';
    const cols: readonly SqlColumnSchema[] = cfg.table.columns.length
      ? cfg.table.columns
      : (activeSet?.columns || [])
          .filter((c) => !(rk.mode === 'rowid' && c === 'rowid'))
          .map((name) => ({ name, type: 'TEXT' }));
    const total = typeof cfg.totalRows === 'number' ? cfg.totalRows : activeSet?.rowCount || 0;
    const pages = Math.max(1, Math.ceil(total / Math.max(1, tePageSize)));
    const b = (act: string, txt: string, aria: string, cls = '', dis = false): string =>
      `<button type="button" class="cl-sql-btn${cls ? ` ${cls}` : ''}" data-te-action="${act}" aria-label="${esc(aria)}"${dis ? ' disabled' : ''}>${txt}</button>`;

    const toolbarHtml =
      `<div class="cl-sql-results-toolbar"><div class="cl-sql-results-toolbar-left">` +
      `<span class="cl-sql-dialect-pill">${esc(cfg.table.name)}</span>` +
      `<span class="cl-sql-results-meta">${esc(rowSummary)}</span>` +
      (pending
        ? `<span class="cl-sql-dialect-pill eco-pill--warning">${pending} pending</span>`
        : '') +
      `</div><div class="cl-sql-results-toolbar-right">` +
      (ed
        ? b('insert-row', '+ Insert Row', 'Insert Row') +
          b(
            'delete-selected',
            `Delete (${teSelectedRows.size})`,
            'Delete Selected Rows',
            '',
            !teSelectedRows.size
          ) +
          b(
            'save-changes',
            teIsSaving ? 'Saving...' : 'Save Changes',
            'Save Changes',
            'cl-sql-btn-primary',
            !pending || Boolean(firstErr) || teIsSaving
          ) +
          b('discard-changes', 'Discard', 'Discard Changes', '', !pending || teIsSaving)
        : '') +
      (cfg.onImport ? b('import-table', 'Import', `Import Data into ${cfg.table.name}`) : '') +
      renderExportMenuHtml(menuId, canExport) +
      (cfg.onExit ? b('exit-editor', 'Close', 'Exit Table Editor') : '') +
      `</div></div>`;

    const bannerHtml =
      (!ed
        ? `<div role="status" class="cl-sql-te-banner">Read-only mode: ${esc(rk.reason || 'A primary key is required for row updates.')}</div>`
        : '') +
      (teCommitError
        ? `<div role="alert" class="cl-sql-results-error">${esc(teCommitError)}</div>`
        : firstErr
          ? `<div role="alert" class="cl-sql-results-error">Validation error: ${esc(firstErr)}</div>`
          : '');

    const headCols =
      (ed ? `<th scope="col" style="width:28px" aria-label="Select row"></th>` : '') +
      cols
        .map((c) => {
          const s = teSort?.column === c.name ? teSort.direction : null;
          return `<th scope="col" aria-sort="${s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : 'none'}"><button type="button" class="cl-sql-te-sort" data-te-sort="${esc(c.name)}" aria-label="Sort by ${esc(c.name)}">${esc(c.name)}${c.pk || c.primaryKey ? ' <span class="cl-sql-badge cl-sql-badge--pk">PK</span>' : ''}${s === 'asc' ? ' ▲' : s === 'desc' ? ' ▼' : ''}</button></th>`;
        })
        .join('');

    const filterRow =
      `<tr class="cl-sql-te-filter-row">${ed ? '<th></th>' : ''}` +
      cols
        .map(
          (c) =>
            `<th><input type="search" class="cl-sql-te-filter" data-te-filter="${esc(c.name)}" value="${esc(teFilters[c.name] || '')}" placeholder="Filter..." aria-label="Filter ${esc(c.name)}"/></th>`
        )
        .join('') +
      `</tr>`;

    const renderRow = (kind: 'e' | 'n', id: number, rowCls: string, ariaLbl: string): string => {
      const sel = `${kind}:${id}`;
      const chk = ed
        ? `<td><input type="checkbox" data-te-select="${sel}" aria-label="${ariaLbl}"${teSelectedRows.has(sel) ? ' checked' : ''}/></td>`
        : '';
      const cells = cols
        .map((c) => {
          const ck = `${sel}:${c.name}`;
          const editing =
            teEditingCell?.kind === kind && teEditingCell.id === id && teEditingCell.col === c.name;
          const dirty = kind === 'n' || Boolean(teCellEdits.get(id)?.has(c.name));
          const err = teValidationErrors.get(ck);
          const cls = [
            ed && 'cl-sql-te-cell',
            dirty && 'cl-sql-cell-dirty',
            err && 'cl-sql-cell-invalid'
          ]
            .filter(Boolean)
            .join(' ');
          const errAttr = err ? ` aria-invalid="true" title="${esc(err)}"` : '';
          const base = `class="${cls}" data-col-label="${esc(sanitizeColumnLabel(c.name))}" data-te-cell="${esc(ck)}"${errAttr}`;
          if (editing && teEditingCell) {
            return `<td ${base}><div class="cl-sql-cell-editor"><input type="text" class="cl-sql-cell-input" data-te-input="1" value="${esc(teEditingCell.draft)}" placeholder="${teEditingCell.isNull ? 'NULL' : ''}" aria-label="Edit ${esc(c.name)}"/><button type="button" class="cl-sql-null-btn" data-te-action="toggle-null" aria-pressed="${teEditingCell.isNull}">NULL</button></div></td>`;
          }
          return `<td ${base}${ed ? ' tabindex="0"' : ''}>${formatCellHtml(getCurVal(kind, id, c.name))}</td>`;
        })
        .join('');
      return `<tr${rowCls ? ` class="${rowCls}"` : ''}>${chk}${cells}</tr>`;
    };

    const existing = activeSet?.rows || [];
    const rowsHtml =
      existing.length + teInsertedRows.length
        ? existing
            .map((_, i) =>
              renderRow(
                'e',
                i,
                teDeletedRows.has(i) ? 'cl-sql-row-deleted' : '',
                `Select row ${i + 1}`
              )
            )
            .join('') +
          teInsertedRows
            .map((ins) => renderRow('n', ins.id, 'cl-sql-row-inserted', `Select new row ${ins.id}`))
            .join('')
        : `<tr><td colspan="${cols.length + (ed ? 1 : 0)}" class="cl-sql-empty-rows">0 rows in table</td></tr>`;

    const bodyHtml =
      `<div tabindex="0" role="region" aria-labelledby="${captionId}" class="cl-sql-results-wrapper">` +
      `<table class="cl-sql-results-table"><caption id="${captionId}" class="cl-sql-results-caption">Table Editor: ${esc(cfg.table.name)} (${esc(rowSummary)})</caption>` +
      `<thead><tr>${headCols}</tr>${filterRow}</thead><tbody>${rowsHtml}</tbody></table></div>`;

    const pagerHtml =
      pages > 1 || tePage > 1
        ? `<div class="cl-sql-te-pager"><span>Page ${tePage} of ${pages} (${total} total row${total === 1 ? '' : 's'})</span><div class="cl-sql-results-toolbar-right">` +
          `<button type="button" class="cl-sql-btn" data-te-page="${tePage - 1}"${tePage <= 1 ? ' disabled' : ''}>Prev</button>` +
          `<button type="button" class="cl-sql-btn" data-te-page="${tePage + 1}"${tePage >= pages ? ' disabled' : ''}>Next</button></div></div>`
        : '';

    return { toolbarHtml, bannerHtml, bodyHtml, pagerHtml };
  }

  function render(): void {
    if (destroyed) return;
    menuOpen = false;
    rootEl.className = tableEditor
      ? 'cl-sql-results-panel is-table-editor'
      : 'cl-sql-results-panel';

    if (!currentResult && !tableEditor) {
      rootEl.innerHTML = `<div class="cl-sql-ResultsEmpty">${escapeSqlHtml(emptyMessage)}</div>`;
      return;
    }

    if (activeIndex >= resultSets.length) {
      activeIndex = Math.max(0, resultSets.length - 1);
    }

    const activeSet = resultSets[activeIndex] ?? null;
    const hasError = Boolean(currentResult && currentResult.error);
    const canExport = Boolean(activeSet && activeSet.columns.length > 0 && !hasError);
    const topExecMs = resolveExecMs(currentResult);
    const activeExecMs =
      activeSet && typeof activeSet.execMs === 'number' ? activeSet.execMs : topExecMs;
    const durationSuffix =
      typeof activeExecMs === 'number' ? ` · ${activeExecMs.toFixed(1)} ms` : '';

    const verificationHtml =
      currentResult && currentResult.verification
        ? `<div class="codelab-test-summary ${currentResult.verification.passed ? 'all-pass' : 'has-fail'} cl-sql-verification">` +
          `<div><strong>${currentResult.verification.passed ? '✓ Step Verification Passed' : '✖ Step Verification Failed'}</strong>` +
          `${currentResult.verification.message ? `<span class="cl-ui-meta-inline">${escapeSqlHtml(currentResult.verification.message)}</span>` : ''}` +
          `</div>` +
          `<span class="cl-ui-metric">${typeof topExecMs === 'number' ? `${topExecMs.toFixed(1)} ms` : ''}</span>` +
          `</div>`
        : '';

    const errHtml =
      hasError && currentResult
        ? `<div role="alert" class="cl-ui-alert-error cl-sql-results-error">${escapeSqlHtml(formatErrorMessage(currentResult.error))}</div>`
        : '';

    const rowCount = activeSet ? activeSet.rowCount : 0;
    const rowSummary = `${rowCount} row${rowCount === 1 ? '' : 's'}${durationSuffix}`;
    const panelId = `${uid}-panel`;
    const menuId = `${uid}-export-menu`;
    const captionId = `${uid}-caption`;

    if (tableEditor) {
      const te = renderTableEditorBody(activeSet, captionId, rowSummary, menuId, canExport);
      rootEl.innerHTML =
        `${errHtml}${te.toolbarHtml}${te.bannerHtml}` +
        `<div id="${panelId}">${te.bodyHtml}</div>` +
        `${te.pagerHtml}` +
        `<div class="cl-sql-sr-only" role="status" aria-live="polite" data-role="results-status"></div>`;
      return;
    }

    if (!currentResult) return;

    const tabsHtml =
      resultSets.length > 1
        ? `<div class="cl-sql-results-tabs" role="tablist" aria-label="Query result sets">` +
          resultSets
            .map((rs, idx) => {
              const selected = idx === activeIndex;
              return (
                `<button type="button" role="tab" id="${uid}-tab-${idx}" ` +
                `class="cl-sql-results-tab" data-result-index="${idx}" ` +
                `aria-selected="${selected ? 'true' : 'false'}" aria-controls="${panelId}" ` +
                `tabindex="${selected ? '0' : '-1'}">${escapeSqlHtml(rs.label)}</button>`
              );
            })
            .join('') +
          `</div>`
        : '';

    const toolbarHtml =
      `<div class="cl-sql-results-toolbar">` +
      `<div class="cl-sql-results-toolbar-left">` +
      tabsHtml +
      `<span class="cl-sql-results-meta">${escapeSqlHtml(rowSummary)}</span>` +
      `</div>` +
      `<div class="cl-sql-results-toolbar-right">` +
      renderExportMenuHtml(menuId, canExport) +
      `</div>` +
      `</div>`;

    let bodyHtml = '';
    if (activeSet && activeSet.columns.length > 0) {
      const cols = activeSet.columns;
      const rows = activeSet.rows;
      const captionPrefix = resultSets.length > 1 ? activeSet.label : 'Query Result';
      const rowsHtml =
        rows.length === 0
          ? `<tr><td colspan="${cols.length}" class="cl-sql-empty-rows">0 rows returned</td></tr>`
          : rows
              .map(
                (row) =>
                  `<tr>${cols
                    .map((col, idx) => {
                      const colLabel = sanitizeColumnLabel(col);
                      return `<td data-col-label="${escapeSqlHtml(colLabel)}">${formatCellHtml(row[idx])}</td>`;
                    })
                    .join('')}</tr>`
              )
              .join('');

      bodyHtml =
        `<div tabindex="0" role="region" aria-labelledby="${captionId}" class="cl-sql-results-wrapper">` +
        `<table class="cl-sql-results-table">` +
        `<caption id="${captionId}" class="cl-sql-results-caption">${escapeSqlHtml(captionPrefix)} (${escapeSqlHtml(rowSummary)})</caption>` +
        `<thead><tr>${cols.map((c) => `<th scope="col">${escapeSqlHtml(c)}</th>`).join('')}</tr></thead>` +
        `<tbody>${rowsHtml}</tbody>` +
        `</table>` +
        `</div>`;
    } else if (!hasError) {
      bodyHtml = `<div class="cl-ui-muted-note cl-sql-results-note">Statement executed (${escapeSqlHtml(rowSummary)}).</div>`;
    }

    const panelAttrs =
      resultSets.length > 1
        ? ` id="${panelId}" role="tabpanel" aria-labelledby="${uid}-tab-${activeIndex}"`
        : ` id="${panelId}"`;

    const planText =
      currentResult.plan !== undefined && currentResult.plan !== null
        ? typeof currentResult.plan === 'string'
          ? currentResult.plan
          : JSON.stringify(currentResult.plan, null, 2)
        : '';
    const planHtml = planText
      ? `<div class="cl-sql-plan-section">` +
        `<div class="cl-ui-section-label">Query Execution Plan</div>` +
        `<pre class="cl-ui-code-box cl-sql-plan-box">${escapeSqlHtml(planText)}</pre>` +
        `</div>`
      : '';

    rootEl.innerHTML =
      `${verificationHtml}${errHtml}${toolbarHtml}` +
      `<div${panelAttrs}>${bodyHtml}</div>` +
      `${planHtml}` +
      `<div class="cl-sql-sr-only" role="status" aria-live="polite" data-role="results-status"></div>`;
  }

  function selectResultSet(index: number, focusTab = false): void {
    if (resultSets.length === 0) return;
    const clamped = Math.max(0, Math.min(resultSets.length - 1, index));
    if (clamped === activeIndex && !focusTab) return;
    activeIndex = clamped;
    render();
    const selected = resultSets[activeIndex];
    if (selected) {
      announce(
        `Showing ${selected.label} (${selected.rowCount} row${selected.rowCount === 1 ? '' : 's'})`
      );
      options.onSelectResultSet?.(activeIndex, selected);
    }
    if (focusTab) {
      const tabs = getTabButtons();
      const activeTab = tabs[activeIndex];
      if (activeTab && typeof activeTab.focus === 'function') {
        activeTab.focus();
      }
    }
  }

  async function exportActive(action: SqlExportAction): Promise<string | null> {
    if (destroyed || !currentResult || currentResult.error) return null;
    const activeSet = resultSets[activeIndex];
    if (!activeSet || !activeSet.columns.length) return null;
    const suffix = resultSets.length > 1 ? `-${activeIndex + 1}` : '';
    const format: SqlExportFormat = action.endsWith('json')
      ? 'json'
      : action.endsWith('markdown')
        ? 'markdown'
        : 'csv';
    const content =
      format === 'json'
        ? serializeSqlResultToJson(activeSet)
        : format === 'markdown'
          ? serializeSqlResultToMarkdown(activeSet)
          : serializeSqlResultToCsv(activeSet);
    let notification: string;
    if (action.startsWith('download-')) {
      const dlFmt: 'csv' | 'json' = format === 'json' ? 'json' : 'csv';
      const filename = `${filenamePrefix}${suffix}.${dlFmt}`;
      const mime = dlFmt === 'json' ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8';
      if (options.onDownload) options.onDownload(content, filename, mime, dlFmt, activeSet);
      else downloadFileDefault(content, filename, mime, docFactory);
      notification = `Downloaded ${filename}`;
    } else {
      if (options.onCopy) await options.onCopy(content, format, activeSet);
      else await copyTextDefault(content, docFactory);
      notification = `Copied ${activeSet.label} as ${format === 'markdown' ? 'Markdown' : format.toUpperCase()}`;
    }
    announce(notification);
    options.onNotify?.(notification, 'success');
    return content;
  }

  const handleClick = (ev: Event): void => {
    if (destroyed) return;
    const tabBtn = findClosest(ev.target, 'data-result-index');
    if (tabBtn) {
      const idx = Number(tabBtn.getAttribute('data-result-index'));
      if (Number.isInteger(idx)) {
        selectResultSet(idx, false);
      }
      return;
    }

    const toggleBtn = findClosest(ev.target, 'data-action');
    if (toggleBtn && toggleBtn.getAttribute('data-action') === 'toggle-export') {
      if (toggleBtn.getAttribute('disabled') !== null) return;
      ev.stopPropagation();
      setMenuOpen(!menuOpen);
      return;
    }

    const exportBtn = findClosest(ev.target, 'data-export-action');
    if (exportBtn) {
      const action = exportBtn.getAttribute('data-export-action') as SqlExportAction | null;
      setMenuOpen(false, 'trigger');
      if (action) {
        void exportActive(action);
      }
      return;
    }

    if (!tableEditor) return;

    const teActionBtn = findClosest(ev.target, 'data-te-action');
    if (teActionBtn && teActionBtn.getAttribute('disabled') === null) {
      const act = teActionBtn.getAttribute('data-te-action');
      if (act === 'toggle-null' && teEditingCell) {
        teEditingCell.isNull = !teEditingCell.isNull;
        if (teEditingCell.isNull) teEditingCell.draft = '';
        commitEdit(true);
      } else if (act === 'insert-row') {
        if (teEditingCell) commitEdit(false);
        const id = teNextInsertId++;
        const values: Record<string, unknown> = {};
        for (const c of tableEditor.table.columns)
          values[c.name] = c.nullable === false && !(c.pk || c.primaryKey) ? '' : null;
        teInsertedRows.push({ id, values });
        const firstCol =
          tableEditor.table.columns.find((c) => !(c.pk || c.primaryKey)) ??
          tableEditor.table.columns[0];
        render();
        if (firstCol) startEdit('n', id, firstCol.name);
        announce('Inserted new staged row');
      } else if (act === 'delete-selected') {
        if (teEditingCell) commitEdit(false);
        for (const sel of teSelectedRows) {
          const n = Number(sel.slice(2));
          if (sel[0] === 'e') {
            if (teDeletedRows.has(n)) teDeletedRows.delete(n);
            else teDeletedRows.add(n);
          } else {
            teInsertedRows = teInsertedRows.filter((r) => r.id !== n);
          }
        }
        teSelectedRows.clear();
        render();
        announce('Updated staged row deletions');
      } else if (act === 'save-changes') {
        void saveChanges();
      } else if (act === 'discard-changes') {
        resetTe();
        render();
        announce('Discarded all staged changes');
      } else if (act === 'import-table') {
        tableEditor.onImport?.(tableEditor.table.name);
      } else if (act === 'exit-editor') {
        tableEditor.onExit?.();
      }
      return;
    }

    const sortBtn = findClosest(ev.target, 'data-te-sort');
    if (sortBtn) {
      const col = sortBtn.getAttribute('data-te-sort') || '';
      if (col) {
        const nextSort =
          teSort?.column !== col
            ? { column: col, direction: 'asc' as const }
            : teSort.direction === 'asc'
              ? { column: col, direction: 'desc' as const }
              : null;
        emitQuery({ sort: nextSort, page: 1 });
      }
      return;
    }

    const pageBtn = findClosest(ev.target, 'data-te-page');
    if (pageBtn && pageBtn.getAttribute('disabled') === null) {
      const p = Number(pageBtn.getAttribute('data-te-page'));
      if (Number.isInteger(p) && p >= 1) emitQuery({ page: p });
    }
  };

  const handleDblClick = (ev: Event): void => {
    if (destroyed || !tableEditor) return;
    const cell = findClosest(ev.target, 'data-te-cell');
    const parsed = cell ? parseCellKey(cell.getAttribute('data-te-cell') || '') : null;
    if (parsed) startEdit(parsed.kind, parsed.id, parsed.col);
  };

  const handleChange = (ev: Event): void => {
    if (destroyed || !tableEditor) return;
    const target = ev.target as HTMLInputElement | null;
    if (!target || typeof target.getAttribute !== 'function') return;
    const sel = target.getAttribute('data-te-select');
    if (sel) {
      if (target.checked) teSelectedRows.add(sel);
      else teSelectedRows.delete(sel);
      render();
      return;
    }
    const fCol = target.getAttribute('data-te-filter');
    if (fCol) {
      const next = { ...teFilters };
      const val = target.value.trim();
      if (val) next[fCol] = val;
      else delete next[fCol];
      emitQuery({ filters: next, page: 1 });
    }
  };

  const handleKeydown = (ev: Event): void => {
    if (destroyed) return;
    const keyEv = ev as KeyboardEvent;
    const key = keyEv.key;

    const tabBtn = findClosest(ev.target, 'data-result-index');
    if (tabBtn && resultSets.length > 1) {
      const idx = Number(tabBtn.getAttribute('data-result-index'));
      if (key === 'ArrowRight') {
        keyEv.preventDefault();
        selectResultSet((idx + 1) % resultSets.length, true);
      } else if (key === 'ArrowLeft') {
        keyEv.preventDefault();
        selectResultSet((idx - 1 + resultSets.length) % resultSets.length, true);
      } else if (key === 'Home') {
        keyEv.preventDefault();
        selectResultSet(0, true);
      } else if (key === 'End') {
        keyEv.preventDefault();
        selectResultSet(resultSets.length - 1, true);
      }
      return;
    }

    const toggleBtn = findClosest(ev.target, 'data-action');
    if (toggleBtn && toggleBtn.getAttribute('data-action') === 'toggle-export') {
      if (toggleBtn.getAttribute('disabled') !== null) return;
      if (key === 'ArrowDown' || key === 'Enter' || key === ' ') {
        keyEv.preventDefault();
        setMenuOpen(true, 'first');
      } else if (key === 'ArrowUp') {
        keyEv.preventDefault();
        setMenuOpen(true, 'last');
      } else if (key === 'Escape' && menuOpen) {
        keyEv.preventDefault();
        setMenuOpen(false, 'trigger');
      }
      return;
    }

    const menuItem = findClosest(ev.target, 'data-export-action');
    if (menuItem && menuOpen) {
      const items = getMenuItems();
      const idx = items.indexOf(menuItem);
      const nextIdx =
        key === 'ArrowDown'
          ? (idx + 1) % items.length
          : key === 'ArrowUp'
            ? (idx - 1 + items.length) % items.length
            : key === 'Home'
              ? 0
              : key === 'End'
                ? items.length - 1
                : -1;
      if (nextIdx >= 0) {
        keyEv.preventDefault();
        items[nextIdx]?.focus?.();
      } else if (key === 'Escape') {
        keyEv.preventDefault();
        setMenuOpen(false, 'trigger');
      } else if (key === 'Tab') {
        setMenuOpen(false);
      }
      return;
    }

    if (!tableEditor) return;
    const target = ev.target as HTMLElement | null;
    if (!target || typeof target.getAttribute !== 'function') return;
    if (target.getAttribute('data-te-input') === '1') {
      if (key === 'Enter') {
        keyEv.preventDefault();
        commitEdit(true);
      } else if (key === 'Escape') {
        keyEv.preventDefault();
        const prev = teEditingCell;
        teEditingCell = null;
        render();
        if (prev) focusCell(prev.kind, prev.id, prev.col);
      }
      return;
    }
    const fCol = target.getAttribute('data-te-filter');
    if (fCol && key === 'Enter') {
      keyEv.preventDefault();
      const next = { ...teFilters };
      const val = (target as HTMLInputElement).value.trim();
      if (val) next[fCol] = val;
      else delete next[fCol];
      emitQuery({ filters: next, page: 1 });
      return;
    }
    const cellKey = target.getAttribute('data-te-cell');
    if (cellKey && (key === 'Enter' || key === 'F2')) {
      keyEv.preventDefault();
      const parsed = parseCellKey(cellKey);
      if (parsed) startEdit(parsed.kind, parsed.id, parsed.col);
    }
  };

  const handleDocClick = (ev: Event): void => {
    if (destroyed || !menuOpen) return;
    const wrap = rootEl.querySelector('.cl-sql-export-wrap');
    const target = ev.target as Node | null;
    if (wrap && target && typeof wrap.contains === 'function' && wrap.contains(target)) {
      return;
    }
    setMenuOpen(false);
  };

  const handleInput = (ev: Event): void => {
    if (destroyed || !teEditingCell) return;
    const target = ev.target as HTMLInputElement | null;
    if (
      target &&
      typeof target.getAttribute === 'function' &&
      target.getAttribute('data-te-input') === '1'
    ) {
      teEditingCell.draft = target.value;
      if (teEditingCell.isNull) {
        teEditingCell.isNull = false;
        const nb = rootEl.querySelector('[data-te-action="toggle-null"]');
        nb?.setAttribute?.('aria-pressed', 'false');
      }
    }
  };

  rootEl.addEventListener('click', handleClick);
  rootEl.addEventListener('dblclick', handleDblClick);
  rootEl.addEventListener('change', handleChange);
  rootEl.addEventListener('input', handleInput);
  rootEl.addEventListener('keydown', handleKeydown);
  if (docFactory && typeof docFactory.addEventListener === 'function') {
    docFactory.addEventListener('click', handleDocClick);
  }

  render();

  return {
    setResult(result: SqlRunnerResult | null): void {
      if (destroyed) return;
      currentResult = result;
      resultSets = normalizeSqlResultSets(result);
      activeIndex = 0;
      if (tableEditor) resetTe();
      render();
    },
    setTableEditor(config: SqlTableEditorConfig | null): void {
      if (destroyed) return;
      tableEditor = config;
      teFilters = config?.filters ? { ...config.filters } : {};
      teSort = config?.sort ?? null;
      tePage = config?.page ?? 1;
      tePageSize = config?.pageSize ?? 50;
      resetTe();
      render();
    },
    getActiveIndex(): number {
      return activeIndex;
    },
    setActiveIndex(index: number): void {
      if (destroyed) return;
      selectResultSet(index, false);
    },
    getActiveResultSet(): SqlNormalizedResultSet | null {
      return resultSets[activeIndex] ?? null;
    },
    getResultSets(): readonly SqlNormalizedResultSet[] {
      return resultSets;
    },
    exportActive,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      rootEl.removeEventListener('click', handleClick);
      rootEl.removeEventListener('dblclick', handleDblClick);
      rootEl.removeEventListener('change', handleChange);
      rootEl.removeEventListener('input', handleInput);
      rootEl.removeEventListener('keydown', handleKeydown);
      if (docFactory && typeof docFactory.removeEventListener === 'function') {
        docFactory.removeEventListener('click', handleDocClick);
      }
      if (rootEl.parentNode) {
        rootEl.parentNode.removeChild(rootEl);
      }
    }
  };
}
