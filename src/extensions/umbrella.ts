import {
  captureCurrentScriptSrc,
  loadBrowserScriptChunk,
  loadNodeChunkAsync,
  loadNodeChunkSync,
  resolveChunkUrl
} from '../chunk-loader';

export { guidedLabExtension } from './guided-lab';
export { javascriptExtension } from './javascript';
export { typescriptExtension } from './typescript';

const _capturedUmbrellaExtScriptSrc = captureCurrentScriptSrc();

type ExtensionFactoryFn = (workbenchOrOptions?: unknown, maybeOptions?: unknown) => unknown;

interface LazyExtensionModule {
  factory: ExtensionFactoryFn;
  raw: Record<string, unknown>;
}

interface LazyExtensionConfig {
  pluginName: string;
  exportName: 'cppExtension' | 'pythonExtension';
  globalName: 'CodeLabCpp' | 'CodeLabPython';
  relativeJsPath: 'extensions/cpp.js' | 'extensions/python.js';
  relativeEsmPath: 'extensions/cpp.esm.js' | 'extensions/python.esm.js';
  overrideGlobalKey: '__CODELAB_CPP_EXT_URL__' | '__CODELAB_PYTHON_EXT_URL__';
  dataAttr: 'data-codelab-ext-cpp' | 'data-codelab-ext-python';
  subpathImport:
    '@innovatorved/code-lab/extensions/cpp' | '@innovatorved/code-lab/extensions/python';
}

export interface LazyExtensionFactory {
  (workbenchOrOptions?: unknown, maybeOptions?: unknown): unknown;
  load: (explicitUrl?: string) => Promise<Record<string, unknown> | null>;
  isLoaded: () => boolean;
}

function isWorkbenchLike(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.use === 'function' ||
    typeof rec.setLanguage === 'function' ||
    typeof rec.getDiagnostics === 'function' ||
    rec.enabledLanguages instanceof Set ||
    (rec.files !== null && typeof rec.files === 'object') ||
    (rec.shell !== null && typeof rec.shell === 'object')
  );
}

function createLazyExtension(config: LazyExtensionConfig): LazyExtensionFactory {
  let cached: LazyExtensionModule | null = null;
  let inFlight: Promise<LazyExtensionModule | null> | null = null;

  function unwrap(mod: unknown): LazyExtensionModule | null {
    if (!mod || typeof mod !== 'object') return null;
    const rec = mod as Record<string, unknown>;
    const fn =
      typeof rec[config.exportName] === 'function'
        ? (rec[config.exportName] as ExtensionFactoryFn)
        : typeof rec.default === 'function'
          ? (rec.default as ExtensionFactoryFn)
          : null;
    if (!fn) return null;
    return { factory: fn, raw: rec };
  }

  function readGlobal(): LazyExtensionModule | null {
    if (cached) return cached;
    const g = globalThis as unknown as Record<string, unknown>;
    const resolved = unwrap(g[config.globalName]);
    if (resolved) {
      cached = resolved;
    }
    return resolved;
  }

  function loadSync(): LazyExtensionModule | null {
    const existing = readGlobal();
    if (existing) return existing;
    const loaded = loadNodeChunkSync<LazyExtensionModule>(
      config.relativeJsPath,
      unwrap,
      readGlobal
    );
    if (loaded) {
      cached = loaded;
      const g = globalThis as unknown as Record<string, unknown>;
      g[config.globalName] = loaded.raw;
    }
    return loaded;
  }

  function loadModule(explicitUrl?: string): Promise<LazyExtensionModule | null> {
    const sync = loadSync();
    if (sync) return Promise.resolve(sync);
    if (inFlight && !explicitUrl) return inFlight;

    const run = async (): Promise<LazyExtensionModule | null> => {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const url = resolveChunkUrl(`./${config.relativeJsPath}`, {
          explicitUrl,
          globalOverrideKey: config.overrideGlobalKey,
          capturedScriptSrc: _capturedUmbrellaExtScriptSrc,
          defaultFallbackPath: `/dist/${config.relativeJsPath}`
        });
        const loaded = await loadBrowserScriptChunk<LazyExtensionModule>(url, {
          dataAttr: config.dataAttr,
          readGlobal
        });
        if (loaded) {
          cached = loaded;
          return loaded;
        }
        return null;
      }

      const nodeLoaded = await loadNodeChunkAsync<LazyExtensionModule>(
        config.relativeEsmPath,
        unwrap,
        readGlobal
      );
      if (nodeLoaded) {
        cached = nodeLoaded;
        const g = globalThis as unknown as Record<string, unknown>;
        g[config.globalName] = nodeLoaded.raw;
      }
      return nodeLoaded;
    };

    const promise = run().finally(() => {
      if (!explicitUrl) {
        inFlight = null;
      }
    });
    if (!explicitUrl) {
      inFlight = promise;
    }
    return promise;
  }

  function activateOnWorkbench(workbench: Record<string, unknown>, options?: unknown): unknown {
    const sync = loadSync();
    if (sync) {
      return sync.factory(workbench, options);
    }
    return loadModule().then((loaded) => {
      if (!loaded) {
        const showToast = workbench._showToast as
          | ((
              msg: string,
              kind?: string,
              opts?: { actionLabel?: string; onAction?: () => void }
            ) => void)
          | undefined;
        showToast?.(
          `Failed to load ${config.exportName === 'cppExtension' ? 'C++' : 'Python'} extension.`,
          'error',
          { actionLabel: 'Retry', onAction: () => void activateOnWorkbench(workbench, options) }
        );
        return null;
      }
      const result = loaded.factory(workbench, options);
      if (
        workbench.enabledLanguages instanceof Set &&
        (workbench.enabledLanguages as Set<unknown>).size > 1
      ) {
        workbench.hasMultipleLanguages = true;
      }
      if (typeof workbench._refreshToolbarAndTabs === 'function') {
        (workbench._refreshToolbarAndTabs as () => void)();
      } else if (typeof workbench._refreshLanguageSwitcher === 'function') {
        (workbench._refreshLanguageSwitcher as () => void)();
      }
      if (!workbench._isBooting && typeof workbench._lintAllWorkspaceFiles === 'function') {
        (workbench._lintAllWorkspaceFiles as () => void)();
      }
      return result;
    });
  }

  const factory = function lazyExtension(
    workbenchOrOptions?: unknown,
    maybeOptions?: unknown
  ): unknown {
    // 1. Direct activation: ext(workbench, opts)
    if (isWorkbenchLike(workbenchOrOptions)) {
      return activateOnWorkbench(workbenchOrOptions, maybeOptions);
    }

    // 2. Headless creation: ext(null, opts)
    if (workbenchOrOptions === null) {
      const sync = loadSync();
      if (sync) {
        return sync.factory(null, maybeOptions);
      }
      throw new Error(
        `[CodeLab] ${config.exportName}(null, options) requires the standalone extension chunk. ` +
          `Call await CodeLab.extensions.${config.exportName === 'cppExtension' ? 'cpp' : 'python'}.load() ` +
          `or import from "${config.subpathImport}" first.`
      );
    }

    // 3. Plugin factory: ext(options) -> { name, install(wb, extraOpts) }
    const baseOpts =
      workbenchOrOptions && typeof workbenchOrOptions === 'object'
        ? (workbenchOrOptions as Record<string, unknown>)
        : {};
    return {
      name: config.pluginName,
      install(workbench: unknown, extraOpts?: unknown): unknown {
        const merged =
          extraOpts && typeof extraOpts === 'object'
            ? { ...baseOpts, ...(extraOpts as Record<string, unknown>) }
            : baseOpts;
        if (isWorkbenchLike(workbench)) {
          return activateOnWorkbench(workbench, merged);
        }
        return null;
      }
    };
  } as LazyExtensionFactory;

  factory.load = async (explicitUrl?: string): Promise<Record<string, unknown> | null> => {
    const loaded = await loadModule(explicitUrl);
    return loaded ? loaded.raw : null;
  };
  factory.isLoaded = (): boolean => readGlobal() !== null;

  return factory;
}

export const cppExtension: LazyExtensionFactory = createLazyExtension({
  pluginName: 'cpp-wasi',
  exportName: 'cppExtension',
  globalName: 'CodeLabCpp',
  relativeJsPath: 'extensions/cpp.js',
  relativeEsmPath: 'extensions/cpp.esm.js',
  overrideGlobalKey: '__CODELAB_CPP_EXT_URL__',
  dataAttr: 'data-codelab-ext-cpp',
  subpathImport: '@innovatorved/code-lab/extensions/cpp'
});

export const pythonExtension: LazyExtensionFactory = createLazyExtension({
  pluginName: 'python-wasi',
  exportName: 'pythonExtension',
  globalName: 'CodeLabPython',
  relativeJsPath: 'extensions/python.js',
  relativeEsmPath: 'extensions/python.esm.js',
  overrideGlobalKey: '__CODELAB_PYTHON_EXT_URL__',
  dataAttr: 'data-codelab-ext-python',
  subpathImport: '@innovatorved/code-lab/extensions/python'
});
