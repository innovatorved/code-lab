import { CodeLabError, PosixPath, isAllowlistedRasterImage } from '@code-lab/core';
import type { IFsBackend } from './types';

export type LocalPermissionMode = 'read' | 'readwrite';
export type LocalPermissionState = 'granted' | 'prompt' | 'denied';

export interface FsAccessWritableFileStream {
  write(data: Uint8Array | ArrayBuffer | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

export interface FsAccessFileLike {
  readonly size: number;
  readonly lastModified: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  text?(): Promise<string>;
}

export interface FsAccessHandle {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  queryPermission?(descriptor?: { mode?: LocalPermissionMode }): Promise<LocalPermissionState>;
  requestPermission?(descriptor?: { mode?: LocalPermissionMode }): Promise<LocalPermissionState>;
}

export interface FsAccessFileHandle extends FsAccessHandle {
  readonly kind: 'file';
  getFile(): Promise<FsAccessFileLike>;
  createWritable(options?: { keepExistingData?: boolean }): Promise<FsAccessWritableFileStream>;
  move?(targetOrNewName: FsAccessDirectoryHandle | string, newName?: string): Promise<void>;
}

export interface FsAccessDirectoryHandle extends FsAccessHandle {
  readonly kind: 'directory';
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FsAccessDirectoryHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsAccessFileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  entries(): AsyncIterableIterator<[string, FsAccessFileHandle | FsAccessDirectoryHandle]>;
}

export interface LocalFileMeta {
  readonly lastModified: number;
  readonly size: number;
}

export interface LocalConflictInfo {
  readonly conflict: boolean;
  readonly reason?: 'modified' | 'deleted';
  readonly diskMeta?: LocalFileMeta;
  readonly expectedMeta?: LocalFileMeta;
}

export interface LocalDirectoryBackendOptions {
  readonly maxFiles?: number;
  readonly maxFileBytes?: number;
  readonly maxTotalBytes?: number;
  readonly includeNodeModules?: boolean;
  readonly includeGit?: boolean;
  readonly maxGitFiles?: number;
  readonly ignoredDirectories?: readonly string[];
  readonly scanConcurrency?: number;
}

export interface LocalWorkspaceScanResult {
  readonly files: Map<string, Uint8Array>;
  readonly textFiles: Record<string, string>;
  readonly binaryFiles: Record<string, Uint8Array>;
  readonly folders: Set<string>;
  readonly metadata: Map<string, LocalFileMeta>;
  readonly skippedIgnored: number;
  readonly skippedBinary: number;
  readonly skippedOversized: number;
  readonly truncatedByFileLimit: boolean;
  readonly maxFiles: number;
}

const DEFAULT_MAX_FILES = 2000;
const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const DEFAULT_MAX_GIT_FILES = 200;
const DEFAULT_SCAN_CONCURRENCY = 16;
const DEFAULT_IGNORED_DIRS = new Set<string>(['__MACOSX', '.DS_Store']);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true });

export interface FileSystemAccessWindowLike {
  readonly isSecureContext?: boolean;
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: LocalPermissionMode;
    startIn?: string | FsAccessHandle;
  }) => Promise<FsAccessDirectoryHandle>;
}

export function isFileSystemAccessSupported(win?: FileSystemAccessWindowLike | null): boolean {
  const target: FileSystemAccessWindowLike | undefined =
    win !== undefined
      ? (win ?? undefined)
      : typeof globalThis !== 'undefined'
        ? (globalThis as unknown as FileSystemAccessWindowLike)
        : undefined;
  if (!target) return false;
  if (target.isSecureContext === false) return false;
  return typeof target.showDirectoryPicker === 'function';
}

function isBinaryBuffer(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.byteLength, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return true;
  }
  try {
    strictUtf8Decoder.decode(bytes);
    return false;
  } catch (err) {
    const _ignored = err;
    void _ignored;
    return true;
  }
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'NotFoundError';
}

function normalizeRelativePath(rawPath: string): string {
  const raw = String(rawPath ?? '');
  if (raw.includes('\0')) {
    throw new CodeLabError('ERR_INVALID_ARGUMENT', `Invalid NUL byte in local path "${rawPath}"`);
  }
  const trimmed = raw.replace(/\\/g, '/').trim();
  if (!trimmed) return '';
  const rawSegments = trimmed.split('/').filter(Boolean);
  for (const seg of rawSegments) {
    if (seg === '.' || seg === '..') {
      throw new CodeLabError(
        'ERR_INVALID_ARGUMENT',
        `Invalid local path segment "${seg}" in "${rawPath}"`
      );
    }
  }
  if (trimmed.startsWith('/')) {
    const norm = PosixPath.normalize(trimmed);
    if (norm === '/workspace') return '';
    if (norm.startsWith('/workspace/')) {
      return norm.slice('/workspace/'.length);
    }
    throw new CodeLabError(
      'ERR_INVALID_ARGUMENT',
      `Absolute local path must be within "/workspace": "${rawPath}"`
    );
  }
  return rawSegments.join('/');
}

function splitParentAndName(relPath: string): { parentSegments: string[]; name: string } {
  const segments = relPath.split('/').filter(Boolean);
  if (segments.length === 0) {
    throw new CodeLabError('ERR_INVALID_ARGUMENT', 'Path must not be empty');
  }
  return {
    parentSegments: segments.slice(0, -1),
    name: segments[segments.length - 1]
  };
}

export class LocalDirectoryBackend implements IFsBackend {
  public readonly name = 'local-fs' as const;
  public readonly rootHandle: FsAccessDirectoryHandle;

  private readonly maxFiles: number;
  private readonly maxFileBytes: number;
  private readonly maxTotalBytes: number;
  private readonly includeNodeModules: boolean;
  private readonly includeGit: boolean;
  private readonly maxGitFiles: number;
  private readonly scanConcurrency: number;
  private readonly ignoredDirectories: Set<string>;
  private readonly fileMeta = new Map<string, LocalFileMeta>();
  private writeQueue: Promise<void> = Promise.resolve();

  public constructor(
    rootHandle: FsAccessDirectoryHandle,
    options: LocalDirectoryBackendOptions = {}
  ) {
    if (!rootHandle || rootHandle.kind !== 'directory') {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'Expected a valid FileSystemDirectoryHandle');
    }
    this.rootHandle = rootHandle;
    this.maxFiles =
      typeof options.maxFiles === 'number' && options.maxFiles > 0
        ? Math.floor(options.maxFiles)
        : DEFAULT_MAX_FILES;
    this.maxFileBytes =
      typeof options.maxFileBytes === 'number' && options.maxFileBytes > 0
        ? Math.floor(options.maxFileBytes)
        : DEFAULT_MAX_FILE_BYTES;
    this.maxTotalBytes =
      typeof options.maxTotalBytes === 'number' && options.maxTotalBytes > 0
        ? Math.floor(options.maxTotalBytes)
        : DEFAULT_MAX_TOTAL_BYTES;
    this.includeNodeModules = Boolean(options.includeNodeModules);
    this.includeGit = Boolean(options.includeGit);
    this.maxGitFiles =
      typeof options.maxGitFiles === 'number' && options.maxGitFiles >= 0
        ? Math.floor(options.maxGitFiles)
        : DEFAULT_MAX_GIT_FILES;
    this.scanConcurrency =
      typeof options.scanConcurrency === 'number' &&
      Number.isFinite(options.scanConcurrency) &&
      options.scanConcurrency >= 1
        ? Math.floor(options.scanConcurrency)
        : DEFAULT_SCAN_CONCURRENCY;
    this.ignoredDirectories = new Set<string>(DEFAULT_IGNORED_DIRS);
    if (options.ignoredDirectories) {
      for (const dir of options.ignoredDirectories) {
        if (dir) this.ignoredDirectories.add(dir);
      }
    }
  }

  public get folderName(): string {
    return this.rootHandle.name || 'local-folder';
  }

  public getTrackedMeta(rawPath: string): LocalFileMeta | undefined {
    const rel = normalizeRelativePath(rawPath);
    if (!rel) return undefined;
    const meta = this.fileMeta.get(rel);
    return meta ? { ...meta } : undefined;
  }

  public async queryPermission(
    mode: LocalPermissionMode = 'readwrite'
  ): Promise<LocalPermissionState> {
    if (typeof this.rootHandle.queryPermission !== 'function') {
      return 'granted';
    }
    try {
      return await this.rootHandle.queryPermission({ mode });
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return 'prompt';
    }
  }

  public async requestPermission(
    mode: LocalPermissionMode = 'readwrite'
  ): Promise<LocalPermissionState> {
    if (typeof this.rootHandle.requestPermission !== 'function') {
      return 'granted';
    }
    try {
      return await this.rootHandle.requestPermission({ mode });
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return 'denied';
    }
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task, task);
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  public async flush(): Promise<void> {
    await this.writeQueue;
  }

  private shouldSkipDirectory(name: string, parentPath: string): boolean {
    if (this.ignoredDirectories.has(name)) return true;
    if (name === 'node_modules' && !this.includeNodeModules) return true;
    if (name === '.git' && !this.includeGit) return true;
    if (parentPath === '.git' && name === 'objects' && !this.includeGit) return true;
    return false;
  }

  private async resolveDirectory(
    segments: readonly string[],
    create: boolean
  ): Promise<FsAccessDirectoryHandle> {
    let dir = this.rootHandle;
    for (const seg of segments) {
      dir = await dir.getDirectoryHandle(seg, { create });
    }
    return dir;
  }

  private async resolveFileHandle(
    relPath: string,
    create: boolean
  ): Promise<{ parent: FsAccessDirectoryHandle; handle: FsAccessFileHandle; name: string }> {
    const { parentSegments, name } = splitParentAndName(relPath);
    const parent = await this.resolveDirectory(parentSegments, create);
    const handle = await parent.getFileHandle(name, { create });
    return { parent, handle, name };
  }

  public async scanWorkspace(): Promise<LocalWorkspaceScanResult> {
    const files = new Map<string, Uint8Array>();
    const textFiles: Record<string, string> = Object.create(null) as Record<string, string>;
    const binaryFiles: Record<string, Uint8Array> = Object.create(null) as Record<
      string,
      Uint8Array
    >;
    const folders = new Set<string>();
    const metadata = new Map<string, LocalFileMeta>();
    let skippedIgnored = 0;
    let skippedBinary = 0;
    let skippedOversized = 0;
    let truncatedByFileLimit = false;
    let totalBytes = 0;
    let gitFilesVisited = 0;

    const concurrency = this.scanConcurrency;
    const fileTasks: Array<{ handle: FsAccessFileHandle; relPath: string }> = [];

    // Phase 1: Traverse non-ignored directories with a bounded worker pool.
    await new Promise<void>((resolve, reject) => {
      const dirQueue: Array<{ dirHandle: FsAccessDirectoryHandle; prefix: string }> = [
        { dirHandle: this.rootHandle, prefix: '' }
      ];
      let dirQueueIdx = 0;
      let activeDirs = 0;
      let failed = false;

      const processDir = async (
        dirHandle: FsAccessDirectoryHandle,
        prefix: string
      ): Promise<void> => {
        for await (const [entryName, handle] of dirHandle.entries()) {
          if (failed) return;
          if (!entryName) continue;
          if (handle.kind === 'directory') {
            if (this.shouldSkipDirectory(entryName, prefix)) {
              skippedIgnored++;
              continue;
            }
            const subPath = prefix ? `${prefix}/${entryName}` : entryName;
            folders.add(subPath);
            dirQueue.push({ dirHandle: handle, prefix: subPath });
            pump();
            continue;
          }

          const relPath = prefix ? `${prefix}/${entryName}` : entryName;
          if (relPath.startsWith('.git/')) {
            if (gitFilesVisited >= this.maxGitFiles) {
              skippedIgnored++;
              continue;
            }
            gitFilesVisited++;
          }
          fileTasks.push({ handle, relPath });
        }
      };

      const pump = (): void => {
        if (failed) return;
        if (activeDirs === 0 && dirQueueIdx >= dirQueue.length) {
          resolve();
          return;
        }
        while (activeDirs < concurrency && dirQueueIdx < dirQueue.length) {
          const next = dirQueue[dirQueueIdx++];
          if (!next) break;
          activeDirs++;
          void processDir(next.dirHandle, next.prefix)
            .then(() => {
              activeDirs--;
              pump();
            })
            .catch((err: unknown) => {
              if (!failed) {
                failed = true;
                reject(err);
              }
            });
        }
      };

      pump();
    });

    // Phase 2: Read discovered files with a bounded worker pool.
    const processFile = async (handle: FsAccessFileHandle, relPath: string): Promise<void> => {
      if (files.size >= this.maxFiles) {
        truncatedByFileLimit = true;
        return;
      }

      try {
        const fileObj = await handle.getFile();
        if (files.size >= this.maxFiles) {
          truncatedByFileLimit = true;
          return;
        }
        const size = typeof fileObj.size === 'number' ? fileObj.size : 0;
        const lastModified =
          typeof fileObj.lastModified === 'number' ? fileObj.lastModified : Date.now();
        if (size > this.maxFileBytes || totalBytes + size > this.maxTotalBytes) {
          skippedOversized++;
          return;
        }
        const buf = await fileObj.arrayBuffer();
        const bytes = new Uint8Array(buf);
        // Synchronous commit checks ensure parallel completions never overshoot caps.
        if (files.size >= this.maxFiles) {
          truncatedByFileLimit = true;
          return;
        }
        if (
          bytes.byteLength > this.maxFileBytes ||
          totalBytes + bytes.byteLength > this.maxTotalBytes
        ) {
          skippedOversized++;
          return;
        }
        const meta: LocalFileMeta = { lastModified, size: bytes.byteLength };
        metadata.set(relPath, meta);
        const isAllowedRaster = isAllowlistedRasterImage(relPath);
        if (isBinaryBuffer(bytes) && !isAllowedRaster) {
          skippedBinary++;
          return;
        }
        totalBytes += bytes.byteLength;
        files.set(relPath, bytes);
        if (isAllowedRaster) {
          binaryFiles[relPath] = bytes;
        } else {
          textFiles[relPath] = textDecoder.decode(bytes);
        }
      } catch (err) {
        const _ignored = err;
        void _ignored;
        skippedIgnored++;
      }
    };

    let nextFileIdx = 0;
    const workerCount = Math.min(concurrency, fileTasks.length);
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < workerCount; i++) {
      workers.push(
        (async () => {
          while (nextFileIdx < fileTasks.length) {
            if (files.size >= this.maxFiles) {
              truncatedByFileLimit = true;
              return;
            }
            const task = fileTasks[nextFileIdx++];
            if (!task) return;
            await processFile(task.handle, task.relPath);
          }
        })()
      );
    }
    await Promise.all(workers);

    this.fileMeta.clear();
    for (const [k, v] of metadata.entries()) {
      this.fileMeta.set(k, v);
    }

    return {
      files,
      textFiles,
      binaryFiles,
      folders,
      metadata,
      skippedIgnored,
      skippedBinary,
      skippedOversized,
      truncatedByFileLimit,
      maxFiles: this.maxFiles
    };
  }

  public async loadAll(): Promise<Map<string, Uint8Array>> {
    const result = await this.scanWorkspace();
    const out = new Map<string, Uint8Array>();
    for (const [relPath, bytes] of result.files.entries()) {
      out.set(`/workspace/${relPath}`, new Uint8Array(bytes));
    }
    return out;
  }

  public async checkConflict(rawPath: string): Promise<LocalConflictInfo> {
    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) return { conflict: false };
    const expected = this.fileMeta.get(relPath);
    if (!expected) {
      return { conflict: false };
    }
    try {
      const { handle } = await this.resolveFileHandle(relPath, false);
      const diskFile = await handle.getFile();
      const diskMeta: LocalFileMeta = {
        lastModified: diskFile.lastModified,
        size: diskFile.size
      };
      if (diskMeta.lastModified !== expected.lastModified || diskMeta.size !== expected.size) {
        return {
          conflict: true,
          reason: 'modified',
          diskMeta,
          expectedMeta: { ...expected }
        };
      }
      return { conflict: false, diskMeta, expectedMeta: { ...expected } };
    } catch (err) {
      if (isNotFoundError(err)) {
        return {
          conflict: true,
          reason: 'deleted',
          expectedMeta: { ...expected }
        };
      }
      throw err;
    }
  }

  public async readFileBytes(rawPath: string): Promise<{ bytes: Uint8Array; meta: LocalFileMeta }> {
    const relPath = normalizeRelativePath(rawPath);
    const { handle } = await this.resolveFileHandle(relPath, false);
    const diskFile = await handle.getFile();
    const buf = await diskFile.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const meta: LocalFileMeta = {
      lastModified: diskFile.lastModified,
      size: bytes.byteLength
    };
    this.fileMeta.set(relPath, meta);
    return { bytes, meta };
  }

  public async readTextFile(rawPath: string): Promise<{ content: string; meta: LocalFileMeta }> {
    const { bytes, meta } = await this.readFileBytes(rawPath);
    return { content: textDecoder.decode(bytes), meta };
  }

  private async writeBytesDirect(relPath: string, bytes: Uint8Array): Promise<LocalFileMeta> {
    const { handle } = await this.resolveFileHandle(relPath, true);
    const writable = await handle.createWritable();
    try {
      await writable.write(bytes);
      await writable.close();
    } catch (err) {
      if (typeof writable.abort === 'function') {
        try {
          await writable.abort(err);
        } catch (abortErr) {
          const _ignored = abortErr;
          void _ignored;
        }
      }
      throw err;
    }
    const updatedFile = await handle.getFile();
    const meta: LocalFileMeta = {
      lastModified: updatedFile.lastModified,
      size: updatedFile.size
    };
    this.fileMeta.set(relPath, meta);
    return meta;
  }

  public async writeEntry(path: string, bytes: Uint8Array): Promise<void> {
    const relPath = normalizeRelativePath(path);
    if (!relPath) return;
    const copy = new Uint8Array(bytes);
    await this.enqueueWrite(async () => {
      await this.writeBytesDirect(relPath, copy);
    });
  }

  public async writeTextFile(rawPath: string, content: string): Promise<LocalFileMeta> {
    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'File path must not be empty');
    }
    const bytes = textEncoder.encode(content);
    return this.enqueueWrite(() => this.writeBytesDirect(relPath, bytes));
  }

  public async writeBinaryFile(rawPath: string, bytes: Uint8Array): Promise<LocalFileMeta> {
    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'File path must not be empty');
    }
    if (!(bytes instanceof Uint8Array)) {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'Binary content must be a Uint8Array');
    }
    const copy = new Uint8Array(bytes);
    return this.enqueueWrite(() => this.writeBytesDirect(relPath, copy));
  }

  public async createDirectory(rawPath: string): Promise<void> {
    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) return;
    const segments = relPath.split('/').filter(Boolean);
    await this.enqueueWrite(async () => {
      await this.resolveDirectory(segments, true);
    });
  }

  public async deleteEntry(path: string): Promise<void> {
    const relPath = normalizeRelativePath(path);
    if (!relPath) return;
    const { parentSegments, name } = splitParentAndName(relPath);
    await this.enqueueWrite(async () => {
      try {
        const parent = await this.resolveDirectory(parentSegments, false);
        await parent.removeEntry(name, { recursive: false });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
      this.fileMeta.delete(relPath);
    });
  }

  public async deleteDirectory(rawPath: string): Promise<void> {
    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) return;
    const { parentSegments, name } = splitParentAndName(relPath);
    await this.enqueueWrite(async () => {
      try {
        const parent = await this.resolveDirectory(parentSegments, false);
        await parent.removeEntry(name, { recursive: true });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
      const prefix = `${relPath}/`;
      for (const key of Array.from(this.fileMeta.keys())) {
        if (key === relPath || key.startsWith(prefix)) {
          this.fileMeta.delete(key);
        }
      }
    });
  }

  public async renameFile(
    oldRawPath: string,
    newRawPath: string,
    fallbackContent?: string | Uint8Array
  ): Promise<LocalFileMeta> {
    const oldRel = normalizeRelativePath(oldRawPath);
    const newRel = normalizeRelativePath(newRawPath);
    if (!oldRel || !newRel) {
      throw new CodeLabError('ERR_INVALID_ARGUMENT', 'Rename paths must not be empty');
    }
    if (oldRel === newRel) {
      const existing = this.fileMeta.get(oldRel);
      return existing ? { ...existing } : { lastModified: Date.now(), size: 0 };
    }

    return this.enqueueWrite(async () => {
      const oldParts = splitParentAndName(oldRel);
      const newParts = splitParentAndName(newRel);
      const sameParent =
        oldParts.parentSegments.length === newParts.parentSegments.length &&
        oldParts.parentSegments.every((seg, idx) => seg === newParts.parentSegments[idx]);

      let sourceParent: FsAccessDirectoryHandle | null = null;
      let sourceHandle: FsAccessFileHandle | null = null;
      try {
        sourceParent = await this.resolveDirectory(oldParts.parentSegments, false);
        sourceHandle = await sourceParent.getFileHandle(oldParts.name, { create: false });
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }

      if (sourceHandle && typeof sourceHandle.move === 'function') {
        try {
          if (sameParent) {
            await sourceHandle.move(newParts.name);
          } else {
            const destParent = await this.resolveDirectory(newParts.parentSegments, true);
            await sourceHandle.move(destParent, newParts.name);
          }
          const movedFile = await sourceHandle.getFile();
          const meta: LocalFileMeta = {
            lastModified: movedFile.lastModified,
            size: movedFile.size
          };
          this.fileMeta.delete(oldRel);
          this.fileMeta.set(newRel, meta);
          return meta;
        } catch (moveErr) {
          const _fallbackToCopy = moveErr;
          void _fallbackToCopy;
        }
      }

      // Copy-and-close before removing the source entry to prevent data loss
      let payload: Uint8Array;
      if (sourceHandle) {
        const srcFile = await sourceHandle.getFile();
        payload = new Uint8Array(await srcFile.arrayBuffer());
      } else if (fallbackContent !== undefined) {
        payload =
          typeof fallbackContent === 'string'
            ? textEncoder.encode(fallbackContent)
            : new Uint8Array(fallbackContent);
      } else {
        throw new CodeLabError('ERR_FS_NOT_FOUND', `Source file not found on disk: '${oldRel}'`);
      }

      const meta = await this.writeBytesDirect(newRel, payload);

      if (sourceParent) {
        try {
          await sourceParent.removeEntry(oldParts.name, { recursive: false });
        } catch (rmErr) {
          if (!isNotFoundError(rmErr)) throw rmErr;
        }
      }
      this.fileMeta.delete(oldRel);
      return meta;
    });
  }

  public async renameDirectory(oldRawPath: string, newRawPath: string): Promise<void> {
    const oldRel = normalizeRelativePath(oldRawPath);
    const newRel = normalizeRelativePath(newRawPath);
    if (!oldRel || !newRel || oldRel === newRel) return;
    if (newRel.startsWith(`${oldRel}/`)) {
      throw new CodeLabError(
        'ERR_INVALID_ARGUMENT',
        `Cannot move directory '${oldRel}' into its own descendant '${newRel}'`
      );
    }

    await this.enqueueWrite(async () => {
      const oldParts = splitParentAndName(oldRel);
      const newSegments = newRel.split('/').filter(Boolean);
      let oldParent: FsAccessDirectoryHandle;
      let oldDirHandle: FsAccessDirectoryHandle;
      try {
        oldParent = await this.resolveDirectory(oldParts.parentSegments, false);
        oldDirHandle = await oldParent.getDirectoryHandle(oldParts.name, { create: false });
      } catch (err) {
        if (isNotFoundError(err)) {
          await this.resolveDirectory(newSegments, true);
          return;
        }
        throw err;
      }

      const newDirHandle = await this.resolveDirectory(newSegments, true);

      const copyRecursive = async (
        srcDir: FsAccessDirectoryHandle,
        dstDir: FsAccessDirectoryHandle,
        relPrefix: string
      ): Promise<void> => {
        for await (const [entryName, handle] of srcDir.entries()) {
          if (!entryName) continue;
          const childRel = relPrefix ? `${relPrefix}/${entryName}` : entryName;
          if (handle.kind === 'directory') {
            const nextDst = await dstDir.getDirectoryHandle(entryName, { create: true });
            await copyRecursive(handle, nextDst, childRel);
          } else {
            const srcFile = await handle.getFile();
            const bytes = new Uint8Array(await srcFile.arrayBuffer());
            const dstFileHandle = await dstDir.getFileHandle(entryName, { create: true });
            const writable = await dstFileHandle.createWritable();
            try {
              await writable.write(bytes);
              await writable.close();
            } catch (err) {
              if (typeof writable.abort === 'function') {
                try {
                  await writable.abort(err);
                } catch (abortErr) {
                  const _ignored = abortErr;
                  void _ignored;
                }
              }
              throw err;
            }
            const updatedFile = await dstFileHandle.getFile();
            this.fileMeta.set(childRel, {
              lastModified: updatedFile.lastModified,
              size: updatedFile.size
            });
          }
        }
      };

      await copyRecursive(oldDirHandle, newDirHandle, newRel);
      await oldParent.removeEntry(oldParts.name, { recursive: true });

      const oldPrefix = `${oldRel}/`;
      for (const key of Array.from(this.fileMeta.keys())) {
        if (key === oldRel || key.startsWith(oldPrefix)) {
          this.fileMeta.delete(key);
        }
      }
    });
  }

  public async clear(): Promise<void> {
    // Safety guardrail: clearing backend state never deletes files from the user's disk.
    this.fileMeta.clear();
  }
}
