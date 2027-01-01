'use strict';

/**
 * Shared esbuild plugin and metafile deduplication audit for lazy runtime chunks.
 *
 * Redirects modules already provided by the umbrella bundle (`dist/code-lab.js`)
 * on `globalThis` (`CodeLabWorkbenchComponents`, `CodeLabModular`, `CodeLabHtml`,
 * `CodeLabTerminalLineController`) to tiny virtual runtime global shims so lazy
 * chunks never duplicate umbrella code.
 */

const fs = require('node:fs');
const path = require('node:path');

const UMBRELLA_BARE_SPECIFIERS = {
  '@code-lab/core': 'CodeLabModular',
  '@code-lab/commands': 'CodeLabModular',
  '@code-lab/settings': 'CodeLabModular'
};

const UMBRELLA_EXACT_REL_PATHS = {
  'src/chunk-loader.ts': 'CodeLabWorkbenchComponents',
  'src/workbench/icons.ts': 'CodeLabWorkbenchComponents',
  'src/workbench/intellisense-meta.ts': 'CodeLabWorkbenchComponents',
  'src/workbench/xterm-loader.ts': 'CodeLabWorkbenchComponents',
  'src/html.ts': 'CodeLabHtml',
  'src/terminal-line-controller.ts': 'CodeLabTerminalLineController',
  'packages/ui/src/modal-dialog.ts': 'CodeLabModular',
  'packages/ui/src/tablist-controller.ts': 'CodeLabModular',
  'packages/ui/src/html.ts': 'CodeLabModular'
};

const UMBRELLA_PREFIX_GLOBALS = [
  ['packages/core/src/', 'CodeLabModular'],
  ['packages/commands/src/', 'CodeLabModular'],
  ['packages/settings/src/', 'CodeLabModular']
];

const FORBIDDEN_UMBRELLA_PLUMBING_PATHS = new Set([
  'src/chunk-loader.ts',
  'src/workbench/chunk-bridge.ts'
]);

function toPosixRelPath(pkgDir, absPath) {
  return path.relative(pkgDir, absPath).split(path.sep).join('/');
}

function resolveFileCandidate(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.js`,
    path.join(basePath, 'index.ts')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function resolveUmbrellaGlobalForRelPath(relPath) {
  const normalized = relPath.split(path.sep).join('/');
  if (Object.hasOwn(UMBRELLA_EXACT_REL_PATHS, normalized)) {
    return UMBRELLA_EXACT_REL_PATHS[normalized];
  }
  for (const [prefix, globalName] of UMBRELLA_PREFIX_GLOBALS) {
    if (normalized.startsWith(prefix)) {
      return globalName;
    }
  }
  return null;
}

function isUmbrellaOwnedModule(relPath) {
  const normalized = relPath.split(path.sep).join('/');
  return (
    resolveUmbrellaGlobalForRelPath(normalized) !== null ||
    FORBIDDEN_UMBRELLA_PLUMBING_PATHS.has(normalized)
  );
}

function createUmbrellaExternalsPlugin(pkgDir) {
  return {
    name: 'codelab-umbrella-externals',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (Object.hasOwn(UMBRELLA_BARE_SPECIFIERS, args.path)) {
          return {
            path: UMBRELLA_BARE_SPECIFIERS[args.path],
            namespace: 'codelab-umbrella-global'
          };
        }
        if (!args.path.startsWith('.') || !args.resolveDir) {
          return null;
        }
        const resolved = resolveFileCandidate(path.resolve(args.resolveDir, args.path));
        if (!resolved) {
          return null;
        }
        const relPath = toPosixRelPath(pkgDir, resolved);
        const globalName = resolveUmbrellaGlobalForRelPath(relPath);
        if (!globalName) {
          return null;
        }
        return {
          path: globalName,
          namespace: 'codelab-umbrella-global'
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'codelab-umbrella-global' }, (args) => {
        const globalName = args.path;
        const safeName = JSON.stringify(globalName);
        return {
          loader: 'js',
          contents: [
            `const _g = typeof globalThis !== "undefined" ? globalThis[${safeName}] : undefined;`,
            `if (!_g) {`,
            `  throw new Error("[CodeLab] Lazy chunk requires globalThis." + ${safeName} + " to be initialized by dist/code-lab.js before loading.");`,
            `}`,
            `module.exports = _g;`
          ].join('\n')
        };
      });
    }
  };
}

function auditLazyChunkMetafiles(chunkMetafiles) {
  const duplicates = [];
  let totalDuplicatedBytes = 0;

  for (const { chunkName, metafile } of chunkMetafiles) {
    if (!metafile || !metafile.outputs) continue;
    for (const outputMeta of Object.values(metafile.outputs)) {
      const inputs = outputMeta.inputs || {};
      for (const [inputPath, info] of Object.entries(inputs)) {
        const normalized = inputPath.split(path.sep).join('/');
        if (isUmbrellaOwnedModule(normalized)) {
          const bytes = typeof info.bytesInOutput === 'number' ? info.bytesInOutput : 0;
          totalDuplicatedBytes += bytes;
          duplicates.push({
            chunkName,
            inputPath: normalized,
            bytesInOutput: bytes
          });
        }
      }
    }
  }

  return {
    totalDuplicatedBytes,
    duplicates
  };
}

function assertNoUmbrellaDuplication(chunkMetafiles) {
  const report = auditLazyChunkMetafiles(chunkMetafiles);
  if (report.duplicates.length > 0) {
    const details = report.duplicates
      .map((d) => `  - ${d.chunkName}: ${d.inputPath} (${d.bytesInOutput} B)`)
      .join('\n');
    throw new Error(
      `Lazy chunk duplication detected (${report.totalDuplicatedBytes} B across ${report.duplicates.length} umbrella module(s)):\n${details}`
    );
  }
  return report;
}

module.exports = {
  UMBRELLA_BARE_SPECIFIERS,
  UMBRELLA_EXACT_REL_PATHS,
  UMBRELLA_PREFIX_GLOBALS,
  FORBIDDEN_UMBRELLA_PLUMBING_PATHS,
  resolveUmbrellaGlobalForRelPath,
  isUmbrellaOwnedModule,
  createUmbrellaExternalsPlugin,
  auditLazyChunkMetafiles,
  assertNoUmbrellaDuplication
};
