import { escapeHtml } from '@code-lab/core';
import type { SqlDialect, SqlHistoryEntry, SqlResultSnapshot, SqlSchema } from '@code-lab/sql';
import { buildQuickPreviewQuery } from '@code-lab/sql';

export interface SqlDrawerRenderOptions {
  readonly instanceId: string;
  readonly dialect: SqlDialect;
  readonly subView: 'results' | 'history';
  readonly lastResult: SqlResultSnapshot | null;
  readonly history: readonly SqlHistoryEntry[];
  readonly snapshots: ReadonlyMap<string, SqlResultSnapshot>;
  readonly selectedHistoryId: string | null;
  readonly inspectedHistoryId: string | null;
  readonly historyFilter: string;
  readonly historyStatusFilter: 'all' | 'success' | 'error';
  readonly runQueryShortcut?: string;
}

export interface SqlStudioHost {
  sqlDialect: SqlDialect;
  sqlHistory: SqlHistoryEntry[];
  _sqlDrawerSubView: 'results' | 'history';
  _sqlHistoryStatusFilter: 'all' | 'success' | 'error';
  _selectedSqlHistoryId: string | null;
  _inspectedSqlHistoryId: string | null;
  _sqlResultSnapshots: Map<string, SqlResultSnapshot>;
  _sqlSchemaCollapsedTables: Set<string>;
  _sqlSchemaExplicit: boolean;
  _isNarrowLayout: boolean;
  _renderDrawerBody: () => void;
  _renderSqlSchemaSidebar: () => void;
  _closeMobileDrawers: () => void;
  _insertSqlIdentifierAtCursor: (id: string) => boolean;
  _getEffectiveSqlSchema: () => SqlSchema | null;
  _refreshIntrospectedSqlSchema: (opts?: { forceOverride?: boolean }) => SqlSchema | null;
  _restoreSqlFromHistory: (id: string | null) => boolean;
  _rerunSqlFromHistory: (id: string | null) => Promise<unknown>;
  _scheduleSaveState: () => void;
  runSql: (
    mode: string,
    payload: { sql: string; selectedSql: string; effectiveSql: string }
  ) => Promise<unknown>;
  openSqlTableEditor?: (tableName: string) => Promise<unknown> | void;
  openSqlImportWizard?: (tableName: string | null) => Promise<unknown> | void;
}

function formatHistoryTimestamp(ts: number): string {
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch (_err) {
    return '';
  }
}

function renderSqlResultBodyHtml(
  res: SqlResultSnapshot | null,
  opts: {
    instanceId: string;
    dialect: SqlDialect;
    runQueryShortcut?: string;
    inspectedEntry?: SqlHistoryEntry | null;
  }
): string {
  if (!res) {
    const shortcut = opts.runQueryShortcut
      ? ` (<strong>${escapeHtml(opts.runQueryShortcut)}</strong>)`
      : '';
    return `<div style="color:var(--cl-fg-muted);padding:16px;">Run Query${shortcut} to preview results, or click <strong>Explain Plan</strong> to inspect index usage (${opts.dialect === 'sqlite' ? 'SQLite 3' : 'PostgreSQL 18'}).</div>`;
  }
  const inspectedBanner = opts.inspectedEntry
    ? `<div class="cl-sql-history-banner" role="status"><span>Viewing snapshot from <strong>${escapeHtml(formatHistoryTimestamp(opts.inspectedEntry.timestamp))}</strong> (${escapeHtml(opts.inspectedEntry.mode.toUpperCase())})</span><button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-view-latest">Back to Latest</button></div>`
    : '';
  return `<div style="padding:10px;">${inspectedBanner}</div>`;
}

function renderSqlHistoryToolbarHtml(opts: SqlDrawerRenderOptions): string {
  const statusFilter = opts.historyStatusFilter || 'all';
  return `<div class="cl-sql-history-toolbar"><input type="search" id="cl-sql-history-filter" class="codelab-sidebar-input cl-sql-history-filter-input" placeholder="Filter query history..." value="${escapeHtml(opts.historyFilter || '')}" aria-label="Filter query history" autocomplete="off" spellcheck="false" /><div class="cl-sql-history-status-filters" role="group" aria-label="Filter by status"><button type="button" class="cl-sql-subtab-chip ${statusFilter === 'all' ? 'active' : ''}" data-cl-sql-history-status="all" aria-pressed="${statusFilter === 'all'}">All</button><button type="button" class="cl-sql-subtab-chip ${statusFilter === 'success' ? 'active' : ''}" data-cl-sql-history-status="success" aria-pressed="${statusFilter === 'success'}">OK</button><button type="button" class="cl-sql-subtab-chip ${statusFilter === 'error' ? 'active' : ''}" data-cl-sql-history-status="error" aria-pressed="${statusFilter === 'error'}">Errors</button></div>${opts.history.length > 0 ? `<button type="button" class="codelab-btn codelab-btn--subtle cl-sql-history-clear-btn" data-cl-action="sql-history-clear" title="Clear query history" aria-label="Clear query history">Clear</button>` : ''}</div>`;
}

function renderSqlHistorySubViewHtml(opts: SqlDrawerRenderOptions): string {
  const filterQuery = String(opts.historyFilter || '')
    .trim()
    .toLowerCase();
  const statusFilter = opts.historyStatusFilter || 'all';
  const filtered = opts.history.filter((entry) => {
    if (statusFilter === 'error' && !entry.error) return false;
    if (statusFilter === 'success' && entry.error) return false;
    if (!filterQuery) return true;
    return (
      entry.sql.toLowerCase().includes(filterQuery) ||
      entry.dialect.toLowerCase().includes(filterQuery) ||
      entry.mode.toLowerCase().includes(filterQuery) ||
      (entry.error ? entry.error.toLowerCase().includes(filterQuery) : false)
    );
  });

  const selectedEntry =
    filtered.find((e) => e.id === opts.selectedHistoryId) || filtered[0] || null;

  if (opts.history.length === 0) {
    return `<div class="cl-sql-history-panel"><div class="codelab-sidebar-empty" role="status">No SQL queries executed yet. Run a query to record execution timing, row counts, and errors here.</div></div>`;
  }
  if (filtered.length === 0) {
    return `<div class="cl-sql-history-panel"><div class="codelab-sidebar-empty" role="status">No history entries match the current filter.</div></div>`;
  }

  const listHtml = filtered
    .map((entry) => {
      const isSelected = Boolean(selectedEntry && selectedEntry.id === entry.id);
      const snippet = entry.sql.replace(/\s+/g, ' ').slice(0, 120);
      const statusBadge = entry.error
        ? '<span class="cl-sql-history-status cl-sql-history-status--error">Error</span>'
        : `<span class="cl-sql-history-status cl-sql-history-status--ok">${entry.rowCount} row${entry.rowCount === 1 ? '' : 's'}</span>`;
      const modeBadge =
        entry.mode !== 'run'
          ? `<span class="cl-sql-badge cl-sql-badge--mode">${escapeHtml(entry.mode.toUpperCase())}</span>`
          : '';
      return `<button type="button" class="cl-sql-history-item ${isSelected ? 'active' : ''} ${entry.error ? 'has-error' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-cl-sql-history-select="${escapeHtml(entry.id)}"><span class="cl-sql-history-item__sql">${escapeHtml(snippet)}</span><span class="cl-sql-history-item__meta">${modeBadge}${statusBadge}<span class="cl-sql-history-metric">${entry.durationMs.toFixed(1)} ms</span><span class="cl-sql-history-time">${escapeHtml(formatHistoryTimestamp(entry.timestamp))}</span></span></button>`;
    })
    .join('');

  const hasSnapshot = Boolean(selectedEntry && opts.snapshots.has(selectedEntry.id));
  const detailHtml = selectedEntry
    ? `<div class="cl-sql-history-detail" aria-label="Selected query details"><div class="cl-sql-history-detail__header"><div class="cl-sql-history-detail__meta"><span class="cl-sql-badge cl-sql-badge--mode">${escapeHtml(selectedEntry.dialect.toUpperCase())}</span><span class="cl-sql-badge cl-sql-badge--mode">${escapeHtml(selectedEntry.mode.toUpperCase())}</span><span>${selectedEntry.durationMs.toFixed(1)} ms</span><span>${selectedEntry.error ? 'Failed' : `${selectedEntry.rowCount} row${selectedEntry.rowCount === 1 ? '' : 's'}`}</span><span>${escapeHtml(formatHistoryTimestamp(selectedEntry.timestamp))}</span></div><div class="cl-sql-history-detail__actions"><button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-restore" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="Load this SQL into the active editor">Restore to Editor</button><button type="button" class="codelab-btn codelab-btn--primary" data-cl-action="sql-history-rerun" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="Re-run this query immediately">Re-run</button>${hasSnapshot ? `<button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-inspect" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="View cached result snapshot from this session">View Result</button>` : ''}</div></div>${selectedEntry.error ? `<div role="alert" class="cl-ui-alert-error cl-sql-history-detail__error">${escapeHtml(selectedEntry.error)}</div>` : ''}<pre class="cl-ui-code-box cl-sql-history-detail__sql">${escapeHtml(selectedEntry.sql)}</pre></div>`
    : '';

  return `<div class="cl-sql-history-panel"><div class="cl-sql-history-split"><div class="cl-sql-history-list" role="listbox" aria-label="Executed SQL queries">${listHtml}</div>${detailHtml}</div></div>`;
}

export function renderSqlResultsDrawerHtml(opts: SqlDrawerRenderOptions): string {
  const subView = opts.subView === 'history' ? 'history' : 'results';
  const count = opts.history.length;
  const inspectedEntry = opts.inspectedHistoryId
    ? opts.history.find((e) => e.id === opts.inspectedHistoryId) || null
    : null;
  const activeResult =
    inspectedEntry && opts.snapshots.has(inspectedEntry.id)
      ? opts.snapshots.get(inspectedEntry.id) || opts.lastResult
      : opts.lastResult;

  const headerHtml = `<div class="cl-sql-drawer-subbar"><div class="cl-sql-drawer-subtabs" role="tablist" aria-label="SQL Results View"><button type="button" role="tab" id="cl-sql-subtab-results-${escapeHtml(opts.instanceId)}" class="cl-sql-drawer-subtab ${subView === 'results' ? 'active' : ''}" aria-selected="${subView === 'results' ? 'true' : 'false'}" data-cl-sql-subview="results">Results</button><button type="button" role="tab" id="cl-sql-subtab-history-${escapeHtml(opts.instanceId)}" class="cl-sql-drawer-subtab ${subView === 'history' ? 'active' : ''}" aria-selected="${subView === 'history' ? 'true' : 'false'}" data-cl-sql-subview="history">History <span class="cl-sql-drawer-subtab__count" id="cl-sql-history-count">${count}</span></button></div>${subView === 'history' ? renderSqlHistoryToolbarHtml(opts) : ''}</div>`;

  const bodyHtml =
    subView === 'history'
      ? renderSqlHistorySubViewHtml(opts)
      : renderSqlResultBodyHtml(activeResult, {
          instanceId: opts.instanceId,
          dialect: opts.dialect,
          runQueryShortcut: opts.runQueryShortcut,
          inspectedEntry:
            inspectedEntry && opts.snapshots.has(inspectedEntry.id) ? inspectedEntry : null
        });

  return `<div class="cl-sql-drawer-root">${headerHtml}<div class="cl-sql-drawer-content" role="tabpanel">${bodyHtml}</div></div>`;
}

export function dispatchSqlStudioClick(
  host: SqlStudioHost,
  el: HTMLElement,
  stopProp: () => void
): boolean {
  const d = el.dataset;
  if (d.clSqlSubview) {
    host._sqlDrawerSubView = d.clSqlSubview === 'history' ? 'history' : 'results';
    host._renderDrawerBody();
    return true;
  }
  if (d.clSqlHistoryStatus) {
    const s = d.clSqlHistoryStatus;
    host._sqlHistoryStatusFilter = s === 'success' || s === 'error' ? s : 'all';
    host._renderDrawerBody();
    return true;
  }
  if (d.clSqlHistorySelect) {
    host._selectedSqlHistoryId = d.clSqlHistorySelect || null;
    host._renderDrawerBody();
    return true;
  }
  if (d.clSqlEditTable) {
    stopProp();
    void host.openSqlTableEditor?.(d.clSqlEditTable);
    if (host._isNarrowLayout) host._closeMobileDrawers();
    return true;
  }
  if (d.clSqlImportTable) {
    stopProp();
    void host.openSqlImportWizard?.(d.clSqlImportTable);
    if (host._isNarrowLayout) host._closeMobileDrawers();
    return true;
  }
  if (d.clSqlPreviewTable) {
    stopProp();
    const q = buildQuickPreviewQuery(d.clSqlPreviewTable, host.sqlDialect);
    if (q) void host.runSql('run', { sql: q, selectedSql: '', effectiveSql: q });
    if (host._isNarrowLayout) host._closeMobileDrawers();
    return true;
  }
  if (d.clSqlInsert) {
    stopProp();
    host._insertSqlIdentifierAtCursor(d.clSqlInsert);
    if (host._isNarrowLayout) host._closeMobileDrawers();
    return true;
  }
  if (d.clSqlToggleTable) {
    const t = d.clSqlToggleTable;
    if (host._sqlSchemaCollapsedTables.has(t)) host._sqlSchemaCollapsedTables.delete(t);
    else host._sqlSchemaCollapsedTables.add(t);
    host._renderSqlSchemaSidebar();
    return true;
  }
  return false;
}

export function dispatchSqlStudioAction(
  host: SqlStudioHost,
  action: string,
  histId: string | null
): boolean {
  if (action === 'sql-import-data') {
    void host.openSqlImportWizard?.(null);
    return true;
  }
  if (action === 'sql-schema-refresh') {
    host._refreshIntrospectedSqlSchema({ forceOverride: !host._sqlSchemaExplicit });
    return true;
  }
  if (action === 'sql-schema-toggle-collapse') {
    const tables = host._getEffectiveSqlSchema()?.tables || [];
    if (tables.length > 0 && tables.every((t) => host._sqlSchemaCollapsedTables.has(t.name))) {
      host._sqlSchemaCollapsedTables.clear();
    } else {
      tables.forEach((t) => host._sqlSchemaCollapsedTables.add(t.name));
    }
    host._renderSqlSchemaSidebar();
    return true;
  }
  if (action === 'sql-history-restore') {
    host._restoreSqlFromHistory(histId);
    return true;
  }
  if (action === 'sql-history-rerun') {
    void host._rerunSqlFromHistory(histId);
    return true;
  }
  if (action === 'sql-history-inspect' && histId && host._sqlResultSnapshots?.has(histId)) {
    host._inspectedSqlHistoryId = histId;
    host._sqlDrawerSubView = 'results';
    host._renderDrawerBody();
    return true;
  }
  if (action === 'sql-history-view-latest') {
    host._inspectedSqlHistoryId = null;
    host._sqlDrawerSubView = 'results';
    host._renderDrawerBody();
    return true;
  }
  if (action === 'sql-history-clear') {
    host.sqlHistory = [];
    host._sqlResultSnapshots?.clear();
    host._selectedSqlHistoryId = null;
    host._inspectedSqlHistoryId = null;
    host._scheduleSaveState();
    host._renderDrawerBody();
    return true;
  }
  return false;
}
