/**
 * @innovatorved/code-lab — Browser-Safe Emmet 2.0 Adapter
 *
 * Wraps the official `emmet` package (bundled strictly inside the lazy
 * `dist/chunks/intellisense.js` chunk) for HTML, JSX/TSX, CSS, SCSS, and Less
 * abbreviation extraction, context validation, expansion, and Monaco snippet
 * tab-stop normalization.
 */

import expandAbbreviation, { extract, type Cache, type UserConfig } from 'emmet';
import type { MonacoPositionLike, MonacoTextModelLike } from './intellisense-meta';

export type EmmetSyntax = 'html' | 'jsx' | 'css' | 'scss' | 'less';

export interface EmmetExpansionResult {
  abbreviation: string;
  expanded: string;
  preview: string;
  startColumn: number;
  endColumn: number;
  syntax: EmmetSyntax;
}

const STYLESHEET_SYNTAXES = new Set<EmmetSyntax>(['css', 'scss', 'less']);

const COMMON_HTML_TAGS = new Set<string>([
  'a',
  'abbr',
  'address',
  'area',
  'article',
  'aside',
  'audio',
  'b',
  'base',
  'bdi',
  'bdo',
  'blockquote',
  'body',
  'br',
  'button',
  'canvas',
  'caption',
  'cite',
  'code',
  'col',
  'colgroup',
  'data',
  'datalist',
  'dd',
  'del',
  'details',
  'dfn',
  'dialog',
  'div',
  'dl',
  'dt',
  'em',
  'embed',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hgroup',
  'hr',
  'html',
  'i',
  'iframe',
  'img',
  'input',
  'ins',
  'kbd',
  'label',
  'legend',
  'li',
  'link',
  'main',
  'map',
  'mark',
  'menu',
  'meta',
  'meter',
  'nav',
  'noscript',
  'object',
  'ol',
  'optgroup',
  'option',
  'output',
  'p',
  'picture',
  'pre',
  'progress',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'script',
  'search',
  'section',
  'select',
  'slot',
  'small',
  'source',
  'span',
  'strong',
  'style',
  'sub',
  'summary',
  'sup',
  'svg',
  'table',
  'tbody',
  'td',
  'template',
  'textarea',
  'tfoot',
  'th',
  'thead',
  'time',
  'title',
  'tr',
  'track',
  'u',
  'ul',
  'var',
  'video',
  'wbr'
]);

/**
 * Common stylesheet shorthand aliases (such as `fdc` for `flex-direction: column`)
 * layered on top of Emmet's built-in CSS snippet registry.
 */
const STYLESHEET_EXTRA_SNIPPETS: Record<string, string> = {
  fdc: 'flex-direction:column',
  fdr: 'flex-direction:row',
  fdcr: 'flex-direction:column-reverse',
  fdrr: 'flex-direction:row-reverse',
  jcsb: 'justify-content:space-between',
  jcsa: 'justify-content:space-around',
  jcse: 'justify-content:space-evenly'
};

const emmetCaches: Record<EmmetSyntax, Cache> = {
  html: {},
  jsx: {},
  css: {},
  scss: {},
  less: {}
};

export function escapeSnippetText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\$/g, '\\$');
}

function escapeSnippetPlaceholder(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/\}/g, '\\}');
}

/**
 * Converts a Monaco TextMate snippet string into clean plain-text code
 * suitable for hover/completion documentation previews.
 */
export function formatSnippetPreview(snippet: string): string {
  // Protect escaped sequences (`\\`, `\$`, `\}`) so tab-stop patterns never
  // strip escaped literal `$` or `}` characters.
  const BS = '\u0000BS\u0000';
  const DL = '\u0000DL\u0000';
  const RB = '\u0000RB\u0000';
  let out = snippet.replace(/\\\\/g, BS).replace(/\\\$/g, DL).replace(/\\\}/g, RB);
  for (let pass = 0; pass < 4; pass++) {
    const next = out
      .replace(/\$\{\d+:([^}]*)\}/g, '$1')
      .replace(/\$\{\d+\}/g, '')
      .replace(/\$\d+/g, '');
    if (next === out) break;
    out = next;
  }
  return out.split(RB).join('}').split(DL).join('$').split(BS).join('\\');
}

/**
 * Expands a raw Emmet abbreviation for the given syntax and normalizes tab stops
 * into Monaco snippet syntax (`${1}`, `${1:placeholder}`, `$0`).
 */
export function expandEmmetAbbreviation(
  abbr: string,
  syntax: EmmetSyntax
): { expanded: string; preview: string } | null {
  const clean = String(abbr || '').trim();
  if (!clean) return null;

  const isStylesheet = STYLESHEET_SYNTAXES.has(syntax);
  const indexMap = new Map<number, number>();
  let nextIndex = 1;
  let hasZeroStop = false;
  const fieldState: { lastEmptyToken: string | null } = { lastEmptyToken: null };
  const fieldCounts = new Map<number, number>();

  const fieldOutput = (index: number, placeholder: string): string => {
    if (index === 0 && !placeholder) {
      hasZeroStop = true;
      return '$0';
    }
    let mapped = indexMap.get(index);
    if (mapped === undefined) {
      mapped = nextIndex++;
      indexMap.set(index, mapped);
    }
    fieldCounts.set(mapped, (fieldCounts.get(mapped) || 0) + 1);
    if (placeholder) {
      fieldState.lastEmptyToken = null;
      return `\${${mapped}:${escapeSnippetPlaceholder(placeholder)}}`;
    }
    const token = `\${${mapped}}`;
    fieldState.lastEmptyToken = token;
    return token;
  };

  const config: UserConfig = isStylesheet
    ? {
        type: 'stylesheet',
        syntax,
        cache: emmetCaches[syntax],
        snippets: STYLESHEET_EXTRA_SNIPPETS,
        options: {
          'output.field': fieldOutput,
          'output.text': escapeSnippetText,
          'stylesheet.strictMatch': false
        }
      }
    : {
        type: 'markup',
        syntax: syntax === 'jsx' ? 'jsx' : 'html',
        cache: emmetCaches[syntax],
        options: {
          'output.indent': '  ',
          'output.field': fieldOutput,
          'output.text': escapeSnippetText,
          ...(syntax === 'jsx'
            ? {
                'jsx.enabled': true,
                'output.selfClosingStyle': 'xhtml',
                'markup.attributes': {
                  class: 'className',
                  'class*': 'className',
                  for: 'htmlFor'
                }
              }
            : {})
        }
      };

  let expanded = '';
  try {
    expanded = expandAbbreviation(clean, config);
  } catch (_err) {
    void _err;
    return null;
  }

  if (!expanded || !expanded.trim() || expanded.trim() === clean) {
    return null;
  }

  // Reject Emmet stylesheet fallback that turns arbitrary unknown identifiers
  // like `notarealprop` into `notarealprop: $0;`.
  if (isStylesheet) {
    const trimmed = expanded.trim();
    if (
      /^[a-zA-Z_-]+$/.test(clean) &&
      (trimmed === `${clean}: $0;` || trimmed === `${clean}: \${1};` || trimmed === `${clean}: ;`)
    ) {
      return null;
    }
  }

  // Promote a single trailing empty tabstop to `$0` when there are multiple stops
  // (e.g. `html:5` body cursor) and no explicit `$0` was emitted.
  if (!isStylesheet && !hasZeroStop) {
    const trailingToken = fieldState.lastEmptyToken;
    if (trailingToken && nextIndex > 2) {
      const lastMapped = nextIndex - 1;
      if ((fieldCounts.get(lastMapped) || 0) === 1) {
        const lastPos = expanded.lastIndexOf(trailingToken);
        if (lastPos >= 0) {
          expanded =
            expanded.slice(0, lastPos) + '$0' + expanded.slice(lastPos + trailingToken.length);
          hasZeroStop = true;
        }
      }
    }
    if (!hasZeroStop && nextIndex === 1) {
      expanded = `${expanded}$0`;
    }
  }

  const preview = formatSnippetPreview(expanded);
  if (!preview.trim()) return null;

  return { expanded, preview };
}

function getTextBeforePosition(
  model: MonacoTextModelLike,
  position: MonacoPositionLike,
  maxLines = 200
): string {
  const startLine = Math.max(1, position.lineNumber - maxLines);
  const parts: string[] = [];
  for (let ln = startLine; ln < position.lineNumber; ln++) {
    parts.push(String(model.getLineContent(ln) || ''));
  }
  const currentLine = String(model.getLineContent(position.lineNumber) || '');
  parts.push(currentLine.slice(0, Math.max(0, position.column - 1)));
  return parts.join('\n');
}

function isInsideHtmlCommentOrTag(textBefore: string): boolean {
  const lastCommentOpen = textBefore.lastIndexOf('<!--');
  const lastCommentClose = textBefore.lastIndexOf('-->');
  if (lastCommentOpen > lastCommentClose) return true;

  // Check if cursor is inside an unclosed `<script>` or `<style>` block
  const lower = textBefore.toLowerCase();
  const lastScriptOpen = lower.lastIndexOf('<script');
  const lastScriptClose = lower.lastIndexOf('</script');
  if (lastScriptOpen > lastScriptClose) return true;

  const lastStyleOpen = lower.lastIndexOf('<style');
  const lastStyleClose = lower.lastIndexOf('</style');
  if (lastStyleOpen > lastStyleClose) return true;

  // Check if cursor is inside an open tag `<div class="foo|` or `<div|`
  const lastLt = textBefore.lastIndexOf('<');
  const lastGt = textBefore.lastIndexOf('>');
  if (lastLt > lastGt) return true;

  return false;
}

interface JsLexState {
  inLineComment: boolean;
  inBlockComment: boolean;
  inString: "'" | '"' | '`' | null;
}

function scanJsLexState(text: string): JsLexState {
  let inLineComment = false;
  let inBlockComment = false;
  let inString: "'" | '"' | '`' | null = null;
  let esc = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === inString) {
        inString = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inString = ch;
    }
  }

  return { inLineComment, inBlockComment, inString };
}

const JS_STATEMENT_PREFIX_RE =
  /^(?:import|export|const|let|var|function|async\s+function|class|interface|type|enum|if|else|for|while|switch|case|catch|finally|throw|debugger|namespace|declare)\b/;

function isValidJsxEmmetContext(
  textBefore: string,
  linePrefix: string,
  abbr: string,
  abbrStartInLine: number
): boolean {
  const lex = scanJsLexState(textBefore);
  if (lex.inLineComment || lex.inBlockComment || lex.inString) return false;

  const trimmedLine = linePrefix.trimStart();
  if (JS_STATEMENT_PREFIX_RE.test(trimmedLine)) return false;

  // Reject inside an open JSX tag like `<Button className=`
  const beforeAbbr = textBefore.slice(0, textBefore.length - abbr.length);
  const lastLt = beforeAbbr.lastIndexOf('<');
  const lastGt = beforeAbbr.lastIndexOf('>');
  if (lastLt > lastGt) {
    const tagFrag = beforeAbbr.slice(lastLt);
    if (/^<[A-Za-z_$]/.test(tagFrag) && !tagFrag.includes('\n\n')) {
      return false;
    }
  }

  // Reject if immediately preceded by a member-access dot or identifier character
  if (abbrStartInLine > 0) {
    const prevChar = linePrefix[abbrStartInLine - 1];
    if (prevChar === '.' || prevChar === '/' || /[A-Za-z0-9_$]/.test(prevChar)) {
      return false;
    }
  }

  // Reject `import`/`from` expressions on the same line
  if (/\b(?:import|from)\s+/.test(linePrefix.slice(0, abbrStartInLine))) {
    return false;
  }

  const hasMarkupOperators = /[>+*[\]{}#]/.test(abbr);
  const startsWithShorthand = abbr.startsWith('.') || abbr.startsWith('#');

  // Guard against plain JS member expressions such as `console.log` or `props.title`
  if (!hasMarkupOperators && !startsWithShorthand) {
    if (abbr.includes('.')) {
      const baseTag = abbr.split('.')[0].toLowerCase();
      if (!COMMON_HTML_TAGS.has(baseTag)) return false;
    } else {
      // Single bare identifier (no operators, no class/id): only expand known HTML tags
      // when clearly inside a JSX return or JSX element context.
      if (!COMMON_HTML_TAGS.has(abbr.toLowerCase())) return false;
      const inJsxRegion =
        /\breturn\s*\(?[\s\S]*$/.test(beforeAbbr) ||
        /=>\s*\(?[\s\S]*$/.test(beforeAbbr) ||
        /<[A-Za-z][^>]*>[\s\S]*$/.test(beforeAbbr) ||
        /<>[\s\S]*$/.test(beforeAbbr);
      if (!inJsxRegion) return false;
    }
  }

  return true;
}

function isInsideStylesheetDeclarationBlock(
  textBefore: string,
  linePrefix: string,
  syntax: 'css' | 'scss' | 'less'
): boolean {
  // Never trigger when typing CSS custom properties (`--var`) or `var(--...)`
  if (/(?:var\(\s*|--)[a-zA-Z0-9_-]*$/.test(linePrefix)) return false;

  // Walk textBefore ignoring comments and strings to check brace depth and comment state
  let depth = 0;
  let inBlockComment = false;
  let inLineComment = false;
  let inString: "'" | '"' | null = null;
  let esc = false;
  const allowLineComments = syntax === 'scss' || syntax === 'less';

  for (let i = 0; i < textBefore.length; i++) {
    const ch = textBefore[i];
    const next = textBefore[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }

    if (allowLineComments && ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inString = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
  }

  if (inBlockComment || inLineComment || inString) return false;
  if (depth < 1) return false;

  const trimmed = linePrefix.trimStart();
  if (!trimmed) return false;

  // Skip nested selector lines, at-rules, pseudo-selectors, and already-completed property names
  if (/^[.#&@:*>~+]/.test(trimmed)) return false;
  if (trimmed.includes(':')) return false;

  return true;
}

/**
 * Extracts an Emmet abbreviation at the cursor position and returns its expanded
 * Monaco snippet result, or `null` if the cursor context is not valid for Emmet.
 */
export function getEmmetCompletionAtPosition(
  model: MonacoTextModelLike,
  position: MonacoPositionLike,
  syntax: EmmetSyntax
): EmmetExpansionResult | null {
  const line = String(model.getLineContent(position.lineNumber) || '');
  const colIdx = Math.max(0, Math.min(line.length, position.column - 1));
  const linePrefix = line.slice(0, colIdx);
  if (!linePrefix.trim()) return null;

  const isStylesheet = STYLESHEET_SYNTAXES.has(syntax);
  const textBefore = getTextBeforePosition(model, position);

  if (isStylesheet) {
    if (
      !isInsideStylesheetDeclarationBlock(textBefore, linePrefix, syntax as 'css' | 'scss' | 'less')
    ) {
      return null;
    }
  } else if (syntax === 'html') {
    if (isInsideHtmlCommentOrTag(textBefore)) return null;
  }

  let extracted: { abbreviation: string; start: number; end: number } | undefined;
  try {
    extracted = extract(linePrefix, colIdx, {
      lookAhead: false,
      type: isStylesheet ? 'stylesheet' : 'markup'
    });
  } catch (_err) {
    void _err;
    return null;
  }

  if (!extracted || !extracted.abbreviation) return null;
  const abbr = extracted.abbreviation;

  if (syntax === 'jsx') {
    if (!isValidJsxEmmetContext(textBefore, linePrefix, abbr, extracted.start)) {
      return null;
    }
  } else if (syntax === 'html') {
    // Require at least Emmet syntax, `!`, `html:5`, or a known HTML tag
    const hasOperators = /[>+*[\]{}.#:]/.test(abbr);
    if (!hasOperators && abbr !== '!' && !COMMON_HTML_TAGS.has(abbr.toLowerCase())) {
      return null;
    }
  }

  const result = expandEmmetAbbreviation(abbr, syntax);
  if (!result) return null;

  return {
    abbreviation: abbr,
    expanded: result.expanded,
    preview: result.preview,
    startColumn: extracted.start + 1,
    endColumn: extracted.end + 1,
    syntax
  };
}
