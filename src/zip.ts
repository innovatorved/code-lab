/**
 * @innovatorved/code-lab — Zero-Dependency PKZip v2.0 Archive Engine
 * ============================================================================
 * Pure TypeScript implementation of PKZip 2.0 (Store method 0 + DEFLATE
 * method 8 + UTF-8 flag bit 11 + IEEE 802.3 CRC32) for browser and Node/Bun
 * project export & import.
 *
 * Includes built-in Zip-Slip path traversal sanitization, encryption rejection,
 * binary content detection, zip-bomb caps, and header integrity verification.
 *
 * Strict leaf module: fully typed, zero explicit any, zero empty catches.
 */

import { isAllowlistedRasterImage } from '@code-lab/core';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const END_OF_CENTRAL_DIR_SIG = 0x06054b50;
const UTF8_FLAG = 0x0800;
const ENCRYPTED_FLAG = 0x0001;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const METHOD_WINZIP_AES = 99;

/** Precomputed IEEE 802.3 CRC32 lookup table. */
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8');
const strictTextDecoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Converts a string or byte buffer into a `Uint8Array`.
 */
export function toUint8Array(input: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof input === 'string') {
    return textEncoder.encode(input);
  }
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  return new Uint8Array(0);
}

/**
 * Computes the standard IEEE 802.3 CRC32 checksum of a string or byte array.
 */
export function computeCrc32(data: string | Uint8Array | ArrayBuffer): number {
  const bytes = toUint8Array(data);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    const index = (crc ^ bytes[i]) & 0xff;
    crc = (crc >>> 8) ^ CRC32_TABLE[index];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const DANGEROUS_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype'
]);

const ROOT_MANIFEST_NAMES: ReadonlySet<string> = new Set([
  'package.json',
  'readme.md',
  'index.html',
  'tsconfig.json',
  'pyproject.toml',
  'cargo.toml',
  'go.mod',
  'makefile',
  '.gitignore'
]);

const MAX_ZIP_ENTRIES = 10000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
const BINARY_SAMPLE_BYTES = 8192;
const DEFLATE_CONCURRENCY = 8;

export interface ExtractZipOptions {
  /** Skip non-UTF-8 / binary entries instead of decoding them as text. */
  skipBinary?: boolean;
  /** Retain allowlisted raster images (png/jpg/jpeg/gif/webp/ico) in `binaryFiles` even when `skipBinary` is enabled. */
  allowRasterImages?: boolean;
  /** Maximum uncompressed bytes allowed per individual file entry. */
  maxFileBytes?: number;
  /** Maximum total uncompressed bytes across the entire archive. */
  maxTotalBytes?: number;
  /** Strip a single common top-level wrapper folder (e.g. GitHub ZIPs). */
  stripCommonRoot?: boolean | 'auto';
}

export interface ExtractZipDetailedResult {
  files: Record<string, string>;
  binaryFiles?: Record<string, Uint8Array>;
  skippedBinary: number;
  skippedOversized: number;
  skippedUnsafe: number;
  strippedRoot: string | null;
  totalEntries: number;
}

/**
 * Single-pass binary detection and UTF-8 text decoding.
 * Checks for NUL bytes, excessive non-whitespace control characters (> 10% in
 * the first 8192 bytes), and strict UTF-8 validity. Returns the decoded string
 * if the buffer is valid UTF-8 text, or `null` if it is binary.
 */
function decodeTextIfNotBinary(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return '';

  const sampleLen = Math.min(bytes.length, BINARY_SAMPLE_BYTES);
  let controlCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0x00) return null;
    if (b < 0x09 || (b > 0x0d && b < 0x20) || b === 0x7f) {
      controlCount++;
    }
  }
  if (sampleLen > 0 && controlCount / sampleLen > 0.1) {
    return null;
  }

  try {
    return strictTextDecoder.decode(bytes);
  } catch (err) {
    void err;
    return null;
  }
}

/**
 * Detects whether a byte buffer contains binary (non-UTF-8 text) content.
 * Checks for NUL bytes, excessive non-whitespace control characters, and
 * strict UTF-8 validity.
 */
export function isBinaryBytes(data: Uint8Array | ArrayBuffer): boolean {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return decodeTextIfNotBinary(bytes) === null;
}

/**
 * Strips a single common top-level wrapper directory (e.g. GitHub's `repo-main/`)
 * when all extracted files live inside it.
 */
export function stripCommonRootFolder(
  files: Record<string, string>,
  mode: boolean | 'auto' = 'auto'
): { files: Record<string, string>; strippedRoot: string | null } {
  if (mode === false) {
    return { files, strippedRoot: null };
  }
  const paths = Object.keys(files);
  if (paths.length === 0) {
    return { files, strippedRoot: null };
  }

  let commonRoot: string | null = null;
  for (const p of paths) {
    const slashIdx = p.indexOf('/');
    if (slashIdx <= 0) {
      return { files, strippedRoot: null };
    }
    const top = p.slice(0, slashIdx);
    if (commonRoot === null) {
      commonRoot = top;
    } else if (commonRoot !== top) {
      return { files, strippedRoot: null };
    }
  }

  if (!commonRoot) {
    return { files, strippedRoot: null };
  }

  if (mode === 'auto' && paths.length === 1) {
    const inner = paths[0].slice(commonRoot.length + 1);
    const innerBase = inner.includes('/') ? '' : inner.toLowerCase();
    if (!ROOT_MANIFEST_NAMES.has(innerBase)) {
      return { files, strippedRoot: null };
    }
  }

  const prefix = `${commonRoot}/`;
  const stripped: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const p of paths) {
    const nextPath = p.slice(prefix.length);
    if (nextPath) {
      stripped[nextPath] = files[p];
    }
  }
  return { files: { ...stripped }, strippedRoot: commonRoot };
}

interface NodeZlibLike {
  inflateRawSync?: (buf: Uint8Array, options?: { maxOutputLength?: number }) => Uint8Array;
}

interface NodeProcessLike {
  getBuiltinModule?: (id: string) => unknown;
}

function getNodeZlib(): NodeZlibLike | null {
  const g = globalThis as Record<string, unknown>;
  const proc = g['process'] as NodeProcessLike | undefined;
  if (proc && typeof proc.getBuiltinModule === 'function') {
    try {
      const mod = proc.getBuiltinModule('node:zlib');
      if (mod && typeof mod === 'object') {
        return mod as NodeZlibLike;
      }
    } catch (err) {
      void err;
    }
  }
  const req = g['require'];
  if (typeof req === 'function') {
    try {
      const mod = (req as (id: string) => unknown)('node:' + 'zlib');
      if (mod && typeof mod === 'object') {
        return mod as NodeZlibLike;
      }
    } catch (err) {
      void err;
    }
  }
  return null;
}

interface InflateBudget {
  readonly maxTotalBytes: number;
  liveTotalBytes: number;
  fatalError: Error | null;
  readonly activeReaders: Set<ReadableStreamDefaultReader<Uint8Array>>;
  fail(err: Error): void;
}

function createInflateBudget(maxTotalBytes: number): InflateBudget {
  const activeReaders = new Set<ReadableStreamDefaultReader<Uint8Array>>();
  const budget: InflateBudget = {
    maxTotalBytes,
    liveTotalBytes: 0,
    fatalError: null,
    activeReaders,
    fail(err: Error): void {
      if (budget.fatalError === null) {
        budget.fatalError = err;
      }
      if (activeReaders.size > 0) {
        const readers = Array.from(activeReaders);
        activeReaders.clear();
        for (const r of readers) {
          r.cancel().catch((cancelErr: unknown) => {
            void cancelErr;
          });
        }
      }
    }
  };
  return budget;
}

type InflateOutcome =
  { status: 'ok'; bytes: Uint8Array } | { status: 'oversized' } | { status: 'aborted' };

async function inflateRawWithDecompressionStream(
  compressed: Uint8Array,
  maxFileBytes: number | null,
  budget: InflateBudget
): Promise<InflateOutcome> {
  if (budget.fatalError !== null) {
    return { status: 'aborted' };
  }

  const ds = new DecompressionStream('deflate-raw');
  const writer = (ds.writable as WritableStream<Uint8Array>).getWriter();
  const reader = (ds.readable as ReadableStream<Uint8Array>).getReader();

  if (budget.fatalError !== null) {
    try {
      await reader.cancel();
    } catch (err) {
      void err;
    }
    try {
      await writer.abort();
    } catch (err) {
      void err;
    }
    return { status: 'aborted' };
  }

  const writePromise = writer.write(compressed).then(() => writer.close());
  writePromise.catch((err: unknown) => {
    void err;
  });

  budget.activeReaders.add(reader);
  const chunks: Uint8Array[] = [];
  let totalLen = 0;

  try {
    while (true) {
      const step = await reader.read();
      if (budget.fatalError !== null) {
        return { status: 'aborted' };
      }
      if (step.done) break;
      if (step.value) {
        const chunkLen = step.value.byteLength;
        const nextEntryBytes = totalLen + chunkLen;
        const nextLiveTotal = budget.liveTotalBytes + chunkLen;

        if (maxFileBytes !== null && nextEntryBytes > maxFileBytes) {
          const remainingAtEntryStart = budget.maxTotalBytes - (budget.liveTotalBytes - totalLen);
          if (maxFileBytes < remainingAtEntryStart) {
            budget.liveTotalBytes -= totalLen;
            try {
              await reader.cancel();
            } catch (err) {
              void err;
            }
            return { status: 'oversized' };
          }
          budget.fail(
            new Error(
              `ZIP archive exceeds maximum uncompressed size limit (${budget.maxTotalBytes} bytes)`
            )
          );
          return { status: 'aborted' };
        }

        if (nextLiveTotal > budget.maxTotalBytes) {
          budget.fail(
            new Error(
              `ZIP archive exceeds maximum uncompressed size limit (${budget.maxTotalBytes} bytes)`
            )
          );
          return { status: 'aborted' };
        }

        totalLen = nextEntryBytes;
        budget.liveTotalBytes = nextLiveTotal;
        chunks.push(step.value);
      }
    }
    await writePromise;
  } finally {
    budget.activeReaders.delete(reader);
  }

  if (chunks.length === 0) {
    return { status: 'ok', bytes: new Uint8Array(0) };
  }
  if (chunks.length === 1) {
    return { status: 'ok', bytes: chunks[0] };
  }

  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: 'ok', bytes: out };
}

function inflateRawWithNodeZlib(
  zlib: NodeZlibLike,
  compressed: Uint8Array,
  maxFileBytes: number | null,
  entryName: string,
  budget: InflateBudget
): InflateOutcome {
  if (budget.fatalError !== null) {
    return { status: 'aborted' };
  }
  const remainingTotal = Math.max(0, budget.maxTotalBytes - budget.liveTotalBytes);
  const inflateCap =
    maxFileBytes !== null ? Math.min(maxFileBytes, remainingTotal) : remainingTotal;
  try {
    const inflated = zlib.inflateRawSync!(compressed, { maxOutputLength: inflateCap });
    const bytes = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
    budget.liveTotalBytes += bytes.byteLength;
    if (budget.liveTotalBytes > budget.maxTotalBytes) {
      budget.fail(
        new Error(
          `ZIP archive exceeds maximum uncompressed size limit (${budget.maxTotalBytes} bytes)`
        )
      );
      return { status: 'aborted' };
    }
    return { status: 'ok', bytes };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isLimitErr =
      msg.includes('maxOutputLength') ||
      msg.includes('Cannot create a Buffer larger than') ||
      msg.includes('ERR_BUFFER_OUT_OF_BOUNDS') ||
      err instanceof RangeError;
    if (isLimitErr) {
      if (maxFileBytes !== null && inflateCap === maxFileBytes && maxFileBytes < remainingTotal) {
        return { status: 'oversized' };
      }
      budget.fail(
        new Error(
          `ZIP archive exceeds maximum uncompressed size limit (${budget.maxTotalBytes} bytes)`
        )
      );
      return { status: 'aborted' };
    }
    budget.fail(new Error(`Failed to inflate DEFLATE entry "${entryName}": ${msg}`));
    return { status: 'aborted' };
  }
}

async function inflateRawBytes(
  compressed: Uint8Array,
  maxFileBytes: number | null,
  entryName: string,
  budget: InflateBudget
): Promise<InflateOutcome> {
  if (budget.fatalError !== null) {
    return { status: 'aborted' };
  }

  if (typeof DecompressionStream !== 'undefined' && typeof ReadableStream !== 'undefined') {
    try {
      return await inflateRawWithDecompressionStream(compressed, maxFileBytes, budget);
    } catch (err) {
      if (budget.fatalError !== null) {
        return { status: 'aborted' };
      }
      const msg = err instanceof Error ? err.message : String(err);
      // Fall back to Node/Bun zlib if runtime does not support 'deflate-raw'
      const zlib = getNodeZlib();
      if (zlib && typeof zlib.inflateRawSync === 'function') {
        return inflateRawWithNodeZlib(zlib, compressed, maxFileBytes, entryName, budget);
      }
      budget.fail(new Error(`Failed to inflate DEFLATE entry "${entryName}": ${msg}`));
      return { status: 'aborted' };
    }
  }

  const zlib = getNodeZlib();
  if (zlib && typeof zlib.inflateRawSync === 'function') {
    return inflateRawWithNodeZlib(zlib, compressed, maxFileBytes, entryName, budget);
  }

  budget.fail(
    new Error(
      `DEFLATE decompression is unavailable in this runtime for "${entryName}" (missing DecompressionStream and node:zlib)`
    )
  );
  return { status: 'aborted' };
}

/**
 * Sanitizes an archive entry path to prevent Zip-Slip directory traversal attacks
 * and prototype-pollution key injection.
 * Normalizes backslashes, strips drive prefixes and leading slashes, and collapses
 * or removes `..` and `.` segments so the resulting path is strictly relative.
 */
export function sanitizeZipPath(rawPath: string): string {
  const normalized = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:/, '');
  const parts = normalized.split('/');
  const safeParts: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === '.') continue;
    if (DANGEROUS_PATH_SEGMENTS.has(trimmed)) {
      return '';
    }
    if (trimmed === '..') {
      if (safeParts.length > 0) {
        safeParts.pop();
      }
      continue;
    }
    safeParts.push(trimmed);
  }
  return safeParts.join('/');
}

function writeUInt16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function writeUInt32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function readUInt16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8)) >>> 0;
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0
  );
}

interface ZipEntryInternal {
  nameBytes: Uint8Array;
  dataBytes: Uint8Array;
  crc32: number;
  offset: number;
}

/**
 * Creates a standard PKZip v2.0 archive from a map of file paths to contents.
 */
export function createZip(files: Record<string, string | Uint8Array>): Uint8Array {
  const entries: ZipEntryInternal[] = [];
  let localSectionSize = 0;
  let centralDirSize = 0;

  const rawKeys = Object.keys(files || {});
  for (const rawKey of rawKeys) {
    const safePath = sanitizeZipPath(rawKey);
    if (!safePath) continue;

    const rawContent = files[rawKey];
    const dataBytes = toUint8Array(rawContent);
    const nameBytes = textEncoder.encode(safePath);
    const crc = computeCrc32(dataBytes);

    entries.push({
      nameBytes,
      dataBytes,
      crc32: crc,
      offset: localSectionSize
    });

    localSectionSize += 30 + nameBytes.length + dataBytes.length;
    centralDirSize += 46 + nameBytes.length;
  }

  const totalSize = localSectionSize + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  let cursor = 0;

  // 1. Write Local File Headers + File Data
  for (const entry of entries) {
    writeUInt32LE(out, cursor, LOCAL_FILE_HEADER_SIG);
    writeUInt16LE(out, cursor + 4, 20); // Version needed to extract (2.0)
    writeUInt16LE(out, cursor + 6, UTF8_FLAG); // General purpose bit flag (UTF-8)
    writeUInt16LE(out, cursor + 8, 0); // Compression method: 0 (Store)
    writeUInt16LE(out, cursor + 10, 0); // Last mod file time
    writeUInt16LE(out, cursor + 12, 0x2100); // Last mod file date (1980-01-01)
    writeUInt32LE(out, cursor + 14, entry.crc32);
    writeUInt32LE(out, cursor + 18, entry.dataBytes.length); // Compressed size
    writeUInt32LE(out, cursor + 22, entry.dataBytes.length); // Uncompressed size
    writeUInt16LE(out, cursor + 26, entry.nameBytes.length); // File name length
    writeUInt16LE(out, cursor + 28, 0); // Extra field length
    cursor += 30;

    out.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;

    out.set(entry.dataBytes, cursor);
    cursor += entry.dataBytes.length;
  }

  const centralDirOffset = cursor;

  // 2. Write Central Directory File Headers
  for (const entry of entries) {
    writeUInt32LE(out, cursor, CENTRAL_DIR_HEADER_SIG);
    writeUInt16LE(out, cursor + 4, 20); // Version made by
    writeUInt16LE(out, cursor + 6, 20); // Version needed to extract
    writeUInt16LE(out, cursor + 8, UTF8_FLAG); // General purpose bit flag
    writeUInt16LE(out, cursor + 10, 0); // Compression method: Store
    writeUInt16LE(out, cursor + 12, 0); // Last mod file time
    writeUInt16LE(out, cursor + 14, 0x2100); // Last mod file date
    writeUInt32LE(out, cursor + 16, entry.crc32);
    writeUInt32LE(out, cursor + 20, entry.dataBytes.length); // Compressed size
    writeUInt32LE(out, cursor + 24, entry.dataBytes.length); // Uncompressed size
    writeUInt16LE(out, cursor + 28, entry.nameBytes.length); // File name length
    writeUInt16LE(out, cursor + 30, 0); // Extra field length
    writeUInt16LE(out, cursor + 32, 0); // File comment length
    writeUInt16LE(out, cursor + 34, 0); // Disk number start
    writeUInt16LE(out, cursor + 36, 0); // Internal file attributes
    writeUInt32LE(out, cursor + 38, 0); // External file attributes
    writeUInt32LE(out, cursor + 42, entry.offset); // Relative offset of local header
    cursor += 46;

    out.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;
  }

  // 3. Write End of Central Directory Record (EOCD)
  writeUInt32LE(out, cursor, END_OF_CENTRAL_DIR_SIG);
  writeUInt16LE(out, cursor + 4, 0); // Number of this disk
  writeUInt16LE(out, cursor + 6, 0); // Disk where central directory starts
  writeUInt16LE(out, cursor + 8, entries.length); // Number of central dir records on this disk
  writeUInt16LE(out, cursor + 10, entries.length); // Total number of central dir records
  writeUInt32LE(out, cursor + 12, centralDirSize); // Size of central directory
  writeUInt32LE(out, cursor + 16, centralDirOffset); // Offset of start of central directory
  writeUInt16LE(out, cursor + 20, 0); // Comment length

  return out;
}

interface ParsedZipEntry {
  safeName: string;
  compressionMethod: number;
  expectedCrc: number;
  compressedSize: number;
  uncompressedSize: number;
  rawData: Uint8Array;
}

interface ParsedZipArchive {
  entries: ParsedZipEntry[];
  hasDeflate: boolean;
  skippedUnsafe: number;
  totalEntries: number;
}

function parseZipArchive(data: Uint8Array | ArrayBuffer): ParsedZipArchive {
  const bytes = toUint8Array(data);
  if (bytes.length < 22) {
    throw new Error(
      'Invalid or truncated ZIP archive: buffer shorter than minimum 22-byte EOCD record'
    );
  }

  // Locate End of Central Directory (EOCD) signature scanning backwards from end
  let eocdOffset = -1;
  const minSearchOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minSearchOffset; i--) {
    if (readUInt32LE(bytes, i) === END_OF_CENTRAL_DIR_SIG) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error(
      'Invalid ZIP archive: End of Central Directory (PK\\x05\\x06) signature not found'
    );
  }

  const totalEntries = readUInt16LE(bytes, eocdOffset + 10);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive exceeds maximum allowed entry count (${MAX_ZIP_ENTRIES})`);
  }
  const centralDirSize = readUInt32LE(bytes, eocdOffset + 12);
  const centralDirOffset = readUInt32LE(bytes, eocdOffset + 16);

  if (centralDirOffset + centralDirSize > bytes.length) {
    throw new Error('Corrupted ZIP archive: Central Directory extends past end of buffer');
  }

  const entries: ParsedZipEntry[] = [];
  let hasDeflate = false;
  let skippedUnsafe = 0;
  let cdCursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cdCursor + 46 > bytes.length) {
      throw new Error('Corrupted ZIP archive: truncated Central Directory header');
    }

    const sig = readUInt32LE(bytes, cdCursor);
    if (sig !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error(
        `Corrupted ZIP archive: invalid Central Directory signature 0x${sig.toString(16)}`
      );
    }

    const gpFlags = readUInt16LE(bytes, cdCursor + 8);
    const compressionMethod = readUInt16LE(bytes, cdCursor + 10);
    const expectedCrc = readUInt32LE(bytes, cdCursor + 16);
    const compressedSize = readUInt32LE(bytes, cdCursor + 20);
    const uncompressedSize = readUInt32LE(bytes, cdCursor + 24);
    const fileNameLen = readUInt16LE(bytes, cdCursor + 28);
    const extraLen = readUInt16LE(bytes, cdCursor + 30);
    const commentLen = readUInt16LE(bytes, cdCursor + 32);
    const localHeaderOffset = readUInt32LE(bytes, cdCursor + 42);

    const nameStart = cdCursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > bytes.length) {
      throw new Error('Corrupted ZIP archive: file name exceeds buffer');
    }

    const rawName = textDecoder.decode(bytes.subarray(nameStart, nameEnd));
    cdCursor = nameEnd + extraLen + commentLen;

    // Skip explicit directory entries
    if (rawName.endsWith('/')) continue;

    const safeName = sanitizeZipPath(rawName);
    if (!safeName) {
      skippedUnsafe++;
      continue;
    }

    // Skip macOS Finder resource fork metadata
    if (safeName === '__MACOSX' || safeName.startsWith('__MACOSX/')) {
      continue;
    }

    if (localHeaderOffset + 30 > bytes.length) {
      throw new Error(`Corrupted ZIP archive: local header offset out of bounds for ${safeName}`);
    }

    const localSig = readUInt32LE(bytes, localHeaderOffset);
    if (localSig !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`Corrupted ZIP archive: invalid Local File Header signature for ${safeName}`);
    }

    const localGpFlags = readUInt16LE(bytes, localHeaderOffset + 6);
    if (
      (gpFlags & ENCRYPTED_FLAG) !== 0 ||
      (localGpFlags & ENCRYPTED_FLAG) !== 0 ||
      compressionMethod === METHOD_WINZIP_AES
    ) {
      throw new Error(`Encrypted ZIP entry is not supported: ${safeName}`);
    }

    if (compressionMethod !== METHOD_STORE && compressionMethod !== METHOD_DEFLATE) {
      throw new Error(
        `Unsupported ZIP compression method ${compressionMethod} for ${safeName} (only Store=0 and DEFLATE=8 are supported)`
      );
    }

    const localNameLen = readUInt16LE(bytes, localHeaderOffset + 26);
    const localExtraLen = readUInt16LE(bytes, localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.length) {
      throw new Error(`Corrupted ZIP archive: file data truncated for ${safeName}`);
    }

    if (compressionMethod === METHOD_DEFLATE) {
      hasDeflate = true;
    }

    entries.push({
      safeName,
      compressionMethod,
      expectedCrc,
      compressedSize,
      uncompressedSize,
      rawData: bytes.subarray(dataStart, dataEnd)
    });
  }

  return { entries, hasDeflate, skippedUnsafe, totalEntries };
}

interface ExtractedEntryOutcome {
  kind: 'file' | 'binaryFile' | 'skippedBinary' | 'skippedOversized';
  safeName?: string;
  content?: string;
  bytes?: Uint8Array;
  byteLength?: number;
}

async function extractParsedZipDetailed(
  parsed: ParsedZipArchive,
  options: ExtractZipOptions = {}
): Promise<ExtractZipDetailedResult> {
  const maxTotalBytes =
    typeof options.maxTotalBytes === 'number' && options.maxTotalBytes > 0
      ? options.maxTotalBytes
      : MAX_ZIP_UNCOMPRESSED_BYTES;
  const maxFileBytes =
    typeof options.maxFileBytes === 'number' && options.maxFileBytes > 0
      ? options.maxFileBytes
      : null;
  const skipBinary = Boolean(options.skipBinary);
  const allowRasterImages = Boolean(options.allowRasterImages);

  const entryCount = parsed.entries.length;
  const outcomes: Array<ExtractedEntryOutcome | undefined> = new Array(entryCount);
  const budget = createInflateBudget(maxTotalBytes);

  const processEntry = async (index: number): Promise<void> => {
    if (budget.fatalError !== null) return;
    const entry = parsed.entries[index];

    if (maxFileBytes !== null && entry.uncompressedSize > maxFileBytes) {
      outcomes[index] = { kind: 'skippedOversized' };
      return;
    }

    if (entry.uncompressedSize > maxTotalBytes) {
      budget.fail(
        new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxTotalBytes} bytes)`)
      );
      return;
    }

    let fileBytes: Uint8Array;
    if (entry.compressionMethod === METHOD_DEFLATE) {
      const outcome = await inflateRawBytes(entry.rawData, maxFileBytes, entry.safeName, budget);
      if (outcome.status === 'aborted') {
        return;
      }
      if (outcome.status === 'oversized') {
        outcomes[index] = { kind: 'skippedOversized' };
        return;
      }
      fileBytes = outcome.bytes;
    } else {
      fileBytes = entry.rawData;
      if (maxFileBytes !== null && fileBytes.byteLength > maxFileBytes) {
        outcomes[index] = { kind: 'skippedOversized' };
        return;
      }
      budget.liveTotalBytes += fileBytes.byteLength;
      if (budget.liveTotalBytes > maxTotalBytes) {
        budget.fail(
          new Error(`ZIP archive exceeds maximum uncompressed size limit (${maxTotalBytes} bytes)`)
        );
        return;
      }
    }

    if (budget.fatalError !== null) return;

    const actualCrc = computeCrc32(fileBytes);
    if (actualCrc !== entry.expectedCrc) {
      budget.fail(
        new Error(
          `CRC32 integrity mismatch for ${entry.safeName}: expected 0x${entry.expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`
        )
      );
      return;
    }

    if (allowRasterImages && isAllowlistedRasterImage(entry.safeName)) {
      outcomes[index] = {
        kind: 'binaryFile',
        safeName: entry.safeName,
        bytes: new Uint8Array(fileBytes),
        byteLength: fileBytes.byteLength
      };
      return;
    }

    if (skipBinary) {
      const decoded = decodeTextIfNotBinary(fileBytes);
      if (decoded === null) {
        outcomes[index] = { kind: 'skippedBinary', byteLength: fileBytes.byteLength };
        return;
      }
      outcomes[index] = {
        kind: 'file',
        safeName: entry.safeName,
        content: decoded,
        byteLength: fileBytes.byteLength
      };
      return;
    }

    outcomes[index] = {
      kind: 'file',
      safeName: entry.safeName,
      content: textDecoder.decode(fileBytes),
      byteLength: fileBytes.byteLength
    };
  };

  if (entryCount > 0) {
    let nextIndex = 0;
    const workerCount = parsed.hasDeflate ? Math.min(DEFLATE_CONCURRENCY, entryCount) : 1;
    const workers: Array<Promise<void>> = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push(
        (async () => {
          while (budget.fatalError === null) {
            const current = nextIndex++;
            if (current >= entryCount) break;
            await processEntry(current);
          }
        })()
      );
    }
    await Promise.all(workers);
  }

  if (budget.fatalError !== null) {
    throw budget.fatalError;
  }

  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  const binaryResult: Record<string, Uint8Array> = Object.create(null) as Record<
    string,
    Uint8Array
  >;
  let totalExtractedBytes = 0;
  let skippedBinary = 0;
  let skippedOversized = 0;

  for (let i = 0; i < entryCount; i++) {
    const outcome = outcomes[i];
    if (!outcome) continue;
    if (outcome.kind === 'skippedOversized') {
      skippedOversized++;
      continue;
    }
    totalExtractedBytes += outcome.byteLength ?? 0;
    if (totalExtractedBytes > maxTotalBytes) {
      throw new Error(
        `ZIP archive exceeds maximum uncompressed size limit (${maxTotalBytes} bytes)`
      );
    }
    if (outcome.kind === 'skippedBinary') {
      skippedBinary++;
      continue;
    }
    if (outcome.kind === 'binaryFile' && outcome.safeName && outcome.bytes) {
      delete result[outcome.safeName];
      binaryResult[outcome.safeName] = outcome.bytes;
      continue;
    }
    if (outcome.safeName !== undefined && outcome.content !== undefined) {
      delete binaryResult[outcome.safeName];
      result[outcome.safeName] = outcome.content;
    }
  }

  const rawFiles: Record<string, string> = { ...result };
  const rawBinaryFiles: Record<string, Uint8Array> = { ...binaryResult };
  const hasBinaryFiles = Object.keys(rawBinaryFiles).length > 0;
  let finalFiles = rawFiles;
  let finalBinaryFiles = rawBinaryFiles;
  let strippedRoot: string | null = null;

  if (options.stripCommonRoot) {
    if (!hasBinaryFiles) {
      const stripped = stripCommonRootFolder(rawFiles, options.stripCommonRoot);
      finalFiles = stripped.files;
      strippedRoot = stripped.strippedRoot;
    } else {
      const combinedKeys: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const k of Object.keys(rawFiles)) combinedKeys[k] = '';
      for (const k of Object.keys(rawBinaryFiles)) combinedKeys[k] = '';
      const probe = stripCommonRootFolder(combinedKeys, options.stripCommonRoot);
      if (probe.strippedRoot) {
        strippedRoot = probe.strippedRoot;
        const prefix = `${probe.strippedRoot}/`;
        const nextFiles: Record<string, string> = Object.create(null) as Record<string, string>;
        for (const [k, v] of Object.entries(rawFiles)) {
          const nextPath = k.startsWith(prefix) ? k.slice(prefix.length) : k;
          if (nextPath) nextFiles[nextPath] = v;
        }
        const nextBin: Record<string, Uint8Array> = Object.create(null) as Record<
          string,
          Uint8Array
        >;
        for (const [k, v] of Object.entries(rawBinaryFiles)) {
          const nextPath = k.startsWith(prefix) ? k.slice(prefix.length) : k;
          if (nextPath) nextBin[nextPath] = v;
        }
        finalFiles = { ...nextFiles };
        finalBinaryFiles = { ...nextBin };
      }
    }
  }

  return {
    files: finalFiles,
    binaryFiles: finalBinaryFiles,
    skippedBinary,
    skippedOversized,
    skippedUnsafe: parsed.skippedUnsafe,
    strippedRoot,
    totalEntries: parsed.totalEntries
  };
}

/**
 * Extracts a PKZip v2.0 archive asynchronously (supporting both Store=0 and
 * DEFLATE=8) and returns detailed extraction counts including skipped binary,
 * oversized, and unsafe entries.
 */
export async function extractZipDetailed(
  data: Uint8Array | ArrayBuffer,
  options: ExtractZipOptions = {}
): Promise<ExtractZipDetailedResult> {
  const parsed = parseZipArchive(data);
  return extractParsedZipDetailed(parsed, options);
}

/**
 * Extracts a PKZip v2.0 archive asynchronously into a UTF-8 file dictionary.
 * Supports both Store (method 0) and DEFLATE (method 8).
 */
export async function extractZipAsync(
  data: Uint8Array | ArrayBuffer,
  options: ExtractZipOptions = {}
): Promise<Record<string, string>> {
  const detailed = await extractZipDetailed(data, options);
  return detailed.files;
}

/**
 * Extracts a PKZip v2.0 archive into a UTF-8 file dictionary (`Record<string, string>`).
 * Returns synchronously for Store-only (method 0) archives and returns a Promise
 * for archives containing DEFLATE (method 8) entries.
 * Validates magic headers, checks boundaries, verifies CRC32, and sanitizes paths.
 */
export function extractZip(
  data: Uint8Array | ArrayBuffer,
  options: ExtractZipOptions = {}
): Record<string, string> | Promise<Record<string, string>> {
  const parsed = parseZipArchive(data);
  if (parsed.hasDeflate) {
    return extractParsedZipDetailed(parsed, options).then((detailed) => detailed.files);
  }

  const maxTotalBytes =
    typeof options.maxTotalBytes === 'number' && options.maxTotalBytes > 0
      ? options.maxTotalBytes
      : MAX_ZIP_UNCOMPRESSED_BYTES;
  const maxFileBytes =
    typeof options.maxFileBytes === 'number' && options.maxFileBytes > 0
      ? options.maxFileBytes
      : null;
  const skipBinary = Boolean(options.skipBinary);

  const result: Record<string, string> = Object.create(null) as Record<string, string>;
  let totalExtractedBytes = 0;

  for (const entry of parsed.entries) {
    const fileBytes = entry.rawData;
    if (maxFileBytes !== null && fileBytes.byteLength > maxFileBytes) {
      continue;
    }

    totalExtractedBytes += fileBytes.byteLength;
    if (totalExtractedBytes > maxTotalBytes) {
      throw new Error(
        `ZIP archive exceeds maximum uncompressed size limit (${maxTotalBytes} bytes)`
      );
    }

    const actualCrc = computeCrc32(fileBytes);
    if (actualCrc !== entry.expectedCrc) {
      throw new Error(
        `CRC32 integrity mismatch for ${entry.safeName}: expected 0x${entry.expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}`
      );
    }

    if (skipBinary) {
      const decoded = decodeTextIfNotBinary(fileBytes);
      if (decoded === null) {
        continue;
      }
      result[entry.safeName] = decoded;
    } else {
      result[entry.safeName] = textDecoder.decode(fileBytes);
    }
  }

  const rawFiles: Record<string, string> = { ...result };
  if (options.stripCommonRoot) {
    return stripCommonRootFolder(rawFiles, options.stripCommonRoot).files;
  }
  return rawFiles;
}

export default {
  createZip,
  extractZip,
  extractZipAsync,
  extractZipDetailed,
  isBinaryBytes,
  stripCommonRootFolder,
  computeCrc32,
  sanitizeZipPath,
  toUint8Array
};
