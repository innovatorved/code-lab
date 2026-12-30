/**
 * @innovatorved/code-lab v0.10.0
 * Browser-native IDE, POSIX Shell, Web Worker Node.js/Bun Runtime, WASI C++20 Toolchain, Python 3.12 WebAssembly, and Git Engine.
 */

export * from './schemas';
export * from './logger';
export { type SafeHtml, isSafeHtml, raw, html } from './html';
export * from './csp';
export * from './zip';
export {
  type StorageBackendType,
  type ProjectSummary,
  type WorkspaceStorageOptions,
  WorkspaceStorage,
  createWorkspaceStorage
} from './storage';
export {
  type SearchMatchItem,
  type SearchMatchGroup,
  type SearchResult,
  type ReplaceResult,
  escapeRegex,
  applyPreserveCase,
  computeMatchReplacement,
  normalizeSearchPath,
  matchesGlob,
  searchInFiles,
  replaceInFiles
} from './search';
export { type DiagnosticListener, DiagnosticsStore, createDiagnosticsStore } from './diagnostics';
export {
  type GitCommitRecord,
  type GitState,
  type GitStatusResult,
  computeShortCommitHash,
  createGitState,
  computeGitStatus,
  stageFile,
  unstageFile,
  commitChanges
} from './scm';
export * from './runtime';
export {
  createPosixShell,
  cloneGitHubRepository,
  parseGitHubRepoUrl,
  GitHubCloneError,
  CodeLabShell
} from './shell';
export * from './terminal';
export { CodeLabWorkbench, Workbench, CodeLabElement, CodeLab } from './workbench';
export * from './workbench/index';
export { guidedLabExtension } from './extensions/guided-lab';
export {
  type JavaScriptExtensionOptions,
  javascriptExtension,
  createJavaScriptExtension
} from './extensions/javascript';
export {
  type TypeScriptExtensionOptions,
  typescriptExtension,
  createTypeScriptExtension
} from './extensions/typescript';
export {
  type CppCompileOptions,
  type CppCompileResult,
  type CppCompilerAdapter,
  type CppSymbolDoc,
  DEFAULT_CPP_CDN_BASE_URL,
  BUILTIN_CPP_HEADERS,
  STANDARD_CPP20_HEADERS,
  CPP_COMPLETIONS_AND_HOVERS,
  extractTarToVfs,
  createTarArchive,
  seedCppHeadersIntoVfs,
  parseCppCompilerFlags,
  CppToolchainManager,
  registerCppCompilerOnRuntime,
  registerMonacoCppLanguageService,
  analyzeCppSource,
  applyClangStderrDiagnostics,
  cppExtension,
  createCppExtension
} from './extensions/cpp';
export {
  type ExtendedPythonExtensionOptions,
  type PythonCompileResult,
  type PythonSymbolDoc,
  DEFAULT_PYTHON_CDN_BASE_URL,
  BUILTIN_PYTHON_MODULES,
  PYTHON_COMPLETIONS_AND_HOVERS,
  PythonToolchainManager,
  seedPythonModulesIntoVfs,
  registerPythonCompilerOnRuntime,
  registerMonacoPythonLanguageService,
  analyzePythonSource,
  applyPythonTracebackDiagnostics,
  formatPythonSource,
  pythonExtension,
  createPythonExtension
} from './extensions/python';

import { guidedLabExtension } from './extensions/guided-lab';
import { javascriptExtension } from './extensions/javascript';
import { typescriptExtension } from './extensions/typescript';
import { cppExtension } from './extensions/cpp';
import { pythonExtension } from './extensions/python';

interface CodeLabGlobalSdk {
  extensions?: Record<string, unknown>;
}

interface CodeLabGlobalRoot {
  CodeLab?: CodeLabGlobalSdk;
}

const root: CodeLabGlobalRoot =
  typeof window !== 'undefined'
    ? (window as unknown as CodeLabGlobalRoot)
    : typeof globalThis !== 'undefined'
      ? (globalThis as unknown as CodeLabGlobalRoot)
      : {};

// Attach extensions to CodeLab SDK
if (root.CodeLab) {
  root.CodeLab.extensions = root.CodeLab.extensions || {};
  root.CodeLab.extensions.guidedLab = guidedLabExtension;
  root.CodeLab.extensions.javascript = javascriptExtension;
  root.CodeLab.extensions.typescript = typescriptExtension;
  root.CodeLab.extensions.cpp = cppExtension;
  root.CodeLab.extensions.python = pythonExtension;
}

export default root.CodeLab || {};
