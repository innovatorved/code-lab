#!/usr/bin/env node
'use strict';

/**
 * Pinned unkernel asset fetcher (`tools/fetch-unkernel.js`)
 *
 * Downloads the exact unkernel release that `@innovatorved/code-lab/extensions/linux`
 * is tested against, verifies every byte, and writes it into a directory a host
 * serves statically (for example `public/linux/`):
 *
 *   <out>/alpine.erofs        Alpine distro image (sha256 pinned below)
 *   <out>/sdk/web.mjs         unkernel browser SDK + unkernel.wasm (npm tarball, sha512 pinned)
 *
 * Usage:
 *   node tools/fetch-unkernel.js --out public/linux            # distro + SDK
 *   node tools/fetch-unkernel.js --out public/linux --no-sdk   # distro only (SDK from jsDelivr)
 *
 * `--out` must resolve inside the current working directory.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const UNKERNEL_VERSION = '0.3.0-261202-b033dc7';
const TARBALL_URL = `https://registry.npmjs.org/unkernel/-/unkernel-${UNKERNEL_VERSION}.tgz`;
const TARBALL_INTEGRITY =
  'sha512-j09cYr6iNkv9sNRKbfXKmZx1JFe2E8VY4rOPB8pMw1zOg/vAIl6Mm51CRRfqr+xyhFYkZ8x6CuEvJQmzO9kfaw==';
const DISTROS = {
  alpine: {
    url: `https://github.com/pithings/unkernel/releases/download/v${UNKERNEL_VERSION}/alpine.erofs`,
    file: 'alpine.erofs',
    size: 4046848,
    sha256: '2826402c876e22d1ac0fa07d9324eb66273234aaaf8e81b8b8521db517e3c395'
  }
};
// The browser entry and every chunk it can import; GL/Vulkan wasm and Node entries are not needed.
const SDK_FILES = new Set([
  'package/dist/web.mjs',
  'package/dist/unkernel.wasm',
  'package/dist/_chunks/core.mjs',
  'package/dist/_chunks/client.mjs',
  'package/dist/_chunks/vk-host.mjs',
  'package/dist/_chunks/vk-shader.mjs',
  'package/LICENSE',
  'package/LICENSE-MIT',
  'package/THIRD-PARTY.md'
]);

function parseArgs(argv) {
  const args = { out: null, sdk: true, distro: 'alpine' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') args.out = argv[++i];
    else if (a === '--no-sdk') args.sdk = false;
    else if (a === '--distro') args.distro = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

function resolveOutDir(rel) {
  if (typeof rel !== 'string' || rel.length === 0) throw new Error('--out <dir> is required');
  const base = process.cwd();
  const resolved = path.resolve(base, rel);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error(`--out must stay inside ${base}`);
  }
  return resolved;
}

async function download(url) {
  if (!url.startsWith('https://')) throw new Error(`Refusing non-HTTPS download: ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (res.status !== 200) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function verifySha256(buf, expectedHex, label) {
  const actual = crypto.createHash('sha256').update(buf).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expectedHex))) {
    throw new Error(`${label}: sha256 mismatch (expected ${expectedHex}, got ${actual})`);
  }
}

function verifyIntegrity(buf, integrity, label) {
  const [algo, expected] = integrity.split('-');
  const actual = crypto.createHash(algo).update(buf).digest('base64');
  if (!crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    throw new Error(`${label}: ${algo} integrity mismatch`);
  }
}

/** Minimal ustar reader: yields { name, data } for regular files. */
function* readTar(buf) {
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) return;
    const field = (start, len) =>
      header
        .subarray(start, start + len)
        .toString('utf8')
        .replace(/\0.*$/s, '');
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const type = field(156, 1);
    const dataStart = off + 512;
    if (type === '0' || type === '') {
      yield { name, data: buf.subarray(dataStart, dataStart + size) };
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
}

function writeFileAtomic(target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, target);
}

function isFresh(target, sha256) {
  try {
    const buf = fs.readFileSync(target);
    verifySha256(buf, sha256, target);
    return true;
  } catch (_) {
    return false;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node tools/fetch-unkernel.js --out <dir> [--no-sdk] [--distro alpine]');
    return;
  }
  const outDir = resolveOutDir(args.out);
  const distro = Object.prototype.hasOwnProperty.call(DISTROS, args.distro)
    ? DISTROS[args.distro]
    : null;
  if (!distro)
    throw new Error(
      `Unsupported distro "${args.distro}" (supported: ${Object.keys(DISTROS).join(', ')})`
    );

  const distroTarget = path.join(outDir, distro.file);
  if (isFresh(distroTarget, distro.sha256)) {
    console.log(`✓ ${path.relative(process.cwd(), distroTarget)} already verified`);
  } else {
    const img = await download(distro.url);
    if (img.length !== distro.size)
      throw new Error(`${distro.file}: expected ${distro.size} bytes, got ${img.length}`);
    verifySha256(img, distro.sha256, distro.file);
    writeFileAtomic(distroTarget, img);
    console.log(
      `✓ ${path.relative(process.cwd(), distroTarget)} (${(img.length / 1048576).toFixed(2)} MiB, sha256 verified)`
    );
  }

  if (args.sdk) {
    const tgz = await download(TARBALL_URL);
    verifyIntegrity(tgz, TARBALL_INTEGRITY, 'unkernel tarball');
    const tar = zlib.gunzipSync(tgz);
    const sdkDir = path.join(outDir, 'sdk');
    let count = 0;
    for (const entry of readTar(tar)) {
      if (!SDK_FILES.has(entry.name)) continue;
      const rel = entry.name.replace(/^package\/(dist\/)?/, '');
      writeFileAtomic(path.join(sdkDir, rel), entry.data);
      count++;
    }
    if (count !== SDK_FILES.size)
      throw new Error(`unkernel tarball: expected ${SDK_FILES.size} files, found ${count}`);
    console.log(
      `✓ ${path.relative(process.cwd(), sdkDir)}/ unkernel@${UNKERNEL_VERSION} SDK (sha512 verified)`
    );
  }
}

module.exports = { UNKERNEL_VERSION, DISTROS, readTar, resolveOutDir };

if (require.main === module) {
  main().catch((err) => {
    console.error(`✖ fetch-unkernel: ${err.message}`);
    process.exit(1);
  });
}
