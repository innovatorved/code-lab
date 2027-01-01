export type SqlDialect = 'postgres' | 'sqlite';

export type SqlEditorMode = 'inline' | 'playground' | 'workbench';

export type SqlThemeMode = 'dark' | 'light' | 'auto';

export interface SqlColumnSchema {
  readonly name: string;
  readonly type: string;
  readonly pk?: boolean;
  readonly primaryKey?: boolean;
  readonly fk?: string;
  readonly references?: string;
  readonly nullable?: boolean;
  readonly comment?: string;
}

export interface SqlIndexSchema {
  readonly name: string;
  readonly columns?: readonly string[];
  readonly unique?: boolean;
}

export interface SqlTableSchema {
  readonly name: string;
  readonly rowCount?: number;
  readonly columns: readonly SqlColumnSchema[];
  readonly indexes?: readonly SqlIndexSchema[];
}

export interface SqlFunctionSchema {
  readonly name: string;
  readonly signature: string;
  readonly description?: string;
}

export interface SqlSchema {
  readonly dialect: SqlDialect;
  readonly tables: readonly SqlTableSchema[];
  readonly functions?: readonly SqlFunctionSchema[];
}

export interface SqlDiagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly hint?: string;
  readonly line?: number;
  readonly column?: number;
  readonly fromOffset?: number;
  readonly toOffset?: number;
}

export interface SqlRunPayload {
  readonly sql: string;
  readonly selectedSql: string;
  readonly effectiveSql: string;
  readonly dialect: SqlDialect;
}

export interface SqlFormatOptions {
  readonly dialect?: SqlDialect;
  readonly indent?: number;
  readonly keywordCase?: 'upper' | 'lower' | 'preserve';
}

export type SqlCompletionKind = 'table' | 'column' | 'function' | 'keyword' | 'cte';

export interface SqlCompletionItem {
  readonly label: string;
  readonly insertText: string;
  readonly kind: SqlCompletionKind;
  readonly detail?: string;
  readonly badge?: string;
  readonly secondaryBadge?: string;
  readonly description?: string;
  readonly replaceFrom: number;
  readonly replaceTo: number;
}

export interface SqlEditorOptions {
  readonly value?: string;
  readonly dialect?: SqlDialect;
  readonly mode?: SqlEditorMode;
  readonly schema?: SqlSchema | null;
  readonly theme?: SqlThemeMode;
  readonly readOnly?: boolean;
  readonly ariaLabel?: string;
  readonly placeholder?: string;
  readonly minLines?: number;
  readonly maxLines?: number;
  readonly showToolbar?: boolean;
  readonly onRun?: (payload: SqlRunPayload) => void | Promise<void>;
  readonly onExplain?: (payload: SqlRunPayload) => void | Promise<void>;
  readonly onChange?: (value: string) => void;
  readonly onFormat?: (formatted: string) => void;
}

export interface SqlEditorInstance {
  getValue(): string;
  setValue(sql: string): void;
  getSelection(): string;
  insertAtCursor(text: string): void;
  format(): string;
  undo(): boolean;
  redo(): boolean;
  setDialect(dialect: SqlDialect): void;
  getDialect(): SqlDialect;
  setSchema(schema: SqlSchema | null): void;
  getSchema(): SqlSchema | null;
  setDiagnostics(diagnostics: readonly SqlDiagnostic[]): void;
  clearDiagnostics(): void;
  getDiagnostics(): readonly SqlDiagnostic[];
  setTheme(theme: SqlThemeMode): void;
  getTheme(): SqlThemeMode;
  setReadOnly(readOnly: boolean): void;
  focus(): void;
  destroy(): void;
  /** Playground slot elements when `mode === 'playground'` */
  readonly slots?: {
    readonly header: HTMLElement | null;
    readonly footer: HTMLElement | null;
    readonly results: HTMLElement | null;
  };
}

export interface SqlRunnerStepInfo {
  readonly index: number;
  readonly id?: string;
  readonly title?: string;
}

export interface SqlParameterizedStatement {
  readonly sql: string;
  readonly params: readonly unknown[];
}

export interface SqlRunnerRequest {
  readonly sql: string;
  readonly selectedSql: string;
  readonly effectiveSql: string;
  readonly dialect: SqlDialect;
  readonly step?: SqlRunnerStepInfo | null;
  readonly mode: 'run' | 'verify' | 'explain';
  readonly params?: readonly unknown[];
  readonly batch?: readonly SqlParameterizedStatement[];
}

export interface SqlRunnerVerification {
  readonly passed: boolean;
  readonly message?: string;
  readonly details?: readonly string[];
}

export interface SqlResultSet {
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<ReadonlyArray<unknown> | Readonly<Record<string, unknown>>>;
  readonly rowCount: number;
  readonly statement?: string;
  readonly label?: string;
  readonly execMs?: number;
}

export interface SqlNormalizedResultSet {
  readonly columns: readonly string[];
  readonly rows: ReadonlyArray<ReadonlyArray<unknown>>;
  readonly rowCount: number;
  readonly statement?: string;
  readonly label: string;
  readonly execMs?: number;
}

export interface SqlRunnerResult {
  readonly columns?: readonly string[];
  readonly rows?: ReadonlyArray<ReadonlyArray<unknown> | Readonly<Record<string, unknown>>>;
  readonly rowCount?: number;
  readonly resultSets?: readonly SqlResultSet[];
  readonly execMs?: number;
  readonly plan?: string | Readonly<Record<string, unknown>> | ReadonlyArray<unknown>;
  readonly verification?: SqlRunnerVerification;
  readonly error?: unknown;
}

export type SqlExportFormat = 'csv' | 'json' | 'markdown';

export type SqlExportAction =
  'download-csv' | 'download-json' | 'copy-csv' | 'copy-json' | 'copy-markdown';

export interface SqlCsvSerializeOptions {
  readonly delimiter?: string;
  readonly includeHeader?: boolean;
  readonly lineEnding?: '\r\n' | '\n';
  readonly sanitizeFormulas?: boolean;
}

export interface SqlJsonSerializeOptions {
  readonly indent?: number;
}

export interface SqlMarkdownSerializeOptions {
  readonly nullDisplay?: string;
}

export interface SqlTableRowKey {
  readonly mode: 'pk' | 'unique' | 'rowid' | 'readonly';
  readonly columns: readonly string[];
  readonly editable: boolean;
  readonly reason?: string;
}

export interface SqlTableSortState {
  readonly column: string;
  readonly direction: 'asc' | 'desc';
}

export interface SqlTableQueryState {
  readonly page: number;
  readonly pageSize: number;
  readonly sort: SqlTableSortState | null;
  readonly filters: Readonly<Record<string, string>>;
}

export interface SqlDmlBatch {
  readonly tableName: string;
  readonly dialect: SqlDialect;
  readonly statements: readonly SqlParameterizedStatement[];
  readonly summary: {
    readonly inserts: number;
    readonly updates: number;
    readonly deletes: number;
  };
}

export interface SqlTableEditorConfig {
  readonly table: SqlTableSchema;
  readonly dialect: SqlDialect;
  readonly rowKey?: SqlTableRowKey;
  readonly page?: number;
  readonly pageSize?: number;
  readonly totalRows?: number;
  readonly sort?: SqlTableSortState | null;
  readonly filters?: Readonly<Record<string, string>>;
  readonly onQuery?: (state: SqlTableQueryState) => void | Promise<void>;
  readonly onCommit?: (
    batch: SqlDmlBatch
  ) => Promise<{ ok: boolean; error?: string; affectedRows?: number }>;
  readonly onImport?: (tableName: string) => void;
  readonly onExit?: () => void;
}

export interface SqlResultsViewerOptions {
  readonly result?: SqlRunnerResult | null;
  readonly tableEditor?: SqlTableEditorConfig | null;
  readonly emptyMessage?: string;
  readonly filenamePrefix?: string;
  readonly idPrefix?: string;
  readonly onCopy?: (
    text: string,
    format: SqlExportFormat,
    resultSet: SqlNormalizedResultSet
  ) => void | Promise<void>;
  readonly onDownload?: (
    content: string,
    filename: string,
    mimeType: string,
    format: 'csv' | 'json',
    resultSet: SqlNormalizedResultSet
  ) => void;
  readonly onNotify?: (message: string, level?: 'info' | 'success' | 'error') => void;
  readonly onSelectResultSet?: (index: number, resultSet: SqlNormalizedResultSet) => void;
}

export interface SqlResultsViewerInstance {
  setResult(result: SqlRunnerResult | null): void;
  setTableEditor(config: SqlTableEditorConfig | null): void;
  getActiveIndex(): number;
  setActiveIndex(index: number): void;
  getActiveResultSet(): SqlNormalizedResultSet | null;
  getResultSets(): readonly SqlNormalizedResultSet[];
  exportActive(action: SqlExportAction): Promise<string | null>;
  destroy(): void;
}

export type SqlRunnerFn = (request: SqlRunnerRequest) => Promise<SqlRunnerResult> | SqlRunnerResult;
