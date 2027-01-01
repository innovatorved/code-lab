/**
 * Standalone lazy runtime chunk for Source Control (SCM), GitHub Clone,
 * Merge Conflict resolution, and `src/scm.ts`.
 * Bundled to `dist/chunks/scm-panel.js` by `tools/bundle.js` and loaded
 * on demand by `src/workbench.ts`.
 *
 * Note: `dist/chunks/isogit-runtime.js` remains its own separate lazy dependency
 * and is NOT bundled inside `dist/chunks/scm-panel.js`.
 */

import * as CodeLabScm from '../scm';
import { SCM_PANEL_METHODS } from '../workbench/scm-panel-methods';

export * from '../scm';
export { CodeLabScm, SCM_PANEL_METHODS };

export default {
  CodeLabScm,
  SCM_PANEL_METHODS
};
