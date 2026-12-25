/**
 * Zod-free option handling for the Linux extension. `extensions/linux` imports this
 * instead of `schemas.ts` so its bundle stays small; `LinuxExtensionOptionsSchema` in
 * `schemas.ts` mirrors these rules for hosts that validate with Zod.
 */

export const UNKERNEL_VERSION = '0.3.0-261202-b033dc7';
export const DEFAULT_UNKERNEL_SDK_URL = `https://cdn.jsdelivr.net/npm/unkernel@${UNKERNEL_VERSION}/dist/web.mjs`;

export const LINUX_STATUSES = [
  'idle',
  'unsupported',
  'booting',
  'ready',
  'error',
  'disposed'
] as const;
export type LinuxStatus = (typeof LINUX_STATUSES)[number];

/** Mounted read-only into the guest: a plain object tree whose leaves are file contents. */
export type LinuxMountTree = { [name: string]: string | Uint8Array | LinuxMountTree };

export const GUEST_DIR_RE = /^\/[A-Za-z0-9._/-]*$/;
export const GUEST_MOUNT_RE = /^\/[A-Za-z0-9._/-]+$/;

/** `https:` URLs or same-origin paths (`/linux/x`, `./x`, `../x`); never `http:`, `data:`, `javascript:` or protocol-relative. */
export function isSafeAssetUrl(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  if (/[\u0000-\u001f\s\\]/.test(value)) return false;
  if (value.startsWith('//')) return false;
  if (value.startsWith('/') || value.startsWith('./') || value.startsWith('../')) return true;
  return /^https:\/\/[^/?#]+/i.test(value);
}

export interface LinuxStatusEvent {
  status: LinuxStatus;
  problems?: string[];
  error?: string;
}

export interface LinuxExtensionOptions {
  /** URL of the distro image (`alpine.erofs`). Must be served with HTTP Range support. */
  distroUrl: string;
  /** URL of unkernel's `web.mjs`. Defaults to the pinned jsDelivr build. */
  sdkUrl?: string;
  distroName?: string;
  memoryMiB?: number;
  persist?: 'none' | 'opfs';
  /** Guest networking is not supported yet. */
  network?: false;
  workspaceDir?: string;
  /** Files written into the guest after boot, keyed by absolute guest directory. */
  lessonMounts?: Record<string, LinuxMountTree>;
  defaultTimeoutMs?: number;
  autoBoot?: boolean;
  activate?: boolean;
  onStatus?: (event: LinuxStatusEvent) => void;
}

export interface ResolvedLinuxOptions {
  distroUrl: string;
  sdkUrl: string;
  distroName: string;
  memoryMiB: number;
  persist: 'none' | 'opfs';
  network: false;
  workspaceDir: string;
  lessonMounts?: Record<string, LinuxMountTree>;
  defaultTimeoutMs: number;
  autoBoot: boolean;
  activate: boolean;
  onStatus?: (event: LinuxStatusEvent) => void;
}

function fail(message: string): never {
  throw new TypeError(`linux: ${message}`);
}

function intInRange(
  value: unknown,
  name: string,
  min: number,
  max: number,
  fallback: number
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    fail(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function bool(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(`${name} must be a boolean`);
  return value;
}

function checkMountTree(tree: unknown, where: string, depth: number): void {
  if (depth > 32) fail(`lessonMounts are nested too deeply at ${where}`);
  if (
    typeof tree !== 'object' ||
    tree === null ||
    Array.isArray(tree) ||
    tree instanceof Uint8Array
  ) {
    fail(`lessonMounts${where} must be an object of files`);
  }
  for (const [name, value] of Object.entries(tree as Record<string, unknown>)) {
    if (!name || name === '.' || name === '..' || /[/\\\u0000]/.test(name))
      fail(`invalid lesson file name "${name}"`);
    if (typeof value === 'string' || value instanceof Uint8Array) continue;
    checkMountTree(value, `${where}/${name}`, depth + 1);
  }
}

function checkLessonMounts(value: unknown): Record<string, LinuxMountTree> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail('lessonMounts must be an object');
  for (const [root, tree] of Object.entries(value as Record<string, unknown>)) {
    if (!GUEST_MOUNT_RE.test(root) || root.split('/').includes('..'))
      fail(`lessonMounts key "${root}" must be an absolute guest path`);
    checkMountTree(tree, `["${root}"]`, 0);
  }
  return value as Record<string, LinuxMountTree>;
}

/** Validate and apply defaults. Throws `TypeError` with a readable message on bad input. */
export function parseLinuxOptions(input: unknown): ResolvedLinuxOptions {
  if (typeof input !== 'object' || input === null)
    fail('options object with distroUrl is required');
  const o = input as Record<string, unknown>;

  if (typeof o.distroUrl !== 'string' || !isSafeAssetUrl(o.distroUrl)) {
    fail('distroUrl must be an https: URL or a same-origin path');
  }
  const sdkUrl = o.sdkUrl === undefined ? DEFAULT_UNKERNEL_SDK_URL : o.sdkUrl;
  if (typeof sdkUrl !== 'string' || !isSafeAssetUrl(sdkUrl))
    fail('sdkUrl must be an https: URL or a same-origin path');

  const distroName = o.distroName === undefined ? 'Alpine' : o.distroName;
  if (typeof distroName !== 'string' || distroName.length > 64)
    fail('distroName must be a short string');

  const persist = o.persist === undefined ? 'none' : o.persist;
  if (persist !== 'none' && persist !== 'opfs') fail("persist must be 'none' or 'opfs'");

  if (o.network !== undefined && o.network !== false)
    fail('guest networking is not supported (network must be false)');

  const workspaceDir = o.workspaceDir === undefined ? '/workspace' : o.workspaceDir;
  if (
    typeof workspaceDir !== 'string' ||
    !GUEST_DIR_RE.test(workspaceDir) ||
    workspaceDir.split('/').includes('..')
  ) {
    fail('workspaceDir must be an absolute guest path');
  }

  const lessonMounts = o.lessonMounts === undefined ? undefined : checkLessonMounts(o.lessonMounts);

  if (o.onStatus !== undefined && typeof o.onStatus !== 'function')
    fail('onStatus must be a function');

  return {
    distroUrl: o.distroUrl,
    sdkUrl,
    distroName,
    memoryMiB: intInRange(o.memoryMiB, 'memoryMiB', 64, 4096, 256),
    persist,
    network: false,
    workspaceDir,
    lessonMounts,
    defaultTimeoutMs: intInRange(o.defaultTimeoutMs, 'defaultTimeoutMs', 1, 300000, 15000),
    autoBoot: bool(o.autoBoot, 'autoBoot', true),
    activate: bool(o.activate, 'activate', true),
    onStatus: o.onStatus as ResolvedLinuxOptions['onStatus']
  };
}
