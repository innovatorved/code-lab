/**
 * @innovatorved/code-lab — Built-In & Workspace `.vscode/*.code-snippets` Registry
 *
 * Provides VS Code-compatible built-in language snippets (HTML, CSS, SCSS, Less,
 * JavaScript, TypeScript, JSX, TSX) and a cached JSONC loader for workspace
 * `.vscode/*.code-snippets` files, bundled strictly inside the lazy
 * `dist/chunks/intellisense.js` chunk.
 */

import { formatSnippetPreview } from './emmet-adapter';

export interface SnippetDefinition {
  readonly name: string;
  readonly prefix: string | readonly string[];
  readonly body: string | readonly string[];
  readonly description?: string;
  readonly scope?: string;
}

export interface ResolvedSnippet {
  readonly name: string;
  readonly prefix: string;
  readonly body: string;
  readonly description: string;
  readonly preview: string;
  readonly scopes: readonly string[] | null;
  readonly source: string;
}

export type JsoncParser = (raw: string) => Record<string, unknown> | null;

const WORKSPACE_SNIPPET_PATH_RE = /(?:^|\/)\.vscode\/[^/]+\.code-snippets$/i;

const SCOPE_ALIASES: Record<string, string> = {
  js: 'javascript',
  ts: 'typescript',
  jsx: 'javascriptreact',
  tsx: 'typescriptreact',
  htm: 'html',
  md: 'markdown',
  py: 'python',
  sh: 'shell',
  bash: 'shell'
};

function normalizeScopeToken(token: string): string {
  const clean = token.trim().toLowerCase();
  return SCOPE_ALIASES[clean] || clean;
}

function parseScopes(scope?: string): readonly string[] | null {
  if (!scope || typeof scope !== 'string') return null;
  const parts = scope.split(',').map(normalizeScopeToken).filter(Boolean);
  return parts.length > 0 ? parts : null;
}

function normalizeBody(body: unknown): string | null {
  if (typeof body === 'string') return body;
  if (Array.isArray(body) && body.every((line) => typeof line === 'string')) {
    return body.join('\n');
  }
  return null;
}

function normalizePrefixes(prefix: unknown): string[] {
  if (typeof prefix === 'string') {
    const trimmed = prefix.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(prefix)) {
    const out: string[] = [];
    for (const item of prefix) {
      if (typeof item === 'string' && item.trim()) {
        out.push(item.trim());
      }
    }
    return out;
  }
  return [];
}

function compileSnippetDefinitions(
  defs: readonly SnippetDefinition[],
  source: string
): ResolvedSnippet[] {
  const out: ResolvedSnippet[] = [];
  for (const def of defs) {
    const body = normalizeBody(def.body);
    if (body === null) continue;
    const prefixes = normalizePrefixes(def.prefix);
    const scopes = parseScopes(def.scope);
    const description = def.description || def.name;
    const preview = formatSnippetPreview(body);
    for (const prefix of prefixes) {
      out.push({
        name: def.name,
        prefix,
        body,
        description,
        preview,
        scopes,
        source
      });
    }
  }
  return out;
}

const RAW_BUILTIN_SNIPPETS: readonly SnippetDefinition[] = [
  // HTML snippets
  {
    name: 'HTML5 Document',
    prefix: 'html5',
    scope: 'html',
    description: 'HTML5 boilerplate document',
    body: [
      '<!DOCTYPE html>',
      '<html lang="${1:en}">',
      '<head>',
      '  <meta charset="UTF-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      '  <title>${2:Document}</title>',
      '</head>',
      '<body>',
      '  $0',
      '</body>',
      '</html>'
    ]
  },
  {
    name: 'Stylesheet Link',
    prefix: 'linkcss',
    scope: 'html',
    description: 'External CSS stylesheet link tag',
    body: '<link rel="stylesheet" href="${1:styles.css}" />$0'
  },
  {
    name: 'Module Script Tag',
    prefix: 'scriptsrc',
    scope: 'html',
    description: 'External ES module script tag',
    body: '<script type="module" src="${1:main.js}"></script>$0'
  },
  {
    name: 'HTML Form',
    prefix: 'form',
    scope: 'html',
    description: 'Accessible HTML form template',
    body: [
      '<form action="${1:#}" method="${2:post}">',
      '  <label for="${3:field}">${4:Label}</label>',
      '  <input id="${3:field}" name="${3:field}" type="${5:text}" />',
      '  <button type="submit">${6:Submit}</button>',
      '</form>$0'
    ]
  },

  // CSS / SCSS / Less snippets
  {
    name: 'Flex Center',
    prefix: 'flexcenter',
    scope: 'css,scss,less',
    description: 'Flexbox horizontal and vertical centering',
    body: ['display: flex;', 'align-items: center;', 'justify-content: center;$0']
  },
  {
    name: 'CSS Grid Layout',
    prefix: 'gridcols',
    scope: 'css,scss,less',
    description: 'Responsive CSS Grid container',
    body: [
      'display: grid;',
      'grid-template-columns: repeat(${1:3}, minmax(${2:0}, 1fr));',
      'gap: ${3:1rem};$0'
    ]
  },
  {
    name: 'Media Query',
    prefix: 'media',
    scope: 'css,scss,less',
    description: 'Responsive @media query block',
    body: ['@media (${1:max-width: 768px}) {', '  $0', '}']
  },
  {
    name: 'CSS Keyframes',
    prefix: 'keyframes',
    scope: 'css,scss,less',
    description: 'CSS @keyframes animation block',
    body: [
      '@keyframes ${1:fadeIn} {',
      '  from {',
      '    ${2:opacity: 0;}',
      '  }',
      '  to {',
      '    ${3:opacity: 1;}',
      '  }',
      '}$0'
    ]
  },
  {
    name: 'CSS Root Variables',
    prefix: 'rootvars',
    scope: 'css,scss,less',
    description: ':root custom property declarations',
    body: [':root {', '  --${1:color-primary}: ${2:#3b82f6};', '  $0', '}']
  },

  // JavaScript & TypeScript shared snippets
  {
    name: 'Console Log',
    prefix: 'clg',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Log output to the console',
    body: 'console.log(${1:value});$0'
  },
  {
    name: 'Try / Catch Block',
    prefix: 'trycatch',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Try/catch error handling block',
    body: [
      'try {',
      '  ${1:// code}',
      '} catch (${2:error}) {',
      '  ${3:console.error(error);}',
      '}$0'
    ]
  },
  {
    name: 'Arrow Function',
    prefix: 'afn',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Const arrow function declaration',
    body: ['const ${1:name} = (${2:params}) => {', '  $0', '};']
  },
  {
    name: 'Async Function',
    prefix: 'asyncfn',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Async function declaration',
    body: ['async function ${1:name}(${2:params}) {', '  $0', '}']
  },
  {
    name: 'Function Declaration',
    prefix: 'fn',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Named function declaration',
    body: ['function ${1:name}(${2:params}) {', '  $0', '}']
  },
  {
    name: 'ES Module Import',
    prefix: 'imp',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Named ES module import statement',
    body: "import { ${2:name} } from '${1:module}';$0"
  },
  {
    name: 'Promise Wrapper',
    prefix: 'prom',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Create a new Promise',
    body: ['new Promise((resolve, reject) => {', '  $0', '});']
  },
  {
    name: 'For...of Loop',
    prefix: 'forof',
    scope: 'javascript,typescript,javascriptreact,typescriptreact',
    description: 'Iterate over an iterable with for...of',
    body: ['for (const ${1:item} of ${2:items}) {', '  $0', '}']
  },

  // TypeScript-specific snippets
  {
    name: 'TypeScript Interface',
    prefix: 'iface',
    scope: 'typescript,typescriptreact',
    description: 'Exported TypeScript interface',
    body: ['export interface ${1:Name} {', '  ${2:id}: ${3:string};', '  $0', '}']
  },
  {
    name: 'TypeScript Type Alias',
    prefix: 'typealias',
    scope: 'typescript,typescriptreact',
    description: 'Exported TypeScript type alias',
    body: 'export type ${1:Name} = ${2:string};$0'
  },

  // React JSX snippets
  {
    name: 'React Functional Component (JSX)',
    prefix: ['rfc', 'rfce'],
    scope: 'javascriptreact',
    description: 'React functional component',
    body: [
      'export function ${1:Component}(${2:props}) {',
      '  return (',
      '    <div className="${3:container}">',
      '      $0',
      '    </div>',
      '  );',
      '}'
    ]
  },
  {
    name: 'React Functional Component (TSX)',
    prefix: ['rfc', 'rfce'],
    scope: 'typescriptreact',
    description: 'Typed React functional component',
    body: [
      'export interface ${1:Component}Props {',
      '  ${2:title}?: ${3:string};',
      '}',
      '',
      'export function ${1:Component}({ ${2:title} }: ${1:Component}Props) {',
      '  return (',
      '    <div className="${4:container}">',
      '      $0',
      '    </div>',
      '  );',
      '}'
    ]
  },
  {
    name: 'React useState Hook',
    prefix: 'usestate',
    scope: 'javascriptreact,typescriptreact',
    description: 'React useState hook declaration',
    body: 'const [${1:state}, set${2:State}] = useState(${3:initialValue});$0'
  },
  {
    name: 'React useEffect Hook',
    prefix: 'useeffect',
    scope: 'javascriptreact,typescriptreact',
    description: 'React useEffect hook block',
    body: ['useEffect(() => {', '  $0', '}, [${1:deps}]);']
  }
];

export const BUILTIN_SNIPPETS: readonly ResolvedSnippet[] = compileSnippetDefinitions(
  RAW_BUILTIN_SNIPPETS,
  'Built-in Snippet'
);

export function isWorkspaceSnippetFile(filePath: string): boolean {
  const normalized = String(filePath || '')
    .replace(/\\/g, '/')
    .trim();
  return WORKSPACE_SNIPPET_PATH_RE.test(normalized);
}

/**
 * Parses a single VS Code `.code-snippets` JSONC file safely.
 * Malformed JSONC or invalid entries are skipped without throwing.
 */
export function parseWorkspaceCodeSnippets(
  raw: string,
  filePath: string,
  parseJsonc: JsoncParser
): ResolvedSnippet[] {
  if (!raw || typeof raw !== 'string') return [];
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = parseJsonc(raw);
  } catch (_err) {
    void _err;
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];

  const out: ResolvedSnippet[] = [];
  for (const [name, value] of Object.entries(parsed)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const rec = value as Record<string, unknown>;
    const prefixes = normalizePrefixes(rec.prefix);
    const body = normalizeBody(rec.body);
    if (prefixes.length === 0 || body === null) continue;

    const scopes = typeof rec.scope === 'string' ? parseScopes(rec.scope) : null;
    const description =
      typeof rec.description === 'string' && rec.description.trim() ? rec.description.trim() : name;
    const preview = formatSnippetPreview(body);

    for (const prefix of prefixes) {
      out.push({
        name,
        prefix,
        body,
        description,
        preview,
        scopes,
        source: filePath
      });
    }
  }
  return out;
}

export interface WorkspaceSnippetCache {
  getSnippets: (files: Record<string, string>) => ResolvedSnippet[];
  clear: () => void;
}

/**
 * Creates a content-keyed cache for workspace `.vscode/*.code-snippets` files so
 * unchanged files are never re-parsed and edits/additions/deletions take effect live.
 */
export function createWorkspaceSnippetLoader(parseJsonc: JsoncParser): WorkspaceSnippetCache {
  const cache = new Map<string, { raw: string; snippets: ResolvedSnippet[] }>();

  return {
    getSnippets(files: Record<string, string>): ResolvedSnippet[] {
      const seenPaths = new Set<string>();
      const collected: ResolvedSnippet[] = [];

      for (const [filePath, content] of Object.entries(files || {})) {
        if (!isWorkspaceSnippetFile(filePath)) continue;
        seenPaths.add(filePath);
        const raw = typeof content === 'string' ? content : '';
        const existing = cache.get(filePath);
        if (existing && existing.raw === raw) {
          for (const item of existing.snippets) collected.push(item);
          continue;
        }
        const parsed = parseWorkspaceCodeSnippets(raw, filePath, parseJsonc);
        cache.set(filePath, { raw, snippets: parsed });
        for (const item of parsed) collected.push(item);
      }

      // Prune deleted `.code-snippets` files from the cache
      for (const cachedPath of Array.from(cache.keys())) {
        if (!seenPaths.has(cachedPath)) {
          cache.delete(cachedPath);
        }
      }

      return collected;
    },
    clear(): void {
      cache.clear();
    }
  };
}

/**
 * Computes active VS Code snippet scope identifiers for a Monaco language + workspace path.
 */
export function getActiveSnippetScopes(langId: string, filePath: string | null): Set<string> {
  const active = new Set<string>();
  const normLang = normalizeScopeToken(langId);
  if (normLang) active.add(normLang);

  const lowerPath = String(filePath || '').toLowerCase();
  if (lowerPath.endsWith('.tsx')) {
    active.add('typescriptreact');
    active.add('typescript');
  } else if (lowerPath.endsWith('.jsx')) {
    active.add('javascriptreact');
    active.add('javascript');
  }
  return active;
}

export function matchesSnippetScope(
  scopes: readonly string[] | null,
  langId: string,
  filePath: string | null
): boolean {
  if (!scopes || scopes.length === 0) return true;
  const active = getActiveSnippetScopes(langId, filePath);
  for (const s of scopes) {
    if (active.has(s)) return true;
  }
  return false;
}

export function getBuiltinSnippetsForLanguage(
  langId: string,
  filePath: string | null = null
): ResolvedSnippet[] {
  return BUILTIN_SNIPPETS.filter((s) => matchesSnippetScope(s.scopes, langId, filePath));
}
