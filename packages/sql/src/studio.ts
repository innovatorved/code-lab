/**
 * @innovatorved/code-lab — SQL Schema Explorer & Query History Helpers
 *
 * Pure, strict TypeScript helpers for:
 *  - Live SQLite introspection of `schema.sql` / `seed.sql`
 *  - Searchable Schema Explorer sidebar tree rendering (ARIA tree/treeitem)
 *  - Bounded SQL query history (max 50 entries) with lightweight persistence
 *    (excluding full result row arrays) and in-memory result snapshots
 *  - Query Results & History bottom drawer rendering
 */

import type {
  SqlDialect,
  SqlSchema,
  SqlTableSchema,
  SqlColumnSchema,
  SqlIndexSchema
} from './types';

export const MAX_SQL_HISTORY_ENTRIES = 50;
const MAX_PERSISTED_SQL_LENGTH = 16384;
const MAX_PERSISTED_ERROR_LENGTH = 1024;

export type SqlRunMode = 'run' | 'explain' | 'verify';

export interface SqlHistoryEntry {
  readonly id: string;
  readonly sql: string;
  readonly dialect: SqlDialect;
  readonly mode: SqlRunMode;
  readonly timestamp: number;
  readonly durationMs: number;
  readonly rowCount: number;
  readonly error: string | null;
}

export interface SqlVerificationSnapshot {
  readonly passed: boolean;
  readonly message?: string;
}

export interface SqlResultSnapshot {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
  readonly rowCount: number;
  readonly execMs: number;
  readonly durationMs: number;
  readonly plan?: string;
  readonly verification?: SqlVerificationSnapshot;
  readonly error: string | null;
}

export interface SqlSchemaRenderOptions {
  readonly query?: string;
  readonly collapsedTables?: ReadonlySet<string>;
  readonly sourceLabel?: string;
}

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
  readonly icons?: {
    readonly database?: string;
    readonly clock?: string;
    readonly play?: string;
    readonly discard?: string;
    readonly trash?: string;
    readonly chevronDown?: string;
    readonly chevronRight?: string;
  };
}

interface SqliteStatementLike {
  all(): Record<string, unknown>[];
}

interface SqliteTableMetaLike {
  columns?: Array<{
    name?: string;
    type?: string;
    isPk?: boolean;
    notNull?: boolean;
    fk?: string;
  }>;
  rows?: unknown[];
}

interface SqliteIndexMetaLike {
  name?: string;
  table?: string;
  columns?: string[];
  unique?: boolean;
}

export interface SqliteDatabaseLike {
  exec(sql: string): unknown;
  query(sql: string): SqliteStatementLike;
  tables?: Map<string, SqliteTableMetaLike>;
  indexes?: Map<string, SqliteIndexMetaLike>;
}

export type SqliteDatabaseCtor = new (filename?: string) => SqliteDatabaseLike;

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatSqlIdentifier(name: string, dialect: SqlDialect = 'sqlite'): string {
  const clean = String(name ?? '').trim();
  if (!clean) return '';
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(clean)) return clean;
  if (dialect === 'postgres') {
    return `"${clean.replace(/"/g, '""')}"`;
  }
  return `"${clean.replace(/"/g, '""')}"`;
}

export function buildQuickPreviewQuery(tableName: string, dialect: SqlDialect = 'sqlite'): string {
  const ident = formatSqlIdentifier(tableName, dialect);
  if (!ident) return '';
  return `SELECT * FROM ${ident} LIMIT 20;`;
}

function normalizeColumn(col: SqlColumnSchema): SqlColumnSchema {
  const isPk = Boolean(col.pk || col.primaryKey);
  const fkTarget =
    typeof col.fk === 'string' && col.fk.trim()
      ? col.fk.trim()
      : typeof col.references === 'string' && col.references.trim()
        ? col.references.trim()
        : undefined;
  return {
    name: String(col.name || ''),
    type: String(col.type || 'TEXT'),
    pk: isPk || undefined,
    primaryKey: isPk || undefined,
    fk: fkTarget,
    references: fkTarget,
    nullable: typeof col.nullable === 'boolean' ? col.nullable : isPk ? false : undefined,
    comment: typeof col.comment === 'string' && col.comment.trim() ? col.comment.trim() : undefined
  };
}

function normalizeIndexes(indexes: readonly SqlIndexSchema[] | undefined): SqlIndexSchema[] {
  if (!Array.isArray(indexes)) return [];
  const out: SqlIndexSchema[] = [];
  for (const idx of indexes) {
    if (!idx || !idx.name) continue;
    out.push({
      name: String(idx.name),
      columns: Array.isArray(idx.columns) ? idx.columns.map((c: string) => String(c)) : undefined,
      unique: Boolean(idx.unique)
    });
  }
  return out;
}

export function normalizeSqlSchema(schema: SqlSchema | null | undefined): SqlSchema | null {
  if (!schema || !Array.isArray(schema.tables)) return null;
  const dialect: SqlDialect = schema.dialect === 'sqlite' ? 'sqlite' : 'postgres';
  const tables: SqlTableSchema[] = [];
  for (const tbl of schema.tables) {
    if (!tbl || !tbl.name) continue;
    const columns = Array.isArray(tbl.columns)
      ? tbl.columns.filter((c: SqlColumnSchema) => Boolean(c && c.name)).map(normalizeColumn)
      : [];
    const indexes = normalizeIndexes(tbl.indexes);
    tables.push({
      name: String(tbl.name),
      rowCount:
        typeof tbl.rowCount === 'number' && Number.isFinite(tbl.rowCount)
          ? tbl.rowCount
          : undefined,
      columns,
      indexes: indexes.length > 0 ? indexes : undefined
    });
  }
  return {
    dialect,
    tables,
    functions: Array.isArray(schema.functions) ? schema.functions : undefined
  };
}

function findWorkspaceSqlFile(files: Record<string, string>, targetName: string): string {
  const lower = targetName.toLowerCase();
  if (typeof files[targetName] === 'string') return files[targetName];
  for (const [k, v] of Object.entries(files)) {
    const clean = k.replace(/^\/+/, '').toLowerCase();
    if (clean === lower || clean.endsWith('/' + lower)) {
      if (typeof v === 'string') return v;
    }
  }
  return '';
}

export interface IntrospectSqliteSchemaOptions {
  readonly includeSeed?: boolean;
}

export function introspectSqliteSchema(
  SqliteDbCtor: SqliteDatabaseCtor | null | undefined,
  files: Record<string, string>,
  dialect: SqlDialect = 'sqlite',
  options?: IntrospectSqliteSchemaOptions
): SqlSchema | null {
  if (typeof SqliteDbCtor !== 'function' || !files) return null;
  const includeSeed = options?.includeSeed !== false;
  const schemaSql = findWorkspaceSqlFile(files, 'schema.sql');
  const seedSql = includeSeed ? findWorkspaceSqlFile(files, 'seed.sql') : '';
  if (!schemaSql.trim() && !seedSql.trim()) return null;

  let db: SqliteDatabaseLike;
  try {
    db = new SqliteDbCtor(':memory:');
  } catch (_err) {
    return null;
  }

  if (schemaSql.trim()) {
    try {
      db.exec(schemaSql);
    } catch (_err) {
      // Allow partial schema introspection if later statements in schema.sql fail during live editing.
      void _err;
    }
  }
  if (includeSeed && seedSql.trim()) {
    try {
      db.exec(seedSql);
    } catch (_err) {
      // Seed errors should not prevent introspecting tables already created by schema.sql.
      void _err;
    }
  }

  const tablesMap = db.tables;
  if (!tablesMap || !(tablesMap instanceof Map) || tablesMap.size === 0) {
    return null;
  }

  const tables: SqlTableSchema[] = [];
  for (const [tableName, meta] of tablesMap.entries()) {
    const fkByColumn = new Map<string, string>();
    try {
      const fkRows = db.query(`PRAGMA foreign_key_list(${tableName})`).all();
      for (const row of fkRows) {
        const fromCol = String(row.from ?? '').trim();
        const refTbl = String(row.table ?? '').trim();
        const refCol = String(row.to ?? '').trim();
        if (fromCol && refTbl) {
          fkByColumn.set(fromCol.toLowerCase(), refCol ? `${refTbl}.${refCol}` : refTbl);
        }
      }
    } catch (_err) {
      void _err;
    }

    const columns: SqlColumnSchema[] = [];
    let pragmaCols: Record<string, unknown>[] = [];
    try {
      pragmaCols = db.query(`PRAGMA table_info(${tableName})`).all();
    } catch (_err) {
      pragmaCols = [];
    }

    if (pragmaCols.length > 0) {
      for (const row of pragmaCols) {
        const name = String(row.name ?? '').trim();
        if (!name) continue;
        const isPk = Number(row.pk || 0) > 0;
        const notNull = isPk || Number(row.notnull || 0) > 0;
        const fk = fkByColumn.get(name.toLowerCase());
        columns.push({
          name,
          type: String(row.type || 'TEXT'),
          pk: isPk || undefined,
          primaryKey: isPk || undefined,
          fk,
          references: fk,
          nullable: !notNull
        });
      }
    } else if (Array.isArray(meta?.columns)) {
      for (const c of meta.columns) {
        const name = String(c.name ?? '').trim();
        if (!name) continue;
        const isPk = Boolean(c.isPk);
        const notNull = isPk || Boolean(c.notNull);
        const fk = c.fk || fkByColumn.get(name.toLowerCase());
        columns.push({
          name,
          type: String(c.type || 'TEXT'),
          pk: isPk || undefined,
          primaryKey: isPk || undefined,
          fk,
          references: fk,
          nullable: !notNull
        });
      }
    }

    const indexes: SqlIndexSchema[] = [];
    try {
      const idxRows = db.query(`PRAGMA index_list(${tableName})`).all();
      for (const idxRow of idxRows) {
        const idxName = String(idxRow.name ?? '').trim();
        if (!idxName) continue;
        let idxCols: string[] = [];
        try {
          const infoRows = db.query(`PRAGMA index_info(${idxName})`).all();
          idxCols = infoRows.map((r) => String(r.name ?? '')).filter(Boolean);
        } catch (_err) {
          const rawIdx = db.indexes instanceof Map ? db.indexes.get(idxName) : undefined;
          if (rawIdx && Array.isArray(rawIdx.columns)) {
            idxCols = rawIdx.columns.map((c) => String(c));
          }
        }
        indexes.push({
          name: idxName,
          unique: Number(idxRow.unique || 0) > 0,
          columns: idxCols.length > 0 ? idxCols : undefined
        });
      }
    } catch (_err) {
      if (db.indexes instanceof Map) {
        for (const idx of db.indexes.values()) {
          if (idx.table === tableName && idx.name) {
            indexes.push({
              name: String(idx.name),
              unique: Boolean(idx.unique),
              columns: Array.isArray(idx.columns) ? idx.columns.map((c) => String(c)) : undefined
            });
          }
        }
      }
    }

    const tableSchema: SqlTableSchema = includeSeed
      ? {
          name: tableName,
          rowCount: Array.isArray(meta?.rows) ? meta.rows.length : 0,
          columns,
          indexes: indexes.length > 0 ? indexes : undefined
        }
      : {
          name: tableName,
          columns,
          indexes: indexes.length > 0 ? indexes : undefined
        };
    tables.push(tableSchema);
  }

  return {
    dialect,
    tables
  };
}

export function renderSqlSchemaTreeHtml(
  rawSchema: SqlSchema | null | undefined,
  opts: SqlSchemaRenderOptions = {}
): string {
  const schema = normalizeSqlSchema(rawSchema);
  const query = String(opts.query || '')
    .trim()
    .toLowerCase();
  const collapsed = opts.collapsedTables || new Set<string>();

  if (!schema || schema.tables.length === 0) {
    return `
      <div class="codelab-sidebar-empty cl-sql-schema-empty" role="status">
        No tables loaded yet. Define tables in <code>schema.sql</code> or call <code>setSqlSchema()</code>.
      </div>
    `;
  }

  const matchedTables: Array<{
    table: SqlTableSchema;
    matchedColumns: readonly SqlColumnSchema[];
    matchedIndexes: readonly SqlIndexSchema[];
    forceExpand: boolean;
  }> = [];

  for (const table of schema.tables) {
    const tableNameMatches = !query || table.name.toLowerCase().includes(query);
    const cols = table.columns || [];
    const idxs = table.indexes || [];

    if (!query || tableNameMatches) {
      matchedTables.push({
        table,
        matchedColumns: cols,
        matchedIndexes: idxs,
        forceExpand: Boolean(query)
      });
      continue;
    }

    const matchingCols = cols.filter((col) => {
      const fk = col.fk || col.references || '';
      return (
        col.name.toLowerCase().includes(query) ||
        col.type.toLowerCase().includes(query) ||
        fk.toLowerCase().includes(query) ||
        (col.comment ? col.comment.toLowerCase().includes(query) : false)
      );
    });
    const matchingIdxs = idxs.filter(
      (idx) =>
        idx.name.toLowerCase().includes(query) ||
        (idx.columns ? idx.columns.some((c) => c.toLowerCase().includes(query)) : false)
    );
    if (matchingCols.length > 0 || matchingIdxs.length > 0) {
      matchedTables.push({
        table,
        matchedColumns: matchingCols.length > 0 ? matchingCols : cols,
        matchedIndexes: matchingIdxs,
        forceExpand: true
      });
    }
  }

  if (matchedTables.length === 0) {
    return `
      <div class="codelab-sidebar-empty cl-sql-schema-empty" role="status">
        No tables or columns match "${escapeHtml(opts.query || '')}".
      </div>
    `;
  }

  const totalCols = schema.tables.reduce((acc, t) => acc + (t.columns ? t.columns.length : 0), 0);
  const dialectLabel = schema.dialect === 'sqlite' ? 'SQLite' : 'PostgreSQL';
  const sourceBadge = opts.sourceLabel
    ? `<span class="cl-sql-schema-source">${escapeHtml(opts.sourceLabel)}</span>`
    : '';

  const tablesHtml = matchedTables
    .map(({ table, matchedColumns, matchedIndexes, forceExpand }, idx) => {
      const isExpanded = forceExpand || !collapsed.has(table.name);
      const rowCountLabel =
        typeof table.rowCount === 'number'
          ? `<span class="cl-sql-schema-rowcount" title="${table.rowCount} row${table.rowCount === 1 ? '' : 's'}">${table.rowCount.toLocaleString()}</span>`
          : '';
      const columnsHtml = matchedColumns
        .map((col) => {
          const isPk = Boolean(col.pk || col.primaryKey);
          const fkTarget = col.fk || col.references || '';
          const badges: string[] = [];
          if (isPk) {
            badges.push(
              '<span class="cl-sql-badge cl-sql-badge--pk" title="Primary Key">PK</span>'
            );
          }
          if (fkTarget) {
            badges.push(
              `<span class="cl-sql-badge cl-sql-badge--fk" title="Foreign Key referencing ${escapeHtml(fkTarget)}">FK &rarr; ${escapeHtml(fkTarget)}</span>`
            );
          }
          if (col.nullable === false && !isPk) {
            badges.push(
              '<span class="cl-sql-badge cl-sql-badge--notnull" title="NOT NULL">NN</span>'
            );
          } else if (col.nullable === true) {
            badges.push(
              '<span class="cl-sql-badge cl-sql-badge--null" title="Nullable">NULL</span>'
            );
          }
          const titleParts = [`${table.name}.${col.name} (${col.type})`];
          if (isPk) titleParts.push('Primary Key');
          if (fkTarget) titleParts.push(`References ${fkTarget}`);
          if (col.nullable === false) titleParts.push('NOT NULL');
          if (col.nullable === true) titleParts.push('Nullable');
          if (col.comment) titleParts.push(col.comment);
          titleParts.push('Click to insert column name at cursor');
          return `
            <div class="cl-sql-schema-col" role="treeitem" tabindex="-1" aria-level="2" data-cl-sql-insert="${escapeHtml(col.name)}" data-cl-sql-table="${escapeHtml(table.name)}" data-cl-sql-column="${escapeHtml(col.name)}" title="${escapeHtml(titleParts.join(' · '))}">
              <span class="cl-sql-schema-col__main">
                <span class="cl-sql-schema-col__name">${escapeHtml(col.name)}</span>
                <span class="cl-sql-schema-col__type">${escapeHtml(col.type)}</span>
              </span>
              ${badges.length > 0 ? `<span class="cl-sql-schema-col__badges">${badges.join('')}</span>` : ''}
            </div>
          `;
        })
        .join('');

      const indexesHtml =
        matchedIndexes.length > 0
          ? `
            <div class="cl-sql-schema-indexes" role="group" aria-label="${escapeHtml(table.name)} indexes">
              <div class="cl-sql-schema-sublabel">Indexes (${matchedIndexes.length})</div>
              ${matchedIndexes
                .map((index) => {
                  const colsStr =
                    index.columns && index.columns.length > 0
                      ? `(${index.columns.join(', ')})`
                      : '';
                  return `
                    <div class="cl-sql-schema-index" role="treeitem" tabindex="-1" aria-level="2" data-cl-sql-insert="${escapeHtml(index.name)}" title="Index ${escapeHtml(index.name)}${colsStr ? ` on ${escapeHtml(colsStr)}` : ''}">
                      <span class="cl-sql-schema-index__name">${escapeHtml(index.name)}</span>
                      ${colsStr ? `<span class="cl-sql-schema-index__cols">${escapeHtml(colsStr)}</span>` : ''}
                      ${index.unique ? '<span class="cl-sql-badge cl-sql-badge--unique">UNIQUE</span>' : ''}
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          : '';

      return `
        <div class="cl-sql-schema-table ${isExpanded ? 'is-expanded' : ''}" role="treeitem" aria-level="1" aria-expanded="${isExpanded ? 'true' : 'false'}" data-cl-sql-table-node="${escapeHtml(table.name)}">
          <div class="cl-sql-schema-table__row" tabindex="${idx === 0 ? '0' : '-1'}" data-cl-sql-toggle-table="${escapeHtml(table.name)}" aria-label="Table ${escapeHtml(table.name)}${typeof table.rowCount === 'number' ? `, ${table.rowCount} rows` : ''}">
            <span class="cl-sql-schema-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
            <span class="cl-sql-schema-table__name">${escapeHtml(table.name)}</span>
            ${rowCountLabel}
            <span class="cl-sql-schema-table__actions">
              <button type="button" class="cl-sql-schema-action-btn" data-cl-sql-insert="${escapeHtml(table.name)}" title="Insert table name '${escapeHtml(table.name)}' at cursor" aria-label="Insert table ${escapeHtml(table.name)}">+</button>
              <button type="button" class="cl-sql-schema-action-btn" data-cl-sql-preview-table="${escapeHtml(table.name)}" title="Preview rows: SELECT * FROM ${escapeHtml(table.name)} LIMIT 20" aria-label="Preview table ${escapeHtml(table.name)}">&#9654;</button>
            </span>
          </div>
          <div class="cl-sql-schema-table__children" role="group" ${isExpanded ? '' : 'hidden'}>
            ${columnsHtml}
            ${indexesHtml}
          </div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="cl-sql-schema-summary">
      <span>${schema.tables.length} table${schema.tables.length === 1 ? '' : 's'} &middot; ${totalCols} col${totalCols === 1 ? '' : 's'} &middot; ${escapeHtml(dialectLabel)}</span>
      ${sourceBadge}
    </div>
    ${tablesHtml}
  `;
}

export function createSqlHistoryEntry(input: {
  sql: string;
  dialect: SqlDialect;
  mode: SqlRunMode;
  timestamp?: number;
  durationMs: number;
  rowCount: number;
  error: string | null;
}): SqlHistoryEntry {
  const ts =
    typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
      ? input.timestamp
      : Date.now();
  const id = `sqlh_${ts.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    sql: String(input.sql || '').trim(),
    dialect: input.dialect === 'sqlite' ? 'sqlite' : 'postgres',
    mode: input.mode === 'explain' || input.mode === 'verify' ? input.mode : 'run',
    timestamp: ts,
    durationMs:
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, input.durationMs)
        : 0,
    rowCount:
      typeof input.rowCount === 'number' && Number.isFinite(input.rowCount)
        ? Math.max(0, Math.floor(input.rowCount))
        : 0,
    error: input.error ? String(input.error) : null
  };
}

export function appendSqlHistoryEntry(
  history: readonly SqlHistoryEntry[],
  snapshots: Map<string, SqlResultSnapshot>,
  entry: SqlHistoryEntry,
  snapshot: SqlResultSnapshot | null
): SqlHistoryEntry[] {
  const next = [entry, ...history];
  const kept = next.slice(0, MAX_SQL_HISTORY_ENTRIES);
  if (snapshot) {
    snapshots.set(entry.id, snapshot);
  }
  if (next.length > MAX_SQL_HISTORY_ENTRIES) {
    const keepIds = new Set(kept.map((item) => item.id));
    for (const key of snapshots.keys()) {
      if (!keepIds.has(key)) {
        snapshots.delete(key);
      }
    }
  }
  return kept;
}

export function serializeSqlHistoryForStorage(
  history: readonly SqlHistoryEntry[] | null | undefined
): SqlHistoryEntry[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const out: SqlHistoryEntry[] = [];
  for (const item of history.slice(0, MAX_SQL_HISTORY_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const rawSql = String(item.sql || '').trim();
    if (!rawSql) continue;
    out.push({
      id: String(item.id || `sqlh_${out.length}`),
      sql:
        rawSql.length > MAX_PERSISTED_SQL_LENGTH
          ? rawSql.slice(0, MAX_PERSISTED_SQL_LENGTH)
          : rawSql,
      dialect: item.dialect === 'sqlite' ? 'sqlite' : 'postgres',
      mode: item.mode === 'explain' || item.mode === 'verify' ? item.mode : 'run',
      timestamp:
        typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
          ? item.timestamp
          : Date.now(),
      durationMs:
        typeof item.durationMs === 'number' && Number.isFinite(item.durationMs)
          ? Math.max(0, item.durationMs)
          : 0,
      rowCount:
        typeof item.rowCount === 'number' && Number.isFinite(item.rowCount)
          ? Math.max(0, Math.floor(item.rowCount))
          : 0,
      error: item.error ? String(item.error).slice(0, MAX_PERSISTED_ERROR_LENGTH) : null
    });
  }
  return out;
}

export function hydrateSqlHistoryFromStorage(raw: unknown): SqlHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return serializeSqlHistoryForStorage(raw as SqlHistoryEntry[]);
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
    return `
      <div style="color:var(--cl-fg-muted);padding:16px;">
        Run Query${shortcut} to preview results, or click <strong>Explain Plan</strong> to inspect index usage (${opts.dialect === 'sqlite' ? 'SQLite 3' : 'PostgreSQL 18'}).
      </div>
    `;
  }

  const inspectedBanner = opts.inspectedEntry
    ? `<div class="cl-sql-history-banner" role="status">
         <span>Viewing snapshot from <strong>${escapeHtml(formatHistoryTimestamp(opts.inspectedEntry.timestamp))}</strong> (${escapeHtml(opts.inspectedEntry.mode.toUpperCase())})</span>
         <button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-view-latest">Back to Latest</button>
       </div>`
    : '';

  const duration =
    typeof res.durationMs === 'number'
      ? res.durationMs
      : typeof res.execMs === 'number'
        ? res.execMs
        : undefined;

  const verificationHtml = res.verification
    ? `<div class="codelab-test-summary ${res.verification.passed ? 'all-pass' : 'has-fail'}" style="margin-bottom:10px;">
         <div>
           <strong>${res.verification.passed ? '✓ Step Verification Passed' : '✖ Step Verification Failed'}</strong>
           ${res.verification.message ? `<span class="cl-ui-meta-inline">${escapeHtml(res.verification.message)}</span>` : ''}
         </div>
         <span class="cl-ui-metric">${typeof duration === 'number' ? `${duration.toFixed(1)} ms` : ''}</span>
       </div>`
    : '';

  const errHtml = res.error
    ? `<div role="alert" class="cl-ui-alert-error">${escapeHtml(res.error)}</div>`
    : '';

  const cols = Array.isArray(res.columns) ? res.columns : [];
  const rows = Array.isArray(res.rows) ? res.rows : [];
  const captionId = `cl-sql-cap-${escapeHtml(opts.instanceId)}`;
  const rowSummary = `${rows.length} row${rows.length === 1 ? '' : 's'}${typeof duration === 'number' ? ` · ${duration.toFixed(1)} ms` : ''}`;

  const tableHtml =
    cols.length > 0
      ? `<div tabindex="0" role="region" aria-labelledby="${captionId}" class="cl-sql-results-wrapper">
           <table class="cl-sql-results-table">
             <caption id="${captionId}" class="cl-sql-results-caption">Query Result (${escapeHtml(rowSummary)})</caption>
             <thead>
               <tr>
                 ${cols.map((c) => `<th scope="col">${escapeHtml(String(c))}</th>`).join('')}
               </tr>
             </thead>
             <tbody>
               ${
                 rows.length === 0
                   ? `<tr><td colspan="${cols.length}" style="color:var(--cl-fg-muted);font-style:italic;">0 rows returned</td></tr>`
                   : rows
                       .map((row) => {
                         const cells = Array.isArray(row)
                           ? cols.map((_, idx) => row[idx])
                           : cols.map((c) =>
                               row && typeof row === 'object'
                                 ? (row as Record<string, unknown>)[c]
                                 : undefined
                             );
                         return `<tr>${cells
                           .map((val, idx) => {
                             const colLabel = String(cols[idx] ?? '').replace(
                               /[\r\n\f\u0000-\u001f]+/g,
                               ' '
                             );
                             const display =
                               val === null || val === undefined
                                 ? '<span style="opacity:0.5;font-style:italic;">NULL</span>'
                                 : escapeHtml(
                                     typeof val === 'object' ? JSON.stringify(val) : String(val)
                                   );
                             return `<td data-col-label="${escapeHtml(colLabel)}">${display}</td>`;
                           })
                           .join('')}</tr>`;
                       })
                       .join('')
               }
             </tbody>
           </table>
         </div>`
      : !res.error
        ? `<div class="cl-ui-muted-note" style="padding:8px 2px;">Statement executed (${escapeHtml(rowSummary)}).</div>`
        : '';

  const planHtml = res.plan
    ? `<div style="margin-top:10px;">
         <div class="cl-ui-section-label">Query Execution Plan</div>
         <pre class="cl-ui-code-box">${escapeHtml(res.plan)}</pre>
       </div>`
    : '';

  return `<div style="padding:10px;">${inspectedBanner}${verificationHtml}${errHtml}${tableHtml}${planHtml}</div>`;
}

function renderSqlHistoryToolbarHtml(opts: SqlDrawerRenderOptions): string {
  const statusFilter = opts.historyStatusFilter || 'all';
  return `
    <div class="cl-sql-history-toolbar">
      <input
        type="search"
        id="cl-sql-history-filter"
        class="codelab-sidebar-input cl-sql-history-filter-input"
        placeholder="Filter query history..."
        value="${escapeHtml(opts.historyFilter || '')}"
        aria-label="Filter query history"
        autocomplete="off"
        spellcheck="false"
      />
      <div class="cl-sql-history-status-filters" role="group" aria-label="Filter by status">
        <button type="button" class="cl-sql-subtab-chip ${statusFilter === 'all' ? 'active' : ''}" data-cl-sql-history-status="all" aria-pressed="${statusFilter === 'all'}">All</button>
        <button type="button" class="cl-sql-subtab-chip ${statusFilter === 'success' ? 'active' : ''}" data-cl-sql-history-status="success" aria-pressed="${statusFilter === 'success'}">OK</button>
        <button type="button" class="cl-sql-subtab-chip ${statusFilter === 'error' ? 'active' : ''}" data-cl-sql-history-status="error" aria-pressed="${statusFilter === 'error'}">Errors</button>
      </div>
      ${
        opts.history.length > 0
          ? `<button type="button" class="codelab-btn codelab-btn--subtle cl-sql-history-clear-btn" data-cl-action="sql-history-clear" title="Clear query history" aria-label="Clear query history">Clear</button>`
          : ''
      }
    </div>
  `;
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
    return `
      <div class="cl-sql-history-panel">
        <div class="codelab-sidebar-empty" role="status">
          No SQL queries executed yet. Run a query to record execution timing, row counts, and errors here.
        </div>
      </div>
    `;
  }

  if (filtered.length === 0) {
    return `
      <div class="cl-sql-history-panel">
        <div class="codelab-sidebar-empty" role="status">
          No history entries match the current filter.
        </div>
      </div>
    `;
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
      return `
        <button
          type="button"
          class="cl-sql-history-item ${isSelected ? 'active' : ''} ${entry.error ? 'has-error' : ''}"
          role="option"
          aria-selected="${isSelected ? 'true' : 'false'}"
          data-cl-sql-history-select="${escapeHtml(entry.id)}"
        >
          <span class="cl-sql-history-item__sql">${escapeHtml(snippet)}</span>
          <span class="cl-sql-history-item__meta">
            ${modeBadge}
            ${statusBadge}
            <span class="cl-sql-history-metric">${entry.durationMs.toFixed(1)} ms</span>
            <span class="cl-sql-history-time">${escapeHtml(formatHistoryTimestamp(entry.timestamp))}</span>
          </span>
        </button>
      `;
    })
    .join('');

  const hasSnapshot = Boolean(selectedEntry && opts.snapshots.has(selectedEntry.id));
  const detailHtml = selectedEntry
    ? `
      <div class="cl-sql-history-detail" aria-label="Selected query details">
        <div class="cl-sql-history-detail__header">
          <div class="cl-sql-history-detail__meta">
            <span class="cl-sql-badge cl-sql-badge--mode">${escapeHtml(selectedEntry.dialect.toUpperCase())}</span>
            <span class="cl-sql-badge cl-sql-badge--mode">${escapeHtml(selectedEntry.mode.toUpperCase())}</span>
            <span>${selectedEntry.durationMs.toFixed(1)} ms</span>
            <span>${selectedEntry.error ? 'Failed' : `${selectedEntry.rowCount} row${selectedEntry.rowCount === 1 ? '' : 's'}`}</span>
            <span>${escapeHtml(formatHistoryTimestamp(selectedEntry.timestamp))}</span>
          </div>
          <div class="cl-sql-history-detail__actions">
            <button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-restore" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="Load this SQL into the active editor">Restore to Editor</button>
            <button type="button" class="codelab-btn codelab-btn--primary" data-cl-action="sql-history-rerun" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="Re-run this query immediately">Re-run</button>
            ${
              hasSnapshot
                ? `<button type="button" class="codelab-btn codelab-btn--subtle" data-cl-action="sql-history-inspect" data-cl-sql-history-id="${escapeHtml(selectedEntry.id)}" title="View cached result snapshot from this session">View Result</button>`
                : ''
            }
          </div>
        </div>
        ${
          selectedEntry.error
            ? `<div role="alert" class="cl-ui-alert-error cl-sql-history-detail__error">${escapeHtml(selectedEntry.error)}</div>`
            : ''
        }
        <pre class="cl-ui-code-box cl-sql-history-detail__sql">${escapeHtml(selectedEntry.sql)}</pre>
      </div>
    `
    : '';

  return `
    <div class="cl-sql-history-panel">
      <div class="cl-sql-history-split">
        <div class="cl-sql-history-list" role="listbox" aria-label="Executed SQL queries">
          ${listHtml}
        </div>
        ${detailHtml}
      </div>
    </div>
  `;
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

  const headerHtml = `
    <div class="cl-sql-drawer-subbar">
      <div class="cl-sql-drawer-subtabs" role="tablist" aria-label="SQL Results View">
        <button
          type="button"
          role="tab"
          id="cl-sql-subtab-results-${escapeHtml(opts.instanceId)}"
          class="cl-sql-drawer-subtab ${subView === 'results' ? 'active' : ''}"
          aria-selected="${subView === 'results' ? 'true' : 'false'}"
          data-cl-sql-subview="results"
        >
          Results
        </button>
        <button
          type="button"
          role="tab"
          id="cl-sql-subtab-history-${escapeHtml(opts.instanceId)}"
          class="cl-sql-drawer-subtab ${subView === 'history' ? 'active' : ''}"
          aria-selected="${subView === 'history' ? 'true' : 'false'}"
          data-cl-sql-subview="history"
        >
          History <span class="cl-sql-drawer-subtab__count" id="cl-sql-history-count">${count}</span>
        </button>
      </div>
      ${subView === 'history' ? renderSqlHistoryToolbarHtml(opts) : ''}
    </div>
  `;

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

export function handleSqlSchemaTreeKeydown(opts: {
  key: string;
  target: HTMLElement;
  treeEl: HTMLElement;
  collapsedTables: Set<string>;
  onRender: () => void;
  onInsert: (identifier: string) => void;
}): boolean {
  const { key, target, treeEl, collapsedTables, onRender, onInsert } = opts;
  const items = Array.from(
    treeEl.querySelectorAll<HTMLElement>(
      '.cl-sql-schema-table__row, .cl-sql-schema-col, .cl-sql-schema-index'
    )
  ).filter((el) => !el.closest('[hidden]'));
  const idx = items.indexOf(target);
  if (key === 'ArrowDown' && idx >= 0 && idx + 1 < items.length) {
    items[idx + 1].focus();
    return true;
  }
  if (key === 'ArrowUp' && idx > 0) {
    items[idx - 1].focus();
    return true;
  }
  const tbl = target.dataset.clSqlToggleTable;
  if (tbl) {
    const isCollapsed = collapsedTables.has(tbl);
    const shouldToggle =
      key === 'Enter' ||
      key === ' ' ||
      (key === 'ArrowRight' && isCollapsed) ||
      (key === 'ArrowLeft' && !isCollapsed);
    if (shouldToggle) {
      if (isCollapsed) collapsedTables.delete(tbl);
      else collapsedTables.add(tbl);
      onRender();
      const selector = `[data-cl-sql-toggle-table="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(tbl) : tbl}"]`;
      const nextRow = treeEl.querySelector<HTMLElement>(selector);
      nextRow?.focus();
      return true;
    }
  }
  if ((key === 'Enter' || key === ' ') && target.dataset.clSqlInsert) {
    onInsert(target.dataset.clSqlInsert);
    return true;
  }
  return false;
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
  _refreshIntrospectedSqlSchema: (opts?: {
    forceOverride?: boolean;
    includeSeed?: boolean;
  }) => SqlSchema | null;
  _restoreSqlFromHistory: (id: string | null) => boolean;
  _rerunSqlFromHistory: (id: string | null) => Promise<unknown>;
  _scheduleSaveState: () => void;
  runSql: (
    mode: string,
    payload: { sql: string; selectedSql: string; effectiveSql: string }
  ) => Promise<unknown>;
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
  if (action === 'sql-schema-refresh') {
    host._refreshIntrospectedSqlSchema({
      forceOverride: !host._sqlSchemaExplicit,
      includeSeed: true
    });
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
