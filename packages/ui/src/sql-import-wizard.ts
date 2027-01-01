import { escapeHtml } from '@code-lab/core';
import {
  isBooleanSqlType,
  isIntegerSqlType,
  isNumericSqlType,
  quoteSqlIdentifier,
  type SqlDialect,
  type SqlParameterizedStatement,
  type SqlSchema,
  type SqlTableSchema
} from '@code-lab/sql';
import { ModalDialogController } from './modal-dialog';

export const MAX_SQL_IMPORT_BYTES = 10 * 1024 * 1024;
export const DEFAULT_SQL_IMPORT_BATCH_SIZE = 100;

export type SqlImportFormat = 'csv' | 'json';
export type SqlCsvDelimiter = ',' | ';' | '\t';

export interface SqlParsedImportData {
  readonly format: SqlImportFormat;
  readonly delimiter?: SqlCsvDelimiter;
  readonly hasHeader: boolean;
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly warnings: readonly string[];
}

export interface SqlInferredColumn {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
}

export interface SqlImportColumnMapping {
  readonly sourceIndex: number;
  readonly sourceName: string;
  readonly targetColumn: string | null;
  readonly targetType: string;
}

export interface SqlImportBatchChunk {
  readonly startRow: number;
  readonly statements: readonly SqlParameterizedStatement[];
}

export interface SqlImportExecutionPlan {
  readonly mode: 'existing' | 'new';
  readonly tableName: string;
  readonly dialect: SqlDialect;
  readonly createTableSql: string | null;
  readonly totalRows: number;
  readonly batches: readonly SqlImportBatchChunk[];
}

export interface SqlImportExecutionResult {
  readonly ok: boolean;
  readonly importedRows: number;
  readonly failedRow?: number;
  readonly error?: string;
}

export interface SqlImportWizardOptions {
  readonly container?: HTMLElement;
  readonly document?: Document;
  readonly dialect: SqlDialect;
  readonly schema: SqlSchema | null;
  readonly initialTableName?: string | null;
  readonly batchSize?: number;
  readonly maxFileBytes?: number;
  readonly onExecuteImport: (
    plan: SqlImportExecutionPlan
  ) => Promise<SqlImportExecutionResult> | SqlImportExecutionResult;
  readonly onComplete?: (result: { tableName: string; importedRows: number }) => void;
  readonly onClose?: () => void;
}

const IMPORT_WIZARD_STYLE_ID = 'codelab-sql-import-wizard-styles';

const IMPORT_WIZARD_CSS = `
dialog.cl-sql-import-backdrop{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;border:0;background:rgba(0,0,0,.55);padding:16px;box-sizing:border-box;z-index:10050}
dialog.cl-sql-import-backdrop[open]{display:flex;align-items:center;justify-content:center}
dialog.cl-sql-import-backdrop::backdrop{background:transparent}
.cl-sql-import-dialog{width:min(780px,96vw);max-height:90vh;display:flex;flex-direction:column;border-radius:10px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg-elevated,#141416);color:var(--cl-fg,#f4f4f5);font-family:var(--cl-font-sans,system-ui,sans-serif);box-shadow:0 24px 64px rgba(0,0,0,.55);overflow:hidden}
.cl-sql-import-header,.cl-sql-import-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;background:var(--cl-bg-panel,#18181b);border-bottom:1px solid var(--cl-border,#27272a)}
.cl-sql-import-footer{border-bottom:0;border-top:1px solid var(--cl-border,#27272a)}
.cl-sql-import-title{margin:0;font-size:14px;font-weight:600}
.cl-sql-import-body{padding:14px 16px;overflow:auto;display:flex;flex-direction:column;gap:12px;font-size:12.5px}
.cl-sql-import-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.cl-sql-import-field{display:flex;flex-direction:column;gap:4px;min-width:140px;flex:1 1 160px}
.cl-sql-import-field label{font-size:11px;font-weight:600;color:var(--cl-fg-muted,#a1a1aa)}
.cl-sql-import-input,.cl-sql-import-select,.cl-sql-import-textarea{padding:6px 8px;border-radius:6px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg,#121213);color:var(--cl-fg,#f4f4f5);font:12px var(--cl-font-mono,ui-monospace,monospace)}
.cl-sql-import-textarea{min-height:90px;resize:vertical;width:100%;box-sizing:border-box}
.cl-sql-import-map-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px}
.cl-sql-import-map-item{display:flex;flex-direction:column;gap:4px;padding:8px;border-radius:6px;border:1px solid var(--cl-border,#27272a);background:var(--cl-bg-panel,#18181b)}
.cl-sql-import-preview{max-height:200px;overflow:auto;border:1px solid var(--cl-border,#27272a);border-radius:6px}
.cl-sql-import-preview table{width:100%;border-collapse:collapse;font:11.5px var(--cl-font-mono,ui-monospace,monospace)}
.cl-sql-import-preview th,.cl-sql-import-preview td{padding:4px 8px;border-bottom:1px solid var(--cl-border,#27272a);text-align:left;white-space:nowrap}
.cl-sql-import-preview th{background:var(--cl-bg-panel,#18181b);color:var(--cl-fg-muted,#a1a1aa);position:sticky;top:0}
.cl-sql-import-alert{padding:8px 10px;border-radius:6px;border:1px solid rgba(248,113,113,.35);background:rgba(239,68,68,.12);color:#f87171;font:12px var(--cl-font-mono,ui-monospace,monospace)}
.cl-sql-import-meta{font-size:11.5px;color:var(--cl-fg-muted,#a1a1aa)}
`;

function ensureImportWizardStyles(doc: Document): void {
  if (!doc.head) return;
  if (typeof doc.getElementById === 'function' && doc.getElementById(IMPORT_WIZARD_STYLE_ID))
    return;
  const style = doc.createElement('style');
  style.id = IMPORT_WIZARD_STYLE_ID;
  style.textContent = IMPORT_WIZARD_CSS;
  doc.head.appendChild(style);
}

export function detectCsvDelimiter(sample: string): SqlCsvDelimiter {
  const candidates: SqlCsvDelimiter[] = [',', ';', '\t'];
  const lines = String(sample || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
  if (!lines.length) return ',';

  let best: SqlCsvDelimiter = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') i++;
          else inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delim) {
          count++;
        }
      }
      return count;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (!nonZero.length) continue;
    const first = counts[0];
    const consistent = counts.every((c) => c === first) ? 2 : 1;
    const total = nonZero.reduce((a, b) => a + b, 0);
    const score = total * consistent;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

function parseCsvRecords(text: string, delimiter: SqlCsvDelimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

function detectHasHeader(records: readonly (readonly string[])[]): boolean {
  if (records.length < 2) return true;
  const first = records[0];
  const second = records[1];
  const firstAllNonNumeric = first.every(
    (v) => v.trim() !== '' && !/^-?\d+(?:\.\d+)?$/.test(v.trim())
  );
  if (!firstAllNonNumeric) return false;
  const secondHasNumeric = second.some((v) => /^-?\d+(?:\.\d+)?$/.test(v.trim()));
  return secondHasNumeric || first.every((v) => /^[A-Za-z_][A-Za-z0-9_ -]*$/.test(v.trim()));
}

export function parseCsvData(
  rawText: string,
  options?: { delimiter?: SqlCsvDelimiter; hasHeader?: boolean }
): SqlParsedImportData {
  const clean = String(rawText ?? '').replace(/^\uFEFF/, '');
  const delimiter = options?.delimiter ?? detectCsvDelimiter(clean);
  const records = parseCsvRecords(clean, delimiter);
  if (!records.length) {
    return {
      format: 'csv',
      delimiter,
      hasHeader: options?.hasHeader ?? true,
      columns: [],
      rows: [],
      warnings: ['No rows found in CSV input.']
    };
  }
  const hasHeader =
    typeof options?.hasHeader === 'boolean' ? options.hasHeader : detectHasHeader(records);
  const maxCols = records.reduce((m, r) => Math.max(m, r.length), 0);
  const rawHeaders = hasHeader
    ? records[0]
    : Array.from({ length: maxCols }, (_, i) => `column_${i + 1}`);
  const columns = Array.from({ length: maxCols }, (_, i) => {
    const h = String(rawHeaders[i] ?? '').trim();
    return h || `column_${i + 1}`;
  });
  const dataRecords = hasHeader ? records.slice(1) : records;
  const rows = dataRecords.map((r) =>
    Array.from({ length: maxCols }, (_, i) => (i < r.length ? r[i] : null))
  );
  return { format: 'csv', delimiter, hasHeader, columns, rows, warnings: [] };
}

export function parseJsonData(rawText: string): SqlParsedImportData {
  const trimmed = String(rawText ?? '')
    .replace(/^\uFEFF/, '')
    .trim();
  if (!trimmed) {
    return {
      format: 'json',
      hasHeader: true,
      columns: [],
      rows: [],
      warnings: ['JSON input is empty.']
    };
  }

  let objects: Record<string, unknown>[] = [];
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error('JSON import expects an array of objects or newline-delimited JSON objects.');
    }
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`Row ${i + 1} must be a JSON object.`);
      }
      objects.push(item as Record<string, unknown>);
    }
  } else {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      let item: unknown;
      try {
        item = JSON.parse(lines[i]);
      } catch (err) {
        throw new Error(
          `Invalid JSON on line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error(`JSON line ${i + 1} must be an object.`);
      }
      objects.push(item as Record<string, unknown>);
    }
  }

  const colSet = new Set<string>();
  for (const obj of objects) {
    for (const key of Object.keys(obj)) colSet.add(key);
  }
  const columns = Array.from(colSet);
  const rows = objects.map((obj) =>
    columns.map((col) => {
      if (!Object.hasOwn(obj, col)) return null;
      const v = obj[col];
      if (v === null || v === undefined) return null;
      if (typeof v === 'object') return JSON.stringify(v);
      return v;
    })
  );
  return { format: 'json', hasHeader: true, columns, rows, warnings: [] };
}

export function inferSqlColumnTypes(
  columns: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  dialect: SqlDialect = 'sqlite'
): SqlInferredColumn[] {
  const sample = rows.slice(0, 500);
  return columns.map((name, idx) => {
    let nullable = false;
    let sawValue = false;
    let allInt = true;
    let allNum = true;
    let allBool = true;

    for (const r of sample) {
      const v = r[idx];
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) {
        nullable = true;
        continue;
      }
      sawValue = true;
      if (typeof v === 'boolean') {
        allInt = false;
        allNum = false;
      } else if (typeof v === 'number') {
        allBool = false;
        if (!Number.isInteger(v)) allInt = false;
        if (!Number.isFinite(v)) allNum = false;
      } else {
        const s = String(v).trim();
        const low = s.toLowerCase();
        if (low !== 'true' && low !== 'false') allBool = false;
        if (!/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s))) allInt = false;
        if (!/^-?\d+(?:\.\d+)?$/.test(s) || !Number.isFinite(Number(s))) allNum = false;
      }
    }

    let type = 'TEXT';
    if (sawValue) {
      if (allBool) type = 'BOOLEAN';
      else if (allInt) type = 'INTEGER';
      else if (allNum) type = dialect === 'postgres' ? 'DOUBLE PRECISION' : 'REAL';
    }
    return { name, type, nullable };
  });
}

export function buildCreateTableSql(
  tableName: string,
  columns: readonly SqlInferredColumn[],
  dialect: SqlDialect = 'sqlite'
): string {
  const tbl = quoteSqlIdentifier(tableName, dialect);
  if (!columns.length) {
    throw new Error('At least one column is required to create a table.');
  }
  const defs = columns.map(
    (c) =>
      `${quoteSqlIdentifier(c.name, dialect)} ${c.type || 'TEXT'}${c.nullable ? '' : ' NOT NULL'}`
  );
  return `CREATE TABLE ${tbl} (${defs.join(', ')});`;
}

export function coerceImportValue(raw: unknown, targetType: string): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s === '') {
      if (isNumericSqlType(targetType) || isBooleanSqlType(targetType)) return null;
      return '';
    }
    if (isBooleanSqlType(targetType)) {
      const l = s.toLowerCase();
      if (l === 'true' || l === '1' || l === 't') return true;
      if (l === 'false' || l === '0' || l === 'f') return false;
      return raw;
    }
    if (isIntegerSqlType(targetType)) {
      const n = Number(s);
      if (/^-?\d+$/.test(s) && Number.isSafeInteger(n)) return n;
      return raw;
    }
    if (isNumericSqlType(targetType)) {
      const n = Number(s);
      if (Number.isFinite(n)) return n;
      return raw;
    }
  }
  return raw;
}

export function buildImportInsertBatches(options: {
  readonly tableName: string;
  readonly dialect: SqlDialect;
  readonly mappings: readonly SqlImportColumnMapping[];
  readonly rows: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly batchSize?: number;
}): SqlImportBatchChunk[] {
  const active = options.mappings.filter((m) => m.targetColumn);
  if (!active.length) {
    throw new Error('Map at least one column before importing.');
  }
  const tbl = quoteSqlIdentifier(options.tableName, options.dialect);
  const colSql = active.map((m) => quoteSqlIdentifier(m.targetColumn!, options.dialect)).join(', ');
  const phSql = active
    .map((_, idx) => (options.dialect === 'postgres' ? `$${idx + 1}` : '?'))
    .join(', ');
  const insertSql = `INSERT INTO ${tbl} (${colSql}) VALUES (${phSql})`;
  const chunkSize = Math.max(
    1,
    Math.min(1000, Math.floor(options.batchSize || DEFAULT_SQL_IMPORT_BATCH_SIZE))
  );
  const chunks: SqlImportBatchChunk[] = [];

  for (let i = 0; i < options.rows.length; i += chunkSize) {
    const slice = options.rows.slice(i, i + chunkSize);
    const statements: SqlParameterizedStatement[] = slice.map((row) => ({
      sql: insertSql,
      params: active.map((m) => coerceImportValue(row[m.sourceIndex], m.targetType))
    }));
    chunks.push({ startRow: i + 1, statements });
  }
  return chunks;
}

export class SqlImportWizardController {
  private readonly doc: Document;
  private readonly host: HTMLElement;
  private readonly options: SqlImportWizardOptions;
  private readonly dialogHostEl: HTMLDialogElement;
  private readonly dialogEl: HTMLElement;
  private readonly modal: ModalDialogController;

  private format: SqlImportFormat = 'csv';
  private delimiterMode: 'auto' | SqlCsvDelimiter = 'auto';
  private hasHeader = true;
  private rawText = '';
  private parsed: SqlParsedImportData | null = null;
  private targetMode: 'existing' | 'new';
  private selectedTable: string;
  private newTableName = 'imported_data';
  private mappings: SqlImportColumnMapping[] = [];
  private inferredCols: SqlInferredColumn[] = [];
  private errorMsg: string | null = null;
  private isImporting = false;
  private destroyed = false;

  constructor(options: SqlImportWizardOptions) {
    this.options = options;
    this.doc = options.document ?? document;
    this.host = options.container ?? this.doc.body;
    ensureImportWizardStyles(this.doc);

    const tables = options.schema?.tables ?? [];
    const hasInitial =
      Boolean(options.initialTableName) && tables.some((t) => t.name === options.initialTableName);
    this.targetMode = hasInitial || tables.length > 0 ? 'existing' : 'new';
    this.selectedTable = hasInitial ? options.initialTableName! : tables[0]?.name || '';

    this.dialogHostEl = this.doc.createElement('dialog') as HTMLDialogElement;
    this.dialogHostEl.className = 'cl-sql-import-backdrop';
    this.dialogHostEl.setAttribute('aria-modal', 'true');
    this.dialogHostEl.setAttribute('aria-label', 'Import CSV or JSON Data');

    this.dialogEl = this.doc.createElement('div');
    this.dialogEl.className = 'cl-sql-import-dialog';
    this.dialogHostEl.appendChild(this.dialogEl);
    this.host.appendChild(this.dialogHostEl);

    this.modal = new ModalDialogController(this.dialogHostEl, {
      closeOnBackdropClick: true,
      closeOnEscape: true,
      isBackdropClick: (ev) => ev.target === this.dialogHostEl,
      onAfterClose: () => {
        this.options.onClose?.();
      }
    });

    this.dialogEl.addEventListener('click', this.handleClick);
    this.dialogEl.addEventListener('change', this.handleChange);
    this.dialogEl.addEventListener('input', this.handleInput);
  }

  public open(triggerEl?: HTMLElement | null): void {
    if (this.destroyed) return;
    this.render();
    this.modal.open({ returnFocusEl: triggerEl ?? undefined });
  }

  public close(): void {
    if (this.destroyed) return;
    this.modal.close();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.dialogEl.removeEventListener('click', this.handleClick);
    this.dialogEl.removeEventListener('change', this.handleChange);
    this.dialogEl.removeEventListener('input', this.handleInput);
    this.modal.dispose();
    if (this.dialogHostEl.parentNode) {
      this.dialogHostEl.parentNode.removeChild(this.dialogHostEl);
    }
  }

  public getDialogElement(): HTMLElement {
    return this.dialogEl;
  }

  private getExistingTable(name: string): SqlTableSchema | null {
    return this.options.schema?.tables.find((t) => t.name === name) ?? null;
  }

  private reparse(): void {
    this.errorMsg = null;
    if (!this.rawText.trim()) {
      this.parsed = null;
      this.mappings = [];
      this.inferredCols = [];
      return;
    }
    try {
      this.parsed =
        this.format === 'json'
          ? parseJsonData(this.rawText)
          : parseCsvData(this.rawText, {
              delimiter: this.delimiterMode === 'auto' ? undefined : this.delimiterMode,
              hasHeader: this.hasHeader
            });
      this.inferredCols = inferSqlColumnTypes(
        this.parsed.columns,
        this.parsed.rows,
        this.options.dialect
      );
      this.syncMappings();
    } catch (err) {
      this.parsed = null;
      this.mappings = [];
      this.inferredCols = [];
      this.errorMsg = err instanceof Error ? err.message : String(err);
    }
  }

  private syncMappings(): void {
    if (!this.parsed) {
      this.mappings = [];
      return;
    }
    if (this.targetMode === 'existing') {
      const tbl = this.getExistingTable(this.selectedTable);
      const targetCols = tbl?.columns ?? [];
      this.mappings = this.parsed.columns.map((col, idx) => {
        const match = targetCols.find((tc) => tc.name.toLowerCase() === col.toLowerCase());
        return {
          sourceIndex: idx,
          sourceName: col,
          targetColumn: match ? match.name : null,
          targetType: match ? match.type : 'TEXT'
        };
      });
    } else {
      this.mappings = this.parsed.columns.map((col, idx) => ({
        sourceIndex: idx,
        sourceName: col,
        targetColumn: col,
        targetType: this.inferredCols[idx]?.type || 'TEXT'
      }));
    }
  }

  private announce(msg: string): void {
    const status = this.dialogEl.querySelector('[data-role="import-status"]');
    if (status) status.textContent = msg;
  }

  private async runImport(): Promise<void> {
    if (this.isImporting || !this.parsed) return;
    const tableName =
      this.targetMode === 'existing' ? this.selectedTable : this.newTableName.trim();
    if (!tableName) {
      this.errorMsg = 'Please provide a target table name.';
      this.render();
      return;
    }
    let plan: SqlImportExecutionPlan;
    try {
      const createTableSql =
        this.targetMode === 'new'
          ? buildCreateTableSql(
              tableName,
              this.mappings
                .filter((m) => m.targetColumn)
                .map((m) => ({
                  name: m.targetColumn!,
                  type: m.targetType || 'TEXT',
                  nullable: this.inferredCols[m.sourceIndex]?.nullable ?? true
                })),
              this.options.dialect
            )
          : null;
      const batches = buildImportInsertBatches({
        tableName,
        dialect: this.options.dialect,
        mappings: this.mappings,
        rows: this.parsed.rows,
        batchSize: this.options.batchSize ?? DEFAULT_SQL_IMPORT_BATCH_SIZE
      });
      plan = {
        mode: this.targetMode,
        tableName,
        dialect: this.options.dialect,
        createTableSql,
        totalRows: this.parsed.rows.length,
        batches
      };
    } catch (err) {
      this.errorMsg = err instanceof Error ? err.message : String(err);
      this.render();
      this.announce(this.errorMsg);
      return;
    }

    this.isImporting = true;
    this.errorMsg = null;
    this.render();
    try {
      const res = await this.options.onExecuteImport(plan);
      this.isImporting = false;
      if (!res.ok) {
        const rowPrefix = typeof res.failedRow === 'number' ? `Row ${res.failedRow}: ` : '';
        this.errorMsg = `Import rolled back. ${rowPrefix}${res.error || 'Insert failed.'}`;
        this.render();
        this.announce(this.errorMsg);
        return;
      }
      this.announce(`Imported ${res.importedRows} rows into ${tableName}`);
      this.close();
      this.options.onComplete?.({ tableName, importedRows: res.importedRows });
    } catch (err) {
      this.isImporting = false;
      this.errorMsg = `Import rolled back. ${err instanceof Error ? err.message : String(err)}`;
      this.render();
      this.announce(this.errorMsg);
    }
  }

  private render(): void {
    const tables = this.options.schema?.tables ?? [];
    const existingTbl = this.getExistingTable(this.selectedTable);
    const activeMappings = this.mappings.filter((m) => m.targetColumn);
    const previewRows = this.parsed ? this.parsed.rows.slice(0, 10) : [];
    const canImport = Boolean(
      this.parsed && this.parsed.rows.length > 0 && activeMappings.length > 0 && !this.isImporting
    );

    const csvOptsHtml =
      this.format === 'csv'
        ? `<div class="cl-sql-import-field"><label for="cl-sql-imp-delim">Delimiter</label><select id="cl-sql-imp-delim" class="cl-sql-import-select" data-imp-field="delimiter"><option value="auto"${this.delimiterMode === 'auto' ? ' selected' : ''}>Auto-detect${this.parsed?.delimiter ? ` (${this.parsed.delimiter === '\t' ? 'Tab' : this.parsed.delimiter})` : ''}</option><option value=","${this.delimiterMode === ',' ? ' selected' : ''}>Comma (,)</option><option value=";"${this.delimiterMode === ';' ? ' selected' : ''}>Semicolon (;)</option><option value="&#9;"${this.delimiterMode === '\t' ? ' selected' : ''}>Tab (\\t)</option></select></div>` +
          `<label class="cl-sql-import-row" style="padding-top:16px"><input type="checkbox" data-imp-field="hasHeader"${this.hasHeader ? ' checked' : ''}/> First row is header</label>`
        : '';

    const targetHtml =
      this.targetMode === 'existing'
        ? `<div class="cl-sql-import-field"><label for="cl-sql-imp-table">Target Table</label><select id="cl-sql-imp-table" class="cl-sql-import-select" data-imp-field="selectedTable">${tables.map((t) => `<option value="${escapeHtml(t.name)}"${t.name === this.selectedTable ? ' selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}</select></div>`
        : `<div class="cl-sql-import-field"><label for="cl-sql-imp-new-table">New Table Name</label><input id="cl-sql-imp-new-table" type="text" class="cl-sql-import-input" data-imp-field="newTableName" value="${escapeHtml(this.newTableName)}" placeholder="imported_data"/></div>`;

    const mappingHtml =
      this.parsed && this.mappings.length
        ? `<div><div class="cl-sql-import-meta" style="margin-bottom:6px"><strong>Column Mapping</strong> (${activeMappings.length} of ${this.mappings.length} mapped)</div><div class="cl-sql-import-map-grid">${this.mappings
            .map((m, idx) => {
              if (this.targetMode === 'existing' && existingTbl) {
                return `<div class="cl-sql-import-map-item"><span class="cl-sql-import-meta">${escapeHtml(m.sourceName)} &rarr;</span><select class="cl-sql-import-select" data-imp-map="${idx}" aria-label="Map column ${escapeHtml(m.sourceName)}"><option value="">-- Skip --</option>${existingTbl.columns.map((tc) => `<option value="${escapeHtml(tc.name)}"${m.targetColumn === tc.name ? ' selected' : ''}>${escapeHtml(tc.name)} (${escapeHtml(tc.type)})</option>`).join('')}</select></div>`;
              }
              const types = [
                'TEXT',
                'INTEGER',
                this.options.dialect === 'postgres' ? 'DOUBLE PRECISION' : 'REAL',
                'BOOLEAN'
              ];
              return `<div class="cl-sql-import-map-item"><span class="cl-sql-import-meta">${escapeHtml(m.sourceName)}</span><select class="cl-sql-import-select" data-imp-type="${idx}" aria-label="Type for ${escapeHtml(m.sourceName)}">${types.map((tp) => `<option value="${tp}"${m.targetType === tp ? ' selected' : ''}>${tp}</option>`).join('')}</select></div>`;
            })
            .join('')}</div></div>`
        : '';

    const previewHtml =
      this.parsed && this.parsed.columns.length
        ? `<div><div class="cl-sql-import-meta" style="margin-bottom:6px"><strong>Preview</strong> (showing ${previewRows.length} of ${this.parsed.rows.length} rows)</div><div class="cl-sql-import-preview"><table><thead><tr>${this.parsed.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${previewRows
            .map(
              (r) =>
                `<tr>${r
                  .map((v) =>
                    v === null || v === undefined
                      ? '<td><span style="opacity:.5;font-style:italic">NULL</span></td>'
                      : `<td>${escapeHtml(String(v))}</td>`
                  )
                  .join('')}</tr>`
            )
            .join('')}</tbody></table></div></div>`
        : '';

    this.dialogEl.innerHTML =
      `<div class="cl-sql-import-header"><h2 class="cl-sql-import-title">Import CSV / JSON Data (${this.options.dialect === 'sqlite' ? 'SQLite' : 'PostgreSQL'})</h2><button type="button" class="codelab-btn codelab-btn--subtle" data-imp-action="close" aria-label="Close import dialog">&times;</button></div>` +
      `<div class="cl-sql-import-body">` +
      (this.errorMsg
        ? `<div role="alert" class="cl-sql-import-alert">${escapeHtml(this.errorMsg)}</div>`
        : '') +
      `<div class="cl-sql-import-row">` +
      `<div class="cl-sql-import-field"><label for="cl-sql-imp-format">Format</label><select id="cl-sql-imp-format" class="cl-sql-import-select" data-imp-field="format"><option value="csv"${this.format === 'csv' ? ' selected' : ''}>CSV / TSV</option><option value="json"${this.format === 'json' ? ' selected' : ''}>JSON / JSONL</option></select></div>` +
      `<div class="cl-sql-import-field"><label for="cl-sql-imp-file">Upload File (max 10 MB)</label><input id="cl-sql-imp-file" type="file" accept=".csv,.tsv,.json,.jsonl,.ndjson,text/csv,application/json" class="cl-sql-import-input" data-imp-field="file"/></div>` +
      csvOptsHtml +
      `</div>` +
      `<div class="cl-sql-import-field"><label for="cl-sql-imp-paste">Or Paste CSV / JSON Data</label><textarea id="cl-sql-imp-paste" class="cl-sql-import-textarea" data-imp-field="rawText" placeholder="id,name,email&#10;1,Alice,alice@example.com">${escapeHtml(this.rawText)}</textarea></div>` +
      `<div class="cl-sql-import-row">` +
      `<div class="cl-sql-import-field"><label for="cl-sql-imp-mode">Destination</label><select id="cl-sql-imp-mode" class="cl-sql-import-select" data-imp-field="targetMode"><option value="existing"${this.targetMode === 'existing' ? ' selected' : ''}${tables.length ? '' : ' disabled'}>Existing Table</option><option value="new"${this.targetMode === 'new' ? ' selected' : ''}>Create New Table</option></select></div>` +
      targetHtml +
      `</div>` +
      mappingHtml +
      previewHtml +
      `<div class="cl-sql-sr-only" role="status" aria-live="polite" data-role="import-status"></div>` +
      `</div>` +
      `<div class="cl-sql-import-footer"><span class="cl-sql-import-meta">${this.parsed ? `${this.parsed.rows.length} rows ready (batch size ${this.options.batchSize ?? DEFAULT_SQL_IMPORT_BATCH_SIZE})` : 'Select a file or paste data to preview.'}</span><div class="cl-sql-import-row"><button type="button" class="codelab-btn codelab-btn--subtle" data-imp-action="close">Cancel</button><button type="button" class="codelab-btn codelab-btn--primary" data-imp-action="import"${canImport ? '' : ' disabled'}>${this.isImporting ? 'Importing...' : 'Import Data'}</button></div></div>`;
  }

  private readonly handleClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    const btn = target?.closest?.('[data-imp-action]') as HTMLElement | null;
    if (!btn || btn.getAttribute('disabled') !== null) return;
    const act = btn.getAttribute('data-imp-action');
    if (act === 'close') this.close();
    else if (act === 'import') void this.runImport();
  };

  private readonly handleInput = (ev: Event): void => {
    const el = ev.target as HTMLInputElement | HTMLTextAreaElement | null;
    const field = el?.getAttribute?.('data-imp-field');
    if (field === 'rawText') {
      this.rawText = el!.value;
      const trimmed = this.rawText.trim();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) this.format = 'json';
      this.reparse();
      this.render();
      const ta = this.dialogEl.querySelector(
        '[data-imp-field="rawText"]'
      ) as HTMLTextAreaElement | null;
      if (ta) {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = ta.value.length;
      }
    } else if (field === 'newTableName') {
      this.newTableName = el!.value;
    }
  };

  private readonly handleChange = (ev: Event): void => {
    const el = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!el || typeof el.getAttribute !== 'function') return;
    const field = el.getAttribute('data-imp-field');
    if (field === 'format') {
      this.format = el.value === 'json' ? 'json' : 'csv';
      this.reparse();
      this.render();
      return;
    }
    if (field === 'delimiter') {
      this.delimiterMode =
        el.value === ',' || el.value === ';' || el.value === '\t' ? el.value : 'auto';
      this.reparse();
      this.render();
      return;
    }
    if (field === 'hasHeader') {
      this.hasHeader = Boolean((el as HTMLInputElement).checked);
      this.reparse();
      this.render();
      return;
    }
    if (field === 'targetMode') {
      this.targetMode = el.value === 'new' ? 'new' : 'existing';
      this.syncMappings();
      this.render();
      return;
    }
    if (field === 'selectedTable') {
      this.selectedTable = el.value;
      this.syncMappings();
      this.render();
      return;
    }
    if (field === 'file') {
      const file = (el as HTMLInputElement).files?.[0];
      if (!file) return;
      const limit = this.options.maxFileBytes ?? MAX_SQL_IMPORT_BYTES;
      if (file.size > limit) {
        this.errorMsg = `File exceeds maximum import size (${Math.round(limit / (1024 * 1024))} MB).`;
        this.render();
        this.announce(this.errorMsg);
        return;
      }
      if (/\.json(l)?$|\.ndjson$/i.test(file.name)) this.format = 'json';
      else this.format = 'csv';
      if (this.targetMode === 'new') {
        const stem = file.name
          .replace(/\.[^.]+$/, '')
          .replace(/[^A-Za-z0-9_]+/g, '_')
          .replace(/^_+|_+$/g, '');
        if (stem) this.newTableName = stem;
      }
      void file.text().then((txt) => {
        this.rawText = txt;
        this.reparse();
        this.render();
      });
      return;
    }
    const mapIdx = el.getAttribute('data-imp-map');
    if (mapIdx !== null) {
      const idx = Number(mapIdx);
      const tbl = this.getExistingTable(this.selectedTable);
      const targetCol = el.value || null;
      const colSchema = tbl?.columns.find((c) => c.name === targetCol);
      if (this.mappings[idx]) {
        this.mappings[idx] = {
          ...this.mappings[idx],
          targetColumn: targetCol,
          targetType: colSchema?.type || 'TEXT'
        };
        this.render();
      }
      return;
    }
    const typeIdx = el.getAttribute('data-imp-type');
    if (typeIdx !== null) {
      const idx = Number(typeIdx);
      if (this.mappings[idx]) {
        this.mappings[idx] = { ...this.mappings[idx], targetType: el.value || 'TEXT' };
      }
    }
  };
}
