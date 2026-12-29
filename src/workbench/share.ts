/**
 * @innovatorved/code-lab — Zero-Backend URL Snapshot Compressor & Decompressor
 *
 * Serializes workspace state { lang, activeFile, files, stdin }, compresses it
 * with browser-native `CompressionStream('deflate-raw')`, and encodes as Base64url
 * in the URL hash `#codelab=<base64url>`.
 */

export interface WorkspaceSharePayload {
  lang?: string;
  activeFile?: string | null;
  files: Record<string, string>;
  stdin?: string;
}

/** Recommended maximum share URL length before warning users about chat/browser truncation. */
export const URL_SNAPSHOT_WARN_LENGTH = 8192;

/** Hard maximum share URL length; workspaces exceeding this should be exported as ZIP. */
export const URL_SNAPSHOT_MAX_LENGTH = 32768;

export type SnapshotDecodeErrorCode =
  'empty' | 'too_large' | 'invalid_encoding' | 'corrupted_or_truncated' | 'invalid_payload';

export type DecompressWorkspaceSnapshotResult =
  | { ok: true; payload: WorkspaceSharePayload }
  | { ok: false; code: SnapshotDecodeErrorCode; message: string };

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const DANGEROUS_SHARE_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype'
]);

function isValidShareFilePath(key: string): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.trim().length === 0) {
    return false;
  }
  if (key.startsWith('/') || key.startsWith('\\')) {
    return false;
  }
  if (key.includes('\\') || key.includes('\0')) {
    return false;
  }
  const segments = key.split('/');
  for (const seg of segments) {
    if (!seg || seg.trim().length === 0 || seg === '.' || seg === '..') {
      return false;
    }
    if (DANGEROUS_SHARE_PATH_SEGMENTS.has(seg)) {
      return false;
    }
  }
  return true;
}

function isValidWorkspaceSharePayload(value: unknown): value is WorkspaceSharePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!candidate.files || typeof candidate.files !== 'object' || Array.isArray(candidate.files)) {
    return false;
  }
  const files = candidate.files as Record<string, unknown>;
  for (const key of Object.keys(files)) {
    if (!isValidShareFilePath(key)) {
      return false;
    }
    if (typeof files[key] !== 'string') {
      return false;
    }
  }
  return true;
}

function bufferToBase64Url(uint8: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < uint8.length; i++) {
    binary += String.fromCharCode(uint8[i]);
  }
  const base64 = typeof btoa !== 'undefined' ? btoa(binary) : Buffer.from(uint8).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBuffer(base64url: string): Uint8Array {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  if (typeof atob !== 'undefined') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

/**
 * Compresses workspace payload into a compact Base64url string.
 */
export async function compressWorkspaceSnapshot(payload: WorkspaceSharePayload): Promise<string> {
  const jsonStr = JSON.stringify(payload);
  const encoder = new TextEncoder();
  const rawBytes = encoder.encode(jsonStr);

  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(rawBytes);
    writer.close();

    const response = new Response(cs.readable);
    const compressedBuffer = await response.arrayBuffer();
    return bufferToBase64Url(new Uint8Array(compressedBuffer));
  }

  // Fallback: uncompressed Base64url if CompressionStream unsupported
  return bufferToBase64Url(rawBytes);
}

const MAX_DECOMPRESSED_SNAPSHOT_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Decompresses a Base64url string into workspace snapshot payload with typed error details.
 */
export async function decompressWorkspaceSnapshotDetailed(
  encoded: string
): Promise<DecompressWorkspaceSnapshotResult> {
  if (!encoded || typeof encoded !== 'string' || encoded.trim().length === 0) {
    return {
      ok: false,
      code: 'empty',
      message: 'Shared snapshot link is empty.'
    };
  }

  const trimmed = encoded.trim();

  if (trimmed.length > URL_SNAPSHOT_MAX_LENGTH) {
    return {
      ok: false,
      code: 'too_large',
      message: `Shared snapshot link exceeds the maximum supported length (${URL_SNAPSHOT_MAX_LENGTH.toLocaleString()} characters).`
    };
  }

  if (!BASE64URL_RE.test(trimmed)) {
    return {
      ok: false,
      code: 'invalid_encoding',
      message: 'Shared snapshot link contains invalid encoding characters.'
    };
  }

  if (trimmed.length % 4 === 1) {
    return {
      ok: false,
      code: 'corrupted_or_truncated',
      message: 'Shared snapshot link appears truncated or corrupted and could not be restored.'
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = base64UrlToBuffer(trimmed);
  } catch (err) {
    void err;
    return {
      ok: false,
      code: 'invalid_encoding',
      message: 'Shared snapshot link could not be decoded from Base64url.'
    };
  }

  if (bytes.byteLength > MAX_DECOMPRESSED_SNAPSHOT_BYTES) {
    return {
      ok: false,
      code: 'too_large',
      message: 'Shared snapshot payload exceeds the 5 MB safety limit.'
    };
  }

  let parsed: unknown;
  let parsedOk = false;

  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const writeInput = new Uint8Array(bytes.byteLength);
      writeInput.set(bytes);
      writer.write(writeInput).catch((err) => {
        void err;
      });
      writer.close().catch((err) => {
        void err;
      });

      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let totalLength = 0;
      while (true) {
        const step = await reader.read();
        if (step.done) break;
        const chunk = step.value;
        if (chunk) {
          totalLength += chunk.byteLength;
          if (totalLength > MAX_DECOMPRESSED_SNAPSHOT_BYTES) {
            await reader.cancel().catch((err) => {
              void err;
            });
            return {
              ok: false,
              code: 'too_large',
              message: 'Decompressed snapshot exceeds the 5 MB safety limit.'
            };
          }
          chunks.push(chunk);
        }
      }
      const decompressed = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of chunks) {
        decompressed.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const text = new TextDecoder().decode(decompressed);
      parsed = JSON.parse(text);
      parsedOk = true;
    } catch (err) {
      void err;
      // Fallback for uncompressed raw JSON payload
      try {
        const rawText = new TextDecoder().decode(bytes);
        parsed = JSON.parse(rawText);
        parsedOk = true;
      } catch (fallbackErr) {
        void fallbackErr;
        return {
          ok: false,
          code: 'corrupted_or_truncated',
          message: 'Shared snapshot link appears truncated or corrupted and could not be restored.'
        };
      }
    }
  } else {
    try {
      const rawText = new TextDecoder().decode(bytes);
      parsed = JSON.parse(rawText);
      parsedOk = true;
    } catch (err) {
      void err;
      return {
        ok: false,
        code: 'corrupted_or_truncated',
        message: 'Shared snapshot link appears truncated or corrupted and could not be restored.'
      };
    }
  }

  if (!parsedOk || !isValidWorkspaceSharePayload(parsed)) {
    return {
      ok: false,
      code: 'invalid_payload',
      message: 'Shared snapshot link decoded, but the workspace payload is invalid.'
    };
  }

  return { ok: true, payload: parsed };
}

/**
 * Decompresses a Base64url string into workspace snapshot payload.
 */
export async function decompressWorkspaceSnapshot(
  encoded: string
): Promise<WorkspaceSharePayload | null> {
  if (!encoded || typeof encoded !== 'string') return null;
  const result = await decompressWorkspaceSnapshotDetailed(encoded);
  if (result.ok) {
    return result.payload;
  }
  if (typeof console !== 'undefined' && console.warn && 'code' in result) {
    console.warn(`[CodeLab Share Snapshot Restore Error (${result.code})]:`, result.message);
  }
  return null;
}
