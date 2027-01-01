/**
 * @innovatorved/code-lab — Workbench Subsystem Entrypoint
 *
 * Keeps only eager workbench helpers and lightweight lazy chunk loaders in the
 * umbrella bundle (`dist/code-lab.js`). Heavy subsystems (`xterm-adapter.ts`,
 * `diff-editor.ts`, and `intellisense.ts`) are loaded on demand from
 * `dist/chunks/{xterm-runtime,diff-editor,intellisense}.js`.
 */

export * from '../chunk-loader';
export * from './icons';
export * from './diff-loader';
export * from './command-palette';
export * from './share';
export * from './editor';
export * from './xterm-loader';
export * from './intellisense-meta';
export * from './templates';
export * from './explorer-tree';
export * from './a11y-controls';
export * from './web-preview-loader';
export * from './scm-panel-loader';

export type * from './diff-editor';
export type { XtermAdapterOptions } from './xterm-adapter';
export type {
  CodeLabSymbolItem,
  SymbolKindName,
  WorkspaceAtaControllerOptions,
  WorkspaceFilesGetter
} from './intellisense';

import * as chunkLoader from '../chunk-loader';
import * as icons from './icons';
import * as diffLoader from './diff-loader';
import * as commandPalette from './command-palette';
import * as share from './share';
import * as editor from './editor';
import * as xtermLoader from './xterm-loader';
import * as intellisenseMeta from './intellisense-meta';
import * as templates from './templates';
import * as explorerTree from './explorer-tree';
import * as a11yControls from './a11y-controls';
import * as webPreviewLoader from './web-preview-loader';
import * as scmPanelLoader from './scm-panel-loader';

export const CodeLabWorkbenchComponents = {
  ...chunkLoader,
  ...icons,
  ...diffLoader,
  ...commandPalette,
  ...share,
  ...editor,
  ...xtermLoader,
  ...intellisenseMeta,
  ...templates,
  ...explorerTree,
  ...a11yControls,
  ...webPreviewLoader,
  ...scmPanelLoader
};
