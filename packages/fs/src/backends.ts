import { PosixPath } from '@code-lab/core';
import type { IFsBackend } from './types';

export class MemoryBackend implements IFsBackend {
  public readonly name = 'memory' as const;
  private readonly store = new Map<string, Uint8Array>();

  public constructor(initial?: Readonly<Record<string, string | Uint8Array>>) {
    if (initial) {
      const encoder = new TextEncoder();
      for (const [rawPath, data] of Object.entries(initial)) {
        const clean = PosixPath.normalize(rawPath.startsWith('/') ? rawPath : '/' + rawPath);
        this.store.set(
          clean,
          typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data)
        );
      }
    }
  }

  public async loadAll(): Promise<Map<string, Uint8Array>> {
    const out = new Map<string, Uint8Array>();
    for (const [k, v] of this.store.entries()) {
      out.set(k, new Uint8Array(v));
    }
    return out;
  }

  public async writeEntry(path: string, bytes: Uint8Array): Promise<void> {
    this.store.set(path, new Uint8Array(bytes));
  }

  public async deleteEntry(path: string): Promise<void> {
    this.store.delete(path);
  }

  public async clear(): Promise<void> {
    this.store.clear();
  }
}
