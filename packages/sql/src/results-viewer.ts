import {
  normalizeSqlResultSets,
  serializeSqlResultToCsv,
  serializeSqlResultToJson,
  serializeSqlResultToMarkdown
} from './results-export';
import { ensureSqlStylesInjected } from './styles';
import { escapeSqlHtml } from './tokenizer';
import type {
  SqlExportAction,
  SqlExportFormat,
  SqlNormalizedResultSet,
  SqlResultsViewerInstance,
  SqlResultsViewerOptions,
  SqlRunnerResult
} from './types';

let viewerSeq = 0;

const RESULTS_STYLE_TAG_ID = 'codelab-sql-results-styles';

const SQL_RESULTS_CSS = `.cl-sql-results-panel{display:flex;flex-direction:column;gap:8px;color:var(--cl-fg,#f4f4f5);font-family:var(--cl-font-sans,system-ui,sans-serif)}
.cl-sql-verification{margin-bottom:2px}
.cl-sql-results-toolbar,.cl-sql-results-toolbar-left,.cl-sql-results-toolbar-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cl-sql-results-toolbar{justify-content:space-between}
.cl-sql-results-tabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:6px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg-panel,var(--cl-sql-gutter-bg,#141415))}
.cl-sql-results-tab{appearance:none;border:1px solid transparent;background:transparent;color:var(--cl-fg-muted,#a1a1aa);font:500 var(--cl-text-xs,.75rem)/1.3 var(--cl-font-sans,system-ui,sans-serif);padding:3px 9px;border-radius:4px;cursor:pointer;white-space:nowrap}
.cl-sql-results-tab:hover{color:var(--cl-fg,#f4f4f5);background:var(--cl-surface-hover,#1f1f22)}
.cl-sql-results-tab[aria-selected="true"]{background:var(--cl-surface,#18181a);border-color:var(--cl-border-strong,var(--cl-border,#3a3a3e));color:var(--cl-fg,#f4f4f5);font-weight:600}
.cl-sql-results-tab:focus-visible,.cl-sql-export-item:focus-visible{outline:2px solid var(--cl-focus-ring,var(--cl-accent,#f4f4f5));outline-offset:2px}
.cl-sql-results-meta,.cl-sql-results-note{font-size:var(--cl-text-xs,.75rem);color:var(--cl-fg-muted,#a1a1aa);font-variant-numeric:tabular-nums}
.cl-sql-results-note{padding:8px 2px}
.cl-sql-export-wrap{position:relative;display:inline-flex}
.cl-sql-export-trigger:disabled{opacity:.45;cursor:not-allowed}
.cl-sql-export-menu{position:fixed;top:0;left:0;z-index:10000;min-width:170px;padding:4px;border-radius:8px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg-elevated,var(--cl-sql-popup-bg,#18181a));color:var(--cl-fg,#f4f4f5);box-shadow:var(--cl-sql-popup-shadow,0 12px 32px rgba(0,0,0,.4));display:none;flex-direction:column;gap:2px}
.cl-sql-export-menu[data-open="true"]{display:flex}
.cl-sql-export-item{appearance:none;width:100%;text-align:left;border:0;background:transparent;color:var(--cl-fg,#f4f4f5);font:500 var(--cl-text-xs,.75rem)/1.35 var(--cl-font-sans,system-ui,sans-serif);padding:6px 10px;border-radius:5px;cursor:pointer;white-space:nowrap}
.cl-sql-export-item:hover,.cl-sql-export-item:focus-visible{background:var(--cl-surface-hover,var(--cl-sql-popup-hover,#28282b))}
.cl-sql-export-sep{height:1px;margin:3px 4px;background:var(--cl-border,#27272a)}
.cl-sql-results-panel .cl-sql-results-wrapper{overflow:auto;max-inline-size:100%;max-block-size:min(460px,65vh);container-type:inline-size;border:1px solid var(--cl-border,#27272a);border-radius:6px;background:var(--cl-bg-elevated,var(--cl-bg,#121213))}
.cl-sql-results-panel .cl-sql-results-table{width:100%;border-collapse:separate;border-spacing:0;font:12px/1.45 var(--cl-font-mono,ui-monospace,monospace);text-align:left}
.cl-sql-results-panel .cl-sql-results-caption{padding:6px 10px;text-align:left;font:11.5px/1.4 var(--cl-font-sans,system-ui,sans-serif);color:var(--cl-fg-muted,#a1a1aa);background:var(--cl-bg-panel,var(--cl-sql-gutter-bg,#161618));border-bottom:1px solid var(--cl-border,#27272a)}
.cl-sql-results-panel .cl-sql-results-table thead{position:sticky;inset-block-start:0;z-index:1}
.cl-sql-results-panel .cl-sql-results-table thead th{padding:7px 10px;background:var(--cl-bg-panel,var(--cl-sql-gutter-bg,#161618));color:var(--cl-fg-muted,#a1a1aa);font-weight:600;font-size:11px;border-bottom:1px solid var(--cl-border,#27272a);white-space:nowrap}
.cl-sql-results-panel .cl-sql-results-table tbody td{padding:6px 10px;border-bottom:1px solid var(--cl-border-subtle,var(--cl-border,#1f1f22));color:var(--cl-fg,#f4f4f5);white-space:nowrap}
.cl-sql-results-panel .cl-sql-results-table tbody tr:last-child td{border-bottom:none}
.cl-sql-null{opacity:.55;font-style:italic}
.cl-sql-empty-rows{color:var(--cl-fg-muted,#a1a1aa);font-style:italic}
.cl-sql-results-error{padding:8px 10px;border-radius:6px;border:1px solid var(--cl-sql-error-border,rgba(248,113,113,.32));background:var(--cl-sql-error-bg,rgba(239,68,68,.11));color:var(--cl-sql-error,#f87171);font:var(--cl-text-xs,.75rem)/1.45 var(--cl-font-mono,ui-monospace,monospace);white-space:pre-wrap}
.cl-sql-plan-section{margin-top:2px}
.cl-sql-plan-box{margin:4px 0 0;padding:8px 10px;border-radius:6px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg-panel,var(--cl-sql-gutter-bg,#141415));font:var(--cl-text-xs,.75rem)/1.45 var(--cl-font-mono,ui-monospace,monospace);overflow:auto;white-space:pre-wrap}
@container (width < 520px){.cl-sql-results-panel .cl-sql-results-table,.cl-sql-results-panel .cl-sql-results-caption,.cl-sql-results-panel .cl-sql-results-table tbody,.cl-sql-results-panel .cl-sql-results-table tr,.cl-sql-results-panel .cl-sql-results-table td{display:block}.cl-sql-results-panel .cl-sql-results-table thead{display:none}.cl-sql-results-panel .cl-sql-results-table tbody tr{margin:8px;border:1px solid var(--cl-border,#27272a);border-radius:6px}.cl-sql-results-panel .cl-sql-results-table tbody td{white-space:normal;word-break:break-word}.cl-sql-results-panel .cl-sql-results-table tbody td::before{content:attr(data-col-label) ': ';font-weight:600;color:var(--cl-fg-muted,#a1a1aa)}}`;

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
  let resultSets: SqlNormalizedResultSet[] = normalizeSqlResultSets(currentResult);
  let activeIndex = 0;
  let menuOpen = false;
  let destroyed = false;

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

  function render(): void {
    if (destroyed) return;
    menuOpen = false;

    if (!currentResult) {
      rootEl.innerHTML = `<div class="cl-sql-ResultsEmpty">${escapeSqlHtml(emptyMessage)}</div>`;
      return;
    }

    if (activeIndex >= resultSets.length) {
      activeIndex = Math.max(0, resultSets.length - 1);
    }

    const activeSet = resultSets[activeIndex] ?? null;
    const hasError = Boolean(currentResult.error);
    const canExport = Boolean(activeSet && activeSet.columns.length > 0 && !hasError);
    const topExecMs = resolveExecMs(currentResult);
    const activeExecMs =
      activeSet && typeof activeSet.execMs === 'number' ? activeSet.execMs : topExecMs;
    const durationSuffix =
      typeof activeExecMs === 'number' ? ` · ${activeExecMs.toFixed(1)} ms` : '';

    const verificationHtml = currentResult.verification
      ? `<div class="codelab-test-summary ${currentResult.verification.passed ? 'all-pass' : 'has-fail'} cl-sql-verification">` +
        `<div><strong>${currentResult.verification.passed ? '✓ Step Verification Passed' : '✖ Step Verification Failed'}</strong>` +
        `${currentResult.verification.message ? `<span class="cl-ui-meta-inline">${escapeSqlHtml(currentResult.verification.message)}</span>` : ''}` +
        `</div>` +
        `<span class="cl-ui-metric">${typeof topExecMs === 'number' ? `${topExecMs.toFixed(1)} ms` : ''}</span>` +
        `</div>`
      : '';

    const errHtml = hasError
      ? `<div role="alert" class="cl-ui-alert-error cl-sql-results-error">${escapeSqlHtml(formatErrorMessage(currentResult.error))}</div>`
      : '';

    const rowCount = activeSet ? activeSet.rowCount : 0;
    const rowSummary = `${rowCount} row${rowCount === 1 ? '' : 's'}${durationSuffix}`;
    const panelId = `${uid}-panel`;
    const menuId = `${uid}-export-menu`;
    const captionId = `${uid}-caption`;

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
      `<div class="cl-sql-export-wrap">` +
      `<button type="button" class="cl-sql-btn cl-sql-export-trigger" data-action="toggle-export" ` +
      `aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}" aria-label="Export results"` +
      `${canExport ? '' : ' disabled'}>Export ▾</button>` +
      `<div id="${menuId}" class="cl-sql-export-menu" role="menu" aria-label="Export query results" data-open="false" hidden>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="download-csv" tabindex="-1">Download CSV</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="download-json" tabindex="-1">Download JSON</button>` +
      `<div class="cl-sql-export-sep" role="separator"></div>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-csv" tabindex="-1">Copy as CSV</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-json" tabindex="-1">Copy as JSON</button>` +
      `<button type="button" role="menuitem" class="cl-sql-export-item" data-export-action="copy-markdown" tabindex="-1">Copy as Markdown</button>` +
      `</div>` +
      `</div>` +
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
    if (!activeSet || activeSet.columns.length === 0) return null;

    const suffix = resultSets.length > 1 ? `-${activeIndex + 1}` : '';
    let content = '';
    let format: SqlExportFormat = 'csv';
    let notification = '';

    switch (action) {
      case 'download-csv': {
        format = 'csv';
        content = serializeSqlResultToCsv(activeSet);
        const filename = `${filenamePrefix}${suffix}.csv`;
        const mime = 'text/csv;charset=utf-8';
        if (options.onDownload) {
          options.onDownload(content, filename, mime, 'csv', activeSet);
        } else {
          downloadFileDefault(content, filename, mime, docFactory);
        }
        notification = `Downloaded ${filename}`;
        break;
      }
      case 'download-json': {
        format = 'json';
        content = serializeSqlResultToJson(activeSet);
        const filename = `${filenamePrefix}${suffix}.json`;
        const mime = 'application/json;charset=utf-8';
        if (options.onDownload) {
          options.onDownload(content, filename, mime, 'json', activeSet);
        } else {
          downloadFileDefault(content, filename, mime, docFactory);
        }
        notification = `Downloaded ${filename}`;
        break;
      }
      case 'copy-csv': {
        format = 'csv';
        content = serializeSqlResultToCsv(activeSet);
        if (options.onCopy) {
          await options.onCopy(content, format, activeSet);
        } else {
          await copyTextDefault(content, docFactory);
        }
        notification = `Copied ${activeSet.label} as CSV`;
        break;
      }
      case 'copy-json': {
        format = 'json';
        content = serializeSqlResultToJson(activeSet);
        if (options.onCopy) {
          await options.onCopy(content, format, activeSet);
        } else {
          await copyTextDefault(content, docFactory);
        }
        notification = `Copied ${activeSet.label} as JSON`;
        break;
      }
      case 'copy-markdown': {
        format = 'markdown';
        content = serializeSqlResultToMarkdown(activeSet);
        if (options.onCopy) {
          await options.onCopy(content, format, activeSet);
        } else {
          await copyTextDefault(content, docFactory);
        }
        notification = `Copied ${activeSet.label} as Markdown`;
        break;
      }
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
      if (key === 'ArrowDown') {
        keyEv.preventDefault();
        const next = items[(idx + 1) % items.length];
        if (next && typeof next.focus === 'function') next.focus();
      } else if (key === 'ArrowUp') {
        keyEv.preventDefault();
        const prev = items[(idx - 1 + items.length) % items.length];
        if (prev && typeof prev.focus === 'function') prev.focus();
      } else if (key === 'Home') {
        keyEv.preventDefault();
        const first = items[0];
        if (first && typeof first.focus === 'function') first.focus();
      } else if (key === 'End') {
        keyEv.preventDefault();
        const last = items[items.length - 1];
        if (last && typeof last.focus === 'function') last.focus();
      } else if (key === 'Escape') {
        keyEv.preventDefault();
        setMenuOpen(false, 'trigger');
      } else if (key === 'Tab') {
        setMenuOpen(false);
      }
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

  rootEl.addEventListener('click', handleClick);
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
