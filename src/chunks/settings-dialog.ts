/**
 * Standalone lazy chunk for `SettingsDialogController` and its lazy-injected styles.
 * Bundled to `dist/chunks/settings-dialog.js` by `tools/bundle.js` and loaded on demand
 * by `src/workbench.ts`.
 */

import {
  SETTINGS_COMPONENT_CSS,
  ensureSettingsStylesInjected,
  SettingsDialogController
} from '../../packages/ui/src/settings-dialog';

export type {
  SettingsScope,
  SettingsInlineMountOptions,
  SettingsOpenOptions,
  SettingsResetAllConfirmationInfo,
  SettingsDialogOptions
} from '../../packages/ui/src/settings-dialog';

export { SETTINGS_COMPONENT_CSS, ensureSettingsStylesInjected, SettingsDialogController };

export default {
  SETTINGS_COMPONENT_CSS,
  ensureSettingsStylesInjected,
  SettingsDialogController
};
