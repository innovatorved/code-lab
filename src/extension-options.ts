/**
 * Zod-free option validation for Guided Lab, C++, and Python extensions.
 *
 * `src/extensions/{guided-lab,cpp,python}.ts` import this module instead of
 * `src/schemas.ts` so standalone extension bundles and `dist/code-lab.js` do
 * not embed ~101 KB of Zod. `src/schemas.ts` (`./schemas`) remains unchanged
 * for external hosts that validate options with Zod.
 */

export const LANGUAGE_IDS = ['js', 'ts', 'cpp', 'py', 'sql', 'sh'] as const;
export type LanguageId = (typeof LANGUAGE_IDS)[number];

export interface GuidedStep {
  id: string;
  title: string;
  concept?: string;
  targetFile?: string;
  targetSymbol?: string;
  symbol?: string;
  instructions: string | string[];
  hint?: string;
  testNames?: string[];
  setup?: string;
  check?: string;
  timeoutMs?: number;
}

export interface GuidedLabExtensionOptions {
  steps?: GuidedStep[];
  stepIndex?: number;
  mode?: 'guided' | 'sandbox';
  language?: LanguageId;
  lang?: LanguageId;
  starterFiles?: Record<string, string>;
  solutionFiles?: Record<string, string>;
  tsStarterFiles?: Record<string, string>;
  tsSolutionFiles?: Record<string, string>;
  tsFiles?: Record<string, string>;
  cppStarterFiles?: Record<string, string>;
  cppSolutionFiles?: Record<string, string>;
  cppFiles?: Record<string, string>;
  pyStarterFiles?: Record<string, string>;
  pySolutionFiles?: Record<string, string>;
  pyFiles?: Record<string, string>;
  pyEntry?: string;
  pyTestEntry?: string;
  pyTestCode?: string;
  shStarterFiles?: Record<string, string>;
  shSolutionFiles?: Record<string, string>;
  shFiles?: Record<string, string>;
  summary?: string;
  onStepComplete?: (step: GuidedStep, index: number) => void;
  onLabComplete?: (labId: string) => void;
}

export interface ResolvedGuidedLabOptions extends GuidedLabExtensionOptions {
  steps: GuidedStep[];
  stepIndex: number;
  mode: 'guided' | 'sandbox';
}

export type CppToolchainProgressStage =
  | 'downloading'
  | 'caching'
  | 'extracting'
  | 'compiling'
  | 'linking'
  | 'ready'
  | 'error';

export interface CppToolchainProgress {
  stage: CppToolchainProgressStage;
  loadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  message?: string;
}

export type CppStd = 'c++17' | 'c++20' | 'c++23';
export type CppOptLevel = '-O0' | '-O1' | '-O2' | '-O3';

export interface CppExtensionOptions {
  toolchainUrl?: string;
  clangWasmUrl?: string;
  clangUrl?: string;
  lldWasmUrl?: string;
  lldUrl?: string;
  sysrootTarUrl?: string;
  sysrootUrl?: string;
  cacheInIndexedDB?: boolean;
  preload?: boolean;
  std?: CppStd;
  optLevel?: CppOptLevel;
  flags?: string[];
  headers?: Record<string, string>;
  extraHeaders?: Record<string, string>;
  files?: Record<string, string>;
  starterFiles?: Record<string, string>;
  solutionFiles?: Record<string, string>;
  onProgress?: (progress: CppToolchainProgress) => void;
}

export interface ResolvedCppOptions extends CppExtensionOptions {
  cacheInIndexedDB: boolean;
  preload: boolean;
  std: CppStd;
  optLevel: CppOptLevel;
  flags: string[];
}

export type PythonToolchainProgressStage =
  | 'downloading'
  | 'caching'
  | 'extracting'
  | 'initializing'
  | 'ready'
  | 'error';

export interface PythonToolchainProgress {
  stage: PythonToolchainProgressStage;
  loadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  message?: string;
}

export interface PythonExtensionOptions {
  cdnBaseUrl?: string;
  indexUrl?: string;
  pyodideIndexUrl?: string;
  cacheInIndexedDB?: boolean;
  preload?: boolean;
  activate?: boolean;
  entry?: string;
  testEntry?: string;
  packages?: string[];
  preloadPackages?: string[];
  compilerMemoryLimitMb?: number;
  files?: Record<string, string>;
  starterFiles?: Record<string, string>;
  solutionFiles?: Record<string, string>;
  onProgress?: (progress: PythonToolchainProgress) => void;
}

export interface ResolvedPythonOptions extends PythonExtensionOptions {
  cacheInIndexedDB: boolean;
  preload: boolean;
  entry: string;
  testEntry: string;
}

const LANGUAGE_ID_SET = new Set<string>(LANGUAGE_IDS);
const CPP_STD_SET = new Set<string>(['c++17', 'c++20', 'c++23']);
const CPP_OPT_SET = new Set<string>(['-O0', '-O1', '-O2', '-O3']);

function fail(scope: string, message: string): never {
  throw new TypeError(`${scope}: ${message}`);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(scope: string, value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') fail(scope, `${name} must be a string`);
  return value;
}

function defaultString(scope: string, value: unknown, name: string, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string') fail(scope, `${name} must be a string`);
  return value;
}

function optionalBool(scope: string, value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') fail(scope, `${name} must be a boolean`);
  return value;
}

function defaultBool(scope: string, value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(scope, `${name} must be a boolean`);
  return value;
}

function optionalStringArray(scope: string, value: unknown, name: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    fail(scope, `${name} must be an array of strings`);
  }
  return [...value];
}

function optionalStringRecord(
  scope: string,
  value: unknown,
  name: string
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isPlainRecord(value)) fail(scope, `${name} must be a record of strings`);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') fail(scope, `${name}["${k}"] must be a string`);
    out[k] = v;
  }
  return out;
}

function optionalFunction<T>(scope: string, value: unknown, name: string): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'function') fail(scope, `${name} must be a function`);
  return value as T;
}

function parseGuidedStep(value: unknown, index: number): GuidedStep {
  const scope = `guided-lab.steps[${index}]`;
  if (!isPlainRecord(value)) fail(scope, 'step must be an object');

  if (typeof value.id !== 'string' || value.id.length < 1) {
    fail(scope, 'id must be a non-empty string');
  }
  if (typeof value.title !== 'string' || value.title.length < 1) {
    fail(scope, 'title must be a non-empty string');
  }

  let instructions: string | string[];
  if (typeof value.instructions === 'string') {
    instructions = value.instructions;
  } else if (
    Array.isArray(value.instructions) &&
    value.instructions.every((item) => typeof item === 'string')
  ) {
    instructions = [...value.instructions];
  } else {
    fail(scope, 'instructions must be a string or an array of strings');
  }

  let timeoutMs: number | undefined;
  if (value.timeoutMs !== undefined) {
    if (
      typeof value.timeoutMs !== 'number' ||
      !Number.isInteger(value.timeoutMs) ||
      value.timeoutMs <= 0 ||
      value.timeoutMs > 300000
    ) {
      fail(scope, 'timeoutMs must be a positive integer <= 300000');
    }
    timeoutMs = value.timeoutMs;
  }

  const out: GuidedStep = {
    id: value.id,
    title: value.title,
    instructions
  };
  const concept = optionalString(scope, value.concept, 'concept');
  if (concept !== undefined) out.concept = concept;
  const targetFile = optionalString(scope, value.targetFile, 'targetFile');
  if (targetFile !== undefined) out.targetFile = targetFile;
  const targetSymbol = optionalString(scope, value.targetSymbol, 'targetSymbol');
  if (targetSymbol !== undefined) out.targetSymbol = targetSymbol;
  const symbol = optionalString(scope, value.symbol, 'symbol');
  if (symbol !== undefined) out.symbol = symbol;
  const hint = optionalString(scope, value.hint, 'hint');
  if (hint !== undefined) out.hint = hint;
  const testNames = optionalStringArray(scope, value.testNames, 'testNames');
  if (testNames !== undefined) out.testNames = testNames;
  const setup = optionalString(scope, value.setup, 'setup');
  if (setup !== undefined) out.setup = setup;
  const check = optionalString(scope, value.check, 'check');
  if (check !== undefined) out.check = check;
  if (timeoutMs !== undefined) out.timeoutMs = timeoutMs;
  return out;
}

/** Validate and apply defaults for `guidedLabExtension`. Mirrors `GuidedLabExtensionOptionsSchema.partial()`. */
export function parseGuidedLabOptions(input: unknown = {}): ResolvedGuidedLabOptions {
  const scope = 'guided-lab';
  if (!isPlainRecord(input)) fail(scope, 'options must be an object');

  let steps: GuidedStep[] = [];
  if (input.steps !== undefined) {
    if (!Array.isArray(input.steps)) fail(scope, 'steps must be an array');
    steps = input.steps.map((step, i) => parseGuidedStep(step, i));
  }

  let stepIndex = 0;
  if (input.stepIndex !== undefined) {
    if (typeof input.stepIndex !== 'number' || !Number.isInteger(input.stepIndex) || input.stepIndex < 0) {
      fail(scope, 'stepIndex must be a non-negative integer');
    }
    stepIndex = input.stepIndex;
  }

  let mode: 'guided' | 'sandbox' = 'guided';
  if (input.mode !== undefined) {
    if (input.mode !== 'guided' && input.mode !== 'sandbox') {
      fail(scope, "mode must be 'guided' or 'sandbox'");
    }
    mode = input.mode;
  }

  const out: ResolvedGuidedLabOptions = {
    steps,
    stepIndex,
    mode
  };

  if (input.language !== undefined) {
    if (typeof input.language !== 'string' || !LANGUAGE_ID_SET.has(input.language)) {
      fail(scope, 'language must be a valid LanguageId');
    }
    out.language = input.language as LanguageId;
  }
  if (input.lang !== undefined) {
    if (typeof input.lang !== 'string' || !LANGUAGE_ID_SET.has(input.lang)) {
      fail(scope, 'lang must be a valid LanguageId');
    }
    out.lang = input.lang as LanguageId;
  }

  const recordFields = [
    'starterFiles',
    'solutionFiles',
    'tsStarterFiles',
    'tsSolutionFiles',
    'tsFiles',
    'cppStarterFiles',
    'cppSolutionFiles',
    'cppFiles',
    'pyStarterFiles',
    'pySolutionFiles',
    'pyFiles',
    'shStarterFiles',
    'shSolutionFiles',
    'shFiles'
  ] as const;
  for (const field of recordFields) {
    const rec = optionalStringRecord(scope, input[field], field);
    if (rec !== undefined) out[field] = rec;
  }

  const pyEntry = optionalString(scope, input.pyEntry, 'pyEntry');
  if (pyEntry !== undefined) out.pyEntry = pyEntry;
  const pyTestEntry = optionalString(scope, input.pyTestEntry, 'pyTestEntry');
  if (pyTestEntry !== undefined) out.pyTestEntry = pyTestEntry;
  const pyTestCode = optionalString(scope, input.pyTestCode, 'pyTestCode');
  if (pyTestCode !== undefined) out.pyTestCode = pyTestCode;
  const summary = optionalString(scope, input.summary, 'summary');
  if (summary !== undefined) out.summary = summary;

  const onStepComplete = optionalFunction<GuidedLabExtensionOptions['onStepComplete']>(
    scope,
    input.onStepComplete,
    'onStepComplete'
  );
  if (onStepComplete !== undefined) out.onStepComplete = onStepComplete;

  const onLabComplete = optionalFunction<GuidedLabExtensionOptions['onLabComplete']>(
    scope,
    input.onLabComplete,
    'onLabComplete'
  );
  if (onLabComplete !== undefined) out.onLabComplete = onLabComplete;

  return out;
}

/** Validate and apply defaults for `CppToolchainManager` / `cppExtension`. Mirrors `CppExtensionOptionsSchema`. */
export function parseCppOptions(input: unknown = {}): ResolvedCppOptions {
  const scope = 'cpp';
  if (!isPlainRecord(input)) fail(scope, 'options must be an object');

  let std: CppStd = 'c++20';
  if (input.std !== undefined) {
    if (typeof input.std !== 'string' || !CPP_STD_SET.has(input.std)) {
      fail(scope, "std must be 'c++17', 'c++20', or 'c++23'");
    }
    std = input.std as CppStd;
  }

  let optLevel: CppOptLevel = '-O2';
  if (input.optLevel !== undefined) {
    if (typeof input.optLevel !== 'string' || !CPP_OPT_SET.has(input.optLevel)) {
      fail(scope, "optLevel must be '-O0', '-O1', '-O2', or '-O3'");
    }
    optLevel = input.optLevel as CppOptLevel;
  }

  const flags =
    optionalStringArray(scope, input.flags, 'flags') ?? ['-O2', '-Wall', '-Wextra'];

  const out: ResolvedCppOptions = {
    cacheInIndexedDB: defaultBool(scope, input.cacheInIndexedDB, 'cacheInIndexedDB', true),
    preload: defaultBool(scope, input.preload, 'preload', false),
    std,
    optLevel,
    flags
  };

  const strFields = [
    'toolchainUrl',
    'clangWasmUrl',
    'clangUrl',
    'lldWasmUrl',
    'lldUrl',
    'sysrootTarUrl',
    'sysrootUrl'
  ] as const;
  for (const field of strFields) {
    const val = optionalString(scope, input[field], field);
    if (val !== undefined) out[field] = val;
  }

  const recFields = [
    'headers',
    'extraHeaders',
    'files',
    'starterFiles',
    'solutionFiles'
  ] as const;
  for (const field of recFields) {
    const rec = optionalStringRecord(scope, input[field], field);
    if (rec !== undefined) out[field] = rec;
  }

  const onProgress = optionalFunction<CppExtensionOptions['onProgress']>(
    scope,
    input.onProgress,
    'onProgress'
  );
  if (onProgress !== undefined) out.onProgress = onProgress;

  return out;
}

/** Validate and apply defaults for `PythonToolchainManager` / `pythonExtension`. Mirrors `PythonExtensionOptionsSchema`. */
export function parsePythonOptions(input: unknown = {}): ResolvedPythonOptions {
  const scope = 'python';
  if (!isPlainRecord(input)) fail(scope, 'options must be an object');

  const out: ResolvedPythonOptions = {
    cacheInIndexedDB: defaultBool(scope, input.cacheInIndexedDB, 'cacheInIndexedDB', true),
    preload: defaultBool(scope, input.preload, 'preload', false),
    entry: defaultString(scope, input.entry, 'entry', 'main.py'),
    testEntry: defaultString(scope, input.testEntry, 'testEntry', 'test.py')
  };

  const strFields = ['cdnBaseUrl', 'indexUrl', 'pyodideIndexUrl'] as const;
  for (const field of strFields) {
    const val = optionalString(scope, input[field], field);
    if (val !== undefined) out[field] = val;
  }

  const activate = optionalBool(scope, input.activate, 'activate');
  if (activate !== undefined) out.activate = activate;

  const packages = optionalStringArray(scope, input.packages, 'packages');
  if (packages !== undefined) out.packages = packages;

  const preloadPackages = optionalStringArray(scope, input.preloadPackages, 'preloadPackages');
  if (preloadPackages !== undefined) out.preloadPackages = preloadPackages;

  if (input.compilerMemoryLimitMb !== undefined) {
    if (typeof input.compilerMemoryLimitMb !== 'number' || !Number.isFinite(input.compilerMemoryLimitMb)) {
      fail(scope, 'compilerMemoryLimitMb must be a number');
    }
    out.compilerMemoryLimitMb = input.compilerMemoryLimitMb;
  }

  const recFields = ['files', 'starterFiles', 'solutionFiles'] as const;
  for (const field of recFields) {
    const rec = optionalStringRecord(scope, input[field], field);
    if (rec !== undefined) out[field] = rec;
  }

  const onProgress = optionalFunction<PythonExtensionOptions['onProgress']>(
    scope,
    input.onProgress,
    'onProgress'
  );
  if (onProgress !== undefined) out.onProgress = onProgress;

  return out;
}
