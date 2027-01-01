import * as z from 'zod';
import {
  DEFAULT_UNKERNEL_SDK_URL,
  GUEST_DIR_RE,
  GUEST_MOUNT_RE,
  LINUX_STATUSES,
  isSafeAssetUrl,
  type LinuxMountTree
} from './linux-options';

/**
 * Zod Schemas and Inferred TypeScript Types for code-lab v0.8.0
 */

// ── 1. Guided Step ──────────────────────────────────────────────────────────

export const GuidedStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  concept: z.string().optional(),
  targetFile: z.string().optional(),
  targetSymbol: z.string().optional(),
  symbol: z.string().optional(), // alias for targetSymbol
  instructions: z.union([z.string(), z.array(z.string())]),
  hint: z.string().optional(),
  testNames: z.array(z.string()).optional(),
  // Real Linux (`language: 'sh'`) steps: `setup` prepares the machine, `check` exits 0 to pass.
  setup: z.string().optional(),
  check: z.string().optional(),
  timeoutMs: z.number().int().positive().max(300000).optional()
});

export type GuidedStep = z.infer<typeof GuidedStepSchema>;

// ── 2. Language Bundle ──────────────────────────────────────────────────────

export const LanguageIdSchema = z.enum(['js', 'ts', 'cpp', 'py', 'sql', 'sh']);
export type LanguageId = z.infer<typeof LanguageIdSchema>;
export const LanguageEnum = LanguageIdSchema;

export const LanguageBundleSchema = z.object({
  language: LanguageIdSchema.default('js'),
  files: z.record(z.string(), z.string()).default({}),
  starterFiles: z.record(z.string(), z.string()).optional(),
  solutionFiles: z.record(z.string(), z.string()).optional(),
  entry: z.string().optional(),
  testEntry: z.string().optional()
});

export type LanguageBundle = z.infer<typeof LanguageBundleSchema>;

// ── 3. Guided Lab Extension Options ─────────────────────────────────────────

export const GuidedLabExtensionOptionsSchema = z.object({
  steps: z.array(GuidedStepSchema).default([]),
  stepIndex: z.number().int().nonnegative().default(0),
  mode: z.enum(['guided', 'sandbox']).default('guided'),
  language: LanguageIdSchema.optional(),
  lang: LanguageIdSchema.optional(),
  starterFiles: z.record(z.string(), z.string()).optional(),
  solutionFiles: z.record(z.string(), z.string()).optional(),
  tsStarterFiles: z.record(z.string(), z.string()).optional(),
  tsSolutionFiles: z.record(z.string(), z.string()).optional(),
  tsFiles: z.record(z.string(), z.string()).optional(),
  cppStarterFiles: z.record(z.string(), z.string()).optional(),
  cppSolutionFiles: z.record(z.string(), z.string()).optional(),
  cppFiles: z.record(z.string(), z.string()).optional(),
  pyStarterFiles: z.record(z.string(), z.string()).optional(),
  pySolutionFiles: z.record(z.string(), z.string()).optional(),
  pyFiles: z.record(z.string(), z.string()).optional(),
  pyEntry: z.string().optional(),
  pyTestEntry: z.string().optional(),
  pyTestCode: z.string().optional(),
  shStarterFiles: z.record(z.string(), z.string()).optional(),
  shSolutionFiles: z.record(z.string(), z.string()).optional(),
  shFiles: z.record(z.string(), z.string()).optional(),
  summary: z.string().optional(),
  onStepComplete: z
    .function({ input: [GuidedStepSchema, z.number()], output: z.void() })
    .optional(),
  onLabComplete: z.function({ input: [z.string()], output: z.void() }).optional()
});

export type GuidedLabExtensionOptions = z.input<typeof GuidedLabExtensionOptionsSchema>;

export const CppToolchainProgressSchema = z.object({
  stage: z.enum(['downloading', 'caching', 'extracting', 'compiling', 'linking', 'ready', 'error']),
  loadedBytes: z.number().optional(),
  totalBytes: z.number().optional(),
  percent: z.number().optional(),
  message: z.string().optional()
});

export type CppToolchainProgress = z.infer<typeof CppToolchainProgressSchema>;

export const CppExtensionOptionsSchema = z.object({
  toolchainUrl: z.string().optional(),
  clangWasmUrl: z.string().optional(),
  clangUrl: z.string().optional(),
  lldWasmUrl: z.string().optional(),
  lldUrl: z.string().optional(),
  sysrootTarUrl: z.string().optional(),
  sysrootUrl: z.string().optional(),
  cacheInIndexedDB: z.boolean().default(true),
  preload: z.boolean().default(false),
  std: z.enum(['c++17', 'c++20', 'c++23']).default('c++20'),
  optLevel: z.enum(['-O0', '-O1', '-O2', '-O3']).default('-O2'),
  flags: z.array(z.string()).default(['-O2', '-Wall', '-Wextra']),
  headers: z.record(z.string(), z.string()).optional(),
  extraHeaders: z.record(z.string(), z.string()).optional(),
  files: z.record(z.string(), z.string()).optional(),
  starterFiles: z.record(z.string(), z.string()).optional(),
  solutionFiles: z.record(z.string(), z.string()).optional(),
  onProgress: z.function({ input: [z.any()], output: z.void() }).optional()
});

export type CppExtensionOptions = z.input<typeof CppExtensionOptionsSchema>;

export const PythonToolchainProgressSchema = z.object({
  stage: z.enum(['downloading', 'caching', 'extracting', 'initializing', 'ready', 'error']),
  loadedBytes: z.number().optional(),
  totalBytes: z.number().optional(),
  percent: z.number().optional(),
  message: z.string().optional()
});

export type PythonToolchainProgress = z.infer<typeof PythonToolchainProgressSchema>;

export const PythonExtensionOptionsSchema = z.object({
  cdnBaseUrl: z.string().optional(),
  indexUrl: z.string().optional(),
  pyodideIndexUrl: z.string().optional(),
  cacheInIndexedDB: z.boolean().default(true),
  preload: z.boolean().default(false),
  activate: z.boolean().optional(),
  entry: z.string().default('main.py'),
  testEntry: z.string().default('test.py'),
  packages: z.array(z.string()).optional(),
  preloadPackages: z.array(z.string()).optional(),
  compilerMemoryLimitMb: z.number().optional(),
  files: z.record(z.string(), z.string()).optional(),
  starterFiles: z.record(z.string(), z.string()).optional(),
  solutionFiles: z.record(z.string(), z.string()).optional(),
  onProgress: z.function({ input: [z.any()], output: z.void() }).optional()
});

export type PythonExtensionOptions = z.input<typeof PythonExtensionOptionsSchema>;

export {
  UNKERNEL_VERSION,
  DEFAULT_UNKERNEL_SDK_URL,
  isSafeAssetUrl,
  parseLinuxOptions,
  type LinuxMountTree,
  type LinuxStatus,
  type LinuxExtensionOptions
} from './linux-options';

const SafeAssetUrlSchema = z.string().refine(isSafeAssetUrl, {
  message: 'Expected an https: URL or a same-origin path'
});

const LinuxMountTreeSchema: z.ZodType<LinuxMountTree> = z.lazy(() =>
  z.record(z.string(), z.union([z.string(), z.instanceof(Uint8Array), LinuxMountTreeSchema]))
);

export const LinuxStatusSchema = z.enum(LINUX_STATUSES);

/** Zod mirror of `parseLinuxOptions` (used by `extensions/linux` itself, which stays Zod-free). */
export const LinuxExtensionOptionsSchema = z.object({
  distroUrl: SafeAssetUrlSchema,
  sdkUrl: SafeAssetUrlSchema.default(DEFAULT_UNKERNEL_SDK_URL),
  distroName: z.string().max(64).default('Alpine'),
  memoryMiB: z.number().int().min(64).max(4096).default(256),
  persist: z.enum(['none', 'opfs']).default('none'),
  network: z.literal(false).default(false),
  workspaceDir: z.string().regex(GUEST_DIR_RE).default('/workspace'),
  lessonMounts: z.record(z.string().regex(GUEST_MOUNT_RE), LinuxMountTreeSchema).optional(),
  defaultTimeoutMs: z.number().int().positive().max(300000).default(15000),
  autoBoot: z.boolean().default(true),
  activate: z.boolean().default(true),
  onStatus: z.function({ input: [z.any()], output: z.void() }).optional()
});

// ── 4. GitHub Clone Options & Progress ──────────────────────────────────────

export const CloneProgressPhaseSchema = z.enum([
  'connecting',
  'metadata',
  'downloading',
  'mounting',
  'ready',
  'error'
]);

export type CloneProgressPhase = z.infer<typeof CloneProgressPhaseSchema>;

export const CloneTruncationSummarySchema = z.object({
  truncated: z.boolean(),
  totalSkipped: z.number().int().nonnegative(),
  skippedBinary: z.number().int().nonnegative(),
  skippedTooLarge: z.number().int().nonnegative(),
  skippedOverLimit: z.number().int().nonnegative(),
  maxFiles: z.number().int().positive(),
  maxFileSize: z.number().int().positive(),
  samplePaths: z.object({
    binary: z.array(z.string()),
    tooLarge: z.array(z.string()),
    overLimit: z.array(z.string())
  })
});

export type CloneTruncationSummary = z.infer<typeof CloneTruncationSummarySchema>;

export const CloneProgressEventSchema = z.object({
  phase: CloneProgressPhaseSchema,
  message: z.string(),
  loaded: z.number().optional(),
  total: z.number().optional(),
  code: z.string().optional(),
  truncation: CloneTruncationSummarySchema.optional()
});

export type CloneProgressEvent = z.infer<typeof CloneProgressEventSchema>;

export const GitHubCloneOptionsSchema = z.object({
  intoRoot: z.boolean().default(true),
  targetDir: z.string().default('/workspace'),
  branch: z.string().optional(),
  token: z.string().optional(),
  signal: z.any().optional(),
  depth: z.number().int().positive().optional(),
  maxFiles: z.number().int().positive().default(2000),
  maxFileSize: z
    .number()
    .int()
    .positive()
    .default(5 * 1024 * 1024),
  concurrency: z.number().int().positive().default(8),
  clearExisting: z.boolean().default(false),
  onProgress: z.function({ input: [z.any()], output: z.void() }).optional(),
  fetchImpl: z.any().optional()
});

export type GitHubCloneOptions = z.input<typeof GitHubCloneOptionsSchema>;

// ── 5. Runtime Execution Options ────────────────────────────────────────────

export const RuntimeExecuteOptionsSchema = z.object({
  files: z.record(z.string(), z.string()).optional(),
  entry: z.string().optional(),
  mode: z.enum(['run', 'test', 'repl']).default('run'),
  replCode: z.string().optional(),
  printReplResult: z.boolean().optional(),
  testFilter: z.union([z.string(), z.array(z.string()), z.null()]).optional(),
  timeoutMs: z.number().positive().default(30000),
  maxOutputBytes: z
    .number()
    .positive()
    .default(256 * 1024),
  maxConsoleCalls: z.number().positive().default(5000),
  instanceId: z.string().optional(),
  concurrent: z.boolean().optional(),
  argv: z.union([z.array(z.string()), z.null()]).optional(),
  pid: z.number().int().optional(),
  isBackground: z.boolean().optional(),
  vfs: z.any().optional(),
  activePortTable: z.any().optional(),
  packages: z.record(z.string(), z.any()).optional(),
  npmModules: z.record(z.string(), z.any()).optional(),
  onStdout: z.function({ input: [z.string()], output: z.void() }).optional(),
  onStderr: z.function({ input: [z.string()], output: z.void() }).optional(),
  onTestResult: z.function({ input: [z.any()], output: z.void() }).optional()
});

export type RuntimeExecuteOptions = z.input<typeof RuntimeExecuteOptionsSchema>;

// ── 6. Workspace Snapshot ───────────────────────────────────────────────────

export const WorkspaceSnapshotSchema = z.object({
  version: z.number().default(1),
  timestamp: z.number().optional(),
  files: z.record(z.string(), z.string()),
  openTabs: z.array(z.string()).default([]),
  activeFile: z.string().nullable().optional(),
  mode: z.enum(['guided', 'sandbox']).optional(),
  lang: LanguageIdSchema.optional(),
  labId: z.string().optional()
});

export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

// ── 7. Workbench Options ────────────────────────────────────────────────────

export const WorkbenchOptionsSchema = z.object({
  id: z.string().optional(),
  labId: z.string().optional(),
  buildId: z.string().optional(),
  title: z.string().default('code-lab'),
  summary: z.string().optional(),
  theme: z.enum(['dark', 'light', 'high-contrast', 'auto']).default('auto'),
  persistState: z.boolean().default(true),
  repo: z.string().optional(),
  githubRepo: z.string().optional(),
  branch: z.string().optional(),
  files: z.record(z.string(), z.string()).default({}),
  entry: z.string().default('demo.js'),
  testEntry: z.string().default('test.js'),
  testFile: z.string().optional(),
  backLabel: z.string().default('Back'),
  monacoUrl: z.string().optional(),
  previewOrigin: z.string().optional(),
  logger: z.any().optional(),
  debug: z.boolean().optional(),
  onClose: z.function({ input: [], output: z.void() }).optional(),
  onRun: z.function({ input: [z.any()], output: z.void() }).optional(),
  onTestResult: z.function({ input: [z.any()], output: z.void() }).optional(),
  onCodeChange: z.function({ input: [z.string(), z.string()], output: z.void() }).optional(),
  plugins: z.array(z.any()).optional(),
  extensions: z.array(z.any()).optional(),
  // Backward-compatible guided lab properties:
  steps: z.array(GuidedStepSchema).optional(),
  starterFiles: z.record(z.string(), z.string()).optional(),
  solutionFiles: z.record(z.string(), z.string()).optional(),
  tsFiles: z.record(z.string(), z.string()).optional(),
  tsStarterFiles: z.record(z.string(), z.string()).optional(),
  tsSolutionFiles: z.record(z.string(), z.string()).optional(),
  cppFiles: z.record(z.string(), z.string()).optional(),
  cppStarterFiles: z.record(z.string(), z.string()).optional(),
  cppSolutionFiles: z.record(z.string(), z.string()).optional(),
  pyFiles: z.record(z.string(), z.string()).optional(),
  pyStarterFiles: z.record(z.string(), z.string()).optional(),
  pySolutionFiles: z.record(z.string(), z.string()).optional(),
  pyEntry: z.string().optional().default('main.py'),
  pyTestEntry: z.string().optional().default('test.py'),
  pyTestCode: z.string().optional(),
  shFiles: z.record(z.string(), z.string()).optional(),
  shStarterFiles: z.record(z.string(), z.string()).optional(),
  shSolutionFiles: z.record(z.string(), z.string()).optional(),
  linux: z.any().optional(),
  showWebPreview: z.boolean().optional(),
  embed: z.boolean().optional(),
  view: z.enum(['editor', 'preview', 'both']).optional(),
  hideExplorer: z.boolean().optional(),
  hideTerminal: z.boolean().optional(),
  file: z.string().optional(),
  stdin: z.string().optional(),
  guided: z.any().optional(),
  mode: z.enum(['guided', 'sandbox']).optional(),
  language: LanguageIdSchema.optional(),
  lang: LanguageIdSchema.optional(),
  showLanguageSelector: z.boolean().optional(),
  sqlDialect: z.enum(['postgres', 'sqlite']).optional(),
  sqlFiles: z.record(z.string(), z.string()).optional(),
  settings: z.record(z.string(), z.any()).optional(),
  userSettings: z.record(z.string(), z.any()).optional(),
  defaultSettings: z.record(z.string(), z.any()).optional(),
  config: z.record(z.string(), z.any()).optional(),
  overrides: z.record(z.string(), z.any()).optional(),
  lockSettings: z.boolean().optional(),
  stepIndex: z.number().int().optional(),
  onStepComplete: z.function({ input: [z.any(), z.number()], output: z.void() }).optional(),
  onLabComplete: z.function({ input: [z.string()], output: z.void() }).optional()
});

export type WorkbenchOptions = z.input<typeof WorkbenchOptionsSchema>;

// ── 8. Search Options & Match Results ────────────────────────────────────────

export const SearchOptionsSchema = z.object({
  query: z.string().default(''),
  caseSensitive: z.boolean().optional().default(false),
  wholeWord: z.boolean().optional().default(false),
  regex: z.boolean().optional().default(false),
  isRegex: z.boolean().optional().default(false),
  include: z.string().optional(),
  includeGlob: z.string().optional(),
  includePattern: z.union([z.string(), z.array(z.string())]).optional(),
  exclude: z.string().optional(),
  excludeGlob: z.string().optional(),
  excludePattern: z.union([z.string(), z.array(z.string())]).optional(),
  maxMatches: z.number().int().positive().optional(),
  maxMatchesPerFile: z.number().int().positive().optional()
});

export type SearchOptions = z.input<typeof SearchOptionsSchema>;

// ── 9. Diagnostic Item & Problems ───────────────────────────────────────────

export const DiagnosticSeveritySchema = z.enum(['error', 'warning', 'info', 'hint']);
export type DiagnosticSeverity = z.infer<typeof DiagnosticSeveritySchema>;

export const DiagnosticItemSchema = z.object({
  id: z.string(),
  file: z.string(),
  line: z.number().int(),
  col: z.number().int().optional(),
  column: z.number().int().optional(),
  endLine: z.number().int().optional(),
  endCol: z.number().int().optional(),
  endColumn: z.number().int().optional(),
  message: z.string(),
  severity: DiagnosticSeveritySchema,
  source: z.string().optional(),
  code: z.union([z.string(), z.number()]).optional(),
  tags: z.array(z.string()).optional()
});

export type DiagnosticItem = z.infer<typeof DiagnosticItemSchema>;

// ── 10. Stored Project ──────────────────────────────────────────────────────

export const StoredProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  files: z.record(z.string(), z.string()),
  updatedAt: z.number(),
  createdAt: z.number().optional(),
  entry: z.string().optional(),
  testEntry: z.string().optional(),
  version: z.number().optional()
});

export type StoredProject = z.infer<typeof StoredProjectSchema>;

// ── 11. Git File Status & SCM Summary ───────────────────────────────────────

export const GitFileChangeTypeSchema = z.enum(['modified', 'added', 'deleted', 'untracked']);
export type GitFileChangeType = z.infer<typeof GitFileChangeTypeSchema>;

export const GitFileStatusSchema = z.object({
  path: z.string(),
  status: GitFileChangeTypeSchema,
  staged: z.boolean(),
  oldContent: z.string().optional(),
  newContent: z.string().optional()
});

export type GitFileStatus = z.infer<typeof GitFileStatusSchema>;

export const GitStateSummarySchema = z.object({
  branch: z.string().default('main'),
  headCommit: z.string().optional(),
  branches: z.array(z.string()).default(['main']),
  staged: z.array(GitFileStatusSchema).default([]),
  unstaged: z.array(GitFileStatusSchema).default([]),
  untracked: z.array(GitFileStatusSchema).default([]),
  modified: z.array(GitFileStatusSchema).optional(),
  deleted: z.array(GitFileStatusSchema).optional(),
  hasChanges: z.boolean().default(false),
  isClean: z.boolean().default(true),
  ahead: z.number().int().default(0),
  behind: z.number().int().default(0)
});

export type GitStateSummary = z.infer<typeof GitStateSummarySchema>;
