import type {
  SqlCsvSerializeOptions,
  SqlJsonSerializeOptions,
  SqlMarkdownSerializeOptions,
  SqlNormalizedResultSet,
  SqlResultSet,
  SqlRunnerResult
} from './types';

const FORMULA_LEADING_RE = /^[=+\-@\t\r]/;

function safeStringifyObject(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (err) {
    return err instanceof Error ? String(value) : String(value);
  }
}

function formatCellAsText(value: unknown, nullDisplay: string): string {
  if (value === null || value === undefined) {
    return nullDisplay;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'object') {
    return safeStringifyObject(value);
  }
  return String(value);
}

function isRecordRow(
  row: ReadonlyArray<unknown> | Readonly<Record<string, unknown>> | unknown
): row is Readonly<Record<string, unknown>> {
  return Boolean(row) && typeof row === 'object' && !Array.isArray(row);
}

export function normalizeSqlResultSet(
  raw: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount' | 'statement' | 'label' | 'execMs'>,
  index = 0
): SqlNormalizedResultSet {
  const rawRows = Array.isArray(raw.rows) ? raw.rows : [];
  let columns: string[] = Array.isArray(raw.columns)
    ? raw.columns.map((col) => (col === null || col === undefined ? '' : String(col)))
    : [];

  if (columns.length === 0 && rawRows.length > 0 && isRecordRow(rawRows[0])) {
    columns = Object.keys(rawRows[0]);
  }

  const normalizedRows: ReadonlyArray<unknown>[] = rawRows.map((row) => {
    if (Array.isArray(row)) {
      return columns.length > 0 ? columns.map((_, idx) => row[idx]) : [...row];
    }
    if (isRecordRow(row)) {
      return columns.map((col) => row[col]);
    }
    return [row];
  });

  const label =
    typeof raw.label === 'string' && raw.label.trim().length > 0
      ? raw.label.trim()
      : `Result ${index + 1}`;

  return {
    columns,
    rows: normalizedRows,
    rowCount: typeof raw.rowCount === 'number' ? raw.rowCount : normalizedRows.length,
    statement: typeof raw.statement === 'string' ? raw.statement : undefined,
    label,
    execMs: typeof raw.execMs === 'number' ? raw.execMs : undefined
  };
}

export function normalizeSqlResultSets(
  result: SqlRunnerResult | null | undefined
): SqlNormalizedResultSet[] {
  if (!result) return [];

  if (Array.isArray(result.resultSets) && result.resultSets.length > 0) {
    return result.resultSets.map((set, idx) => normalizeSqlResultSet(set, idx));
  }

  const hasColumns = Array.isArray(result.columns) && result.columns.length > 0;
  const hasRows = Array.isArray(result.rows) && result.rows.length > 0;
  if (!hasColumns && !hasRows) {
    return [];
  }

  return [
    normalizeSqlResultSet(
      {
        columns: result.columns ?? [],
        rows: result.rows ?? [],
        rowCount:
          typeof result.rowCount === 'number'
            ? result.rowCount
            : Array.isArray(result.rows)
              ? result.rows.length
              : 0,
        execMs: result.execMs
      },
      0
    )
  ];
}

function escapeCsvField(
  rawValue: unknown,
  delimiter: string,
  sanitizeFormulas: boolean,
  isHeader: boolean
): string {
  if (rawValue === null || rawValue === undefined) {
    return '';
  }

  let text = formatCellAsText(rawValue, '');
  if (
    sanitizeFormulas &&
    !isHeader &&
    typeof rawValue === 'string' &&
    FORMULA_LEADING_RE.test(text)
  ) {
    text = `'${text}`;
  }

  const needsQuoting =
    text.includes(delimiter) || text.includes('"') || text.includes('\n') || text.includes('\r');

  if (!needsQuoting) {
    return text;
  }

  return `"${text.replace(/"/g, '""')}"`;
}

export function serializeSqlResultToCsv(
  resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>,
  options: SqlCsvSerializeOptions = {}
): string {
  const normalized = normalizeSqlResultSet(resultSet, 0);
  if (normalized.columns.length === 0) return '';

  const delimiter = options.delimiter ?? ',';
  const includeHeader = options.includeHeader ?? true;
  const lineEnding = options.lineEnding ?? '\r\n';
  const sanitizeFormulas = options.sanitizeFormulas ?? true;

  const lines: string[] = [];
  if (includeHeader) {
    lines.push(
      normalized.columns.map((col) => escapeCsvField(col, delimiter, false, true)).join(delimiter)
    );
  }

  for (const row of normalized.rows) {
    lines.push(
      normalized.columns
        .map((_, idx) => escapeCsvField(row[idx], delimiter, sanitizeFormulas, false))
        .join(delimiter)
    );
  }

  return lines.join(lineEnding);
}

export function serializeSqlResultToJson(
  resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>,
  options: SqlJsonSerializeOptions = {}
): string {
  const normalized = normalizeSqlResultSet(resultSet, 0);
  const indent = options.indent ?? 2;
  const records = normalized.rows.map((row) => {
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < normalized.columns.length; i++) {
      const key = normalized.columns[i] || `column_${i + 1}`;
      const value = row[i];
      obj[key] = value === undefined ? null : value;
    }
    return obj;
  });

  return JSON.stringify(records, null, indent);
}

function escapeMarkdownCell(rawValue: unknown, nullDisplay: string): string {
  const text = formatCellAsText(rawValue, nullDisplay);
  return text.replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, '<br>');
}

export function serializeSqlResultToMarkdown(
  resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>,
  options: SqlMarkdownSerializeOptions = {}
): string {
  const normalized = normalizeSqlResultSet(resultSet, 0);
  if (normalized.columns.length === 0) return '';

  const nullDisplay = options.nullDisplay ?? 'NULL';
  const headerLine = `| ${normalized.columns.map((col) => escapeMarkdownCell(col, '')).join(' | ')} |`;
  const separatorLine = `| ${normalized.columns.map(() => '---').join(' | ')} |`;
  const bodyLines = normalized.rows.map(
    (row) =>
      `| ${normalized.columns.map((_, idx) => escapeMarkdownCell(row[idx], nullDisplay)).join(' | ')} |`
  );

  return [headerLine, separatorLine, ...bodyLines].join('\n');
}
