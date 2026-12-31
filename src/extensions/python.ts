import {
  type PythonExtensionOptions,
  type PythonToolchainProgress,
  parsePythonOptions
} from '../extension-options';
import type { DiagnosticItem } from '../diagnostics';
import { CodeLabTestParser, type TestResultItem } from '../runtime/test-harness';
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
  setStdout?: (options: { batched: (msg: string) => void }) => void;
  setStderr?: (options: { batched: (msg: string) => void }) => void;
  setStdin?: (options: { stdin: () => number | null }) => void;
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

function getPythonErrorMessage(err: unknown): string {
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

function decodeBase64ToUint8Array(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  }
  return new Uint8Array(0);
}

function normalizeWorkspaceCwd(rawCwd?: string): string {
  if (typeof rawCwd !== 'string') return '/workspace';
  const trimmed = rawCwd.trim();
  if (!trimmed) return '/workspace';
  const replaced = trimmed.replace(/\\/g, '/');
  const prefixed = replaced.startsWith('/') ? replaced : `/workspace/${replaced}`;
  const resolved: string[] = [];
  for (const seg of prefixed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  const normalized = '/' + resolved.join('/');
  if (normalized === '/workspace' || normalized.startsWith('/workspace/')) {
    return normalized;
  }
  return '/workspace';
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

let _pyWorkspaceFilesGetter: (() => Record<string, string>) | null = null;

function collectWorkspacePythonSymbols(currentModelValue: string, currentUriPath = 'main.py') {
  const files: Record<string, string> = _pyWorkspaceFilesGetter
    ? { ...(_pyWorkspaceFilesGetter() || {}) }
    : {};
  const cleanCurrent =
    String(currentUriPath || 'main.py')
      .replace(/^file:\/\/\/workspace\//, '')
      .replace(/^\/workspace\//, '')
      .replace(/^\/+/, '') || 'main.py';
  if (currentModelValue) {
    files[cleanCurrent] = currentModelValue;
  }

  const defs: Array<{
    name: string;
    kind: 'function' | 'class' | 'method' | 'module';
    detail: string;
    doc: string;
    params: string[];
    file: string;
    line: number;
    col: number;
  }> = [];

  for (const [filePath, src] of Object.entries(files)) {
    if (!/\.py$/i.test(filePath)) continue;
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
      triggerCharacters: ['.', ' '],
      builtins: PYTHON_COMPLETIONS_AND_HOVERS,
      collectWorkspaceSymbols: collectWorkspacePythonSymbols,
      resolveWorkspaceSymbolKind: (kind, CIK) =>
        kind === 'class'
          ? (CIK.Class ?? 5)
          : kind === 'module'
            ? (CIK.Module ?? 8)
            : (CIK.Function ?? 1),
      filterWorkspaceSymbol: (sym) => sym.kind !== 'module',
      onWorkspaceFilesGetter: (getter) => {
        _pyWorkspaceFilesGetter = getter;
      },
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
      lookupBuiltinHover(word, builtins) {
        for (const k of Object.keys(builtins)) {
          if (k === word || k.endsWith('.' + word)) {
            return builtins[k];
          }
        }
        return null;
      },
      signatureHelpProvider: {
        signatureHelpTriggerCharacters: ['(', ','],
        provideSignatureHelp(model: PythonMonacoModelLike, position: MonacoPositionLike) {
          const linePrefix = String(model.getLineContent?.(position.lineNumber) || '').slice(
            0,
            position.column - 1
          );
          const callMatch = linePrefix.match(/([A-Za-z_][A-Za-z0-9_]*)\s*\(([^()]*)$/);
          if (!callMatch) return null;
          const fnName = callMatch[1];
          const activeParam = (callMatch[2].match(/,/g) || []).length;

          const builtinKey = Object.keys(PYTHON_COMPLETIONS_AND_HOVERS).find(
            (k) => k === fnName || k.endsWith('.' + fnName)
          );
          if (builtinKey) {
            const doc = PYTHON_COMPLETIONS_AND_HOVERS[builtinKey];
            const inner = doc.detail.match(/\(([^)]*)\)/)?.[1] || '';
            const params = inner ? inner.split(',').map((p) => ({ label: p.trim() })) : [];
            return {
              value: {
                signatures: [
                  { label: doc.detail, documentation: doc.documentation, parameters: params }
                ],
                activeSignature: 0,
                activeParameter: Math.min(activeParam, Math.max(0, params.length - 1))
              },
              dispose() {}
            };
          }

          const wsDefs = collectWorkspacePythonSymbols(
            model.getValue?.() || '',
            model.uri?.path || 'main.py'
          );
          const wsFn = wsDefs.find(
            (d) => d.name === fnName && (d.kind === 'function' || d.kind === 'method')
          );
          if (wsFn) {
            const params = wsFn.params.map((p) => ({ label: p }));
            return {
              value: {
                signatures: [{ label: wsFn.detail, documentation: wsFn.doc, parameters: params }],
                activeSignature: 0,
                activeParameter: Math.min(activeParam, Math.max(0, params.length - 1))
              },
              dispose() {}
            };
          }
          return null;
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

interface SyncedFileSnapshot {
  size: number;
  hash1: number;
  hash2: number;
}

interface PythonPyodideSyncState {
  builtinsSeeded: boolean;
  bootstrapped: boolean;
  vfsRef: PythonVfsLike | null;
  vfsId: string | null;
  lastSyncedRevision: number | null;
  syncedFiles: Map<string, SyncedFileSnapshot>;
}

const PYTHON_UTF8_ENCODER = new TextEncoder();

function toPythonBytes(content: string | Uint8Array | ArrayBufferView): Uint8Array {
  if (content instanceof Uint8Array) {
    return content;
  }
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  return PYTHON_UTF8_ENCODER.encode(typeof content === 'string' ? content : String(content ?? ''));
}

function createSyncedFileSnapshot(bytes: Uint8Array): SyncedFileSnapshot {
  // Dual 32-bit FNV-1a / Murmur-style hash pair over raw bytes (4 bytes/iter, binary-safe, low memory)
  const len = bytes.byteLength;
  let h1 = 0x811c9dc5 ^ len;
  let h2 = 0x9e3779b1 ^ len;
  let i = 0;
  const limit = len - 3;
  while (i < limit) {
    const w = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ (w + i), 0x85ebca6b);
    i += 4;
  }
  while (i < len) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b);
    i++;
  }
  return {
    size: len,
    hash1: h1 >>> 0,
    hash2: h2 >>> 0
  };
}

function isWorkspaceFilePath(filePath: string): boolean {
  return typeof filePath === 'string' && filePath.startsWith('/workspace/');
}

function isWorkspaceDirPath(dirPath: string): boolean {
  return (
    dirPath === '/workspace' || (typeof dirPath === 'string' && dirPath.startsWith('/workspace/'))
  );
}

function getPyodideStatMtimeMs(st: PyodideFsStatLike | null | undefined): number | null {
  if (!st || st.mtime === undefined || st.mtime === null) return null;
  if (st.mtime instanceof Date) {
    const ms = st.mtime.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof st.mtime === 'number' && Number.isFinite(st.mtime)) {
    return st.mtime;
  }
  return null;
}

function removePyodideDirRecursive(
  fs: PyodideFsLike,
  dirPath: string,
  syncedFiles: Map<string, SyncedFileSnapshot>
): void {
  const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
  for (const existingPath of Array.from(syncedFiles.keys())) {
    if (existingPath.startsWith(prefix)) {
      syncedFiles.delete(existingPath);
    }
  }
  if (typeof fs.readdir === 'function') {
    try {
      const entries = fs.readdir(dirPath);
      for (const entry of entries) {
        if (!entry || entry === '.' || entry === '..') continue;
        const childPath = `${dirPath}/${entry}`;
        let isDir = false;
        if (typeof fs.stat === 'function' && typeof fs.isDir === 'function') {
          try {
            isDir = Boolean(fs.isDir(fs.stat(childPath).mode));
          } catch (err) {
            void err;
          }
        }
        if (isDir) {
          removePyodideDirRecursive(fs, childPath, syncedFiles);
        } else if (typeof fs.unlink === 'function') {
          try {
            fs.unlink(childPath);
          } catch (err) {
            void err;
          }
        }
      }
    } catch (err) {
      void err;
    }
  }
  if (typeof fs.rmdir === 'function') {
    try {
      fs.rmdir(dirPath);
    } catch (err) {
      void err;
    }
  }
}

/**
 * Pyodide (CPython 3.12 WebAssembly) Toolchain Manager with IndexedDB cache.
 */
export class PythonToolchainManager {
  public readonly options: ExtendedPythonExtensionOptions;
  public pyodide: PyodideInstanceLike | null = null;
  private _loadingPromise: Promise<PyodideInstanceLike> | null = null;
  private _micropipLoadedFor: PyodideInstanceLike | null = null;
  private _syncStates = new WeakMap<PyodideInstanceLike, PythonPyodideSyncState>();

  private _getSyncState(pyodide: PyodideInstanceLike): PythonPyodideSyncState {
    let state = this._syncStates.get(pyodide);
    if (!state) {
      state = {
        builtinsSeeded: false,
        bootstrapped: false,
        vfsRef: null,
        vfsId: null,
        lastSyncedRevision: null,
        syncedFiles: new Map<string, SyncedFileSnapshot>()
      };
      this._syncStates.set(pyodide, state);
    }
    return state;
  }

  constructor(options: ExtendedPythonExtensionOptions = {}) {
    const parsed = parsePythonOptions(options);
    this.options = {
      ...parsed,
      ...(typeof options.onProgress === 'function' ? { onProgress: options.onProgress } : {}),
      ...(options.headlessMock !== undefined ? { headlessMock: options.headlessMock } : {})
    };
  }

  public isLoaded(): boolean {
    return this.pyodide !== null;
  }

  public async preload(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    return this.ensureLoaded(signal);
  }

  private _emitProgress(evt: PythonToolchainProgress) {
    if (typeof this.options.onProgress === 'function') {
      try {
        this.options.onProgress(evt);
      } catch (err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[Python progress callback warning]:', err);
        }
      }
    }
  }

  private static _scriptPromises = new Map<string, Promise<void>>();

  private _createAbortError(message = 'Python toolchain download cancelled'): Error {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }

  private _isAbortError(err: unknown, signal?: AbortSignal): boolean {
    if (signal && signal.aborted) return true;
    return Boolean(
      err &&
      typeof err === 'object' &&
      (('name' in err && (err as { name?: unknown }).name === 'AbortError') ||
        ('code' in err && (err as { code?: unknown }).code === 'ABORT_ERR'))
    );
  }

  public async ensureLoaded(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    if (this.pyodide) return this.pyodide;
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (this._loadingPromise) {
      if (!signal) return this._loadingPromise;
      return new Promise<PyodideInstanceLike>((resolve, reject) => {
        const onAbort = () => reject(this._createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
        this._loadingPromise!.then(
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

    this._loadingPromise = (async (): Promise<PyodideInstanceLike> => {
      try {
        this._emitProgress({
          stage: 'downloading',
          percent: 10,
          message: 'Initializing CPython 3.12 WebAssembly (Pyodide)...'
        });

        // Browser environment: load pyodide.js from CDN (deduplicated across concurrent instances)
        if (
          typeof window !== 'undefined' &&
          typeof document !== 'undefined' &&
          !this.options.headlessMock
        ) {
          const win = window as unknown as PythonGlobalScope;
          const cdn =
            this.options.cdnBaseUrl ||
            this.options.indexUrl ||
            this.options.pyodideIndexUrl ||
            DEFAULT_PYTHON_CDN_BASE_URL;
          const scriptUrl = `${cdn.replace(/\/+$/, '')}/pyodide.js`;
          if (!win.loadPyodide) {
            let scriptPromise = PythonToolchainManager._scriptPromises.get(scriptUrl);
            if (!scriptPromise) {
              scriptPromise = new Promise<void>((resolve, reject) => {
                const existing =
                  typeof document.querySelector === 'function'
                    ? (document.querySelector(
                        `script[data-codelab-pyodide="${scriptUrl}"]`
                      ) as HTMLScriptElement | null)
                    : null;
                if (existing && win.loadPyodide) {
                  resolve();
                  return;
                }
                const script = document.createElement('script');
                script.src = scriptUrl;
                script.setAttribute('data-codelab-pyodide', scriptUrl);
                const cleanup = () => {
                  if (signal) signal.removeEventListener('abort', onAbort);
                };
                const onAbort = () => {
                  cleanup();
                  PythonToolchainManager._scriptPromises.delete(scriptUrl);
                  try {
                    if (script.parentNode) script.parentNode.removeChild(script);
                  } catch (rmErr) {
                    void rmErr;
                  }
                  reject(this._createAbortError());
                };
                if (signal) {
                  if (signal.aborted) {
                    onAbort();
                    return;
                  }
                  signal.addEventListener('abort', onAbort, { once: true });
                }
                script.onload = () => {
                  cleanup();
                  resolve();
                };
                script.onerror = () => {
                  cleanup();
                  PythonToolchainManager._scriptPromises.delete(scriptUrl);
                  reject(new Error(`Failed to load pyodide.js from ${scriptUrl}`));
                };
                document.head.appendChild(script);
              });
              PythonToolchainManager._scriptPromises.set(scriptUrl, scriptPromise);
            }
            if (signal) {
              await new Promise<void>((resolve, reject) => {
                if (signal.aborted) {
                  reject(this._createAbortError());
                  return;
                }
                const onAbort = () => reject(this._createAbortError());
                signal.addEventListener('abort', onAbort, { once: true });
                scriptPromise!.then(
                  () => {
                    signal.removeEventListener('abort', onAbort);
                    resolve();
                  },
                  (err) => {
                    signal.removeEventListener('abort', onAbort);
                    reject(err);
                  }
                );
              });
            } else {
              await scriptPromise;
            }
          }

          if (signal && signal.aborted) {
            throw this._createAbortError();
          }

          this._emitProgress({
            stage: 'extracting',
            percent: 50,
            message: 'Bootstrapping Python runtime environment...'
          });

          const loadPyodideFn = win.loadPyodide;
          if (!loadPyodideFn) {
            throw new Error(`loadPyodide is unavailable after loading ${scriptUrl}`);
          }
          const loadPromise = Promise.resolve(loadPyodideFn({ indexURL: cdn }));
          let loadedPyodide: PyodideInstanceLike;
          if (signal) {
            loadedPyodide = await new Promise<PyodideInstanceLike>((resolve, reject) => {
              if (signal.aborted) {
                loadPromise.catch((lateErr) => {
                  void lateErr;
                });
                reject(this._createAbortError());
                return;
              }
              const onAbort = () => {
                loadPromise.catch((lateErr) => {
                  void lateErr;
                });
                reject(this._createAbortError());
              };
              signal.addEventListener('abort', onAbort, { once: true });
              loadPromise.then(
                (py) => {
                  signal.removeEventListener('abort', onAbort);
                  resolve(py);
                },
                (err) => {
                  signal.removeEventListener('abort', onAbort);
                  reject(err);
                }
              );
            });
          } else {
            loadedPyodide = await loadPromise;
          }
          if (signal && signal.aborted) {
            throw this._createAbortError();
          }
          this.pyodide = loadedPyodide;
        } else {
          // Node / Bun headless mock toolchain for hermetic offline test runs (binary-safe)
          const dirs = new Set<string>(['/', '/workspace', '/usr', '/usr/lib', '/usr/lib/python']);
          const files = new Map<string, Uint8Array>();
          const encoder = new TextEncoder();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          const ensureDirs = (p: string) => {
            const parts = p.split('/').filter(Boolean);
            let cur = '';
            for (const seg of parts) {
              cur += '/' + seg;
              dirs.add(cur);
            }
          };

          const normalizePkgName = (raw: string): string =>
            raw
              .trim()
              .toLowerCase()
              .replace(/[-_.]+/g, '-');

          const parseRequirementSpec = (spec: string): { name: string; version?: string } => {
            const cleaned = spec.trim().split(';')[0].trim();
            const match =
              /^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?(?:\s*(==|>=|<=|~=|!=|>|<)\s*([^\s,;]+))?/.exec(
                cleaned
              );
            if (!match) {
              return { name: cleaned };
            }
            const name = match[1];
            const version = match[3] ? match[3].trim() : undefined;
            return { name, version };
          };

          const prebuiltPackages: Record<string, { version: string; summary: string }> = {
            micropip: { version: '0.6.0', summary: 'Package installer for Pyodide' },
            numpy: {
              version: '1.26.4',
              summary: 'Fundamental package for array computing in Python'
            },
            scipy: {
              version: '1.12.0',
              summary: 'Fundamental algorithms for scientific computing in Python'
            },
            pandas: {
              version: '2.2.0',
              summary: 'Powerful data structures for data analysis, time series, and statistics'
            },
            matplotlib: { version: '3.8.3', summary: 'Python plotting package' },
            pytest: { version: '8.3.4', summary: 'pytest: simple powerful testing with Python' },
            sympy: { version: '1.12', summary: 'Computer algebra system (CAS) in Python' },
            pillow: { version: '10.2.0', summary: 'Python Imaging Library (Fork)' },
            'scikit-learn': {
              version: '1.4.1',
              summary: 'A set of python modules for machine learning and data mining'
            },
            pyyaml: { version: '6.0.1', summary: 'YAML parser and emitter for Python' },
            packaging: { version: '24.0', summary: 'Core utilities for Python packages' }
          };

          const nativeOnlyPackages = new Set<string>([
            'psycopg2',
            'psycopg2-binary',
            'uvloop',
            'grpcio',
            'cx-oracle',
            'pywin32'
          ]);

          const installedRegistry = new Map<string, PythonPackageInfo>();

          const registerMockPackage = (info: PythonPackageInfo) => {
            installedRegistry.set(normalizePkgName(info.name), info);
          };

          const mockMicropip: PyodideMicropipMockLike = {
            async install(specs: string[], _opts?: PythonInstallPackagesOptions) {
              for (const spec of specs) {
                const { name, version } = parseRequirementSpec(spec);
                const norm = normalizePkgName(name);
                if (!norm) continue;
                if (nativeOnlyPackages.has(norm) || norm.startsWith('native-only-')) {
                  throw new Error(
                    `ValueError: Can't find a pure Python 3 wheel for '${name}'. See: https://pyodide.org/en/stable/usage/faq.html#why-can-t-micropip-find-a-pure-python-wheel-for-a-package`
                  );
                }
                const prebuilt = prebuiltPackages[norm];
                registerMockPackage({
                  name,
                  version: version || (prebuilt ? prebuilt.version : '1.0.0'),
                  source: prebuilt ? 'pyodide' : 'pypi',
                  summary: prebuilt ? prebuilt.summary : `${name} package installed via micropip`,
                  homePage: `https://pypi.org/project/${norm}/`,
                  author: 'PyPI',
                  license: 'MIT',
                  location: '/lib/python3.12/site-packages',
                  requires: []
                });
              }
            },
            list(): PythonPackageInfo[] {
              return Array.from(installedRegistry.values()).sort((a, b) =>
                a.name.toLowerCase().localeCompare(b.name.toLowerCase())
              );
            },
            freeze(): string {
              const packages: Record<string, { name: string; version: string }> = {};
              for (const pkg of mockMicropip.list()) {
                packages[normalizePkgName(pkg.name)] = {
                  name: pkg.name,
                  version: pkg.version
                };
              }
              return JSON.stringify({ info: { arch: 'wasm32', platform: 'emscripten' }, packages });
            },
            show(name: string): PythonPackageInfo | null {
              return installedRegistry.get(normalizePkgName(name)) || null;
            },
            async uninstall(packages: string[]): Promise<string[]> {
              const removed: string[] = [];
              for (const pkg of packages) {
                const norm = normalizePkgName(pkg);
                const existing = installedRegistry.get(norm);
                if (!existing) {
                  throw new Error(`ValueError: Package '${pkg}' is not installed`);
                }
                installedRegistry.delete(norm);
                removed.push(existing.name);
              }
              return removed;
            }
          };

          this.pyodide = {
            FS: {
              files,
              dirs,
              mkdirTree(p: string) {
                ensureDirs(p);
              },
              writeFile(p: string, content: string | Uint8Array | ArrayBufferView) {
                const slashIdx = p.lastIndexOf('/');
                if (slashIdx > 0) ensureDirs(p.slice(0, slashIdx));
                if (content instanceof Uint8Array) {
                  files.set(p, content.slice());
                } else if (ArrayBuffer.isView(content)) {
                  files.set(
                    p,
                    new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice()
                  );
                } else {
                  files.set(
                    p,
                    encoder.encode(typeof content === 'string' ? content : String(content ?? ''))
                  );
                }
              },
              readFile(p: string, opts?: { encoding?: string }) {
                const raw = files.get(p);
                if (!raw) return opts && opts.encoding === 'utf8' ? '' : new Uint8Array(0);
                if (opts && opts.encoding === 'utf8') {
                  return decoder.decode(raw);
                }
                return raw.slice();
              },
              unlink(p: string) {
                files.delete(p);
              },
              rmdir(p: string) {
                dirs.delete(p);
              },
              readdir(dirPath: string) {
                const prefix = dirPath === '/' ? '/' : dirPath.replace(/\/+$/, '') + '/';
                const children = new Set<string>(['.', '..']);
                for (const d of dirs) {
                  if (d.startsWith(prefix)) {
                    const rest = d.slice(prefix.length);
                    if (rest && !rest.includes('/')) children.add(rest);
                  }
                }
                for (const f of files.keys()) {
                  if (f.startsWith(prefix)) {
                    const rest = f.slice(prefix.length);
                    if (rest && !rest.includes('/')) children.add(rest);
                  }
                }
                return Array.from(children);
              },
              stat(p: string) {
                if (dirs.has(p)) return { mode: 0o040755 };
                if (files.has(p)) return { mode: 0o100644 };
                throw new Error(`ENOENT: ${p}`);
              },
              isDir(mode: number) {
                return (mode & 0o170000) === 0o040000;
              }
            },
            loadPackage: async (pkg: string | string[]) => {
              const names = Array.isArray(pkg) ? pkg : [pkg];
              const resolved: Array<{
                name: string;
                norm: string;
                prebuilt: { version: string; summary: string };
              }> = [];
              for (const name of names) {
                const norm = normalizePkgName(name);
                const prebuilt = prebuiltPackages[norm];
                if (!prebuilt) {
                  throw new Error(`No known package with name '${name}'`);
                }
                resolved.push({ name, norm, prebuilt });
              }
              for (const { name, norm, prebuilt } of resolved) {
                registerMockPackage({
                  name,
                  version: prebuilt.version,
                  source: 'pyodide',
                  summary: prebuilt.summary,
                  homePage: `https://pypi.org/project/${norm}/`,
                  author: 'Pyodide',
                  license: 'BSD',
                  location: '/lib/python3.12/site-packages',
                  requires: []
                });
              }
            },
            lockfile_packages: prebuiltPackages,
            _mockMicropip: mockMicropip,
            runPythonAsync: async (code: string) => {
              return `Execution mock: ${code.slice(0, 30)}`;
            }
          };
        }

        // Preload specified packages if any
        if (this.options.preloadPackages && Array.isArray(this.options.preloadPackages)) {
          for (const pkg of this.options.preloadPackages) {
            try {
              if (typeof this.pyodide.loadPackage === 'function') {
                await this.pyodide.loadPackage(pkg);
              }
            } catch (err) {
              void err;
            }
          }
        }

        this._emitProgress({
          stage: 'ready',
          percent: 100,
          message: 'Python 3.12 WebAssembly Toolchain Ready'
        });

        return this.pyodide;
      } catch (err: unknown) {
        this._loadingPromise = null;
        if (!this._isAbortError(err, signal)) {
          this._emitProgress({
            stage: 'error',
            percent: 0,
            message: `Python 3.12 WebAssembly toolchain failed to load (${getPythonErrorMessage(err)}). Run again to retry.`
          });
        }
        throw err;
      }
    })();

    return this._loadingPromise;
  }

  private async _ensureMicropip(pyodide: PyodideInstanceLike): Promise<void> {
    if (this._micropipLoadedFor === pyodide) return;
    if (typeof pyodide.loadPackage === 'function') {
      await pyodide.loadPackage('micropip');
    }
    this._micropipLoadedFor = pyodide;
  }

  private _isBarePackageName(spec: string): boolean {
    return /^[A-Za-z0-9_.-]+$/.test(spec.trim());
  }

  private _extractPackageName(spec: string): string {
    const trimmed = spec.trim();
    const base = trimmed.split(/[\s[<>=!~;]/)[0];
    return base || trimmed;
  }

  private _normalizePackageName(raw: string): string {
    return raw
      .trim()
      .toLowerCase()
      .replace(/[-_.]+/g, '-');
  }

  private _getLockfilePackageSet(pyodide: PyodideInstanceLike): Set<string> | null {
    const rawLockfile = pyodide.lockfile_packages ?? pyodide._api?.lockfile_packages;
    if (!rawLockfile || typeof rawLockfile !== 'object') {
      return null;
    }
    const normalized = new Set<string>();
    for (const key of Object.keys(rawLockfile)) {
      normalized.add(this._normalizePackageName(key));
    }
    return normalized;
  }

  private _extractFailingPackageName(raw: string, spec: string | string[]): string {
    const matched =
      /wheel\s+for:?\s*['"`]([^'"`]+)['"`]/i.exec(raw) ||
      /package\s+['"`]([^'"`]+)['"`]/i.exec(raw);
    if (matched && matched[1]) {
      return this._extractPackageName(matched[1]);
    }
    if (Array.isArray(spec)) {
      const names = spec.map((s) => this._extractPackageName(s)).filter(Boolean);
      return names.join(', ');
    }
    return this._extractPackageName(spec);
  }

  private _formatInstallError(spec: string | string[], err: unknown): string {
    const raw = getPythonErrorMessage(err);
    const pkgName = this._extractFailingPackageName(raw, spec);
    if (
      /pure\s+python/i.test(raw) ||
      /can't find a.*wheel/i.test(raw) ||
      /not a supported wheel/i.test(raw)
    ) {
      return `Package '${pkgName}' cannot be installed in WebAssembly: no pure-Python wheel (py3-none-any) or Pyodide prebuilt package is available. Native C-extension wheels are not supported in browser Pyodide.`;
    }
    return raw;
  }

  public async installPackages(
    packages: string[],
    options: PythonInstallPackagesOptions = {}
  ): Promise<{ ok: boolean; installed: string[]; error?: string }> {
    const pyodide = await this.ensureLoaded();
    const specs = packages
      .map((p) => String(p || '').trim())
      .filter((p) => p && !p.startsWith('-'));
    if (specs.length === 0) {
      return { ok: true, installed: [] };
    }

    const useMicropipDirectly = Boolean(options.noDeps || options.upgrade);
    const hasLoadPackage = typeof pyodide.loadPackage === 'function';
    const builtinIndices = new Set<number>();
    const builtinSpecs: string[] = [];

    if (!useMicropipDirectly && hasLoadPackage) {
      const lockfileSet = this._getLockfilePackageSet(pyodide);
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        if (!this._isBarePackageName(spec)) continue;
        if (lockfileSet === null || lockfileSet.has(this._normalizePackageName(spec))) {
          builtinIndices.add(i);
          builtinSpecs.push(spec);
        }
      }
    }

    const loadedBuiltins: string[] = [];
    const loadedIndices = new Set<number>();

    if (builtinSpecs.length > 0 && typeof pyodide.loadPackage === 'function') {
      const loadArg: string | string[] = builtinSpecs.length === 1 ? builtinSpecs[0] : builtinSpecs;
      try {
        await pyodide.loadPackage(loadArg);
        for (const idx of builtinIndices) {
          loadedIndices.add(idx);
          loadedBuiltins.push(specs[idx]);
        }
      } catch (loadErr: unknown) {
        void loadErr;
      }
    }

    const micropipSpecs = specs.filter((_, idx) => !loadedIndices.has(idx));

    if (micropipSpecs.length > 0) {
      try {
        await this._ensureMicropip(pyodide);
        if (pyodide._mockMicropip) {
          await pyodide._mockMicropip.install(micropipSpecs, options);
        } else {
          const depsFlag = options.noDeps ? 'False' : 'True';
          const pyCode = [
            'import micropip, json',
            `await micropip.install(${JSON.stringify(micropipSpecs)}, deps=${depsFlag})`
          ].join('\n');
          await pyodide.runPythonAsync(pyCode);
        }
      } catch (err: unknown) {
        return {
          ok: false,
          installed: loadedBuiltins,
          error: this._formatInstallError(micropipSpecs, err)
        };
      }
    }

    return { ok: true, installed: specs };
  }

  public async listPackages(): Promise<{
    ok: boolean;
    packages: PythonPackageInfo[];
    error?: string;
  }> {
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        return { ok: true, packages: pyodide._mockMicropip.list() };
      }
      const pyCode = [
        'import micropip, json',
        '_pkgs = sorted(micropip.list().values(), key=lambda p: p.name.lower())',
        'json.dumps([{"name": p.name, "version": str(p.version), "source": str(getattr(p, "source", ""))} for p in _pkgs])'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const parsed = JSON.parse(String(raw || '[]')) as PythonPackageInfo[];
      return { ok: true, packages: Array.isArray(parsed) ? parsed : [] };
    } catch (err: unknown) {
      return { ok: false, packages: [], error: getPythonErrorMessage(err) };
    }
  }

  public async freezePackages(): Promise<{ ok: boolean; lines: string[]; error?: string }> {
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      let rawFreeze: string;
      if (pyodide._mockMicropip) {
        rawFreeze = pyodide._mockMicropip.freeze();
      } else {
        const pyCode = [
          'import micropip, json',
          'try:',
          '    _out = micropip.freeze()',
          'except Exception:',
          '    _pkgs = {p.name.lower(): {"name": p.name, "version": str(p.version)} for p in micropip.list().values()}',
          '    _out = json.dumps({"packages": _pkgs})',
          '_out'
        ].join('\n');
        rawFreeze = String((await pyodide.runPythonAsync(pyCode)) || '{}');
      }
      const parsed = JSON.parse(rawFreeze) as {
        packages?: Record<string, { name?: string; version?: string }>;
      };
      const entries = Object.entries(parsed.packages || {})
        .map(([key, meta]) => ({
          name: (meta && meta.name) || key,
          version: (meta && meta.version) || '0.0.0'
        }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      return { ok: true, lines: entries.map((e) => `${e.name}==${e.version}`) };
    } catch (err: unknown) {
      return { ok: false, lines: [], error: getPythonErrorMessage(err) };
    }
  }

  public async showPackage(
    name: string
  ): Promise<{ ok: boolean; info?: PythonPackageInfo; error?: string }> {
    const trimmed = String(name || '').trim();
    if (!trimmed) {
      return { ok: false, error: 'Package name is required' };
    }
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        const info = pyodide._mockMicropip.show(trimmed);
        if (!info) {
          return { ok: false, error: `Package(s) not found: ${trimmed}` };
        }
        return { ok: true, info };
      }
      const pyCode = [
        'import micropip, json, re',
        'import importlib.metadata as _im',
        'def _norm(s): return re.sub(r"[-_.]+", "-", s.strip().lower())',
        `_target = _norm(${JSON.stringify(trimmed)})`,
        '_found = None',
        'for _p in micropip.list().values():',
        '    if _norm(_p.name) == _target:',
        '        _found = _p',
        '        break',
        'if _found is None:',
        '    _res = json.dumps(None)',
        'else:',
        '    _info = {"name": _found.name, "version": str(_found.version), "source": str(getattr(_found, "source", "")), "summary": "", "homePage": "", "author": "", "license": "", "location": "/lib/python3.12/site-packages", "requires": []}',
        '    try:',
        '        _dist = _im.distribution(_found.name)',
        '        _meta = _dist.metadata',
        '        _info["summary"] = _meta.get("Summary", "") or ""',
        '        _info["homePage"] = _meta.get("Home-page", "") or ""',
        '        _info["author"] = _meta.get("Author", "") or ""',
        '        _info["license"] = _meta.get("License", "") or ""',
        '        _info["requires"] = list(_dist.requires or [])',
        '    except Exception:',
        '        pass',
        '    _res = json.dumps(_info)',
        '_res'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const parsed = JSON.parse(String(raw || 'null')) as PythonPackageInfo | null;
      if (!parsed) {
        return { ok: false, error: `Package(s) not found: ${trimmed}` };
      }
      return { ok: true, info: parsed };
    } catch (err: unknown) {
      return { ok: false, error: getPythonErrorMessage(err) };
    }
  }

  public async uninstallPackages(
    packages: string[]
  ): Promise<{ ok: boolean; uninstalled: string[]; error?: string }> {
    const names = packages
      .map((p) => String(p || '').trim())
      .filter((p) => p && !p.startsWith('-'));
    if (names.length === 0) {
      return { ok: false, uninstalled: [], error: 'No packages specified to uninstall' };
    }
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        const uninstalled = await pyodide._mockMicropip.uninstall(names);
        return { ok: true, uninstalled };
      }
      const pyCode = [
        'import micropip, json, re',
        'def _norm(s): return re.sub(r"[-_.]+", "-", s.strip().lower())',
        '_installed = {_norm(p.name): p.name for p in micropip.list().values()}',
        `_targets = ${JSON.stringify(names)}`,
        '_missing = [t for t in _targets if _norm(t) not in _installed]',
        'if _missing:',
        '    raise ValueError("Package(s) not installed: " + ", ".join(_missing))',
        '_resolved = [_installed[_norm(t)] for t in _targets]',
        'micropip.uninstall(_resolved)',
        'json.dumps(_resolved)'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const uninstalled = JSON.parse(String(raw || '[]')) as string[];
      return { ok: true, uninstalled: Array.isArray(uninstalled) ? uninstalled : names };
    } catch (err: unknown) {
      return { ok: false, uninstalled: [], error: getPythonErrorMessage(err) };
    }
  }

  public async execute(req: PythonExecuteRequest): Promise<PythonCompileResult> {
    const start = performance.now();
    let stdoutAcc = '';
    let stderrAcc = '';
    const normalizedFilters = (
      Array.isArray(req.testFilter)
        ? req.testFilter
        : typeof req.testFilter === 'string'
          ? [req.testFilter]
          : []
    )
      .map((f) =>
        String(f || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);

    const matchesTestFilter = (name: string): boolean => {
      if (normalizedFilters.length === 0) return true;
      const lower = String(name || '').toLowerCase();
      return normalizedFilters.some((tok) => lower.includes(tok));
    };

    const testResults: TestResultItem[] = [];
    const testParser = new CodeLabTestParser((item) => {
      if (matchesTestFilter(item.name)) {
        testResults.push(item);
      }
    });

    const handleOut = (msg: string) => {
      stdoutAcc += msg;
      const lines = msg.split('\n');
      for (const line of lines) {
        testParser.parseLine(line);
      }
      if (req.onStdout) req.onStdout(msg);
    };

    const handleErr = (msg: string) => {
      stderrAcc += msg;
      if (req.onStderr) req.onStderr(msg);
    };

    let pyodide: PyodideInstanceLike;
    try {
      pyodide = await this.ensureLoaded(req.signal);
    } catch (err: unknown) {
      if (this._isAbortError(err, req.signal)) {
        return {
          ok: false,
          exitCode: 130,
          stdout: stdoutAcc,
          stderr: stderrAcc,
          peakMemoryBytes: 0,
          durationMs: performance.now() - start,
          testResults
        };
      }
      const errMsg = getPythonErrorMessage(err);
      handleErr(`Python 3.12 toolchain failed to load: ${errMsg}\n`);
      return {
        ok: false,
        exitCode: 1,
        stdout: stdoutAcc,
        stderr: stderrAcc,
        peakMemoryBytes: 0,
        durationMs: performance.now() - start,
        testResults
      };
    }

    const targetCwd = normalizeWorkspaceCwd(req.cwd);
    const syncState = this._getSyncState(pyodide);

    // 1. Sync VFS files into Pyodide FS (incremental revision delta when possible, else full bootstrap + prune)
    const vfs = req.vfs;
    if (vfs && pyodide.FS) {
      const pyFs = pyodide.FS;
      const vfsId = typeof vfs._getVfsId === 'function' ? vfs._getVfsId() : null;
      const hasDeltaApi =
        typeof vfs._getRevision === 'function' && typeof vfs._getDeltaSince === 'function';
      const vfsMatches =
        syncState.bootstrapped &&
        (vfsId !== null ? syncState.vfsId === vfsId : syncState.vfsRef === vfs);

      let appliedDelta = false;
      if (vfsMatches && hasDeltaApi && syncState.lastSyncedRevision !== null) {
        const delta = vfs._getDeltaSince!(syncState.lastSyncedRevision);
        if (delta !== null) {
          const deletedFiles = Array.isArray(delta.deletedFiles) ? delta.deletedFiles : [];
          for (const filePath of deletedFiles) {
            if (!isWorkspaceFilePath(filePath)) continue;
            if (typeof pyFs.unlink === 'function') {
              try {
                pyFs.unlink(filePath);
              } catch (err) {
                void err;
              }
            }
            syncState.syncedFiles.delete(filePath);
          }

          const deletedDirs = Array.isArray(delta.deletedDirs)
            ? delta.deletedDirs
                .filter((d) => isWorkspaceFilePath(d))
                .sort((a, b) => b.length - a.length)
            : [];
          for (const dirPath of deletedDirs) {
            removePyodideDirRecursive(pyFs, dirPath, syncState.syncedFiles);
          }

          const createdDirs = Array.isArray(delta.createdDirs) ? delta.createdDirs : [];
          if (typeof pyFs.mkdirTree === 'function') {
            for (const dirPath of createdDirs) {
              if (!isWorkspaceDirPath(dirPath)) continue;
              try {
                pyFs.mkdirTree(dirPath);
              } catch (err) {
                void err;
              }
            }
          }

          const modifiedFiles =
            delta.modifiedFiles && typeof delta.modifiedFiles === 'object'
              ? delta.modifiedFiles
              : {};
          for (const [filePath, rawContent] of Object.entries(modifiedFiles)) {
            if (!isWorkspaceFilePath(filePath)) continue;
            try {
              const parentDir = filePath.slice(0, filePath.lastIndexOf('/')) || '/workspace';
              if (typeof pyFs.mkdirTree === 'function') {
                pyFs.mkdirTree(parentDir);
              }
              const bytes = toPythonBytes(rawContent);
              pyFs.writeFile(filePath, bytes);
              syncState.syncedFiles.set(filePath, createSyncedFileSnapshot(bytes));
            } catch (err) {
              void err;
            }
          }

          syncState.lastSyncedRevision =
            typeof delta.toRevision === 'number' ? delta.toRevision : vfs._getRevision!();
          appliedDelta = true;
        }
      }

      if (!appliedDelta) {
        const bootstrapRev = typeof vfs._getRevision === 'function' ? vfs._getRevision() : null;
        const nextSyncedFiles = new Map<string, SyncedFileSnapshot>();
        const nextSyncedDirs = new Set<string>(['/workspace']);

        const syncVfsDir = (dirPath: string) => {
          try {
            if (typeof pyFs.mkdirTree === 'function') {
              pyFs.mkdirTree(dirPath);
            }
            const entries = vfs.readdirSync(dirPath);
            for (const entry of entries) {
              if (!entry || entry === '.' || entry === '..') continue;
              const fullPath = `${dirPath === '/' ? '' : dirPath}/${entry}`;
              try {
                const st = vfs.statSync(fullPath);
                if (st && typeof st.isDirectory === 'function' && st.isDirectory()) {
                  nextSyncedDirs.add(fullPath);
                  syncVfsDir(fullPath);
                } else {
                  const parentDir = fullPath.slice(0, fullPath.lastIndexOf('/')) || '/workspace';
                  if (typeof pyFs.mkdirTree === 'function') {
                    pyFs.mkdirTree(parentDir);
                  }
                  const rawContent = vfs.readFileSync(fullPath);
                  const bytes = toPythonBytes(rawContent);
                  pyFs.writeFile(fullPath, bytes);
                  nextSyncedFiles.set(fullPath, createSyncedFileSnapshot(bytes));
                }
              } catch (err) {
                void err;
              }
            }
          } catch (err) {
            void err;
          }
        };
        syncVfsDir('/workspace');

        // Prune stale files and directories in Pyodide FS that no longer exist in VFS before execution
        if (typeof pyFs.readdir === 'function' && typeof pyFs.unlink === 'function') {
          const readdir = pyFs.readdir.bind(pyFs);
          const unlink = pyFs.unlink.bind(pyFs);
          const pruneStalePyodideFiles = (dirPath: string) => {
            try {
              const pyEntries = readdir(dirPath);
              for (const f of pyEntries) {
                if (!f || f === '.' || f === '..') continue;
                const p = `${dirPath}/${f}`;
                let isDir = false;
                if (typeof pyFs.stat === 'function' && typeof pyFs.isDir === 'function') {
                  try {
                    isDir = Boolean(pyFs.isDir(pyFs.stat(p).mode));
                  } catch (err) {
                    void err;
                  }
                }
                if (isDir) {
                  pruneStalePyodideFiles(p);
                  if (!nextSyncedDirs.has(p) && typeof pyFs.rmdir === 'function') {
                    try {
                      pyFs.rmdir(p);
                    } catch (err) {
                      void err;
                    }
                  }
                } else if (!nextSyncedFiles.has(p)) {
                  try {
                    unlink(p);
                  } catch (err) {
                    void err;
                  }
                }
              }
            } catch (err) {
              void err;
            }
          };
          pruneStalePyodideFiles('/workspace');
        }

        syncState.bootstrapped = true;
        syncState.vfsRef = vfs;
        syncState.vfsId = vfsId;
        syncState.lastSyncedRevision = bootstrapRev;
        syncState.syncedFiles = nextSyncedFiles;
      }
    }

    // Ensure resolved working directory exists in Pyodide FS before executing user code
    if (pyodide.FS && typeof pyodide.FS.mkdirTree === 'function') {
      try {
        pyodide.FS.mkdirTree(targetCwd);
      } catch (err) {
        void err;
      }
    }

    // Seed builtin /usr/lib/python modules once per loaded Pyodide instance
    if (pyodide.FS && !syncState.builtinsSeeded) {
      try {
        pyodide.FS.mkdirTree('/usr/lib/python');
        for (const [p, content] of Object.entries(BUILTIN_PYTHON_MODULES)) {
          pyodide.FS.writeFile(p, content);
        }
        syncState.builtinsSeeded = true;
      } catch (err) {
        void err;
      }
    }

    let codeToRun = req.source;
    if (!codeToRun && req.entry && vfs) {
      try {
        codeToRun = vfs.readFileSync(
          req.entry.startsWith('/') ? req.entry : `${targetCwd}/${req.entry}`,
          'utf8'
        );
      } catch (_err: unknown) {
        void _err;
        handleErr(`FileNotFoundError: [Errno 2] No such file or directory: '${req.entry}'\n`);
        return {
          ok: false,
          exitCode: 1,
          stdout: stdoutAcc,
          stderr: stderrAcc,
          peakMemoryBytes: 0,
          durationMs: performance.now() - start
        };
      }
    }

    codeToRun = codeToRun || '';

    let peakMemoryBytes = 1024 * 1024; // 1 MB default estimate
    let exitCode = 0;
    const execStartMs = Date.now();
    const capturedFigures: PythonFigureItem[] = [];
    let jsFigureCapWarned = false;

    const recordCapturedFigure = (
      rawB64OrBytes: unknown,
      rawWidth?: unknown,
      rawHeight?: unknown,
      rawTitle?: unknown
    ) => {
      if (capturedFigures.length >= PYTHON_MAX_FIGURES_PER_RUN) {
        if (!jsFigureCapWarned) {
          jsFigureCapWarned = true;
          handleErr(
            `Warning: Plot capture limit (${PYTHON_MAX_FIGURES_PER_RUN} figures per run) reached; skipping additional figures.\n`
          );
        }
        return;
      }
      let bytes: Uint8Array;
      if (rawB64OrBytes instanceof Uint8Array) {
        bytes = new Uint8Array(rawB64OrBytes);
      } else if (typeof rawB64OrBytes === 'string') {
        bytes = decodeBase64ToUint8Array(rawB64OrBytes);
      } else {
        return;
      }
      if (bytes.byteLength === 0) return;
      if (bytes.byteLength > PYTHON_MAX_FIGURE_BYTES) {
        const maxMb = Math.round(PYTHON_MAX_FIGURE_BYTES / (1024 * 1024));
        handleErr(
          `Warning: Figure ${capturedFigures.length + 1} exceeded maximum size limit (${maxMb} MB) and was skipped.\n`
        );
        return;
      }
      const figure: PythonFigureItem = {
        index: capturedFigures.length,
        mimeType: 'image/png',
        data: bytes,
        width: typeof rawWidth === 'number' && rawWidth > 0 ? rawWidth : undefined,
        height: typeof rawHeight === 'number' && rawHeight > 0 ? rawHeight : undefined,
        title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : undefined
      };
      capturedFigures.push(figure);
      if (typeof req.onFigure === 'function') {
        try {
          req.onFigure(figure);
        } catch (err) {
          void err;
        }
      }
    };

    try {
      if (typeof window !== 'undefined' && pyodide.setStdout) {
        pyodide.setStdout({ batched: (msg: string) => handleOut(msg + '\n') });
        pyodide.setStderr?.({ batched: (msg: string) => handleErr(msg + '\n') });
        let effectiveStdin = req.stdin || '';
        let prePromptedInteractive = false;
        if (
          !effectiveStdin &&
          typeof req.onRequestStdin === 'function' &&
          /\binput\s*\(/.test(codeToRun)
        ) {
          const promptMatches = Array.from(
            codeToRun.matchAll(/\binput\s*\(\s*(?:(['"])((?:\\.|(?!\1).)*)\1)?\s*\)/g)
          );
          const collectedLines: string[] = [];
          const maxPrompts = Math.min(8, Math.max(1, promptMatches.length));
          for (let pi = 0; pi < maxPrompts; pi++) {
            const rawPrompt = promptMatches[pi]?.[2] || '';
            const ans = await req.onRequestStdin(rawPrompt);
            if (ans === null || ans === undefined) break;
            collectedLines.push(String(ans));
          }
          if (collectedLines.length > 0) {
            effectiveStdin = collectedLines.join('\n') + '\n';
            prePromptedInteractive = true;
          }
        }
        if (pyodide.setStdin) {
          if (effectiveStdin) {
            const stdinBytes = new TextEncoder().encode(effectiveStdin);
            let pos = 0;
            pyodide.setStdin({
              stdin: () => {
                if (pos < stdinBytes.length) {
                  return stdinBytes[pos++];
                }
                return null;
              }
            });
          } else {
            pyodide.setStdin({
              stdin: () => null
            });
          }
        }

        const hasGlobalsSet = Boolean(pyodide.globals && typeof pyodide.globals.set === 'function');
        if (hasGlobalsSet && pyodide.globals && typeof pyodide.globals.set === 'function') {
          pyodide.globals.set(
            '__cl_emit_figure__',
            (_idx: unknown, b64: unknown, w: unknown, h: unknown, title: unknown) => {
              recordCapturedFigure(b64, w, h, title);
            }
          );
        }

        const fileLabel = JSON.stringify(req.entry || '<exec>');
        const encodedCode = JSON.stringify(codeToRun);
        const encodedCwd = JSON.stringify(targetCwd);
        const encodedFilter = JSON.stringify(
          normalizedFilters.length > 0 ? normalizedFilters : null
        );
        const evictWorkspaceModulesBlock = req.repl
          ? ''
          : `
_cl_evict = []
for _cl_mod_name, _cl_mod in list(sys.modules.items()):
    if _cl_mod is None:
        continue
    _cl_in_ws = False
    _cl_mod_file = getattr(_cl_mod, '__file__', None)
    if isinstance(_cl_mod_file, str):
        _cl_norm_file = os.path.normpath(_cl_mod_file)
        if _cl_norm_file == '/workspace' or _cl_norm_file.startswith('/workspace/'):
            _cl_in_ws = True
    if not _cl_in_ws:
        _cl_mod_path = getattr(_cl_mod, '__path__', None)
        if _cl_mod_path is not None:
            try:
                for _cl_p in _cl_mod_path:
                    if isinstance(_cl_p, str):
                        _cl_norm_p = os.path.normpath(_cl_p)
                        if _cl_norm_p == '/workspace' or _cl_norm_p.startswith('/workspace/'):
                            _cl_in_ws = True
                            break
            except Exception:
                pass
    if _cl_in_ws:
        _cl_evict.append(_cl_mod_name)
for _cl_mod_name in _cl_evict:
    sys.modules.pop(_cl_mod_name, None)
importlib.invalidate_caches()
`;
        const runnerWrapper = `
import os, sys, builtins, importlib, tracemalloc
os.environ['MPLBACKEND'] = 'Agg'
_cl_target_cwd = ${encodedCwd}
try:
    if not os.path.isdir(_cl_target_cwd):
        os.makedirs(_cl_target_cwd, exist_ok=True)
    os.chdir(_cl_target_cwd)
except Exception:
    os.makedirs('/workspace', exist_ok=True)
    os.chdir('/workspace')
if '/usr/lib/python' not in sys.path:
    sys.path.insert(0, '/usr/lib/python')
if '/workspace' not in sys.path:
    sys.path.insert(0, '/workspace')
if _cl_target_cwd != '/workspace' and _cl_target_cwd not in sys.path:
    sys.path.insert(0, _cl_target_cwd)
${evictWorkspaceModulesBlock}
_cl_captured_figures = []
_cl_figure_cap_warned = False
_CL_MAX_FIGURES = ${PYTHON_MAX_FIGURES_PER_RUN}
_CL_MAX_FIGURE_BYTES = ${PYTHON_MAX_FIGURE_BYTES}

def _cl_capture_pyplot_show(*args, **kwargs):
    global _cl_figure_cap_warned
    _plt = sys.modules.get('matplotlib.pyplot')
    if _plt is None:
        return
    try:
        _fignums = list(_plt.get_fignums())
    except Exception:
        return
    import io, base64, struct
    for _num in _fignums:
        _fig = _plt.figure(_num)
        try:
            if len(_cl_captured_figures) >= _CL_MAX_FIGURES:
                if not _cl_figure_cap_warned:
                    sys.stderr.write(f"Warning: Plot capture limit ({_CL_MAX_FIGURES} figures per run) reached; skipping additional figures.\\n")
                    _cl_figure_cap_warned = True
                continue
            _buf = io.BytesIO()
            try:
                _fig.savefig(_buf, format='png', dpi=getattr(_fig, 'dpi', 100), bbox_inches='tight')
            except Exception:
                _buf = io.BytesIO()
                _fig.savefig(_buf, format='png')
            _raw = _buf.getvalue()
            if len(_raw) > _CL_MAX_FIGURE_BYTES:
                _max_mb = _CL_MAX_FIGURE_BYTES // (1024 * 1024)
                sys.stderr.write(f"Warning: Figure {len(_cl_captured_figures) + 1} exceeded maximum size limit ({_max_mb} MB) and was skipped.\\n")
                continue
            _w = None
            _h = None
            if len(_raw) >= 24 and _raw[:8] == b'\\x89PNG\\r\\n\\x1a\\n':
                _w, _h = struct.unpack('>II', _raw[16:24])
            _title = ''
            try:
                _st = getattr(_fig, '_suptitle', None)
                if _st is not None and hasattr(_st, 'get_text'):
                    _title = str(_st.get_text() or '').strip()
                if not _title and hasattr(_fig, 'axes') and _fig.axes:
                    _ax0 = _fig.axes[0]
                    if hasattr(_ax0, 'get_title'):
                        _title = str(_ax0.get_title() or '').strip()
            except Exception:
                _title = ''
            _b64 = base64.b64encode(_raw).decode('ascii')
            _idx = len(_cl_captured_figures)
            _cl_captured_figures.append((_idx, _b64, _w, _h, _title))
            _emit_cb = globals().get('__cl_emit_figure__')
            if callable(_emit_cb):
                try:
                    _emit_cb(_idx, _b64, _w, _h, _title)
                except Exception:
                    pass
        finally:
            try:
                _plt.close(_fig)
            except Exception:
                pass

def _cl_patch_pyplot(_plt_mod):
    if _plt_mod is None:
        return
    if not hasattr(_plt_mod, '_cl_orig_show'):
        try:
            _plt_mod._cl_orig_show = getattr(_plt_mod, 'show', None)
        except Exception:
            pass
    try:
        _plt_mod.show = _cl_capture_pyplot_show
    except Exception:
        pass

if 'matplotlib.pyplot' in sys.modules:
    _cl_patch_pyplot(sys.modules['matplotlib.pyplot'])
if not any(getattr(_h, '_cl_mpl_hook', False) for _h in sys.meta_path):
    import importlib.util as _cl_importlib_util
    class _CodelabMatplotlibHook:
        _cl_mpl_hook = True
        def __init__(self):
            self._in_find = False
        def find_spec(self, fullname, path=None, target=None):
            if fullname != 'matplotlib.pyplot' or self._in_find:
                return None
            self._in_find = True
            try:
                spec = _cl_importlib_util.find_spec(fullname)
            finally:
                self._in_find = False
            if spec is None or spec.loader is None:
                return None
            orig_loader = spec.loader
            if getattr(orig_loader, '_cl_mpl_wrapped', False):
                return spec
            class _LoaderWrapper:
                _cl_mpl_wrapped = True
                def __getattr__(self, name):
                    return getattr(orig_loader, name)
                def create_module(self, s):
                    return orig_loader.create_module(s) if hasattr(orig_loader, 'create_module') else None
                def exec_module(self, module):
                    orig_loader.exec_module(module)
                    _cl_patch_pyplot(module)
            spec.loader = _LoaderWrapper()
            return spec
    sys.meta_path.insert(0, _CodelabMatplotlibHook())

try:
    import codelab_test as _cl_test_mod
    if hasattr(_cl_test_mod, '_reset_codelab_test'):
        _cl_test_mod._reset_codelab_test()
    if hasattr(_cl_test_mod, '_set_test_filter'):
        _cl_test_mod._set_test_filter(${encodedFilter})
except Exception:
    pass

_cl_orig_input = builtins.input
${prePromptedInteractive ? `builtins.input = lambda _prompt='': sys.stdin.readline().rstrip('\\r\\n')` : ''}
_cl_user_code = ${encodedCode}
_cl_ns = {'__name__': '__main__', '__file__': ${fileLabel}, '__builtins__': __builtins__}
tracemalloc.start()
try:
    exec(compile(_cl_user_code, ${fileLabel}, 'exec'), _cl_ns)
finally:
    builtins.input = _cl_orig_input
    _, _peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
`;
        try {
          await pyodide.runPythonAsync(runnerWrapper);
        } finally {
          if (hasGlobalsSet && pyodide.globals) {
            try {
              if (typeof pyodide.globals.delete === 'function') {
                pyodide.globals.delete('__cl_emit_figure__');
              } else if (typeof pyodide.globals.set === 'function') {
                pyodide.globals.set('__cl_emit_figure__', null);
              }
            } catch (err) {
              void err;
            }
          }
        }
        if (pyodide.globals && typeof pyodide.globals.get === 'function') {
          try {
            const rawPeak = pyodide.globals.get('_peak');
            if (typeof rawPeak === 'number' && rawPeak > 0) {
              peakMemoryBytes = rawPeak;
            }
          } catch (err) {
            void err;
          }
          if (!hasGlobalsSet && capturedFigures.length === 0) {
            try {
              const rawFigs = pyodide.globals.get('_cl_captured_figures');
              const figList =
                rawFigs && typeof (rawFigs as { toJs?: () => unknown }).toJs === 'function'
                  ? (rawFigs as { toJs: () => unknown }).toJs()
                  : rawFigs;
              if (Array.isArray(figList)) {
                for (const item of figList) {
                  if (Array.isArray(item) && item.length >= 2) {
                    recordCapturedFigure(item[1], item[2], item[3], item[4]);
                  } else if (item && typeof item === 'object') {
                    const obj = item as Record<string, unknown>;
                    recordCapturedFigure(obj.data ?? obj.base64, obj.width, obj.height, obj.title);
                  }
                }
              }
              if (rawFigs && typeof (rawFigs as { destroy?: () => void }).destroy === 'function') {
                (rawFigs as { destroy: () => void }).destroy();
              }
            } catch (err) {
              void err;
            }
          }
        }
      } else {
        // Mock Node/Bun execution
        if (req.source && /sys\.exit\(\s*(\d+)?\s*\)/.test(req.source)) {
          const m = req.source.match(/sys\.exit\(\s*(\d+)?\s*\)/);
          exitCode = m && m[1] !== undefined ? parseInt(m[1], 10) : 0;
          if (exitCode !== 0) {
            handleErr(`SystemExit: ${exitCode}\n`);
          }
        } else {
          handleOut(`[Python 3.12 Wasm]: Executed ${req.entry || 'snippet'}\n`);
        }
      }
    } catch (err: unknown) {
      const errMsg = getPythonErrorMessage(err);
      const isSystemExit = /SystemExit(?::\s*([0-9]+|None)?)?/.test(errMsg);
      if (isSystemExit) {
        const match = errMsg.match(/SystemExit(?::\s*([0-9]+))?/);
        exitCode = match && match[1] !== undefined ? parseInt(match[1], 10) : 0;
        if (exitCode !== 0) {
          handleErr(errMsg + '\n');
        }
      } else {
        exitCode = 1;
        handleErr(errMsg + '\n');
      }
    }

    // 2. Selectively sync back changed/new files from Pyodide FS into VFS + propagate Python deletions
    const vfsChanges: PythonVfsChanges = {
      createdDirs: [],
      modifiedFiles: {},
      deletedFiles: []
    };
    const postPyFs = pyodide.FS;
    if (vfs && postPyFs && typeof postPyFs.readdir === 'function') {
      const pyFs = postPyFs;
      const readdir = postPyFs.readdir.bind(postPyFs);
      const pyFilesAfter = new Set<string>();
      const syncBackPyodideDir = (dirPath: string) => {
        try {
          const entries = readdir(dirPath);
          for (const f of entries) {
            if (!f || f === '.' || f === '..') continue;
            const p = `${dirPath}/${f}`;
            try {
              let isDir = false;
              let st: PyodideFsStatLike | null = null;
              if (typeof pyFs.stat === 'function') {
                st = pyFs.stat(p);
                if (typeof pyFs.isDir === 'function') {
                  isDir = Boolean(pyFs.isDir(st.mode));
                }
              }
              if (isDir) {
                const existedInVfs =
                  typeof vfs.existsSync === 'function' ? vfs.existsSync(p) : false;
                if (!existedInVfs) {
                  vfsChanges.createdDirs.push(p);
                  if (typeof vfs.mkdirSync === 'function') {
                    vfs.mkdirSync(p, { recursive: true });
                  }
                }
                syncBackPyodideDir(p);
              } else {
                pyFilesAfter.add(p);
                const prevSnap = syncState.syncedFiles.get(p);
                if (prevSnap && st) {
                  const mtimeMs = getPyodideStatMtimeMs(st);
                  if (
                    typeof st.size === 'number' &&
                    st.size === prevSnap.size &&
                    mtimeMs !== null &&
                    mtimeMs < execStartMs
                  ) {
                    continue;
                  }
                }
                const rawBytes = pyFs.readFile(p);
                const bytes = toPythonBytes(rawBytes);
                const nextSnap = createSyncedFileSnapshot(bytes);
                if (
                  prevSnap &&
                  prevSnap.size === nextSnap.size &&
                  prevSnap.hash1 === nextSnap.hash1 &&
                  prevSnap.hash2 === nextSnap.hash2
                ) {
                  continue;
                }
                const parentDir = p.slice(0, p.lastIndexOf('/')) || '/workspace';
                if (typeof vfs.mkdirSync === 'function' && !vfs.existsSync(parentDir)) {
                  vfs.mkdirSync(parentDir, { recursive: true });
                }
                vfs.writeFileSync(p, bytes);
                syncState.syncedFiles.set(p, nextSnap);
                vfsChanges.modifiedFiles[p] = bytes;
              }
            } catch (err) {
              void err;
            }
          }
        } catch (err) {
          void err;
        }
      };
      syncBackPyodideDir('/workspace');

      for (const existedBefore of Array.from(syncState.syncedFiles.keys())) {
        if (!pyFilesAfter.has(existedBefore)) {
          if (typeof vfs.unlinkSync === 'function') {
            try {
              vfs.unlinkSync(existedBefore);
              vfsChanges.deletedFiles.push(existedBefore);
            } catch (err) {
              void err;
            }
          }
          syncState.syncedFiles.delete(existedBefore);
        }
      }

      if (typeof vfs._getRevision === 'function') {
        syncState.lastSyncedRevision = vfs._getRevision();
      }
    }

    const durationMs = performance.now() - start;

    return {
      ok: exitCode === 0,
      exitCode,
      stdout: stdoutAcc,
      stderr: stderrAcc,
      peakMemoryBytes,
      durationMs,
      testResults,
      vfsChanges,
      figures: capturedFigures.length > 0 ? capturedFigures : undefined
    };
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
