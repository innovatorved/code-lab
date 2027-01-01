export {
  type IDisposable,
  isDisposable,
  toDisposable,
  DisposableStore,
  MutableDisposable
} from './disposable';

export {
  type Event,
  type EventListener,
  type EventTraceRecord,
  type EventMonitorHook,
  type EmitterOptions,
  Emitter,
  EventUtils,
  setGlobalEventMonitor
} from './events';

export {
  type ServiceId,
  type ServiceFactory,
  type IServiceContainer,
  createServiceId,
  ServiceContainer
} from './di';

export {
  type CodeLabErrorCode,
  type CodeLabErrorOptions,
  type LogLevel,
  type LogEntry,
  type ILogger,
  type LoggerOptions,
  CodeLabError,
  isCodeLabError,
  Logger
} from './errors';

export {
  type GlobToRegExpOptions,
  type MatchGlobLinearOptions,
  type NormalizeWorkspacePathOptions,
  PosixPath,
  WORKSPACE_ROOT,
  normalizeWorkspacePath,
  MAX_GLOB_PATTERN_LENGTH,
  normalizeGlobPattern,
  matchGlobLinear,
  globToRegExp,
  matchesGlob
} from './path';

export { type ContributionChangeEvent, ContributionRegistry } from './registry';

export { escapeHtml } from './html';

export {
  type IAriaElementAdapter,
  type ComboboxAriaOptions,
  type ComboboxSyncOptions,
  type ComboboxCollapseOptions,
  ComboboxAriaController,
  createComboboxAriaController
} from './combobox-aria';

export {
  type TabEscapeKeyEventLike,
  type TabEscapeTrigger,
  type TabEscapeChangeReason,
  type TabEscapeAction,
  type TabEscapeKeyOptions,
  type TabEscapeOptions,
  type TabEscapeController,
  getTabEscapeInstruction,
  isImeComposingEvent,
  updateAriaDescribedByTokens,
  createTabEscapeController
} from './tab-escape';

export {
  type NormalizeVersionRangeOptions,
  type NormalizedVersionRangeResult,
  type NormalizeSubpathOptions,
  type CdnPackageUrlOptions,
  type NpmSpecHelpers,
  DEFAULT_ALLOWED_CDN_ORIGINS,
  createNpmSpecHelpers,
  isValidNpmPackageName,
  isValidResolvedNpmVersion,
  isValidNpmVersionRange,
  normalizeNpmVersionRange,
  normalizeNpmSubpath,
  isValidNpmSubpath,
  buildCdnPackageUrl
} from './npm-spec';

export {
  RASTER_IMAGE_MIME_BY_EXT,
  RASTER_IMAGE_EXTENSIONS,
  getRasterImageMimeType,
  isAllowlistedRasterImage
} from './raster';
