/**
 * @innovatorved/code-lab — Shared JS Runtime & Package-Manager Dispatch
 * ============================================================================
 * Strict TypeScript helpers backing the `node`, `bun`, `npm`, and `pnpm`
 * shell built-ins:
 *   1. Shared `executeJsInShellRuntime` option-bag construction & result mapping.
 *   2. Shared recursive VFS test discovery and test suite execution.
 *   3. Configurable package-manager subcommand dispatch (`init`, `install`/`i`/
 *      `add`/`ci`, `remove`/`rm`/`uninstall`, `list`/`ls`, `run`/`run-script`/
 *      `test`/`start`, and `package.json` script fallback).
 */

import { PosixPath } from '../path';

export interface ShellCommandResult {
  code: number;
  stdout: string;
  stderr: string;
  alreadyStreamed?: boolean;
  aborted?: boolean;
}

export interface ShellVfsStat {
  isDirectory(): boolean;
}

export interface ShellVfsSubset {
  existsSync(filePath: string): boolean;
  readdirSync(dirPath: string): string[];
  statSync(filePath: string): ShellVfsStat;
  writeFileSync(filePath: string, content: string): void;
}

export interface ShellCommandContext {
  cwd: string;
  env: Record<string, string>;
  stdin?: string;
  vfs: ShellVfsSubset;
  pid?: number;
  isBackground?: boolean;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  signal?: AbortSignal;
  resolvePath(inputPath: string): string;
  emitMutation?: (type: string, targetPath: string) => void;
}

export type JsRuntimeMode = 'repl' | 'test' | 'run';

export interface JsRuntimeOptionsBag {
  mode: JsRuntimeMode;
  replCode?: string;
  printReplResult?: boolean;
  entry?: string;
  argv?: string[];
  stdin: string;
  env: Record<string, string>;
  cwd: string;
  vfs: ShellVfsSubset;
  pid?: number;
  isBackground?: boolean;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface JsRuntimeInvocation {
  mode: JsRuntimeMode;
  replCode?: string;
  printReplResult?: boolean;
  entry?: string;
  argv?: string[];
  stdin?: string;
}

export interface JsRuntimeResult {
  ok: boolean;
  exitCode?: number;
  stdout: string;
  stderr: string;
}

export type JsRuntimeExecutor = (
  runOpts: JsRuntimeOptionsBag,
  ctx: ShellCommandContext
) => Promise<JsRuntimeResult>;

export interface PackageJsonData {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

export type PackageManagerName = 'bun' | 'npm' | 'pnpm';

export interface InstallTranscriptOptions {
  manager: PackageManagerName;
  dev?: boolean;
  header: string;
}

export interface PackageManagerDeps {
  readPackageJson(vfs: ShellVfsSubset, cwd: string): { path: string; data: PackageJsonData };
  runInstallTranscript(
    pkgs: string[],
    ctx: ShellCommandContext,
    opts: InstallTranscriptOptions
  ): Promise<ShellCommandResult>;
  uninstallPackage(pkgName: string, ctx: ShellCommandContext): void;
  listDependencies(ctx: ShellCommandContext): string;
  runPackageScript(
    scriptName: string,
    scriptArgs: string[],
    ctx: ShellCommandContext
  ): Promise<ShellCommandResult>;
}

export interface PackageManagerInitFile {
  filename: string;
  content: string;
}

export interface PackageManagerConfig {
  manager: PackageManagerName;
  init: {
    createFiles(cwd: string, dirName: string): ReadonlyArray<PackageManagerInitFile>;
    formatSuccess(cwd: string, pkgPath: string): string;
  };
  installCommands: readonly string[];
  devFlags: readonly string[];
  upToDateOutput: string;
  addFallbackDependenciesOnly?: boolean;
  omitDevOnEmptyInstall?: boolean;
  formatInstallHeader(sub: string, hasExplicitPkgs: boolean): string;
  removeCommands: readonly string[];
  formatRemoveSummary(count: number): string;
  listCommands?: readonly string[];
  runCommands: readonly string[];
  missingScriptNameError?: string;
  formatMissingRunScriptError?: (scriptName: string) => string;
  directScriptCommands?: readonly string[];
  beforeScriptFallback?: (
    sub: string,
    args: string[],
    ctx: ShellCommandContext
  ) => Promise<ShellCommandResult | null>;
  formatUnknownCommandError(sub: string): string;
}

export const NODE_TEST_FILE_FILTER = (filename: string): boolean =>
  filename.endsWith('.test.js') || filename.endsWith('.test.ts') || filename === 'test.js';

export const BUN_TEST_FILE_FILTER = (filename: string): boolean =>
  filename.endsWith('.test.js') || filename.endsWith('.test.ts');

export function buildJsRuntimeOptions(
  invocation: JsRuntimeInvocation,
  ctx: ShellCommandContext
): JsRuntimeOptionsBag {
  const bag: JsRuntimeOptionsBag = {
    mode: invocation.mode,
    stdin: invocation.stdin !== undefined ? invocation.stdin : ctx.stdin || '',
    env: ctx.env,
    cwd: ctx.cwd,
    vfs: ctx.vfs,
    pid: ctx.pid,
    isBackground: ctx.isBackground,
    onStdout: ctx.onStdout,
    onStderr: ctx.onStderr,
    signal: ctx.signal
  };

  if (invocation.replCode !== undefined) bag.replCode = invocation.replCode;
  if (invocation.printReplResult !== undefined) bag.printReplResult = invocation.printReplResult;
  if (invocation.entry !== undefined) bag.entry = invocation.entry;
  if (invocation.argv !== undefined) bag.argv = invocation.argv;

  return bag;
}

export async function runJsInShellContext(
  executor: JsRuntimeExecutor,
  invocation: JsRuntimeInvocation,
  ctx: ShellCommandContext
): Promise<ShellCommandResult> {
  const res = await executor(buildJsRuntimeOptions(invocation, ctx), ctx);
  return {
    code: res.ok ? 0 : res.exitCode || 1,
    stdout: res.stdout,
    stderr: res.stderr
  };
}

export function discoverTestFiles(
  vfs: ShellVfsSubset,
  rootDir: string,
  matchFile: (filename: string) => boolean
): string[] {
  const files: string[] = [];
  const findTests = (dir: string): void => {
    if (!vfs.existsSync(dir)) return;
    for (const item of vfs.readdirSync(dir)) {
      const full = PosixPath.join(dir, item);
      const st = vfs.statSync(full);
      if (st.isDirectory()) {
        if (item !== 'node_modules' && item !== '.git') {
          findTests(full);
        }
      } else if (matchFile(item)) {
        files.push(full);
      }
    }
  };
  findTests(rootDir);
  return files;
}

export async function runJsTestSuite(
  executor: JsRuntimeExecutor,
  ctx: ShellCommandContext,
  options: {
    targetArg?: string;
    matchFile: (filename: string) => boolean;
  }
): Promise<ShellCommandResult> {
  const filesToRun = options.targetArg
    ? [ctx.resolvePath(options.targetArg)]
    : discoverTestFiles(ctx.vfs, ctx.cwd, options.matchFile);

  let combinedOut = '';
  let combinedErr = '';
  let allOk = true;

  for (const file of filesToRun) {
    const res = await runJsInShellContext(executor, { mode: 'test', entry: file }, ctx);
    combinedOut += res.stdout;
    combinedErr += res.stderr;
    if (res.code !== 0) allOk = false;
  }

  return { code: allOk ? 0 : 1, stdout: combinedOut, stderr: combinedErr };
}

export async function dispatchPackageManagerCommand(
  args: readonly string[],
  ctx: ShellCommandContext,
  config: PackageManagerConfig,
  deps: PackageManagerDeps
): Promise<ShellCommandResult> {
  const sub = args[0] || '';

  if (sub === 'init') {
    const pkgPath = PosixPath.join(ctx.cwd, 'package.json');
    const dirName = PosixPath.basename(ctx.cwd) || 'app';
    for (const file of config.init.createFiles(ctx.cwd, dirName)) {
      const filePath = PosixPath.join(ctx.cwd, file.filename);
      if (!ctx.vfs.existsSync(filePath)) {
        ctx.vfs.writeFileSync(filePath, file.content);
        if (typeof ctx.emitMutation === 'function') ctx.emitMutation('create', filePath);
      }
    }
    return {
      code: 0,
      stdout: config.init.formatSuccess(ctx.cwd, pkgPath),
      stderr: ''
    };
  }

  if (config.installCommands.includes(sub)) {
    let pkgs = args.slice(1).filter((a) => !a.startsWith('-'));
    const dev = args.some((a) => config.devFlags.includes(a));
    const hasExplicitPkgs = pkgs.length > 0;

    if (!hasExplicitPkgs) {
      const { data: pkgData } = deps.readPackageJson(ctx.vfs, ctx.cwd);
      pkgs =
        config.addFallbackDependenciesOnly && sub === 'add'
          ? Object.keys(pkgData.dependencies || {})
          : Object.keys(
              Object.assign({}, pkgData.dependencies || {}, pkgData.devDependencies || {})
            );
      if (pkgs.length === 0) {
        return { code: 0, stdout: config.upToDateOutput, stderr: '' };
      }
    }

    const installOpts: InstallTranscriptOptions = {
      manager: config.manager,
      header: config.formatInstallHeader(sub, hasExplicitPkgs)
    };
    if (!(config.omitDevOnEmptyInstall && !hasExplicitPkgs && sub !== 'add')) {
      installOpts.dev = dev;
    }

    return await deps.runInstallTranscript(pkgs, ctx, installOpts);
  }

  if (config.removeCommands.includes(sub)) {
    const pkgs = args.slice(1).filter((a) => !a.startsWith('-'));
    for (const pkg of pkgs) {
      deps.uninstallPackage(pkg, ctx);
    }
    return {
      code: 0,
      stdout: config.formatRemoveSummary(pkgs.length),
      stderr: ''
    };
  }

  if (config.listCommands && config.listCommands.includes(sub)) {
    return { code: 0, stdout: deps.listDependencies(ctx), stderr: '' };
  }

  if (config.runCommands.includes(sub)) {
    const scriptName = args[1];
    if (!scriptName) {
      return {
        code: 1,
        stdout: '',
        stderr: config.missingScriptNameError || `${config.manager}: missing script name\n`
      };
    }
    if (config.formatMissingRunScriptError) {
      const { data: pkgData } = deps.readPackageJson(ctx.vfs, ctx.cwd);
      if (pkgData.scripts && pkgData.scripts[scriptName]) {
        return await deps.runPackageScript(scriptName, args.slice(2), ctx);
      }
      return {
        code: 1,
        stdout: '',
        stderr: config.formatMissingRunScriptError(scriptName)
      };
    }
    return await deps.runPackageScript(scriptName, args.slice(2), ctx);
  }

  if (config.directScriptCommands && config.directScriptCommands.includes(sub)) {
    return await deps.runPackageScript(sub, args.slice(1), ctx);
  }

  if (config.beforeScriptFallback) {
    const handled = await config.beforeScriptFallback(sub, [...args], ctx);
    if (handled !== null) return handled;
  }

  const { data: pkgData } = deps.readPackageJson(ctx.vfs, ctx.cwd);
  if (pkgData.scripts && pkgData.scripts[sub]) {
    return await deps.runPackageScript(sub, args.slice(1), ctx);
  }

  return {
    code: 1,
    stdout: '',
    stderr: config.formatUnknownCommandError(sub)
  };
}

export const BUN_PACKAGE_MANAGER_CONFIG: Omit<PackageManagerConfig, 'beforeScriptFallback'> = {
  manager: 'bun',
  init: {
    createFiles: (_cwd, dirName) => [
      {
        filename: 'package.json',
        content:
          JSON.stringify(
            {
              name: dirName,
              module: 'index.ts',
              type: 'module',
              devDependencies: {
                '@types/bun': 'latest'
              },
              peerDependencies: {
                typescript: '^5.0.0'
              }
            },
            null,
            2
          ) + '\n'
      },
      {
        filename: 'index.ts',
        content: 'console.log("Hello via Bun!");\n'
      },
      {
        filename: 'tsconfig.json',
        content:
          JSON.stringify(
            {
              compilerOptions: {
                lib: ['ESNext'],
                module: 'esnext',
                target: 'esnext',
                moduleResolution: 'bundler',
                moduleDetection: 'force',
                allowImportingTsExtensions: true,
                noEmit: true,
                composite: true,
                strict: true,
                downlevelIteration: true,
                skipLibCheck: true,
                jsx: 'react-jsx',
                allowSyntheticDefaultImports: true,
                forceConsistentCasingInFileNames: true,
                allowJs: true,
                types: ['bun-types']
              }
            },
            null,
            2
          ) + '\n'
      }
    ],
    formatSuccess: (cwd) => 'Done! A package.json file was created in ' + cwd + '\n'
  },
  installCommands: ['install', 'i', 'ci', 'add'],
  devFlags: ['-D', '--dev', '--save-dev', '-d'],
  upToDateOutput: 'up to date\n',
  addFallbackDependenciesOnly: true,
  omitDevOnEmptyInstall: true,
  formatInstallHeader: (sub, hasExplicitPkgs) =>
    hasExplicitPkgs || sub === 'add' ? 'bun add v1.1.20 (1.1.20)' : 'bun install v1.1.20 (1.1.20)',
  removeCommands: ['remove', 'rm'],
  formatRemoveSummary: (count) => `removed ${count} package(s)\n`,
  runCommands: ['run'],
  formatMissingRunScriptError: (target) => `error: Script or file not found "${target}"\n`,
  formatUnknownCommandError: (sub) => `bun: file or command not found: ${sub}\n`
};

export const NPM_PACKAGE_MANAGER_CONFIG: PackageManagerConfig = {
  manager: 'npm',
  init: {
    createFiles: (_cwd, dirName) => [
      {
        filename: 'package.json',
        content:
          JSON.stringify(
            {
              name: dirName,
              version: '1.0.0',
              description: '',
              main: 'index.js',
              scripts: {
                test: 'echo "Error: no test specified" && exit 1'
              },
              keywords: [],
              author: '',
              license: 'ISC'
            },
            null,
            2
          ) + '\n'
      }
    ],
    formatSuccess: (_cwd, pkgPath) => 'Wrote to ' + pkgPath + '\n'
  },
  installCommands: ['i', 'install', 'add'],
  devFlags: ['-D', '--save-dev', '--dev'],
  upToDateOutput: 'up to date\n',
  formatInstallHeader: () => 'npm install v10.2.0',
  removeCommands: ['uninstall', 'remove', 'rm'],
  formatRemoveSummary: (count) => `removed ${count} package(s) in 0.1s\n`,
  listCommands: ['list', 'ls'],
  runCommands: ['run', 'run-script'],
  missingScriptNameError: 'npm ERR! missing script name\n',
  directScriptCommands: ['test', 'start'],
  formatUnknownCommandError: (sub) => `npm ERR! Unknown command: "${sub}"\n`
};

export const PNPM_PACKAGE_MANAGER_CONFIG: PackageManagerConfig = {
  manager: 'pnpm',
  init: {
    createFiles: (_cwd, dirName) => [
      {
        filename: 'package.json',
        content:
          JSON.stringify(
            {
              name: dirName,
              version: '1.0.0',
              main: 'index.js',
              scripts: { test: 'echo "Error: no test specified" && exit 1' }
            },
            null,
            2
          ) + '\n'
      }
    ],
    formatSuccess: (_cwd, pkgPath) => 'Wrote to ' + pkgPath + '\n'
  },
  installCommands: ['install', 'i', 'add'],
  devFlags: ['-D', '--save-dev', '--dev', '-d'],
  upToDateOutput: 'Already up to date\n',
  formatInstallHeader: (sub) => `pnpm ${sub === 'add' ? 'add' : 'install'} v9.0.0`,
  removeCommands: ['remove', 'rm', 'uninstall'],
  formatRemoveSummary: (count) => `removed ${count} package(s)\n`,
  listCommands: ['list', 'ls'],
  runCommands: ['run', 'run-script'],
  missingScriptNameError: 'pnpm: missing script name\n',
  directScriptCommands: ['test'],
  formatUnknownCommandError: (sub) =>
    `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Unknown command: "${sub}"\n`
};
