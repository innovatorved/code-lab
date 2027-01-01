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

import { escapeSqlHtml as escapeHtml } from './tokenizer';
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

export function formatSqlIdentifier(name: string, _dialect: SqlDialect = 'sqlite'): string {
  const clean = String(name ?? '').trim();
  if (!clean) return '';
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(clean) ? clean : `"${clean.replace(/"/g, '""')}"`;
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
  readonly existingDb?: SqliteDatabaseLike | null;
}

export function introspectSqliteSchema(
  SqliteDbCtor: SqliteDatabaseCtor | null | undefined,
  files: Record<string, string>,
  dialect: SqlDialect = 'sqlite',
  optionsOrDb?: IntrospectSqliteSchemaOptions | SqliteDatabaseLike | null
): SqlSchema | null {
  const isExistingDb =
    optionsOrDb &&
    typeof optionsOrDb === 'object' &&
    'tables' in optionsOrDb &&
    (optionsOrDb as SqliteDatabaseLike).tables instanceof Map;
  const existingDb: SqliteDatabaseLike | null = isExistingDb
    ? (optionsOrDb as SqliteDatabaseLike)
    : optionsOrDb && typeof optionsOrDb === 'object' && 'existingDb' in optionsOrDb
      ? ((optionsOrDb as IntrospectSqliteSchemaOptions).existingDb ?? null)
      : null;
  const includeSeed =
    !isExistingDb && optionsOrDb && typeof optionsOrDb === 'object' && 'includeSeed' in optionsOrDb
      ? (optionsOrDb as IntrospectSqliteSchemaOptions).includeSeed !== false
      : true;

  let db: SqliteDatabaseLike;
  if (existingDb && existingDb.tables instanceof Map) {
    db = existingDb;
  } else {
    if (typeof SqliteDbCtor !== 'function' || !files) return null;
    const schemaSql = findWorkspaceSqlFile(files, 'schema.sql');
    const seedSql = includeSeed ? findWorkspaceSqlFile(files, 'seed.sql') : '';
    if (!schemaSql.trim() && !seedSql.trim()) return null;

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

    const rawCols: Array<{
      name?: unknown;
      type?: unknown;
      pk?: unknown;
      isPk?: unknown;
      notnull?: unknown;
      notNull?: unknown;
      fk?: string;
    }> = pragmaCols.length > 0 ? pragmaCols : Array.isArray(meta?.columns) ? meta.columns : [];
    for (const row of rawCols) {
      const name = String(row.name ?? '').trim();
      if (!name) continue;
      const isPk = pragmaCols.length > 0 ? Number(row.pk || 0) > 0 : Boolean(row.isPk);
      const notNull =
        isPk || (pragmaCols.length > 0 ? Number(row.notnull || 0) > 0 : Boolean(row.notNull));
      const fk = row.fk || fkByColumn.get(name.toLowerCase());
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
              <button type="button" class="cl-sql-schema-action-btn" data-cl-sql-edit-table="${escapeHtml(table.name)}" title="Edit table '${escapeHtml(table.name)}' in grid" aria-label="Edit table ${escapeHtml(table.name)}">&#9998;</button>
              <button type="button" class="cl-sql-schema-action-btn" data-cl-sql-import-table="${escapeHtml(table.name)}" title="Import CSV/JSON into '${escapeHtml(table.name)}'" aria-label="Import data into ${escapeHtml(table.name)}">&#8679;</button>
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

function normalizeHistoryEntry(
  input: Partial<SqlHistoryEntry>,
  fallbackId: string,
  capLimits: boolean
): SqlHistoryEntry {
  const ts =
    typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
      ? input.timestamp
      : Date.now();
  const rawSql = String(input.sql || '').trim();
  const errStr = input.error ? String(input.error) : null;
  return {
    id: String(input.id || fallbackId),
    sql:
      capLimits && rawSql.length > MAX_PERSISTED_SQL_LENGTH
        ? rawSql.slice(0, MAX_PERSISTED_SQL_LENGTH)
        : rawSql,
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
    error: errStr ? (capLimits ? errStr.slice(0, MAX_PERSISTED_ERROR_LENGTH) : errStr) : null
  };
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
  return normalizeHistoryEntry(
    input,
    `sqlh_${ts.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    false
  );
}

export function appendSqlHistoryEntry(
  history: readonly SqlHistoryEntry[],
  snapshots: Map<string, SqlResultSnapshot>,
  entry: SqlHistoryEntry,
  snapshot: SqlResultSnapshot | null
): SqlHistoryEntry[] {
  const next = [entry, ...history];
  const kept = next.slice(0, MAX_SQL_HISTORY_ENTRIES);
  if (snapshot) snapshots.set(entry.id, snapshot);
  if (next.length > MAX_SQL_HISTORY_ENTRIES) {
    const keepIds = new Set(kept.map((item) => item.id));
    for (const key of snapshots.keys()) {
      if (!keepIds.has(key)) snapshots.delete(key);
    }
  }
  return kept;
}

export function serializeSqlHistoryForStorage(
  history: readonly SqlHistoryEntry[] | null | undefined
): SqlHistoryEntry[] {
  if (!Array.isArray(history) || !history.length) return [];
  const out: SqlHistoryEntry[] = [];
  for (const item of history.slice(0, MAX_SQL_HISTORY_ENTRIES)) {
    if (!item || typeof item !== 'object' || !String(item.sql || '').trim()) continue;
    out.push(normalizeHistoryEntry(item, `sqlh_${out.length}`, true));
  }
  return out;
}

export function hydrateSqlHistoryFromStorage(raw: unknown): SqlHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return serializeSqlHistoryForStorage(raw as SqlHistoryEntry[]);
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
