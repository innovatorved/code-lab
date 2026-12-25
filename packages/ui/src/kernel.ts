import {
  CommandRegistry,
  ContextKeyService,
  ICommandRegistryId,
  IContextKeyServiceId,
  IKeybindingServiceId,
  KeybindingService,
  type ICommandRegistry,
  type IContextKeyService,
  type IKeybindingService
} from '@code-lab/commands';
import {
  DisposableStore,
  Logger,
  ServiceContainer,
  setGlobalEventMonitor,
  type EventTraceRecord,
  type IDisposable,
  type ILogger
} from '@code-lab/core';
import {
  FileSystemService,
  IFileSystemServiceId,
  MemoryBackend,
  type IFsBackend,
  type IFileSystemService
} from '@code-lab/fs';
import {
  ConfigurationService,
  IConfigurationServiceId,
  type IConfigurationService
} from '@code-lab/settings';
import {
  IPluginRegistryId,
  PluginRegistry,
  type IPluginRegistry
} from './plugin-registry';
import {
  IThemeServiceId,
  ThemeService,
  type IThemeService
} from './themes';

export interface CodeLabKernelOptions {
  readonly instanceId?: string;
  readonly fsBackend?: 'memory' | IFsBackend;
  readonly initialFiles?: Readonly<Record<string, string>>;
  readonly logLevel?: 'debug' | 'info' | 'warn' | 'error' | 'silent';
}

export interface CodeLabKernel extends IDisposable {
  readonly instanceId: string;
  readonly container: ServiceContainer;
  readonly logger: ILogger;
  readonly fs: IFileSystemService;
  readonly configuration: IConfigurationService;
  readonly contextKeys: IContextKeyService;
  readonly commands: ICommandRegistry;
  readonly keybindings: IKeybindingService;
  readonly themes: IThemeService;
  readonly plugins: IPluginRegistry;
  getRecentEvents(): readonly EventTraceRecord[];
}

export function createCodeLabKernel(options: CodeLabKernelOptions = {}): CodeLabKernel {
  const instanceId = options.instanceId ?? `cl-${Math.random().toString(36).slice(2, 10)}`;
  const disposables = new DisposableStore();
  const container = new ServiceContainer();
  const logger = new Logger({ scope: instanceId, level: options.logLevel ?? 'warn' });

  const recentEvents: EventTraceRecord[] = [];
  disposables.add(
    setGlobalEventMonitor((rec) => {
      recentEvents.push(rec);
      if (recentEvents.length > 100) {
        recentEvents.splice(0, recentEvents.length - 100);
      }
    })
  );

  const backend: IFsBackend =
    typeof options.fsBackend === 'object' && options.fsBackend !== null
      ? options.fsBackend
      : new MemoryBackend();

  container.registerSingleton(IFileSystemServiceId, () => {
    const svc = new FileSystemService(backend);
    if (options.initialFiles) {
      svc.loadRecord(options.initialFiles, '/workspace');
    }
    return svc;
  });
  container.registerSingleton(IConfigurationServiceId, () => new ConfigurationService(true));
  container.registerSingleton(IContextKeyServiceId, () => new ContextKeyService());
  container.registerSingleton(ICommandRegistryId, () => new CommandRegistry());
  container.registerSingleton(
    IKeybindingServiceId,
    (c) => new KeybindingService(c.get(IContextKeyServiceId))
  );
  container.registerSingleton(IThemeServiceId, () => new ThemeService());
  container.registerSingleton(
    IPluginRegistryId,
    (c) =>
      new PluginRegistry({
        commands: c.get(ICommandRegistryId),
        configuration: c.get(IConfigurationServiceId),
        keybindings: c.get(IKeybindingServiceId),
        themes: c.get(IThemeServiceId),
        logger
      })
  );

  const fs = container.get(IFileSystemServiceId);
  const configuration = container.get(IConfigurationServiceId);
  const contextKeys = container.get(IContextKeyServiceId);
  const commands = container.get(ICommandRegistryId);
  const keybindings = container.get(IKeybindingServiceId);
  const themes = container.get(IThemeServiceId);
  const plugins = container.get(IPluginRegistryId);

  // Keep `workbench.colorTheme` descriptor enum & labels in sync with registered themes (built-in + plugins)
  const syncColorThemeDescriptor = (): void => {
    const existing = configuration.getDescriptors().find((d) => d.key === 'workbench.colorTheme');
    if (!existing) return;
    const registeredThemes = themes.getThemes();
    const themeIds = registeredThemes.map((t) => t.id);
    const enumLabels: Record<string, string> = {};
    for (const t of registeredThemes) {
      enumLabels[t.id] = existing.enumLabels?.[t.id] ?? t.label;
    }
    configuration.registerSetting({
      ...existing,
      schema: {
        ...existing.schema,
        enum: themeIds
      },
      enumLabels
    });
  };
  syncColorThemeDescriptor();
  disposables.add(themes.onDidChangeThemes(() => syncColorThemeDescriptor()));

  // Sync theme changes automatically when `workbench.colorTheme` changes
  disposables.add(
    configuration.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('workbench.colorTheme')) {
        themes.setTheme(configuration.get<string>('workbench.colorTheme', 'dark'));
      }
    })
  );

  return {
    instanceId,
    container,
    logger,
    fs,
    configuration,
    contextKeys,
    commands,
    keybindings,
    themes,
    plugins,
    getRecentEvents(): readonly EventTraceRecord[] {
      return recentEvents.slice();
    },
    dispose(): void {
      disposables.dispose();
      container.dispose();
    }
  };
}
