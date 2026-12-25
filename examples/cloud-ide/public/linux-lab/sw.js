// unkernel reads the distro image with HTTP Range requests, which Cloudflare
// Pages' static asset server ignores. This worker downloads the image once,
// keeps it in Cache Storage, and answers Range requests from memory.
const CACHE_NAME = 'codelab-linux-image-v1';
const IMAGE_PATH = '/linux/alpine.erofs';
const RANGE_RE = /^bytes=(\d*)-(\d*)$/;

let imagePromise = null;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith('codelab-linux-image-') && n !== CACHE_NAME)
          .map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || url.pathname !== IMAGE_PATH) return;
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return;
  event.respondWith(serve(event.request));
});

async function loadImage() {
  const cache = await caches.open(CACHE_NAME);
  let response = await cache.match(IMAGE_PATH);
  if (!response) {
    const fresh = await fetch(IMAGE_PATH, { cache: 'no-cache' });
    if (!fresh.ok) throw new Error(`${IMAGE_PATH}: HTTP ${fresh.status}`);
    await cache.put(IMAGE_PATH, fresh.clone());
    response = fresh;
  }
  const etag = response.headers.get('ETag') || '';
  return { bytes: await response.arrayBuffer(), etag };
}

function image() {
  if (!imagePromise) {
    imagePromise = loadImage().catch((err) => {
      imagePromise = null;
      throw err;
    });
  }
  return imagePromise;
}

function parseRange(header, size) {
  const match = RANGE_RE.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === '')) return null;
  let start;
  let end;
  if (match[1] === '') {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size)
    return null;
  return { start, end };
}

async function serve(request) {
  let img;
  try {
    img = await image();
  } catch (err) {
    return new Response(String(err && err.message), { status: 502 });
  }
  const size = img.bytes.byteLength;
  const headers = new Headers({
    'Content-Type': 'application/octet-stream',
    'Accept-Ranges': 'bytes'
  });
  if (img.etag) headers.set('ETag', img.etag);
  const rangeHeader = request.headers.get('Range');
  if (!rangeHeader) {
    headers.set('Content-Length', String(size));
    return new Response(request.method === 'HEAD' ? null : img.bytes, { status: 200, headers });
  }
  const range = parseRange(rangeHeader, size);
  if (range === null) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  headers.set('Content-Length', String(range.end - range.start + 1));
  headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
  const body = request.method === 'HEAD' ? null : img.bytes.slice(range.start, range.end + 1);
  return new Response(body, { status: 206, headers });
}
