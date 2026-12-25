/**
 * Standalone lazy runtime chunk for `isomorphic-git` and the browser `buffer`
 * polyfill. Bundled to `dist/chunks/isogit-runtime.js` by `tools/bundle.js`
 * and loaded on demand by `src/scm.ts`.
 */

import { Buffer as BrowserBuffer } from 'buffer';
import {
  init,
  add,
  commit,
  currentBranch,
  listBranches,
  log
} from 'isomorphic-git';

if (typeof globalThis !== 'undefined') {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.Buffer === 'undefined') {
    g.Buffer = BrowserBuffer;
  }
}

export {
  BrowserBuffer as Buffer,
  init,
  add,
  commit,
  currentBranch,
  listBranches,
  log
};

export default {
  Buffer: BrowserBuffer,
  init,
  add,
  commit,
  currentBranch,
  listBranches,
  log
};
