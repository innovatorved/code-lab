import { normalizeWorkspacePath } from '@code-lab/core';
import {
  type PythonExtensionOptions,
  type PythonToolchainProgress,
  parsePythonOptions
} from '../extension-options';
import type { DiagnosticItem } from '../diagnostics';
import type { TestResultItem } from '../runtime/test-harness';
import { createLazyChunkLoader, loadNodeChunkAsync } from '../chunk-loader';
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

export interface PythonDiagnosticItem extends DiagnosticItem {
  startLineNumber?: number;
  startColumn?: number;
}

export interface PythonVfsStatLike {
  isDirectory?: () => boolean;
}

export interface PythonVfsDeltaLike {
  fromRevision: number;
  toRevision: number;
  modifiedFiles?: Record<string, string | Uint8Array>;
  deletedFiles?: string[];
  createdDirs?: string[];
  deletedDirs?: string[];
}

export interface PythonVfsLike {
  existsSync: (path: string) => boolean;
  mkdirSync?: (path: string, options?: { recursive?: boolean }) => void;
  writeFileSync: (path: string, content: string | Uint8Array) => void;
  readFileSync(path: string, encoding: 'utf8' | 'utf-8'): string;
  readFileSync(path: string): string | Uint8Array;
  readdirSync: (path: string) => string[];
  statSync: (path: string) => PythonVfsStatLike;
  unlinkSync?: (path: string) => void;
  _getVfsId?: () => string;
  _getRevision?: () => number;
  _getDeltaSince?: (fromRevision: number) => PythonVfsDeltaLike | null;
}

export interface PythonSeedableVfsLike {
  mkdirSync?: (path: string, options?: { recursive?: boolean }) => void;
  writeFileSync?: (path: string, content: string | Uint8Array) => void;
  files?: Map<string, string | Uint8Array> | Record<string, string | Uint8Array>;
  [path: string]: unknown;
}

export interface PyodideFsStatLike {
  mode: number;
  size?: number;
  mtime?: Date | number;
}

export interface PyodideFsLike {
  files?: Map<string, Uint8Array>;
  dirs?: Set<string>;
  mkdirTree: (path: string) => void;
  writeFile: (path: string, content: string | Uint8Array | ArrayBufferView) => void;
  readFile: (path: string, opts?: { encoding?: string }) => string | Uint8Array;
  unlink?: (path: string) => void;
  rmdir?: (path: string) => void;
  readdir?: (dirPath: string) => string[];
  stat?: (path: string) => PyodideFsStatLike;
  isDir?: (mode: number) => boolean;
}

export interface PythonPackageInfo {
  name: string;
  version: string;
  source?: string;
  summary?: string;
  homePage?: string;
  author?: string;
  license?: string;
  location?: string;
  requires?: string[];
}

export interface PythonInstallPackagesOptions {
  upgrade?: boolean;
  noDeps?: boolean;
}

export interface PyodideMicropipMockLike {
  install: (specs: string[], options?: PythonInstallPackagesOptions) => Promise<void>;
  list: () => PythonPackageInfo[];
  freeze: () => string;
  show: (name: string) => PythonPackageInfo | null;
  uninstall: (packages: string[]) => Promise<string[]>;
}

export interface PyodideInstanceLike {
  FS: PyodideFsLike;
  runPythonAsync: (code: string) => Promise<unknown>;
  loadPackage?: (pkg: string | string[]) => Promise<unknown>;
  setStdout?: (options: {
    batched?: (msg: string) => void;
    write?: (buf: Uint8Array) => number;
  }) => void;
  setStderr?: (options: {
    batched?: (msg: string) => void;
    write?: (buf: Uint8Array) => number;
  }) => void;
  setStdin?: (options: { stdin: () => number | null }) => void;
  setInterruptBuffer?: (buffer: Uint8Array | Int32Array) => void;
  globals?: {
    get?: (name: string) => unknown;
    set?: (name: string, value: unknown) => void;
    delete?: (name: string) => void;
  };
  lockfile_packages?: Record<string, unknown>;
  _api?: { lockfile_packages?: Record<string, unknown> };
  _mockMicropip?: PyodideMicropipMockLike;
}

export const PYTHON_MAX_FIGURES_PER_RUN = 20;
export const PYTHON_MAX_FIGURE_BYTES = 8 * 1024 * 1024;

export interface PythonFigureItem {
  index: number;
  mimeType: 'image/png';
  data: Uint8Array;
  width?: number;
  height?: number;
  title?: string;
}

export interface PythonSwStdinRequest {
  reqId: string;
  prompt: string;
  stdoutSeq: number;
}

export interface PythonSwStdinReply {
  status: 'ok' | 'eof' | 'interrupt' | 'error';
  value?: string;
  error?: string;
}

export interface PythonSwStdinBridge {
  isReady: () => boolean;
  getEndpoint: () => { url: string; token: string } | null;
  setHandler: (fn: ((req: PythonSwStdinRequest) => Promise<PythonSwStdinReply>) | null) => void;
}

export interface PythonExecuteRequest {
  entry?: string;
  source?: string;
  vfs?: PythonVfsLike;
  cwd?: string;
  repl?: boolean;
  stdin?: string;
  testFilter?: string | string[];
  signal?: AbortSignal;
  onStdout?: (msg: string) => void;
  onStderr?: (msg: string) => void;
  onFigure?: (figure: PythonFigureItem) => void;
  onRequestStdin?: (
    prompt: string
  ) => string | null | undefined | Promise<string | null | undefined>;
}

export interface PythonDiagnosticsStoreLike {
  clear?: (source?: string) => void;
  add?: (item: DiagnosticItem) => void;
  setMany?: (items: ReadonlyArray<DiagnosticItem>, clearSource?: string) => void;
  batch?: (fn: () => void) => void;
  setFileDiagnostics?: (file: string, source: string, items: DiagnosticItem[]) => void;
}

export interface PythonMonacoModelLike extends MonacoTextModelLike {
  uri?: MonacoUriLike;
}

export interface PythonMonacoNamespaceLike extends Omit<
  MonacoNamespaceLike,
  'languages' | 'editor'
> {
  MarkerSeverity: {
    Error: number;
    Warning: number;
    Info?: number;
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
          model: PythonMonacoModelLike,
          position: MonacoPositionLike
        ) => { suggestions: Array<Record<string, unknown>> };
      }
    ) => unknown;
    registerHoverProvider: (
      lang: string,
      provider: {
        provideHover: (
          model: PythonMonacoModelLike,
          position: MonacoPositionLike
        ) => { range: MonacoRangeLike; contents: Array<{ value: string }> } | null;
      }
    ) => unknown;
    registerSignatureHelpProvider?: (
      lang: string,
      provider: {
        signatureHelpTriggerCharacters?: string[];
        provideSignatureHelp: (
          model: PythonMonacoModelLike,
          position: MonacoPositionLike
        ) => {
          value: {
            signatures: Array<{
              label: string;
              documentation: string;
              parameters: Array<{ label: string }>;
            }>;
            activeSignature: number;
            activeParameter: number;
          };
          dispose: () => void;
        } | null;
      }
    ) => unknown;
    registerDefinitionProvider?: (
      lang: string,
      provider: {
        provideDefinition: (
          model: PythonMonacoModelLike,
          position: MonacoPositionLike
        ) => { uri: MonacoUriLike | undefined; range: MonacoRangeLike } | null;
      }
    ) => unknown;
  };
}

export type PythonCompilerFn = (req: PythonExecuteRequest) => Promise<PythonCompileResult>;

/** The slice of `CodeLabWorkbench` touched by the Python extension. */
export interface PythonWorkbenchHost {
  pythonToolchain?: PythonToolchainManager;
  pythonCompiler?: PythonCompilerFn;
  pythonOptions?: ExtendedPythonExtensionOptions;
  shell?: {
    options?: {
      pythonCompiler?: PythonCompilerFn;
      pythonToolchain?: PythonToolchainManager;
      [key: string]: unknown;
    };
  } | null;
  files?: Record<string, string>;
  _monacoReadyHooks?: Array<(monaco: PythonMonacoNamespaceLike) => void>;
  enabledLanguages?: Set<string>;
  pyFiles?: Record<string, string>;
  guidedConfig?: {
    pyFiles?: Record<string, string>;
    pyStarterFiles?: Record<string, string>;
    pySolutionFiles?: Record<string, string>;
    [key: string]: unknown;
  };
  vfs?: PythonSeedableVfsLike;
  hasMultipleLanguages?: boolean;
  _diagnosticsStore?: PythonDiagnosticsStoreLike | null;
  _pyLintHandler?: (file: string, code: string) => void;
  models?: Map<string, unknown>;
  activeFile?: string;
  editor?: { getModel: () => unknown } | null;
  _appendTerminalOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  _handleToolchainProgress?: (label: string, progress: PythonToolchainProgress) => void;
  _setRuntimeStatus?: (state: string, message: string) => void;
  setLanguage?: (lang: string) => unknown;
  _refreshToolbarAndTabs?: () => unknown;
  _renderShell?: () => unknown;
  _bindEvents?: () => unknown;
  _renderFileLists?: () => unknown;
  _getSwStdinBridge?: () => PythonSwStdinBridge | null;
  container?: unknown;
}

export interface PythonPlugin {
  (
    workbench: PythonWorkbenchHost | null,
    runOptions?: ExtendedPythonExtensionOptions
  ): PythonWorkbenchHost | PythonToolchainManager;
  extensionName: 'python';
  languageId: 'py';
  install: PythonPlugin;
}

interface PythonGlobalScope {
  loadPyodide?: (options: { indexURL: string }) => Promise<PyodideInstanceLike>;
  __codelabPythonCompiler?: PythonCompilerFn;
  __codelabPythonToolchain?: PythonToolchainManager;
  monaco?: PythonMonacoNamespaceLike;
}

export const DEFAULT_PYTHON_CDN_BASE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/';

export const PYTHON_TOOLCHAIN_PRESETS = {
  latest: 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/',
  v0_26: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/'
};

/**
 * Built-in Python modules seeded into `/usr/lib/python` inside the VirtualFS.
 */
export const BUILTIN_PYTHON_MODULES: Record<string, string> = {
  '/usr/lib/python/codelab_dsa.py': `# CodeLab <codelab_dsa.py> - Data Structures & Algorithms Utilities
from typing import Optional, List, Any

class ListNode:
    def __init__(self, val: int = 0, next: Optional['ListNode'] = None):
        self.val = val
        self.next = next

    def __repr__(self):
        vals = []
        curr = self
        while curr and len(vals) < 50:
            vals.append(str(curr.val))
            curr = curr.next
        if curr:
            vals.append("...")
        return "[" + " -> ".join(vals) + "]"

class TreeNode:
    def __init__(self, val: int = 0, left: Optional['TreeNode'] = None, right: Optional['TreeNode'] = None):
        self.val = val
        self.left = left
        self.right = right

    def __repr__(self):
        return f"TreeNode({self.val})"

def build_linked_list(vals: List[int]) -> Optional[ListNode]:
    if not vals:
        return None
    dummy = ListNode(0)
    tail = dummy
    for v in vals:
        tail.next = ListNode(v)
        tail = tail.next
    return dummy.next

def linked_list_to_list(head: Optional[ListNode]) -> List[int]:
    out = []
    curr = head
    while curr is not None:
        out.append(curr.val)
        curr = curr.next
    return out

def build_binary_tree(vals: List[Optional[int]]) -> Optional[TreeNode]:
    if not vals or vals[0] is None:
        return None
    root = TreeNode(vals[0])
    queue = [root]
    i = 1
    while queue and i < len(vals):
        curr = queue.pop(0)
        if i < len(vals) and vals[i] is not None:
            curr.left = TreeNode(vals[i])
            queue.append(curr.left)
        i += 1
        if i < len(vals) and vals[i] is not None:
            curr.right = TreeNode(vals[i])
            queue.append(curr.right)
        i += 1
    return root

def binary_tree_to_list(root: Optional[TreeNode]) -> List[Optional[int]]:
    if not root:
        return []
    out = []
    queue = [root]
    while queue:
        curr = queue.pop(0)
        if curr is not None:
            out.append(curr.val)
            queue.append(curr.left)
            queue.append(curr.right)
        else:
            out.append(None)
    while out and out[-1] is None:
        out.pop()
    return out

import heapq

class MinHeap:
    def __init__(self, items: Optional[List[Any]] = None):
        self._data = list(items) if items else []
        heapq.heapify(self._data)

    def push(self, val: Any):
        heapq.heappush(self._data, val)

    def pop(self) -> Any:
        return heapq.heappop(self._data)

    def peek(self) -> Optional[Any]:
        return self._data[0] if self._data else None

    def __len__(self) -> int:
        return len(self._data)

class MaxHeap:
    def __init__(self, items: Optional[List[Any]] = None):
        self._data = [-x for x in items] if items else []
        heapq.heapify(self._data)

    def push(self, val: Any):
        heapq.heappush(self._data, -val)

    def pop(self) -> Any:
        return -heapq.heappop(self._data)

    def peek(self) -> Optional[Any]:
        return -self._data[0] if self._data else None

    def __len__(self) -> int:
        return len(self._data)
`,

  '/usr/lib/python/codelab_test.py': `# CodeLab <codelab_test.py> - Structured Test Harness
import json
import time
import sys
import traceback
from typing import Any, Callable

_SUITE_NAME = "Default Test Suite"
_PASSED_COUNT = 0
_FAILED_COUNT = 0
_TOTAL_COUNT = 0
_TEST_FILTER = None

def _set_test_filter(flt) -> None:
    global _TEST_FILTER
    if flt is None:
        _TEST_FILTER = None
    elif isinstance(flt, str):
        tokens = [flt.strip().lower()] if flt.strip() else []
        _TEST_FILTER = tokens or None
    elif isinstance(flt, (list, tuple, set)):
        tokens = [str(x).strip().lower() for x in flt if str(x).strip()]
        _TEST_FILTER = tokens or None
    else:
        _TEST_FILTER = None

def _matches_test_filter(name: str) -> bool:
    if not _TEST_FILTER:
        return True
    candidate = f"{_SUITE_NAME} > {name}".lower() if _SUITE_NAME else str(name).lower()
    low_name = str(name).lower()
    return any(tok in low_name or tok in candidate for tok in _TEST_FILTER)

def DESCRIBE(name: str):
    global _SUITE_NAME
    _SUITE_NAME = str(name)

def TEST(name: str, fn: Callable[[], Any]):
    global _PASSED_COUNT, _FAILED_COUNT, _TOTAL_COUNT
    if not _matches_test_filter(name):
        return
    _TOTAL_COUNT += 1
    start = time.perf_counter()
    err_obj = None
    passed = False
    try:
        fn()
        passed = True
        _PASSED_COUNT += 1
    except AssertionError as e:
        _FAILED_COUNT += 1
        msg = str(e) or "Assertion failed"
        err_obj = {"name": "AssertionError", "message": msg, "stack": traceback.format_exc()}
    except Exception as e:
        _FAILED_COUNT += 1
        err_obj = {"name": type(e).__name__, "message": str(e), "stack": traceback.format_exc()}
    finally:
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        event = {
            "name": name,
            "passed": passed,
            "durationMs": duration_ms,
            "error": err_obj
        }
        print(f"__CODELAB_TEST__:{json.dumps(event)}", flush=True)

def ASSERT_TRUE(condition: bool, msg: str = "Expected condition to be True"):
    if not bool(condition):
        raise AssertionError(msg)

def ASSERT_FALSE(condition: bool, msg: str = "Expected condition to be False"):
    if bool(condition):
        raise AssertionError(msg)

def ASSERT_EQ(actual: Any, expected: Any, msg: str = None):
    if actual != expected:
        err = msg or f"Assertion failed: expected {expected!r}, got {actual!r}"
        raise AssertionError(err)

def ASSERT_NE(actual: Any, expected: Any, msg: str = None):
    if actual == expected:
        err = msg or f"Assertion failed: expected value not equal to {expected!r}"
        raise AssertionError(err)

def CODELAB_TEST_EXIT_CODE() -> int:
    return 0 if _FAILED_COUNT == 0 else 1

def _reset_codelab_test() -> None:
    global _SUITE_NAME, _PASSED_COUNT, _FAILED_COUNT, _TOTAL_COUNT, _TEST_FILTER
    _SUITE_NAME = "Default Test Suite"
    _PASSED_COUNT = 0
    _FAILED_COUNT = 0
    _TOTAL_COUNT = 0
    _TEST_FILTER = None

from contextlib import contextmanager

@contextmanager
def describe(name: str):
    DESCRIBE(name)
    yield

@contextmanager
def it(name: str):
    global _TOTAL_COUNT, _PASSED_COUNT, _FAILED_COUNT
    _TOTAL_COUNT += 1
    start = time.perf_counter()
    passed = False
    err_obj = None
    try:
        yield
        passed = True
        _PASSED_COUNT += 1
    except AssertionError as e:
        _FAILED_COUNT += 1
        err_obj = {"name": "AssertionError", "message": str(e) or "Assertion failed", "stack": traceback.format_exc()}
    except Exception as e:
        _FAILED_COUNT += 1
        err_obj = {"name": type(e).__name__, "message": str(e), "stack": traceback.format_exc()}
    finally:
        duration_ms = round((time.perf_counter() - start) * 1000, 2)
        event = {"name": name, "passed": passed, "durationMs": duration_ms, "error": err_obj}
        print(f"__CODELAB_TEST__:{json.dumps(event)}", flush=True)

test = it
assert_equal = ASSERT_EQ
assert_true = ASSERT_TRUE
assert_false = ASSERT_FALSE
`
};

export const CODELAB_PYTHON_LIBS = BUILTIN_PYTHON_MODULES;

export interface ExtendedPythonExtensionOptions extends PythonExtensionOptions {
  headlessMock?: boolean;
  [key: string]: unknown;
}

export interface PythonVfsChanges {
  createdDirs: string[];
  modifiedFiles: Record<string, Uint8Array>;
  deletedFiles: string[];
}

export interface PythonCompileResult {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  peakMemoryBytes: number;
  durationMs: number;
  testResults?: TestResultItem[];
  vfsChanges?: PythonVfsChanges;
  figures?: PythonFigureItem[];
}

export interface PythonSymbolDoc {
  label: string;
  kind?: string;
  detail: string;
  documentation: string;
  insertText?: string;
  module?: string;
  complexity?: string;
}

export const PYTHON_COMPLETIONS_AND_HOVERS: Record<string, PythonSymbolDoc> = {
  'collections.deque': {
    label: 'collections.deque',
    detail: 'class collections.deque([iterable[, maxlen]])',
    documentation:
      'Double-ended queue with $O(1)$ appends and pops from either end.\n\n- Module: `collections`\n- append/pop/appendleft/popleft: $O(1)$',
    insertText: 'from collections import deque\n${1:dq} = deque()',
    module: 'collections',
    complexity: 'O(1) end operations'
  },
  'collections.defaultdict': {
    label: 'collections.defaultdict',
    detail: 'class collections.defaultdict(default_factory=None, /[, ...])',
    documentation:
      'Dict subclass that calls a factory function to supply missing values.\n\n- Module: `collections`',
    insertText: 'from collections import defaultdict\n${1:d} = defaultdict(${2:list})',
    module: 'collections',
    complexity: 'O(1) average lookup'
  },
  'collections.Counter': {
    label: 'collections.Counter',
    detail: 'class collections.Counter([iterable-or-mapping])',
    documentation: 'Dict subclass for counting hashable items.\n\n- Module: `collections`',
    insertText: 'from collections import Counter\n${1:counts} = Counter(${2:items})',
    module: 'collections',
    complexity: 'O(N) initialization'
  },
  'heapq.heappush': {
    label: 'heapq.heappush',
    detail: 'heapq.heappush(heap, item)',
    documentation:
      'Pushes item onto heap, maintaining the min-heap invariant.\n\n- Module: `heapq`\n- Complexity: $O(\\log N)$',
    insertText: 'heapq.heappush(${1:heap}, ${2:item})',
    module: 'heapq',
    complexity: 'O(log N)'
  },
  'heapq.heappop': {
    label: 'heapq.heappop',
    detail: 'heapq.heappop(heap)',
    documentation:
      'Pops and returns the smallest item from heap, maintaining invariant.\n\n- Module: `heapq`\n- Complexity: $O(\\log N)$',
    insertText: 'heapq.heappop(${1:heap})',
    module: 'heapq',
    complexity: 'O(log N)'
  },
  'bisect.bisect_left': {
    label: 'bisect.bisect_left',
    detail: 'bisect.bisect_left(a, x, lo=0, hi=len(a))',
    documentation:
      'Locates the insertion point for x in a to maintain sorted order (leftmost index).\n\n- Module: `bisect`\n- Complexity: $O(\\log N)$',
    insertText: 'bisect.bisect_left(${1:a}, ${2:x})',
    module: 'bisect',
    complexity: 'O(log N)'
  },
  'functools.lru_cache': {
    label: 'functools.lru_cache',
    detail: '@functools.lru_cache(maxsize=128, typed=False)',
    documentation:
      'Decorator to wrap a function with a memoizing callable that saves up to maxsize results.\n\n- Module: `functools`',
    insertText: '@lru_cache(maxsize=None)\ndef ${1:fn}(${2:args}):\n    pass',
    module: 'functools',
    complexity: 'O(1) cached lookup'
  },
  'codelab_dsa.ListNode': {
    label: 'ListNode',
    detail: 'class ListNode(val=0, next=None)',
    documentation: 'LeetCode / DSA standard singly-linked list node.\n\n- Module: `codelab_dsa`',
    insertText: 'ListNode(${1:val})',
    module: 'codelab_dsa',
    complexity: 'O(1)'
  },
  'codelab_dsa.TreeNode': {
    label: 'TreeNode',
    detail: 'class TreeNode(val=0, left=None, right=None)',
    documentation: 'LeetCode / DSA standard binary tree node.\n\n- Module: `codelab_dsa`',
    insertText: 'TreeNode(${1:val})',
    module: 'codelab_dsa',
    complexity: 'O(1)'
  },
  'codelab_dsa.build_linked_list': {
    label: 'build_linked_list',
    detail: 'build_linked_list(vals: list[int]) -> Optional[ListNode]',
    documentation:
      'Builds a singly-linked list from a Python list of integers.\n\n- Module: `codelab_dsa`\n- Complexity: $O(N)$',
    insertText: 'build_linked_list([${1:1, 2, 3}])',
    module: 'codelab_dsa',
    complexity: 'O(N)'
  },
  'codelab_dsa.linked_list_to_list': {
    label: 'linked_list_to_list',
    detail: 'linked_list_to_list(head: Optional[ListNode]) -> list[int]',
    documentation:
      'Traverses a linked list and collects values into a Python list.\n\n- Module: `codelab_dsa`\n- Complexity: $O(N)$',
    insertText: 'linked_list_to_list(${1:head})',
    module: 'codelab_dsa',
    complexity: 'O(N)'
  },
  'codelab_dsa.build_binary_tree': {
    label: 'build_binary_tree',
    detail: 'build_binary_tree(vals: list[Optional[int]]) -> Optional[TreeNode]',
    documentation:
      'Constructs a binary tree level-by-level from a list containing None for null nodes.\n\n- Module: `codelab_dsa`\n- Complexity: $O(N)$',
    insertText: 'build_binary_tree([${1:1, 2, 3}])',
    module: 'codelab_dsa',
    complexity: 'O(N)'
  },
  'codelab_test.DESCRIBE': {
    label: 'DESCRIBE',
    detail: 'DESCRIBE(name: str)',
    documentation:
      'Defines the active test suite description in CodeLab test harness.\n\n- Module: `codelab_test`',
    insertText: 'DESCRIBE("${1:Suite Name}")\n',
    module: 'codelab_test',
    complexity: 'Test Suite Header'
  },
  'codelab_test.TEST': {
    label: 'TEST',
    detail: 'TEST(name: str, fn: Callable)',
    documentation:
      'Runs a single test case; emits structured __CODELAB_TEST__ telemetry.\n\n- Module: `codelab_test`',
    insertText:
      'def test_${1:case}():\n    ASSERT_EQ(${2:actual}, ${3:expected})\n\nTEST("${4:description}", test_${1:case})',
    module: 'codelab_test',
    complexity: 'Test Case Runner'
  },
  'codelab_test.ASSERT_EQ': {
    label: 'ASSERT_EQ',
    detail: 'ASSERT_EQ(actual, expected, msg=None)',
    documentation:
      'Asserts that actual == expected; logs failure message if not.\n\n- Module: `codelab_test`',
    insertText: 'ASSERT_EQ(${1:actual}, ${2:expected})',
    module: 'codelab_test',
    complexity: 'Assertion'
  },
  'codelab_test.ASSERT_TRUE': {
    label: 'ASSERT_TRUE',
    detail: 'ASSERT_TRUE(condition, msg=None)',
    documentation: 'Asserts condition is True.\n\n- Module: `codelab_test`',
    insertText: 'ASSERT_TRUE(${1:condition})',
    module: 'codelab_test',
    complexity: 'Assertion'
  },
  'codelab_test.ASSERT_FALSE': {
    label: 'ASSERT_FALSE',
    detail: 'ASSERT_FALSE(condition, msg=None)',
    documentation: 'Asserts condition is False.\n\n- Module: `codelab_test`',
    insertText: 'ASSERT_FALSE(${1:condition})',
    module: 'codelab_test',
    complexity: 'Assertion'
  },
  'codelab_test.CODELAB_TEST_EXIT_CODE': {
    label: 'CODELAB_TEST_EXIT_CODE',
    detail: 'CODELAB_TEST_EXIT_CODE() -> int',
    documentation: 'Returns 0 if all tests passed, 1 if any failed.\n\n- Module: `codelab_test`',
    insertText: 'sys.exit(CODELAB_TEST_EXIT_CODE())',
    module: 'codelab_test',
    complexity: 'Exit Code'
  }
};

const PYTHON_SOURCE_FILE_RE = /\.py$/i;

function lookupPythonBuiltin(
  word: string,
  builtins: Record<
    string,
    { label: string; detail: string; documentation: string }
  > = PYTHON_COMPLETIONS_AND_HOVERS
) {
  for (const k of Object.keys(builtins)) {
    if (k === word || k.endsWith('.' + word)) return builtins[k];
  }
  return null;
}

export interface PythonWorkspaceSymbol {
  name: string;
  kind: 'function' | 'class' | 'method' | 'module';
  detail: string;
  doc: string;
  params: string[];
  file: string;
  line: number;
  col: number;
}

function extractPythonFileSymbols(src: string, filePath: string): PythonWorkspaceSymbol[] {
  const defs: PythonWorkspaceSymbol[] = [];
  const modName = filePath.replace(/\.py$/i, '').replace(/\//g, '.');
  defs.push({
    name: modName.split('.').pop() || modName,
    kind: 'module',
    detail: `module ${modName}`,
    doc: `Workspace Python module \`${filePath}\``,
    params: [],
    file: filePath,
    line: 1,
    col: 1
  });

  const lines = String(src || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fnMatch = line.match(
      /^(\s*)(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)(?:\s*->\s*([^:]+))?\s*:/
    );
    if (fnMatch) {
      const indent = fnMatch[1].length;
      const name = fnMatch[2];
      const rawParams = fnMatch[3].trim();
      const ret = fnMatch[4] ? ` -> ${fnMatch[4].trim()}` : '';
      const params = rawParams
        ? rawParams
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p && p !== 'self' && p !== 'cls')
        : [];
      // Check optional docstring on following line
      const nextTrim = (lines[i + 1] || '').trim();
      const docMatch = nextTrim.match(/^(?:"""|''')([\s\S]*?)(?:"""|''')?$/);
      defs.push({
        name,
        kind: indent > 0 ? 'method' : 'function',
        detail: `def ${name}(${rawParams})${ret}`,
        doc: docMatch && docMatch[1] ? docMatch[1].trim() : `Defined in \`${filePath}:${i + 1}\``,
        params,
        file: filePath,
        line: i + 1,
        col: line.indexOf(name) + 1
      });
      continue;
    }
    const clsMatch = line.match(/^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\(([^)]*)\))?\s*:/);
    if (clsMatch) {
      const name = clsMatch[1];
      const bases = clsMatch[2] ? `(${clsMatch[2].trim()})` : '';
      defs.push({
        name,
        kind: 'class',
        detail: `class ${name}${bases}`,
        doc: `Class defined in \`${filePath}:${i + 1}\``,
        params: [],
        file: filePath,
        line: i + 1,
        col: line.indexOf(name) + 1
      });
    }
  }
  return defs;
}

/**
 * Registers Monaco Python completion, hover, signature help, definition, and symbol providers.
 */
export function registerMonacoPythonLanguageService(
  monacoInstance: PythonMonacoNamespaceLike | null | undefined,
  getWorkspaceFiles?: () => Record<string, string>
): boolean {
  return registerMonacoLanguageService(
    monacoInstance,
    {
      languageId: 'python',
      displayName: 'Python',
      defaultFilename: 'main.py',
      triggerCharacters: ['.'],
      builtins: PYTHON_COMPLETIONS_AND_HOVERS,
      filePattern: PYTHON_SOURCE_FILE_RE,
      extractFileSymbols: extractPythonFileSymbols,
      resolveWorkspaceSymbolKind: (kind, CIK) =>
        kind === 'class'
          ? (CIK.Class ?? 5)
          : kind === 'module'
            ? (CIK.Module ?? 8)
            : (CIK.Function ?? 1),
      filterWorkspaceSymbol: (sym) => sym.kind !== 'module',
      provideMemberCompletions({ fullSource, linePrefix, range, CIK, CITR }) {
        // `self.` attribute & method completion inside classes
        if (!/self\.[A-Za-z0-9_]*$/.test(linePrefix)) return null;
        const members = new Map<string, { kind: number; detail: string }>();
        const attrRe = /\bself\.([A-Za-z_][A-Za-z0-9_]*)\s*=/g;
        let m: RegExpExecArray | null;
        while ((m = attrRe.exec(fullSource)) !== null) {
          members.set(m[1], { kind: CIK.Field ?? 4, detail: 'instance attribute' });
        }
        const methodRe = /^\s+def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*self\b([^)]*)\)/gm;
        while ((m = methodRe.exec(fullSource)) !== null) {
          if (!m[1].startsWith('__')) {
            members.set(m[1], {
              kind: CIK.Method ?? 0,
              detail: `method(${m[2].replace(/^\s*,\s*/, '').trim()})`
            });
          }
        }
        return Array.from(members.entries()).map(([name, info]) => ({
          label: name,
          kind: info.kind,
          detail: info.detail,
          insertText: info.kind === (CIK.Method ?? 0) ? `${name}($0)` : name,
          insertTextRules: CITR.InsertAsSnippet,
          range
        }));
      },
      lookupBuiltinHover: lookupPythonBuiltin,
      signatureHelpProvider: {
        signatureHelpTriggerCharacters: ['(', ','],
        provideSignatureHelp(
          model: PythonMonacoModelLike,
          position: MonacoPositionLike,
          getWorkspaceSymbols
        ) {
          const linePrefix = String(model.getLineContent?.(position.lineNumber) || '').slice(
            0,
            position.column - 1
          );
          const callMatch = linePrefix.match(/([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()]*)$/);
          if (!callMatch) return null;
          const fnName = callMatch[1];
          const activeParam = (callMatch[2].match(/,/g) || []).length;

          const makeSig = (label: string, documentation: string, params: string[]) => ({
            value: {
              signatures: [{ label, documentation, parameters: params.map((p) => ({ label: p })) }],
              activeSignature: 0,
              activeParameter: Math.min(activeParam, Math.max(0, params.length - 1))
            },
            dispose() {}
          });

          const builtinDoc = lookupPythonBuiltin(fnName);
          if (builtinDoc) {
            const inner = builtinDoc.detail.match(/\(([^)]*)\)/)?.[1] || '';
            return makeSig(
              builtinDoc.detail,
              builtinDoc.documentation,
              inner ? inner.split(',').map((p) => p.trim()) : []
            );
          }

          if (!getWorkspaceSymbols) return null;
          const snapshot = getWorkspaceSymbols(model.getValue?.() || '', model.uri?.path);
          const indexed = snapshot.byName.get(fnName);
          const wsFn =
            indexed && (indexed.kind === 'function' || indexed.kind === 'method')
              ? indexed
              : indexed
                ? snapshot.symbols.find(
                    (d) => d.name === fnName && (d.kind === 'function' || d.kind === 'method')
                  )
                : undefined;
          return wsFn ? makeSig(wsFn.detail, wsFn.doc, wsFn.params) : null;
        }
      }
    },
    getWorkspaceFiles
  );
}

/**
 * Tier-1 instant Python static AST and syntax checker.
 */
export function analyzePythonSource(source: string, filename = 'main.py'): DiagnosticItem[] {
  const diagnostics: PythonDiagnosticItem[] = [];
  if (!source || typeof source !== 'string') return diagnostics;

  const lines = source.split('\n');

  // 1. Bracket stack matching
  const stack: Array<{ char: string; line: number; col: number }> = [];
  const matching: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let expectIndentAfterLine = 0;
  let expectIndentMin = 0;
  let inTripleQuote: string | null = null;

  for (let l = 0; l < lines.length; l++) {
    const line = lines[l];
    const lineNum = l + 1;
    let inStr = false;
    let strChar = '';

    if (inTripleQuote) {
      const closeIdx = line.indexOf(inTripleQuote);
      if (closeIdx === -1) {
        continue;
      }
      inTripleQuote = null;
      // Continue scanning after closing triple quote on this line if needed
      const rest = line.slice(closeIdx + 3).trim();
      if (!rest || rest.startsWith('#')) continue;
    }

    // Check mixed tab and space indentation
    const indentMatch = line.match(/^([ \t]+)/);
    const indentLen = indentMatch ? indentMatch[1].length : 0;
    if (indentMatch) {
      const indent = indentMatch[1];
      if (indent.includes('\t') && indent.includes(' ')) {
        diagnostics.push({
          id: `py-tab-space-mix-${lineNum}`,
          file: filename,
          line: lineNum,
          startLineNumber: lineNum,
          col: 1,
          startColumn: 1,
          severity: 'warning',
          message: 'Inconsistent use of tabs and spaces in indentation.',
          source: 'python-linter'
        });
      }
    }

    const trimmed = line.trim();

    // Check expected indentation after ':'
    if (expectIndentAfterLine > 0 && trimmed && !trimmed.startsWith('#')) {
      if (indentLen <= expectIndentMin) {
        diagnostics.push({
          id: `py-indent-error-${lineNum}`,
          file: filename,
          line: lineNum,
          startLineNumber: lineNum,
          col: 1,
          startColumn: 1,
          severity: 'error',
          message: `IndentationError: expected an indented block after statement on line ${expectIndentAfterLine}.`,
          source: 'python-linter'
        });
      }
      expectIndentAfterLine = 0;
    }

    const stackDepthAtLineStart = stack.length;
    let commentCol = -1;

    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (!inStr && ch === '#') {
        commentCol = c;
        break; // Comment
      }

      if (!inStr && (line.slice(c, c + 3) === '"""' || line.slice(c, c + 3) === "'''")) {
        const delim = line.slice(c, c + 3);
        const endSameLine = line.indexOf(delim, c + 3);
        if (endSameLine !== -1) {
          c = endSameLine + 2;
          continue;
        }
        inTripleQuote = delim;
        break;
      }

      if (ch === '"' || ch === "'") {
        if (!inStr) {
          inStr = true;
          strChar = ch;
        } else if (strChar === ch && (c === 0 || line[c - 1] !== '\\')) {
          inStr = false;
        }
        continue;
      }

      if (inStr) continue;

      if (ch === '(' || ch === '[' || ch === '{') {
        stack.push({ char: ch, line: lineNum, col: c + 1 });
      } else if (ch === ')' || ch === ']' || ch === '}') {
        const expected = matching[ch];
        const last = stack.pop();
        if (!last) {
          diagnostics.push({
            id: `py-bracket-unmatched-${lineNum}-${c + 1}`,
            file: filename,
            line: lineNum,
            startLineNumber: lineNum,
            col: c + 1,
            startColumn: c + 1,
            severity: 'error',
            message: `Unmatched closing bracket '${ch}'.`,
            source: 'python-linter'
          });
        } else if (last.char !== expected) {
          diagnostics.push({
            id: `py-bracket-mismatch-${lineNum}-${c + 1}`,
            file: filename,
            line: lineNum,
            startLineNumber: lineNum,
            col: c + 1,
            startColumn: c + 1,
            severity: 'error',
            message: `Mismatched bracket: expected closing for '${last.char}' from line ${last.line}, found '${ch}'.`,
            source: 'python-linter'
          });
        }
      }
    }

    if (inStr && !inTripleQuote && !line.endsWith('\\')) {
      diagnostics.push({
        id: `py-eol-string-${lineNum}`,
        file: filename,
        line: lineNum,
        startLineNumber: lineNum,
        col: line.length,
        startColumn: line.length,
        severity: 'error',
        message: 'SyntaxError: EOL while scanning string literal.',
        source: 'python-linter'
      });
    }

    // Strip inline comment before checking compound statement header `:`
    const codeOnlyTrimmed = (commentCol >= 0 ? line.slice(0, commentCol) : line).trim();

    // Check missing colon or setup expected indentation only when brackets are balanced
    if (
      !inTripleQuote &&
      stack.length === 0 &&
      stackDepthAtLineStart === 0 &&
      !codeOnlyTrimmed.endsWith('\\') &&
      /^(?:(?:async\s+)?def\b|class\b|if\b|elif\b|else\b|for\b|while\b|try\b|finally\b|except\b|(?:async\s+)?with\b)/.test(
        codeOnlyTrimmed
      )
    ) {
      if (!codeOnlyTrimmed.endsWith(':')) {
        // Allow single-line suites e.g. `if x: return 1`
        if (!/:/.test(codeOnlyTrimmed)) {
          diagnostics.push({
            id: `py-missing-colon-${lineNum}`,
            file: filename,
            line: lineNum,
            startLineNumber: lineNum,
            col: line.length,
            startColumn: line.length,
            severity: 'error',
            message: `SyntaxError: expected ':' at end of line.`,
            source: 'python-linter'
          });
        }
      } else {
        expectIndentAfterLine = lineNum;
        expectIndentMin = indentLen;
      }
    } else if (
      !inTripleQuote &&
      stack.length === 0 &&
      stackDepthAtLineStart > 0 &&
      codeOnlyTrimmed.endsWith(':')
    ) {
      // End of multiline `def foo(\n  a: int\n) -> int:`
      let headerLine = l - 1;
      while (headerLine > 0 && !lines[headerLine].trim()) headerLine--;
      const baseIndent = (lines[headerLine]?.match(/^([ \t]+)/)?.[1] || '').length;
      expectIndentAfterLine = lineNum;
      expectIndentMin = Math.min(indentLen, baseIndent);
    }
  }

  for (const unclosed of stack) {
    diagnostics.push({
      id: `py-unclosed-bracket-${unclosed.line}-${unclosed.col}`,
      file: filename,
      line: unclosed.line,
      startLineNumber: unclosed.line,
      col: unclosed.col,
      startColumn: unclosed.col,
      severity: 'error',
      message: `SyntaxError: closing parenthesis does not match or unclosed bracket '${unclosed.char}' opened on line ${unclosed.line}.`,
      source: 'python-linter'
    });
  }

  return diagnostics;
}

/**
 * Parses Python tracebacks and SyntaxErrors from stderr and pushes into DiagnosticsStore & Monaco markers.
 */
export function applyPythonTracebackDiagnostics(
  stderrText: string,
  diagnosticsStore?: PythonDiagnosticsStoreLike | null,
  monacoInstance?: PythonMonacoNamespaceLike | null,
  activeModel?: unknown
): DiagnosticItem[] {
  const diagnostics: PythonDiagnosticItem[] = [];
  if (!stderrText || typeof stderrText !== 'string') return diagnostics;

  // Regex matching Python File ".../workspace/<file>.py", line <N>
  const tbRegex =
    /File\s+["'](?:(?:\/workspace\/)?([^"']+))["'],\s+line\s+(\d+)(?:,\s+in\s+([A-Za-z0-9_<>]+))?/g;
  let lastFile = 'main.py';
  let lastLine = 1;
  let match: RegExpExecArray | null;

  while ((match = tbRegex.exec(stderrText)) !== null) {
    lastFile = match[1].replace(/^\/workspace\//, '');
    lastLine = parseInt(match[2], 10) || 1;
  }

  // Look for exception line e.g. "NameError: name 'foo' is not defined" or "SyntaxError: invalid syntax"
  const lines = stderrText.trim().split('\n');
  const errLine = lines[lines.length - 1] || 'Python Execution Error';

  if (errLine.includes('Error:') || errLine.includes('Exception:') || errLine.includes('Error')) {
    const item: PythonDiagnosticItem = {
      id: `python-error-${lastFile}-${lastLine}`,
      file: lastFile,
      line: lastLine,
      startLineNumber: lastLine,
      col: 1,
      startColumn: 1,
      severity: 'error',
      message: `[Python] ${errLine.trim()}`,
      source: 'python'
    };
    diagnostics.push(item);
  }

  if (diagnosticsStore) {
    if (typeof diagnosticsStore.setMany === 'function') {
      diagnosticsStore.setMany(diagnostics, 'python');
    } else {
      const applyFallback = () => {
        if (typeof diagnosticsStore.clear === 'function') {
          diagnosticsStore.clear('python');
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
      endColumn: 100,
      message: d.message,
      severity: monacoInstance.MarkerSeverity.Error
    }));
    monacoInstance.editor.setModelMarkers(activeModel, 'python', markers);
  }

  return diagnostics;
}

/**
 * Deterministic PEP 8 / 4-space indentation formatter.
 */
export function formatPythonSource(code: string): string {
  if (!code || typeof code !== 'string') return code;
  const lines = code.split('\n');
  const formatted: string[] = [];
  let indentLevel = 0;
  let emptyCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      emptyCount++;
      if (emptyCount <= 1 && formatted.length > 0) {
        formatted.push('');
      }
      continue;
    }
    emptyCount = 0;

    if (trimmed.startsWith('#')) {
      formatted.push('    '.repeat(indentLevel) + trimmed);
      continue;
    }

    // Dedent before checking line if it starts with dedent keywords
    if (/^(?:elif\b|else:|except\b|finally:)/.test(trimmed) && indentLevel > 0) {
      indentLevel--;
    }

    formatted.push('    '.repeat(indentLevel) + trimmed);

    if (trimmed.endsWith(':')) {
      indentLevel++;
    }
  }

  while (formatted.length > 0 && formatted[formatted.length - 1] === '') {
    formatted.pop();
  }
  return formatted.join('\n') + '\n';
}

export interface PythonToolchainRuntimeLike {
  readonly options: ExtendedPythonExtensionOptions;
  pyodide: PyodideInstanceLike | null;
  _loadingPromise: Promise<PyodideInstanceLike> | null;
  setSwStdinBridge(bridge: PythonSwStdinBridge | null): void;
  isLoaded(): boolean;
  interrupt(reason?: string): boolean;
  dispose(): void;
  preload(signal?: AbortSignal): Promise<PyodideInstanceLike>;
  ensureLoaded(signal?: AbortSignal): Promise<PyodideInstanceLike>;
  installPackages(
    packages: string | string[],
    options?: PythonInstallPackagesOptions
  ): Promise<{ ok: boolean; installed: string[]; failed: string[]; error?: string }>;
  listPackages(): Promise<{ ok: boolean; packages: PythonPackageInfo[]; error?: string }>;
  freezePackages(): Promise<{ ok: boolean; lines: string[]; error?: string }>;
  showPackage(name: string): Promise<{ ok: boolean; info?: PythonPackageInfo; error?: string }>;
  uninstallPackages(
    packages: string | string[]
  ): Promise<{ ok: boolean; uninstalled: string[]; error?: string }>;
  execute(req: PythonExecuteRequest): Promise<PythonCompileResult>;
}

export interface PythonRuntimeChunkModule {
  createPythonToolchainRuntime: (
    options: ExtendedPythonExtensionOptions,
    builtinModules: Record<string, string>
  ) => PythonToolchainRuntimeLike;
}

function isValidPythonRuntimeChunk(candidate: unknown): candidate is PythonRuntimeChunkModule {
  return Boolean(
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as Record<string, unknown>).createPythonToolchainRuntime === 'function'
  );
}

function unwrapPythonRuntimeModule(mod: unknown): PythonRuntimeChunkModule | null {
  if (isValidPythonRuntimeChunk(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isValidPythonRuntimeChunk(def)) return def;
  }
  return null;
}

async function loadPythonRuntimeInNode(): Promise<PythonRuntimeChunkModule | null> {
  const readLoaded = () => _pythonRuntimeLoader.getLoaded();
  return (
    (await loadNodeChunkAsync<PythonRuntimeChunkModule>(
      '../chunks/python-runtime.js',
      unwrapPythonRuntimeModule,
      readLoaded
    )) ||
    (await loadNodeChunkAsync<PythonRuntimeChunkModule>(
      'chunks/python-runtime.js',
      unwrapPythonRuntimeModule,
      readLoaded
    ))
  );
}

const _pythonRuntimeLoader = createLazyChunkLoader<PythonRuntimeChunkModule>({
  chunkFile: '../chunks/python-runtime.js',
  globalName: 'CodeLabPythonRuntime',
  globalOverrideKey: '__CODELAB_PYTHON_RUNTIME_URL__',
  dataAttr: 'data-codelab-python-runtime',
  scriptPattern: /\/extensions\/python(?:\.esm)?\.js(?:[?#]|$)/,
  defaultFallbackPath: '/dist/chunks/python-runtime.js',
  validate: isValidPythonRuntimeChunk,
  loadInNode: loadPythonRuntimeInNode
});

function createPythonAbortError(message = 'Python toolchain download cancelled'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function racePythonAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createPythonAbortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch((e) => {
        void e;
      });
      reject(createPythonAbortError());
    };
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

/**
 * Thin lazy-loading proxy for the Pyodide (CPython 3.12 WebAssembly) Toolchain Manager.
 * Defers downloading and instantiating `dist/chunks/python-runtime.js` until an async
 * execution or package management method is called.
 */
export class PythonToolchainManager {
  public readonly options: ExtendedPythonExtensionOptions;
  private _runtime: PythonToolchainRuntimeLike | null = null;
  private _runtimePromise: Promise<PythonToolchainRuntimeLike> | null = null;
  private _pendingPyodide: PyodideInstanceLike | null = null;
  private _swStdinBridge: PythonSwStdinBridge | null = null;

  constructor(options: ExtendedPythonExtensionOptions = {}) {
    const parsed = parsePythonOptions(options);
    this.options = {
      ...parsed,
      ...(typeof options.onProgress === 'function' ? { onProgress: options.onProgress } : {}),
      ...(options.headlessMock !== undefined ? { headlessMock: options.headlessMock } : {})
    };
  }

  public get pyodide(): PyodideInstanceLike | null {
    return this._runtime ? this._runtime.pyodide : this._pendingPyodide;
  }

  public set pyodide(value: PyodideInstanceLike | null) {
    this._pendingPyodide = value;
    if (this._runtime) {
      this._runtime.pyodide = value;
    }
  }

  public get _loadingPromise(): Promise<PyodideInstanceLike> | null {
    return this._runtime ? this._runtime._loadingPromise : null;
  }

  public isLoaded(): boolean {
    return this._runtime ? this._runtime.isLoaded() : this._pendingPyodide !== null;
  }

  public setSwStdinBridge(bridge: PythonSwStdinBridge | null): void {
    this._swStdinBridge = bridge;
    if (this._runtime) {
      this._runtime.setSwStdinBridge(bridge);
    }
  }

  public interrupt(reason = 'SIGINT: Interrupted by user (Ctrl+C)'): boolean {
    return this._runtime ? this._runtime.interrupt(reason) : false;
  }

  public dispose(): void {
    if (this._runtime) {
      this._runtime.dispose();
    }
    this._swStdinBridge = null;
    this._pendingPyodide = null;
  }

  private async _ensureRuntime(signal?: AbortSignal): Promise<PythonToolchainRuntimeLike> {
    if (signal && signal.aborted) {
      throw createPythonAbortError();
    }
    if (this._runtime) {
      return this._runtime;
    }
    if (!this._runtimePromise) {
      this._runtimePromise = (async () => {
        let mod = await _pythonRuntimeLoader.load();
        if (!mod && typeof process !== 'undefined' && process.versions && process.versions.node) {
          mod = await loadPythonRuntimeInNode();
          if (mod) _pythonRuntimeLoader.register(mod);
        }
        if (!mod) {
          throw new Error(
            'Failed to load Python execution runtime chunk (dist/chunks/python-runtime.js)'
          );
        }
        const rt = mod.createPythonToolchainRuntime(this.options, BUILTIN_PYTHON_MODULES);
        if (this._pendingPyodide) {
          rt.pyodide = this._pendingPyodide;
        }
        if (this._swStdinBridge) {
          rt.setSwStdinBridge(this._swStdinBridge);
        }
        this._runtime = rt;
        return rt;
      })().catch((err) => {
        this._runtimePromise = null;
        throw err;
      });
    }
    return racePythonAbort(this._runtimePromise, signal);
  }

  public async preload(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    const rt = await this._ensureRuntime(signal);
    return rt.preload(signal);
  }

  public async ensureLoaded(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    const rt = await this._ensureRuntime(signal);
    return rt.ensureLoaded(signal);
  }

  public async installPackages(
    packages: string | string[],
    options: PythonInstallPackagesOptions = {}
  ): Promise<{ ok: boolean; installed: string[]; failed: string[]; error?: string }> {
    const rt = await this._ensureRuntime();
    return rt.installPackages(packages, options);
  }

  public async listPackages(): Promise<{
    ok: boolean;
    packages: PythonPackageInfo[];
    error?: string;
  }> {
    const rt = await this._ensureRuntime();
    return rt.listPackages();
  }

  public async freezePackages(): Promise<{ ok: boolean; lines: string[]; error?: string }> {
    const rt = await this._ensureRuntime();
    return rt.freezePackages();
  }

  public async showPackage(
    name: string
  ): Promise<{ ok: boolean; info?: PythonPackageInfo; error?: string }> {
    const rt = await this._ensureRuntime();
    return rt.showPackage(name);
  }

  public async uninstallPackages(
    packages: string | string[]
  ): Promise<{ ok: boolean; uninstalled: string[]; error?: string }> {
    const rt = await this._ensureRuntime();
    return rt.uninstallPackages(packages);
  }

  public async execute(req: PythonExecuteRequest): Promise<PythonCompileResult> {
    const rt = await this._ensureRuntime();
    return rt.execute(req);
  }

  public _applyWorkerVfsChanges(
    vfs: PythonVfsLike,
    rawChanges: PythonVfsChanges
  ): PythonVfsChanges {
    const runtimeWithApply = this._runtime as
      | (PythonToolchainRuntimeLike & {
          _applyWorkerVfsChanges?: (
            vfs: PythonVfsLike,
            rawChanges: PythonVfsChanges
          ) => PythonVfsChanges;
        })
      | null;
    if (runtimeWithApply && typeof runtimeWithApply._applyWorkerVfsChanges === 'function') {
      return runtimeWithApply._applyWorkerVfsChanges(vfs, rawChanges);
    }
    const applied: PythonVfsChanges = {
      createdDirs: [],
      modifiedFiles: Object.create(null) as Record<string, Uint8Array>,
      deletedFiles: []
    };
    if (!rawChanges || typeof rawChanges !== 'object') return applied;
    const enc = new TextEncoder();
    for (const rawDir of Array.isArray(rawChanges.createdDirs) ? rawChanges.createdDirs : []) {
      const dirPath = normalizeWorkspacePath(rawDir);
      if (!dirPath) continue;
      if (typeof vfs.existsSync !== 'function' || !vfs.existsSync(dirPath)) {
        applied.createdDirs.push(dirPath);
        if (typeof vfs.mkdirSync === 'function') {
          try {
            vfs.mkdirSync(dirPath, { recursive: true });
          } catch (err) {
            void err;
          }
        }
      }
    }
    const rawMods =
      rawChanges.modifiedFiles && typeof rawChanges.modifiedFiles === 'object'
        ? rawChanges.modifiedFiles
        : null;
    if (rawMods) {
      for (const [rawFile, rawBytes] of Object.entries(rawMods)) {
        const filePath = normalizeWorkspacePath(rawFile);
        if (!filePath) continue;
        const bytes =
          rawBytes instanceof Uint8Array
            ? rawBytes
            : ArrayBuffer.isView(rawBytes)
              ? new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
              : enc.encode(typeof rawBytes === 'string' ? rawBytes : String(rawBytes ?? ''));
        const parentDir = filePath.slice(0, filePath.lastIndexOf('/')) || '/workspace';
        if (typeof vfs.mkdirSync === 'function' && !vfs.existsSync(parentDir)) {
          try {
            vfs.mkdirSync(parentDir, { recursive: true });
          } catch (err) {
            void err;
          }
        }
        try {
          vfs.writeFileSync(filePath, bytes);
          applied.modifiedFiles[filePath] = bytes;
        } catch (err) {
          void err;
        }
      }
    }
    for (const rawDel of Array.isArray(rawChanges.deletedFiles) ? rawChanges.deletedFiles : []) {
      const delPath = normalizeWorkspacePath(rawDel);
      if (!delPath) continue;
      if (typeof vfs.unlinkSync === 'function') {
        try {
          vfs.unlinkSync(delPath);
          applied.deletedFiles.push(delPath);
        } catch (err) {
          void err;
        }
      }
    }
    return applied;
  }
}

/**
 * Seeds `/usr/lib/python` headers and libraries into the VirtualFS.
 */
export function seedPythonModulesIntoVfs(vfs: PythonSeedableVfsLike | null | undefined) {
  if (!vfs) return;
  for (const [p, content] of Object.entries(BUILTIN_PYTHON_MODULES)) {
    const withoutSlash = p.replace(/^\//, '');
    if (typeof vfs.writeFileSync === 'function') {
      try {
        if (typeof vfs.mkdirSync === 'function') {
          vfs.mkdirSync('/usr/lib/python', { recursive: true });
        }
      } catch (err) {
        void err;
      }
      try {
        vfs.writeFileSync(p, content);
      } catch (err) {
        void err;
      }
    }
    if (vfs.files instanceof Map) {
      vfs.files.set(p, content);
      vfs.files.set(withoutSlash, content);
    } else if (vfs.files && typeof vfs.files === 'object') {
      vfs.files[p] = content;
      vfs.files[withoutSlash] = content;
    }
    if (typeof vfs === 'object' && typeof vfs.writeFileSync !== 'function') {
      vfs[p] = content;
      vfs[withoutSlash] = content;
    }
  }
}

/**
 * Registers the Python compiler toolchain on the global runtime.
 */
export function registerPythonCompilerOnRuntime(
  toolchain: PythonToolchainManager
): PythonCompilerFn {
  const compilerFn: PythonCompilerFn = async (req: PythonExecuteRequest) => {
    return toolchain.execute(req);
  };

  const g = globalThis as unknown as PythonGlobalScope;
  g.__codelabPythonCompiler = compilerFn;
  g.__codelabPythonToolchain = toolchain;
  if (typeof window !== 'undefined') {
    const w = window as unknown as PythonGlobalScope;
    w.__codelabPythonCompiler = compilerFn;
    w.__codelabPythonToolchain = toolchain;
  }
  return compilerFn;
}

function installPythonExtension(
  workbench: PythonWorkbenchHost | null,
  options: ExtendedPythonExtensionOptions = {}
): PythonWorkbenchHost | PythonToolchainManager {
  const userOnProgress = options.onProgress;
  const effectiveOptions: ExtendedPythonExtensionOptions = workbench
    ? {
        ...options,
        onProgress: (progress: PythonToolchainProgress) => {
          if (typeof workbench._handleToolchainProgress === 'function') {
            workbench._handleToolchainProgress('Python 3.12', progress);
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
              progress.message || `Python 3.12: ${progress.stage}${pct}`
            );
          }
          if (typeof userOnProgress === 'function') {
            userOnProgress(progress);
          }
        }
      }
    : options;

  const toolchain = new PythonToolchainManager(effectiveOptions);
  if (workbench && typeof workbench._getSwStdinBridge === 'function') {
    toolchain.setSwStdinBridge(workbench._getSwStdinBridge());
  }
  const compilerFn = registerPythonCompilerOnRuntime(toolchain);

  if (!workbench) return toolchain;

  workbench.pythonToolchain = toolchain;
  workbench.pythonCompiler = compilerFn;
  workbench.pythonOptions = toolchain.options;
  if (workbench.shell && workbench.shell.options) {
    workbench.shell.options.pythonCompiler = compilerFn;
    workbench.shell.options.pythonToolchain = toolchain;
  }

  attachMonacoLanguageService(workbench, registerMonacoPythonLanguageService);

  registerWorkbenchLanguage(workbench, 'py');
  mergeLanguageWorkbenchFiles(workbench, 'py', options);

  if (workbench.vfs) {
    seedPythonModulesIntoVfs(workbench.vfs);
  }

  workbench.hasMultipleLanguages = (workbench.enabledLanguages?.size ?? 0) > 1;

  // Synchronous static syntax & traceback linter (resolves _diagnosticsStore dynamically)
  workbench._pyLintHandler = createLanguageLintHandler(workbench, {
    filePattern: /\.py$/i,
    sourceKey: 'python-linter',
    analyze: (code, file) => analyzePythonSource(code, file)
  });

  preloadToolchainWithWarning(workbench, toolchain, options, 'Python');
  finalizeWorkbenchLanguageInstall(workbench, 'py', options);

  return workbench;
}

const _pythonExtensionFactory = createLanguageExtensionFactory<
  ExtendedPythonExtensionOptions,
  PythonToolchainManager
>({
  extensionName: 'python',
  languageId: 'py',
  createHeadlessToolchain: (opts) => {
    const toolchain = new PythonToolchainManager(opts);
    registerPythonCompilerOnRuntime(toolchain);
    return toolchain;
  },
  install: installPythonExtension
});

/**
 * Real Python 3.12 (CPython WebAssembly via Pyodide) Extension for CodeLab.
 */
export function pythonExtension(
  workbench: null,
  maybeOptions?: ExtendedPythonExtensionOptions
): PythonToolchainManager;
export function pythonExtension(options?: ExtendedPythonExtensionOptions): PythonPlugin;
export function pythonExtension(
  workbench: PythonWorkbenchHost,
  maybeOptions?: ExtendedPythonExtensionOptions
): PythonWorkbenchHost;
export function pythonExtension(
  workbenchOrOptions?: PythonWorkbenchHost | ExtendedPythonExtensionOptions | null,
  maybeOptions?: ExtendedPythonExtensionOptions
): PythonWorkbenchHost | PythonToolchainManager | PythonPlugin {
  return _pythonExtensionFactory(workbenchOrOptions, maybeOptions) as
    PythonWorkbenchHost | PythonToolchainManager | PythonPlugin;
}

export function createPythonExtension(options: ExtendedPythonExtensionOptions = {}) {
  return pythonExtension(options);
}

export default pythonExtension;
