# Authoring `@innovatorved/code-lab` Plugins

Code-Lab features a VS Code-inspired declarative contribution & lazy activation plugin system (`PluginRegistry` in `@code-lab/ui`, surfaced directly on `CodeLab.use(manifest)`, `workbench.registerPlugin(manifest)`, and `CodeLabOptions.plugins`).

---

## 1. Design Principles

1. **Zero-Cost Declarative Contributions**: Settings, themes, commands, keybindings, drawer panels, and file-extension mappings in `contributes` are registered _immediately_ without executing your plugin's `activate()` hook.
2. **Lazy Event-Driven Activation**: Your `activate(ctx)` callback only runs when one of its `activationEvents` fires (e.g., `onLanguage:sql`, `onCommand:myPlugin.format`, `onStartupFinished`, or `*`).
3. **Guaranteed Disposable Teardown**: Every registration returns an `IDisposable`, and `ctx.subscriptions` (`DisposableStore`) automatically cleans up listeners, commands, themes, and panels when the plugin is deactivated or the workbench is destroyed.

---

## 2. Plugin Manifest Reference (`CodeLabPluginManifest`)

```ts
export interface CodeLabPluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  /**
   * Lazy activation triggers:
   * - '*' or 'onStartupFinished' (eager after shell boot)
   * - 'onLanguage:<langId>' (e.g. 'onLanguage:sql', 'onLanguage:python')
   * - 'onCommand:<commandId>'
   */
  readonly activationEvents?: readonly string[];
  readonly contributes?: {
    readonly commands?: readonly CommandDescriptor[];
    readonly settings?: readonly SettingDescriptor[];
    readonly keybindings?: readonly KeybindingRule[];
    readonly themes?: readonly ThemeDefinition[];
    readonly panels?: readonly PanelContribution[];
    readonly languages?: readonly LanguageContribution[];
  };
  readonly activate?: (ctx: PluginActivationContext) => void | Promise<void> | IDisposable;
  readonly deactivate?: () => void | Promise<void>;
}
```

### Contribution Points

| Point                     | Description                                                                                                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contributes.settings`    | Registers typed settings (`boolean`, `number`, `string`, enum) that automatically appear in the `<dialog>` Settings UI (`Cmd+,`) and validate `.codelab/settings.json`. |
| `contributes.commands`    | Adds commands to the Command Palette (`Cmd+K` / `Cmd+Shift+P`). Invoking a contributed command automatically activates the owning plugin first.                         |
| `contributes.keybindings` | Binds keyboard chords (`Mod+Shift+L`) gated by `when` context expressions (`editorFocus && resourceLangId == 'sql'`).                                                   |
| `contributes.themes`      | Registers custom Dark, Light, or High-Contrast CSS-token themes selectable via `workbench.colorTheme`.                                                                  |
| `contributes.panels`      | Adds custom tabs to the bottom drawer (`location: 'drawer'`) or sidebar (`location: 'sidebar'`).                                                                        |
| `contributes.languages`   | Associates file extensions (`.prql`, `.graphql`) with language IDs and optional custom `runFile(path, source)` executors.                                               |

---

## 3. Complete Working Example: Query Cost & Explain Advisor Plugin

> **Note on types:** `CodeLabPluginManifest` is defined internally in `packages/ui/src/plugin-registry.ts` (`@code-lab/ui`). When consuming the published `@innovatorved/code-lab` package, pass a plain object matching the manifest shape in Section 2 to `CodeLab.use(...)`, `CodeLab.mount(..., { plugins })`, or `workbench.registerPlugin(...)`.

```ts
export const queryAdvisorPlugin = {
  id: 'acme.query-advisor',
  name: 'SQL Query Cost Advisor',
  version: '1.0.0',
  description: 'Flags SELECT * and missing LIMIT clauses in SQL sandboxes.',
  activationEvents: ['onLanguage:sql', 'onCommand:queryAdvisor.check'],

  contributes: {
    settings: [
      {
        key: 'queryAdvisor.maxLimit',
        title: 'Default Row Limit Warning Threshold',
        description: 'Warn when a SELECT query omits LIMIT above this threshold.',
        category: 'SQL',
        defaultValue: 500,
        schema: { type: 'number', default: 500, minimum: 10, maximum: 10000 }
      }
    ],
    commands: [
      {
        id: 'queryAdvisor.check',
        title: 'Run SQL Cost Check',
        category: 'SQL Advisor',
        handler: () => {
          console.info('[QueryAdvisor] Running static query check...');
        }
      }
    ],
    keybindings: [
      {
        key: 'Mod+Shift+A',
        command: 'queryAdvisor.check',
        when: 'editorFocus'
      }
    ],
    panels: [
      {
        id: 'query-advisor',
        title: 'Advisor',
        location: 'drawer',
        render(container) {
          container.innerHTML = `
            <div style="padding: 12px; font-size: 13px;">
              <strong>SQL Query Advisor Ready</strong>
              <p>Press <kbd>Cmd/Ctrl+Shift+A</kbd> to audit your active query.</p>
            </div>
          `;
          return {
            dispose() {
              container.innerHTML = '';
            }
          };
        }
      }
    ]
  },

  activate(ctx) {
    ctx.logger.info('SQL Query Cost Advisor activated', {
      maxLimit: ctx.configuration.get<number>('queryAdvisor.maxLimit')
    });

    ctx.subscriptions.add(
      ctx.configuration.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('queryAdvisor.maxLimit')) {
          ctx.logger.info('Updated maxLimit', {
            maxLimit: ctx.configuration.get<number>('queryAdvisor.maxLimit')
          });
        }
      })
    );
  },

  deactivate() {
    // Any external cleanup; ctx.subscriptions is disposed automatically.
  }
};
```

---

## 4. Registering Plugins

### Option A — Per Workbench Instance (`CodeLab.mount`)

```js
const ide = CodeLab.mount('#ide', {
  lang: 'sql',
  files: { 'query.sql': 'SELECT id, total_cents FROM orders LIMIT 25;' },
  plugins: [queryAdvisorPlugin]
});

// Or dynamically at runtime (returns an IDisposable):
const pluginHandle = ide.registerPlugin(queryAdvisorPlugin);
// Later, to unload cleanly:
pluginHandle.dispose();
```

### Option B — Global SDK Registration (`CodeLab.use`)

```js
CodeLab.use(queryAdvisorPlugin);
```

### Option C — Workspace Recommendations (`.codelab/extensions.json`)

Include `.codelab/extensions.json` in your `files` map to auto-activate registered workspace plugins:

```jsonc
{
  "recommendations": ["acme.query-advisor"],
  // Automatically activated when this workspace loads
  "autoActivate": ["acme.query-advisor"]
}
```

---

## 5. Language Extension: Real Linux Shell Labs (`language: 'sh'`)

`@innovatorved/code-lab/extensions/linux` is a language extension (like `extensions/python`), not a manifest plugin. It boots a real Linux kernel in the learner's browser and adds the `sh` language: terminals become real ptys and guided steps are graded by shell scripts.

```js
import CodeLab from '@innovatorved/code-lab';
import { linuxExtension } from '@innovatorved/code-lab/extensions/linux';

CodeLab.mount('#lab', {
  lang: 'sh',
  mode: 'guided',
  shStarterFiles: { 'backup.sh': '#!/bin/sh\n# TODO: copy /lab/data to /tmp/backup\n' },
  steps: [
    {
      id: 'perms',
      title: 'Make the script executable',
      instructions: 'Run `chmod +x backup.sh`, then Verify.',
      setup: 'mkdir -p /lab/data && echo hello > /lab/data/a.txt',
      check: 'test -x /workspace/backup.sh || { echo "backup.sh is not executable"; exit 1; }',
      timeoutMs: 10000
    }
  ],
  extensions: [
    linuxExtension({
      distroUrl: '/linux/alpine.erofs', // host-provided, must support HTTP Range
      // sdkUrl defaults to the pinned jsDelivr build of unkernel
      lessonMounts: { '/lab': { 'README.txt': 'Lesson files live here.\n' } }
    })
  ]
});
```

| Option                  | Default                                               | Notes                                                                                               |
| ----------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `distroUrl`             | — (required)                                          | `https:` URL or same-origin path to `alpine.erofs`.                                                 |
| `sdkUrl`                | jsDelivr `unkernel@0.3.0-261202-b033dc7/dist/web.mjs` | Self-host with `node tools/fetch-unkernel.js --out public/linux` and pass `/linux/sdk/web.mjs`.     |
| `memoryMiB`             | `256`                                                 | 64–4096.                                                                                            |
| `persist`               | `'none'`                                              | `'opfs'` keeps the guest disk across reloads (reset then reboots instead of restoring a snapshot).  |
| `workspaceDir`          | `/workspace`                                          | Where editor files are written, owned by the default user (uid 1000, passwordless `sudo`).          |
| `lessonMounts`          | —                                                     | `{ '/abs/dir': { 'file': 'contents', sub: { … } } }`, written as root after boot.                   |
| `defaultTimeoutMs`      | `15000`                                               | Default for `setup` / `check` when a step has no `timeoutMs`.                                       |
| `autoBoot` / `activate` | `true` / `true`                                       | Boot on install / switch the workbench to `sh`.                                                     |
| `onStatus`              | —                                                     | `({ status, problems?, error? })` for `idle → booting → ready`, `unsupported`, `error`, `disposed`. |

Step authoring rules:

- `setup` and `check` run as **root** with `sh -c`, so they can inspect anything the learner did. `check` must exit `0` to pass; whatever it prints is shown in the Test Suite tab, so print a helpful hint before `exit 1`.
- Keep `check` idempotent and fast; it runs on every Verify after the editor files are synced.
- The stock image is Alpine with BusyBox (`ash`, BusyBox `vi`, coreutils applets). There is no `bash` and no network (`network: false` is enforced).

### Content-Security-Policy for hosts

The extension adds no inline scripts. With the default `sdkUrl` your CSP needs:

```text
script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval';
worker-src 'self' blob:;
connect-src 'self' https://cdn.jsdelivr.net;
```

unkernel starts its Web Workers from `blob:` URLs and compiles `unkernel.wasm` with `WebAssembly.compileStreaming`, hence `worker-src blob:` and `'wasm-unsafe-eval'`. When self-hosting the SDK, drop the jsDelivr origins. `distroUrl` is fetched with `Range` requests, so it must be same-origin or served with CORS (`Access-Control-Allow-Origin`, and `Access-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length`). No COOP/COEP headers are required.

If your static host ignores `Range` (Cloudflare Pages does, and always answers `200`), register a page-scoped service worker that answers Range requests from a cached copy of the image, and mount the workbench only after it controls the page. [`examples/cloud-ide/public/linux-lab/sw.js`](../examples/cloud-ide/public/linux-lab/sw.js) and its `index.html` are a complete, copyable setup. If the page also uses Web Preview, pass `previewSw: false` or give the preview worker a different scope so the two don't compete.
