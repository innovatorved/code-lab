import {
  getDialectKeywords,
  getSqlBuiltinFunctions,
  tokenizeSql,
  type SqlToken
} from './tokenizer';
import type {
  SqlColumnSchema,
  SqlCompletionItem,
  SqlDialect,
  SqlSchema,
  SqlTableSchema
} from './types';

const NON_ALIAS_KEYWORDS = new Set([
  'WHERE',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'FULL',
  'CROSS',
  'NATURAL',
  'LATERAL',
  'ON',
  'USING',
  'GROUP',
  'ORDER',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'UNION',
  'INTERSECT',
  'EXCEPT',
  'SET',
  'VALUES',
  'RETURNING',
  'WINDOW',
  'FETCH',
  'FOR'
]);

const TABLE_CLAUSES = new Set(['FROM', 'JOIN', 'UPDATE', 'INTO', 'TABLE']);

function stripIdentifierQuotes(raw: string): string {
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith('`') && raw.endsWith('`')) ||
    (raw.startsWith('[') && raw.endsWith(']'))
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

export interface ParsedSqlContext {
  readonly aliases: ReadonlyMap<string, string>;
  readonly referencedTables: ReadonlySet<string>;
  readonly cteNames: ReadonlySet<string>;
}

export function extractTableAliasesFromTokens(rawTokens: readonly SqlToken[]): ParsedSqlContext {
  const tokens: SqlToken[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const t = rawTokens[i];
    if (t.type !== 'whitespace' && t.type !== 'comment') {
      tokens.push(t);
    }
  }
  const aliases = new Map<string, string>();
  const referencedTables = new Set<string>();
  const cteNames = new Set<string>();

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const upper = tok.value.toUpperCase();

    // Detect `WITH [RECURSIVE] cte_name AS (` and `, cte2 AS (`
    if (upper === 'WITH') {
      let j = i + 1;
      if (j < tokens.length && tokens[j].value.toUpperCase() === 'RECURSIVE') j++;
      while (j < tokens.length) {
        const nameTok = tokens[j];
        const nextTok = tokens[j + 1];
        if (
          nameTok &&
          (nameTok.type === 'identifier' || nameTok.type === 'quoted-ident') &&
          nextTok &&
          nextTok.value.toUpperCase() === 'AS'
        ) {
          cteNames.add(stripIdentifierQuotes(nameTok.value));
        }
        // Advance past parenthesized CTE body if we see `(`
        let foundComma = false;
        let depth = 0;
        while (j < tokens.length) {
          if (tokens[j].value === '(') depth++;
          else if (tokens[j].value === ')') {
            depth = Math.max(0, depth - 1);
            if (depth === 0 && tokens[j + 1]?.value === ',') {
              j += 2;
              foundComma = true;
              break;
            } else if (depth === 0) {
              break;
            }
          }
          j++;
        }
        if (!foundComma) break;
      }
    }

    if (TABLE_CLAUSES.has(upper)) {
      let tableIdx = i + 1;
      if (tableIdx < tokens.length && tokens[tableIdx].value.toUpperCase() === 'ONLY') {
        tableIdx++;
      }
      const tableTok = tokens[tableIdx];
      if (!tableTok || (tableTok.type !== 'identifier' && tableTok.type !== 'quoted-ident')) {
        continue;
      }
      let tableName = stripIdentifierQuotes(tableTok.value);
      let afterTableIdx = tableIdx + 1;
      // Handle schema-qualified `public.orders`
      if (
        tokens[afterTableIdx]?.value === '.' &&
        tokens[afterTableIdx + 1] &&
        (tokens[afterTableIdx + 1].type === 'identifier' ||
          tokens[afterTableIdx + 1].type === 'quoted-ident')
      ) {
        tableName = stripIdentifierQuotes(tokens[afterTableIdx + 1].value);
        afterTableIdx += 2;
      }
      referencedTables.add(tableName);
      aliases.set(tableName.toLowerCase(), tableName);

      let aliasTok: SqlToken | undefined = tokens[afterTableIdx];
      if (aliasTok && aliasTok.value.toUpperCase() === 'AS') {
        aliasTok = tokens[afterTableIdx + 1];
      }
      if (
        aliasTok &&
        (aliasTok.type === 'identifier' || aliasTok.type === 'quoted-ident') &&
        !NON_ALIAS_KEYWORDS.has(aliasTok.value.toUpperCase())
      ) {
        const aliasName = stripIdentifierQuotes(aliasTok.value);
        aliases.set(aliasName.toLowerCase(), tableName);
      }
    }
  }

  return { aliases, referencedTables, cteNames };
}

export function extractTableAliases(
  sql: string,
  dialect: SqlDialect = 'postgres'
): ParsedSqlContext {
  return extractTableAliasesFromTokens(tokenizeSql(sql, dialect));
}

function formatRowCount(rowCount: number | undefined): string | undefined {
  if (rowCount === undefined || !Number.isFinite(rowCount)) return undefined;
  return `${rowCount.toLocaleString('en-US')} rows`;
}

function columnSecondaryBadge(col: SqlColumnSchema): string | undefined {
  const parts: string[] = [];
  if (col.pk || col.primaryKey) parts.push('PK');
  const fkTarget = col.fk ?? col.references;
  if (fkTarget) parts.push(`FK→${fkTarget}`);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

function findTableCaseInsensitive(
  schema: SqlSchema | null | undefined,
  name: string
): SqlTableSchema | undefined {
  if (!schema) return undefined;
  const target = name.toLowerCase();
  return schema.tables.find((t) => t.name.toLowerCase() === target);
}

function isIdentContCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 95 || // _
    code === 36 // $
  );
}

function isIdentStartCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function isWordStartCode(code: number): boolean {
  return isIdentStartCode(code) || code === 36; // A-Z, a-z, _, $
}

function findTokenIndexAtCursor(tokens: readonly SqlToken[], safeCursor: number): number {
  if (safeCursor <= 0 || tokens.length === 0) return -1;
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const tok = tokens[mid];
    if (tok.start >= safeCursor) {
      hi = mid - 1;
    } else if (tok.end < safeCursor) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

function isCursorInCommentOrString(tok: SqlToken | undefined, safeCursor: number): boolean {
  if (!tok) return false;
  if (tok.type === 'comment') {
    // Cursor between the two chars of `--` or `/*` is still an operator in prefix tokenization
    return safeCursor > tok.start + 1;
  }
  if (tok.type === 'string') {
    const first = tok.value.charCodeAt(0);
    // Postgres E'...' or SQLite X'...' before the opening quote is an identifier in prefix tokenization
    if (first !== 39 && first !== 36 && safeCursor === tok.start + 1) {
      return false;
    }
    // Postgres dollar-quoted `$tag$...$tag$` before the closing `$` of the opening tag
    if (first === 36) {
      const secondDollar = tok.value.indexOf('$', 1);
      if (secondDollar !== -1 && safeCursor <= tok.start + secondDollar) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function matchDotBeforeCursor(
  sql: string,
  safeCursor: number
): { rawQualifier: string; partial: string } | null {
  let partialStart = safeCursor;
  while (partialStart > 0 && isIdentContCode(sql.charCodeAt(partialStart - 1))) {
    partialStart--;
  }
  if (partialStart === 0 || sql.charCodeAt(partialStart - 1) !== 46 /* '.' */) {
    return null;
  }
  const dotPos = partialStart - 1;
  if (dotPos === 0) return null;

  if (sql.charCodeAt(dotPos - 1) === 34 /* '"' */) {
    let qStart = dotPos - 2;
    while (qStart >= 0 && sql.charCodeAt(qStart) !== 34) {
      qStart--;
    }
    if (qStart < 0 || qStart === dotPos - 2) return null;
    return {
      rawQualifier: sql.slice(qStart + 1, dotPos - 1),
      partial: sql.slice(partialStart, safeCursor)
    };
  }

  let idStart = dotPos;
  while (idStart > 0 && isIdentContCode(sql.charCodeAt(idStart - 1))) {
    idStart--;
  }
  while (idStart < dotPos && !isIdentStartCode(sql.charCodeAt(idStart))) {
    idStart++;
  }
  if (idStart >= dotPos) return null;

  return {
    rawQualifier: sql.slice(idStart, dotPos),
    partial: sql.slice(partialStart, safeCursor)
  };
}

function matchWordBeforeCursor(sql: string, safeCursor: number): string {
  let wordStart = safeCursor;
  while (wordStart > 0 && isIdentContCode(sql.charCodeAt(wordStart - 1))) {
    wordStart--;
  }
  while (wordStart < safeCursor && !isWordStartCode(sql.charCodeAt(wordStart))) {
    wordStart++;
  }
  return wordStart < safeCursor ? sql.slice(wordStart, safeCursor) : '';
}

export function completeSqlFromTokens(
  sql: string,
  cursorOffset: number,
  tokens: readonly SqlToken[],
  schema?: SqlSchema | null,
  dialectOverride?: SqlDialect,
  maxItems = 40
): SqlCompletionItem[] {
  if (maxItems <= 0) return [];
  const dialect: SqlDialect = dialectOverride ?? schema?.dialect ?? 'postgres';
  const safeCursor = Math.max(0, Math.min(cursorOffset, sql.length));

  // Do not trigger inside comments or string literals
  const lastTokenIdx = findTokenIndexAtCursor(tokens, safeCursor);
  const lastRaw = lastTokenIdx >= 0 ? tokens[lastTokenIdx] : undefined;
  if (isCursorInCommentOrString(lastRaw, safeCursor)) {
    return [];
  }

  // 1. Check for `qualifier.partial` (e.g., `o.` or `orders.tot`)
  const dotMatch = matchDotBeforeCursor(sql, safeCursor);
  if (dotMatch) {
    if (!schema) return [];
    const parsedCtx = extractTableAliasesFromTokens(tokens);
    const rawQualifier = dotMatch.rawQualifier;
    const partial = dotMatch.partial;
    const partialLower = partial.toLowerCase();
    const replaceFrom = safeCursor - partial.length;
    const resolvedTableName = parsedCtx.aliases.get(rawQualifier.toLowerCase()) ?? rawQualifier;
    const tableSchema = findTableCaseInsensitive(schema, resolvedTableName);
    if (!tableSchema) return [];

    const items: SqlCompletionItem[] = [];
    for (const col of tableSchema.columns) {
      if (items.length >= maxItems) break;
      if (!partial || col.name.toLowerCase().startsWith(partialLower)) {
        items.push({
          label: col.name,
          insertText: col.name,
          kind: 'column',
          detail: col.type,
          badge: tableSchema.name,
          secondaryBadge: columnSecondaryBadge(col),
          description: col.comment,
          replaceFrom,
          replaceTo: safeCursor
        });
      }
    }
    return items;
  }

  // Extract current word prefix before cursor
  const prefix = matchWordBeforeCursor(sql, safeCursor);
  const prefixLower = prefix.toLowerCase();
  const replaceFrom = safeCursor - prefix.length;

  // Determine active SQL clause before cursor by walking backwards over non-ws/non-comment tokens
  let activeClause = '';
  let prevWord = '';
  let skipOne = Boolean(prefix);
  let foundPrevWord = false;
  for (let i = lastTokenIdx; i >= 0; i--) {
    const tok = tokens[i];
    if (tok.type === 'whitespace' || tok.type === 'comment') continue;
    if (skipOne) {
      skipOne = false;
      continue;
    }
    const u = tok.value.toUpperCase();
    if (!foundPrevWord) {
      prevWord = u;
      foundPrevWord = true;
    }
    if (
      TABLE_CLAUSES.has(u) ||
      u === 'SELECT' ||
      u === 'WHERE' ||
      u === 'ON' ||
      u === 'HAVING' ||
      u === 'GROUP' ||
      u === 'ORDER' ||
      u === 'SET' ||
      u === 'RETURNING' ||
      u === 'FILTER'
    ) {
      activeClause = u;
      break;
    }
    if (tok.value === ';') break;
  }

  const isTableClause =
    TABLE_CLAUSES.has(prevWord) || (TABLE_CLAUSES.has(activeClause) && prevWord === ',');

  // If no prefix typed and not right after `FROM`/`JOIN`/`.`, don't spam popup unprompted
  // and skip extracting table aliases altogether.
  if (!isTableClause && !prefix) {
    return [];
  }

  const matchesPrefix = (candidate: string): boolean => {
    if (!prefix) return true;
    return candidate.toLowerCase().startsWith(prefixLower);
  };

  const results: SqlCompletionItem[] = [];
  const seen = new Set<string>();
  const pushUnique = (item: SqlCompletionItem): boolean => {
    if (results.length >= maxItems) return true;
    const key = `${item.kind}:${item.label.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    results.push(item);
    return results.length >= maxItems;
  };

  // 2. Immediately after `FROM`, `JOIN`, `UPDATE`, `INTO`, `TABLE`: prioritize tables & CTEs
  if (isTableClause) {
    if (schema) {
      for (const tbl of schema.tables) {
        if (matchesPrefix(tbl.name)) {
          if (
            pushUnique({
              label: tbl.name,
              insertText: tbl.name,
              kind: 'table',
              detail: 'table',
              badge: formatRowCount(tbl.rowCount),
              replaceFrom,
              replaceTo: safeCursor
            })
          ) {
            return results;
          }
        }
      }
    }
    const parsedCtx = extractTableAliasesFromTokens(tokens);
    for (const cte of parsedCtx.cteNames) {
      if (matchesPrefix(cte)) {
        if (
          pushUnique({
            label: cte,
            insertText: cte,
            kind: 'cte',
            detail: 'CTE',
            replaceFrom,
            replaceTo: safeCursor
          })
        ) {
          return results;
        }
      }
    }
    return results;
  }

  // 3. Expression clauses (`SELECT`, `WHERE`, `ON`, `GROUP`, `HAVING`, `ORDER`, `SET`, `RETURNING`, `FILTER`):
  //    Suggest columns from referenced tables first, then other schema tables/columns, then functions, then keywords.
  if (schema) {
    const parsedCtx = extractTableAliasesFromTokens(tokens);
    const refLower = new Set<string>();
    for (const t of parsedCtx.referencedTables) {
      refLower.add(t.toLowerCase());
    }

    const otherTables: SqlTableSchema[] = [];
    for (const tbl of schema.tables) {
      if (refLower.has(tbl.name.toLowerCase())) {
        for (const col of tbl.columns) {
          if (matchesPrefix(col.name)) {
            if (
              pushUnique({
                label: col.name,
                insertText: col.name,
                kind: 'column',
                detail: col.type,
                badge: tbl.name,
                secondaryBadge: columnSecondaryBadge(col),
                description: col.comment,
                replaceFrom,
                replaceTo: safeCursor
              })
            ) {
              return results;
            }
          }
        }
      } else {
        otherTables.push(tbl);
      }
    }

    for (const tbl of otherTables) {
      for (const col of tbl.columns) {
        if (matchesPrefix(col.name)) {
          if (
            pushUnique({
              label: col.name,
              insertText: col.name,
              kind: 'column',
              detail: col.type,
              badge: tbl.name,
              secondaryBadge: columnSecondaryBadge(col),
              description: col.comment,
              replaceFrom,
              replaceTo: safeCursor
            })
          ) {
            return results;
          }
        }
      }
    }

    for (const tbl of schema.tables) {
      if (matchesPrefix(tbl.name)) {
        if (
          pushUnique({
            label: tbl.name,
            insertText: tbl.name,
            kind: 'table',
            detail: 'table',
            badge: formatRowCount(tbl.rowCount),
            replaceFrom,
            replaceTo: safeCursor
          })
        ) {
          return results;
        }
      }
    }

    if (schema.functions) {
      for (const fn of schema.functions) {
        if (matchesPrefix(fn.name)) {
          if (
            pushUnique({
              label: fn.name,
              insertText: `${fn.name}(`,
              kind: 'function',
              detail: fn.signature,
              description: fn.description,
              replaceFrom,
              replaceTo: safeCursor
            })
          ) {
            return results;
          }
        }
      }
    }
  }

  // 4. Built-in SQL functions
  for (const fnName of getSqlBuiltinFunctions()) {
    if (matchesPrefix(fnName)) {
      if (
        pushUnique({
          label: fnName,
          insertText: `${fnName}(`,
          kind: 'function',
          detail: 'SQL function',
          replaceFrom,
          replaceTo: safeCursor
        })
      ) {
        return results;
      }
    }
  }

  // 5. Dialect keywords
  for (const kw of getDialectKeywords(dialect)) {
    if (matchesPrefix(kw)) {
      if (
        pushUnique({
          label: kw,
          insertText: kw,
          kind: 'keyword',
          detail: dialect === 'postgres' ? 'PostgreSQL' : 'SQLite',
          replaceFrom,
          replaceTo: safeCursor
        })
      ) {
        return results;
      }
    }
  }

  return results;
}

export function completeSql(
  sql: string,
  cursorOffset: number,
  schema?: SqlSchema | null,
  dialectOverride?: SqlDialect,
  maxItems = 40
): SqlCompletionItem[] {
  const dialect: SqlDialect = dialectOverride ?? schema?.dialect ?? 'postgres';
  return completeSqlFromTokens(
    sql,
    cursorOffset,
    tokenizeSql(sql, dialect),
    schema,
    dialect,
    maxItems
  );
}
