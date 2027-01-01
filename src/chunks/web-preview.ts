/**
 * Standalone lazy runtime chunk for Web Preview, Ports, Network Inspector,
 * Port Toasts, `src/csp.ts`, and scoped Web Preview CSS style injection.
 * Bundled to `dist/chunks/web-preview.js` by `tools/bundle.js` and loaded
 * on demand by `src/workbench.ts`.
 */

import * as CodeLabCsp from '../csp';
import { WEB_PREVIEW_METHODS } from '../workbench/web-preview-methods';

declare const __CODELAB_WEB_PREVIEW_CSS__: string | undefined;

export const WEB_PREVIEW_CSS: string =
  typeof __CODELAB_WEB_PREVIEW_CSS__ === 'string' ? __CODELAB_WEB_PREVIEW_CSS__ : '';

const WEB_PREVIEW_STYLE_ID = 'codelab-web-preview-styles';

export function ensureWebPreviewStylesInjected(): boolean {
  if (!WEB_PREVIEW_CSS) return false;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return false;
  }
  try {
    if (
      typeof document.getElementById === 'function' &&
      document.getElementById(WEB_PREVIEW_STYLE_ID)
    ) {
      return true;
    }
    const style = document.createElement('style');
    style.id = WEB_PREVIEW_STYLE_ID;
    style.setAttribute('data-codelab-web-preview-styles', 'true');
    style.textContent = WEB_PREVIEW_CSS;
    const target = document.head || document.documentElement || document.body;
    if (!target || typeof target.appendChild !== 'function') {
      return false;
    }
    target.appendChild(style);
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

// Automatically inject scoped Web Preview CSS once when this lazy chunk loads in a browser.
ensureWebPreviewStylesInjected();

export * from '../csp';
export { CodeLabCsp, WEB_PREVIEW_METHODS };

export default {
  CodeLabCsp,
  WEB_PREVIEW_METHODS,
  WEB_PREVIEW_CSS,
  ensureWebPreviewStylesInjected
};
