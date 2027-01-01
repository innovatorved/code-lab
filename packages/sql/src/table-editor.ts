import type {
  SqlColumnSchema,
  SqlDialect,
  SqlDmlBatch,
  SqlParameterizedStatement,
  SqlTableQueryState,
  SqlTableRowKey,
  SqlTableSchema
} from './types';

export function quoteSqlIdentifier(name: string, _dialect: SqlDialect = 'sqlite'): string {
  const clean = String(name ?? '');
  if (!clean) throw new Error('SQL identifier cannot be empty.');
  return `"${clean.replace(/"/g, '""')}"`;
}

export function resolveTableRowKey(table: SqlTableSchema, dialect: SqlDialect): SqlTableRowKey {
  const pkCols = (table.columns || []).filter((c) => c.pk || c.primaryKey).map((c) => c.name);
  if (pkCols.length) return { mode: 'pk', columns: pkCols, editable: true };
  const uq = (table.indexes || []).find((i) => i.unique && i.columns?.length);
  if (uq?.columns?.length) return { mode: 'unique', columns: [...uq.columns], editable: true };
  if (dialect === 'sqlite') return { mode: 'rowid', columns: ['rowid'], editable: true };
  return {
    mode: 'readonly',
    columns: [],
    editable: false,
    reason:
      'PostgreSQL table has no primary key or unique index. Row updates and deletes are disabled.'
  };
}

export interface SqlCellValidationResult {
  readonly valid: boolean;
  readonly value: unknown;
  readonly error?: string;
}

export const isIntegerSqlType = (t: string): boolean =>
  /\b(INT|INTEGER|BIGINT|SMALLINT|TINYINT|MEDIUMINT|SERIAL|BIGSERIAL|SMALLSERIAL)\b/i.test(t || '');

export const isNumericSqlType = (t: string): boolean =>
  isIntegerSqlType(t) || /\b(REAL|FLOAT|DOUBLE|NUMERIC|DECIMAL|MONEY)\b/i.test(t || '');

export const isBooleanSqlType = (t: string): boolean => /\bBOOL(EAN)?\b/i.test(t || '');

export function validateCellValue(
  col: SqlColumnSchema,
  raw: unknown,
  isNewRow = false
): SqlCellValidationResult {
  const isPk = Boolean(col.pk || col.primaryKey);
  const t = String(col.type || 'TEXT');
  const isInt = isIntegerSqlType(t);
  const autoPk = isNewRow && isPk && isInt;
  const fail = (msg: string): SqlCellValidationResult => ({
    valid: false,
    value: raw,
    error: `${col.name} ${msg}`
  });

  if (raw === null || raw === undefined) {
    return autoPk || (col.nullable !== false && !isPk)
      ? { valid: true, value: null }
      : { valid: false, value: null, error: `${col.name} cannot be NULL` };
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (autoPk && !s) return { valid: true, value: null };
    if (isBooleanSqlType(t)) {
      const l = s.toLowerCase();
      if (l === 'true' || l === '1' || l === 't') return { valid: true, value: true };
      if (l === 'false' || l === '0' || l === 'f') return { valid: true, value: false };
      return fail('must be boolean');
    }
    if (isInt) {
      const n = Number(s);
      return s && /^-?\d+$/.test(s) && Number.isSafeInteger(n)
        ? { valid: true, value: n }
        : fail('must be an integer');
    }
    if (isNumericSqlType(t)) {
      const n = Number(s);
      return s && Number.isFinite(n) ? { valid: true, value: n } : fail('must be a number');
    }
    return { valid: true, value: raw };
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && (!isInt || Number.isInteger(raw))
      ? { valid: true, value: raw }
      : fail(isInt ? 'must be an integer' : 'must be a number');
  }
  if (typeof raw === 'boolean' && isNumericSqlType(t) && !isBooleanSqlType(t)) {
    return fail('must be numeric');
  }
  return { valid: true, value: raw };
}

const ph = (d: SqlDialect, i: number): string => (d === 'postgres' ? `$${i}` : '?');

export function buildTableSelectQuery(
  table: SqlTableSchema,
  dialect: SqlDialect,
  state: SqlTableQueryState,
  rowKey: SqlTableRowKey
): { readonly select: SqlParameterizedStatement; readonly count: SqlParameterizedStatement } {
  const tbl = quoteSqlIdentifier(table.name, dialect);
  const validCols = new Set((table.columns || []).map((c) => c.name));
  const whereParts: string[] = [];
  const params: unknown[] = [];

  for (const [col, raw] of Object.entries(state.filters || {})) {
    const val = String(raw ?? '').trim();
    if (!val || !validCols.has(col)) continue;
    const ci = quoteSqlIdentifier(col, dialect);
    const up = val.toUpperCase();
    if (up === 'IS NULL' || up === 'IS NOT NULL') {
      whereParts.push(`${ci} ${up}`);
    } else {
      params.push(`%${val}%`);
      whereParts.push(
        `CAST(${ci} AS TEXT) ${dialect === 'postgres' ? 'ILIKE' : 'LIKE'} ${ph(dialect, params.length)}`
      );
    }
  }

  const whereSql = whereParts.length ? ` WHERE ${whereParts.join(' AND ')}` : '';
  let orderSql = '';
  if (state.sort && validCols.has(state.sort.column)) {
    orderSql = ` ORDER BY ${quoteSqlIdentifier(state.sort.column, dialect)} ${state.sort.direction === 'desc' ? 'DESC' : 'ASC'}`;
  } else if (rowKey.mode === 'rowid') {
    orderSql = ' ORDER BY rowid ASC';
  }

  const limit = Math.max(1, Math.min(500, Math.floor(state.pageSize || 50)));
  const offset = (Math.max(1, Math.floor(state.page || 1)) - 1) * limit;
  const cols = rowKey.mode === 'rowid' ? 'rowid, *' : '*';

  return {
    select: {
      sql: `SELECT ${cols} FROM ${tbl}${whereSql}${orderSql} LIMIT ${ph(dialect, params.length + 1)} OFFSET ${ph(dialect, params.length + 2)}`,
      params: [...params, limit, offset]
    },
    count: {
      sql: `SELECT COUNT(*) AS total FROM ${tbl}${whereSql}`,
      params: [...params]
    }
  };
}

export interface BuildTableDmlBatchOptions {
  readonly table: SqlTableSchema;
  readonly dialect: SqlDialect;
  readonly rowKey: SqlTableRowKey;
  readonly originalColumns: readonly string[];
  readonly originalRows: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly cellEdits: ReadonlyMap<number, ReadonlyMap<string, unknown>>;
  readonly insertedRows: ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly deletedRowIndices: ReadonlySet<number>;
}

export function buildTableDmlBatch(opts: BuildTableDmlBatchOptions): SqlDmlBatch {
  const {
    table,
    dialect,
    rowKey,
    originalColumns,
    originalRows,
    cellEdits,
    insertedRows,
    deletedRowIndices
  } = opts;
  const tbl = quoteSqlIdentifier(table.name, dialect);
  const colIdx = new Map(originalColumns.map((c, i) => [c, i] as const));
  const statements: SqlParameterizedStatement[] = [];
  let deletes = 0;
  let updates = 0;
  let inserts = 0;

  const keyWhere = (row: ReadonlyArray<unknown>, offset: number) => {
    if (!rowKey.editable || !rowKey.columns.length) {
      throw new Error(rowKey.reason || 'Primary key, unique key, or SQLite rowid required.');
    }
    const parts: string[] = [];
    const params: unknown[] = [];
    for (const k of rowKey.columns) {
      const idx = colIdx.get(k);
      if (idx === undefined) throw new Error(`Missing key column "${k}"`);
      const v = row[idx];
      if (v === null || v === undefined) throw new Error(`Key column "${k}" cannot be NULL`);
      params.push(v);
      const id =
        rowKey.mode === 'rowid' && k === 'rowid' ? 'rowid' : quoteSqlIdentifier(k, dialect);
      parts.push(`${id} = ${ph(dialect, offset + params.length)}`);
    }
    return { whereSql: parts.join(' AND '), params };
  };

  for (const rIdx of deletedRowIndices) {
    const row = originalRows[rIdx];
    if (!row) continue;
    const { whereSql, params } = keyWhere(row, 0);
    statements.push({ sql: `DELETE FROM ${tbl} WHERE ${whereSql}`, params });
    deletes++;
  }

  for (const [rIdx, edits] of cellEdits.entries()) {
    if (deletedRowIndices.has(rIdx) || !edits.size) continue;
    const row = originalRows[rIdx];
    if (!row) continue;
    const sets: string[] = [];
    const params: unknown[] = [];
    for (const [col, val] of edits.entries()) {
      params.push(val);
      sets.push(`${quoteSqlIdentifier(col, dialect)} = ${ph(dialect, params.length)}`);
    }
    const { whereSql, params: kParams } = keyWhere(row, params.length);
    statements.push({
      sql: `UPDATE ${tbl} SET ${sets.join(', ')} WHERE ${whereSql}`,
      params: [...params, ...kParams]
    });
    updates++;
  }

  for (const nr of insertedRows) {
    const cols: string[] = [];
    const phs: string[] = [];
    const params: unknown[] = [];
    for (const c of table.columns) {
      const v = Object.hasOwn(nr, c.name) ? nr[c.name] : null;
      if (
        (c.pk || c.primaryKey) &&
        isIntegerSqlType(c.type) &&
        (v === null || v === undefined || v === '')
      )
        continue;
      cols.push(quoteSqlIdentifier(c.name, dialect));
      params.push(v ?? null);
      phs.push(ph(dialect, params.length));
    }
    statements.push(
      cols.length
        ? { sql: `INSERT INTO ${tbl} (${cols.join(', ')}) VALUES (${phs.join(', ')})`, params }
        : { sql: `INSERT INTO ${tbl} DEFAULT VALUES`, params: [] }
    );
    inserts++;
  }

  return { tableName: table.name, dialect, statements, summary: { inserts, updates, deletes } };
}
