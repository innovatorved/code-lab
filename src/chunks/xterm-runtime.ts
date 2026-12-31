/**
 * Standalone lazy runtime chunk for `@xterm/xterm`, addons, `XtermTerminalEngine`,
 * `getXtermTheme`, and minified `xterm.css` style injection.
 * Bundled to `dist/chunks/xterm-runtime.js` by `tools/bundle.js` and loaded
 * on demand when the workbench activates xterm.
 */

import { Terminal } from '@xterm/xterm/lib/xterm.mjs';
import { FitAddon } from '@xterm/addon-fit/lib/addon-fit.mjs';
import { SearchAddon } from '@xterm/addon-search/lib/addon-search.mjs';
import { WebLinksAddon } from '@xterm/addon-web-links/lib/addon-web-links.mjs';
import { XtermTerminalEngine, getXtermTheme } from '../workbench/xterm-adapter';

declare const __CODELAB_XTERM_CSS__: string | undefined;

export const XTERM_CSS: string =
  typeof __CODELAB_XTERM_CSS__ === 'string' ? __CODELAB_XTERM_CSS__ : '';

const XTERM_STYLE_ID = 'codelab-xterm-styles';

export function ensureXtermStylesInjected(): boolean {
  if (!XTERM_CSS) return false;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  try {
    if (typeof document.getElementById === 'function' && document.getElementById(XTERM_STYLE_ID)) {
      return true;
    }
    const style = document.createElement('style');
    style.id = XTERM_STYLE_ID;
    style.setAttribute('data-codelab-xterm-styles', 'true');
    style.textContent = XTERM_CSS;
    const target = document.head || document.documentElement || document.body;
    if (!target || typeof target.appendChild !== 'function') {
      return false;
    }
    target.appendChild(style);
    return true;
  } catch (_err) {
    void _err;
    return false;
  }
}

// Automatically inject xterm.css once when this lazy chunk loads in a browser.
ensureXtermStylesInjected();

export { Terminal, FitAddon, SearchAddon, WebLinksAddon, XtermTerminalEngine, getXtermTheme };

export default {
  Terminal,
  FitAddon,
  SearchAddon,
  WebLinksAddon,
  XtermTerminalEngine,
  getXtermTheme,
  XTERM_CSS,
  ensureXtermStylesInjected
};
