/**
 * @innovatorved/code-lab — High-Performance Cross-File Search & Replace Core
 * ============================================================================
 * Pure TypeScript implementation of workspace-wide text search and atomic multi-file
 * replacements. Supports regex, whole-word, case-sensitive matching, glob filtering,
 * line/column coordinate extraction, and match highlight snippets.
 *
 * Strict leaf module: fully typed, zero explicit any, zero empty catches.
 */

import { MAX_GLOB_PATTERN_LENGTH, matchGlobLinear } from '@code-lab/core';

export interface SearchOptions {
  query?: string;
  replacement?: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  isRegex?: boolean;
  include?: string;
  includeGlob?: string;
  includePattern?: string | string[];
  exclude?: string;
  excludeGlob?: string;
  excludePattern?: string | string[];
  maxMatches?: number;
  maxMatchesPerFile?: number;
  targetFiles?: string[];
  preserveCase?: boolean;
  excludeMatches?: Array<{ file: string; line: number; col: number }>;
}

export interface SearchMatchItem {
  line: number;
  col: number;
  column?: number;
  length: number;
  matchText?: string;
  lineText: string;
  beforeSnippet?: string;
  afterSnippet?: string;
  matchIndex?: number;
  matchEndIndex?: number;
}

export interface SearchMatchGroup {
  file: string;
  matches: SearchMatchItem[];
}

export interface SearchResult extends Array<SearchMatchGroup> {
  matches: SearchMatchGroup[];
  totalMatches: number;
  fileCount: number;
  filesCount: number;
  query: string;
  durationMs?: number;
  error?: string;
}

export interface ReplaceResult {
  updatedFiles: Record<string, string>;
  files: Record<string, string>;
  replacedCount: number;
  filesAffected: string[];
  filesModified: number;
}

/**
 * Escapes regex special characters in a literal string.
 */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isUpperLetter(ch: string): boolean {
  return ch >= 'A' && ch <= 'Z';
}

function isLowerLetter(ch: string): boolean {
  return ch >= 'a' && ch <= 'z';
}

function isAsciiLetter(ch: string): boolean {
  return isUpperLetter(ch) || isLowerLetter(ch);
}

function setFirstLetterCase(text: string, upper: boolean): string {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (isAsciiLetter(ch)) {
      return text.slice(0, i) + (upper ? ch.toUpperCase() : ch.toLowerCase()) + text.slice(i + 1);
    }
  }
  return text;
}

/**
 * Adapts the letter casing of `replacement` to match the casing pattern of `matchText`.
 * Pure and side-effect free: supports ALL UPPERCASE, all lowercase, Title Case,
 * PascalCase, and camelCase patterns.
 */
export function applyPreserveCase(matchText: string, replacement: string): string {
  if (!matchText || !replacement) return replacement;

  let firstLetter = '';
  let letterCount = 0;
  let upperCount = 0;
  let lowerCount = 0;
  for (let i = 0; i < matchText.length; i++) {
    const ch = matchText[i];
    if (isAsciiLetter(ch)) {
      if (!firstLetter) firstLetter = ch;
      letterCount++;
      if (isUpperLetter(ch)) upperCount++;
      else lowerCount++;
    }
  }

  if (letterCount === 0) return replacement;

  if (lowerCount === 0 && (letterCount > 1 || replacement.length === 1)) {
    return replacement.toUpperCase();
  }

  if (upperCount === 0) {
    return replacement.toLowerCase();
  }

  let repHasUpper = false;
  let repHasLower = false;
  for (let i = 0; i < replacement.length; i++) {
    const ch = replacement[i];
    if (isUpperLetter(ch)) repHasUpper = true;
    else if (isLowerLetter(ch)) repHasLower = true;
  }
  const repIsMixed = repHasUpper && repHasLower;
  const firstIsUpper = isUpperLetter(firstLetter);

  if (firstIsUpper && upperCount === 1) {
    if (repIsMixed) {
      return setFirstLetterCase(replacement, true);
    }
    return setFirstLetterCase(replacement.toLowerCase(), true);
  }

  if (!firstIsUpper) {
    if (repIsMixed) {
      return setFirstLetterCase(replacement, false);
    }
    return replacement.toLowerCase();
  }

  if (repIsMixed) {
    return setFirstLetterCase(replacement, true);
  }
  if (/[_\-\s]/.test(replacement)) {
    return replacement
      .toLowerCase()
      .replace(/(^|[_\-\s]+)([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
  }
  return setFirstLetterCase(replacement.toLowerCase(), true);
}

function expandRegexReplacement(
  replacement: string,
  matched: RegExpExecArray,
  lineText: string,
  matchIndex: number
): string {
  if (!replacement.includes('$')) return replacement;
  const maxGroup = matched.length - 1;
  const groups = matched.groups;
  return replacement.replace(
    /\$(?:\$|&|`|'|<([^>]+)>|(\d{1,2}))/g,
    (token: string, namedGroup?: string, numGroup?: string): string => {
      if (token === '$$') return '$';
      if (token === '$&') return matched[0];
      if (token === '$`') return lineText.slice(0, matchIndex);
      if (token === "$'") return lineText.slice(matchIndex + matched[0].length);
      if (namedGroup !== undefined) {
        if (!groups) return token;
        return Object.hasOwn(groups, namedGroup) ? (groups[namedGroup] ?? '') : '';
      }
      if (numGroup !== undefined) {
        const n = Number(numGroup);
        if (n >= 1 && n <= maxGroup) {
          return matched[n] ?? '';
        }
        if (numGroup.length === 2) {
          const first = Number(numGroup[0]);
          if (first >= 1 && first <= maxGroup) {
            return (matched[first] ?? '') + numGroup[1];
          }
        }
        return token;
      }
      return token;
    }
  );
}

/**
 * Computes the exact replacement text for a single matched slice, supporting regex
 * capture groups and Preserve Case. Pure and side-effect free so sidebar previews
 * and `replaceInFiles` always produce identical text.
 */
export function computeMatchReplacement(
  matchText: string,
  query: string,
  replacement: string,
  options?: SearchOptions,
  contextOrRegex?: { lineText: string; matchIndex: number } | RegExp | null,
  compiledRegex?: RegExp | null
): string {
  const opts = options || {};
  const isRegex = Boolean(opts.regex || opts.isRegex);
  const isCaseSensitive = Boolean(opts.caseSensitive);
  const isWholeWord = Boolean(opts.wholeWord);
  const preserveCase = Boolean(opts.preserveCase);

  const context =
    contextOrRegex && !(contextOrRegex instanceof RegExp) ? contextOrRegex : null;
  const providedRegex =
    compiledRegex || (contextOrRegex instanceof RegExp ? contextOrRegex : null);

  let rawReplacement = replacement;
  if (isRegex && query) {
    try {
      const patternStr = isWholeWord ? `\\b(?:${query})\\b` : query;
      if (
        context &&
        typeof context.lineText === 'string' &&
        typeof context.matchIndex === 'number' &&
        context.matchIndex >= 0 &&
        context.matchIndex <= context.lineText.length
      ) {
        const { lineText, matchIndex } = context;
        const stickyRx =
          providedRegex && providedRegex.sticky
            ? providedRegex
            : new RegExp(patternStr, isCaseSensitive ? 'y' : 'iy');
        stickyRx.lastIndex = matchIndex;
        const matched = stickyRx.exec(lineText);
        if (matched && matched.index === matchIndex && matched[0] === matchText) {
          rawReplacement = expandRegexReplacement(replacement, matched, lineText, matchIndex);
        } else {
          return matchText;
        }
      } else {
        const singleRx =
          providedRegex && !providedRegex.sticky
            ? providedRegex
            : new RegExp(patternStr, isCaseSensitive ? '' : 'i');
        rawReplacement = matchText.replace(singleRx, replacement);
      }
    } catch (err) {
      void err;
      rawReplacement = replacement;
    }
  }

  return preserveCase ? applyPreserveCase(matchText, rawReplacement) : rawReplacement;
}

/**
 * Normalizes a virtual workspace path (POSIX forward-slashes, no leading ./ or /).
 */
export function normalizeSearchPath(filePath: string): string {
  let p = filePath.replace(/\\/g, '/');
  while (p.startsWith('./')) {
    p = p.slice(2);
  }
  while (p.startsWith('/')) {
    p = p.slice(1);
  }
  return p;
}

const MAX_COMMA_SUBPATTERNS = 64;

interface CompiledGlobEntry {
  matchAll: boolean;
  normPattern: string;
  hasWildcard: boolean;
  hasSlash: boolean;
}

interface CompiledGlobFilter {
  matchAll: boolean;
  entries: CompiledGlobEntry[];
}

interface SearchRunnerCore {
  compileGlobFilter: (filter?: string | string[]) => CompiledGlobFilter | null;
  matchesCompiledFilter: (normPath: string, compiled: CompiledGlobFilter) => boolean;
  searchInFiles: (
    files: Record<string, string>,
    queryOrOptions: string | SearchOptions,
    optionsOrUndefined?: SearchOptions
  ) => SearchResult;
}

function __createSearchRunner(
  maxGlobLen: number,
  maxCommaSubpatterns: number,
  globMatchFn: (targetPath: string, pattern: string) => boolean
): SearchRunnerCore {
  function escRx(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normPath(filePath: string): string {
    let p = filePath.replace(/\\/g, '/');
    while (p.startsWith('./')) p = p.slice(2);
    while (p.startsWith('/')) p = p.slice(1);
    return p;
  }

  function pushPat(pattern: string, out: CompiledGlobEntry[]): boolean {
    if (!pattern || pattern === '*' || pattern === '**') {
      out.push({ matchAll: true, normPattern: '', hasWildcard: false, hasSlash: false });
      return true;
    }
    if (pattern.length > maxGlobLen) return false;
    if (pattern.includes(',')) {
      const subPatterns = pattern
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (subPatterns.length > maxCommaSubpatterns) return false;
      if (subPatterns.length > 1) {
        let anyMatchAll = false;
        for (const sub of subPatterns) {
          if (pushPat(sub, out)) anyMatchAll = true;
        }
        return anyMatchAll;
      }
    }
    const normPattern = normPath(pattern.trim());
    out.push({
      matchAll: false,
      normPattern,
      hasWildcard: normPattern.includes('*') || normPattern.includes('?'),
      hasSlash: normPattern.includes('/')
    });
    return false;
  }

  function compileFilter(filter?: string | string[]): CompiledGlobFilter | null {
    if (!filter) return null;
    const entries: CompiledGlobEntry[] = [];
    let matchAll = false;
    if (Array.isArray(filter)) {
      for (const f of filter) {
        if (pushPat(f, entries)) matchAll = true;
      }
    } else if (pushPat(filter, entries)) {
      matchAll = true;
    }
    return { matchAll, entries };
  }

  function matchesFilter(np: string, compiled: CompiledGlobFilter): boolean {
    if (compiled.matchAll) return true;
    let baseName: string | null = null;
    for (let i = 0; i < compiled.entries.length; i++) {
      const entry = compiled.entries[i];
      if (entry.matchAll || entry.normPattern === np) return true;
      if (!entry.hasWildcard) {
        if (np.includes(entry.normPattern)) return true;
        continue;
      }
      if (globMatchFn(np, entry.normPattern)) return true;
      if (!entry.hasSlash) {
        if (baseName === null) {
          const slashIdx = np.lastIndexOf('/');
          baseName = slashIdx === -1 ? np : np.slice(slashIdx + 1) || np;
        }
        if (globMatchFn(baseName, entry.normPattern)) return true;
      }
    }
    return false;
  }

  function makeResult(
    groups: SearchMatchGroup[],
    totalMatches: number,
    fileCount: number,
    query: string,
    durationMs: number,
    error?: string
  ): SearchResult {
    const arr = [...groups];
    return Object.assign(arr, {
      matches: groups,
      totalMatches,
      fileCount,
      filesCount: fileCount,
      query,
      durationMs,
      error
    }) as SearchResult;
  }

  function runSearch(
    files: Record<string, string>,
    queryOrOptions: string | SearchOptions,
    optionsOrUndefined?: SearchOptions
  ): SearchResult {
    const startTime = Date.now();
    let query = '';
    let opts: SearchOptions = {};

    if (typeof queryOrOptions === 'string') {
      query = queryOrOptions;
      opts = optionsOrUndefined || {};
    } else if (queryOrOptions && typeof queryOrOptions === 'object') {
      opts = queryOrOptions;
      query = opts.query || '';
    }

    if (!query) {
      return makeResult([], 0, 0, query, Date.now() - startTime);
    }

    const isCaseSensitive = Boolean(opts.caseSensitive);
    const isWholeWord = Boolean(opts.wholeWord);
    const isRegex = Boolean(opts.regex || opts.isRegex);
    const maxMatches = opts.maxMatches ?? 10000;
    const maxMatchesPerFile = opts.maxMatchesPerFile ?? 1000;

    const includeFilter = compileFilter(opts.include || opts.includeGlob || opts.includePattern);
    const excludeFilter = compileFilter(opts.exclude || opts.excludeGlob || opts.excludePattern);
    const targetFileSet = Array.isArray(opts.targetFiles) ? new Set(opts.targetFiles) : null;

    let patternStr = isRegex ? query : escRx(query);
    if (isWholeWord) {
      patternStr = `\\b(?:${patternStr})\\b`;
    }

    let regex: RegExp = /(?:)/;
    let preCheckRegex: RegExp | null = null;
    const useIndexOfPreCheck = !isRegex && !isWholeWord && isCaseSensitive;
    try {
      regex = new RegExp(patternStr, isCaseSensitive ? 'g' : 'gi');
      if (!useIndexOfPreCheck && !(isRegex && patternStr.includes('(?<'))) {
        preCheckRegex = new RegExp(patternStr, isCaseSensitive ? 'm' : 'im');
      }
    } catch (err) {
      const _err = err;
      const msg =
        typeof _err === 'object' && _err && 'message' in _err
          ? String((_err as { message: unknown }).message)
          : 'Invalid regular expression';
      return makeResult([], 0, 0, query, Date.now() - startTime, msg);
    }

    const matchedGroups: SearchMatchGroup[] = [];
    let totalMatches = 0;

    for (const [filePath, content] of Object.entries(files)) {
      if (targetFileSet && !targetFileSet.has(filePath)) continue;
      if (includeFilter || excludeFilter) {
        const np = normPath(filePath);
        if (includeFilter && !matchesFilter(np, includeFilter)) continue;
        if (excludeFilter && matchesFilter(np, excludeFilter)) continue;
      }

      if (useIndexOfPreCheck) {
        if (content.indexOf(query) === -1) continue;
      } else if (preCheckRegex && !preCheckRegex.test(content)) {
        continue;
      }

      const fileMatches: SearchMatchItem[] = [];
      const lines = content.split('\n');

      for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const lineText = lines[lineIndex];
        regex.lastIndex = 0;
        let m: RegExpExecArray | null = null;

        while ((m = regex.exec(lineText)) !== null) {
          const matchLen = m[0].length;
          const col = m.index + 1;
          fileMatches.push({
            line: lineIndex + 1,
            col,
            column: col,
            length: matchLen,
            matchText: m[0],
            lineText,
            beforeSnippet: lineText.slice(0, m.index),
            afterSnippet: lineText.slice(m.index + matchLen),
            matchIndex: m.index,
            matchEndIndex: m.index + matchLen
          });
          totalMatches++;

          if (fileMatches.length >= maxMatchesPerFile || totalMatches >= maxMatches) {
            break;
          }

          if (matchLen === 0) {
            regex.lastIndex++;
            if (regex.lastIndex > lineText.length) {
              break;
            }
          }
        }

        if (fileMatches.length >= maxMatchesPerFile || totalMatches >= maxMatches) {
          break;
        }
      }

      if (fileMatches.length > 0) {
        matchedGroups.push({
          file: filePath,
          matches: fileMatches
        });
      }

      if (totalMatches >= maxMatches) {
        break;
      }
    }

    return makeResult(
      matchedGroups,
      totalMatches,
      matchedGroups.length,
      query,
      Date.now() - startTime
    );
  }

  return {
    compileGlobFilter: compileFilter,
    matchesCompiledFilter: matchesFilter,
    searchInFiles: runSearch
  };
}

const _hostSearchCore = __createSearchRunner(
  MAX_GLOB_PATTERN_LENGTH,
  MAX_COMMA_SUBPATTERNS,
  matchGlobLinear
);

const compileGlobFilter = _hostSearchCore.compileGlobFilter;
const matchesCompiledFilter = _hostSearchCore.matchesCompiledFilter;

/**
 * Matches a file path against a glob or literal substring filter.
 * Supports comma-separated patterns (e.g. `*.ts, *.js`).
 */
export function matchesGlob(filePath: string, pattern: string): boolean {
  if (!pattern || pattern === '*' || pattern === '**') return true;
  const compiled = compileGlobFilter(pattern);
  if (!compiled) return true;
  return matchesCompiledFilter(normalizeSearchPath(filePath), compiled);
}

/**
 * Searches across a map of virtual files for matching text or regex patterns.
 */
export function searchInFiles(
  files: Record<string, string>,
  queryOrOptions: string | SearchOptions,
  optionsOrUndefined?: SearchOptions
): SearchResult {
  return _hostSearchCore.searchInFiles(files, queryOrOptions, optionsOrUndefined);
}

/**
 * Replaces occurrences of a query pattern across virtual workspace files.
 */
export function replaceInFiles(
  files: Record<string, string>,
  arg2: string | SearchOptions,
  arg3?: string,
  arg4?: SearchOptions | string[]
): ReplaceResult {
  let query = '';
  let replacement = typeof arg3 === 'string' ? arg3 : '';
  let opts: SearchOptions = {};
  let targetFiles: string[] | undefined = undefined;

  if (typeof arg2 === 'string') {
    query = arg2;
    if (Array.isArray(arg4)) {
      targetFiles = arg4;
    } else if (arg4 && typeof arg4 === 'object') {
      opts = arg4;
      targetFiles = opts.targetFiles;
    }
  } else if (arg2 && typeof arg2 === 'object') {
    opts = arg2;
    query = opts.query || '';
    if (typeof arg3 !== 'string' && typeof opts.replacement === 'string') {
      replacement = opts.replacement;
    }
    if (Array.isArray(arg4)) {
      targetFiles = arg4;
    } else {
      targetFiles = opts.targetFiles;
    }
  }

  if (!query) {
    const copy = { ...files };
    return {
      updatedFiles: copy,
      files: copy,
      replacedCount: 0,
      filesAffected: [],
      filesModified: 0
    };
  }

  const isCaseSensitive = Boolean(opts.caseSensitive);
  const isWholeWord = Boolean(opts.wholeWord);
  const isRegex = Boolean(opts.regex || opts.isRegex);
  const preserveCase = Boolean(opts.preserveCase);
  const excludeMatchSet =
    Array.isArray(opts.excludeMatches) && opts.excludeMatches.length > 0
      ? new Set(opts.excludeMatches.map((em) => `${em.file}\0${em.line}\0${em.col}`))
      : null;

  const includeFilter = compileGlobFilter(opts.include || opts.includeGlob || opts.includePattern);
  const excludeFilter = compileGlobFilter(opts.exclude || opts.excludeGlob || opts.excludePattern);
  const targetFileSet = Array.isArray(targetFiles) ? new Set(targetFiles) : null;

  let patternStr = isRegex ? query : escapeRegex(query);
  if (isWholeWord) {
    patternStr = `\\b(?:${patternStr})\\b`;
  }

  let regex: RegExp = /(?:)/;
  let preCheckRegex: RegExp | null = null;
  let singleReplaceRegex: RegExp | null = null;
  const useIndexOfPreCheck = !isRegex && !isWholeWord && isCaseSensitive;
  try {
    regex = new RegExp(patternStr, isCaseSensitive ? 'g' : 'gi');
    if (!useIndexOfPreCheck && !(isRegex && patternStr.includes('(?<'))) {
      preCheckRegex = new RegExp(patternStr, isCaseSensitive ? 'm' : 'im');
    }
    if (isRegex) {
      singleReplaceRegex = new RegExp(patternStr, isCaseSensitive ? 'y' : 'iy');
    }
  } catch (err) {
    void err;
    const copy = { ...files };
    return {
      updatedFiles: copy,
      files: copy,
      replacedCount: 0,
      filesAffected: [],
      filesModified: 0
    };
  }

  const replaceOpts: SearchOptions = {
    regex: isRegex,
    caseSensitive: isCaseSensitive,
    wholeWord: isWholeWord,
    preserveCase
  };

  const updatedFiles: Record<string, string> = { ...files };
  const filesAffected: string[] = [];
  let replacedCount = 0;

  for (const [filePath, content] of Object.entries(files)) {
    if (targetFileSet && !targetFileSet.has(filePath)) continue;
    if (includeFilter || excludeFilter) {
      const normPath = normalizeSearchPath(filePath);
      if (includeFilter && !matchesCompiledFilter(normPath, includeFilter)) continue;
      if (excludeFilter && matchesCompiledFilter(normPath, excludeFilter)) continue;
    }

    if (useIndexOfPreCheck) {
      if (content.indexOf(query) === -1) continue;
    } else if (preCheckRegex && !preCheckRegex.test(content)) {
      continue;
    }

    const lines = content.split('\n');
    let countInFile = 0;
    const newLines: string[] = [];

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const lineText = lines[lineIdx];
      regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      let lastPos = 0;
      let rebuilt = '';
      let lineReplaced = 0;

      while ((m = regex.exec(lineText)) !== null) {
        const matchStart = m.index;
        const matchText = m[0];
        const matchEnd = matchStart + matchText.length;
        const col = matchStart + 1;
        const isExcluded =
          excludeMatchSet !== null && excludeMatchSet.has(`${filePath}\0${lineIdx + 1}\0${col}`);

        if (!isExcluded) {
          const rep = computeMatchReplacement(
            matchText,
            query,
            replacement,
            replaceOpts,
            { lineText, matchIndex: matchStart },
            singleReplaceRegex
          );
          if (rep !== matchText) {
            rebuilt += lineText.slice(lastPos, matchStart) + rep;
            lastPos = matchEnd;
            lineReplaced++;
          }
        }

        if (matchText.length === 0) {
          regex.lastIndex++;
          if (regex.lastIndex > lineText.length) {
            break;
          }
        }
      }

      if (lineReplaced > 0) {
        rebuilt += lineText.slice(lastPos);
        newLines.push(rebuilt);
        countInFile += lineReplaced;
      } else {
        newLines.push(lineText);
      }
    }

    if (countInFile > 0) {
      updatedFiles[filePath] = newLines.join('\n');
      filesAffected.push(filePath);
      replacedCount += countInFile;
    }
  }

  return {
    updatedFiles,
    files: updatedFiles,
    replacedCount,
    filesAffected,
    filesModified: filesAffected.length
  };
}

/**
 * Returns self-contained JavaScript source for a Blob-backed Search Web Worker.
 * Reuses `__createSearchRunner` (pre-compiled glob filtering, Set-based
 * `targetFiles` checks, and whole-file pre-checks) with zero logic duplication.
 */
export function createSearchWorkerSource(): string {
  return `'use strict';
const __createSearchRunner=(${__createSearchRunner.toString()});
const __matchGlobLinear=(${matchGlobLinear.toString()});
const __core=__createSearchRunner(${MAX_GLOB_PATTERN_LENGTH},${MAX_COMMA_SUBPATTERNS},__matchGlobLinear);
let __files=Object.create(null);
self.onmessage=function(ev){
  const msg=ev&&ev.data;
  if(!msg||typeof msg!=='object')return;
  if(msg.type==='init'){
    __files=Object.create(null);
    const src=msg.files;
    if(src&&typeof src==='object'){const ks=Object.keys(src);for(let i=0;i<ks.length;i++)__files[ks[i]]=String(src[ks[i]]??'');}
    return;
  }
  if(msg.type==='delta'){
    if(Array.isArray(msg.del))for(let i=0;i<msg.del.length;i++)delete __files[msg.del[i]];
    if(Array.isArray(msg.set))for(let i=0;i<msg.set.length;i++){const pair=msg.set[i];if(Array.isArray(pair)&&pair.length>=2)__files[pair[0]]=String(pair[1]??'');}
    return;
  }
  if(msg.type==='search'){
    const r=__core.searchInFiles(__files,msg.options);
    self.postMessage({type:'result',requestId:msg.requestId,result:{matches:r.matches,totalMatches:r.totalMatches,fileCount:r.fileCount,filesCount:r.filesCount,query:r.query,durationMs:r.durationMs,error:r.error}});
  }
};
`;
}
