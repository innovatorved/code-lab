/**
 * @innovatorved/code-lab — Browser-Native Language Intelligence (100% Client-Side)
 *
 * Provides VS Code Dark/Light/HC Modern Monaco themes, normalized `file:///workspace/...`
 * eager multi-file TS/JS model synchronization, live `tsconfig.json` compiler sync,
 * cross-file F12 / Cmd+Click Go-to-Definition editor opener, Automatic Type Acquisition (ATA)
 * with IndexedDB caching + Node.js ambient `.d.ts`, JSON schemas (`package.json`, `tsconfig.json`),
 * HTML/JSX auto-closing tags + Emmet abbreviations, cross-file CSS custom property completions,
 * SQL schema-aware completions, and universal document/workspace symbol extraction for Outline,
 * Breadcrumbs, and Quick Open (`@` / `#`).
 */

export type SymbolKindName =
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'struct'
  | 'function'
  | 'method'
  | 'property'
  | 'variable'
  | 'constant'
  | 'heading'
  | 'table';

export interface CodeLabSymbolItem {
  name: string;
  kind: SymbolKindName;
  detail?: string;
  file: string;
  line: number;
  endLine: number;
  column: number;
  containerName?: string;
}

import {
  getLanguageDisplayLabel,
  getLanguageDisplayLabelById,
  getMonacoLanguageForFile,
  MONACO_LANGUAGE_LABELS,
  normalizeWorkspaceRelPath,
  SUPPORTED_MONACO_LANGUAGES,
  toWorkspaceModelUri,
  type MonacoChangeEventLike,
  type MonacoEditorLike,
  type MonacoLanguageEntry,
  type MonacoNamespaceLike,
  type MonacoPositionLike,
  type MonacoRangeLike,
  type MonacoTextModelLike,
  type MonacoTsDefaultsLike,
  type MonacoUriLike
} from './intellisense-meta';
import {
  expandEmmetAbbreviation,
  formatSnippetPreview,
  getEmmetCompletionAtPosition,
  type EmmetExpansionResult,
  type EmmetSyntax
} from './emmet-adapter';
import {
  BUILTIN_SNIPPETS,
  createWorkspaceSnippetLoader,
  getBuiltinSnippetsForLanguage,
  isWorkspaceSnippetFile,
  matchesSnippetScope,
  parseWorkspaceCodeSnippets,
  type ResolvedSnippet,
  type SnippetDefinition,
  type WorkspaceSnippetCache
} from './snippets';

export {
  BUILTIN_SNIPPETS,
  createWorkspaceSnippetLoader,
  expandEmmetAbbreviation,
  formatSnippetPreview,
  getBuiltinSnippetsForLanguage,
  getEmmetCompletionAtPosition,
  getLanguageDisplayLabel,
  getLanguageDisplayLabelById,
  getMonacoLanguageForFile,
  isWorkspaceSnippetFile,
  matchesSnippetScope,
  MONACO_LANGUAGE_LABELS,
  normalizeWorkspaceRelPath,
  parseWorkspaceCodeSnippets,
  SUPPORTED_MONACO_LANGUAGES,
  toWorkspaceModelUri,
  type EmmetExpansionResult,
  type EmmetSyntax,
  type MonacoChangeEventLike,
  type MonacoEditorLike,
  type MonacoLanguageEntry,
  type MonacoNamespaceLike,
  type MonacoPositionLike,
  type MonacoRangeLike,
  type MonacoTextModelLike,
  type MonacoTsDefaultsLike,
  type MonacoUriLike,
  type ResolvedSnippet,
  type SnippetDefinition,
  type WorkspaceSnippetCache
};

export interface WorkspaceFilesGetter {
  (): Record<string, string>;
}

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr'
]);

const BUILTIN_NODE_MODULES = new Set([
  'assert',
  'assert/strict',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/promises',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/promises',
  'repl',
  'sqlite',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'test',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/types',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib'
]);

const NODE_AMBIENT_DTS = `
declare interface Buffer extends Uint8Array {
  toString(encoding?: string, start?: number, end?: number): string;
  write(str: string, offset?: number, length?: number, encoding?: string): number;
  slice(start?: number, end?: number): Buffer;
  equals(otherBuffer: Uint8Array): boolean;
}
declare var Buffer: {
  from(data: string | ArrayLike<number> | ArrayBufferLike, encoding?: string): Buffer;
  alloc(size: number, fill?: string | number): Buffer;
  allocUnsafe(size: number): Buffer;
  concat(list: ReadonlyArray<Uint8Array>, totalLength?: number): Buffer;
  isBuffer(obj: unknown): obj is Buffer;
  byteLength(string: string | Uint8Array, encoding?: string): number;
};
declare namespace NodeJS {
  interface ProcessEnv { [key: string]: string | undefined; NODE_ENV?: string; HOME?: string; PATH?: string; }
  interface ReadStream { on(event: string, listener: (...args: any[]) => void): this; resume(): this; pause(): this; setEncoding(enc: string): this; }
  interface WriteStream { write(chunk: string | Uint8Array): boolean; columns?: number; rows?: number; isTTY?: boolean; }
  interface Process {
    env: ProcessEnv;
    argv: string[];
    cwd(): string;
    chdir(directory: string): void;
    exit(code?: number): never;
    nextTick(callback: (...args: any[]) => void, ...args: any[]): void;
    hrtime: { (time?: [number, number]): [number, number]; bigint(): bigint };
    platform: string;
    version: string;
    versions: Record<string, string>;
    pid: number;
    stdout: WriteStream;
    stderr: WriteStream;
    stdin: ReadStream;
    on(event: string, listener: (...args: any[]) => void): this;
  }
}
declare var process: NodeJS.Process;

declare module 'fs' {
  export interface Stats { isFile(): boolean; isDirectory(): boolean; size: number; mtimeMs: number; mtime: Date; }
  export function readFileSync(path: string, encoding?: string | { encoding?: string }): any;
  export function writeFileSync(path: string, data: string | Uint8Array, options?: any): void;
  export function appendFileSync(path: string, data: string | Uint8Array): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function readdirSync(path: string, options?: any): any[];
  export function statSync(path: string): Stats;
  export function lstatSync(path: string): Stats;
  export function unlinkSync(path: string): void;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function renameSync(oldPath: string, newPath: string): void;
  export function copyFileSync(src: string, dest: string): void;
  export const promises: typeof import('fs/promises');
}
declare module 'node:fs' { export * from 'fs'; }

declare module 'fs/promises' {
  import type { Stats } from 'fs';
  export function readFile(path: string, encoding?: string | { encoding?: string }): Promise<any>;
  export function writeFile(path: string, data: string | Uint8Array, options?: any): Promise<void>;
  export function appendFile(path: string, data: string | Uint8Array): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
  export function readdir(path: string, options?: any): Promise<any[]>;
  export function stat(path: string): Promise<Stats>;
  export function unlink(path: string): Promise<void>;
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  export function rename(oldPath: string, newPath: string): Promise<void>;
  export function copyFile(src: string, dest: string): Promise<void>;
}
declare module 'node:fs/promises' { export * from 'fs/promises'; }

declare module 'path' {
  export const sep: string;
  export const delimiter: string;
  export function join(...paths: string[]): string;
  export function resolve(...paths: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function extname(p: string): string;
  export function normalize(p: string): string;
  export function relative(from: string, to: string): string;
  export function isAbsolute(p: string): boolean;
  export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string };
}
declare module 'node:path' { export * from 'path'; }

declare module 'os' {
  export const EOL: string;
  export function platform(): string;
  export function arch(): string;
  export function homedir(): string;
  export function tmpdir(): string;
  export function cpus(): Array<{ model: string; speed: number }>;
  export function totalmem(): number;
  export function freemem(): number;
}
declare module 'node:os' { export * from 'os'; }

declare module 'events' {
  export class EventEmitter {
    on(event: string | symbol, listener: (...args: any[]) => void): this;
    once(event: string | symbol, listener: (...args: any[]) => void): this;
    off(event: string | symbol, listener: (...args: any[]) => void): this;
    emit(event: string | symbol, ...args: any[]): boolean;
    removeAllListeners(event?: string | symbol): this;
  }
  export default EventEmitter;
}
declare module 'node:events' { export * from 'events'; export { EventEmitter as default } from 'events'; }

declare module 'crypto' {
  export function randomUUID(): string;
  export function randomBytes(size: number): Buffer;
  export function createHash(algorithm: string): { update(data: string | Uint8Array): any; digest(encoding?: string): any };
  export function createHmac(algorithm: string, key: string | Uint8Array): { update(data: string | Uint8Array): any; digest(encoding?: string): any };
}
declare module 'node:crypto' { export * from 'crypto'; }

declare module 'http' {
  export interface IncomingMessage { method?: string; url?: string; headers: Record<string, string | string[] | undefined>; on(event: string, cb: (...args: any[]) => void): this; }
  export interface ServerResponse { statusCode: number; setHeader(name: string, value: string | number | string[]): this; writeHead(statusCode: number, headers?: Record<string, any>): this; write(chunk: any): boolean; end(data?: any): this; }
  export interface Server { listen(port?: number, hostname?: string | (() => void), cb?: () => void): this; close(cb?: (err?: Error) => void): this; }
  export function createServer(handler?: (req: IncomingMessage, res: ServerResponse) => void): Server;
}
declare module 'node:http' { export * from 'http'; }

declare module 'readline' {
  export interface Interface {
    question(query: string, callback: (answer: string) => void): void;
    close(): void;
    on(event: string, listener: (...args: any[]) => void): this;
  }
  export function createInterface(options: any): Interface;
}
declare module 'node:readline' { export * from 'readline'; }

declare module 'readline/promises' {
  export interface Interface {
    question(query: string, options?: { signal?: AbortSignal }): Promise<string>;
    close(): void;
  }
  export function createInterface(options: any): Interface;
}
declare module 'node:readline/promises' { export * from 'readline/promises'; }

declare module 'assert' {
  function assert(value: unknown, message?: string | Error): asserts value;
  namespace assert {
    export function ok(value: unknown, message?: string | Error): asserts value;
    export function equal(actual: unknown, expected: unknown, message?: string | Error): void;
    export function strictEqual<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T;
    export function deepStrictEqual<T>(actual: unknown, expected: T, message?: string | Error): asserts actual is T;
    export function throws(block: () => unknown, message?: RegExp | Function | string | Error): void;
    export function rejects(block: (() => Promise<unknown>) | Promise<unknown>, message?: RegExp | Function | string | Error): Promise<void>;
  }
  export = assert;
}
declare module 'node:assert' { import assert = require('assert'); export = assert; }

declare module 'node:test' {
  export function test(name: string, fn: (t: any) => void | Promise<void>): Promise<void>;
  export function describe(name: string, fn: () => void | Promise<void>): Promise<void>;
  export function it(name: string, fn: (t: any) => void | Promise<void>): Promise<void>;
  export function before(fn: () => void | Promise<void>): void;
  export function after(fn: () => void | Promise<void>): void;
  export function beforeEach(fn: () => void | Promise<void>): void;
  export function afterEach(fn: () => void | Promise<void>): void;
  export default test;
}

declare module 'node:sqlite' {
  export class StatementSync {
    all(...params: any[]): Record<string, any>[];
    get(...params: any[]): Record<string, any> | undefined;
    run(...params: any[]): { changes: number; lastInsertRowid: number };
  }
  export class DatabaseSync {
    constructor(location?: string);
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
`;

const PACKAGE_JSON_SCHEMA = {
  uri: 'https://codelab.local/schemas/package.json',
  fileMatch: ['package.json', '**/package.json'],
  schema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the package.' },
      version: { type: 'string', description: 'Semantic version (semver) of the package.' },
      description: { type: 'string', description: 'Brief package summary.' },
      type: {
        type: 'string',
        enum: ['module', 'commonjs'],
        description: 'Module format for .js files.'
      },
      main: { type: 'string', description: 'Primary CommonJS entrypoint.' },
      module: { type: 'string', description: 'Primary ESM entrypoint.' },
      types: { type: 'string', description: 'TypeScript declaration entrypoint (.d.ts).' },
      private: { type: 'boolean', description: 'Prevent accidental npm publish when true.' },
      license: { type: 'string', description: 'SPDX license identifier (e.g. MIT, Apache-2.0).' },
      scripts: {
        type: 'object',
        description: 'Executable lifecycle and project scripts run via npm run <script>.',
        additionalProperties: { type: 'string' }
      },
      dependencies: {
        type: 'object',
        description: 'Runtime npm package dependencies.',
        additionalProperties: { type: 'string' }
      },
      devDependencies: {
        type: 'object',
        description: 'Development and build-time npm dependencies.',
        additionalProperties: { type: 'string' }
      }
    }
  }
};

const TSCONFIG_JSON_SCHEMA = {
  uri: 'https://codelab.local/schemas/tsconfig.json',
  fileMatch: ['tsconfig.json', '**/tsconfig.json', 'jsconfig.json', '**/jsconfig.json'],
  schema: {
    type: 'object',
    properties: {
      compilerOptions: {
        type: 'object',
        properties: {
          target: {
            type: 'string',
            enum: [
              'ES5',
              'ES6',
              'ES2015',
              'ES2018',
              'ES2020',
              'ES2021',
              'ES2022',
              'ES2023',
              'ESNext'
            ],
            description: 'Set the JavaScript language version for emitted JavaScript.'
          },
          module: {
            type: 'string',
            enum: [
              'CommonJS',
              'ES6',
              'ES2015',
              'ES2020',
              'ES2022',
              'ESNext',
              'Node16',
              'NodeNext',
              'Bundler'
            ],
            description: 'Specify what module code is generated.'
          },
          moduleResolution: {
            type: 'string',
            enum: ['classic', 'node', 'node10', 'node16', 'nodenext', 'bundler'],
            description: 'Specify how TypeScript looks up a file from a given module specifier.'
          },
          jsx: {
            type: 'string',
            enum: ['preserve', 'react', 'react-jsx', 'react-jsxdev', 'react-native'],
            description: 'Specify what JSX code is generated.'
          },
          strict: { type: 'boolean', description: 'Enable all strict type-checking options.' },
          noImplicitAny: {
            type: 'boolean',
            description: 'Enable error reporting for expressions with an implied any type.'
          },
          strictNullChecks: {
            type: 'boolean',
            description: 'Take null and undefined into account during type checking.'
          },
          allowJs: {
            type: 'boolean',
            description: 'Allow JavaScript files to be a part of your program.'
          },
          checkJs: {
            type: 'boolean',
            description: 'Enable error reporting in type-checked JavaScript files.'
          },
          noEmit: { type: 'boolean', description: 'Disable emitting files from a compilation.' },
          esModuleInterop: {
            type: 'boolean',
            description: 'Emit additional JavaScript to ease importing CommonJS modules.'
          },
          resolveJsonModule: { type: 'boolean', description: 'Enable importing .json files.' },
          skipLibCheck: { type: 'boolean', description: 'Skip type checking all .d.ts files.' },
          baseUrl: {
            type: 'string',
            description: 'Base directory to resolve non-relative module names.'
          },
          outDir: {
            type: 'string',
            description: 'Specify an output folder for all emitted files.'
          },
          rootDir: {
            type: 'string',
            description: 'Specify the root folder within your source files.'
          },
          lib: {
            type: 'array',
            items: { type: 'string' },
            description: 'Bundled library declaration files.'
          }
        }
      },
      include: { type: 'array', items: { type: 'string' } },
      exclude: { type: 'array', items: { type: 'string' } }
    }
  }
};

const registeredMonacoInstances = new WeakSet<object>();

/**
 * Registers Charcoal Ink (Dark), Warm Paper (Light), and High Contrast themes on Monaco.
 */
export function registerCodeLabMonacoThemes(
  monaco: MonacoNamespaceLike | null | undefined
): boolean {
  if (!monaco || !monaco.editor || typeof monaco.editor.defineTheme !== 'function') {
    return false;
  }
  try {
    monaco.editor.defineTheme('codelab-dark-modern', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '8E8E98', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'C084FC' },
        { token: 'keyword.control', foreground: 'C084FC' },
        { token: 'keyword.operator', foreground: 'A1A1AA' },
        { token: 'storage', foreground: 'C084FC' },
        { token: 'type', foreground: '2DD4BF' },
        { token: 'type.identifier', foreground: '2DD4BF' },
        { token: 'class', foreground: '2DD4BF' },
        { token: 'interface', foreground: '2DD4BF' },
        { token: 'function', foreground: 'FCD34D' },
        { token: 'identifier.function', foreground: 'FCD34D' },
        { token: 'variable', foreground: 'E4E4E7' },
        { token: 'variable.predefined', foreground: '2DD4BF' },
        { token: 'constant', foreground: 'FB923C' },
        { token: 'string', foreground: '86EFAC' },
        { token: 'string.key.json', foreground: 'E4E4E7' },
        { token: 'string.value.json', foreground: '86EFAC' },
        { token: 'number', foreground: 'FB923C' },
        { token: 'regexp', foreground: 'FB923C' },
        { token: 'tag', foreground: 'C084FC' },
        { token: 'attribute.name', foreground: 'FCD34D' },
        { token: 'attribute.value', foreground: '86EFAC' },
        { token: 'delimiter', foreground: 'A1A1AA' }
      ],
      colors: {
        'editor.background': '#0f0f10',
        'editor.foreground': '#f4f4f5',
        'editorLineNumber.foreground': '#8e8e97',
        'editorLineNumber.dimmedForeground': '#808089',
        'editorLineNumber.activeForeground': '#f4f4f5',
        'editorCursor.foreground': '#f4f4f5',
        'editor.selectionBackground': '#28282b',
        'editor.inactiveSelectionBackground': '#1f1f22',
        'editor.lineHighlightBackground': '#18181a99',
        'editor.lineHighlightBorder': '#00000000',
        'editorGutter.background': '#0f0f10',
        'editorGutter.modifiedBackground': '#fbbf24',
        'editorGutter.addedBackground': '#34d399',
        'editorGutter.deletedBackground': '#f87171',
        'editorWidget.background': '#18181a',
        'editorWidget.border': '#686870',
        'editorSuggestWidget.background': '#18181a',
        'editorSuggestWidget.border': '#686870',
        'editorSuggestWidget.selectedBackground': '#28282b',
        'editorSuggestWidget.highlightForeground': '#ffffff',
        'editorHoverWidget.background': '#18181a',
        'editorHoverWidget.border': '#686870',
        'editorIndentGuide.background1': '#1d1d20',
        'editorIndentGuide.activeBackground1': '#3a3a3e',
        'editorBracketMatch.background': '#28282b80',
        'editorBracketMatch.border': '#a1a1aa',
        focusBorder: '#a1a1aa',
        'scrollbarSlider.background': '#3a3a3e66',
        'scrollbarSlider.hoverBackground': '#52525b99',
        'scrollbarSlider.activeBackground': '#71717acc',
        'diffEditor.insertedTextBackground': '#10b9811c',
        'diffEditor.removedTextBackground': '#ef44441c'
      }
    });

    monaco.editor.defineTheme('codelab-light-modern', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '5E5E5E', fontStyle: 'italic' },
        { token: 'keyword', foreground: '7E22CE' },
        { token: 'keyword.control', foreground: '7E22CE' },
        { token: 'keyword.operator', foreground: '5C5C5C' },
        { token: 'storage', foreground: '7E22CE' },
        { token: 'type', foreground: '0F766E' },
        { token: 'type.identifier', foreground: '0F766E' },
        { token: 'class', foreground: '0F766E' },
        { token: 'interface', foreground: '0F766E' },
        { token: 'function', foreground: '854D0E' },
        { token: 'identifier.function', foreground: '854D0E' },
        { token: 'variable', foreground: '171717' },
        { token: 'variable.predefined', foreground: '0F766E' },
        { token: 'constant', foreground: 'C2410C' },
        { token: 'string', foreground: '0F6B32' },
        { token: 'string.key.json', foreground: '171717' },
        { token: 'string.value.json', foreground: '0F6B32' },
        { token: 'number', foreground: 'C2410C' },
        { token: 'regexp', foreground: 'C2410C' },
        { token: 'tag', foreground: '7E22CE' },
        { token: 'attribute.name', foreground: '854D0E' },
        { token: 'attribute.value', foreground: '0F6B32' },
        { token: 'delimiter', foreground: '5C5C5C' }
      ],
      colors: {
        'editor.background': '#ffffff',
        'editor.foreground': '#171717',
        'editorLineNumber.foreground': '#666666',
        'editorLineNumber.dimmedForeground': '#6e6e6e',
        'editorLineNumber.activeForeground': '#171717',
        'editorCursor.foreground': '#171717',
        'editor.selectionBackground': '#dde3ea',
        'editor.inactiveSelectionBackground': '#f0f0f0',
        'editor.lineHighlightBackground': '#f7f7f7',
        'editor.lineHighlightBorder': '#00000000',
        'editorGutter.background': '#ffffff',
        'editorGutter.modifiedBackground': '#9a3b04',
        'editorGutter.addedBackground': '#067647',
        'editorGutter.deletedBackground': '#b42318',
        'editorWidget.background': '#ffffff',
        'editorWidget.border': '#8a8a8a',
        'editorSuggestWidget.background': '#ffffff',
        'editorSuggestWidget.border': '#8a8a8a',
        'editorSuggestWidget.selectedBackground': '#e6e6e6',
        'editorSuggestWidget.highlightForeground': '#171717',
        'editorHoverWidget.background': '#ffffff',
        'editorHoverWidget.border': '#8a8a8a',
        'editorIndentGuide.background1': '#ededed',
        'editorIndentGuide.activeBackground1': '#d4d4d4',
        'editorBracketMatch.background': '#e6e6e6',
        'editorBracketMatch.border': '#404040',
        focusBorder: '#404040',
        'scrollbarSlider.background': '#d4d4d480',
        'scrollbarSlider.hoverBackground': '#a3a3a399',
        'scrollbarSlider.activeBackground': '#6b6b6bb3',
        'diffEditor.insertedTextBackground': '#0676471a',
        'diffEditor.removedTextBackground': '#b423181a'
      }
    });

    monaco.editor.defineTheme('codelab-hc-black', {
      base: 'hc-black',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#000000',
        'editor.foreground': '#ffffff',
        'editor.selectionBackground': '#3f3f46',
        contrastBorder: '#ffffff'
      }
    });
    return true;
  } catch {
    return false;
  }
}

export function getMonacoThemeName(
  resolvedTheme: string,
  monaco?: MonacoNamespaceLike | null
): string {
  const hasCustomThemes = monaco ? registerCodeLabMonacoThemes(monaco) : false;
  if (resolvedTheme === 'light') {
    return hasCustomThemes ? 'codelab-light-modern' : 'vs';
  }
  if (resolvedTheme === 'high-contrast') {
    return hasCustomThemes ? 'codelab-hc-black' : 'hc-black';
  }
  return hasCustomThemes ? 'codelab-dark-modern' : 'vs-dark';
}

export function fromWorkspaceModelUri(
  uri: MonacoUriLike | string | null | undefined,
  workspacePrefix = '/workspace'
): string | null {
  if (!uri) return null;
  const raw = typeof uri === 'string' ? uri : String(uri.path || uri.toString?.() || '');
  if (raw.includes('/node_modules/')) return null;
  const normPrefix = (
    '/' + String(workspacePrefix || '/workspace').replace(/^\/+|\/+$/g, '')
  ).replace(/\/+$/, '');
  if (raw.startsWith(`file://${normPrefix}/`)) {
    return raw.slice(`file://${normPrefix}/`.length).replace(/^\/+/, '');
  }
  if (raw.startsWith(`${normPrefix}/`)) {
    return raw.slice(`${normPrefix}/`.length).replace(/^\/+/, '');
  }
  const instMatch = raw.match(/^(?:file:\/\/)?\/workspace(?:-[^/]+)?\/(.+)$/);
  if (instMatch) {
    return instMatch[1].replace(/^\/+/, '');
  }
  if (raw.startsWith('file:///') && !raw.startsWith('file:///node_modules/')) {
    return raw.slice('file:///'.length).replace(/^\/+/, '');
  }
  if (raw.startsWith('/') && !raw.startsWith('/node_modules/')) {
    return raw.replace(/^\/+/, '');
  }
  return null;
}

/**
 * Strips `//` and `/* ... * /` comments + trailing commas so `tsconfig.json` (JSONC) parses cleanly.
 */
export function parseJsoncSafe(raw: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'string') return null;
  let out = '';
  let inStr = false;
  let esc = false;
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  const withoutTrailingCommas = out.replace(/,\s*([}\]])/g, '$1');
  try {
    const parsed: unknown = JSON.parse(withoutTrailingCommas);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Synchronizes `/workspace/tsconfig.json` or `jsconfig.json` compiler options into Monaco's TS/JS workers.
 */
export function syncTsConfigToMonaco(
  monaco: MonacoNamespaceLike | null | undefined,
  files: Record<string, string>,
  workspaceRootUri = 'file:///workspace'
): void {
  const tsLang = monaco?.languages?.typescript;
  if (!tsLang) return;

  const cleanRootUri = String(workspaceRootUri || 'file:///workspace').replace(/\/+$/, '');
  const tsDefaults = tsLang.typescriptDefaults;
  const jsDefaults = tsLang.javascriptDefaults;
  const ST = tsLang.ScriptTarget || {};
  const MK = tsLang.ModuleKind || {};
  const MR = tsLang.ModuleResolutionKind || {};
  const JSX = tsLang.JsxEmit || {};

  const baseCompilerOptions: Record<string, unknown> = {
    target: ST.ESNext ?? ST.ES2020 ?? 99,
    module: MK.ESNext ?? 99,
    moduleResolution: MR.NodeJs ?? 2,
    jsx: JSX.ReactJSX ?? JSX.React ?? 4,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: false,
    esModuleInterop: true,
    allowSyntheticDefaultImports: true,
    resolveJsonModule: true,
    isolatedModules: false,
    noEmit: true,
    skipLibCheck: true,
    baseUrl: cleanRootUri
  };

  const rawTsConfig = files['tsconfig.json'] ?? files['jsconfig.json'];
  const parsed = rawTsConfig ? parseJsoncSafe(rawTsConfig) : null;
  const userOpts =
    parsed &&
    parsed.compilerOptions &&
    typeof parsed.compilerOptions === 'object' &&
    !Array.isArray(parsed.compilerOptions)
      ? (parsed.compilerOptions as Record<string, unknown>)
      : null;

  if (userOpts) {
    if (typeof userOpts.strict === 'boolean') baseCompilerOptions.strict = userOpts.strict;
    if (typeof userOpts.noImplicitAny === 'boolean')
      baseCompilerOptions.noImplicitAny = userOpts.noImplicitAny;
    if (typeof userOpts.strictNullChecks === 'boolean')
      baseCompilerOptions.strictNullChecks = userOpts.strictNullChecks;
    if (typeof userOpts.checkJs === 'boolean') baseCompilerOptions.checkJs = userOpts.checkJs;
    if (typeof userOpts.allowJs === 'boolean') baseCompilerOptions.allowJs = userOpts.allowJs;
    if (typeof userOpts.experimentalDecorators === 'boolean') {
      baseCompilerOptions.experimentalDecorators = userOpts.experimentalDecorators;
    }
    if (typeof userOpts.jsx === 'string') {
      const jsxLower = userOpts.jsx.toLowerCase();
      if (jsxLower === 'preserve' && JSX.Preserve !== undefined)
        baseCompilerOptions.jsx = JSX.Preserve;
      else if (jsxLower === 'react' && JSX.React !== undefined) baseCompilerOptions.jsx = JSX.React;
      else if (JSX.ReactJSX !== undefined) baseCompilerOptions.jsx = JSX.ReactJSX;
    }
    if (userOpts.paths && typeof userOpts.paths === 'object') {
      baseCompilerOptions.paths = userOpts.paths;
    }
    if (typeof userOpts.baseUrl === 'string') {
      const cleanBase = userOpts.baseUrl.replace(/^\.\/?/, '').replace(/^\/+/, '');
      baseCompilerOptions.baseUrl = cleanBase ? `${cleanRootUri}/${cleanBase}` : cleanRootUri;
    }
  }

  try {
    if (tsDefaults?.setCompilerOptions) tsDefaults.setCompilerOptions(baseCompilerOptions);
    if (tsDefaults?.setEagerModelSync) tsDefaults.setEagerModelSync(true);
    if (tsDefaults?.setDiagnosticsOptions) {
      tsDefaults.setDiagnosticsOptions({
        noSemanticValidation: false,
        noSyntaxValidation: false,
        noSuggestionDiagnostics: false
      });
    }
    if (jsDefaults?.setCompilerOptions) {
      jsDefaults.setCompilerOptions({
        ...baseCompilerOptions,
        allowJs: true,
        checkJs: Boolean(userOpts?.checkJs)
      });
    }
    if (jsDefaults?.setEagerModelSync) jsDefaults.setEagerModelSync(true);
    if (jsDefaults?.setDiagnosticsOptions) {
      jsDefaults.setDiagnosticsOptions({
        noSemanticValidation: false,
        noSyntaxValidation: false
      });
    }
  } catch (_err) {
    void _err;
  }
}

/**
 * IndexedDB-backed Automatic Type Acquisition (ATA) controller for bare npm imports in TS/JS.
 */
const ATA_DB_NAME = 'codelab_ata_cache_v1';
const ATA_STORE_NAME = 'dts';
const DEFAULT_ATA_CONCURRENCY = 4;
const DEFAULT_ATA_NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const ATA_FETCH_TIMEOUT_MS = 4500;
const ATA_MAX_DTS_CHARS = 600_000;

interface AtaNegativeCacheRecord {
  kind: 'miss';
  expiresAt: number;
}

type AtaCacheLookupResult =
  { kind: 'hit'; dts: string } | { kind: 'miss'; expiresAt: number } | null;

export interface WorkspaceAtaControllerOptions {
  concurrency?: number;
  negativeCacheTtlMs?: number;
}

let sharedAtaDb: IDBDatabase | null = null;
let sharedAtaDbPromise: Promise<IDBDatabase | null> | null = null;
let ataDbEpoch = 0;
const activeAtaControllers = new Set<WorkspaceAtaController>();

function resetSharedAtaDb(db: IDBDatabase): void {
  if (sharedAtaDb === db) {
    sharedAtaDb = null;
    sharedAtaDbPromise = null;
  }
}

function closeSharedAtaDb(): void {
  ataDbEpoch++;
  const db = sharedAtaDb;
  sharedAtaDb = null;
  sharedAtaDbPromise = null;
  if (db) {
    try {
      db.close();
    } catch (_err) {
      void _err;
    }
  }
}

function openSharedAtaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (sharedAtaDb) return Promise.resolve(sharedAtaDb);
  if (sharedAtaDbPromise) return sharedAtaDbPromise;

  const epoch = ataDbEpoch;
  const promise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(ATA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ATA_STORE_NAME)) {
          db.createObjectStore(ATA_STORE_NAME);
        }
      };
      req.onerror = () => {
        if (sharedAtaDbPromise === promise) sharedAtaDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        if (sharedAtaDbPromise === promise) sharedAtaDbPromise = null;
        resolve(null);
      };
      req.onsuccess = () => {
        const db = req.result;
        if (epoch !== ataDbEpoch) {
          try {
            db.close();
          } catch (_err) {
            void _err;
          }
          resolve(null);
          return;
        }
        db.onversionchange = () => {
          resetSharedAtaDb(db);
          try {
            db.close();
          } catch (_err) {
            void _err;
          }
        };
        db.onclose = () => {
          resetSharedAtaDb(db);
        };
        sharedAtaDb = db;
        if (sharedAtaDbPromise === promise) sharedAtaDbPromise = null;
        resolve(db);
      };
    } catch {
      if (sharedAtaDbPromise === promise) sharedAtaDbPromise = null;
      resolve(null);
    }
  });

  sharedAtaDbPromise = promise;
  return promise;
}

function isAtaNegativeCacheRecord(val: unknown): val is AtaNegativeCacheRecord {
  if (!val || typeof val !== 'object') return false;
  const rec = val as Record<string, unknown>;
  return rec.kind === 'miss' && typeof rec.expiresAt === 'number' && Number.isFinite(rec.expiresAt);
}

async function readAtaCache(pkgName: string): Promise<AtaCacheLookupResult> {
  const db = await openSharedAtaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATA_STORE_NAME, 'readonly');
      const getReq = tx.objectStore(ATA_STORE_NAME).get(pkgName);
      getReq.onsuccess = () => {
        const result: unknown = getReq.result;
        if (typeof result === 'string') {
          resolve({ kind: 'hit', dts: result });
          return;
        }
        if (isAtaNegativeCacheRecord(result)) {
          if (result.expiresAt > Date.now()) {
            resolve({ kind: 'miss', expiresAt: result.expiresAt });
            return;
          }
          resolve(null);
          return;
        }
        resolve(null);
      };
      getReq.onerror = () => resolve(null);
    } catch {
      resetSharedAtaDb(db);
      resolve(null);
    }
  });
}

async function writeAtaCache(pkgName: string, dts: string): Promise<void> {
  const db = await openSharedAtaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATA_STORE_NAME, 'readwrite');
      tx.objectStore(ATA_STORE_NAME).put(dts, pkgName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resetSharedAtaDb(db);
      resolve();
    }
  });
}

async function writeAtaNegativeCache(pkgName: string, expiresAt: number): Promise<void> {
  const db = await openSharedAtaDb();
  if (!db) return;
  const record: AtaNegativeCacheRecord = { kind: 'miss', expiresAt };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATA_STORE_NAME, 'readwrite');
      tx.objectStore(ATA_STORE_NAME).put(record, pkgName);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resetSharedAtaDb(db);
      resolve();
    }
  });
}

async function clearAtaNegativeCache(pkgName: string): Promise<void> {
  const db = await openSharedAtaDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATA_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ATA_STORE_NAME);
      const getReq = store.get(pkgName);
      getReq.onsuccess = () => {
        if (isAtaNegativeCacheRecord(getReq.result)) {
          try {
            store.delete(pkgName);
          } catch (_err) {
            void _err;
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resetSharedAtaDb(db);
      resolve();
    }
  });
}

interface PathAliasMatcher {
  exact: Set<string>;
  wildcards: Array<{ prefix: string; suffix: string }>;
}

function buildPathAliasMatcher(files: Record<string, string>): PathAliasMatcher {
  const exact = new Set<string>();
  const wildcards: Array<{ prefix: string; suffix: string }> = [];

  for (const [path, content] of Object.entries(files || {})) {
    const lower = path.toLowerCase();
    if (
      lower !== 'tsconfig.json' &&
      lower !== 'jsconfig.json' &&
      !lower.endsWith('/tsconfig.json') &&
      !lower.endsWith('/jsconfig.json')
    ) {
      continue;
    }
    const parsed = parseJsoncSafe(content);
    const compilerOptions =
      parsed &&
      parsed.compilerOptions &&
      typeof parsed.compilerOptions === 'object' &&
      !Array.isArray(parsed.compilerOptions)
        ? (parsed.compilerOptions as Record<string, unknown>)
        : null;
    const paths =
      compilerOptions &&
      compilerOptions.paths &&
      typeof compilerOptions.paths === 'object' &&
      !Array.isArray(compilerOptions.paths)
        ? (compilerOptions.paths as Record<string, unknown>)
        : null;
    if (!paths) continue;

    for (const rawPattern of Object.keys(paths)) {
      const pattern = rawPattern.trim();
      if (!pattern) continue;
      const starIdx = pattern.indexOf('*');
      if (starIdx === -1) {
        exact.add(pattern);
      } else {
        const prefix = pattern.slice(0, starIdx);
        const suffix = pattern.slice(starIdx + 1);
        // Ignore catch-all "*" so bare npm imports are not excluded.
        if (prefix.length === 0 && suffix.length === 0) continue;
        wildcards.push({ prefix, suffix });
      }
    }
  }

  return { exact, wildcards };
}

function matchesPathAlias(spec: string, matcher: PathAliasMatcher): boolean {
  if (matcher.exact.has(spec)) return true;
  for (const { prefix, suffix } of matcher.wildcards) {
    if (
      spec.length >= prefix.length + suffix.length &&
      spec.startsWith(prefix) &&
      spec.endsWith(suffix)
    ) {
      return true;
    }
  }
  return false;
}

export function extractBarePackageSpecifiers(files: Record<string, string>): string[] {
  const packages = new Set<string>();
  const pathAliases = buildPathAliasMatcher(files);
  const importRegex =
    /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  const normalizePkg = (spec: string, checkAliases: boolean): string | null => {
    const trimmed = String(spec || '').trim();
    if (
      !trimmed ||
      trimmed.startsWith('.') ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('http:') ||
      trimmed.startsWith('https:') ||
      trimmed.startsWith('node:')
    ) {
      return null;
    }
    if (checkAliases && matchesPathAlias(trimmed, pathAliases)) {
      return null;
    }
    if (trimmed.startsWith('@')) {
      const parts = trimmed.split('/');
      if (parts.length < 2) return null;
      const scope = parts[0];
      const pkg = parts[1];
      if (!/^@[a-zA-Z0-9._-]+$/.test(scope)) return null;
      if (!pkg || pkg === '.' || pkg === '..' || !/^[a-zA-Z0-9._-]+$/.test(pkg)) return null;
      return `${scope}/${pkg}`;
    }
    const root = trimmed.split('/')[0];
    if (!root || BUILTIN_NODE_MODULES.has(root)) return null;
    if (!/^[a-zA-Z0-9._-]+$/.test(root)) return null;
    return root;
  };

  for (const [path, content] of Object.entries(files || {})) {
    const lower = path.toLowerCase();
    if (lower === 'package.json' || lower.endsWith('/package.json')) {
      const pkg = parseJsoncSafe(content);
      if (pkg) {
        for (const section of [pkg.dependencies, pkg.devDependencies]) {
          if (section && typeof section === 'object') {
            for (const name of Object.keys(section)) {
              const normalized = normalizePkg(name, false);
              if (normalized) packages.add(normalized);
            }
          }
        }
      }
      continue;
    }
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(lower)) continue;
    importRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(String(content || ''))) !== null) {
      const spec = m[1] || m[2] || m[3] || '';
      const normalized = normalizePkg(spec, true);
      if (normalized) packages.add(normalized);
    }
  }

  return Array.from(packages);
}

class AtaFetchLimiter {
  private readonly limit: number;
  private active = 0;
  private waiters: Array<{
    signal: AbortSignal | undefined;
    resolve: (acquired: boolean) => void;
    onAbort: () => void;
  }> = [];

  constructor(limit: number) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  public acquire(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      const waiter = {
        signal,
        resolve,
        onAbort: () => {
          const idx = this.waiters.indexOf(waiter);
          if (idx !== -1) this.waiters.splice(idx, 1);
          resolve(false);
        }
      };
      if (signal) {
        signal.addEventListener('abort', waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  public release(): void {
    while (this.waiters.length > 0) {
      const next = this.waiters.shift();
      if (!next) break;
      if (next.signal) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      if (next.signal?.aborted) {
        continue;
      }
      next.resolve(true);
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }
}

const ESM_SH_ORIGIN = 'https://esm.sh';
const JSDELIVR_ORIGIN = 'https://cdn.jsdelivr.net';

function resolveEsmShTypesUrl(rawHeader: string | null | undefined): string | null {
  const trimmed = typeof rawHeader === 'string' ? rawHeader.trim() : '';
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, `${ESM_SH_ORIGIN}/`);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== ESM_SH_ORIGIN ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    return null;
  }
  return parsed.toString();
}

function resolveJsDelivrTypesUrl(
  targetPkg: string,
  metaObj: Record<string, unknown>
): string | null {
  const rawField =
    metaObj.types !== undefined && metaObj.types !== null
      ? metaObj.types
      : metaObj.typings !== undefined && metaObj.typings !== null
        ? metaObj.typings
        : 'index.d.ts';
  if (typeof rawField !== 'string') return null;

  const trimmed = rawField.trim();
  if (
    !trimmed ||
    /[\\?#]/.test(trimmed) ||
    trimmed.startsWith('//') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) ||
    /%(?:2e|2f|5c)/i.test(trimmed)
  ) {
    return null;
  }

  const typesRel = trimmed.replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  if (!typesRel) return null;

  for (const segment of typesRel.split('/')) {
    if (segment === '..') return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return null;
    }
    if (
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      /%(?:2e|2f|5c)/i.test(decoded)
    ) {
      return null;
    }
  }

  const packageRootPath = `/npm/${targetPkg}/`;
  const packageRootUrl = `${JSDELIVR_ORIGIN}${packageRootPath}`;
  let resolved: URL;
  try {
    resolved = new URL(typesRel, packageRootUrl);
  } catch {
    return null;
  }

  if (
    resolved.protocol !== 'https:' ||
    resolved.origin !== JSDELIVR_ORIGIN ||
    !resolved.pathname.startsWith(packageRootPath) ||
    resolved.pathname === packageRootPath ||
    resolved.search !== '' ||
    resolved.hash !== ''
  ) {
    return null;
  }

  return resolved.toString();
}

async function fetchPackageDtsFromCdn(
  pkgName: string,
  parentSignal?: AbortSignal,
  limiter?: AtaFetchLimiter
): Promise<string | null> {
  if (typeof fetch !== 'function' || parentSignal?.aborted) return null;

  const raceCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onParentAbort = () => {
    raceCtrl?.abort();
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      raceCtrl?.abort();
      return null;
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const activeSignal = raceCtrl?.signal ?? parentSignal;

  const fetchWithTimeout = async (
    url: string,
    method: 'GET' | 'HEAD' = 'GET'
  ): Promise<Response | null> => {
    if (activeSignal?.aborted) return null;

    if (limiter) {
      const acquired = await limiter.acquire(activeSignal);
      if (!acquired) return null;
    }

    const reqCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onRaceAbort = () => {
      reqCtrl?.abort();
    };
    if (activeSignal && reqCtrl) {
      if (activeSignal.aborted) {
        limiter?.release();
        return null;
      }
      activeSignal.addEventListener('abort', onRaceAbort, { once: true });
    }
    const timer = setTimeout(() => reqCtrl?.abort(), ATA_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { method, signal: reqCtrl?.signal });
      return res;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (activeSignal && reqCtrl) {
        activeSignal.removeEventListener('abort', onRaceAbort);
      }
      limiter?.release();
    }
  };

  // Strategy 1: esm.sh X-TypeScript-Types header
  const probeEsmSh = async (): Promise<string | null> => {
    const esmHead = await fetchWithTimeout(`${ESM_SH_ORIGIN}/${pkgName}`, 'HEAD');
    if (!esmHead || activeSignal?.aborted) return null;
    const typesUrl =
      esmHead.headers?.get?.('x-typescript-types') || esmHead.headers?.get?.('X-TypeScript-Types');
    const resolvedUrl = resolveEsmShTypesUrl(typesUrl);
    if (!resolvedUrl) return null;
    const dtsRes = await fetchWithTimeout(resolvedUrl, 'GET');
    if (!dtsRes || !dtsRes.ok || activeSignal?.aborted) return null;
    const text = await dtsRes.text().catch(() => '');
    if (text && text.length < ATA_MAX_DTS_CHARS) return text;
    return null;
  };

  // Strategy 2 & 3: jsDelivr package.json -> types / typings or @types/<pkg>
  const probeJsDelivr = async (targetPkg: string): Promise<string | null> => {
    const pkgJsonRes = await fetchWithTimeout(
      `${JSDELIVR_ORIGIN}/npm/${targetPkg}/package.json`,
      'GET'
    );
    if (!pkgJsonRes || !pkgJsonRes.ok || activeSignal?.aborted) return null;
    const meta = await pkgJsonRes.json().catch(() => null);
    if (!meta || typeof meta !== 'object' || activeSignal?.aborted) return null;
    const metaObj = meta as Record<string, unknown>;
    const resolvedUrl = resolveJsDelivrTypesUrl(targetPkg, metaObj);
    if (!resolvedUrl) return null;
    const dtsRes = await fetchWithTimeout(resolvedUrl, 'GET');
    if (!dtsRes || !dtsRes.ok || activeSignal?.aborted) return null;
    const text = await dtsRes.text().catch(() => '');
    if (text && text.length < ATA_MAX_DTS_CHARS) return text;
    return null;
  };

  const probes: Array<Promise<string | null>> = [probeEsmSh(), probeJsDelivr(pkgName)];
  if (!pkgName.startsWith('@types/')) {
    const typesPkgName = pkgName.startsWith('@')
      ? `@types/${pkgName.slice(1).replace('/', '__')}`
      : `@types/${pkgName}`;
    probes.push(probeJsDelivr(typesPkgName));
  }

  return new Promise<string | null>((resolve) => {
    let settled = false;
    let remaining = probes.length;
    for (const probe of probes) {
      probe
        .then((result) => {
          if (settled) return;
          if (result) {
            settled = true;
            raceCtrl?.abort();
            resolve(result);
            return;
          }
          remaining--;
          if (remaining === 0) {
            settled = true;
            resolve(null);
          }
        })
        .catch(() => {
          if (settled) return;
          remaining--;
          if (remaining === 0) {
            settled = true;
            resolve(null);
          }
        });
    }
  }).finally(() => {
    parentSignal?.removeEventListener('abort', onParentAbort);
  });
}

export class WorkspaceAtaController {
  private monaco: MonacoNamespaceLike | null | undefined;
  private acquired = new Set<string>();
  private inFlight = new Set<string>();
  private queued = new Set<string>();
  private queue: string[] = [];
  private negativeCache = new Map<string, number>();
  private disposables: Array<{ dispose?: () => void }> = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private activeWorkers = 0;
  private readonly maxConcurrency: number;
  private readonly negativeCacheTtlMs: number;
  private readonly fetchLimiter: AtaFetchLimiter;
  private readonly abortController: AbortController | null;

  constructor(
    monaco: MonacoNamespaceLike | null | undefined,
    options?: WorkspaceAtaControllerOptions
  ) {
    this.monaco = monaco;
    this.maxConcurrency = Math.max(1, Math.floor(options?.concurrency ?? DEFAULT_ATA_CONCURRENCY));
    this.negativeCacheTtlMs = Math.max(
      0,
      options?.negativeCacheTtlMs ?? DEFAULT_ATA_NEGATIVE_CACHE_TTL_MS
    );
    this.fetchLimiter = new AtaFetchLimiter(this.maxConcurrency);
    this.abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeAtaControllers.add(this);
  }

  public scheduleScan(files: Record<string, string>, delayMs = 450): void {
    if (this.disposed) return;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.disposed) return;
      void this.scanNow(files);
    }, delayMs);
  }

  public async scanNow(files: Record<string, string>): Promise<void> {
    if (this.disposed) return;
    const tsLang = this.monaco?.languages?.typescript;
    if (!tsLang?.typescriptDefaults?.addExtraLib) return;

    // Also inspect installed VFS /workspace/node_modules/<pkg>/.d.ts first if present in workspace map
    const specs = extractBarePackageSpecifiers(files);
    for (const pkgName of specs) {
      if (
        this.acquired.has(pkgName) ||
        this.inFlight.has(pkgName) ||
        this.queued.has(pkgName) ||
        this.isNegativelyCached(pkgName)
      ) {
        continue;
      }
      this.queued.add(pkgName);
      this.queue.push(pkgName);
    }
    this.drainQueue();
  }

  public registerLocalPackageTypes(pkgName: string, dtsContent: string): void {
    if (this.disposed || !pkgName || !dtsContent) return;
    this.negativeCache.delete(pkgName);
    void clearAtaNegativeCache(pkgName);
    if (this.acquired.has(pkgName)) return;
    this.injectExtraLib(pkgName, dtsContent);
  }

  private isNegativelyCached(pkgName: string): boolean {
    const expiresAt = this.negativeCache.get(pkgName);
    if (expiresAt === undefined) return false;
    if (expiresAt > Date.now()) return true;
    this.negativeCache.delete(pkgName);
    return false;
  }

  private drainQueue(): void {
    if (this.disposed) {
      this.queue.length = 0;
      this.queued.clear();
      return;
    }
    while (this.activeWorkers < this.maxConcurrency && this.queue.length > 0) {
      const pkgName = this.queue.shift();
      if (!pkgName) break;
      this.queued.delete(pkgName);
      if (
        this.acquired.has(pkgName) ||
        this.inFlight.has(pkgName) ||
        this.isNegativelyCached(pkgName)
      ) {
        continue;
      }
      this.inFlight.add(pkgName);
      this.activeWorkers++;
      void this.acquireOne(pkgName).finally(() => {
        this.inFlight.delete(pkgName);
        this.activeWorkers = Math.max(0, this.activeWorkers - 1);
        this.drainQueue();
      });
    }
  }

  private injectExtraLib(pkgName: string, rawDts: string): void {
    if (this.disposed) return;
    const tsLang = this.monaco?.languages?.typescript;
    if (!tsLang?.typescriptDefaults?.addExtraLib) return;
    this.acquired.add(pkgName);

    const hasDeclareModule = new RegExp(
      `declare\\s+module\\s+['"]${pkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`
    ).test(rawDts);
    const wrapped = hasDeclareModule
      ? rawDts
      : `${rawDts}\n;declare module '${pkgName}' { export * from 'file:///node_modules/${pkgName}/index'; }\n`;
    const fileUri = `file:///node_modules/${pkgName}/index.d.ts`;
    try {
      const d1 = tsLang.typescriptDefaults.addExtraLib(rawDts, fileUri);
      if (d1) this.disposables.push(d1);
      if (tsLang.javascriptDefaults?.addExtraLib) {
        const d2 = tsLang.javascriptDefaults.addExtraLib(wrapped, fileUri);
        if (d2) this.disposables.push(d2);
      }
    } catch (_err) {
      void _err;
    }
  }

  private async acquireOne(pkgName: string): Promise<void> {
    if (this.disposed || this.acquired.has(pkgName) || this.isNegativelyCached(pkgName)) return;
    const cached = await readAtaCache(pkgName);
    if (this.disposed || this.acquired.has(pkgName)) return;
    if (cached?.kind === 'hit') {
      this.negativeCache.delete(pkgName);
      this.injectExtraLib(pkgName, cached.dts);
      return;
    }
    if (cached?.kind === 'miss') {
      this.negativeCache.set(pkgName, cached.expiresAt);
      return;
    }
    const signal = this.abortController?.signal;
    const fetched = await fetchPackageDtsFromCdn(pkgName, signal, this.fetchLimiter);
    if (this.disposed || this.acquired.has(pkgName)) return;
    if (fetched) {
      this.negativeCache.delete(pkgName);
      await writeAtaCache(pkgName, fetched);
      if (this.disposed || this.acquired.has(pkgName)) return;
      this.injectExtraLib(pkgName, fetched);
      return;
    }
    if (!signal?.aborted && this.negativeCacheTtlMs > 0) {
      const expiresAt = Date.now() + this.negativeCacheTtlMs;
      this.negativeCache.set(pkgName, expiresAt);
      await writeAtaNegativeCache(pkgName, expiresAt);
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.queue.length = 0;
    this.queued.clear();
    this.abortController?.abort();
    for (const d of this.disposables) {
      try {
        d?.dispose?.();
      } catch (_err) {
        void _err;
      }
    }
    this.disposables = [];
    activeAtaControllers.delete(this);
    if (activeAtaControllers.size === 0) {
      closeSharedAtaDb();
    }
  }
}

/**
 * Registers cross-file Go to Definition (`F12` / `Cmd+Click`) so Monaco switches tabs automatically.
 */
export function registerCrossFileEditorOpener(
  monaco: MonacoNamespaceLike | null | undefined,
  onOpenWorkspaceFile: (relPath: string, lineNumber?: number, column?: number) => boolean | void,
  workspacePrefix = '/workspace'
): { dispose: () => void } {
  if (!monaco?.editor || typeof monaco.editor.registerEditorOpener !== 'function') {
    return { dispose: () => {} };
  }
  return monaco.editor.registerEditorOpener({
    openCodeEditor(
      _source: unknown,
      resource: MonacoUriLike | string,
      selectionOrPosition?: Partial<MonacoRangeLike & MonacoPositionLike>
    ): boolean {
      const targetRel = fromWorkspaceModelUri(resource, workspacePrefix);
      if (!targetRel) return false;
      const line = selectionOrPosition?.startLineNumber ?? selectionOrPosition?.lineNumber ?? 1;
      const col = selectionOrPosition?.startColumn ?? selectionOrPosition?.column ?? 1;
      const handled = onOpenWorkspaceFile(targetRel, line, col);
      return handled !== false;
    }
  });
}

function isJsxModelUri(uri: MonacoUriLike | string | null | undefined): boolean {
  if (!uri) return false;
  const raw = typeof uri === 'string' ? uri : String(uri.path || uri.toString?.() || '');
  if (!raw) return false;
  const normalized = raw
    .replace(/\\/g, '/')
    .replace(/[?#].*$/, '')
    .trim()
    .toLowerCase();
  return normalized.endsWith('.jsx') || normalized.endsWith('.tsx');
}

function stripQuotedAndBracedSegments(text: string): string {
  let out = '';
  let quote: string | null = null;
  let braceDepth = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote !== null) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      if (braceDepth === 0) out += ' ';
      quote = ch;
    } else if (ch === '{') {
      if (braceDepth === 0) out += ' ';
      braceDepth++;
    } else if (ch === '}' && braceDepth > 0) {
      braceDepth--;
    } else if (braceDepth === 0) {
      out += ch;
    }
  }

  return out;
}

function isLikelyJsxOpeningTagContext(linePrefix: string, tagMatch: RegExpMatchArray): boolean {
  const beforeOpen = linePrefix.slice(0, tagMatch.index ?? 0);
  if (/[A-Za-z0-9_$)\]]$/.test(beforeOpen)) return false;

  const innerText = tagMatch[0].slice(1, -1);
  const bareText = stripQuotedAndBracedSegments(innerText);
  if (bareText.includes('&&') || bareText.includes('||') || /\bextends\b/.test(bareText)) {
    return false;
  }
  return true;
}

/**
 * Attaches HTML / JSX / TSX auto-closing tag insertion (`<div>` -> `<div>|</div>`) to a Monaco editor instance.
 */
export function attachAutoCloseTagBehavior(
  monaco: MonacoNamespaceLike | null | undefined,
  editor: MonacoEditorLike | null | undefined
): { dispose: () => void } {
  if (!editor || typeof editor.onDidChangeModelContent !== 'function') {
    return { dispose: () => {} };
  }
  let isInserting = false;
  const sub = editor.onDidChangeModelContent((event: MonacoChangeEventLike) => {
    if (isInserting || !event || !Array.isArray(event.changes) || event.changes.length !== 1)
      return;
    const change = event.changes[0];
    if (change.text !== '>') return;

    const model = editor.getModel?.();
    if (!model) return;
    const langId = typeof model.getLanguageId === 'function' ? model.getLanguageId() : '';
    const isJsOrTs = langId === 'javascript' || langId === 'typescript';
    if (langId !== 'html' && langId !== 'xml' && !isJsOrTs) return;
    if (isJsOrTs && !isJsxModelUri(model.uri)) return;

    const lineNumber = change.range.startLineNumber;
    const afterCol = change.range.startColumn + 1;
    const linePrefix = String(model.getLineContent(lineNumber) || '').slice(0, afterCol - 1);

    // Ignore self-closing `/>`, closing `</tag>`, comments `-->`, or comparison operators `a >`
    if (linePrefix.endsWith('/>') || linePrefix.endsWith('-->') || linePrefix.endsWith('=>'))
      return;
    const tagMatch = linePrefix.match(/<([A-Za-z][A-Za-z0-9._:-]*)(?:\s+[^<>]*?)?>$/);
    if (!tagMatch) return;
    if (isJsOrTs && !isLikelyJsxOpeningTagContext(linePrefix, tagMatch)) return;
    const tagName = tagMatch[1];
    if (VOID_HTML_TAGS.has(tagName.toLowerCase())) return;

    // Avoid duplicating if closing tag already immediately follows cursor
    const lineSuffix = String(model.getLineContent(lineNumber) || '').slice(afterCol - 1);
    if (lineSuffix.startsWith(`</${tagName}>`)) return;

    isInserting = true;
    try {
      const range = monaco?.Range
        ? new monaco.Range(lineNumber, afterCol, lineNumber, afterCol)
        : {
            startLineNumber: lineNumber,
            startColumn: afterCol,
            endLineNumber: lineNumber,
            endColumn: afterCol
          };
      editor.executeEdits('codelab-auto-close-tag', [
        { range, text: `</${tagName}>`, forceMoveMarkers: false }
      ]);
      editor.setPosition({ lineNumber, column: afterCol });
    } catch (_err) {
      void _err;
    } finally {
      isInserting = false;
    }
  });
  return sub || { dispose: () => {} };
}

interface CssVarInfo {
  value: string;
  file: string;
}

interface CssFileCacheEntry {
  content: string;
  vars: Map<string, string>;
}

interface SqlColumnInfo {
  name: string;
  type: string;
}

interface SqlTableInfo {
  table: string;
  columns: SqlColumnInfo[];
}

interface SqlFileCacheEntry {
  content: string;
  tables: Map<string, SqlColumnInfo[]>;
}

interface SqlMergedSnapshot {
  tables: SqlTableInfo[];
  byLowerName: Map<string, SqlTableInfo>;
}

interface MonacoIntellisenseCache {
  cssFiles: Map<string, CssFileCacheEntry>;
  cssMerged: Map<string, CssVarInfo>;
  cssDirty: boolean;
  cssOrder: string[];
  sqlFiles: Map<string, SqlFileCacheEntry>;
  sqlCurrentContent: string | null;
  sqlCurrentTables: Map<string, SqlColumnInfo[]>;
  sqlMerged: SqlMergedSnapshot;
  sqlDirty: boolean;
  sqlOrder: string[];
}

const monacoIntellisenseCaches = new WeakMap<object, MonacoIntellisenseCache>();

function getMonacoIntellisenseCache(monaco: object): MonacoIntellisenseCache {
  let cache = monacoIntellisenseCaches.get(monaco);
  if (!cache) {
    cache = {
      cssFiles: new Map(),
      cssMerged: new Map(),
      cssDirty: true,
      cssOrder: [],
      sqlFiles: new Map(),
      sqlCurrentContent: null,
      sqlCurrentTables: new Map(),
      sqlMerged: { tables: [], byLowerName: new Map() },
      sqlDirty: true,
      sqlOrder: []
    };
    monacoIntellisenseCaches.set(monaco, cache);
  }
  return cache;
}

const CSS_VAR_FILE_RE = /\.(?:css|scss|less|html)$/i;
const CSS_VAR_DECL_RE = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;}\n]+)/g;
const SQL_FILE_RE = /\.sql$/i;
const SQL_CREATE_TABLE_RE =
  /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s*\(([\s\S]*?)\)\s*;/gi;
const SQL_CONSTRAINT_PREFIX_RE = /^(?:PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)\b/i;
const SQL_COLUMN_RE = /^["`[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s+([A-Za-z0-9_()]+)/;

function parseCssVariablesFromContent(content: string): Map<string, string> {
  const vars = new Map<string, string>();
  if (!content) return vars;
  CSS_VAR_DECL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CSS_VAR_DECL_RE.exec(content)) !== null) {
    if (!vars.has(m[1])) {
      vars.set(m[1], m[2].trim());
    }
  }
  return vars;
}

function collectCssVariables(
  files: Record<string, string>,
  cache: MonacoIntellisenseCache
): Map<string, CssVarInfo> {
  const sourceFiles = files || {};
  const prevOrder = cache.cssOrder;
  const cssFiles = cache.cssFiles;
  let dirty = cache.cssDirty;
  let matchIndex = 0;
  let nextOrder: string[] | null = null;

  for (const file of Object.keys(sourceFiles)) {
    if (!CSS_VAR_FILE_RE.test(file)) continue;
    const raw = sourceFiles[file];
    const content = typeof raw === 'string' ? raw : String(raw || '');
    const entry = cssFiles.get(file);
    if (!entry || entry.content !== content) {
      cssFiles.set(file, {
        content,
        vars: parseCssVariablesFromContent(content)
      });
      dirty = true;
    }
    if (nextOrder !== null) {
      nextOrder.push(file);
    } else if (matchIndex >= prevOrder.length || prevOrder[matchIndex] !== file) {
      nextOrder = prevOrder.slice(0, matchIndex);
      nextOrder.push(file);
      dirty = true;
    }
    matchIndex++;
  }

  if (matchIndex !== prevOrder.length) {
    if (nextOrder === null) {
      nextOrder = prevOrder.slice(0, matchIndex);
    }
    dirty = true;
  }

  if (nextOrder !== null) {
    const activePaths = new Set(nextOrder);
    for (const cachedPath of cssFiles.keys()) {
      if (!activePaths.has(cachedPath)) {
        cssFiles.delete(cachedPath);
      }
    }
    cache.cssOrder = nextOrder;
  }

  if (dirty) {
    const merged = new Map<string, CssVarInfo>();
    for (const file of cache.cssOrder) {
      const entry = cssFiles.get(file);
      if (!entry) continue;
      for (const [name, value] of entry.vars) {
        if (!merged.has(name)) {
          merged.set(name, { value, file });
        }
      }
    }
    cache.cssMerged = merged;
    cache.cssDirty = false;
  }

  return cache.cssMerged;
}

function parseSqlTablesFromContent(content: string): Map<string, SqlColumnInfo[]> {
  const tables = new Map<string, SqlColumnInfo[]>();
  if (!content) return tables;
  SQL_CREATE_TABLE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SQL_CREATE_TABLE_RE.exec(content)) !== null) {
    const tableName = m[1];
    const body = m[2];
    const cols: SqlColumnInfo[] = [];
    for (const rawLine of body.split(',')) {
      const trimmed = rawLine.trim();
      if (!trimmed || SQL_CONSTRAINT_PREFIX_RE.test(trimmed)) continue;
      const colMatch = trimmed.match(SQL_COLUMN_RE);
      if (colMatch) {
        cols.push({ name: colMatch[1], type: colMatch[2].toUpperCase() });
      }
    }
    tables.set(tableName, cols);
  }
  return tables;
}

function collectSqlSchemaTables(
  files: Record<string, string>,
  currentContent: string,
  cache: MonacoIntellisenseCache
): SqlMergedSnapshot {
  const sourceFiles = files || {};
  const prevOrder = cache.sqlOrder;
  const sqlFiles = cache.sqlFiles;
  let dirty = cache.sqlDirty;
  let matchIndex = 0;
  let nextOrder: string[] | null = null;

  for (const file of Object.keys(sourceFiles)) {
    if (!SQL_FILE_RE.test(file)) continue;
    const raw = sourceFiles[file];
    const content = typeof raw === 'string' ? raw : String(raw || '');
    const entry = sqlFiles.get(file);
    if (!entry || entry.content !== content) {
      sqlFiles.set(file, {
        content,
        tables: parseSqlTablesFromContent(content)
      });
      dirty = true;
    }
    if (nextOrder !== null) {
      nextOrder.push(file);
    } else if (matchIndex >= prevOrder.length || prevOrder[matchIndex] !== file) {
      nextOrder = prevOrder.slice(0, matchIndex);
      nextOrder.push(file);
      dirty = true;
    }
    matchIndex++;
  }

  if (matchIndex !== prevOrder.length) {
    if (nextOrder === null) {
      nextOrder = prevOrder.slice(0, matchIndex);
    }
    dirty = true;
  }

  if (nextOrder !== null) {
    const activePaths = new Set(nextOrder);
    for (const cachedPath of sqlFiles.keys()) {
      if (!activePaths.has(cachedPath)) {
        sqlFiles.delete(cachedPath);
      }
    }
    cache.sqlOrder = nextOrder;
  }

  const normalizedCurrent = currentContent || '';
  if (cache.sqlCurrentContent !== normalizedCurrent) {
    cache.sqlCurrentContent = normalizedCurrent;
    cache.sqlCurrentTables = parseSqlTablesFromContent(normalizedCurrent);
    dirty = true;
  }

  if (dirty) {
    const merged = new Map<string, SqlColumnInfo[]>();
    for (const file of cache.sqlOrder) {
      const entry = sqlFiles.get(file);
      if (!entry) continue;
      for (const [tableName, cols] of entry.tables) {
        merged.set(tableName, cols);
      }
    }
    for (const [tableName, cols] of cache.sqlCurrentTables) {
      merged.set(tableName, cols);
    }

    const tables: SqlTableInfo[] = [];
    const byLowerName = new Map<string, SqlTableInfo>();
    for (const [table, columns] of merged) {
      const info: SqlTableInfo = { table, columns };
      tables.push(info);
      const lower = table.toLowerCase();
      if (!byLowerName.has(lower)) {
        byLowerName.set(lower, info);
      }
    }
    cache.sqlMerged = { tables, byLowerName };
    cache.sqlDirty = false;
  }

  return cache.sqlMerged;
}

const SQL_KEYWORDS = [
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE FROM',
  'CREATE TABLE',
  'CREATE INDEX',
  'DROP TABLE',
  'ALTER TABLE',
  'JOIN',
  'LEFT JOIN',
  'INNER JOIN',
  'GROUP BY',
  'ORDER BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'DISTINCT',
  'AS',
  'ON',
  'AND',
  'OR',
  'NOT',
  'NULL',
  'IS NULL',
  'IS NOT NULL',
  'PRIMARY KEY',
  'FOREIGN KEY',
  'REFERENCES',
  'AUTOINCREMENT',
  'DEFAULT',
  'UNIQUE',
  'BEGIN TRANSACTION',
  'COMMIT'
];

const SQL_FUNCTIONS: Array<{ name: string; sig: string; doc: string }> = [
  {
    name: 'COUNT',
    sig: 'COUNT(expr) -> INTEGER',
    doc: 'Returns the number of rows matching the query.'
  },
  {
    name: 'SUM',
    sig: 'SUM(expr) -> NUMERIC',
    doc: 'Returns the sum of non-NULL values in a group.'
  },
  { name: 'AVG', sig: 'AVG(expr) -> REAL', doc: 'Returns the average value of non-NULL values.' },
  { name: 'MIN', sig: 'MIN(expr) -> ANY', doc: 'Returns the minimum non-NULL value.' },
  { name: 'MAX', sig: 'MAX(expr) -> ANY', doc: 'Returns the maximum non-NULL value.' },
  {
    name: 'COALESCE',
    sig: 'COALESCE(x, y, ...) -> ANY',
    doc: 'Returns the first non-NULL argument.'
  },
  {
    name: 'LOWER',
    sig: 'LOWER(str) -> TEXT',
    doc: 'Converts ASCII string characters to lowercase.'
  },
  {
    name: 'UPPER',
    sig: 'UPPER(str) -> TEXT',
    doc: 'Converts ASCII string characters to uppercase.'
  },
  {
    name: 'ROUND',
    sig: 'ROUND(num, digits?) -> REAL',
    doc: 'Rounds a floating-point value to the specified precision.'
  },
  {
    name: 'DATETIME',
    sig: "DATETIME('now', modifier...) -> TEXT",
    doc: 'Returns formatted ISO-8601 date and time.'
  }
];

/**
 * Configures Monaco language services once per `monaco` global instance:
 * - VS Code Modern themes
 * - Node.js ambient `.d.ts` + `tsconfig.json` compiler options
 * - JSON schemas (`package.json`, `tsconfig.json`, `jsconfig.json`)
 * - HTML Emmet completions, CSS cross-file variable completions/hovers, SQL schema completions/hovers
 */
const monacoWorkspaceGetters = new WeakMap<object, WorkspaceFilesGetter>();

export function initializeMonacoIntelligence(
  monaco: MonacoNamespaceLike | null | undefined,
  getWorkspaceFiles: WorkspaceFilesGetter
): void {
  if (!monaco || typeof monaco !== 'object') return;
  monacoWorkspaceGetters.set(monaco, getWorkspaceFiles);
  registerCodeLabMonacoThemes(monaco);
  syncTsConfigToMonaco(monaco, getWorkspaceFiles() || {});

  if (registeredMonacoInstances.has(monaco)) return;
  registeredMonacoInstances.add(monaco);
  const getCurrentFiles = (): Record<string, string> => {
    const fn = monacoWorkspaceGetters.get(monaco);
    return (fn ? fn() : {}) || {};
  };

  // 1. Node.js / Web ambient declarations
  try {
    const tsLang = monaco.languages?.typescript;
    if (tsLang?.typescriptDefaults?.addExtraLib) {
      tsLang.typescriptDefaults.addExtraLib(
        NODE_AMBIENT_DTS,
        'file:///node_modules/@types/node/index.d.ts'
      );
    }
    if (tsLang?.javascriptDefaults?.addExtraLib) {
      tsLang.javascriptDefaults.addExtraLib(
        NODE_AMBIENT_DTS,
        'file:///node_modules/@types/node/index.d.ts'
      );
    }
  } catch (_err) {
    void _err;
  }

  // 2. JSON Schemas (`package.json`, `tsconfig.json`, `jsconfig.json`)
  try {
    const jsonDefaults = monaco.languages?.json?.jsonDefaults;
    if (jsonDefaults?.setDiagnosticsOptions) {
      jsonDefaults.setDiagnosticsOptions({
        validate: true,
        allowComments: true,
        trailingCommas: 'ignore',
        enableSchemaRequest: false,
        schemas: [PACKAGE_JSON_SCHEMA, TSCONFIG_JSON_SCHEMA]
      });
    }
  } catch (_err) {
    void _err;
  }

  if (!monaco.languages?.registerCompletionItemProvider) return;
  const CIK = monaco.languages.CompletionItemKind || {};
  const CITR = monaco.languages.CompletionItemInsertTextRule || {};
  const cache = getMonacoIntellisenseCache(monaco);

  // 3. Emmet 2.0 abbreviation expansion (HTML, JSX/TSX, CSS, SCSS, Less)
  const buildEmmetSuggestion = (
    result: EmmetExpansionResult,
    lineNumber: number,
    docFence: string
  ): Record<string, unknown> => ({
    label: result.abbreviation,
    kind: CIK.Snippet ?? 27,
    detail: 'Emmet Abbreviation',
    documentation: {
      value: `\`\`\`${docFence}\n${result.preview}\n\`\`\``
    },
    insertText: result.expanded,
    insertTextRules: CITR.InsertAsSnippet ?? 4,
    sortText: `!0_${result.abbreviation}`,
    range: {
      startLineNumber: lineNumber,
      startColumn: result.startColumn,
      endLineNumber: lineNumber,
      endColumn: result.endColumn
    }
  });

  monaco.languages.registerCompletionItemProvider('html', {
    triggerCharacters: ['!', '.', '#', '*', '>', '+', ']', '}', ')'],
    provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
      const result = getEmmetCompletionAtPosition(model, position, 'html');
      if (!result) return { suggestions: [] };
      return {
        suggestions: [buildEmmetSuggestion(result, position.lineNumber, 'html')]
      };
    }
  });

  for (const scriptLang of ['javascript', 'typescript'] as const) {
    monaco.languages.registerCompletionItemProvider(scriptLang, {
      triggerCharacters: ['.', '#', '*', '>', '+', ']', '}', ')'],
      provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
        const relPath = fromWorkspaceModelUri(model.uri);
        if (!relPath || !/\.(?:jsx|tsx)$/i.test(relPath)) {
          return { suggestions: [] };
        }
        const result = getEmmetCompletionAtPosition(model, position, 'jsx');
        if (!result) return { suggestions: [] };
        const fence = relPath.toLowerCase().endsWith('.tsx') ? 'tsx' : 'jsx';
        return {
          suggestions: [buildEmmetSuggestion(result, position.lineNumber, fence)]
        };
      }
    });
  }

  for (const cssLang of ['css', 'scss', 'less'] as const) {
    monaco.languages.registerCompletionItemProvider(cssLang, {
      triggerCharacters: ['-', '+', '!', '#'],
      provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
        const result = getEmmetCompletionAtPosition(model, position, cssLang);
        if (!result) return { suggestions: [] };
        return {
          suggestions: [buildEmmetSuggestion(result, position.lineNumber, cssLang)]
        };
      }
    });
  }

  // 3b. Built-in & Workspace `.vscode/*.code-snippets` Completion Providers
  const workspaceSnippetLoader = createWorkspaceSnippetLoader(parseJsoncSafe);
  const SNIPPET_LANGUAGES = [
    'html',
    'css',
    'scss',
    'less',
    'javascript',
    'typescript',
    'json',
    'markdown',
    'python',
    'cpp',
    'sql'
  ] as const;

  for (const snipLang of SNIPPET_LANGUAGES) {
    monaco.languages.registerCompletionItemProvider(snipLang, {
      provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
        const linePrefix = String(model.getLineContent(position.lineNumber) || '').slice(
          0,
          position.column - 1
        );
        // Avoid cluttering CSS `--var` custom property suggestions
        if (
          (snipLang === 'css' || snipLang === 'scss' || snipLang === 'less') &&
          /(?:var\(\s*|--)[a-zA-Z0-9_-]*$/.test(linePrefix)
        ) {
          return { suggestions: [] };
        }

        const relPath = fromWorkspaceModelUri(model.uri);
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endLineNumber: position.lineNumber,
          endColumn: word.endColumn
        };
        const docFence =
          relPath && relPath.toLowerCase().endsWith('.tsx')
            ? 'tsx'
            : relPath && relPath.toLowerCase().endsWith('.jsx')
              ? 'jsx'
              : snipLang;

        const builtins = getBuiltinSnippetsForLanguage(snipLang, relPath);
        const workspaceSnips = workspaceSnippetLoader
          .getSnippets(getCurrentFiles())
          .filter((s) => matchesSnippetScope(s.scopes, snipLang, relPath));

        const suggestions: Array<Record<string, unknown>> = [];
        for (const snip of [...workspaceSnips, ...builtins]) {
          const isWorkspace = snip.source !== 'Built-in Snippet';
          suggestions.push({
            label: snip.prefix,
            kind: CIK.Snippet ?? 27,
            detail: isWorkspace ? `${snip.description} (${snip.source})` : snip.description,
            documentation: {
              value: `${snip.description}\n\n\`\`\`${docFence}\n${snip.preview}\n\`\`\``
            },
            insertText: snip.body,
            insertTextRules: CITR.InsertAsSnippet ?? 4,
            range
          });
        }
        return { suggestions };
      }
    });
  }

  // 4. Cross-file CSS Custom Property (`--var`) completions & hover
  for (const cssLang of ['css', 'scss', 'less']) {
    monaco.languages.registerCompletionItemProvider(cssLang, {
      triggerCharacters: ['-'],
      provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
        const linePrefix = String(model.getLineContent(position.lineNumber) || '').slice(
          0,
          position.column - 1
        );
        if (!/(?:var\(\s*|--)[a-zA-Z0-9_-]*$/.test(linePrefix)) return { suggestions: [] };
        const vars = collectCssVariables(getCurrentFiles(), cache);
        const word = model.getWordUntilPosition(position);
        const startCol = Math.max(1, linePrefix.lastIndexOf('--') + 1 || word.startColumn);
        const range = {
          startLineNumber: position.lineNumber,
          startColumn: startCol,
          endLineNumber: position.lineNumber,
          endColumn: position.column
        };
        return {
          suggestions: Array.from(vars.entries()).map(([name, info]) => ({
            label: name,
            kind: CIK.Variable ?? 5,
            detail: `${info.value} (${info.file})`,
            insertText: name,
            range
          }))
        };
      }
    });

    if (monaco.languages.registerHoverProvider) {
      monaco.languages.registerHoverProvider(cssLang, {
        provideHover(model: MonacoTextModelLike, position: MonacoPositionLike) {
          const line = String(model.getLineContent(position.lineNumber) || '');
          const re = /--[a-zA-Z0-9_-]+/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(line)) !== null) {
            const start = m.index + 1;
            const end = start + m[0].length;
            if (position.column >= start && position.column <= end) {
              const info = collectCssVariables(getCurrentFiles(), cache).get(m[0]);
              if (!info) return null;
              const hoverRange = monaco.Range
                ? new monaco.Range(position.lineNumber, start, position.lineNumber, end)
                : {
                    startLineNumber: position.lineNumber,
                    startColumn: start,
                    endLineNumber: position.lineNumber,
                    endColumn: end
                  };
              return {
                range: hoverRange,
                contents: [
                  { value: `\`\`\`css\n${m[0]}: ${info.value};\n\`\`\`` },
                  { value: `Defined in \`${info.file}\`` }
                ]
              };
            }
          }
          return null;
        }
      });
    }
  }

  // 5. SQL Schema-Aware Completion & Hover Provider
  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.', ' '],
    provideCompletionItems(model: MonacoTextModelLike, position: MonacoPositionLike) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn
      };
      const { tables, byLowerName } = collectSqlSchemaTables(
        getCurrentFiles(),
        model.getValue?.() || '',
        cache
      );
      const linePrefix = String(model.getLineContent(position.lineNumber) || '').slice(
        0,
        position.column - 1
      );
      const dotMatch = linePrefix.match(/([A-Za-z_][A-Za-z0-9_]*)\.[A-Za-z0-9_]*$/);

      if (dotMatch) {
        const tableObj = byLowerName.get(dotMatch[1].toLowerCase());
        if (tableObj) {
          return {
            suggestions: tableObj.columns.map((col) => ({
              label: col.name,
              kind: CIK.Field ?? 4,
              detail: `${tableObj.table}.${col.name} (${col.type})`,
              insertText: col.name,
              range
            }))
          };
        }
      }

      const suggestions: Array<Record<string, unknown>> = [];
      for (const kw of SQL_KEYWORDS) {
        suggestions.push({
          label: kw,
          kind: CIK.Keyword ?? 17,
          detail: 'SQL Keyword',
          insertText: kw,
          range
        });
      }
      for (const fn of SQL_FUNCTIONS) {
        suggestions.push({
          label: fn.name,
          kind: CIK.Function ?? 1,
          detail: fn.sig,
          documentation: fn.doc,
          insertText: `${fn.name}($0)`,
          insertTextRules: CITR.InsertAsSnippet ?? 4,
          range
        });
      }
      for (const t of tables) {
        suggestions.push({
          label: t.table,
          kind: CIK.Struct ?? 6,
          detail: `Table (${t.columns.map((c) => c.name).join(', ')})`,
          insertText: t.table,
          range
        });
        for (const col of t.columns) {
          suggestions.push({
            label: col.name,
            kind: CIK.Field ?? 4,
            detail: `${t.table}.${col.name}: ${col.type}`,
            insertText: col.name,
            range
          });
        }
      }
      return { suggestions };
    }
  });

  if (monaco.languages.registerHoverProvider) {
    monaco.languages.registerHoverProvider('sql', {
      provideHover(model: MonacoTextModelLike, position: MonacoPositionLike) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const upper = word.word.toUpperCase();
        const fn = SQL_FUNCTIONS.find((f) => f.name === upper);
        if (fn) {
          const fnRange = monaco.Range
            ? new monaco.Range(
                position.lineNumber,
                word.startColumn,
                position.lineNumber,
                word.endColumn
              )
            : {
                startLineNumber: position.lineNumber,
                startColumn: word.startColumn,
                endLineNumber: position.lineNumber,
                endColumn: word.endColumn
              };
          return {
            range: fnRange,
            contents: [{ value: `\`\`\`sql\n${fn.sig}\n\`\`\`` }, { value: fn.doc }]
          };
        }
        const { byLowerName } = collectSqlSchemaTables(
          getCurrentFiles(),
          model.getValue?.() || '',
          cache
        );
        const table = byLowerName.get(word.word.toLowerCase());
        if (table) {
          const cols = table.columns.map((c) => `  ${c.name} ${c.type}`).join(',\n');
          const tblRange = monaco.Range
            ? new monaco.Range(
                position.lineNumber,
                word.startColumn,
                position.lineNumber,
                word.endColumn
              )
            : {
                startLineNumber: position.lineNumber,
                startColumn: word.startColumn,
                endLineNumber: position.lineNumber,
                endColumn: word.endColumn
              };
          return {
            range: tblRange,
            contents: [{ value: `\`\`\`sql\nTABLE ${table.table} (\n${cols}\n)\n\`\`\`` }]
          };
        }
        return null;
      }
    });
  }
}

/**
 * Extracts structured symbols from any workspace file for Explorer OUTLINE,
 * cursor-aware Breadcrumbs, and Quick Open `@symbol` / `#workspaceSymbol`.
 */
export function extractDocumentSymbols(filePath: string, content: string): CodeLabSymbolItem[] {
  const symbols: CodeLabSymbolItem[] = [];
  const text = String(content || '');
  if (!text) return symbols;
  const lines = text.split('\n');
  const lang = getMonacoLanguageForFile(filePath);

  if (lang === 'markdown') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*$/);
      if (m) {
        symbols.push({
          name: m[2],
          kind: 'heading',
          detail: `H${m[1].length}`,
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: 1
        });
      }
    }
    return symbols;
  }

  if (lang === 'python') {
    let activeClass: { name: string; indent: number; idx: number } | null = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const indent = (line.match(/^(\s*)/)?.[1] || '').length;
      if (
        activeClass &&
        line.trim() &&
        !line.trim().startsWith('#') &&
        indent <= activeClass.indent
      ) {
        symbols[activeClass.idx].endLine = Math.max(symbols[activeClass.idx].line, i);
        activeClass = null;
      }
      const clsMatch = line.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (clsMatch) {
        const idx =
          symbols.push({
            name: clsMatch[1],
            kind: 'class',
            file: filePath,
            line: i + 1,
            endLine: lines.length,
            column: line.indexOf(clsMatch[1]) + 1
          }) - 1;
        activeClass = { name: clsMatch[1], indent, idx };
        continue;
      }
      const defMatch = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
      if (defMatch) {
        symbols.push({
          name: defMatch[1],
          kind: activeClass && indent > activeClass.indent ? 'method' : 'function',
          detail: `(${defMatch[2].trim()})`,
          containerName: activeClass && indent > activeClass.indent ? activeClass.name : undefined,
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: line.indexOf(defMatch[1]) + 1
        });
      }
    }
    return symbols;
  }

  if (lang === 'cpp') {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;
      const typeMatch = line.match(/^\s*(class|struct|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (typeMatch) {
        symbols.push({
          name: typeMatch[2],
          kind: typeMatch[1] === 'struct' ? 'struct' : typeMatch[1] === 'enum' ? 'enum' : 'class',
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: line.indexOf(typeMatch[2]) + 1
        });
        continue;
      }
      const fnMatch = line.match(
        /^\s*(?:template\s*<[^>]+>\s*)?(?:inline\s+|static\s+|virtual\s+|constexpr\s+)*[A-Za-z_][A-Za-z0-9_:<>,&\s*]*\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;{}]*)\)\s*(?:const\s*)?(?:noexcept\s*)?\{?/
      );
      if (fnMatch && !/^(?:if|for|while|switch|catch|return)$/.test(fnMatch[1])) {
        symbols.push({
          name: fnMatch[1],
          kind: 'function',
          detail: `(${fnMatch[2].trim()})`,
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: line.indexOf(fnMatch[1]) + 1
        });
      }
    }
    return symbols;
  }

  if (lang === 'sql') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(
        /^\s*CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?(TABLE|VIEW|INDEX|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][A-Za-z0-9_]*)/i
      );
      if (m) {
        symbols.push({
          name: m[2],
          kind: 'table',
          detail: m[1].toUpperCase(),
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: lines[i].indexOf(m[2]) + 1
        });
      }
    }
    return symbols;
  }

  if (lang === 'css' || lang === 'scss' || lang === 'less') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*([.#@][A-Za-z0-9_.:[\]="\s>-]+?)\s*\{/);
      if (m) {
        symbols.push({
          name: m[1].trim(),
          kind: 'property',
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: 1
        });
      }
    }
    return symbols;
  }

  if (lang === 'json') {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s{1,4}"([^"]+)"\s*:/);
      if (m) {
        symbols.push({
          name: m[1],
          kind: 'property',
          file: filePath,
          line: i + 1,
          endLine: i + 1,
          column: lines[i].indexOf(m[1]) + 1
        });
      }
    }
    return symbols;
  }

  // Default: TypeScript / JavaScript
  let activeContainer: { name: string; braceDepth: number; idx: number } | null = null;
  let braceDepth = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed.startsWith('//') && !trimmed.startsWith('*')) {
      const classMatch = line.match(
        /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(class|interface|enum|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/
      );
      if (classMatch) {
        const kind = classMatch[1] as SymbolKindName;
        const idx =
          symbols.push({
            name: classMatch[2],
            kind,
            file: filePath,
            line: i + 1,
            endLine: i + 1,
            column: line.indexOf(classMatch[2]) + 1
          }) - 1;
        if (kind === 'class' || kind === 'interface' || kind === 'enum') {
          activeContainer = { name: classMatch[2], braceDepth, idx };
        }
      } else {
        const fnMatch = line.match(
          /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/
        );
        if (fnMatch) {
          symbols.push({
            name: fnMatch[1],
            kind: 'function',
            detail: `(${fnMatch[2].trim()})`,
            file: filePath,
            line: i + 1,
            endLine: i + 1,
            column: line.indexOf(fnMatch[1]) + 1
          });
        } else {
          const arrowMatch = line.match(
            /^\s*(?:export\s+)?(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][A-Za-z0-9_$]*))\s*=>/
          );
          if (arrowMatch) {
            symbols.push({
              name: arrowMatch[2],
              kind: 'function',
              detail: `(${(arrowMatch[3] ?? arrowMatch[4] ?? '').trim()}) =>`,
              file: filePath,
              line: i + 1,
              endLine: i + 1,
              column: line.indexOf(arrowMatch[2]) + 1
            });
          } else if (activeContainer && braceDepth === activeContainer.braceDepth + 1) {
            const methodMatch = line.match(
              /^\s*(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|get\s+|set\s+)*([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?::[^{;]+)?\{/
            );
            if (methodMatch && !/^(?:if|for|while|switch|catch)$/.test(methodMatch[1])) {
              symbols.push({
                name: methodMatch[1],
                kind: 'method',
                detail: `(${methodMatch[2].trim()})`,
                containerName: activeContainer.name,
                file: filePath,
                line: i + 1,
                endLine: i + 1,
                column: line.indexOf(methodMatch[1]) + 1
              });
            }
          } else if (braceDepth === 0) {
            const constMatch = line.match(
              /^\s*(?:export\s+)?(const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::\s*([^=;]+))?\s*=/
            );
            if (constMatch) {
              symbols.push({
                name: constMatch[2],
                kind: constMatch[1] === 'const' ? 'constant' : 'variable',
                detail: constMatch[3]?.trim(),
                file: filePath,
                line: i + 1,
                endLine: i + 1,
                column: line.indexOf(constMatch[2]) + 1
              });
            }
          }
        }
      }
    }

    for (let c = 0; c < line.length; c++) {
      if (line[c] === '{') braceDepth++;
      else if (line[c] === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        if (activeContainer && braceDepth <= activeContainer.braceDepth) {
          symbols[activeContainer.idx].endLine = i + 1;
          activeContainer = null;
        }
      }
    }
  }

  for (let s = 0; s < symbols.length; s++) {
    if (symbols[s].endLine <= symbols[s].line) {
      const nextLine = symbols[s + 1] ? symbols[s + 1].line - 1 : lines.length;
      symbols[s].endLine = Math.max(symbols[s].line, nextLine);
    }
  }

  return symbols;
}

export function findEnclosingSymbolAtLine(
  symbols: CodeLabSymbolItem[],
  lineNumber: number
): CodeLabSymbolItem | null {
  let best: CodeLabSymbolItem | null = null;
  for (const sym of symbols) {
    if (lineNumber >= sym.line && lineNumber <= sym.endLine) {
      if (!best || sym.line >= best.line) {
        best = sym;
      }
    }
  }
  return best;
}
