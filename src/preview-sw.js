/**
 * @innovatorved/code-lab — Web Preview Virtual Loopback Service Worker (Milestone 3)
 * ============================================================================
 * Intercepts same-origin requests to `/__preview/:port/*`, forwards them to the
 * live CodeLab workbench window via a MessageChannel bridge, and streams the
 * in-browser virtual runtime's response back to the requesting tab.
 *
 * This enables "pop out to tab" Web Preview for virtual HTTP / Bun servers that
 * exist only inside the workbench's in-memory runtime (no real OS socket).
 *
 * The Content-Security-Policy, the storage shims and the violation reporter all
 * come from `src/csp.ts`, which the build prepends to this file. The workbench
 * embeds the same module, so the two can never drift.
 *
 * Zero dependencies. Plain Service Worker script (no module imports) so it can
 * be registered directly from any host origin.
 */

'use strict';

const PREVIEW_PREFIX = '/__preview/';
const STDIN_PREFIX = '/__codelab_stdin/';
const DISPATCH_TIMEOUT_MS = 15000;
const MAX_CONFIG_LENGTH = 8192;

// Policy configured by the workbench via authenticated handshake / postMessage.
// The worker cannot read the host's options, so the host pushes the resolved
// policy after registering.
let configuredCsp = null;

// Verified workbench WindowClient IDs that completed the registration handshake.
const verifiedWorkbenchIds = new Set();

// Client IDs observed receiving `/__preview/` documents or referrer-routed
// preview subresources. Permanently disqualified from impersonating a workbench
// even if the preview tab rewrites its URL via history.replaceState.
const previewClientIds = new Set();

// Dedicated MessagePorts bound by verified workbenches during handshake.
const boundWorkbenchPorts = new Set();

// Authenticated stdin tokens bound to verified workbench WindowClient IDs.
const verifiedStdinTokens = new Map();

function isValidWorkbenchUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  if (/^(?:blob:|data:|about:srcdoc)/i.test(rawUrl)) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    console.warn('[code-lab] preview-sw: invalid client URL', err);
    return false;
  }
  if (parsed.origin !== self.location.origin) return false;
  if (/\/__preview\//.test(parsed.pathname) || /\/__preview\//.test(rawUrl)) return false;
  return true;
}

function isValidWorkbenchSource(source) {
  if (!source || typeof source !== 'object') return false;
  if (!isValidWorkbenchUrl(source.url)) return false;
  if (typeof source.id === 'string' && source.id && previewClientIds.has(source.id)) {
    return false;
  }
  return true;
}

function applyCspConfig(cspValue, replyPort, fallbackSource) {
  const csp = typeof cspValue === 'string' ? cspValue.trim() : '';
  if (!csp || csp.length > MAX_CONFIG_LENGTH || /[\r\n]/.test(csp)) return false;
  configuredCsp = csp;
  // Acknowledge so the host can wait for confirmation before loading a frame.
  try {
    if (replyPort && typeof replyPort.postMessage === 'function') {
      replyPort.postMessage({ type: 'codelab:config-ready' });
    } else if (fallbackSource && typeof fallbackSource.postMessage === 'function') {
      fallbackSource.postMessage({ type: 'codelab:config-ready' });
    }
  } catch (err) {
    // The client may have navigated away between postMessage and reply.
    console.warn('[code-lab] preview-sw: config acknowledgement failed', err);
  }
  return true;
}

function registerStdinToken(token, clientId) {
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return false;
  if (typeof clientId !== 'string' || !clientId || !verifiedWorkbenchIds.has(clientId))
    return false;
  verifiedStdinTokens.set(token, clientId);
  return true;
}

function bindWorkbenchPort(port, clientId) {
  if (!port || boundWorkbenchPorts.has(port)) return;
  boundWorkbenchPorts.add(port);
  port.onmessage = (portEvent) => {
    const msg = portEvent && portEvent.data;
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'codelab:stdin-register') {
      const ok = registerStdinToken(msg.token, clientId);
      const ackPort = (portEvent.ports && portEvent.ports[0]) || port;
      try {
        if (ackPort && typeof ackPort.postMessage === 'function') {
          ackPort.postMessage({ type: 'codelab:stdin-ready', ok });
        }
      } catch (err) {
        console.warn('[code-lab] preview-sw: stdin-register ack failed', err);
      }
      return;
    }
    if (msg.type !== 'codelab:config') return;
    const ackPort = (portEvent.ports && portEvent.ports[0]) || port;
    applyCspConfig(msg.csp, ackPort, null);
  };
  if (typeof port.start === 'function') {
    try {
      port.start();
    } catch (err) {
      console.debug('[code-lab] preview-sw: workbench port.start failed', err);
    }
  }
}

function cspModule() {
  // `CodeLabCsp` is declared by the prepended csp bundle (src/csp.ts).
  return typeof CodeLabCsp !== 'undefined' ? CodeLabCsp : null;
}

function previewPolicy() {
  if (configuredCsp) return configuredCsp;
  const csp = cspModule();
  if (!csp) return "default-src 'self'; object-src 'none'";
  // The workbench pushes its resolved policy on registration, so this branch
  // only runs in the brief window before that message arrives. Use the
  // documented default (`balanced`) rather than a stricter one, otherwise the
  // very first preview of a CDN-based app can be blocked by a race.
  return csp.buildPreviewPolicy({ hostOrigin: self.location.origin, mode: 'balanced' });
}

function previewShims() {
  const csp = cspModule();
  return csp ? csp.buildPreviewShims() : '';
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event && event.data;
  if (!data || typeof data.type !== 'string') return;

  if (data.type === 'codelab:workbench-handshake') {
    // Fail closed: require a valid same-origin non-preview WindowClient with an ID.
    if (!isValidWorkbenchSource(event.source)) return;
    const clientId = typeof event.source.id === 'string' ? event.source.id : '';
    if (!clientId) return;

    verifiedWorkbenchIds.add(clientId);
    if (typeof data.stdinToken === 'string') {
      registerStdinToken(data.stdinToken, clientId);
    }
    const port = event.ports && event.ports[0] ? event.ports[0] : null;
    if (port) {
      bindWorkbenchPort(port, clientId);
    }

    if (typeof data.csp === 'string') {
      applyCspConfig(data.csp, port, event.source);
      return;
    }

    try {
      if (port && typeof port.postMessage === 'function') {
        port.postMessage({ type: 'codelab:workbench-ready' });
      } else if (typeof event.source.postMessage === 'function') {
        event.source.postMessage({ type: 'codelab:workbench-ready' });
      }
    } catch (err) {
      console.warn('[code-lab] preview-sw: handshake acknowledgement failed', err);
    }
    return;
  }

  if (data.type !== 'codelab:config') return;

  // Fail closed: reject null/url-less/cross-origin/preview/unverified sources.
  if (!isValidWorkbenchSource(event.source)) return;
  const clientId = typeof event.source.id === 'string' ? event.source.id : '';
  if (!clientId || !verifiedWorkbenchIds.has(clientId)) return;

  const replyPort = event.ports && event.ports[0] ? event.ports[0] : null;
  applyCspConfig(data.csp, replyPort, event.source);
});

function parsePreviewPath(pathname) {
  const match = pathname.match(/^\/__preview\/(\d+)(\/.*)?$/);
  if (!match) return null;
  return { port: Number(match[1]), path: match[2] || '/' };
}

function escapeMetaAttr(val) {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function previewErrorResponse(status, title, message) {
  const csp = previewPolicy();
  const safeCsp = escapeMetaAttr(csp);
  const body =
    `<!doctype html><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="${safeCsp}">` +
    `<title>${title}</title>` +
    `<body style="font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#666;background:#0a0a0a">` +
    `<h1 style="color:#e5e5e5;font-size:18px">${title}</h1><p>${message}</p></body>`;
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

/** Inject the policy, a base URL and the sandbox shims into an HTML response. */
function injectPreviewHead(html, port) {
  const csp = previewPolicy();
  const safeCsp = escapeMetaAttr(csp);
  const shims = previewShims();
  const cspMod = cspModule();
  const tags = [];
  // Always inject the workbench CSP <meta>: browsers intersect multiple
  // policies, so untrusted or empty page-supplied CSP tags can never weaken
  // or suppress the host policy.
  tags.push(`<meta http-equiv="Content-Security-Policy" content="${safeCsp}">`);

  const uncommented =
    cspMod && typeof cspMod.stripHtmlComments === 'function'
      ? cspMod.stripHtmlComments(html)
      : html.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
  const hasBase = /<base\b/i.test(uncommented);
  const hasShims = /<script\b[^>]*\bdata-codelab-preview-shims\b/i.test(uncommented);

  if (!hasBase) tags.push(`<base href="${PREVIEW_PREFIX}${Number(port) || 3000}/">`);
  if (!hasShims && shims) tags.push(shims);
  if (tags.length === 0) return html;

  const injection = tags.join('');
  if (cspMod && typeof cspMod.insertIntoHtmlHead === 'function') {
    return cspMod.insertIntoHtmlHead(html, injection);
  }
  return `<head>${injection}</head>${html}`;
}

async function proxyVirtualRequest(event, port, targetPath) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const validClients = (clients || []).filter((c) => isValidWorkbenchSource(c));
  const verifiedClients = validClients.filter(
    (c) => typeof c.id === 'string' && c.id && verifiedWorkbenchIds.has(c.id)
  );
  // Once at least one workbench has authenticated, only dispatch to verified
  // workbench clients so a preview tab that rewrote its URL via
  // history.replaceState cannot hijack dispatch. Before any handshake arrives
  // (e.g., right after a worker restart), fall back to strictly validated
  // same-origin non-preview clients (never matching missing c.url).
  const workbenchClients = verifiedWorkbenchIds.size > 0 ? verifiedClients : validClients;
  if (!workbenchClients.length) {
    return previewErrorResponse(
      503,
      'No active CodeLab workbench',
      'Return to the CodeLab IDE tab so the virtual runtime can serve this preview.'
    );
  }

  const client = workbenchClients[0];
  const channel = new MessageChannel();
  const request = event.request;
  const method = request.method || 'GET';

  const headers = {};
  try {
    for (const [key, value] of request.headers.entries()) {
      headers[key.toLowerCase()] = value;
    }
  } catch (err) {
    // Opaque or unsupported header collection; forward without request headers.
    console.warn('[code-lab] preview-sw: could not read request headers', err);
  }

  let body = null;
  if (!['GET', 'HEAD'].includes(method)) {
    try {
      body = await request.arrayBuffer();
    } catch (err) {
      console.warn('[code-lab] preview-sw: could not read request body', err);
    }
  }

  const response = await new Promise((resolve) => {
    const closePort = () => {
      try {
        channel.port1.onmessage = null;
        if (typeof channel.port1.close === 'function') channel.port1.close();
      } catch (err) {
        console.debug('[code-lab] preview-sw: port1.close failed', err);
      }
    };

    const timer = setTimeout(() => {
      closePort();
      resolve({
        status: 504,
        statusText: 'Gateway Timeout',
        headers: { 'Content-Type': 'text/html' },
        body: '<h1>504 Gateway Timeout</h1><p>The virtual workbench did not respond in time.</p>'
      });
    }, DISPATCH_TIMEOUT_MS);

    channel.port1.onmessage = (messageEvent) => {
      clearTimeout(timer);
      closePort();
      resolve(messageEvent.data);
    };

    client.postMessage(
      {
        type: 'CODELAB_SW_DISPATCH',
        port,
        url: `http://127.0.0.1:${port}${targetPath}`,
        method,
        headers,
        body
      },
      [channel.port2]
    );
  });

  const status = (response && response.status) || 200;
  const isNullBodyStatus = status === 101 || status === 204 || status === 205 || status === 304;
  let responseBody = isNullBodyStatus
    ? null
    : response && response.body !== undefined
      ? response.body
      : null;
  const responseHeaders = new Headers((response && response.headers) || {});
  const contentType = (responseHeaders.get('content-type') || '').trim();
  const isHtmlLike = /\b(?:text\/html|application\/xhtml\+xml)\b/i.test(contentType);
  const isExecutableMarkup =
    isHtmlLike ||
    /\b(?:image\/svg\+xml|application\/xml|text\/xml)\b/i.test(contentType) ||
    !contentType;

  if (!contentType) {
    responseHeaders.set('Content-Type', 'text/plain; charset=utf-8');
  }
  // Prevent MIME-sniffing binary/JSON/text responses into executable HTML/SVG on all responses.
  responseHeaders.set('X-Content-Type-Options', 'nosniff');

  // Decode Uint8Array / ArrayBuffer HTML/XHTML bodies so head injection always applies.
  if (isHtmlLike && responseBody && typeof responseBody !== 'string') {
    try {
      if (
        responseBody instanceof ArrayBuffer ||
        ArrayBuffer.isView(responseBody) ||
        Object.prototype.toString.call(responseBody) === '[object ArrayBuffer]'
      ) {
        responseBody = new TextDecoder('utf-8').decode(responseBody);
      }
    } catch (err) {
      console.warn('[code-lab] preview-sw: failed to decode HTML buffer', err);
    }
  }

  // Inject the policy and a <base> so relative asset URLs in HTML/XHTML responses
  // resolve under the `/__preview/:port/` namespace rather than the host root.
  if (isHtmlLike && typeof responseBody === 'string') {
    responseBody = injectPreviewHead(responseBody, port);
  }

  // Attach Content-Security-Policy to every executable document/markup response
  // (HTML, XHTML, SVG, XML, and untyped responses) so inline scripts cannot bypass CSP.
  if (isExecutableMarkup) {
    responseHeaders.set('Content-Security-Policy', previewPolicy());
  }

  return new Response(responseBody, {
    status,
    statusText: (response && response.statusText) || 'OK',
    headers: responseHeaders
  });
}

function jsonStdinResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function proxyStdinRequest(event) {
  const request = event.request;
  if ((request.method || 'GET').toUpperCase() !== 'POST') {
    return jsonStdinResponse(405, { status: 'error', error: 'Method Not Allowed' });
  }
  if (
    typeof event.clientId === 'string' &&
    event.clientId &&
    previewClientIds.has(event.clientId)
  ) {
    return jsonStdinResponse(403, { status: 'error', error: 'Forbidden' });
  }
  let token = '';
  try {
    token = request.headers.get('x-codelab-stdin-token') || '';
  } catch (err) {
    console.warn('[code-lab] preview-sw: could not read stdin token header', err);
  }
  const targetClientId = token ? verifiedStdinTokens.get(token) : null;
  if (!targetClientId || !verifiedWorkbenchIds.has(targetClientId)) {
    return jsonStdinResponse(403, { status: 'error', error: 'Unauthorized stdin request' });
  }

  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const targetClient = (clients || []).find(
    (c) =>
      c &&
      typeof c.id === 'string' &&
      c.id === targetClientId &&
      verifiedWorkbenchIds.has(c.id) &&
      isValidWorkbenchSource(c)
  );
  if (!targetClient) {
    return jsonStdinResponse(503, { status: 'error', error: 'No active CodeLab workbench' });
  }

  let bodyData = {};
  try {
    const rawText = await request.text();
    if (rawText) bodyData = JSON.parse(rawText);
  } catch (err) {
    console.warn('[code-lab] preview-sw: malformed stdin request payload', err);
    return jsonStdinResponse(400, { status: 'error', error: 'Invalid stdin request payload' });
  }

  const channel = new MessageChannel();
  const reply = await new Promise((resolve) => {
    const closePort = () => {
      try {
        channel.port1.onmessage = null;
        if (typeof channel.port1.close === 'function') channel.port1.close();
      } catch (err) {
        console.debug('[code-lab] preview-sw: stdin port1.close failed', err);
      }
    };
    channel.port1.onmessage = (messageEvent) => {
      closePort();
      resolve(messageEvent.data || { status: 'eof' });
    };
    try {
      targetClient.postMessage(
        {
          type: 'CODELAB_SW_STDIN',
          token,
          reqId: typeof bodyData.reqId === 'string' ? bodyData.reqId : '',
          prompt: typeof bodyData.prompt === 'string' ? bodyData.prompt : '',
          stdoutSeq: typeof bodyData.stdoutSeq === 'number' ? bodyData.stdoutSeq : 0
        },
        [channel.port2]
      );
    } catch (err) {
      closePort();
      resolve({
        status: 'error',
        error: `Failed to forward stdin request: ${String((err && err.message) || err)}`
      });
    }
  });

  return jsonStdinResponse(200, reply);
}

self.addEventListener('fetch', (event) => {
  let url;
  try {
    url = new URL(event.request.url);
  } catch (err) {
    // Non-standard request URL; let the network handle it.
    console.warn('[code-lab] preview-sw: unparsable request URL', err);
    return;
  }

  // Only handle requests on this origin (never proxy third-party traffic).
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith(STDIN_PREFIX)) {
    event.respondWith(proxyStdinRequest(event));
    return;
  }

  const direct = parsePreviewPath(url.pathname);
  if (direct) {
    if (typeof event.resultingClientId === 'string' && event.resultingClientId) {
      previewClientIds.add(event.resultingClientId);
      verifiedWorkbenchIds.delete(event.resultingClientId);
    }
    const targetPath = (direct.path || '/') + (url.search || '');
    event.respondWith(proxyVirtualRequest(event, direct.port, targetPath));
    return;
  }

  // Secondary route: root-relative sub-resources requested by a preview page
  // (e.g. `/app.js` referenced from `/__preview/3000/`) are attributed to the
  // originating preview tab via the request referrer. Top-level navigations are
  // redirected back under `/__preview/:port/` so no preview document ever runs
  // at a non-`/__preview/` URL on the host origin.
  const referrer = event.request.referrer || '';
  if (!referrer) return;

  let refUrl;
  try {
    refUrl = new URL(referrer);
  } catch {
    // Opaque or malformed referrer; let the network handle the request.
    return;
  }
  if (refUrl.origin !== self.location.origin) return;

  const refPreview = parsePreviewPath(refUrl.pathname);
  if (refPreview) {
    if (typeof event.resultingClientId === 'string' && event.resultingClientId) {
      previewClientIds.add(event.resultingClientId);
      verifiedWorkbenchIds.delete(event.resultingClientId);
    }
    if (
      typeof event.clientId === 'string' &&
      event.clientId &&
      !verifiedWorkbenchIds.has(event.clientId)
    ) {
      previewClientIds.add(event.clientId);
    }
    const refPort = refPreview.port;
    if (event.request.mode === 'navigate') {
      const redirectUrl = `${url.origin}${PREVIEW_PREFIX}${refPort}${url.pathname}${url.search || ''}`;
      event.respondWith(Response.redirect(redirectUrl, 302));
      return;
    }
    event.respondWith(proxyVirtualRequest(event, refPort, url.pathname + (url.search || '')));
  }
});
