import {
  type CppExtensionOptions,
  type CppToolchainProgress,
  parseCppOptions
} from '../extension-options';
import type { DiagnosticItem } from '../diagnostics';
import {
  attachMonacoLanguageService,
  createLanguageExtensionFactory,
  createLanguageLintHandler,
  finalizeWorkbenchLanguageInstall,
  mergeLanguageWorkbenchFiles,
  preloadToolchainWithWarning,
  registerMonacoLanguageService,
  registerWorkbenchLanguage
} from './_language-extension-base';
import type {
  MonacoNamespaceLike,
  MonacoPositionLike,
  MonacoRangeLike,
  MonacoTextModelLike,
  MonacoUriLike
} from '../workbench/intellisense';

export interface CppVfsLike {
  existsSync: (path: string) => boolean;
  mkdirSync: (path: string, options?: { recursive?: boolean }) => void;
  writeFileSync: (path: string, content: string | Uint8Array) => void;
  readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  readFileSync(path: string): Uint8Array | ArrayLike<number>;
  readdirSync?: (path: string) => string[];
  statSync?: (path: string) => { isDirectory?: () => boolean; isFile?: () => boolean };
  chmodSync?: (path: string, mode: number) => void;
  rmSync?: (path: string, options?: { recursive?: boolean; force?: boolean }) => void;
}

export interface CppWasiRuntimeLike {
  executeWasiModule?: (
    wasmBinary: Uint8Array | WebAssembly.Module,
    options: {
      vfs: CppVfsLike;
      args: string[];
      env?: Record<string, string>;
      onStdout?: (text: string) => void;
      onStderr?: (text: string) => void;
    }
  ) => Promise<{ exitCode: number }>;
}

export interface CppDiagnosticsStoreLike {
  clear?: (source?: string) => void;
  add?: (item: DiagnosticItem) => void;
  setMany?: (items: ReadonlyArray<DiagnosticItem>, clearSource?: string) => void;
  batch?: (fn: () => void) => void;
  setFileDiagnostics?: (file: string, source: string, items: DiagnosticItem[]) => void;
}

export interface CppMonacoModelLike extends MonacoTextModelLike {
  uri?: MonacoUriLike;
}

export interface CppMonacoNamespaceLike extends Omit<MonacoNamespaceLike, 'languages' | 'editor'> {
  MarkerSeverity: {
    Error: number;
    Warning: number;
    Info: number;
    Hint?: number;
  };
  editor?: NonNullable<MonacoNamespaceLike['editor']> & {
    setModelMarkers?: (
      model: unknown,
      owner: string,
      markers: Array<Record<string, unknown>>
    ) => void;
  };
  languages?: {
    CompletionItemKind?: Record<string, number>;
    CompletionItemInsertTextRule?: Record<string, number>;
    registerCompletionItemProvider: (
      lang: string,
      provider: {
        triggerCharacters?: string[];
        provideCompletionItems: (
          model: CppMonacoModelLike,
          position: MonacoPositionLike
        ) => { suggestions: Array<Record<string, unknown>> };
      }
    ) => unknown;
    registerHoverProvider: (
      lang: string,
      provider: {
        provideHover: (
          model: CppMonacoModelLike,
          position: MonacoPositionLike
        ) => { range: MonacoRangeLike; contents: Array<{ value: string }> } | null;
      }
    ) => unknown;
    registerDefinitionProvider?: (
      lang: string,
      provider: {
        provideDefinition: (
          model: CppMonacoModelLike,
          position: MonacoPositionLike
        ) => { uri: MonacoUriLike | undefined; range: MonacoRangeLike } | null;
      }
    ) => unknown;
  };
}

export type CppCompilerFn = (req: CppCompileRequest) => Promise<{
  ok: boolean;
  exitCode: number;
  wasmBinary: Uint8Array | null;
  outputPath: string;
}>;

/** The slice of `CodeLabWorkbench` touched by the C++ extension. */
export interface CppWorkbenchHost {
  cppToolchain?: CppToolchainManager;
  cppCompiler?: CppCompilerFn;
  cppOptions?: CppExtensionOptions & ExtendedCppExtensionOptions;
  files?: Record<string, string>;
  _monacoReadyHooks?: Array<(monaco: CppMonacoNamespaceLike) => void>;
  enabledLanguages?: Set<string>;
  cppFiles?: Record<string, string>;
  guidedConfig?: {
    cppFiles?: Record<string, string>;
    cppStarterFiles?: Record<string, string>;
    cppSolutionFiles?: Record<string, string>;
    [key: string]: unknown;
  };
  vfs?: CppVfsLike;
  hasMultipleLanguages?: boolean;
  _diagnosticsStore?: CppDiagnosticsStoreLike | null;
  _cppLintHandler?: (file: string, code: string) => void;
  models?: Map<string, unknown>;
  activeFile?: string;
  editor?: { getModel: () => unknown } | null;
  _appendTerminalOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  _handleToolchainProgress?: (label: string, progress: CppToolchainProgress) => void;
  _setRuntimeStatus?: (state: string, message: string) => void;
  setLanguage?: (lang: string) => unknown;
  _refreshToolbarAndTabs?: () => unknown;
  _renderShell?: () => unknown;
  _bindEvents?: () => unknown;
  _renderFileLists?: () => unknown;
  container?: unknown;
}

export interface CppPlugin {
  (
    workbench: CppWorkbenchHost | null,
    runOptions?: ExtendedCppExtensionOptions
  ): CppWorkbenchHost | CppToolchainManager;
  extensionName: 'cpp';
  languageId: 'cpp';
  install: CppPlugin;
}

interface CppGlobalScope {
  CodeLabRuntime?: CppWasiRuntimeLike;
  __codelabCppCompiler?: CppCompilerFn;
  __codelabCppToolchain?: CppToolchainManager;
  monaco?: CppMonacoNamespaceLike;
}

function getCppErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
}

/**
 * Built-in competitive programming & DSA headers seeded into `/usr/include`
 * inside the VirtualFS alongside the WASI sysroot.
 */
export const BUILTIN_CPP_HEADERS: Record<string, string> = {
  '/usr/include/bits/stdc++.h': `// CodeLab <bits/stdc++.h> — Competitive Programming & DSA Umbrella Header
#pragma once
#include <iostream>
#include <iomanip>
#include <sstream>
#include <fstream>
#include <string>
#include <string_view>
#include <vector>
#include <deque>
#include <list>
#include <forward_list>
#include <array>
#include <set>
#include <unordered_set>
#include <map>
#include <unordered_map>
#include <stack>
#include <queue>
#include <bitset>
#include <algorithm>
#include <numeric>
#include <iterator>
#include <functional>
#include <utility>
#include <tuple>
#include <optional>
#include <variant>
#include <any>
#include <memory>
#include <cmath>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <climits>
#include <cfloat>
#include <cstdint>
#include <cassert>
#include <chrono>
#include <random>
#include <complex>
#include <exception>
#include <stdexcept>
#include <type_traits>
#include <limits>
`,

  '/usr/include/codelab/dsa.hpp': `// CodeLab <codelab/dsa.hpp> — Data Structures & Algorithms Utilities
#pragma once
#include <iostream>
#include <vector>
#include <queue>
#include <string>
#include <sstream>
#include <climits>

namespace codelab {

struct ListNode {
  int val;
  ListNode* next;
  ListNode() : val(0), next(nullptr) {}
  explicit ListNode(int x) : val(x), next(nullptr) {}
  ListNode(int x, ListNode* n) : val(x), next(n) {}
};

struct TreeNode {
  int val;
  TreeNode* left;
  TreeNode* right;
  TreeNode() : val(0), left(nullptr), right(nullptr) {}
  explicit TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
  TreeNode(int x, TreeNode* l, TreeNode* r) : val(x), left(l), right(r) {}
};

inline ListNode* buildLinkedList(const std::vector<int>& values) {
  ListNode dummy(0);
  ListNode* tail = &dummy;
  for (int v : values) {
    tail->next = new ListNode(v);
    tail = tail->next;
  }
  return dummy.next;
}

inline std::vector<int> linkedListToVector(const ListNode* head) {
  std::vector<int> out;
  while (head != nullptr) {
    out.push_back(head->val);
    head = head->next;
  }
  return out;
}

inline TreeNode* buildBinaryTree(const std::vector<int>& values, int nullSentinel = INT_MIN) {
  if (values.empty() || values[0] == nullSentinel) return nullptr;
  TreeNode* root = new TreeNode(values[0]);
  std::queue<TreeNode*> q;
  q.push(root);
  size_t i = 1;
  while (!q.empty() && i < values.size()) {
    TreeNode* curr = q.front();
    q.pop();
    if (i < values.size() && values[i] != nullSentinel) {
      curr->left = new TreeNode(values[i]);
      q.push(curr->left);
    }
    i++;
    if (i < values.size() && values[i] != nullSentinel) {
      curr->right = new TreeNode(values[i]);
      q.push(curr->right);
    }
    i++;
  }
  return root;
}

template <typename T>
inline std::string vectorToString(const std::vector<T>& vec) {
  std::ostringstream oss;
  oss << "[";
  for (size_t i = 0; i < vec.size(); ++i) {
    if (i > 0) oss << ", ";
    oss << vec[i];
  }
  oss << "]";
  return oss.str();
}

template <typename T>
inline void printVector(const std::vector<T>& vec) {
  std::cout << vectorToString(vec) << "\\n";
}

} // namespace codelab

using codelab::ListNode;
using codelab::TreeNode;
using codelab::buildLinkedList;
using codelab::linkedListToVector;
using codelab::buildBinaryTree;
using codelab::vectorToString;
using codelab::printVector;
`,

  '/usr/include/codelab/test.hpp': `// CodeLab <codelab/test.hpp> — Zero-Overhead C++ Test Runner for CodeLab Test Suite & Guided Lab
#pragma once
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include <functional>
#include <chrono>
#include <stdexcept>

namespace codelab {
namespace testing {

struct AssertionFailure : public std::exception {
  std::string message;
  std::string actual;
  std::string expected;
  std::string op;
  AssertionFailure(std::string m, std::string a = "", std::string e = "", std::string o = "")
    : message(std::move(m)), actual(std::move(a)), expected(std::move(e)), op(std::move(o)) {}
  const char* what() const noexcept override { return message.c_str(); }
};

inline std::string escapeJson(const std::string& s) {
  std::ostringstream o;
  for (char c : s) {
    switch (c) {
      case '"': o << "\\\\\\""; break;
      case '\\\\': o << "\\\\\\\\"; break;
      case '\\b': o << "\\\\b"; break;
      case '\\f': o << "\\\\f"; break;
      case '\\n': o << "\\\\n"; break;
      case '\\r': o << "\\\\r"; break;
      case '\\t': o << "\\\\t"; break;
      default: o << c; break;
    }
  }
  return o.str();
}

template <typename T>
inline std::string formatVal(const T& val) {
  std::ostringstream oss;
  oss << val;
  return oss.str();
}

template <typename T>
inline std::string formatVal(const std::vector<T>& vec) {
  std::ostringstream oss;
  oss << "[";
  for (size_t i = 0; i < vec.size(); ++i) {
    if (i > 0) oss << ", ";
    oss << formatVal(vec[i]);
  }
  oss << "]";
  return oss.str();
}

inline std::vector<std::string>& currentSuiteStack() {
  static std::vector<std::string> stack;
  return stack;
}

inline int& failedCount() {
  static int count = 0;
  return count;
}

#if !defined(__cpp_exceptions)
inline bool& currentTestFailed() {
  static bool failed = false;
  return failed;
}

inline AssertionFailure& currentTestFailure() {
  static AssertionFailure af("");
  return af;
}

inline void reportFailure(AssertionFailure af) {
  if (!currentTestFailed()) {
    currentTestFailed() = true;
    currentTestFailure() = std::move(af);
  }
}
#endif

inline void runTest(const std::string& name, const std::function<void()>& fn) {
  std::string fullName = name;
  const auto& stack = currentSuiteStack();
  if (!stack.empty()) {
    std::ostringstream oss;
    for (const auto& s : stack) oss << s << " > ";
    oss << name;
    fullName = oss.str();
  }
  auto t0 = std::chrono::steady_clock::now();
#if defined(__cpp_exceptions)
  try {
    fn();
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "__CODELAB_TEST__:{\\"name\\":\\"" << escapeJson(fullName)
              << "\\",\\"passed\\":true,\\"durationMs\\":" << ms << "}\\n";
  } catch (const AssertionFailure& af) {
    failedCount()++;
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "__CODELAB_TEST__:{\\"name\\":\\"" << escapeJson(fullName)
              << "\\",\\"passed\\":false,\\"durationMs\\":" << ms
              << ",\\"error\\":{\\"message\\":\\"" << escapeJson(af.message)
              << "\\",\\"actual\\":\\"" << escapeJson(af.actual)
              << "\\",\\"expected\\":\\"" << escapeJson(af.expected)
              << "\\",\\"operator\\":\\"" << escapeJson(af.op) << "\\"}}\\n";
  } catch (const std::exception& ex) {
    failedCount()++;
    auto t1 = std::chrono::steady_clock::now();
    double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::cout << "__CODELAB_TEST__:{\\"name\\":\\"" << escapeJson(fullName)
              << "\\",\\"passed\\":false,\\"durationMs\\":" << ms
              << ",\\"error\\":{\\"message\\":\\"" << escapeJson(ex.what()) << "\\"}}\\n";
  }
#else
  currentTestFailed() = false;
  fn();
  auto t1 = std::chrono::steady_clock::now();
  double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
  if (!currentTestFailed()) {
    std::cout << "__CODELAB_TEST__:{\\"name\\":\\"" << escapeJson(fullName)
              << "\\",\\"passed\\":true,\\"durationMs\\":" << ms << "}\\n";
  } else {
    failedCount()++;
    const auto& af = currentTestFailure();
    std::cout << "__CODELAB_TEST__:{\\"name\\":\\"" << escapeJson(fullName)
              << "\\",\\"passed\\":false,\\"durationMs\\":" << ms
              << ",\\"error\\":{\\"message\\":\\"" << escapeJson(af.message)
              << "\\",\\"actual\\":\\"" << escapeJson(af.actual)
              << "\\",\\"expected\\":\\"" << escapeJson(af.expected)
              << "\\",\\"operator\\":\\"" << escapeJson(af.op) << "\\"}}\\n";
  }
#endif
}

inline void runSuite(const std::string& suiteName, const std::function<void()>& fn) {
  currentSuiteStack().push_back(suiteName);
#if defined(__cpp_exceptions)
  try {
    fn();
  } catch (...) {
    currentSuiteStack().pop_back();
    throw;
  }
#else
  fn();
#endif
  currentSuiteStack().pop_back();
}

template <typename A, typename B>
inline void assertEq(const A& actual, const B& expected, const char* exprA, const char* exprB, int line) {
  if (!(actual == expected)) {
    std::string aStr = formatVal(actual);
    std::string eStr = formatVal(expected);
    std::ostringstream msg;
    msg << "Line " << line << ": Expected " << exprA << " == " << exprB << " (got " << aStr << ", expected " << eStr << ")";
#if defined(__cpp_exceptions)
    throw AssertionFailure(msg.str(), aStr, eStr, "==");
#else
    reportFailure(AssertionFailure(msg.str(), aStr, eStr, "=="));
#endif
  }
}

template <typename A, typename B>
inline void assertNe(const A& actual, const B& expected, const char* exprA, const char* exprB, int line) {
  if (!(actual != expected)) {
    std::string aStr = formatVal(actual);
    std::string eStr = formatVal(expected);
    std::ostringstream msg;
    msg << "Line " << line << ": Expected " << exprA << " != " << exprB << " (both were " << aStr << ")";
#if defined(__cpp_exceptions)
    throw AssertionFailure(msg.str(), aStr, eStr, "!=");
#else
    reportFailure(AssertionFailure(msg.str(), aStr, eStr, "!="));
#endif
  }
}

inline void assertBool(bool cond, bool expected, const char* expr, int line) {
  if (cond != expected) {
    std::ostringstream msg;
    msg << "Line " << line << ": Expected " << expr << " to be " << (expected ? "true" : "false");
#if defined(__cpp_exceptions)
    throw AssertionFailure(msg.str(), cond ? "true" : "false", expected ? "true" : "false", "bool");
#else
    reportFailure(AssertionFailure(msg.str(), cond ? "true" : "false", expected ? "true" : "false", "bool"));
#endif
  }
}

} // namespace testing
} // namespace codelab

#define DESCRIBE(name, body) ::codelab::testing::runSuite((name), [&]() body)
#define TEST(name, body) ::codelab::testing::runTest((name), [&]() body)
#define IT(name, body) ::codelab::testing::runTest((name), [&]() body)
#define ASSERT_EQ(actual, expected) ::codelab::testing::assertEq((actual), (expected), #actual, #expected, __LINE__)
#define EXPECT_EQ(actual, expected) ::codelab::testing::assertEq((actual), (expected), #actual, #expected, __LINE__)
#define ASSERT_NE(actual, expected) ::codelab::testing::assertNe((actual), (expected), #actual, #expected, __LINE__)
#define ASSERT_TRUE(cond) ::codelab::testing::assertBool(static_cast<bool>(cond), true, #cond, __LINE__)
#define ASSERT_FALSE(cond) ::codelab::testing::assertBool(static_cast<bool>(cond), false, #cond, __LINE__)
#define CODELAB_TEST_EXIT_CODE() (::codelab::testing::failedCount() > 0 ? 1 : 0)
`
};

const IDB_NAME = 'codelab_cpp_toolchain_v1';
const IDB_STORE = 'assets';
const memoryAssetCache = new Map<string, Uint8Array>();

function openToolchainIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (err) {
      if (err) resolve(null);
    }
  });
}

function closeToolchainIdb(db: IDBDatabase | null): void {
  if (!db) return;
  try {
    db.close();
  } catch (err) {
    void err;
  }
}

async function getCachedAsset(
  key: string,
  sharedDb?: IDBDatabase | null
): Promise<Uint8Array | null> {
  const mem = memoryAssetCache.get(key);
  if (mem) return mem;
  const ownsDb = sharedDb === undefined;
  const db = ownsDb ? await openToolchainIdb() : sharedDb;
  if (!db) return null;
  return new Promise((resolve) => {
    const closeDb = () => {
      if (ownsDb) closeToolchainIdb(db);
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = req.result;
        closeDb();
        if (val instanceof Uint8Array) {
          memoryAssetCache.set(key, val);
          resolve(val);
        } else if (val instanceof ArrayBuffer) {
          const arr = new Uint8Array(val);
          memoryAssetCache.set(key, arr);
          resolve(arr);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        closeDb();
        resolve(null);
      };
    } catch (err) {
      closeDb();
      if (err) resolve(null);
    }
  });
}

async function setCachedAsset(
  key: string,
  data: Uint8Array,
  sharedDb?: IDBDatabase | null
): Promise<void> {
  memoryAssetCache.set(key, data);
  const ownsDb = sharedDb === undefined;
  const db = ownsDb ? await openToolchainIdb() : sharedDb;
  if (!db) return;
  return new Promise((resolve) => {
    const closeDb = () => {
      if (ownsDb) closeToolchainIdb(db);
    };
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(data, key);
      tx.oncomplete = () => {
        closeDb();
        resolve();
      };
      tx.onerror = () => {
        closeDb();
        resolve();
      };
    } catch (err) {
      closeDb();
      if (err) resolve();
    }
  });
}

type ToolchainAssetId = 'sysroot' | 'clang' | 'lld';

interface ToolchainAssetProgressState {
  loadedBytes: number;
  totalBytes: number;
  done: boolean;
  fromCache: boolean;
}

interface ToolchainDownloadProgressAggregator {
  setTotal(id: ToolchainAssetId, totalBytes: number): void;
  update(id: ToolchainAssetId, loadedBytes: number): void;
  completeDownload(id: ToolchainAssetId, byteLength: number): void;
  completeFromCache(id: ToolchainAssetId, byteLength: number, label: string): void;
}

function createToolchainProgressAggregator(
  assets: Array<{ id: ToolchainAssetId; estimatedBytes: number }>,
  emitProgress: (progress: CppToolchainProgress) => void
): ToolchainDownloadProgressAggregator {
  const states = new Map<ToolchainAssetId, ToolchainAssetProgressState>();
  for (const asset of assets) {
    states.set(asset.id, {
      loadedBytes: 0,
      totalBytes: asset.estimatedBytes,
      done: false,
      fromCache: false
    });
  }

  let maxPercent = 0;
  let lastEmitAt = 0;
  let hasNetworkDownload = false;
  const THROTTLE_MS = 100;

  const emitDownloading = (force: boolean) => {
    let loadedBytes = 0;
    let totalBytes = 0;
    let allDone = true;
    for (const s of states.values()) {
      loadedBytes += s.loadedBytes;
      totalBytes += Math.max(s.totalBytes, s.loadedBytes);
      if (!s.done) allDone = false;
    }
    if (!force && !allDone && loadedBytes <= 0) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && !allDone && lastEmitAt !== 0 && now - lastEmitAt < THROTTLE_MS) {
      return;
    }
    lastEmitAt = now;

    const safeTotal = Math.max(totalBytes, loadedBytes, 1);
    const rawPercent = Math.round((loadedBytes / safeTotal) * 100);
    const cappedPercent = allDone ? 100 : Math.min(99, rawPercent);
    const percent = Math.max(maxPercent, cappedPercent);
    maxPercent = percent;

    emitProgress({
      stage: 'downloading',
      loadedBytes,
      totalBytes: Math.max(totalBytes, loadedBytes),
      percent,
      message: allDone
        ? `Downloaded C++20 WebAssembly toolchain (${(loadedBytes / (1024 * 1024)).toFixed(1)} MB)`
        : `Downloading C++20 WebAssembly toolchain (${(loadedBytes / (1024 * 1024)).toFixed(1)} MB)...`
    });
  };

  const areAllDone = (): boolean => {
    for (const s of states.values()) {
      if (!s.done) return false;
    }
    return true;
  };

  return {
    setTotal(id, totalBytes) {
      const s = states.get(id);
      if (s && totalBytes > 0) {
        s.totalBytes = Math.max(totalBytes, s.loadedBytes);
      }
    },
    update(id, loadedBytes) {
      const s = states.get(id);
      if (!s) return;
      hasNetworkDownload = true;
      s.loadedBytes = loadedBytes;
      s.totalBytes = Math.max(s.totalBytes, loadedBytes);
      emitDownloading(false);
    },
    completeDownload(id, byteLength) {
      const s = states.get(id);
      if (!s) return;
      hasNetworkDownload = true;
      s.loadedBytes = byteLength;
      s.totalBytes = byteLength;
      s.done = true;
      emitDownloading(areAllDone());
    },
    completeFromCache(id, byteLength, label) {
      const s = states.get(id);
      if (s) {
        s.loadedBytes = byteLength;
        s.totalBytes = byteLength;
        s.done = true;
        s.fromCache = true;
      }
      if (!hasNetworkDownload) {
        emitProgress({
          stage: 'caching',
          loadedBytes: byteLength,
          totalBytes: byteLength,
          percent: 100,
          message: `Loaded ${label} from IndexedDB cache`
        });
      } else if (areAllDone()) {
        emitDownloading(true);
      }
    }
  };
}

/**
 * Extracts a POSIX UStar `.tar` archive into a `VirtualFS` instance.
 */
export function extractTarToVfs(tarBytes: Uint8Array, vfs: CppVfsLike, baseDir = '/'): string[] {
  const extractedPaths: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let offset = 0;

  const readString = (start: number, length: number): string => {
    let end = start;
    const max = Math.min(tarBytes.length, start + length);
    while (end < max && tarBytes[end] !== 0) end++;
    return decoder.decode(tarBytes.subarray(start, end)).trim();
  };

  while (offset + 512 <= tarBytes.length) {
    const name = readString(offset, 100);
    if (!name) {
      offset += 512;
      continue;
    }
    const sizeOctal = readString(offset + 124, 12);
    const size = Math.max(0, parseInt(sizeOctal || '0', 8) || 0);
    const typeFlag = tarBytes[offset + 156];
    const prefix = readString(offset + 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const rawRel = fullName.replace(/^\.?\/+/, '');
    const rawSegments = rawRel.split('/').filter(Boolean);
    const hasDotDot = rawSegments.some((seg) => seg === '..');
    const cleanRel = hasDotDot ? '' : rawSegments.filter((seg) => seg !== '.').join('/');
    const cleanBase = baseDir === '/' ? '' : baseDir.replace(/\/+$/, '');
    const targetPath = `${cleanBase}/${cleanRel}`;

    const dataStart = offset + 512;
    const dataEnd = Math.min(tarBytes.length, dataStart + size);

    if (cleanRel && !hasDotDot) {
      if (typeFlag === 53 || fullName.endsWith('/')) {
        // Directory ('5')
        if (!vfs.existsSync(targetPath)) {
          vfs.mkdirSync(targetPath, { recursive: true });
        }
      } else if (typeFlag === 0 || typeFlag === 48) {
        // Regular file ('0' or '\0')
        const parentDir = targetPath.slice(0, targetPath.lastIndexOf('/')) || '/';
        if (!vfs.existsSync(parentDir)) {
          vfs.mkdirSync(parentDir, { recursive: true });
        }
        const fileData = tarBytes.slice(dataStart, dataEnd);
        vfs.writeFileSync(targetPath, fileData);
        extractedPaths.push(targetPath);
      }
    }

    const blocks = Math.ceil(size / 512);
    offset = dataStart + blocks * 512;
  }

  return extractedPaths;
}

/**
 * Creates a POSIX UStar `.tar` archive from a map of file paths to contents.
 * Useful for packaging custom sysroot headers/libraries or testing TAR extraction.
 */
export function createTarArchive(files: Record<string, string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const [rawPath, content] of Object.entries(files)) {
    const cleanPath = rawPath.replace(/^\/+/, '');
    const data = typeof content === 'string' ? encoder.encode(content) : content;
    const header = new Uint8Array(512);

    const writeField = (str: string, offset: number, maxLen: number) => {
      const bytes = encoder.encode(str);
      header.set(bytes.subarray(0, Math.min(bytes.length, maxLen)), offset);
    };

    writeField(cleanPath, 0, 100);
    writeField('0000644\0', 100, 8);
    writeField('0000000\0', 108, 8);
    writeField('0000000\0', 116, 8);
    writeField(data.byteLength.toString(8).padStart(11, '0') + '\0', 124, 12);
    writeField(
      Math.floor(Date.now() / 1000)
        .toString(8)
        .padStart(11, '0') + '\0',
      136,
      12
    );
    // Checksum placeholder (8 spaces)
    for (let i = 148; i < 156; i++) header[i] = 32;
    header[156] = 48; // '0' regular file
    writeField('ustar\0', 257, 6);
    writeField('00', 263, 2);

    let chksum = 0;
    for (let i = 0; i < 512; i++) chksum += header[i];
    writeField(chksum.toString(8).padStart(6, '0') + '\0 ', 148, 8);

    chunks.push(header);
    chunks.push(data);
    const remainder = data.byteLength % 512;
    if (remainder !== 0) {
      chunks.push(new Uint8Array(512 - remainder));
    }
  }

  // Two 512-byte zero blocks mark end-of-archive
  chunks.push(new Uint8Array(1024));

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

/**
 * Seeds built-in C++ headers (`<bits/stdc++.h>`, `<codelab/dsa.hpp>`, `<codelab/test.hpp>`)
 * and any user-provided extra headers into a VirtualFS instance.
 */
export function seedCppHeadersIntoVfs(
  vfs: CppVfsLike | null | undefined,
  extraHeaders?: Record<string, string>
) {
  if (!vfs) return;
  const allHeaders: Record<string, string> = {
    ...BUILTIN_CPP_HEADERS,
    ...(extraHeaders || {})
  };
  for (const [hPath, content] of Object.entries(allHeaders)) {
    const absPath = hPath.startsWith('/') ? hPath : `/usr/include/${hPath}`;
    const dir = absPath.slice(0, absPath.lastIndexOf('/')) || '/';
    if (!vfs.existsSync(dir)) {
      vfs.mkdirSync(dir, { recursive: true });
    }
    vfs.writeFileSync(absPath, content);
  }
  if (!vfs.existsSync('/tmp')) {
    vfs.mkdirSync('/tmp', { recursive: true });
  }
  if (!vfs.existsSync('/usr/lib/wasm32-wasi')) {
    vfs.mkdirSync('/usr/lib/wasm32-wasi', { recursive: true });
  }
}

export interface CppCompileRequest {
  entry?: string;
  sourceFiles?: string[];
  outputPath?: string;
  std?: 'c++17' | 'c++20' | 'c++23';
  optLevel?: '-O0' | '-O1' | '-O2' | '-O3';
  extraFlags?: string[];
  vfs: CppVfsLike;
  signal?: AbortSignal;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
}

export interface CppCompileResult {
  ok: boolean;
  exitCode: number;
  wasmBinary: Uint8Array | null;
  outputPath: string;
  stdout: string;
  stderr: string;
}

export const DEFAULT_CPP_CDN_BASE_URL =
  'https://cdn.jsdelivr.net/npm/@yowasp/clang@22.0.0-git20695-13';
export type CppCompileOptions = CppCompileRequest;
export type CppCompilerAdapter = CppToolchainManager;

export type YoWaspTree = {
  [name: string]: YoWaspTree | string | Uint8Array;
};

export interface YoWaspProgressEvent {
  source?: object;
  totalLength: number;
  doneLength: number;
}

export interface YoWaspRunOptions {
  stdin?: ((byteLength: number) => Uint8Array | null) | null;
  stdout?: ((bytes: Uint8Array | null) => void) | null;
  stderr?: ((bytes: Uint8Array | null) => void) | null;
  decodeASCII?: boolean;
  synchronously?: boolean;
  fetchProgress?: (event: YoWaspProgressEvent) => void;
}

export type YoWaspCommand = (
  args?: string[] | null,
  files?: YoWaspTree,
  options?: YoWaspRunOptions
) => Promise<YoWaspTree | undefined> | YoWaspTree | undefined;

export interface YoWaspExitError extends Error {
  code: number;
  files?: YoWaspTree;
}

export interface YoWaspClangModule {
  commands?: {
    'clang++'?: YoWaspCommand;
    clang?: YoWaspCommand;
    [key: string]: YoWaspCommand | undefined;
  };
  runClang?: YoWaspCommand;
  Exit?: new (...args: unknown[]) => YoWaspExitError;
  version?: string;
}

export type CppToolchainLoadErrorCategory = 'asset-missing' | 'invalid-module' | 'network';

export interface CppToolchainLoadErrorInfo {
  category: CppToolchainLoadErrorCategory;
  message: string;
  url?: string;
  status?: number;
}

export class CppToolchainLoadError extends Error {
  readonly category: CppToolchainLoadErrorCategory;
  readonly url?: string;
  readonly status?: number;

  constructor(
    category: CppToolchainLoadErrorCategory,
    message: string,
    options?: { url?: string; status?: number }
  ) {
    super(message);
    this.name = 'CppToolchainLoadError';
    this.category = category;
    this.url = options?.url;
    this.status = options?.status;
  }
}

export function classifyCppToolchainLoadError(
  err: unknown,
  fallbackUrl?: string
): CppToolchainLoadErrorInfo {
  if (err instanceof CppToolchainLoadError) {
    return {
      category: err.category,
      message: err.message,
      url: err.url || fallbackUrl,
      status: err.status
    };
  }

  const errObj =
    typeof err === 'object' && err !== null
      ? (err as { category?: unknown; status?: unknown; url?: unknown; name?: unknown })
      : null;

  const message = getCppErrorMessage(err);
  const urlMatch = message.match(/https?:\/\/[^\s)'"]+/);
  const url =
    (errObj && typeof errObj.url === 'string' ? errObj.url : undefined) ||
    (urlMatch ? urlMatch[0] : undefined) ||
    fallbackUrl;

  if (
    errObj &&
    (errObj.category === 'asset-missing' ||
      errObj.category === 'invalid-module' ||
      errObj.category === 'network')
  ) {
    return {
      category: errObj.category,
      message,
      url,
      status: typeof errObj.status === 'number' ? errObj.status : undefined
    };
  }

  const statusMatch =
    message.match(/\bHTTP\s+(\d{3})\b/i) || message.match(/\bstatus\s+(\d{3})\b/i);
  const status =
    errObj && typeof errObj.status === 'number'
      ? errObj.status
      : statusMatch
        ? parseInt(statusMatch[1], 10)
        : undefined;

  if (status === 404 || status === 403 || status === 410) {
    return { category: 'asset-missing', message, url, status };
  }
  if (status !== undefined && (status >= 500 || status === 408 || status === 429)) {
    return { category: 'network', message, url, status };
  }
  if (
    err instanceof TypeError ||
    /\b(?:failed to fetch|network|offline|econnrefused|enotfound|etimedout|timeout|load failed)\b/i.test(
      message
    )
  ) {
    return { category: 'network', message, url, status };
  }
  if (
    /\b(?:invalid.*module|missing.*clang\+\+|unsupported mime|not an? .*module|compileerror|syntaxerror)\b/i.test(
      message
    )
  ) {
    return { category: 'invalid-module', message, url, status };
  }

  return { category: 'network', message, url, status };
}

function formatCppLoadProgressError(info: CppToolchainLoadErrorInfo): string {
  const statusPart = info.status ? ` (HTTP ${info.status})` : '';
  const urlPart = info.url ? `: ${info.url}` : '';
  if (info.category === 'asset-missing') {
    return `C++20 toolchain asset missing${statusPart}${urlPart}. Check toolchain configuration.`;
  }
  if (info.category === 'invalid-module') {
    return `C++20 toolchain bundle is invalid${urlPart}. Check toolchain configuration.`;
  }
  return `C++20 WebAssembly toolchain failed to load (${info.message}). Run again to retry.`;
}

function formatCppLoadTerminalError(info: CppToolchainLoadErrorInfo): string {
  const statusPart = info.status ? ` (HTTP ${info.status})` : '';
  const urlPart = info.url ? `: ${info.url}` : '';
  if (info.category === 'asset-missing') {
    return `clang++: error: C++20 WebAssembly toolchain asset not found${statusPart}${urlPart} (${info.message}).\nVerify the configured toolchainUrl or pinned @yowasp/clang version.\n`;
  }
  if (info.category === 'invalid-module') {
    return `clang++: error: C++20 WebAssembly toolchain bundle is invalid${urlPart} (${info.message}).\nVerify that toolchainUrl points to a valid @yowasp/clang ESM bundle.\n`;
  }
  return `clang++: error: C++20 WebAssembly toolchain failed to load (${info.message}).\nCheck your network connection and run again to retry.\n`;
}

function insertPathIntoYoWaspTree(
  tree: YoWaspTree,
  rawPath: string,
  content: string | Uint8Array
): void {
  const segments = rawPath.replace(/^\/+/, '').split('/').filter(Boolean);
  if (segments.length === 0) return;
  let cursor: YoWaspTree = tree;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const existing = cursor[seg];
    if (!existing || typeof existing === 'string' || existing instanceof Uint8Array) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as YoWaspTree;
  }
  cursor[segments[segments.length - 1]] = content;
}

function ensureDirInYoWaspTree(tree: YoWaspTree, dirPath: string): void {
  const segments = dirPath.replace(/^\/+/, '').split('/').filter(Boolean);
  let cursor: YoWaspTree = tree;
  for (const seg of segments) {
    const existing = cursor[seg];
    if (!existing || typeof existing === 'string' || existing instanceof Uint8Array) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as YoWaspTree;
  }
}

function readVfsFileBytes(vfs: CppVfsLike, filePath: string): Uint8Array | string {
  const raw = vfs.readFileSync(filePath);
  if (typeof raw === 'string') return raw;
  if (raw instanceof Uint8Array) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return new Uint8Array(raw);
}

const YOWASP_CPP_WORKSPACE_EXTENSIONS = new Set<string>([
  '.h',
  '.hh',
  '.hpp',
  '.hxx',
  '.h++',
  '.inc',
  '.inl',
  '.ipp',
  '.tpp',
  '.tcc',
  '.def',
  '.c',
  '.cc',
  '.cpp',
  '.cxx',
  '.c++',
  '.cppm',
  '.ixx',
  '.ccm',
  '.m',
  '.mm',
  '.s',
  '.S',
  '.asm'
]);

function isCppWorkspaceFile(fileName: string): boolean {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) return false;
  const ext = fileName.slice(dotIdx);
  return (
    YOWASP_CPP_WORKSPACE_EXTENSIONS.has(ext) ||
    YOWASP_CPP_WORKSPACE_EXTENSIONS.has(ext.toLowerCase())
  );
}

function normalizeYoWaspTreePath(rawPath: string): string {
  const segments = rawPath.replace(/^\/+/, '').split('/').filter(Boolean);
  return segments.length > 0 ? `/${segments.join('/')}` : '/';
}

/**
 * Converts `VirtualFS` workspace files, explicit source files, `BUILTIN_CPP_HEADERS`,
 * and `extraHeaders` into a YoWASP `Tree` suitable for `@yowasp/clang`.
 *
 * Built-in and custom headers are mounted under `/codelab-include` so YoWASP's
 * internal `/usr` sysroot mount does not overwrite them.
 */
export function buildYoWaspTreeFromVfs(
  vfs: CppVfsLike,
  sourceFiles: string[],
  extraHeaders?: Record<string, string>,
  outputPath?: string
): YoWaspTree {
  const tree: YoWaspTree = {};
  const insertedPaths = new Set<string>();
  const normalizedOutput = outputPath
    ? outputPath.startsWith('/')
      ? outputPath
      : `/workspace/${outputPath.replace(/^\/+/, '')}`
    : '';

  const walkDir = (dirPath: string, targetPrefix?: string, filterCppFiles = false) => {
    if (!vfs.existsSync(dirPath) || typeof vfs.readdirSync !== 'function') return;
    let entries: string[];
    try {
      entries = vfs.readdirSync(dirPath);
    } catch (err) {
      void err;
      return;
    }
    for (const entry of entries) {
      if (entry === '.git' || entry === 'node_modules' || entry === '.sysroot_extracted') {
        continue;
      }
      const fullPath = dirPath === '/' ? `/${entry}` : `${dirPath}/${entry}`;
      if (fullPath === normalizedOutput) continue;
      let isDir = false;
      if (typeof vfs.statSync === 'function') {
        try {
          const st = vfs.statSync(fullPath);
          isDir = Boolean(st && typeof st.isDirectory === 'function' && st.isDirectory());
        } catch (err) {
          void err;
          continue;
        }
      }
      if (isDir) {
        const nextPrefix = targetPrefix ? `${targetPrefix}/${entry}` : undefined;
        walkDir(fullPath, nextPrefix, filterCppFiles);
      } else {
        if (filterCppFiles && !isCppWorkspaceFile(entry)) {
          continue;
        }
        const destPath = targetPrefix ? `${targetPrefix}/${entry}` : fullPath;
        const normalizedDest = normalizeYoWaspTreePath(destPath);
        if (insertedPaths.has(normalizedDest)) {
          continue;
        }
        try {
          insertPathIntoYoWaspTree(tree, destPath, readVfsFileBytes(vfs, fullPath));
          insertedPaths.add(normalizedDest);
        } catch (err) {
          void err;
        }
      }
    }
  };

  // Mount workspace C/C++ sources & project headers
  walkDir('/workspace', undefined, true);

  // Ensure every explicitly requested source file is present (even outside /workspace or on minimal VFS mocks)
  for (const src of sourceFiles) {
    const normalizedSrc = normalizeYoWaspTreePath(src);
    if (insertedPaths.has(normalizedSrc)) continue;
    if (vfs.existsSync(src)) {
      insertPathIntoYoWaspTree(tree, src, readVfsFileBytes(vfs, src));
      insertedPaths.add(normalizedSrc);
    }
  }

  // Mount built-in CodeLab headers and extraHeaders under /codelab-include
  const allHeaders: Record<string, string> = {
    ...BUILTIN_CPP_HEADERS,
    ...(extraHeaders || {})
  };
  for (const [hPath, content] of Object.entries(allHeaders)) {
    let destPath: string;
    if (hPath.startsWith('/usr/include/')) {
      destPath = `/codelab-include/${hPath.slice('/usr/include/'.length)}`;
    } else if (hPath.startsWith('/')) {
      destPath = hPath;
    } else {
      destPath = `/codelab-include/${hPath}`;
    }
    insertPathIntoYoWaspTree(tree, destPath, content);
    insertedPaths.add(normalizeYoWaspTreePath(destPath));
  }

  // Also mirror any additional headers written directly into /usr/include in VFS
  walkDir('/usr/include', '/codelab-include', false);

  // Ensure output directory exists in the YoWASP tree
  if (normalizedOutput) {
    const outDir = normalizedOutput.slice(0, normalizedOutput.lastIndexOf('/')) || '/';
    if (outDir !== '/') {
      ensureDirInYoWaspTree(tree, outDir);
    }
  }

  return tree;
}

/**
 * Extracts a compiled file as a `Uint8Array` from a YoWASP output `Tree`.
 */
export function readFileFromYoWaspTree(
  tree: YoWaspTree | null | undefined,
  targetPath: string
): Uint8Array | null {
  if (!tree || typeof tree !== 'object') return null;
  const segments = targetPath.replace(/^\/+/, '').split('/').filter(Boolean);
  let cursor: YoWaspTree | string | Uint8Array | undefined = tree;
  for (const seg of segments) {
    if (!cursor || typeof cursor === 'string' || cursor instanceof Uint8Array) {
      return null;
    }
    cursor = cursor[seg];
  }
  if (cursor instanceof Uint8Array) {
    return new Uint8Array(cursor.buffer, cursor.byteOffset, cursor.byteLength);
  }
  if (typeof cursor === 'string') {
    return new TextEncoder().encode(cursor);
  }
  return null;
}

function _uleb128(val: number): number[] {
  const out: number[] = [];
  let v = val >>> 0;
  do {
    let byte = v & 0x7f;
    v >>>= 7;
    if (v !== 0) byte |= 0x80;
    out.push(byte);
  } while (v !== 0);
  return out;
}

function _sleb128(val: number): number[] {
  const out: number[] = [];
  let v = val | 0;
  let more = true;
  while (more) {
    let byte = v & 0x7f;
    v >>= 7;
    if ((v === 0 && (byte & 0x40) === 0) || (v === -1 && (byte & 0x40) !== 0)) {
      more = false;
    } else {
      byte |= 0x80;
    }
    out.push(byte);
  }
  return out;
}

function _encodeStr(str: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(str));
  return [..._uleb128(bytes.length), ...bytes];
}

function _wasmSection(id: number, payload: number[]): number[] {
  return [id, ..._uleb128(payload.length), ...payload];
}

/**
 * Builds a valid WASI WebAssembly binary that writes `stdoutText` to stdout (and optionally `stderrText`)
 * via `wasi_snapshot_preview1.fd_write` and exits cleanly with `exitCode`.
 */
export function buildWasiPrintWasm(stdoutText: string, exitCode = 0, stderrText = ''): Uint8Array {
  const outBytes = Array.from(new TextEncoder().encode(stdoutText));
  const errBytes = Array.from(new TextEncoder().encode(stderrText));

  const typeSection = _wasmSection(
    1,
    [3, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 1, 0x7f, 0, 0x60, 0, 0]
  );

  const importSection = _wasmSection(2, [
    2,
    ..._encodeStr('wasi_snapshot_preview1'),
    ..._encodeStr('fd_write'),
    0x00,
    0,
    ..._encodeStr('wasi_snapshot_preview1'),
    ..._encodeStr('proc_exit'),
    0x00,
    1
  ]);

  const funcSection = _wasmSection(3, [1, 2]);
  const memSection = _wasmSection(5, [1, 0x00, 1]);
  const exportSection = _wasmSection(7, [
    2,
    ..._encodeStr('memory'),
    0x02,
    0,
    ..._encodeStr('_start'),
    0x00,
    2
  ]);

  const body = [
    0,
    0x41,
    ..._sleb128(0),
    0x41,
    ..._sleb128(64),
    0x36,
    2,
    0,
    0x41,
    ..._sleb128(4),
    0x41,
    ..._sleb128(outBytes.length),
    0x36,
    2,
    0,
    0x41,
    ..._sleb128(1),
    0x41,
    ..._sleb128(0),
    0x41,
    ..._sleb128(1),
    0x41,
    ..._sleb128(16),
    0x10,
    0,
    0x1a
  ];

  if (errBytes.length > 0) {
    body.push(
      0x41,
      ..._sleb128(8),
      0x41,
      ..._sleb128(64 + outBytes.length),
      0x36,
      2,
      0,
      0x41,
      ..._sleb128(12),
      0x41,
      ..._sleb128(errBytes.length),
      0x36,
      2,
      0,
      0x41,
      ..._sleb128(2),
      0x41,
      ..._sleb128(8),
      0x41,
      ..._sleb128(1),
      0x41,
      ..._sleb128(16),
      0x10,
      0,
      0x1a
    );
  }

  if (exitCode !== 0) {
    body.push(0x41, ..._sleb128(exitCode), 0x10, 1);
  }

  body.push(0x0b);

  const codeSection = _wasmSection(10, [1, ..._uleb128(body.length), ...body]);
  const combinedData = [...outBytes, ...errBytes];
  const dataSection = _wasmSection(11, [
    1,
    0x00,
    0x41,
    ..._sleb128(64),
    0x0b,
    ..._uleb128(combinedData.length),
    ...combinedData
  ]);

  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...typeSection,
    ...importSection,
    ...funcSection,
    ...memSection,
    ...exportSection,
    ...codeSection,
    ...dataSection
  ]);
}

export interface ExtendedCppExtensionOptions extends Partial<CppExtensionOptions> {
  /**
   * Pre-loaded `clang.wasm` binary (optional; bypasses network download and uses legacy 2-stage WASI pipeline).
   */
  clangWasm?: Uint8Array;
  /**
   * Pre-loaded `lld.wasm` binary (optional; bypasses network download and uses legacy 2-stage WASI pipeline).
   */
  lldWasm?: Uint8Array;
  /**
   * Pre-loaded `sysroot.tar` archive (optional; bypasses network download and uses legacy 2-stage WASI pipeline).
   */
  sysrootTar?: Uint8Array;
  /**
   * Pre-loaded `@yowasp/clang` ESM module (optional; bypasses CDN import).
   */
  yowaspModule?: YoWaspClangModule;
  /**
   * Optional custom loader for `@yowasp/clang` ESM bundles (useful for testing or custom bundlers).
   */
  yowaspLoader?: (bundleUrl: string, signal?: AbortSignal) => Promise<YoWaspClangModule>;
  /**
   * Optional custom compilation hook `(req: CppCompileRequest) => Promise<CppCompileResult>`.
   */
  compilerHook?: (req: CppCompileRequest) => Promise<CppCompileResult>;
  /**
   * Immediately switch the active workbench language to 'cpp'.
   */
  activate?: boolean;
}

/**
 * Manages downloading and running the C++20 WebAssembly toolchain:
 * - Default backend: pinned `@yowasp/clang` ESM bundle (`gen/bundle.js`) loaded lazily on demand.
 * - Legacy 2-stage WASI Preview 1 backend (`clang.wasm` -> `lld.wasm` + `sysroot.tar`) preserved
 *   whenever callers pass custom binary URLs or pre-loaded `Uint8Array` buffers.
 */
export class CppToolchainManager {
  options: CppExtensionOptions & ExtendedCppExtensionOptions;
  clangWasm: Uint8Array | null = null;
  lldWasm: Uint8Array | null = null;
  clangModule: WebAssembly.Module | null = null;
  lldModule: WebAssembly.Module | null = null;
  sysrootTar: Uint8Array | null = null;
  yowaspModule: YoWaspClangModule | null = null;
  nativeToolchainUnavailable = false;
  loadError: unknown = null;
  private _loadingPromise: Promise<void> | null = null;
  private _clangCompiledBytes: Uint8Array | null = null;
  private _lldCompiledBytes: Uint8Array | null = null;
  private _yowaspPrefetched = false;
  private _seededVfs = new WeakSet<CppVfsLike>();

  constructor(options: ExtendedCppExtensionOptions = {}) {
    const parsed = parseCppOptions(options);
    this.options = { ...parsed, ...options };
    if (options.clangWasm) this.clangWasm = options.clangWasm;
    if (options.lldWasm) this.lldWasm = options.lldWasm;
    if (options.sysrootTar) this.sysrootTar = options.sysrootTar;
    if (options.yowaspModule) this.yowaspModule = options.yowaspModule;
  }

  private _usesLegacyWasiPipeline(): boolean {
    return Boolean(
      this.options.clangUrl ||
      this.options.clangWasmUrl ||
      this.options.lldUrl ||
      this.options.lldWasmUrl ||
      this.options.sysrootUrl ||
      this.options.sysrootTarUrl ||
      this.clangWasm ||
      this.lldWasm ||
      this.sysrootTar
    );
  }

  private _resolveYoWaspBundleUrl(): string {
    const rawBase = (this.options.toolchainUrl || DEFAULT_CPP_CDN_BASE_URL).trim();
    if (/\.(?:m?js)(?:[?#].*)?$/i.test(rawBase)) {
      return rawBase;
    }
    return `${rawBase.replace(/\/+$/, '')}/gen/bundle.js`;
  }

  private _resolveYoWaspCommand(mod: YoWaspClangModule | null): {
    cmd: YoWaspCommand;
    prependArg0: boolean;
  } | null {
    if (!mod || typeof mod !== 'object') return null;
    if (mod.commands && typeof mod.commands['clang++'] === 'function') {
      return { cmd: mod.commands['clang++'], prependArg0: false };
    }
    if (typeof mod.runClang === 'function') {
      return { cmd: mod.runClang, prependArg0: true };
    }
    return null;
  }

  private _emitProgress(progress: CppToolchainProgress) {
    if (typeof this.options.onProgress === 'function') {
      this.options.onProgress(progress);
    }
  }

  private _createAbortError(message = 'C++20 toolchain download cancelled'): Error {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }

  private _isAbortError(err: unknown, signal?: AbortSignal): boolean {
    if (signal && signal.aborted) return true;
    const errObj = err as { name?: string; code?: string } | null | undefined;
    return Boolean(errObj && (errObj.name === 'AbortError' || errObj.code === 'ABORT_ERR'));
  }

  private async _raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise;
    if (signal.aborted) throw this._createAbortError();
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(this._createAbortError());
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
  }

  private async _preflightFetchBundle(bundleUrl: string, signal?: AbortSignal): Promise<void> {
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (typeof fetch !== 'function') {
      throw new CppToolchainLoadError(
        'network',
        `Cannot download @yowasp/clang bundle from ${bundleUrl}: global fetch is unavailable.`,
        { url: bundleUrl }
      );
    }

    const res = await fetch(bundleUrl, signal ? { signal } : undefined);
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (!res.ok) {
      const category: CppToolchainLoadErrorCategory =
        res.status === 404 || res.status === 403 || res.status === 410
          ? 'asset-missing'
          : 'network';
      throw new CppToolchainLoadError(
        category,
        `Failed to download @yowasp/clang bundle from ${bundleUrl} (HTTP ${res.status})`,
        { url: bundleUrl, status: res.status }
      );
    }

    const totalBytes = Number(res.headers.get('content-length') || 0) || 400 * 1024;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      let loadedBytes = 0;
      let lastEmitAt = 0;
      const THROTTLE_MS = 100;

      const onAbort = () => {
        try {
          void reader.cancel();
        } catch (cancelErr) {
          void cancelErr;
        }
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      try {
        while (true) {
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          const { done, value } = await reader.read();
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          if (done) break;
          if (value) {
            loadedBytes += value.byteLength;
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (lastEmitAt === 0 || now - lastEmitAt >= THROTTLE_MS) {
              lastEmitAt = now;
              const percent = Math.min(
                99,
                Math.round((loadedBytes / Math.max(totalBytes, loadedBytes)) * 100)
              );
              this._emitProgress({
                stage: 'downloading',
                loadedBytes,
                totalBytes: Math.max(totalBytes, loadedBytes),
                percent,
                message: `Downloading @yowasp/clang bundle (${(loadedBytes / (1024 * 1024)).toFixed(1)} MB)...`
              });
            }
          }
        }
      } finally {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      }
    } else if (typeof res.arrayBuffer === 'function') {
      await res.arrayBuffer();
      if (signal && signal.aborted) {
        throw this._createAbortError();
      }
    }
  }

  private async _loadYoWaspModule(
    bundleUrl: string,
    signal?: AbortSignal
  ): Promise<YoWaspClangModule> {
    if (typeof this.options.yowaspLoader === 'function') {
      return this._raceWithAbort(this.options.yowaspLoader(bundleUrl, signal), signal);
    }
    await this._preflightFetchBundle(bundleUrl, signal);
    const resolved =
      typeof document !== 'undefined' && document.baseURI
        ? new URL(bundleUrl, document.baseURI).href
        : bundleUrl;
    const mod = (await this._raceWithAbort(
      import(/* @vite-ignore */ /* webpackIgnore: true */ resolved),
      signal
    )) as YoWaspClangModule;
    return mod;
  }

  private async _fetchAssetWithProgress(
    url: string,
    cacheKey: string,
    label: string,
    signal?: AbortSignal,
    options?: {
      sharedDb?: IDBDatabase | null;
      assetId?: ToolchainAssetId;
      progress?: ToolchainDownloadProgressAggregator;
      onLoadedBytes?: (bytes: Uint8Array) => Promise<void> | void;
    }
  ): Promise<Uint8Array> {
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }

    const sharedDb = options?.sharedDb;
    const assetId = options?.assetId;
    const progress = options?.progress;
    const onLoadedBytes = options?.onLoadedBytes;

    if (this.options.cacheInIndexedDB !== false) {
      const cached = await getCachedAsset(cacheKey, sharedDb);
      if (signal && signal.aborted) {
        throw this._createAbortError();
      }
      if (cached) {
        if (progress && assetId) {
          progress.completeFromCache(assetId, cached.byteLength, label);
        } else {
          this._emitProgress({
            stage: 'caching',
            loadedBytes: cached.byteLength,
            totalBytes: cached.byteLength,
            percent: 100,
            message: `Loaded ${label} from IndexedDB cache`
          });
        }
        if (onLoadedBytes) {
          await onLoadedBytes(cached);
        }
        return cached;
      }
    }

    if (typeof fetch !== 'function') {
      throw new CppToolchainLoadError(
        'network',
        `Cannot download ${label}: global fetch is unavailable.`,
        { url }
      );
    }

    const res = await fetch(url, signal ? { signal } : undefined);
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (!res.ok) {
      const category: CppToolchainLoadErrorCategory =
        res.status === 404 || res.status === 403 || res.status === 410
          ? 'asset-missing'
          : 'network';
      throw new CppToolchainLoadError(
        category,
        `Failed to download ${label} from ${url} (HTTP ${res.status})`,
        { url, status: res.status }
      );
    }

    const contentLength = Number(res.headers?.get?.('content-length') || 0);
    const totalBytes = contentLength || 12 * 1024 * 1024;
    if (progress && assetId && contentLength > 0) {
      progress.setTotal(assetId, contentLength);
    }

    let data: Uint8Array;

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let loadedBytes = 0;
      let lastEmitAt = 0;
      const THROTTLE_MS = 100;

      const onAbort = () => {
        try {
          void reader.cancel();
        } catch (cancelErr) {
          void cancelErr;
        }
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      try {
        while (true) {
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          const { done, value } = await reader.read();
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          if (done) break;
          if (value) {
            chunks.push(value);
            loadedBytes += value.byteLength;
            if (progress && assetId) {
              progress.update(assetId, loadedBytes);
            } else {
              const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
              if (lastEmitAt === 0 || now - lastEmitAt >= THROTTLE_MS) {
                lastEmitAt = now;
                const percent = Math.min(
                  99,
                  Math.round((loadedBytes / Math.max(totalBytes, loadedBytes)) * 100)
                );
                this._emitProgress({
                  stage: 'downloading',
                  loadedBytes,
                  totalBytes: Math.max(totalBytes, loadedBytes),
                  percent,
                  message: `Downloading ${label} (${(loadedBytes / (1024 * 1024)).toFixed(1)} MB)...`
                });
              }
            }
          }
        }
        if (progress && assetId) {
          progress.completeDownload(assetId, loadedBytes);
        } else if (loadedBytes > 0) {
          this._emitProgress({
            stage: 'downloading',
            loadedBytes,
            totalBytes: Math.max(totalBytes, loadedBytes),
            percent: 100,
            message: `Downloaded ${label} (${(loadedBytes / (1024 * 1024)).toFixed(1)} MB)`
          });
        }
      } finally {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      }

      data = new Uint8Array(loadedBytes);
      let offset = 0;
      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      const buf = await res.arrayBuffer();
      if (signal && signal.aborted) {
        throw this._createAbortError();
      }
      data = new Uint8Array(buf);
      if (progress && assetId) {
        progress.completeDownload(assetId, data.byteLength);
      }
    }

    if (signal && signal.aborted) {
      throw this._createAbortError();
    }

    const postTasks: Array<Promise<unknown>> = [];
    if (this.options.cacheInIndexedDB !== false) {
      postTasks.push(setCachedAsset(cacheKey, data, sharedDb));
    }
    if (onLoadedBytes) {
      postTasks.push(Promise.resolve(onLoadedBytes(data)));
    }
    if (postTasks.length > 0) {
      await Promise.all(postTasks);
    }

    return data;
  }

  private async _compileWasmModule(bytes: Uint8Array | null): Promise<WebAssembly.Module | null> {
    if (!bytes || typeof WebAssembly === 'undefined' || typeof WebAssembly.compile !== 'function') {
      return null;
    }
    try {
      return await WebAssembly.compile(bytes as BufferSource);
    } catch (err) {
      void err;
      return null;
    }
  }

  private async _compileClangIfNeeded(): Promise<void> {
    if (this.clangWasm && this._clangCompiledBytes !== this.clangWasm) {
      const bytes = this.clangWasm;
      this.clangModule = await this._compileWasmModule(bytes);
      this._clangCompiledBytes = bytes;
    }
  }

  private async _compileLldIfNeeded(): Promise<void> {
    if (this.lldWasm && this._lldCompiledBytes !== this.lldWasm) {
      const bytes = this.lldWasm;
      this.lldModule = await this._compileWasmModule(bytes);
      this._lldCompiledBytes = bytes;
    }
  }

  private async _compileCachedModules(): Promise<void> {
    await Promise.all([this._compileClangIfNeeded(), this._compileLldIfNeeded()]);
  }

  async ensureLoaded(signal?: AbortSignal): Promise<void> {
    const useLegacy = this._usesLegacyWasiPipeline();

    if (useLegacy) {
      const hasAllAssets = Boolean(this.clangWasm && this.lldWasm && this.sysrootTar);
      const needsModuleCompile =
        (Boolean(this.clangWasm) && this._clangCompiledBytes !== this.clangWasm) ||
        (Boolean(this.lldWasm) && this._lldCompiledBytes !== this.lldWasm);
      if (hasAllAssets && !needsModuleCompile) {
        return;
      }
    } else if (this.yowaspModule && this._yowaspPrefetched) {
      return;
    }

    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (this._loadingPromise) {
      return this._raceWithAbort(this._loadingPromise, signal);
    }

    const fallbackUrl = useLegacy
      ? (this.options.toolchainUrl || DEFAULT_CPP_CDN_BASE_URL).replace(/\/+$/, '')
      : this._resolveYoWaspBundleUrl();

    this._loadingPromise = (async () => {
      const internalAbortController =
        typeof AbortController === 'function' ? new AbortController() : null;
      const effectiveSignal = internalAbortController ? internalAbortController.signal : signal;
      let firstNonAbortError: unknown = null;
      let sharedDb: IDBDatabase | null = null;

      const onCallerAbort = () => {
        if (internalAbortController && !internalAbortController.signal.aborted) {
          internalAbortController.abort(signal?.reason);
        }
      };
      if (signal && internalAbortController) {
        if (signal.aborted) {
          internalAbortController.abort(signal.reason);
        } else {
          signal.addEventListener('abort', onCallerAbort, { once: true });
        }
      }

      try {
        if (useLegacy) {
          const hasAllAssets = Boolean(this.clangWasm && this.lldWasm && this.sysrootTar);
          const needsFetch = !hasAllAssets;
          if (needsFetch) {
            const base = (this.options.toolchainUrl || DEFAULT_CPP_CDN_BASE_URL).replace(
              /\/+$/,
              ''
            );
            const clangUrl =
              this.options.clangUrl || this.options.clangWasmUrl || `${base}/clang.wasm`;
            const lldUrl = this.options.lldUrl || this.options.lldWasmUrl || `${base}/lld.wasm`;
            const sysrootUrl =
              this.options.sysrootUrl || this.options.sysrootTarUrl || `${base}/sysroot.tar`;

            const sysrootKey = `sysroot:${sysrootUrl}`;
            const clangKey = `clang:${clangUrl}`;
            const lldKey = `lld:${lldUrl}`;

            const needSysroot = !this.sysrootTar;
            const needClang = !this.clangWasm;
            const needLld = !this.lldWasm;

            const cacheEnabled = this.options.cacheInIndexedDB !== false;
            const needsIdbOpen =
              cacheEnabled &&
              ((needSysroot && !memoryAssetCache.has(sysrootKey)) ||
                (needClang && !memoryAssetCache.has(clangKey)) ||
                (needLld && !memoryAssetCache.has(lldKey)));

            if (needsIdbOpen) {
              sharedDb = await openToolchainIdb();
              if (effectiveSignal && effectiveSignal.aborted) {
                throw this._createAbortError();
              }
            }

            const assetEstimates: Array<{ id: ToolchainAssetId; estimatedBytes: number }> = [];
            if (needSysroot)
              assetEstimates.push({ id: 'sysroot', estimatedBytes: 8 * 1024 * 1024 });
            if (needClang) assetEstimates.push({ id: 'clang', estimatedBytes: 24 * 1024 * 1024 });
            if (needLld) assetEstimates.push({ id: 'lld', estimatedBytes: 12 * 1024 * 1024 });

            const progressAggregator = createToolchainProgressAggregator(assetEstimates, (p) =>
              this._emitProgress(p)
            );

            const runTask = <T>(fn: () => Promise<T>): Promise<T> =>
              fn().catch((taskErr: unknown) => {
                if (!this._isAbortError(taskErr, signal) && firstNonAbortError === null) {
                  firstNonAbortError = taskErr;
                }
                if (internalAbortController && !internalAbortController.signal.aborted) {
                  internalAbortController.abort(taskErr);
                }
                throw taskErr;
              });

            const tasks: Array<Promise<unknown>> = [];

            if (needSysroot) {
              tasks.push(
                runTask(async () => {
                  this.sysrootTar = await this._fetchAssetWithProgress(
                    sysrootUrl,
                    sysrootKey,
                    'WASI C++20 Sysroot (libc + libc++)',
                    effectiveSignal,
                    {
                      sharedDb,
                      assetId: 'sysroot',
                      progress: progressAggregator
                    }
                  );
                })
              );
            }

            if (needClang) {
              tasks.push(
                runTask(async () => {
                  await this._fetchAssetWithProgress(
                    clangUrl,
                    clangKey,
                    'Clang C++20 WebAssembly Compiler (clang.wasm)',
                    effectiveSignal,
                    {
                      sharedDb,
                      assetId: 'clang',
                      progress: progressAggregator,
                      onLoadedBytes: async (bytes) => {
                        this.clangWasm = bytes;
                        await this._compileClangIfNeeded();
                      }
                    }
                  );
                })
              );
            } else {
              tasks.push(runTask(() => this._compileClangIfNeeded()));
            }

            if (needLld) {
              tasks.push(
                runTask(async () => {
                  await this._fetchAssetWithProgress(
                    lldUrl,
                    lldKey,
                    'LLD WebAssembly Linker (lld.wasm)',
                    effectiveSignal,
                    {
                      sharedDb,
                      assetId: 'lld',
                      progress: progressAggregator,
                      onLoadedBytes: async (bytes) => {
                        this.lldWasm = bytes;
                        await this._compileLldIfNeeded();
                      }
                    }
                  );
                })
              );
            } else {
              tasks.push(runTask(() => this._compileLldIfNeeded()));
            }

            await Promise.all(tasks);
          } else {
            await this._compileCachedModules();
          }

          if (effectiveSignal && effectiveSignal.aborted) {
            throw this._createAbortError();
          }

          this.nativeToolchainUnavailable = false;
          this.loadError = null;
          if (needsFetch) {
            const totalBytes =
              (this.clangWasm?.byteLength || 0) +
              (this.lldWasm?.byteLength || 0) +
              (this.sysrootTar?.byteLength || 0);
            this._emitProgress({
              stage: 'ready',
              loadedBytes: totalBytes,
              totalBytes,
              percent: 100,
              message: 'C++20 WebAssembly Toolchain Ready'
            });
          }
          return;
        }

        // Default @yowasp/clang ESM bundle path
        const bundleUrl = this._resolveYoWaspBundleUrl();
        if (!this.yowaspModule) {
          this.yowaspModule = await this._loadYoWaspModule(bundleUrl, signal);
        }

        const resolvedCmd = this._resolveYoWaspCommand(this.yowaspModule);
        if (!resolvedCmd) {
          this.yowaspModule = null;
          throw new CppToolchainLoadError(
            'invalid-module',
            `Module loaded from ${bundleUrl} does not export commands['clang++'] or runClang`,
            { url: bundleUrl }
          );
        }

        if (!this._yowaspPrefetched) {
          let lastEmitAt = 0;
          let lastLoadedBytes = 0;
          let lastTotalBytes = 0;
          const THROTTLE_MS = 100;

          const fetchProgress = (ev: YoWaspProgressEvent) => {
            if (signal && signal.aborted) return;
            const totalBytes = Math.max(ev.totalLength || 0, ev.doneLength || 0);
            const loadedBytes = ev.doneLength || 0;
            lastLoadedBytes = loadedBytes;
            lastTotalBytes = totalBytes;
            const percent =
              totalBytes > 0
                ? loadedBytes >= totalBytes
                  ? 100
                  : Math.min(99, Math.round((loadedBytes / totalBytes) * 100))
                : 0;
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (loadedBytes === 0 || loadedBytes >= totalBytes || now - lastEmitAt >= THROTTLE_MS) {
              lastEmitAt = now;
              const mbLoaded = (loadedBytes / (1024 * 1024)).toFixed(1);
              const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
              this._emitProgress({
                stage: 'downloading',
                loadedBytes,
                totalBytes,
                percent,
                message:
                  totalBytes > 0
                    ? `Downloading @yowasp/clang C++20 toolchain (${mbLoaded} / ${mbTotal} MB)...`
                    : `Downloading @yowasp/clang C++20 toolchain (${mbLoaded} MB)...`
              });
            }
          };

          const prefetchResult = resolvedCmd.cmd(null, {}, { fetchProgress });
          await this._raceWithAbort(Promise.resolve(prefetchResult), signal);
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          this._yowaspPrefetched = true;

          this._emitProgress({
            stage: 'ready',
            loadedBytes: lastLoadedBytes || lastTotalBytes || 100,
            totalBytes: lastTotalBytes || lastLoadedBytes || 100,
            percent: 100,
            message: 'C++20 WebAssembly Toolchain Ready'
          });
        }

        this.nativeToolchainUnavailable = false;
        this.loadError = null;
      } catch (err: unknown) {
        const resolvedErr =
          firstNonAbortError !== null && !(signal && signal.aborted) ? firstNonAbortError : err;
        if (this._isAbortError(resolvedErr, signal)) {
          throw resolvedErr;
        }
        const info = classifyCppToolchainLoadError(resolvedErr, fallbackUrl);
        this.nativeToolchainUnavailable = true;
        this.loadError = new CppToolchainLoadError(info.category, info.message, {
          url: info.url,
          status: info.status
        });
        this._emitProgress({
          stage: 'error',
          loadedBytes: 0,
          totalBytes: 0,
          percent: 0,
          message: formatCppLoadProgressError(info)
        });
      } finally {
        if (signal && internalAbortController) {
          signal.removeEventListener('abort', onCallerAbort);
        }
        closeToolchainIdb(sharedDb);
        this._loadingPromise = null;
      }
    })();

    return this._loadingPromise;
  }

  prepareVfs(vfs: CppVfsLike | null | undefined): void {
    if (!vfs) return;
    if (this.sysrootTar && !vfs.existsSync('/usr/include/.sysroot_extracted')) {
      extractTarToVfs(this.sysrootTar, vfs, '/');
      if (!vfs.existsSync('/usr/include')) {
        vfs.mkdirSync('/usr/include', { recursive: true });
      }
      vfs.writeFileSync('/usr/include/.sysroot_extracted', '1');
    }
    seedCppHeadersIntoVfs(vfs, this.options.extraHeaders);
  }

  private async _compileWithYoWasp(
    req: CppCompileRequest,
    sourceFiles: string[],
    outputPath: string,
    std: 'c++17' | 'c++20' | 'c++23',
    optLevel: '-O0' | '-O1' | '-O2' | '-O3'
  ): Promise<CppCompileResult> {
    const vfs = req.vfs;
    const resolvedCmd = this._resolveYoWaspCommand(this.yowaspModule);
    if (!resolvedCmd) {
      const info = classifyCppToolchainLoadError(
        new CppToolchainLoadError('invalid-module', 'YoWASP Clang module is not initialized', {
          url: this._resolveYoWaspBundleUrl()
        })
      );
      const msg = formatCppLoadTerminalError(info);
      if (req.onStderr) req.onStderr(msg);
      return { ok: false, exitCode: 1, wasmBinary: null, outputPath, stdout: '', stderr: msg };
    }

    if (vfs && (!this._seededVfs.has(vfs) || !vfs.existsSync('/usr/include/bits/stdc++.h'))) {
      seedCppHeadersIntoVfs(vfs, this.options.extraHeaders);
      this._seededVfs.add(vfs);
    }

    let stdoutAcc = '';
    let stderrAcc = '';
    const outDecoder = new TextDecoder('utf-8');
    const errDecoder = new TextDecoder('utf-8');

    const handleOut = (t: string) => {
      if (!t) return;
      stdoutAcc += t;
      if (req.onStdout) req.onStdout(t);
    };
    const handleErr = (t: string) => {
      if (!t) return;
      stderrAcc += t;
      if (req.onStderr) req.onStderr(t);
    };

    this._emitProgress({
      stage: 'compiling',
      loadedBytes: 100,
      totalBytes: 100,
      percent: 100,
      message: `Compiling ${sourceFiles.map((s) => s.split('/').pop()).join(', ')} with Clang (${std}, ${optLevel})...`
    });

    const treeOutputPath = outputPath.startsWith('/')
      ? outputPath
      : `/workspace/${outputPath.replace(/^\/+/, '')}`;
    const inputTree = buildYoWaspTreeFromVfs(
      vfs,
      sourceFiles,
      this.options.extraHeaders,
      treeOutputPath
    );

    const combinedExtraFlags = [...(this.options.flags || []), ...(req.extraFlags || [])];
    const hasExceptionFlag = combinedExtraFlags.some(
      (f) => f === '-fexceptions' || f === '-fno-exceptions' || f === '-fwasm-exceptions'
    );
    const baseArgs = [
      `-std=${std}`,
      optLevel,
      ...(hasExceptionFlag ? [] : ['-fno-exceptions']),
      '-isystem',
      '/codelab-include',
      '-I',
      '/workspace',
      '-I',
      '/workspace/src',
      ...combinedExtraFlags,
      ...sourceFiles,
      '-o',
      treeOutputPath
    ];
    const args = resolvedCmd.prependArg0 ? ['clang++', ...baseArgs] : baseArgs;

    let outTree: YoWaspTree | undefined;
    try {
      const runPromise = Promise.resolve(
        resolvedCmd.cmd(args, inputTree, {
          decodeASCII: false,
          stdout: (bytes) => {
            if (bytes === null) {
              handleOut(outDecoder.decode());
            } else if (bytes.byteLength > 0) {
              handleOut(outDecoder.decode(bytes, { stream: true }));
            }
          },
          stderr: (bytes) => {
            if (bytes === null) {
              handleErr(errDecoder.decode());
            } else if (bytes.byteLength > 0) {
              handleErr(errDecoder.decode(bytes, { stream: true }));
            }
          }
        })
      );
      outTree = await this._raceWithAbort(runPromise, req.signal);
    } catch (err: unknown) {
      handleOut(outDecoder.decode());
      handleErr(errDecoder.decode());

      if (this._isAbortError(err, req.signal)) {
        return {
          ok: false,
          exitCode: 130,
          wasmBinary: null,
          outputPath,
          stdout: '',
          stderr: ''
        };
      }

      const exitCtor = this.yowaspModule?.Exit;
      const isYoWaspExit =
        (typeof exitCtor === 'function' && err instanceof exitCtor) ||
        (typeof err === 'object' &&
          err !== null &&
          typeof (err as { code?: unknown }).code === 'number');

      if (isYoWaspExit) {
        const exitCode = (err as { code: number }).code || 1;
        if (!stderrAcc) {
          handleErr(`clang++: error: compilation failed with exit code ${exitCode}\n`);
        }
        return {
          ok: false,
          exitCode,
          wasmBinary: null,
          outputPath,
          stdout: stdoutAcc,
          stderr: stderrAcc
        };
      }

      const errMsg = `clang++: error: ${getCppErrorMessage(err)}\n`;
      handleErr(errMsg);
      return {
        ok: false,
        exitCode: 1,
        wasmBinary: null,
        outputPath,
        stdout: stdoutAcc,
        stderr: stderrAcc
      };
    }

    handleOut(outDecoder.decode());
    handleErr(errDecoder.decode());

    const wasmBinary = readFileFromYoWaspTree(outTree, treeOutputPath);
    if (!wasmBinary || wasmBinary.byteLength === 0) {
      const msg = stderrAcc || 'clang++: error: failed to produce output binary\n';
      if (!stderrAcc && req.onStderr) req.onStderr(msg);
      return {
        ok: false,
        exitCode: 1,
        wasmBinary: null,
        outputPath,
        stdout: stdoutAcc,
        stderr: msg
      };
    }

    const parentDir = outputPath.slice(0, outputPath.lastIndexOf('/')) || '/';
    if (parentDir !== '/' && !vfs.existsSync(parentDir)) {
      vfs.mkdirSync(parentDir, { recursive: true });
    }
    vfs.writeFileSync(outputPath, wasmBinary);

    this._emitProgress({
      stage: 'ready',
      loadedBytes: 100,
      totalBytes: 100,
      percent: 100,
      message: 'C++20 WebAssembly Toolchain Ready'
    });

    return {
      ok: true,
      exitCode: 0,
      wasmBinary,
      outputPath,
      stdout: stdoutAcc,
      stderr: stderrAcc
    };
  }

  async compile(req: CppCompileRequest): Promise<CppCompileResult> {
    const vfs = req.vfs;
    const outputPath = req.outputPath || '/workspace/a.out';
    const std = req.std || this.options.std || 'c++20';
    const optLevel = req.optLevel || this.options.optLevel || '-O2';

    const rawSources =
      req.sourceFiles && req.sourceFiles.length > 0
        ? req.sourceFiles
        : req.entry
          ? [req.entry]
          : ['/workspace/src/main.cpp'];

    const sourceFiles = rawSources.map((s) =>
      s.startsWith('/') ? s : `/workspace/${s.replace(/^\/+/, '')}`
    );

    for (const src of sourceFiles) {
      if (!vfs.existsSync(src)) {
        const msg = `clang++: error: no such file or directory: '${src}'\n`;
        if (req.onStderr) req.onStderr(msg);
        return { ok: false, exitCode: 1, wasmBinary: null, outputPath, stdout: '', stderr: msg };
      }
    }

    if (typeof this.options.compilerHook === 'function') {
      seedCppHeadersIntoVfs(vfs, this.options.extraHeaders);
      return this.options.compilerHook({
        ...req,
        sourceFiles,
        outputPath,
        std,
        optLevel
      });
    }

    try {
      await this.ensureLoaded(req.signal);
    } catch (err: unknown) {
      if (this._isAbortError(err, req.signal)) {
        return {
          ok: false,
          exitCode: 130,
          wasmBinary: null,
          outputPath,
          stdout: '',
          stderr: ''
        };
      }
      this.nativeToolchainUnavailable = true;
      this.loadError = err;
    }

    const useLegacy = this._usesLegacyWasiPipeline();
    const isToolchainReady = useLegacy
      ? Boolean(
          !this.nativeToolchainUnavailable && this.clangWasm && this.lldWasm && this.sysrootTar
        )
      : Boolean(!this.nativeToolchainUnavailable && this.yowaspModule && this._yowaspPrefetched);

    if (!isToolchainReady) {
      const fallbackUrl = useLegacy
        ? (this.options.toolchainUrl || DEFAULT_CPP_CDN_BASE_URL).replace(/\/+$/, '')
        : this._resolveYoWaspBundleUrl();
      const info = this.loadError
        ? classifyCppToolchainLoadError(this.loadError, fallbackUrl)
        : classifyCppToolchainLoadError(
            new Error(
              useLegacy
                ? 'Failed to load C++20 WebAssembly compiler assets (clang.wasm, lld.wasm, sysroot.tar)'
                : `Failed to load @yowasp/clang ESM bundle from ${fallbackUrl}`
            ),
            fallbackUrl
          );
      const msg = formatCppLoadTerminalError(info);
      if (req.onStderr) req.onStderr(msg);
      return {
        ok: false,
        exitCode: 1,
        wasmBinary: null,
        outputPath,
        stdout: '',
        stderr: msg
      };
    }

    if (!useLegacy) {
      return this._compileWithYoWasp(req, sourceFiles, outputPath, std, optLevel);
    }

    this.prepareVfs(vfs);

    const runtime =
      (typeof globalThis !== 'undefined' &&
        (globalThis as unknown as CppGlobalScope).CodeLabRuntime) ||
      (typeof window !== 'undefined' && (window as unknown as CppGlobalScope).CodeLabRuntime);

    if (!runtime || typeof runtime.executeWasiModule !== 'function') {
      throw new Error('CodeLabRuntime.executeWasiModule is unavailable.');
    }

    let stdoutAcc = '';
    let stderrAcc = '';
    const handleOut = (t: string) => {
      stdoutAcc += t;
      if (req.onStdout) req.onStdout(t);
    };
    const handleErr = (t: string) => {
      stderrAcc += t;
      if (req.onStderr) req.onStderr(t);
    };

    this._emitProgress({
      stage: 'compiling',
      loadedBytes: 100,
      totalBytes: 100,
      percent: 100,
      message: `Compiling ${sourceFiles.map((s) => s.split('/').pop()).join(', ')} with Clang (${std}, ${optLevel})...`
    });

    const buildDir = `/tmp/build_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    if (!vfs.existsSync(buildDir)) {
      vfs.mkdirSync(buildDir, { recursive: true });
    }
    const cleanupBuildDir = () => {
      try {
        if (typeof vfs.rmSync === 'function') {
          vfs.rmSync(buildDir, { recursive: true, force: true });
        }
      } catch (err) {
        void err;
      }
    };

    const objectFiles: string[] = [];
    for (let i = 0; i < sourceFiles.length; i++) {
      const srcPath = sourceFiles[i];
      const objPath = `${buildDir}/obj_${i}.o`;
      objectFiles.push(objPath);

      const clangArgs = [
        'clang++',
        '-cc1',
        '-triple',
        'wasm32-unknown-wasi',
        '-emit-obj',
        `-std=${std}`,
        optLevel,
        '-isysroot',
        '/usr',
        '-internal-isystem',
        '/usr/include/c++/v1',
        '-internal-isystem',
        '/usr/include',
        '-I',
        '/usr/include',
        '-I',
        '/workspace',
        '-I',
        '/workspace/src',
        ...(this.options.flags || []),
        ...(req.extraFlags || []),
        '-o',
        objPath,
        srcPath
      ];

      const compileStep = await runtime.executeWasiModule(
        (this.clangModule || this.clangWasm) as Uint8Array | WebAssembly.Module,
        {
          vfs,
          args: clangArgs,
          env: { PATH: '/usr/bin:/bin', TMPDIR: '/tmp' },
          onStdout: handleOut,
          onStderr: handleErr
        }
      );

      if (compileStep.exitCode !== 0) {
        cleanupBuildDir();
        return {
          ok: false,
          exitCode: compileStep.exitCode,
          wasmBinary: null,
          outputPath,
          stdout: stdoutAcc,
          stderr: stderrAcc
        };
      }
    }

    this._emitProgress({
      stage: 'linking',
      loadedBytes: 100,
      totalBytes: 100,
      percent: 100,
      message: `Linking ${outputPath.split('/').pop()} with wasm-ld...`
    });

    const crt1Path = '/usr/lib/wasm32-wasi/crt1.o';
    const hasCrt1 = vfs.existsSync(crt1Path);
    const lldArgs = [
      'wasm-ld',
      '--no-threads',
      '--export-dynamic',
      '-L/usr/lib/wasm32-wasi',
      ...(hasCrt1 ? [crt1Path] : []),
      ...objectFiles,
      '-lc++',
      '-lc++abi',
      '-lc',
      '-o',
      outputPath
    ];

    const linkStep = await runtime.executeWasiModule(
      (this.lldModule || this.lldWasm) as Uint8Array | WebAssembly.Module,
      {
        vfs,
        args: lldArgs,
        env: { PATH: '/usr/bin:/bin', TMPDIR: '/tmp' },
        onStdout: handleOut,
        onStderr: handleErr
      }
    );
    cleanupBuildDir();

    if (linkStep.exitCode !== 0 || !vfs.existsSync(outputPath)) {
      return {
        ok: false,
        exitCode: linkStep.exitCode || 1,
        wasmBinary: null,
        outputPath,
        stdout: stdoutAcc,
        stderr: stderrAcc || 'wasm-ld: error: failed to produce output binary\n'
      };
    }

    const wasmBuf = vfs.readFileSync(outputPath);
    const wasmBinary =
      wasmBuf instanceof Uint8Array
        ? new Uint8Array(wasmBuf.buffer, wasmBuf.byteOffset, wasmBuf.byteLength)
        : new Uint8Array(wasmBuf);

    this._emitProgress({
      stage: 'ready',
      loadedBytes: 100,
      totalBytes: 100,
      percent: 100,
      message: 'C++20 WebAssembly Toolchain Ready'
    });

    return {
      ok: true,
      exitCode: 0,
      wasmBinary,
      outputPath,
      stdout: stdoutAcc,
      stderr: stderrAcc
    };
  }

  protected async _compileVirtualFallback(
    req: CppCompileRequest,
    sourceFiles: string[],
    outputPath: string
  ): Promise<CppCompileResult> {
    const vfs = req.vfs;
    const stdoutAcc = '';
    let stderrAcc = '';
    const handleErr = (t: string) => {
      stderrAcc += t;
      if (req.onStderr) req.onStderr(t);
    };

    const fallbackReason = this.loadError
      ? getCppErrorMessage(this.loadError)
      : 'WASI Clang/LLD binaries not loaded';
    handleErr(
      `clang++: warning: native WASI toolchain unavailable (${fallbackReason}); using limited offline C++ fallback.\n`
    );

    const scanBalancedDelimiters = (code: string): { braceCount: number; parenCount: number } => {
      let braceCount = 0;
      let parenCount = 0;
      let i = 0;
      const len = code.length;
      while (i < len) {
        const ch = code[i];
        const next = code[i + 1];
        if (ch === '/' && next === '/') {
          i += 2;
          while (i < len && code[i] !== '\n') i++;
          continue;
        }
        if (ch === '/' && next === '*') {
          i += 2;
          while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
          i += 2;
          continue;
        }
        if (ch === 'R' && next === '"') {
          const openParen = code.indexOf('(', i + 2);
          if (openParen !== -1) {
            const delim = code.slice(i + 2, openParen);
            const closeSeq = `)${delim}"`;
            const closeIdx = code.indexOf(closeSeq, openParen + 1);
            i = closeIdx !== -1 ? closeIdx + closeSeq.length : len;
            continue;
          }
        }
        if (ch === '"' || ch === "'") {
          const quote = ch;
          i++;
          while (i < len && code[i] !== quote) {
            if (code[i] === '\\') i += 2;
            else i++;
          }
          i++;
          continue;
        }
        if (ch === '{') braceCount++;
        else if (ch === '}') braceCount--;
        else if (ch === '(') parenCount++;
        else if (ch === ')') parenCount--;
        i++;
      }
      return { braceCount, parenCount };
    };

    let allValid = true;
    for (const src of sourceFiles) {
      const code = vfs.readFileSync(src, 'utf8');
      const { braceCount, parenCount } = scanBalancedDelimiters(code);
      if (braceCount !== 0 || parenCount !== 0) {
        const err = `clang++: error: syntax error in '${src}': unmatched ${braceCount !== 0 ? 'curly braces' : 'parentheses'}\n`;
        handleErr(err);
        allValid = false;
      }
    }

    if (!allValid) {
      return {
        ok: false,
        exitCode: 1,
        wasmBinary: null,
        outputPath,
        stdout: stdoutAcc,
        stderr: stderrAcc
      };
    }

    const primarySource = vfs.readFileSync(sourceFiles[0], 'utf8');
    let outText = '';

    const coutMatches = primarySource.match(/std::cout\s*<<\s*("[^"]*")/g);
    if (coutMatches && coutMatches.length > 0) {
      const extracted = coutMatches
        .map((m: string) => {
          const strMatch = m.match(/"([^"]*)"/);
          return strMatch ? strMatch[1].replace(/\\n/g, '\n').replace(/\\t/g, '\t') : '';
        })
        .join('');
      outText = extracted
        ? extracted.endsWith('\n')
          ? extracted
          : extracted + '\n'
        : 'C++20 program executed successfully.\n';
    } else {
      outText = 'Compiled and executed with C++20 (Virtual WASI Runtime)!\n';
    }

    const wasmBinary = buildWasiPrintWasm(outText, 0);
    vfs.writeFileSync(outputPath, wasmBinary);
    if (typeof vfs.chmodSync === 'function') {
      try {
        vfs.chmodSync(outputPath, 0o755);
      } catch (err) {
        if (err) void err;
      }
    }

    return {
      ok: true,
      exitCode: 0,
      wasmBinary,
      outputPath,
      stdout: outText,
      stderr: stderrAcc
    };
  }
}

/**
 * Parses POSIX shell arguments for `g++` / `clang++` / `c++` commands.
 */
export function parseCppCompilerFlags(args: string[], cwd = '/workspace') {
  const sourceFiles: string[] = [];
  const extraFlags: string[] = [];
  let outputPath = `${cwd.replace(/\/+$/, '')}/a.out`;
  let std: 'c++17' | 'c++20' | 'c++23' | undefined;
  let optLevel: '-O0' | '-O1' | '-O2' | '-O3' | undefined;
  let showVersion = false;
  let showHelp = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--version' || arg === '-v') {
      showVersion = true;
    } else if (arg === '--help' || arg === '-h') {
      showHelp = true;
    } else if (arg === '-o' && i + 1 < args.length) {
      const next = args[++i];
      outputPath = next.startsWith('/')
        ? next
        : `${cwd.replace(/\/+$/, '')}/${next.replace(/^\.\//, '')}`;
    } else if (arg.startsWith('-o') && arg.length > 2) {
      const next = arg.slice(2);
      outputPath = next.startsWith('/')
        ? next
        : `${cwd.replace(/\/+$/, '')}/${next.replace(/^\.\//, '')}`;
    } else if (arg.startsWith('-std=')) {
      const val = arg.slice(5);
      if (val === 'c++17' || val === 'c++20' || val === 'c++23') {
        std = val;
      } else if (val === 'c++2a' || val === 'gnu++20') {
        std = 'c++20';
      } else if (val === 'c++2b' || val === 'gnu++23') {
        std = 'c++23';
      } else if (val === 'gnu++17') {
        std = 'c++17';
      }
    } else if (arg === '-O0' || arg === '-O1' || arg === '-O2' || arg === '-O3') {
      optLevel = arg;
    } else if (arg.startsWith('-I') || arg.startsWith('-D') || arg.startsWith('-W')) {
      extraFlags.push(arg);
    } else if (!arg.startsWith('-')) {
      const resolved = arg.startsWith('/')
        ? arg
        : `${cwd.replace(/\/+$/, '')}/${arg.replace(/^\.\//, '')}`;
      sourceFiles.push(resolved);
    }
  }

  return { sourceFiles, outputPath, std, optLevel, extraFlags, showVersion, showHelp };
}

/**
 * Registers the C++20 WebAssembly compiler toolchain on the global runtime and workbench.
 */
export function registerCppCompilerOnRuntime(toolchain: CppToolchainManager): CppCompilerFn {
  const compilerFn: CppCompilerFn = async (req: CppCompileRequest) => {
    const res = await toolchain.compile({
      entry: req.entry,
      sourceFiles: req.sourceFiles,
      outputPath: req.outputPath || '/workspace/a.out',
      std: req.std,
      optLevel: req.optLevel,
      extraFlags: req.extraFlags,
      vfs: req.vfs,
      signal: req.signal,
      onStdout: req.onStdout,
      onStderr: req.onStderr
    });
    return {
      ok: res.ok,
      exitCode: res.exitCode,
      wasmBinary: res.wasmBinary,
      outputPath: res.outputPath
    };
  };

  if (typeof globalThis !== 'undefined') {
    const g = globalThis as unknown as CppGlobalScope;
    g.__codelabCppCompiler = compilerFn;
    g.__codelabCppToolchain = toolchain;
  }
  if (typeof window !== 'undefined') {
    const w = window as unknown as CppGlobalScope;
    w.__codelabCppCompiler = compilerFn;
    w.__codelabCppToolchain = toolchain;
  }
  return compilerFn;
}

// ── VS Code–Style C++20 Language Intelligence & Real-time Linter ─────────────

/**
 * Full C++20 standard library header set + built-in CodeLab headers.
 */
export const STANDARD_CPP20_HEADERS: ReadonlySet<string> = new Set([
  'concepts',
  'coroutine',
  'any',
  'bitset',
  'chrono',
  'compare',
  'csetjmp',
  'csignal',
  'cstdarg',
  'cstddef',
  'cstdint',
  'cstdio',
  'cstdlib',
  'cstring',
  'ctime',
  'expected',
  'functional',
  'initializer_list',
  'optional',
  'source_location',
  'tuple',
  'type_traits',
  'typeindex',
  'typeinfo',
  'utility',
  'variant',
  'version',
  'memory',
  'memory_resource',
  'new',
  'scoped_allocator',
  'climits',
  'cfloat',
  'cerrno',
  'exception',
  'stdexcept',
  'system_error',
  'stacktrace',
  'cassert',
  'cctype',
  'cwctype',
  'cwchar',
  'cuchar',
  'string',
  'string_view',
  'format',
  'span',
  'array',
  'deque',
  'forward_list',
  'list',
  'vector',
  'map',
  'set',
  'unordered_map',
  'unordered_set',
  'queue',
  'stack',
  'flat_map',
  'flat_set',
  'mdspan',
  'iterator',
  'ranges',
  'algorithm',
  'numeric',
  'cmath',
  'complex',
  'valarray',
  'random',
  'ratio',
  'cfenv',
  'bit',
  'numbers',
  'locale',
  'clocale',
  'codecvt',
  'ios',
  'iosfwd',
  'iostream',
  'istream',
  'ostream',
  'sstream',
  'fstream',
  'syncstream',
  'iomanip',
  'streambuf',
  'strstream',
  'filesystem',
  'regex',
  'atomic',
  'thread',
  'stop_token',
  'mutex',
  'shared_mutex',
  'condition_variable',
  'future',
  'semaphore',
  'latch',
  'barrier',
  'bits/stdc++.h',
  'codelab/dsa.hpp',
  'codelab/test.hpp'
]);

export interface CppSymbolDoc {
  label: string;
  kind?: string;
  detail: string;
  documentation: string;
  insertText?: string;
  header?: string;
  complexity?: string;
}

export const CPP_COMPLETIONS_AND_HOVERS: Record<string, CppSymbolDoc> = {
  'std::vector': {
    label: 'std::vector',
    detail: 'template <typename T, typename Allocator = std::allocator<T>> class vector;',
    documentation:
      'Sequence container that encapsulates dynamic size arrays.\n\n- Header: `<vector>`\n- Indexing: $O(1)$\n- Push back: Amortized $O(1)$\n- Insert / Erase: $O(N)$',
    insertText: 'std::vector<${1:int}> ${2:vec};',
    header: '<vector>',
    complexity: 'O(1) access, Amortized O(1) push_back'
  },
  'std::unordered_map': {
    label: 'std::unordered_map',
    detail: 'template <typename Key, typename T> class unordered_map;',
    documentation:
      'Associative container with key-value pairs with unique keys using hash tables.\n\n- Header: `<unordered_map>`\n- Lookup: Average $O(1)$, Worst $O(N)$\n- Insert: Average $O(1)$, Worst $O(N)$',
    insertText: 'std::unordered_map<${1:std::string}, ${2:int}> ${3:map};',
    header: '<unordered_map>',
    complexity: 'Average O(1) lookup & insertion'
  },
  'std::map': {
    label: 'std::map',
    detail: 'template <typename Key, typename T> class map;',
    documentation:
      'Sorted associative container containing key-value pairs with unique keys (Red-Black Tree).\n\n- Header: `<map>`\n- Search/Insert/Delete: $O(\\log N)$',
    insertText: 'std::map<${1:std::string}, ${2:int}> ${3:map};',
    header: '<map>',
    complexity: 'O(log N)'
  },
  'std::set': {
    label: 'std::set',
    detail: 'template <typename Key> class set;',
    documentation:
      'Sorted associative container containing unique keys (Red-Black Tree).\n\n- Header: `<set>`\n- Search/Insert/Delete: $O(\\log N)$',
    insertText: 'std::set<${1:int}> ${2:s};',
    header: '<set>',
    complexity: 'O(log N)'
  },
  'std::priority_queue': {
    label: 'std::priority_queue',
    detail: 'template <typename T, typename Container = std::vector<T>> class priority_queue;',
    documentation:
      'Container adaptor providing max-heap functionality (or min-heap with std::greater).\n\n- Header: `<queue>`\n- Top: $O(1)$\n- Push / Pop: $O(\\log N)$',
    insertText: 'std::priority_queue<${1:int}> ${2:pq};',
    header: '<queue>',
    complexity: 'O(1) top, O(log N) push/pop'
  },
  'std::deque': {
    label: 'std::deque',
    detail: 'template <typename T> class deque;',
    documentation:
      'Double-ended queue sequence container.\n\n- Header: `<deque>`\n- Push/Pop Front & Back: $O(1)$\n- Random Access: $O(1)$',
    insertText: 'std::deque<${1:int}> ${2:dq};',
    header: '<deque>',
    complexity: 'O(1) front & back operations'
  },
  'std::stack': {
    label: 'std::stack',
    detail: 'template <typename T> class stack;',
    documentation:
      'LIFO stack container adaptor.\n\n- Header: `<stack>`\n- Push / Pop / Top: $O(1)$',
    insertText: 'std::stack<${1:int}> ${2:st};',
    header: '<stack>',
    complexity: 'O(1)'
  },
  'std::queue': {
    label: 'std::queue',
    detail: 'template <typename T> class queue;',
    documentation:
      'FIFO queue container adaptor.\n\n- Header: `<queue>`\n- Push / Pop / Front: $O(1)$',
    insertText: 'std::queue<${1:int}> ${2:q};',
    header: '<queue>',
    complexity: 'O(1)'
  },
  'std::string': {
    label: 'std::string',
    detail: 'typedef basic_string<char> string;',
    documentation:
      'Standard char sequence container with SSO (Small String Optimization).\n\n- Header: `<string>`',
    insertText: 'std::string ${1:str};',
    header: '<string>',
    complexity: 'O(1) size, O(1) amortized append'
  },
  'std::optional': {
    label: 'std::optional',
    detail: 'template <typename T> class optional;',
    documentation:
      'Manages an optional contained value, i.e. a value that may or may not be present.\n\n- Header: `<optional>`',
    insertText: 'std::optional<${1:int}> ${2:opt};',
    header: '<optional>',
    complexity: 'Zero heap allocation overhead'
  },
  'std::pair': {
    label: 'std::pair',
    detail: 'template <typename T1, typename T2> struct pair;',
    documentation: 'Heterogeneous pair of values.\n\n- Header: `<utility>`',
    insertText: 'std::pair<${1:int}, ${2:int}> ${3:p};',
    header: '<utility>',
    complexity: 'O(1)'
  },
  'std::tuple': {
    label: 'std::tuple',
    detail: 'template <typename... Types> class tuple;',
    documentation: 'Fixed-size collection of heterogeneous values.\n\n- Header: `<tuple>`',
    insertText: 'std::tuple<${1:int}, ${2:std::string}> ${3:t};',
    header: '<tuple>',
    complexity: 'O(1)'
  },
  'std::sort': {
    label: 'std::sort',
    detail: 'void sort(RandomIt first, RandomIt last, Compare comp = {});',
    documentation:
      'Sorts elements in range [first, last) in non-descending order (IntroSort).\n\n- Header: `<algorithm>`\n- Complexity: $O(N \\log N)$ comparisons',
    insertText: 'std::sort(${1:vec}.begin(), ${1:vec}.end());',
    header: '<algorithm>',
    complexity: 'O(N log N)'
  },
  'std::lower_bound': {
    label: 'std::lower_bound',
    detail: 'ForwardIt lower_bound(ForwardIt first, ForwardIt last, const T& value);',
    documentation:
      'Returns iterator to the first element that is not less than (i.e. greater or equal to) value.\n\n- Header: `<algorithm>`\n- Complexity: $O(\\log N)$ comparisons',
    insertText: 'std::lower_bound(${1:vec}.begin(), ${1:vec}.end(), ${2:val});',
    header: '<algorithm>',
    complexity: 'O(log N)'
  },
  'std::upper_bound': {
    label: 'std::upper_bound',
    detail: 'ForwardIt upper_bound(ForwardIt first, ForwardIt last, const T& value);',
    documentation:
      'Returns iterator to the first element that is strictly greater than value.\n\n- Header: `<algorithm>`\n- Complexity: $O(\\log N)$ comparisons',
    insertText: 'std::upper_bound(${1:vec}.begin(), ${1:vec}.end(), ${2:val});',
    header: '<algorithm>',
    complexity: 'O(log N)'
  },
  'std::binary_search': {
    label: 'std::binary_search',
    detail: 'bool binary_search(ForwardIt first, ForwardIt last, const T& value);',
    documentation:
      'Checks if value exists in sorted range [first, last).\n\n- Header: `<algorithm>`\n- Complexity: $O(\\log N)$',
    insertText: 'std::binary_search(${1:vec}.begin(), ${1:vec}.end(), ${2:val});',
    header: '<algorithm>',
    complexity: 'O(log N)'
  },
  'std::next_permutation': {
    label: 'std::next_permutation',
    detail: 'bool next_permutation(BidirIt first, BidirIt last);',
    documentation:
      'Rearranges elements into the lexicographically next greater permutation.\n\n- Header: `<algorithm>`\n- Complexity: $O(N)$',
    insertText: 'std::next_permutation(${1:vec}.begin(), ${1:vec}.end());',
    header: '<algorithm>',
    complexity: 'O(N)'
  },
  'std::accumulate': {
    label: 'std::accumulate',
    detail: 'T accumulate(InputIt first, InputIt last, T init);',
    documentation:
      'Computes sum of the given value init and elements in range [first, last).\n\n- Header: `<numeric>`\n- Complexity: $O(N)$',
    insertText: 'std::accumulate(${1:vec}.begin(), ${1:vec}.end(), ${2:0});',
    header: '<numeric>',
    complexity: 'O(N)'
  },
  'std::gcd': {
    label: 'std::gcd',
    detail: 'constexpr common_type_t<M, N> gcd(M m, N n);',
    documentation:
      'Computes greatest common divisor of m and n (Euclidean algorithm).\n\n- Header: `<numeric>`\n- Complexity: $O(\\log(\\min(m, n)))$',
    insertText: 'std::gcd(${1:a}, ${2:b});',
    header: '<numeric>',
    complexity: 'O(log(min(a, b)))'
  },
  ListNode: {
    label: 'ListNode',
    detail: 'struct ListNode { int val; ListNode* next; ... };',
    documentation:
      'Standard LeetCode / DSA singly linked list node.\n\n- Header: `<codelab/dsa.hpp>`',
    insertText: 'ListNode* ${1:head} = new ListNode(${2:0});',
    header: '<codelab/dsa.hpp>',
    complexity: 'O(1) allocation'
  },
  TreeNode: {
    label: 'TreeNode',
    detail: 'struct TreeNode { int val; TreeNode* left; TreeNode* right; ... };',
    documentation: 'Standard LeetCode / DSA binary tree node.\n\n- Header: `<codelab/dsa.hpp>`',
    insertText: 'TreeNode* ${1:root} = new TreeNode(${2:0});',
    header: '<codelab/dsa.hpp>',
    complexity: 'O(1) allocation'
  },
  buildLinkedList: {
    label: 'buildLinkedList',
    detail: 'ListNode* buildLinkedList(const std::vector<int>& values);',
    documentation:
      'Constructs a singly linked list from a std::vector of integers.\n\n- Header: `<codelab/dsa.hpp>`\n- Complexity: $O(N)$',
    insertText: 'buildLinkedList({${1:1, 2, 3}});',
    header: '<codelab/dsa.hpp>',
    complexity: 'O(N)'
  },
  linkedListToVector: {
    label: 'linkedListToVector',
    detail: 'std::vector<int> linkedListToVector(const ListNode* head);',
    documentation:
      'Traverses a linked list and collects node values into a std::vector.\n\n- Header: `<codelab/dsa.hpp>`\n- Complexity: $O(N)$',
    insertText: 'linkedListToVector(${1:head});',
    header: '<codelab/dsa.hpp>',
    complexity: 'O(N)'
  },
  buildBinaryTree: {
    label: 'buildBinaryTree',
    detail:
      'TreeNode* buildBinaryTree(const std::vector<int>& values, int nullSentinel = INT_MIN);',
    documentation:
      'Constructs a binary tree in level-order from a vector with INT_MIN sentinels for null nodes.\n\n- Header: `<codelab/dsa.hpp>`\n- Complexity: $O(N)$',
    insertText: 'buildBinaryTree({${1:1, 2, 3}});',
    header: '<codelab/dsa.hpp>',
    complexity: 'O(N)'
  },
  DESCRIBE: {
    label: 'DESCRIBE',
    detail: 'DESCRIBE(suite_name)',
    documentation:
      'Defines a named test suite in the CodeLab test harness.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'DESCRIBE("${1:Suite Name}");\n',
    header: '<codelab/test.hpp>',
    complexity: 'CodeLab Test Suite'
  },
  TEST: {
    label: 'TEST',
    detail: 'TEST(test_name, block)',
    documentation:
      'Defines and runs a single test case within the active suite.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'TEST("${1:should pass}", {\n  ASSERT_EQ(${2:actual}, ${3:expected});\n});',
    header: '<codelab/test.hpp>',
    complexity: 'CodeLab Test Runner'
  },
  ASSERT_EQ: {
    label: 'ASSERT_EQ',
    detail: 'ASSERT_EQ(actual, expected)',
    documentation:
      'Asserts that actual == expected; logs failure message and stack if not.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'ASSERT_EQ(${1:actual}, ${2:expected});',
    header: '<codelab/test.hpp>',
    complexity: 'Assertion'
  },
  ASSERT_TRUE: {
    label: 'ASSERT_TRUE',
    detail: 'ASSERT_TRUE(condition)',
    documentation: 'Asserts that condition evaluates to true.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'ASSERT_TRUE(${1:condition});',
    header: '<codelab/test.hpp>',
    complexity: 'Assertion'
  },
  ASSERT_FALSE: {
    label: 'ASSERT_FALSE',
    detail: 'ASSERT_FALSE(condition)',
    documentation: 'Asserts that condition evaluates to false.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'ASSERT_FALSE(${1:condition});',
    header: '<codelab/test.hpp>',
    complexity: 'Assertion'
  },
  ASSERT_NE: {
    label: 'ASSERT_NE',
    detail: 'ASSERT_NE(actual, expected)',
    documentation: 'Asserts that actual != expected.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'ASSERT_NE(${1:actual}, ${2:expected});',
    header: '<codelab/test.hpp>',
    complexity: 'Assertion'
  },
  CODELAB_TEST_EXIT_CODE: {
    label: 'CODELAB_TEST_EXIT_CODE',
    detail: 'CODELAB_TEST_EXIT_CODE()',
    documentation:
      'Returns 0 if all tests passed, 1 if any failed.\n\n- Header: `<codelab/test.hpp>`',
    insertText: 'return CODELAB_TEST_EXIT_CODE();',
    header: '<codelab/test.hpp>',
    complexity: 'Exit Code'
  }
};

let _cppWorkspaceFilesGetter: (() => Record<string, string>) | null = null;

const CPP_STL_CONTAINER_MEMBERS: Record<
  string,
  Array<{ name: string; detail: string; insert?: string; doc: string }>
> = {
  vector: [
    {
      name: 'push_back',
      detail: 'void push_back(const T& val)',
      insert: 'push_back(${1:val})',
      doc: 'Appends an element to the end ($O(1)$ amortized).'
    },
    {
      name: 'emplace_back',
      detail: 'T& emplace_back(Args&&... args)',
      insert: 'emplace_back(${1:args})',
      doc: 'Constructs an element in-place at the end.'
    },
    {
      name: 'pop_back',
      detail: 'void pop_back()',
      insert: 'pop_back()',
      doc: 'Removes the last element ($O(1)$).'
    },
    {
      name: 'size',
      detail: 'size_t size() const noexcept',
      insert: 'size()',
      doc: 'Returns the number of elements.'
    },
    {
      name: 'empty',
      detail: 'bool empty() const noexcept',
      insert: 'empty()',
      doc: 'Checks whether the container is empty.'
    },
    {
      name: 'clear',
      detail: 'void clear() noexcept',
      insert: 'clear()',
      doc: 'Clears the contents.'
    },
    {
      name: 'begin',
      detail: 'iterator begin() noexcept',
      insert: 'begin()',
      doc: 'Returns an iterator to the beginning.'
    },
    {
      name: 'end',
      detail: 'iterator end() noexcept',
      insert: 'end()',
      doc: 'Returns an iterator to the end.'
    },
    { name: 'front', detail: 'T& front()', insert: 'front()', doc: 'Accesses the first element.' },
    { name: 'back', detail: 'T& back()', insert: 'back()', doc: 'Accesses the last element.' },
    {
      name: 'resize',
      detail: 'void resize(size_t count)',
      insert: 'resize(${1:n})',
      doc: 'Resizes the container to contain count elements.'
    },
    {
      name: 'reserve',
      detail: 'void reserve(size_t new_cap)',
      insert: 'reserve(${1:cap})',
      doc: 'Reserves storage capacity.'
    }
  ],
  string: [
    {
      name: 'size',
      detail: 'size_t size() const noexcept',
      insert: 'size()',
      doc: 'Returns character count.'
    },
    {
      name: 'length',
      detail: 'size_t length() const noexcept',
      insert: 'length()',
      doc: 'Returns character count.'
    },
    {
      name: 'empty',
      detail: 'bool empty() const noexcept',
      insert: 'empty()',
      doc: 'Returns true if string is empty.'
    },
    {
      name: 'substr',
      detail: 'string substr(size_t pos = 0, size_t count = npos) const',
      insert: 'substr(${1:pos}, ${2:len})',
      doc: 'Returns a substring.'
    },
    {
      name: 'find',
      detail: 'size_t find(const string& str, size_t pos = 0) const',
      insert: 'find(${1:str})',
      doc: 'Finds first occurrence of substring or `string::npos`.'
    },
    {
      name: 'push_back',
      detail: 'void push_back(char ch)',
      insert: 'push_back(${1:ch})',
      doc: 'Appends a character.'
    },
    {
      name: 'c_str',
      detail: 'const char* c_str() const noexcept',
      insert: 'c_str()',
      doc: 'Returns null-terminated character array.'
    },
    {
      name: 'begin',
      detail: 'iterator begin() noexcept',
      insert: 'begin()',
      doc: 'Iterator to start.'
    },
    { name: 'end', detail: 'iterator end() noexcept', insert: 'end()', doc: 'Iterator past end.' }
  ],
  map: [
    {
      name: 'insert',
      detail: 'pair<iterator, bool> insert(const value_type& value)',
      insert: 'insert({${1:key}, ${2:val}})',
      doc: 'Inserts key-value pair.'
    },
    {
      name: 'emplace',
      detail: 'pair<iterator, bool> emplace(Args&&... args)',
      insert: 'emplace(${1:key}, ${2:val})',
      doc: 'Constructs element in-place.'
    },
    {
      name: 'find',
      detail: 'iterator find(const Key& key)',
      insert: 'find(${1:key})',
      doc: 'Finds element with specific key.'
    },
    {
      name: 'count',
      detail: 'size_t count(const Key& key) const',
      insert: 'count(${1:key})',
      doc: 'Returns 1 if key exists, 0 otherwise.'
    },
    {
      name: 'contains',
      detail: 'bool contains(const Key& key) const (C++20)',
      insert: 'contains(${1:key})',
      doc: 'Checks if there is an element with key (C++20).'
    },
    {
      name: 'erase',
      detail: 'size_t erase(const Key& key)',
      insert: 'erase(${1:key})',
      doc: 'Removes element by key or iterator.'
    },
    {
      name: 'size',
      detail: 'size_t size() const noexcept',
      insert: 'size()',
      doc: 'Returns number of entries.'
    },
    {
      name: 'empty',
      detail: 'bool empty() const noexcept',
      insert: 'empty()',
      doc: 'Checks if container is empty.'
    },
    {
      name: 'begin',
      detail: 'iterator begin() noexcept',
      insert: 'begin()',
      doc: 'Iterator to first entry.'
    },
    {
      name: 'end',
      detail: 'iterator end() noexcept',
      insert: 'end()',
      doc: 'Iterator past last entry.'
    }
  ],
  set: [
    {
      name: 'insert',
      detail: 'pair<iterator, bool> insert(const Key& value)',
      insert: 'insert(${1:val})',
      doc: 'Inserts element into set.'
    },
    {
      name: 'find',
      detail: 'iterator find(const Key& key)',
      insert: 'find(${1:val})',
      doc: 'Finds element matching key.'
    },
    {
      name: 'count',
      detail: 'size_t count(const Key& key) const',
      insert: 'count(${1:val})',
      doc: 'Returns number of matching elements.'
    },
    {
      name: 'contains',
      detail: 'bool contains(const Key& key) const (C++20)',
      insert: 'contains(${1:val})',
      doc: 'Checks if element exists (C++20).'
    },
    {
      name: 'erase',
      detail: 'size_t erase(const Key& key)',
      insert: 'erase(${1:val})',
      doc: 'Erases element.'
    },
    {
      name: 'size',
      detail: 'size_t size() const noexcept',
      insert: 'size()',
      doc: 'Returns size.'
    },
    {
      name: 'empty',
      detail: 'bool empty() const noexcept',
      insert: 'empty()',
      doc: 'Checks if empty.'
    }
  ],
  queue: [
    {
      name: 'push',
      detail: 'void push(const T& value)',
      insert: 'push(${1:val})',
      doc: 'Inserts element at back of queue.'
    },
    { name: 'pop', detail: 'void pop()', insert: 'pop()', doc: 'Removes front/top element.' },
    {
      name: 'front',
      detail: 'T& front()',
      insert: 'front()',
      doc: 'Accesses first element (queue).'
    },
    {
      name: 'top',
      detail: 'const T& top() const',
      insert: 'top()',
      doc: 'Accesses top element (priority_queue / stack).'
    },
    {
      name: 'empty',
      detail: 'bool empty() const',
      insert: 'empty()',
      doc: 'Checks whether underlying container is empty.'
    },
    {
      name: 'size',
      detail: 'size_t size() const',
      insert: 'size()',
      doc: 'Returns number of elements.'
    }
  ],
  ListNode: [
    { name: 'val', detail: 'int val', insert: 'val', doc: 'Node integer value.' },
    {
      name: 'next',
      detail: 'ListNode* next',
      insert: 'next',
      doc: 'Pointer to next node in singly-linked list.'
    }
  ],
  TreeNode: [
    { name: 'val', detail: 'int val', insert: 'val', doc: 'Node integer value.' },
    { name: 'left', detail: 'TreeNode* left', insert: 'left', doc: 'Left child pointer.' },
    { name: 'right', detail: 'TreeNode* right', insert: 'right', doc: 'Right child pointer.' }
  ]
};

function inferCppLocalContainerKind(source: string, ident: string): string | null {
  const escaped = ident.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp(
    `(?:std::)?(unordered_map|map|unordered_set|set|vector|string|priority_queue|queue|stack|ListNode|TreeNode)\\s*(?:<[^;{}=]*>)?\\s*[*&]?\\s*\\b${escaped}\\b`
  );
  const m = source.match(declRe);
  if (!m) return null;
  const raw = m[1];
  if (raw === 'unordered_map' || raw === 'map') return 'map';
  if (raw === 'unordered_set' || raw === 'set') return 'set';
  if (raw === 'priority_queue' || raw === 'queue' || raw === 'stack') return 'queue';
  return raw;
}

function collectWorkspaceCppSymbols(currentSource: string, currentPath = 'main.cpp') {
  const files: Record<string, string> = _cppWorkspaceFilesGetter
    ? { ...(_cppWorkspaceFilesGetter() || {}) }
    : {};
  const cleanCurrent =
    String(currentPath || 'main.cpp')
      .replace(/^file:\/\/\/workspace\//, '')
      .replace(/^\/workspace\//, '')
      .replace(/^\/+/, '') || 'main.cpp';
  if (currentSource) files[cleanCurrent] = currentSource;

  const symbols: Array<{
    name: string;
    kind: 'function' | 'struct' | 'class';
    detail: string;
    file: string;
    line: number;
    col: number;
    params: string[];
  }> = [];
  for (const [filePath, src] of Object.entries(files)) {
    if (!/\.(?:cpp|cc|cxx|c|h|hpp|hxx)$/i.test(filePath)) continue;
    const lines = String(src || '').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) continue;
      const scMatch = line.match(/^\s*(struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (scMatch) {
        symbols.push({
          name: scMatch[2],
          kind: scMatch[1] as 'struct' | 'class',
          detail: `${scMatch[1]} ${scMatch[2]}`,
          file: filePath,
          line: i + 1,
          col: line.indexOf(scMatch[2]) + 1,
          params: []
        });
        continue;
      }
      const fnMatch = line.match(
        /^\s*(?:template\s*<[^>]+>\s*)?(?:inline\s+|static\s+|constexpr\s+)*([A-Za-z_][A-Za-z0-9_:<>,&\s*]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^;{}]*)\)\s*(?:const\s*)?(?:noexcept\s*)?[{;]/
      );
      if (fnMatch && !/^(?:if|for|while|switch|catch|return)$/.test(fnMatch[2])) {
        const ret = fnMatch[1].trim();
        const name = fnMatch[2];
        const rawParams = fnMatch[3].trim();
        symbols.push({
          name,
          kind: 'function',
          detail: `${ret} ${name}(${rawParams})`,
          file: filePath,
          line: i + 1,
          col: line.indexOf(name) + 1,
          params: rawParams
            ? rawParams
                .split(',')
                .map((p) => p.trim())
                .filter(Boolean)
            : []
        });
      }
    }
  }
  return symbols;
}

/**
 * Registers Monaco C++20 completion, STL member completion, hover, signature help, and definition providers.
 */
export function registerMonacoCppLanguageService(
  monacoInstance: CppMonacoNamespaceLike | null | undefined,
  getWorkspaceFiles?: () => Record<string, string>
): boolean {
  return registerMonacoLanguageService(
    monacoInstance,
    {
      languageId: 'cpp',
      displayName: 'C++',
      defaultFilename: 'main.cpp',
      triggerCharacters: ['.', ':', '>', '<'],
      builtins: CPP_COMPLETIONS_AND_HOVERS,
      collectWorkspaceSymbols: collectWorkspaceCppSymbols,
      resolveWorkspaceSymbolKind: (kind, CIK) =>
        kind === 'function' ? (CIK.Function ?? 1) : (CIK.Struct ?? 6),
      onWorkspaceFilesGetter: (getter) => {
        _cppWorkspaceFilesGetter = getter;
      },
      provideMemberCompletions({ fullSource, linePrefix, range, CIK, CITR }) {
        // Member access `vec.` or `node->`
        const memberMatch = linePrefix.match(
          /([A-Za-z_][A-Za-z0-9_]*)\s*(?:\.|->)\s*[A-Za-z0-9_]*$/
        );
        if (!memberMatch) return null;
        const containerKind = inferCppLocalContainerKind(fullSource, memberMatch[1]);
        const members = containerKind ? CPP_STL_CONTAINER_MEMBERS[containerKind] : null;
        if (!members) return null;
        return members.map((m) => ({
          label: m.name,
          kind: m.insert?.includes('(') ? (CIK.Method ?? 0) : (CIK.Field ?? 4),
          detail: m.detail,
          documentation: { value: m.doc },
          insertText: m.insert || m.name,
          insertTextRules: CITR.InsertAsSnippet,
          range
        }));
      },
      lookupBuiltinHover(word, builtins) {
        if (builtins[word]) return builtins[word];
        const stdKey = 'std::' + word;
        return builtins[stdKey] || null;
      }
    },
    getWorkspaceFiles
  );
}

/**
 * Real-time C++20 static AST/syntax linter.
 * Debounced on keystroke in `.cpp`, `.cc`, `.cxx`, `.hpp`, `.h` files.
 */
export function analyzeCppSource(
  source: string,
  filename = 'main.cpp',
  vfs?: Pick<CppVfsLike, 'existsSync'>
): DiagnosticItem[] {
  const diagnostics: DiagnosticItem[] = [];
  if (!source || typeof source !== 'string') return diagnostics;

  const lines = source.split('\n');

  // 1. Bracket stack matching: {}, (), []
  const stack: Array<{ char: string; line: number; col: number }> = [];
  const matchingPairs: Record<string, string> = { '}': '{', ')': '(', ']': '[' };

  let inBlockComment = false;
  for (let l = 0; l < lines.length; l++) {
    const line = lines[l];
    const lineNum = l + 1;
    let inString = false;
    let inChar = false;

    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      const next = line[c + 1] || '';

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          c++;
        }
        continue;
      }

      if (!inString && !inChar) {
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          c++;
          continue;
        }
        if (ch === '/' && next === '/') {
          break; // Rest of line is comment
        }
      }

      // Check string & char literal bounds
      if (!inChar && (ch === '"' || (ch === 'R' && next === '"'))) {
        if (ch === 'R') c++; // Raw string literal prefix
        if (c === 0 || line[c - 1] !== '\\') {
          inString = !inString;
        }
        continue;
      }

      if (!inString && ch === "'") {
        if (c === 0 || line[c - 1] !== '\\') {
          inChar = !inChar;
        }
        continue;
      }

      if (inString || inChar) continue;

      if (ch === '{' || ch === '(' || ch === '[') {
        stack.push({ char: ch, line: lineNum, col: c + 1 });
      } else if (ch === '}' || ch === ')' || ch === ']') {
        const expectedOpening = matchingPairs[ch];
        const last = stack.pop();
        if (!last) {
          diagnostics.push({
            id: `cpp-bracket-unmatched-${lineNum}-${c + 1}`,
            file: filename,
            line: lineNum,
            col: c + 1,
            severity: 'error',
            message: `Unmatched closing bracket '${ch}' with no opening counterpart.`,
            source: 'cpp-linter'
          });
        } else if (last.char !== expectedOpening) {
          diagnostics.push({
            id: `cpp-bracket-mismatch-${lineNum}-${c + 1}`,
            file: filename,
            line: lineNum,
            col: c + 1,
            severity: 'error',
            message: `Mismatched bracket: found '${ch}' but expected closing for '${last.char}' from line ${last.line}.`,
            source: 'cpp-linter'
          });
        }
      }
    }

    if (inString && !inBlockComment) {
      diagnostics.push({
        id: `cpp-string-unterminated-${lineNum}`,
        file: filename,
        line: lineNum,
        col: line.length,
        severity: 'error',
        message: 'Unterminated string literal on line.',
        source: 'cpp-linter'
      });
    }
  }

  for (const unclosed of stack) {
    diagnostics.push({
      id: `cpp-bracket-unclosed-${unclosed.line}-${unclosed.col}`,
      file: filename,
      line: unclosed.line,
      col: unclosed.col,
      severity: 'error',
      message: `Unclosed bracket '${unclosed.char}' opened on line ${unclosed.line}.`,
      source: 'cpp-linter'
    });
  }

  // 2. Validate #include <...> against C++20 standard library + VFS
  const includeRegex = /#include\s*([<"])([^>"]+)[>"]/g;
  let incMatch: RegExpExecArray | null;
  const includedHeaders = new Set<string>();

  while ((incMatch = includeRegex.exec(source)) !== null) {
    const isAngle = incMatch[1] === '<';
    const hdr = incMatch[2].trim();
    includedHeaders.add(hdr);
    const lineIndex = source.slice(0, incMatch.index).split('\n').length;

    if (isAngle) {
      const known =
        STANDARD_CPP20_HEADERS.has(hdr) ||
        hdr.startsWith('bits/') ||
        hdr.startsWith('codelab/') ||
        (vfs && (vfs.existsSync(`/usr/include/${hdr}`) || vfs.existsSync(`/workspace/${hdr}`)));
      if (!known) {
        diagnostics.push({
          id: `cpp-unknown-include-${lineIndex}`,
          file: filename,
          line: lineIndex,
          col: 1,
          severity: 'warning',
          message: `Unknown or unresolvable C++ header <${hdr}>.`,
          source: 'cpp-linter'
        });
      }
    }
  }

  // 3. Missing #include checks for DSA utilities and Test harness
  const hasDsaHeader =
    includedHeaders.has('codelab/dsa.hpp') || includedHeaders.has('bits/stdc++.h');
  const dsaSymbols = [
    'ListNode',
    'TreeNode',
    'buildLinkedList',
    'linkedListToVector',
    'buildBinaryTree'
  ];
  for (const sym of dsaSymbols) {
    const symRegex = new RegExp(`\\b${sym}\\b`);
    if (symRegex.test(source) && !hasDsaHeader) {
      diagnostics.push({
        id: `cpp-missing-dsa-include-${sym}`,
        file: filename,
        line: 1,
        col: 1,
        severity: 'warning',
        message: `Symbol '${sym}' used without #include <codelab/dsa.hpp>.`,
        source: 'cpp-linter'
      });
      break;
    }
  }

  const hasTestHeader = includedHeaders.has('codelab/test.hpp');
  const testSymbols = [
    'DESCRIBE',
    'TEST',
    'ASSERT_EQ',
    'ASSERT_NE',
    'ASSERT_TRUE',
    'ASSERT_FALSE',
    'CODELAB_TEST_EXIT_CODE'
  ];
  for (const sym of testSymbols) {
    const symRegex = new RegExp(`\\b${sym}\\b`);
    if (symRegex.test(source) && !hasTestHeader) {
      diagnostics.push({
        id: `cpp-missing-test-include-${sym}`,
        file: filename,
        line: 1,
        col: 1,
        severity: 'warning',
        message: `Test macro '${sym}' used without #include <codelab/test.hpp>.`,
        source: 'cpp-linter'
      });
      break;
    }
  }

  // 4. Suspicious assignment inside if condition (e.g. if (x = 5))
  for (let l = 0; l < lines.length; l++) {
    const line = lines[l];
    const assignMatch = /\bif\s*\(([^;)]*[^=!<>]=[^=][^;)]*)\)/.exec(line);
    if (assignMatch) {
      diagnostics.push({
        id: `cpp-suspicious-assign-${l + 1}`,
        file: filename,
        line: l + 1,
        col: assignMatch.index + 1,
        severity: 'warning',
        message: `Suspicious assignment '=' inside 'if' condition; did you mean '=='?`,
        source: 'cpp-linter'
      });
    }
  }

  // 5. Balanced-brace check for missing semicolon after class or struct definitions
  if (stack.length === 0) {
    const structHeadRegex = /\b(?:struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::[^{;]*)?\{/g;
    let structMatch: RegExpExecArray | null;
    while ((structMatch = structHeadRegex.exec(source)) !== null) {
      const typeName = structMatch[1];
      let pos = structMatch.index + structMatch[0].length;
      let depth = 1;
      let inStr = false;
      let inChr = false;
      let inBlk = false;
      let inLn = false;
      while (pos < source.length && depth > 0) {
        const ch = source[pos];
        const nx = source[pos + 1] || '';
        if (inLn) {
          if (ch === '\n') inLn = false;
          pos++;
          continue;
        }
        if (inBlk) {
          if (ch === '*' && nx === '/') {
            inBlk = false;
            pos += 2;
            continue;
          }
          pos++;
          continue;
        }
        if (!inStr && !inChr) {
          if (ch === '/' && nx === '/') {
            inLn = true;
            pos += 2;
            continue;
          }
          if (ch === '/' && nx === '*') {
            inBlk = true;
            pos += 2;
            continue;
          }
        }
        if (!inChr && ch === '"' && source[pos - 1] !== '\\') {
          inStr = !inStr;
          pos++;
          continue;
        }
        if (!inStr && ch === "'" && source[pos - 1] !== '\\') {
          inChr = !inChr;
          pos++;
          continue;
        }
        if (!inStr && !inChr) {
          if (ch === '{') depth++;
          else if (ch === '}') depth--;
        }
        pos++;
      }
      if (depth === 0) {
        const afterClose = source.slice(pos).replace(/^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)+/, '');
        // Valid: `;` immediately OR variable declarators like `p1, *p2;` before next newline/block
        const validTerminator = /^;|^[A-Za-z_*&][A-Za-z0-9_,\s*&[\]=()]*;/.test(afterClose);
        if (afterClose.length > 0 && !validTerminator) {
          const lineIndex = source.slice(0, pos).split('\n').length;
          diagnostics.push({
            id: `cpp-missing-semicolon-${lineIndex}`,
            file: filename,
            line: lineIndex,
            col: 1,
            severity: 'error',
            message: `Missing semicolon ';' after '${typeName}' class/struct definition.`,
            source: 'cpp-linter'
          });
        }
      }
    }
  }

  return diagnostics;
}

/**
 * Parses Clang / LLVM WASI compiler stderr and applies diagnostics to Monaco and DiagnosticsStore.
 */
export function applyClangStderrDiagnostics(
  stderrText: string,
  diagnosticsStore?: CppDiagnosticsStoreLike | null,
  monacoInstance?: CppMonacoNamespaceLike | null,
  activeModel?: unknown
): DiagnosticItem[] {
  const diagnostics: DiagnosticItem[] = [];
  if (!stderrText || typeof stderrText !== 'string') return diagnostics;

  const clangRegex =
    /(?:(?:^|\n)(?:\/workspace\/)?([^\s:\n]+)):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*([^\n]+)/g;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = clangRegex.exec(stderrText)) !== null) {
    const rawFile = match[1].trim();
    const line = parseInt(match[2], 10) || 1;
    const col = parseInt(match[3], 10) || 1;
    const rawKind = match[4].toLowerCase();
    const message = match[5].trim();

    let severity: 'error' | 'warning' | 'info' = 'error';
    if (rawKind === 'warning') severity = 'warning';
    else if (rawKind === 'note') severity = 'info';

    const item: DiagnosticItem = {
      id: `clang-${rawFile}-${line}-${col}-${idx++}`,
      file: rawFile,
      line,
      col,
      severity,
      message: `[Clang] ${message}`,
      source: 'clang'
    };
    diagnostics.push(item);
  }

  if (diagnosticsStore) {
    if (typeof diagnosticsStore.setMany === 'function') {
      diagnosticsStore.setMany(diagnostics, 'clang');
    } else {
      const applyFallback = () => {
        if (typeof diagnosticsStore.clear === 'function') {
          diagnosticsStore.clear('clang');
        }
        if (typeof diagnosticsStore.add === 'function') {
          for (const item of diagnostics) {
            diagnosticsStore.add(item);
          }
        }
      };
      if (typeof diagnosticsStore.batch === 'function') {
        diagnosticsStore.batch(applyFallback);
      } else {
        applyFallback();
      }
    }
  }

  if (
    monacoInstance &&
    activeModel &&
    typeof monacoInstance.editor?.setModelMarkers === 'function'
  ) {
    const markers = diagnostics.map((d) => ({
      startLineNumber: d.line,
      startColumn: d.col || 1,
      endLineNumber: d.line,
      endColumn: (d.col || 1) + 20,
      message: d.message,
      severity:
        d.severity === 'error'
          ? monacoInstance.MarkerSeverity.Error
          : d.severity === 'warning'
            ? monacoInstance.MarkerSeverity.Warning
            : monacoInstance.MarkerSeverity.Info
    }));
    monacoInstance.editor.setModelMarkers(activeModel, 'clang', markers);
  }

  return diagnostics;
}

/**
 * Real C++20 in WebAssembly Extension for CodeLab (`@innovatorved/code-lab/extensions/cpp`).
 *
 * Enables:
 * - Real Clang/LLVM + LLD + WASI C++20 compilation in WebAssembly (~35 MB downloaded on demand & cached in IndexedDB)
 * - `<bits/stdc++.h>`, `<codelab/dsa.hpp>`, and `<codelab/test.hpp>` headers in VirtualFS
 * - `JS | TS | C++` language switcher in the CodeLab workbench
 * - `g++`, `clang++`, `c++`, and `./a.out` binary execution in the POSIX shell
 * - Guided Lab `cppStarterFiles`, `cppSolutionFiles`, and `cppFiles` curriculum support
 * - Monaco IntelliSense, hovers, debounced C++20 static linter, and Clang compiler squiggles
 */
export function installCppExtension(
  workbench: CppWorkbenchHost | null,
  options: ExtendedCppExtensionOptions = {}
): CppWorkbenchHost | CppToolchainManager {
  const userOnProgress = options.onProgress;
  const effectiveOptions: ExtendedCppExtensionOptions = workbench
    ? {
        ...options,
        onProgress: (progress: CppToolchainProgress) => {
          if (typeof workbench._handleToolchainProgress === 'function') {
            workbench._handleToolchainProgress('C++20', progress);
          } else if (typeof workbench._setRuntimeStatus === 'function') {
            const pct =
              typeof progress.percent === 'number' ? ` ${Math.round(progress.percent)}%` : '';
            const state =
              progress.stage === 'error'
                ? 'error'
                : progress.stage === 'ready'
                  ? 'ready'
                  : 'fetching';
            workbench._setRuntimeStatus(
              state,
              progress.message || `C++20: ${progress.stage}${pct}`
            );
          }
          if (typeof userOnProgress === 'function') {
            userOnProgress(progress);
          }
        }
      }
    : options;

  const toolchain = new CppToolchainManager(effectiveOptions);
  const compilerFn = registerCppCompilerOnRuntime(toolchain);

  if (!workbench) return toolchain;

  workbench.cppToolchain = toolchain;
  workbench.cppCompiler = compilerFn;
  workbench.cppOptions = toolchain.options;

  // Register Monaco language service immediately and queue hook if Monaco loads asynchronously
  attachMonacoLanguageService(workbench, registerMonacoCppLanguageService);

  registerWorkbenchLanguage(workbench, 'cpp');
  mergeLanguageWorkbenchFiles(workbench, 'cpp', options);

  if (workbench.vfs) {
    seedCppHeadersIntoVfs(workbench.vfs, toolchain.options.extraHeaders);
  }

  workbench.hasMultipleLanguages = (workbench.enabledLanguages?.size ?? 0) > 1;

  // Synchronous static C++ linter (resolves _diagnosticsStore dynamically)
  workbench._cppLintHandler = createLanguageLintHandler(workbench, {
    filePattern: /\.(?:cpp|cc|cxx|hpp|h)$/i,
    sourceKey: 'cpp-linter',
    analyze: (code, file, wb) => analyzeCppSource(code, file, wb ? wb.vfs : undefined)
  });

  preloadToolchainWithWarning(workbench, toolchain, options, 'C++');
  finalizeWorkbenchLanguageInstall(workbench, 'cpp', options);

  return workbench;
}

const _cppExtensionFactory = createLanguageExtensionFactory<
  ExtendedCppExtensionOptions,
  CppToolchainManager
>({
  extensionName: 'cpp',
  languageId: 'cpp',
  createHeadlessToolchain: (opts) => {
    const toolchain = new CppToolchainManager(opts);
    registerCppCompilerOnRuntime(toolchain);
    return toolchain;
  },
  install: installCppExtension
});

export function cppExtension(
  workbench: null,
  maybeOptions?: ExtendedCppExtensionOptions
): CppToolchainManager;
export function cppExtension(options?: ExtendedCppExtensionOptions): CppPlugin;
export function cppExtension(
  workbench: CppWorkbenchHost,
  maybeOptions?: ExtendedCppExtensionOptions
): CppWorkbenchHost;
export function cppExtension(
  workbenchOrOptions?: CppWorkbenchHost | ExtendedCppExtensionOptions | null,
  maybeOptions?: ExtendedCppExtensionOptions
): CppWorkbenchHost | CppToolchainManager | CppPlugin {
  return _cppExtensionFactory(workbenchOrOptions, maybeOptions) as
    CppWorkbenchHost | CppToolchainManager | CppPlugin;
}

export function createCppExtension(options: ExtendedCppExtensionOptions = {}): CppPlugin {
  return cppExtension(options);
}

export default cppExtension;
