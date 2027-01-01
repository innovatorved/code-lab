import type { JsonSchema } from './schema';

export type SettingCategory =
  'Editor' | 'Workbench' | 'Files' | 'Terminal' | 'Preview' | 'Runtime' | 'SQL';

export interface SettingDescriptor<T = unknown> {
  readonly key: string;
  readonly category: SettingCategory;
  readonly title: string;
  readonly description: string;
  readonly defaultValue: T;
  readonly schema: JsonSchema;
  readonly enumLabels?: Readonly<Record<string, string>>;
}

export const BUILTIN_SETTINGS: readonly SettingDescriptor[] = [
  {
    key: 'editor.fontSize',
    category: 'Editor',
    title: 'Font Size',
    description: 'Controls the font size in pixels in the code editor.',
    defaultValue: 13,
    schema: { type: 'integer', minimum: 10, maximum: 32, default: 13 }
  },
  {
    key: 'editor.tabSize',
    category: 'Editor',
    title: 'Tab Size',
    description: 'The number of spaces a tab is equal to.',
    defaultValue: 2,
    schema: { type: 'integer', minimum: 1, maximum: 8, default: 2 }
  },
  {
    key: 'editor.insertSpaces',
    category: 'Editor',
    title: 'Insert Spaces',
    description:
      'Insert spaces when pressing Tab. This setting is overridden based on file contents when editor.detectIndentation is on.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'editor.detectIndentation',
    category: 'Editor',
    title: 'Detect Indentation',
    description:
      'Controls whether editor.tabSize and editor.insertSpaces will be automatically detected when a file is opened based on file contents.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'editor.wordWrap',
    category: 'Editor',
    title: 'Word Wrap',
    description: 'Controls how lines should wrap in the editor.',
    defaultValue: 'off',
    schema: { type: 'string', enum: ['off', 'on', 'wordWrapColumn'], default: 'off' },
    enumLabels: {
      off: 'Off',
      on: 'On',
      wordWrapColumn: 'Wrap at Column'
    }
  },
  {
    key: 'editor.minimap.enabled',
    category: 'Editor',
    title: 'Minimap',
    description: 'Controls whether the editor minimap is shown.',
    defaultValue: false,
    schema: { type: 'boolean', default: false }
  },
  {
    key: 'editor.lineNumbers',
    category: 'Editor',
    title: 'Line Numbers',
    description: 'Controls how line numbers are displayed in the editor.',
    defaultValue: 'on',
    schema: { type: 'string', enum: ['on', 'off', 'relative'], default: 'on' },
    enumLabels: {
      on: 'On',
      off: 'Off',
      relative: 'Relative'
    }
  },
  {
    key: 'editor.formatOnSave',
    category: 'Editor',
    title: 'Format On Save',
    description: 'Format a file automatically when saving.',
    defaultValue: false,
    schema: { type: 'boolean', default: false }
  },
  {
    key: 'workbench.colorTheme',
    category: 'Workbench',
    title: 'Color Theme',
    description: 'Choose the color theme for the workspace, including installed plugin themes.',
    defaultValue: 'dark',
    schema: { type: 'string', enum: ['dark', 'light', 'high-contrast'], default: 'dark' },
    enumLabels: {
      dark: 'Dark',
      light: 'Light',
      'high-contrast': 'High Contrast'
    }
  },
  {
    key: 'workbench.sideBar.visible',
    category: 'Workbench',
    title: 'Sidebar Visible',
    description: 'Controls whether the file explorer sidebar is shown.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'workbench.sidebar.defaultLocation',
    category: 'Workbench',
    title: 'Sidebar Location',
    description: 'Controls whether the sidebar appears on the left or right.',
    defaultValue: 'left',
    schema: { type: 'string', enum: ['left', 'right'], default: 'left' },
    enumLabels: {
      left: 'Left',
      right: 'Right'
    }
  },
  {
    key: 'workbench.statusBar.visible',
    category: 'Workbench',
    title: 'Status Bar Visible',
    description: 'Controls whether the status bar is shown at the bottom of the workspace.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'breadcrumbs.enabled',
    category: 'Workbench',
    title: 'Breadcrumbs Enabled',
    description: 'Controls whether breadcrumb navigation is shown above the editor.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'workbench.panel.defaultTab',
    category: 'Workbench',
    title: 'Default Bottom Panel Tab',
    description: 'Choose which tab opens by default in the bottom panel.',
    defaultValue: 'terminal',
    schema: {
      type: 'string',
      enum: [
        'terminal',
        'output',
        'problems',
        'tests',
        'stdin',
        'ports',
        'preview',
        'network',
        'inspector',
        'observability',
        'sql-results'
      ],
      default: 'terminal'
    },
    enumLabels: {
      terminal: 'Terminal',
      output: 'Output',
      problems: 'Problems',
      tests: 'Tests',
      stdin: 'Standard Input',
      ports: 'Ports',
      preview: 'Preview',
      network: 'Network',
      inspector: 'Inspector',
      observability: 'Observability',
      'sql-results': 'SQL Results'
    }
  },
  {
    key: 'files.autoSave',
    category: 'Files',
    title: 'Auto Save',
    description: 'Controls when unsaved files are saved automatically.',
    defaultValue: 'afterDelay',
    schema: { type: 'string', enum: ['afterDelay', 'onFocusChange', 'off'], default: 'afterDelay' },
    enumLabels: {
      afterDelay: 'After Delay',
      onFocusChange: 'On Focus Change',
      off: 'Off'
    }
  },
  {
    key: 'files.autoSaveDelay',
    category: 'Files',
    title: 'Auto Save Delay (ms)',
    description: 'Delay in milliseconds before an unsaved file is saved automatically.',
    defaultValue: 300,
    schema: { type: 'integer', minimum: 50, maximum: 30000, default: 300 }
  },
  {
    key: 'files.eol',
    category: 'Files',
    title: 'End of Line',
    description: 'The default end of line character.',
    defaultValue: 'auto',
    schema: { type: 'string', enum: ['auto', '\n', '\r\n'], default: 'auto' },
    enumLabels: {
      auto: 'Auto',
      '\n': 'LF (\\n)',
      '\r\n': 'CRLF (\\r\\n)'
    }
  },
  {
    key: 'files.exclude',
    category: 'Files',
    title: 'Excluded Files and Folders',
    description: 'Patterns for files and folders to hide from the Explorer and Search.',
    defaultValue: ['**/node_modules/**', '**/.git/**'],
    schema: {
      type: 'array',
      items: { type: 'string' },
      default: ['**/node_modules/**', '**/.git/**']
    }
  },
  {
    key: 'terminal.fontSize',
    category: 'Terminal',
    title: 'Font Size',
    description: 'Controls the font size in pixels in the integrated terminal.',
    defaultValue: 13,
    schema: { type: 'integer', minimum: 10, maximum: 28, default: 13 }
  },
  {
    key: 'terminal.scrollback',
    category: 'Terminal',
    title: 'Scrollback Lines',
    description: 'Maximum number of lines the terminal keeps in its history.',
    defaultValue: 1000,
    schema: { type: 'integer', minimum: 100, maximum: 50000, default: 1000 }
  },
  {
    key: 'preview.autoReload',
    category: 'Preview',
    title: 'Auto Reload',
    description: 'Automatically refresh the web preview when workspace files change.',
    defaultValue: true,
    schema: { type: 'boolean', default: true }
  },
  {
    key: 'runtime.timeoutMs',
    category: 'Runtime',
    title: 'Execution Timeout (ms)',
    description:
      'Maximum time in milliseconds a program can run before it is stopped automatically.',
    defaultValue: 8000,
    schema: { type: 'integer', minimum: 500, maximum: 120000, default: 8000 }
  },
  {
    key: 'sql.defaultDialect',
    category: 'SQL',
    title: 'Default Dialect',
    description: 'Default SQL dialect used for syntax highlighting, formatting, and completions.',
    defaultValue: 'postgres',
    schema: { type: 'string', enum: ['postgres', 'sqlite'], default: 'postgres' },
    enumLabels: {
      postgres: 'PostgreSQL',
      sqlite: 'SQLite'
    }
  }
];

export function buildSettingsJsonSchema(descriptors: readonly SettingDescriptor[]): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  for (const d of descriptors) {
    properties[d.key] = {
      ...d.schema,
      title: d.title,
      description: d.description,
      default: d.defaultValue
    };
  }
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'CodeLab Workspace & User Settings (.codelab/settings.json)',
    type: 'object',
    properties,
    additionalProperties: true
  };
}

export const KEYBINDINGS_JSON_SCHEMA: JsonSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'CodeLab Keybindings (.codelab/keybindings.json)',
  type: 'array',
  items: {
    type: 'object',
    required: ['key', 'command'],
    properties: {
      key: {
        type: 'string',
        minLength: 1,
        description: 'Key chord such as Mod+Enter or Shift+Alt+F'
      },
      command: {
        type: 'string',
        minLength: 1,
        description: 'Command ID (prefix with - to unbind)'
      },
      when: { type: 'string', description: 'Optional context-key expression' }
    },
    additionalProperties: true
  }
};

export const TASKS_JSON_SCHEMA: JsonSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'CodeLab Workspace Tasks (.codelab/tasks.json)',
  type: 'object',
  required: ['version', 'tasks'],
  properties: {
    version: { type: 'string', enum: ['1.0', '2.0.0'] },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['label', 'command'],
        properties: {
          id: { type: 'string' },
          label: { type: 'string', minLength: 1 },
          command: { type: 'string', minLength: 1 },
          group: { type: 'string', enum: ['run', 'build', 'test', 'dev'] },
          runOn: { type: 'string', enum: ['manual', 'folderOpen'] },
          cwd: { type: 'string' }
        },
        additionalProperties: true
      }
    }
  },
  additionalProperties: true
};

export const EXTENSIONS_JSON_SCHEMA: JsonSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'CodeLab Workspace Extensions (.codelab/extensions.json)',
  type: 'object',
  properties: {
    recommendations: { type: 'array', items: { type: 'string' } },
    autoActivate: { type: 'array', items: { type: 'string' } }
  },
  additionalProperties: true
};
