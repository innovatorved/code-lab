/**
 * Standalone lazy runtime chunk for `@xterm/xterm` + addons.
 * Bundled to `dist/chunks/xterm-runtime.js` by `tools/bundle.js` and loaded
 * on demand by `src/workbench/xterm-adapter.ts`.
 */

import { Terminal } from '@xterm/xterm/lib/xterm.mjs';
import { FitAddon } from '@xterm/addon-fit/lib/addon-fit.mjs';
import { SearchAddon } from '@xterm/addon-search/lib/addon-search.mjs';
import { WebLinksAddon } from '@xterm/addon-web-links/lib/addon-web-links.mjs';

export { Terminal, FitAddon, SearchAddon, WebLinksAddon };
export default { Terminal, FitAddon, SearchAddon, WebLinksAddon };
