import {
  GuidedLabExtensionOptions,
  GuidedLabExtensionOptionsSchema
} from '../schemas';

/**
 * Guided Lab Extension for CodeLab
 *
 * Provides TutorialKit / Codedamn-style interactive curriculum challenges:
 * - Step-by-step instructions pane with architectural notes & hints
 * - 'Guided Challenge' vs 'Reference Sandbox' mode switcher
 * - 'Verify Step' test runner for targeted validation
 * - Reference solution diff viewer
 * - Multi-language (JS/TS) curriculum switching
 */
/** The slice of `CodeLabWorkbench` touched by the Guided Lab extension. */
export interface GuidedLabWorkbenchHost {
  hasGuidedLab?: boolean;
  steps?: GuidedLabExtensionOptions['steps'];
  mode?: GuidedLabExtensionOptions['mode'];
  activeStepIndex?: number;
  guidedConfig?: Partial<GuidedLabExtensionOptions> & Record<string, unknown>;
  enabledLanguages?: Set<string>;
  hasMultipleLanguages?: boolean;
  container?: unknown;
  _renderShell?: () => unknown;
  _bindEvents?: () => unknown;
  _renderFileLists?: () => unknown;
}

export function guidedLabExtension<T extends GuidedLabWorkbenchHost>(
  workbench: T,
  options: Partial<GuidedLabExtensionOptions> = {}
): T {
  const parsed = GuidedLabExtensionOptionsSchema.partial().parse(options);

  workbench.hasGuidedLab = true;
  if (parsed.steps && parsed.steps.length > 0) {
    workbench.steps = parsed.steps;
  }
  if (parsed.mode) {
    workbench.mode = parsed.mode;
  }
  if (typeof parsed.stepIndex === 'number') {
    workbench.activeStepIndex = parsed.stepIndex;
  }

  workbench.guidedConfig = {
    ...workbench.guidedConfig,
    ...parsed,
    steps: workbench.steps
  };

  if (!workbench.enabledLanguages || !(workbench.enabledLanguages instanceof Set)) {
    workbench.enabledLanguages = new Set(['js']);
  }

  if (parsed.tsStarterFiles || parsed.tsSolutionFiles || parsed.tsFiles) {
    workbench.enabledLanguages.add('ts');
    workbench.hasMultipleLanguages = true;
  }

  if (parsed.cppStarterFiles || parsed.cppSolutionFiles || parsed.cppFiles) {
    workbench.enabledLanguages.add('cpp');
    workbench.hasMultipleLanguages = true;
  }

  if (parsed.pyStarterFiles || parsed.pySolutionFiles || parsed.pyFiles) {
    workbench.enabledLanguages.add('py');
    workbench.hasMultipleLanguages = true;
  }

  if (typeof workbench._renderShell === 'function' && workbench.container) {
    workbench._renderShell();
    if (typeof workbench._bindEvents === 'function') {
      workbench._bindEvents();
    }
    if (typeof workbench._renderFileLists === 'function') {
      workbench._renderFileLists();
    }
  }

  return workbench;
}

export default guidedLabExtension;
