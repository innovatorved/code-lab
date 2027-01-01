import * as PreviewCsp from '../csp';
const root =
  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
const _wbComponents = (root && root.CodeLabWorkbenchComponents) || {};
const CL_ICONS = Object.assign({}, _wbComponents.CL_ICONS || {});
const _sharedHtmlMod = (root && root.CodeLabHtml) || {};
const escapeHtml = (v) =>
  _sharedHtmlMod.escapeHtml ? _sharedHtmlMod.escapeHtml(v) : String(v ?? '');
const html = (...args) => (_sharedHtmlMod.html ? _sharedHtmlMod.html(...args) : '');
const raw = (v) => (_sharedHtmlMod.raw ? _sharedHtmlMod.raw(v) : String(v ?? ''));
const isSafeHtml = (v) => (_sharedHtmlMod.isSafeHtml ? _sharedHtmlMod.isSafeHtml(v) : false);
const PREVIEW_RELAY_AVAILABLE = false;
const SAFE_HTTP_METHOD_CLASSES = new Set(['get', 'post', 'put', 'patch', 'delete']);
function normalizeMethodLabel(method) {
  return typeof method === 'string' && method.trim() ? method : 'GET';
}
function safeMethodClass(method) {
  const normalized = normalizeMethodLabel(method).trim().toLowerCase();
  return SAFE_HTTP_METHOD_CLASSES.has(normalized) ? normalized : 'other';
}
const getModular = () => (root && root.CodeLabModular) || null;
const ensureDecorativeSvgAriaHidden = (...args) =>
  _wbComponents && typeof _wbComponents.ensureDecorativeSvgAriaHidden === 'function'
    ? _wbComponents.ensureDecorativeSvgAriaHidden(...args)
    : String(args[0] ?? '');
const renderIconButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderIconButton === 'function'
    ? _wbComponents.renderIconButton(...args)
    : '';
const renderToggleButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderToggleButton === 'function'
    ? _wbComponents.renderToggleButton(...args)
    : '';
const syncToggleButtonState = (...args) =>
  _wbComponents && typeof _wbComponents.syncToggleButtonState === 'function'
    ? _wbComponents.syncToggleButtonState(...args)
    : undefined;
const renderLabeledButton = (...args) =>
  _wbComponents && typeof _wbComponents.renderLabeledButton === 'function'
    ? _wbComponents.renderLabeledButton(...args)
    : '';
const formatPreviewConsoleAriaLabel = (...args) =>
  _wbComponents && typeof _wbComponents.formatPreviewConsoleAriaLabel === 'function'
    ? _wbComponents.formatPreviewConsoleAriaLabel(...args)
    : 'Console';
const WEB_PREVIEW_METHODS = {
  _renderPortsPanel(bodyEl) {
    if (!bodyEl) return;
    const servers =
      this.portTable && typeof this.portTable.listServers === 'function'
        ? this.portTable.listServers()
        : [];
    const httpState = this.httpClientState;
    const lastRes = httpState.lastResponse;
    let serversHtml = '';
    if (servers.length === 0) {
      serversHtml = `
          <div class="codelab-ports-empty">
            <p class="cl-ui-body-p">No active port listeners</p>
            <span class="cl-ui-muted-note">
              Run an HTTP or WebSocket server in the terminal (e.g. <code>node server.js &amp;</code> or <code>bun run server.ts &amp;</code>) to bind a virtual port.
            </span>
          </div>
        `;
    } else {
      serversHtml = `
          <div class="codelab-ports-table-wrapper">
            <table class="codelab-ports-table">
              <thead>
                <tr>
                  <th scope="col">Port</th>
                  <th scope="col">Host / URL</th>
                  <th scope="col">Protocol</th>
                  <th scope="col">Process / Service</th>
                  <th scope="col">Status &amp; Chaos</th>
                  <th scope="col" style="text-align:right;">Chaos Injection &amp; Actions</th>
                </tr>
              </thead>
              <tbody>
                ${servers
                  .map((s) => {
                    const rule =
                      this.portTable && typeof this.portTable.getChaosRule === 'function'
                        ? this.portTable.getChaosRule(s.port)
                        : null;
                    const isCrashed = Boolean(rule && rule.crashed);
                    const hasLat = Boolean(rule && rule.latencyMs > 0);
                    const hasErr = Boolean(rule && rule.errorRate > 0);
                    const hasDrop = Boolean(rule && rule.dropRate > 0);
                    const hasAnyChaos =
                      isCrashed ||
                      hasLat ||
                      hasErr ||
                      hasDrop ||
                      Boolean(rule && rule.partitionFromPorts && rule.partitionFromPorts.length);
                    const chaosPills = [];
                    if (isCrashed)
                      chaosPills.push(
                        `<span class="codelab-chaos-badge codelab-chaos-badge--danger">CRASHED</span>`
                      );
                    if (hasLat)
                      chaosPills.push(
                        `<span class="codelab-chaos-badge codelab-chaos-badge--warn">+${rule.latencyMs}ms</span>`
                      );
                    if (hasErr)
                      chaosPills.push(
                        `<span class="codelab-chaos-badge codelab-chaos-badge--danger">${Math.round(rule.errorRate * 100)}% HTTP ${rule.errorStatus || 503}</span>`
                      );
                    if (hasDrop)
                      chaosPills.push(
                        `<span class="codelab-chaos-badge codelab-chaos-badge--danger">${Math.round(rule.dropRate * 100)}% DROP</span>`
                      );
                    return `
                  <tr>
                    <td><span class="codelab-port-tag">${s.port}</span></td>
                    <td><a href="http://127.0.0.1:${s.port}/" target="_blank" class="codelab-port-link">http://127.0.0.1:${s.port}/</a></td>
                    <td><span class="codelab-badge">${escapeHtml(s.protocol || 'HTTP/1.1')}</span></td>
                    <td><code>${escapeHtml(s.service || (s.pid ? `PID ${s.pid}` : 'node'))}</code></td>
                    <td>
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span class="codelab-port-status ${isCrashed ? 'codelab-port-status--crashed' : 'codelab-port-status--listening'}">
                          <span class="codelab-port-status-dot"></span>${isCrashed ? 'CRASHED' : 'LISTENING'}
                        </span>
                        ${chaosPills.join('')}
                      </div>
                    </td>
                    <td style="text-align:right;white-space:nowrap;">
                      <span class="codelab-chaos-btn-group" title="Inject network faults on port :${s.port}">
                        <button type="button" class="codelab-btn codelab-btn--sm ${hasLat ? 'codelab-btn--chaos-active' : ''}" data-cl-action="chaos-latency" data-port="${s.port}" aria-pressed="${hasLat ? 'true' : 'false'}" aria-label="+200ms latency on port ${s.port}" title="Toggle +200ms network latency on :${s.port}">+200ms</button>
                        <button type="button" class="codelab-btn codelab-btn--sm ${hasErr ? 'codelab-btn--chaos-active' : ''}" data-cl-action="chaos-error" data-port="${s.port}" aria-pressed="${hasErr ? 'true' : 'false'}" aria-label="25% 503 error rate on port ${s.port}" title="Toggle 25% HTTP 503 error rate on :${s.port}">25% 503</button>
                        <button type="button" class="codelab-btn codelab-btn--sm ${isCrashed ? 'codelab-btn--danger' : ''}" data-cl-action="chaos-crash" data-port="${s.port}" aria-label="${isCrashed ? `Recover port ${s.port}` : `Crash port ${s.port}`}" title="Simulate node crash (ECONNREFUSED) on :${s.port}">${isCrashed ? 'Recover' : 'Crash'}</button>
                        ${hasAnyChaos ? `<button type="button" class="codelab-btn codelab-btn--sm" data-cl-action="chaos-heal" data-port="${s.port}" aria-label="Heal port ${s.port}" title="Heal all chaos rules on :${s.port}">Heal</button>` : ''}
                      </span>
                      <button type="button" class="codelab-btn codelab-btn--sm codelab-btn--primary" data-cl-action="open-web-preview" data-port="${s.port}" data-cl-port="${s.port}" aria-label="Preview port ${s.port}">Preview</button>
                      <button type="button" class="codelab-btn codelab-btn--sm" data-cl-action="open-port-client" data-port="${s.port}" data-cl-port="${s.port}" aria-label="Open in Client for port ${s.port}">Open in Client</button>
                      <button type="button" class="codelab-btn codelab-btn--sm codelab-btn--danger" data-cl-action="stop-port" data-port="${s.port}" data-cl-port="${s.port}" aria-label="Stop port ${s.port}">Stop</button>
                    </td>
                  </tr>
                `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
    }
    const methods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];
    const methodOptions = methods
      .map((m) => `<option value="${m}" ${httpState.method === m ? 'selected' : ''}>${m}</option>`)
      .join('');
    let responseBodyView = '';
    if (httpState.loading) {
      responseBodyView = `<div class="codelab-response-placeholder">Sending virtual loopback request...</div>`;
    } else if (!lastRes) {
      responseBodyView = `<div class="codelab-response-placeholder">No response received yet. Send a request above to inspect loopback traffic.</div>`;
    } else if (httpState.activeResponseTab === 'preview') {
      const isHtml =
        lastRes.headers &&
        Object.entries(lastRes.headers).some(
          ([k, v]) => k.toLowerCase() === 'content-type' && String(v).includes('text/html')
        );
      if (
        isHtml ||
        lastRes.body.includes('<html') ||
        lastRes.body.includes('<!DOCTYPE') ||
        lastRes.body.includes('<div') ||
        lastRes.body.includes('<body')
      ) {
        responseBodyView = `<iframe class="codelab-response-iframe" title="HTTP response HTML preview" sandbox="" srcdoc="${escapeHtml(lastRes.body)}"></iframe>`;
      } else {
        responseBodyView = `<pre class="codelab-response-raw"><code>${escapeHtml(lastRes.formattedBody || lastRes.body)}</code></pre>`;
      }
    } else if (httpState.activeResponseTab === 'raw') {
      responseBodyView = `<pre class="codelab-response-raw"><code>${escapeHtml(lastRes.formattedBody || lastRes.body)}</code></pre>`;
    } else if (httpState.activeResponseTab === 'headers') {
      const headerRows = Object.entries(lastRes.headers || {})
        .map(
          ([k, v]) =>
            `<tr><th scope="row" class="codelab-header-key">${escapeHtml(k)}:</th><td class="codelab-header-val">${escapeHtml(String(v))}</td></tr>`
        )
        .join('');
      responseBodyView = `
          <table class="codelab-headers-table">
            <thead>
              <tr>
                <th scope="col">Header</th>
                <th scope="col">Value</th>
              </tr>
            </thead>
            <tbody>
              ${headerRows || '<tr><td colspan="2" style="color:var(--cl-fg-muted);">No headers present</td></tr>'}
            </tbody>
          </table>
        `;
    }
    let responseHeaderMeta = '';
    if (lastRes) {
      const statusClass =
        lastRes.status < 300
          ? 'status-2xx'
          : lastRes.status < 400
            ? 'status-3xx'
            : lastRes.status < 500
              ? 'status-4xx'
              : 'status-5xx';
      responseHeaderMeta = `
          <div class="codelab-response-meta">
            <span class="codelab-status-badge ${statusClass}">HTTP ${lastRes.status} ${escapeHtml(lastRes.statusText || '')}</span>
            <span class="codelab-meta-item">${(lastRes.durationMs || 0).toFixed(1)} ms</span>
            <span class="codelab-meta-item">${lastRes.size} bytes</span>
          </div>
        `;
    }
    bodyEl.innerHTML = `
        <div class="codelab-ports-panel">
          <div class="codelab-panel-section">
            <div class="codelab-section-title">
              <span>${CL_ICONS.radio || ''} Active Port Listeners &amp; Chaos Controls</span>
              <span class="codelab-badge">${servers.length} listening</span>
            </div>
            ${serversHtml}
          </div>

          <div class="codelab-panel-section">
            <div class="codelab-section-title">
              <span>${CL_ICONS.send || ''} Mini HTTP Client</span>
              <span class="cl-ui-muted-xs">Virtual Loopback (127.0.0.1)</span>
            </div>
            <div class="codelab-http-client">
              <div class="codelab-http-url-bar">
                <select class="codelab-select" id="cl-http-method" aria-label="HTTP Method">${methodOptions}</select>
                <input type="text" class="codelab-input" id="cl-http-url" value="${escapeHtml(httpState.url)}" placeholder="http://localhost:3000/" aria-label="Request URL">
                <button type="button" class="codelab-btn codelab-btn--primary" id="cl-http-send-btn" data-cl-action="http-send">${CL_ICONS.send || ''} <span>Send</span></button>
              </div>
              <div class="codelab-http-editors">
                <div class="codelab-http-editor-group">
                  <label for="cl-http-headers" class="codelab-label">Headers (Key: Value):</label>
                  <textarea class="codelab-textarea" id="cl-http-headers" rows="2" placeholder="Content-Type: application/json">${escapeHtml(httpState.headers)}</textarea>
                </div>
                <div class="codelab-http-editor-group">
                  <label for="cl-http-body" class="codelab-label">Request Body:</label>
                  <textarea class="codelab-textarea" id="cl-http-body" rows="2" placeholder='{"key":"value"}'>${escapeHtml(httpState.body)}</textarea>
                </div>
              </div>
            </div>
          </div>

          <div class="codelab-panel-section" style="flex:1;display:flex;flex-direction:column;min-height:200px;">
            <div class="codelab-section-title" style="justify-content:space-between;">
              <div style="display:flex;align-items:center;gap:12px;">
                <span>Response Viewer</span>
                <div class="codelab-subtabs" role="tablist" aria-label="HTTP Response View">
                  <button type="button" role="tab" id="${escapeHtml(this._getA11yIdPrefix())}-http-tab-preview" tabindex="${httpState.activeResponseTab === 'preview' ? '0' : '-1'}" aria-selected="${httpState.activeResponseTab === 'preview'}" aria-controls="${escapeHtml(this._getA11yIdPrefix())}-http-response-panel" class="codelab-subtab ${httpState.activeResponseTab === 'preview' ? 'active' : ''}" data-cl-action="http-tab" data-tab="preview" data-cl-http-tab="preview">Preview</button>
                  <button type="button" role="tab" id="${escapeHtml(this._getA11yIdPrefix())}-http-tab-raw" tabindex="${httpState.activeResponseTab === 'raw' ? '0' : '-1'}" aria-selected="${httpState.activeResponseTab === 'raw'}" aria-controls="${escapeHtml(this._getA11yIdPrefix())}-http-response-panel" class="codelab-subtab ${httpState.activeResponseTab === 'raw' ? 'active' : ''}" data-cl-action="http-tab" data-tab="raw" data-cl-http-tab="raw">Raw / JSON</button>
                  <button type="button" role="tab" id="${escapeHtml(this._getA11yIdPrefix())}-http-tab-headers" tabindex="${httpState.activeResponseTab === 'headers' ? '0' : '-1'}" aria-selected="${httpState.activeResponseTab === 'headers'}" aria-controls="${escapeHtml(this._getA11yIdPrefix())}-http-response-panel" class="codelab-subtab ${httpState.activeResponseTab === 'headers' ? 'active' : ''}" data-cl-action="http-tab" data-tab="headers" data-cl-http-tab="headers">Headers</button>
                </div>
              </div>
              ${responseHeaderMeta}
            </div>
            <div class="codelab-response-body-wrapper" id="${escapeHtml(this._getA11yIdPrefix())}-http-response-panel" role="tabpanel" aria-labelledby="${escapeHtml(this._getA11yIdPrefix())}-http-tab-${escapeHtml(httpState.activeResponseTab || 'preview')}">
              ${responseBodyView}
            </div>
          </div>
        </div>
      `;
    this._bindPortsEvents(bodyEl);
  },
  _bindPortsEvents(bodyEl) {
    if (!bodyEl) return;
    const methodSelect = bodyEl.querySelector('#cl-http-method');
    if (methodSelect) {
      methodSelect.addEventListener('change', (e) => {
        this.httpClientState.method = e.target.value;
      });
    }
    const urlInput = bodyEl.querySelector('#cl-http-url');
    if (urlInput) {
      urlInput.addEventListener('input', (e) => {
        this.httpClientState.url = e.target.value;
      });
    }
    const headersArea = bodyEl.querySelector('#cl-http-headers');
    if (headersArea) {
      headersArea.addEventListener('input', (e) => {
        this.httpClientState.headers = e.target.value;
      });
    }
    const bodyArea = bodyEl.querySelector('#cl-http-body');
    if (bodyArea) {
      bodyArea.addEventListener('input', (e) => {
        this.httpClientState.body = e.target.value;
      });
    }
    this._bindHttpSubtabsController(bodyEl);
  },
  _renderNetworkPanel(bodyEl) {
    if (!bodyEl) return;
    const traces = Array.isArray(this.lastHttpTrace) ? this.lastHttpTrace : [];
    const filter = this.networkFilter;
    const totalReqs = traces.length;
    let count2xx = 0;
    let count429 = 0;
    let count5xxOrErr = 0;
    const sortedDurations = traces.map((t) => Number(t.durationMs || 0)).sort((a, b) => a - b);
    for (const t of traces) {
      const st = Number(t.status || 0);
      if (st >= 200 && st < 300) count2xx++;
      else if (st === 429) count429++;
      else if (st >= 500 || st === 0) count5xxOrErr++;
    }
    const pctLat = (p) => {
      if (!sortedDurations.length) return '0.0';
      const idx = Math.min(
        sortedDurations.length - 1,
        Math.floor((p / 100) * sortedDurations.length)
      );
      return sortedDurations[idx].toFixed(1);
    };
    const okPct = totalReqs > 0 ? ((count2xx / totalReqs) * 100).toFixed(1) : '100.0';
    const p50Ms = pctLat(50);
    const p95Ms = pctLat(95);
    const p99Ms = pctLat(99);
    const servers =
      this.portTable && typeof this.portTable.listServers === 'function'
        ? this.portTable.listServers()
        : [];
    const edgeMap = /* @__PURE__ */ new Map();
    for (const t of traces) {
      const src = t.fromPort ? `:${t.fromPort}` : 'Client';
      const dst = `:${t.port || 3e3}`;
      const key = `${src}\u2192${dst}`;
      const cur = edgeMap.get(key) || {
        src,
        dst,
        targetPort: Number(t.port || 3e3),
        count: 0,
        errCount: 0,
        totalMs: 0
      };
      cur.count++;
      if (Number(t.status || 0) >= 500 || Number(t.status || 0) === 0) cur.errCount++;
      cur.totalMs += Number(t.durationMs || 0);
      edgeMap.set(key, cur);
    }
    let topologyHtml = '';
    if (servers.length > 0 || edgeMap.size > 0) {
      const edgePills = Array.from(edgeMap.values())
        .map((e) => {
          const avg = (e.totalMs / Math.max(1, e.count)).toFixed(1);
          const hasErrors = e.errCount > 0;
          return `
            <span class="codelab-topo-edge ${hasErrors ? 'codelab-topo-edge--err' : ''}">
              <strong>${escapeHtml(e.src)}</strong>
              <span class="codelab-topo-arrow">\u2500\u2500(${e.count} req \xB7 ${avg}ms${hasErrors ? ` \xB7 ${e.errCount} err` : ''})\u2500\u2500\u25B6</span>
              <strong>${escapeHtml(e.dst)}</strong>
            </span>
          `;
        })
        .join('');
      const nodePills = servers
        .map((s) => {
          const rule =
            this.portTable && typeof this.portTable.getChaosRule === 'function'
              ? this.portTable.getChaosRule(s.port)
              : null;
          const isCrashed = Boolean(rule && rule.crashed);
          const hasLat = Boolean(rule && rule.latencyMs > 0);
          const hasErr = Boolean(rule && rule.errorRate > 0);
          return `
            <span class="codelab-topo-node ${isCrashed ? 'is-crashed' : hasLat || hasErr ? 'is-degraded' : 'is-healthy'}">
              <span class="codelab-port-status-dot"></span>
              <code>:${s.port}</code>
              <span>${escapeHtml(s.service || 'node')}</span>
              ${isCrashed ? '<span class="codelab-chaos-badge codelab-chaos-badge--danger">CRASHED</span>' : ''}
              ${hasLat ? `<span class="codelab-chaos-badge codelab-chaos-badge--warn">+${rule.latencyMs}ms</span>` : ''}
              ${hasErr ? `<span class="codelab-chaos-badge codelab-chaos-badge--danger">${Math.round(rule.errorRate * 100)}% ${rule.errorStatus || 503}</span>` : ''}
            </span>
          `;
        })
        .join('');
      topologyHtml = `
          <div class="codelab-topo-bar">
            <div class="codelab-topo-nodes">${nodePills || '<span class="cl-ui-muted-xs">No listening servers</span>'}</div>
            ${edgePills ? `<div class="codelab-topo-edges">${edgePills}</div>` : ''}
          </div>
        `;
    }
    const filtered = traces.filter((t) => {
      if (
        filter.method &&
        filter.method !== 'ALL' &&
        normalizeMethodLabel(t.method).trim().toUpperCase() !== filter.method
      )
        return false;
      if (filter.status && filter.status !== 'ALL') {
        const s = Number(t.status || 0);
        if (filter.status === '2xx' && (s < 200 || s >= 300)) return false;
        if (filter.status === '3xx' && (s < 300 || s >= 400)) return false;
        if (filter.status === '4xx' && (s < 400 || s >= 500)) return false;
        if (filter.status === '5xx' && s < 500 && s !== 0) return false;
      }
      if (filter.search) {
        const query = filter.search.toLowerCase();
        const urlMatch = String(t.url || '')
          .toLowerCase()
          .includes(query);
        const methodMatch = String(t.method || '')
          .toLowerCase()
          .includes(query);
        const portMatch = String(t.port || '').includes(query);
        if (!urlMatch && !methodMatch && !portMatch) return false;
      }
      return true;
    });
    const selectedTrace =
      traces.find((t) => String(t.id) === String(filter.selectedTraceId)) || null;
    let rowsHtml = '';
    if (filtered.length === 0) {
      rowsHtml = `
          <tr>
            <td colspan="7" style="text-align:center;padding:32px;color:var(--cl-fg-muted);">
              ${traces.length === 0 ? 'No network requests recorded yet. Run a demo, click "\u26A1 Load Test", or run `hey -n 50 http://localhost:3000` in the terminal.' : 'No network requests match the active filters.'}
            </td>
          </tr>
        `;
    } else {
      rowsHtml = this._renderNetworkTraceRowsHtml(filtered, selectedTrace);
    }
    let detailHtml = '';
    if (selectedTrace) {
      const reqHeaders =
        typeof selectedTrace.requestHeaders === 'string'
          ? selectedTrace.requestHeaders
          : JSON.stringify(selectedTrace.requestHeaders || {}, null, 2);
      const resHeaders =
        typeof selectedTrace.responseHeaders === 'string'
          ? selectedTrace.responseHeaders
          : JSON.stringify(selectedTrace.responseHeaders || {}, null, 2);
      detailHtml = `
          <div class="codelab-net-detail">
            <div class="codelab-net-detail__head">
              <span style="font-weight:600;display:flex;align-items:center;gap:8px;">
                <span class="codelab-method-badge codelab-method-${safeMethodClass(selectedTrace.method)}">${escapeHtml(normalizeMethodLabel(selectedTrace.method))}</span>
                <span>${escapeHtml(selectedTrace.url || '/')}</span>
              </span>
              <button type="button" class="codelab-btn codelab-btn--sm" data-cl-action="close-net-detail">Close</button>
            </div>
            <div class="codelab-net-detail__body">
              <div class="codelab-net-detail__section">
                <div class="codelab-detail-label">General</div>
                <div class="codelab-detail-kv"><strong>URL:</strong> 127.0.0.1:${escapeHtml(String(selectedTrace.port ?? ''))}${escapeHtml(selectedTrace.url || '/')}</div>
                ${selectedTrace.fromPort ? `<div class="codelab-detail-kv"><strong>Caller Port:</strong> :${escapeHtml(String(selectedTrace.fromPort))}</div>` : ''}
                ${selectedTrace.chaosEffect ? `<div class="codelab-detail-kv"><strong>Chaos Fault:</strong> ${escapeHtml(String(selectedTrace.chaosEffect))}</div>` : ''}
                <div class="codelab-detail-kv"><strong>Status:</strong> ${escapeHtml(String(selectedTrace.status ?? ''))} ${escapeHtml(selectedTrace.statusText || '')}</div>
                <div class="codelab-detail-kv"><strong>Duration:</strong> ${(Number(selectedTrace.durationMs) || 0).toFixed(2)} ms</div>
                <div class="codelab-detail-kv"><strong>Size:</strong> ${escapeHtml(String(selectedTrace.size ?? 0))} bytes</div>
              </div>
              <div class="codelab-net-detail__section">
                <div class="codelab-detail-label">Request Headers</div>
                <pre class="codelab-detail-pre"><code>${escapeHtml(reqHeaders || '(empty)')}</code></pre>
              </div>
              ${
                selectedTrace.requestBody
                  ? `
                <div class="codelab-net-detail__section">
                  <div class="codelab-detail-label">Request Body</div>
                  <pre class="codelab-detail-pre"><code>${escapeHtml(selectedTrace.requestBody)}</code></pre>
                </div>
              `
                  : ''
              }
              <div class="codelab-net-detail__section">
                <div class="codelab-detail-label">Response Headers</div>
                <pre class="codelab-detail-pre"><code>${escapeHtml(resHeaders || '(empty)')}</code></pre>
              </div>
              <div class="codelab-net-detail__section">
                <div class="codelab-detail-label">Response Body</div>
                <pre class="codelab-detail-pre"><code>${escapeHtml(selectedTrace.formattedBody || selectedTrace.responseBody || '(empty)')}</code></pre>
              </div>
            </div>
          </div>
        `;
    }
    bodyEl.innerHTML = `
        <div class="codelab-network-panel ${selectedTrace ? 'has-detail' : ''}">
          <div class="codelab-slo-bar" role="region" aria-label="SLO and Latency Telemetry">
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">Requests</span>
              <span class="codelab-slo-val">${totalReqs}</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">2xx SLO</span>
              <span class="codelab-slo-val ${Number(okPct) < 95 && totalReqs > 0 ? 'is-warn' : 'is-ok'}">${okPct}%</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">429 Throttled</span>
              <span class="codelab-slo-val ${count429 > 0 ? 'is-warn' : ''}">${count429}</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">5xx / Faults</span>
              <span class="codelab-slo-val ${count5xxOrErr > 0 ? 'is-err' : ''}">${count5xxOrErr}</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">p50</span>
              <span class="codelab-slo-val">${p50Ms} ms</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">p95</span>
              <span class="codelab-slo-val">${p95Ms} ms</span>
            </div>
            <div class="codelab-slo-metric">
              <span class="codelab-slo-label">p99</span>
              <span class="codelab-slo-val">${p99Ms} ms</span>
            </div>
            <div style="margin-left:auto;display:flex;align-items:center;gap:6px;">
              <button type="button" class="codelab-btn codelab-btn--sm codelab-btn--primary" data-cl-action="run-quick-loadtest" title="Run 50 concurrent requests (hey -n 50 -c 10) against active server">\u26A1 Load Test (50 reqs)</button>
            </div>
          </div>
          ${topologyHtml}
          <div class="codelab-net-toolbar">
            <input type="text" class="codelab-input" id="cl-net-search" placeholder="Filter URL, port, or method..." value="${escapeHtml(filter.search)}" aria-label="Filter network traces">
            <select class="codelab-select" id="cl-net-method" aria-label="Filter by method">
              <option value="ALL" ${filter.method === 'ALL' ? 'selected' : ''}>All Methods</option>
              <option value="GET" ${filter.method === 'GET' ? 'selected' : ''}>GET</option>
              <option value="POST" ${filter.method === 'POST' ? 'selected' : ''}>POST</option>
              <option value="PUT" ${filter.method === 'PUT' ? 'selected' : ''}>PUT</option>
              <option value="DELETE" ${filter.method === 'DELETE' ? 'selected' : ''}>DELETE</option>
              <option value="PATCH" ${filter.method === 'PATCH' ? 'selected' : ''}>PATCH</option>
            </select>
            <select class="codelab-select" id="cl-net-status" aria-label="Filter by status">
              <option value="ALL" ${filter.status === 'ALL' ? 'selected' : ''}>All Status</option>
              <option value="2xx" ${filter.status === '2xx' ? 'selected' : ''}>2xx Success</option>
              <option value="3xx" ${filter.status === '3xx' ? 'selected' : ''}>3xx Redirect</option>
              <option value="4xx" ${filter.status === '4xx' ? 'selected' : ''}>4xx Client Error</option>
              <option value="5xx" ${filter.status === '5xx' ? 'selected' : ''}>5xx / Network Fault</option>
            </select>
            <button type="button" class="codelab-btn" data-cl-action="clear-net-traces">Clear</button>
            <span id="cl-net-count" class="cl-ui-net-count">${filtered.length} of ${traces.length} requests</span>
          </div>
          <div class="codelab-net-main">
            <div class="codelab-net-table-container">
              <table class="codelab-net-table">
                <thead>
                  <tr>
                    <th scope="col" style="width:85px;">Status</th>
                    <th scope="col" style="width:65px;">Method</th>
                    <th scope="col">Path</th>
                    <th scope="col" style="width:95px;">Route</th>
                    <th scope="col" style="width:75px;">Time</th>
                    <th scope="col" style="width:70px;">Size</th>
                    <th scope="col" style="width:140px;">Waterfall</th>
                  </tr>
                </thead>
                <tbody id="cl-net-tbody">
                  ${rowsHtml}
                </tbody>
              </table>
            </div>
            ${detailHtml}
          </div>
        </div>
      `;
    this._bindNetworkEvents(bodyEl);
  },
  _renderNetworkTraceRowsHtml(filtered, selectedTrace) {
    const maxDuration = Math.max(1, ...filtered.map((t) => t.durationMs || 1));
    return filtered
      .map((t) => {
        const status = Number(t.status || 0);
        const statusLabel = status === 0 ? t.statusText || 'ERR' : String(status);
        const statusClass =
          status === 0
            ? 'status-5xx'
            : status < 300
              ? 'status-2xx'
              : status < 400
                ? 'status-3xx'
                : status < 500
                  ? 'status-4xx'
                  : 'status-5xx';
        const widthPct = Math.min(
          100,
          Math.max(8, Math.round(((t.durationMs || 1) / maxDuration) * 100))
        );
        const isSelected = Boolean(selectedTrace && String(selectedTrace.id) === String(t.id));
        const hopLabel = t.fromPort ? `:${t.fromPort}\u2192:${t.port || 3e3}` : `:${t.port || 3e3}`;
        const chaosChip = t.chaosEffect
          ? `<span class="codelab-chaos-badge codelab-chaos-badge--warn" style="margin-left:4px;">${escapeHtml(String(t.chaosEffect))}</span>`
          : '';
        const methodLabel = normalizeMethodLabel(t.method);
        const url = t.url || '/';
        const traceId = t.id || '';
        const accessibleName = `${methodLabel} ${url}, status ${statusLabel}`;
        return `
          <tr class="codelab-net-row ${isSelected ? 'selected' : ''}" data-cl-action="select-net-trace" data-trace-id="${escapeHtml(traceId)}" data-cl-trace-id="${escapeHtml(traceId)}">
            <td><span class="codelab-status-badge ${statusClass}">${escapeHtml(statusLabel)}</span>${chaosChip}</td>
            <td><span class="codelab-method-badge codelab-method-${safeMethodClass(t.method)}">${escapeHtml(methodLabel)}</span></td>
            <td class="codelab-net-path" title="${escapeHtml(url)}"><button type="button" class="codelab-net-path__btn" data-cl-action="select-net-trace" data-trace-id="${escapeHtml(traceId)}" data-cl-trace-id="${escapeHtml(traceId)}" aria-pressed="${isSelected ? 'true' : 'false'}" aria-label="${escapeHtml(accessibleName)}">${escapeHtml(url)}</button></td>
            <td><code>${escapeHtml(hopLabel)}</code></td>
            <td class="cl-ui-metric-cell">${(Number(t.durationMs) || 0).toFixed(1)} ms</td>
            <td class="cl-ui-metric-cell">${escapeHtml(String(t.size != null ? t.size : 0))} B</td>
            <td class="codelab-waterfall-cell">
              <div class="codelab-waterfall-track">
                <div class="codelab-waterfall-bar" style="width:${widthPct}%;"></div>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  },
  _updateNetworkRowsInPlace(bodyEl) {
    if (!bodyEl) return false;
    const tbody = bodyEl.querySelector('#cl-net-tbody');
    const countEl = bodyEl.querySelector('#cl-net-count');
    if (!tbody) return false;
    const traces = this.lastHttpTrace || [];
    const filter = this.networkFilter;
    const filtered = traces.filter((t) => {
      if (
        filter.method !== 'ALL' &&
        normalizeMethodLabel(t.method).trim().toUpperCase() !== filter.method
      )
        return false;
      if (filter.status !== 'ALL') {
        const s = Number(t.status || 0);
        if (filter.status === '2xx' && (s < 200 || s >= 300)) return false;
        if (filter.status === '3xx' && (s < 300 || s >= 400)) return false;
        if (filter.status === '4xx' && (s < 400 || s >= 500)) return false;
        if (filter.status === '5xx' && s < 500 && s !== 0) return false;
      }
      if (filter.search) {
        const query = filter.search.toLowerCase();
        const urlMatch = String(t.url || '')
          .toLowerCase()
          .includes(query);
        const methodMatch = String(t.method || '')
          .toLowerCase()
          .includes(query);
        const portMatch = String(t.port || '').includes(query);
        if (!urlMatch && !methodMatch && !portMatch) return false;
      }
      return true;
    });
    const selectedTrace =
      traces.find((t) => String(t.id) === String(filter.selectedTraceId)) || null;
    if (countEl) {
      countEl.textContent = `${filtered.length} of ${traces.length} requests`;
    }
    if (filtered.length === 0) {
      tbody.innerHTML = `
          <tr>
            <td colspan="7" style="text-align:center;padding:32px;color:var(--cl-fg-muted);">
              ${traces.length === 0 ? 'No network requests recorded yet. Run a demo, click "\u26A1 Load Test", or run `hey -n 50 http://localhost:3000` in the terminal.' : 'No network requests match the active filters.'}
            </td>
          </tr>
        `;
    } else {
      tbody.innerHTML = this._renderNetworkTraceRowsHtml(filtered, selectedTrace);
    }
    return true;
  },
  _bindNetworkEvents(bodyEl) {
    if (!bodyEl) return;
    const searchInput = bodyEl.querySelector('#cl-net-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.networkFilter.search = e.target.value;
        if (!this._updateNetworkRowsInPlace(bodyEl)) {
          this._renderDrawerBody();
        }
      });
    }
    const methodSelect = bodyEl.querySelector('#cl-net-method');
    if (methodSelect) {
      methodSelect.addEventListener('change', (e) => {
        this.networkFilter.method = e.target.value;
        this._renderDrawerBody();
      });
    }
    const statusSelect = bodyEl.querySelector('#cl-net-status');
    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        this.networkFilter.status = e.target.value;
        this._renderDrawerBody();
      });
    }
  },
  _enqueuePortToast(entry) {
    if (!entry || entry.port === void 0) return;
    const port = Number(entry.port);
    if (!Number.isFinite(port)) return;
    const normalized = { port, name: entry.name || 'http-server' };
    if (!this._portToastBatchPorts) this._portToastBatchPorts = /* @__PURE__ */ new Map();
    this._portToastBatchPorts.set(port, normalized);
    if (this._portToastBatchTimer) clearTimeout(this._portToastBatchTimer);
    this._portToastBatchTimer = setTimeout(() => {
      this._portToastBatchTimer = null;
      this._portToastBatchPorts.clear();
    }, 250);
    if (this._portToastState && this._portToastState.toast) {
      this._portToastState.ports.set(port, normalized);
      this._renderActivePortToast();
      return;
    }
    this._showPortToast(normalized);
  },
  _formatPortToastMarkup(entriesMap) {
    const entries = Array.from(entriesMap.values()).sort((a, b) => a.port - b.port);
    if (entries.length <= 1) {
      const single = entries[0];
      const port = single.port;
      return {
        isSummary: false,
        attrPort: String(port),
        html: `
        <div class="codelab-toast__icon">${CL_ICONS.radio || ''}</div>
        <div class="codelab-toast__body">
          <div class="codelab-toast__title">Server listening on port ${port}</div>
          <div class="codelab-toast__meta">${escapeHtml(single.name || 'http-server')} \xB7 http://127.0.0.1:${port}/</div>
          <div class="codelab-toast__actions">
            <button type="button" class="codelab-btn codelab-btn--primary codelab-btn--sm" data-cl-action="open-web-preview" data-port="${port}">Open Web Preview</button>
          </div>
        </div>
        <button type="button" class="codelab-toast__close" data-cl-action="dismiss-toast" data-port="${port}" aria-label="Dismiss notification">${CL_ICONS.x || '\xD7'}</button>
      `
      };
    }
    const sortedPorts = entries.map((e) => e.port);
    const primaryPort = sortedPorts[0];
    const visiblePorts = sortedPorts.slice(0, 4).join(', ');
    const extraCount = sortedPorts.length - 4;
    const portsLabel =
      extraCount > 0 ? `Ports ${visiblePorts} +${extraCount} more` : `Ports ${visiblePorts}`;
    return {
      isSummary: true,
      attrPort: sortedPorts.join(','),
      html: `
        <div class="codelab-toast__icon">${CL_ICONS.radio || ''}</div>
        <div class="codelab-toast__body">
          <div class="codelab-toast__title">${sortedPorts.length} servers listening</div>
          <div class="codelab-toast__meta">${escapeHtml(portsLabel)}</div>
          <div class="codelab-toast__actions">
            <button type="button" class="codelab-btn codelab-btn--primary codelab-btn--sm" data-cl-action="open-web-preview" data-port="${primaryPort}">Open Web Preview</button>
            <button type="button" class="codelab-btn codelab-btn--subtle codelab-btn--sm" data-cl-action="open-ports-panel" data-dismiss-port-toast="true">View Ports</button>
          </div>
        </div>
        <button type="button" class="codelab-toast__close" data-cl-action="dismiss-toast" data-port="all" aria-label="Dismiss notification">${CL_ICONS.x || '\xD7'}</button>
      `
    };
  },
  _renderActivePortToast() {
    if (!this._portToastState || !this._portToastState.toast) return;
    const state = this._portToastState;
    if (state.ports.size === 0) {
      this._dismissAllPortToasts();
      return;
    }
    const { isSummary, attrPort, html: html2 } = this._formatPortToastMarkup(state.ports);
    state.isSummary = isSummary;
    state.toast.className = isSummary
      ? 'codelab-toast codelab-toast--port codelab-toast--port-summary'
      : 'codelab-toast codelab-toast--port';
    state.toast.setAttribute('data-cl-port', attrPort);
    state.toast.innerHTML = html2;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => this._dismissAllPortToasts(), 8e3);
    this._portToasts.clear();
    for (const port of state.ports.keys()) {
      this._portToasts.set(port, { toast: state.toast, timer: state.timer });
    }
  },
  _showPortToast(entry) {
    const toastHost = this.container ? this.container.querySelector('#cl-toast-container') : null;
    if (!toastHost || !entry || entry.port === void 0) return;
    const port = Number(entry.port);
    const normalized = { port, name: entry.name || 'http-server' };
    if (this._portToastState && this._portToastState.toast) {
      this._portToastState.ports.set(port, normalized);
      this._renderActivePortToast();
      return;
    }
    const toast = document.createElement('div');
    toast.className = 'codelab-toast codelab-toast--port';
    const ports = /* @__PURE__ */ new Map([[port, normalized]]);
    this._portToastState = {
      toast,
      timer: null,
      ports,
      isSummary: false
    };
    this._renderActivePortToast();
    toastHost.appendChild(toast);
  },
  _dismissAllPortToasts() {
    if (this._portToastBatchTimer) {
      clearTimeout(this._portToastBatchTimer);
      this._portToastBatchTimer = null;
    }
    if (this._portToastBatchPorts) {
      this._portToastBatchPorts.clear();
    }
    if (this._portToastState) {
      if (this._portToastState.timer) clearTimeout(this._portToastState.timer);
      const toast = this._portToastState.toast;
      if (toast && typeof toast.remove === 'function') toast.remove();
      else if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
      this._portToastState = null;
    }
    if (this._portToasts instanceof Map) {
      for (const rec of this._portToasts.values()) {
        if (rec && rec.timer) clearTimeout(rec.timer);
        if (rec && rec.toast && typeof rec.toast.remove === 'function') rec.toast.remove();
        else if (rec && rec.toast && rec.toast.parentNode)
          rec.toast.parentNode.removeChild(rec.toast);
      }
      this._portToasts.clear();
    }
  },
  _dismissPortToast(port) {
    if (port === void 0 || port === null || port === '' || port === 'all') {
      this._dismissAllPortToasts();
      return;
    }
    const p = Number(port);
    if (this._portToastBatchPorts) this._portToastBatchPorts.delete(p);
    if (this._portToastState && this._portToastState.ports.has(p)) {
      this._portToastState.ports.delete(p);
      if (this._portToastState.ports.size === 0) {
        this._dismissAllPortToasts();
      } else {
        this._renderActivePortToast();
      }
      return;
    }
    const rec = this._portToasts.get(p);
    if (!rec) return;
    if (rec.timer) clearTimeout(rec.timer);
    if (rec.toast && typeof rec.toast.remove === 'function') rec.toast.remove();
    else if (rec.toast && rec.toast.parentNode) rec.toast.parentNode.removeChild(rec.toast);
    this._portToasts.delete(p);
  },
  _pushPreviewCsp(registration) {
    const policy = this._previewPolicy();
    const stdinToken = this._ensureSwStdinToken();
    const sentWorkers = /* @__PURE__ */ new Set();
    const send = (worker) => {
      if (!worker || typeof worker.postMessage !== 'function' || sentWorkers.has(worker)) return;
      sentWorkers.add(worker);
      try {
        if (typeof MessageChannel === 'function') {
          const channel = new MessageChannel();
          if (this._swPorts) this._swPorts.add(channel.port1);
          channel.port1.onmessage = (event) => {
            const msg = event && event.data;
            if (msg && msg.type === 'codelab:config-ready') {
              this._previewSwConfigReady = true;
            }
          };
          worker.postMessage({ type: 'codelab:workbench-handshake', csp: policy, stdinToken }, [
            channel.port2
          ]);
        } else {
          worker.postMessage({ type: 'codelab:workbench-handshake', csp: policy, stdinToken });
        }
      } catch (err) {
        this.logger.warn('Could not deliver the preview CSP to the service worker.', err);
      }
    };
    if (registration) {
      send(registration.active);
      send(registration.installing);
      send(registration.waiting);
    }
    const sw =
      typeof navigator !== 'undefined' && navigator.serviceWorker ? navigator.serviceWorker : null;
    if (sw && sw.controller) {
      send(sw.controller);
    }
    if (sw && sw.ready && typeof sw.ready.then === 'function') {
      sw.ready
        .then((readyReg) => {
          if (readyReg) send(readyReg.active);
        })
        .catch((err) => this.logger.warn('Preview service worker never became ready.', err));
    }
  },
  async _dispatchPreviewRequest({ port, url, method = 'GET', headers = {}, body = null }) {
    const targetUrl = url || `http://127.0.0.1:${port}/`;
    const init = { method, headers: headers || {} };
    if (
      body !== null &&
      body !== void 0 &&
      !['GET', 'HEAD'].includes(String(method).toUpperCase())
    ) {
      init.body = body;
    }
    const res = await this.portTable.dispatchRequest(targetUrl, init);
    const outHeaders = {};
    try {
      if (res && res.headers && typeof res.headers.forEach === 'function') {
        res.headers.forEach((v, k) => {
          outHeaders[k] = v;
        });
      } else if (res && res.headers) {
        Object.assign(outHeaders, res.headers);
      }
    } catch (err) {
      this.logger.debug('Could not copy response headers in _dispatchPreviewRequest.', err);
    }
    const status = (res && res.status) || 200;
    const isNullBodyStatus = status === 101 || status === 204 || status === 205 || status === 304;
    let responseBody = isNullBodyStatus ? null : new ArrayBuffer(0);
    if (!isNullBodyStatus) {
      try {
        if (res && typeof res.arrayBuffer === 'function') {
          responseBody = await res.arrayBuffer();
        } else if (res && res.body instanceof ArrayBuffer) {
          responseBody = res.body;
        } else if (res && ArrayBuffer.isView(res.body)) {
          responseBody = res.body.buffer.slice(
            res.body.byteOffset,
            res.body.byteOffset + res.body.byteLength
          );
        } else if (res && res.body !== null && res.body !== void 0) {
          responseBody = new TextEncoder().encode(String(res.body)).buffer;
        }
      } catch (err) {
        this.logger.debug('Could not read response body in _dispatchPreviewRequest.', err);
      }
    }
    return {
      status,
      statusText: (res && res.statusText) || 'OK',
      headers: outHeaders,
      body: responseBody
    };
  },
  _firstListeningPort() {
    const servers =
      this.portTable && typeof this.portTable.listServers === 'function'
        ? this.portTable.listServers()
        : [];
    return servers.length ? Number(servers[0].port) : null;
  },
  _previewUrl() {
    const st = this.previewState;
    const port = st.port || this._firstListeningPort() || 3e3;
    const path = st.path && st.path.startsWith('/') ? st.path : '/' + (st.path || '');
    return `http://127.0.0.1:${port}${path}`;
  },
  _previewFrameUrl(port, pathAndQuery = '/') {
    const p = Number(port) || 3e3;
    const rawPath = pathAndQuery || '/';
    const path = rawPath.startsWith('/') ? rawPath : '/' + rawPath;
    const base = PREVIEW_RELAY_AVAILABLE && this.previewOrigin ? this.previewOrigin : '';
    return `${base}/__preview/${p}${path}`;
  },
  _previewPolicy() {
    if (
      this._rawPreviewCspOption !== undefined &&
      !this._previewCspNormalized &&
      PreviewCsp &&
      typeof PreviewCsp.normalizePreviewCspConfig === 'function'
    ) {
      this.previewCsp = PreviewCsp.normalizePreviewCspConfig(this._rawPreviewCspOption);
      this._previewCspNormalized = true;
    }
    const origin =
      typeof location !== 'undefined' && location && location.origin ? location.origin : '';
    if (!PreviewCsp || typeof PreviewCsp.buildPreviewPolicy !== 'function') {
      return "default-src 'self'; object-src 'none'";
    }
    return PreviewCsp.buildPreviewPolicy(
      Object.assign({ hostOrigin: origin }, this.previewCsp.allow, { mode: this.previewCsp.mode })
    );
  },
  _previewNetworkHosts() {
    if (
      this._rawPreviewCspOption !== undefined &&
      !this._previewCspNormalized &&
      PreviewCsp &&
      typeof PreviewCsp.normalizePreviewCspConfig === 'function'
    ) {
      this.previewCsp = PreviewCsp.normalizePreviewCspConfig(this._rawPreviewCspOption);
      this._previewCspNormalized = true;
    }
    if (!PreviewCsp || typeof PreviewCsp.describePreviewNetwork !== 'function') return [];
    return PreviewCsp.describePreviewNetwork(this.previewCsp);
  },
  _warnPreviewIsolation() {
    if (!this.previewOrigin || this._previewIsolationWarned) return;
    this._previewIsolationWarned = true;
    if (PREVIEW_RELAY_AVAILABLE) return;
    this.logger.warn(
      '`previewOrigin` was ignored: cross-origin previews need the preview relay (apps/preview-origin), which has not shipped yet. Previews run sandboxed on the host origin: no host DOM, no host storage.'
    );
  },
  _injectPreviewCsp(html2, port) {
    if (typeof html2 !== 'string' || !html2) return html2;
    const escapeAttr = (s) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const rawPolicy = String(this._previewPolicy() || '');
    const metaPolicy = rawPolicy
      .split(';')
      .map((dir) => dir.trim())
      .filter((dir) => dir && !/^(frame-ancestors|report-uri|sandbox)\b/i.test(dir))
      .join('; ');
    const escapedMetaCsp = escapeAttr(metaPolicy);
    const escapedHttpCsp = escapeAttr(rawPolicy);
    const tags = [];
    tags.push(
      `<meta http-equiv="Content-Security-Policy" content="${escapedMetaCsp}" data-codelab-http-policy="${escapedHttpCsp}">`
    );
    const uncommented =
      PreviewCsp && typeof PreviewCsp.stripHtmlComments === 'function'
        ? PreviewCsp.stripHtmlComments(html2)
        : html2.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    if (!/<base\b/i.test(uncommented)) {
      tags.push(`<base href="/__preview/${Number(port) || 3e3}/">`);
    }
    if (
      !/<script\b[^>]*\bdata-codelab-preview-shims\b/i.test(uncommented) &&
      PreviewCsp &&
      typeof PreviewCsp.buildPreviewShims === 'function'
    ) {
      tags.push(PreviewCsp.buildPreviewShims());
    }
    if (tags.length === 0) return html2;
    const injection = tags.join('');
    if (PreviewCsp && typeof PreviewCsp.insertIntoHtmlHead === 'function') {
      return PreviewCsp.insertIntoHtmlHead(html2, injection);
    }
    return `<head>${injection}</head>${html2}`;
  },
  _installPreviewViolationListener() {
    if (this._previewViolationHandler) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this._previewViolationHandler = (event) => {
      const data = event && event.data;
      if (!data || typeof data.type !== 'string') return;
      const iframe = this.container ? this.container.querySelector('#cl-preview-iframe') : null;
      if (!iframe) return;
      if (iframe.contentWindow && event.source !== iframe.contentWindow) return;
      if (data.type === 'codelab:preview-violation') {
        this._reportPreviewViolation(data);
      } else if (data.type === 'codelab:preview-console') {
        const level = ['log', 'warn', 'error', 'info'].includes(data.level) ? data.level : 'log';
        const args = Array.isArray(data.args) ? data.args : [data.args];
        const text = args.map((a) => String(a ?? '')).join(' ');
        this._pushTerminalLog({
          type: level === 'error' ? 'stderr' : 'stdout',
          text: `[Preview ${level.toUpperCase()}] ${text}`
        });
        this._pushPreviewConsoleEntry({
          level,
          kind: 'console',
          text,
          timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
        });
        this._updatePreviewConsoleUI();
        this._emitEvent('preview-console', { level, text, args });
      } else if (data.type === 'codelab:preview-error') {
        const msg = String(data.message || 'Uncaught runtime error');
        const runtimeErr = {
          message: msg,
          file: data.file ? String(data.file) : null,
          line: typeof data.line === 'number' ? data.line : null,
          col: typeof data.col === 'number' ? data.col : null,
          mapped: Boolean(data.mapped),
          stack: data.stack ? String(data.stack) : null
        };
        this.previewState.runtimeError = runtimeErr;
        this._pushTerminalLog({
          type: 'stderr',
          text: `[Preview ERROR] ${msg}${runtimeErr.stack ? '\n' + runtimeErr.stack : ''}`
        });
        this._pushPreviewConsoleEntry({
          level: 'error',
          kind: 'error',
          text: `${msg}${runtimeErr.stack ? '\n' + runtimeErr.stack : ''}`,
          file: runtimeErr.file,
          line: runtimeErr.line,
          col: runtimeErr.col,
          mapped: runtimeErr.mapped,
          stack: runtimeErr.stack,
          timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
        });
        this._updatePreviewConsoleUI();
        this._emitEvent('preview-error', this.previewState.runtimeError);
      } else if (data.type === 'codelab:preview-open-source') {
        this._jumpToPreviewSource(
          data.file ? String(data.file) : '',
          typeof data.line === 'number' ? data.line : Number(data.line) || 1,
          typeof data.col === 'number' ? data.col : Number(data.col) || 1
        );
      } else if (data.type === 'codelab:preview-error-clear') {
        this.previewState.runtimeError = null;
        this._updatePreviewConsoleUI();
      } else if (data.type === 'codelab:preview-eval-result' && data.reqId) {
        const reqId = String(data.reqId);
        const pending = this._pendingPreviewEvals ? this._pendingPreviewEvals.get(reqId) : null;
        if (!pending) return;
        if (pending.timer) clearTimeout(pending.timer);
        this._pendingPreviewEvals.delete(reqId);
        if (data.ok) {
          this._pushPreviewConsoleEntry({
            level: 'info',
            kind: 'repl-out',
            text: String(data.value !== void 0 ? data.value : 'undefined'),
            timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
          });
        } else {
          this._pushPreviewConsoleEntry({
            level: 'error',
            kind: 'repl-error',
            text: String(data.error || 'Evaluation error'),
            stack: data.stack ? String(data.stack) : null,
            timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
          });
        }
        this._updatePreviewConsoleUI();
        this._emitEvent('preview-eval-result', {
          reqId,
          ok: Boolean(data.ok),
          value: data.value,
          error: data.error
        });
      } else if (data.type === 'codelab:preview-css-update-ack' && data.reqId) {
        const reqId = String(data.reqId);
        const pending = this._pendingPreviewCssUpdates
          ? this._pendingPreviewCssUpdates.get(reqId)
          : null;
        if (!pending) return;
        if (pending.timer) clearTimeout(pending.timer);
        this._pendingPreviewCssUpdates.delete(reqId);
        if (!data.matched) {
          this._previewReload();
        } else {
          this.previewState.stale = false;
          this._updatePreviewAutoReloadUI();
          this._emitEvent('preview-css-updated', {
            reqId,
            path: pending.path,
            count: typeof data.count === 'number' ? data.count : 1
          });
        }
      } else if (data.type === 'codelab:preview-fetch') {
        const reqId = data.reqId || data.id;
        const targetPort =
          Number(data.port) || this.previewState.port || this._firstListeningPort() || 3e3;
        const reqPath = data.path
          ? String(data.path).startsWith('/')
            ? String(data.path)
            : '/' + String(data.path)
          : '/';
        const targetUrl = String(data.url || `http://127.0.0.1:${targetPort}${reqPath}`);
        this._dispatchPreviewRequest({
          port: targetPort,
          url: targetUrl,
          method: data.method || 'GET',
          headers: data.headers || {},
          body: data.body !== void 0 ? data.body : null
        })
          .then((res) => {
            const netPill = this.container
              ? this.container.querySelector('#cl-network-pill')
              : null;
            if (netPill) netPill.textContent = `${(this.lastHttpTrace || []).length} reqs`;
            if (this.drawerTab === 'network') this._renderDrawerBody();
            if (
              iframe &&
              iframe.contentWindow &&
              typeof iframe.contentWindow.postMessage === 'function'
            ) {
              const payload = {
                type: 'codelab:preview-fetch-res',
                reqId,
                id: reqId,
                status: res.status || 200,
                statusText: res.statusText || 'OK',
                headers: res.headers || {},
                body: res.body !== void 0 ? res.body : null
              };
              if (res.body instanceof ArrayBuffer) {
                iframe.contentWindow.postMessage(payload, '*', [res.body]);
              } else {
                iframe.contentWindow.postMessage(payload, '*');
              }
            }
          })
          .catch((err) => {
            if (
              iframe &&
              iframe.contentWindow &&
              typeof iframe.contentWindow.postMessage === 'function'
            ) {
              iframe.contentWindow.postMessage(
                {
                  type: 'codelab:preview-fetch-res',
                  reqId,
                  id: reqId,
                  error: String((err && err.message) || err)
                },
                '*'
              );
            }
          });
      } else if (data.type === 'codelab:preview-navigate') {
        const navHref = this._resolveLoopbackPreviewNavTarget(data);
        if (navHref) {
          this._previewGo(navHref, { allowExternal: false });
        }
      } else if (data.type === 'codelab:preview-url-change') {
        if (data.path && typeof data.path === 'string') {
          this.previewState.path = data.path.startsWith('/') ? data.path : '/' + data.path;
          this.previewState.url = this._previewUrl();
          const input = this.container
            ? this.container.querySelector('#cl-preview-url-input')
            : null;
          if (input) input.value = this.previewState.url;
        }
      }
    };
    window.addEventListener('message', this._previewViolationHandler);
  },
  _reportPreviewViolation(violation) {
    const blockedURI = String((violation && violation.blockedURI) || 'unknown');
    const directive = String((violation && violation.directive) || '');
    const key = `${directive}|${blockedURI}`;
    const state = this.previewState;
    state.violations = state.violations || [];
    if (state.violations.length < 20 && !state.violations.some((v) => v.key === key)) {
      state.violations.push({ key, directive, blockedURI });
      this._showToast(
        `Blocked by Content-Security-Policy: ${this._shortPreviewUrl(blockedURI)}`,
        'error'
      );
      this._emitEvent('preview-violation', {
        directive,
        blockedURI,
        violations: state.violations.slice()
      });
    }
    this._updatePreviewCspStatus();
  },
  _shortPreviewUrl(raw) {
    const value = String(raw || '');
    try {
      const parsed = new URL(value);
      const path =
        parsed.pathname.length > 32 ? `${parsed.pathname.slice(0, 32)}\u2026` : parsed.pathname;
      return `${parsed.host}${path === '/' ? '' : path}`;
    } catch (_) {
      return value.length > 48 ? `${value.slice(0, 48)}\u2026` : value;
    }
  },
  /** Update (or create) the CSP status chip in the preview toolbar. */
  _updatePreviewCspStatus() {
    if (!this.container) return;
    const chip = this.container.querySelector('#cl-preview-csp-status');
    if (!chip) return;
    const violations = (this.previewState && this.previewState.violations) || [];
    if (!violations.length) {
      chip.hidden = true;
      chip.textContent = '';
      chip.removeAttribute('title');
      return;
    }
    const last = violations[violations.length - 1];
    chip.hidden = false;
    chip.textContent = `Blocked: ${this._shortPreviewUrl(last.blockedURI)}`;
    chip.title = violations.map((v) => `${v.directive} \u2192 ${v.blockedURI}`).join('\n');
  },
  _resolveResponsivePreviewDockMode() {
    let containerWidth = 0;
    if (this.container) {
      const cw = Number(this.container.clientWidth);
      if (Number.isFinite(cw) && cw > 0) {
        containerWidth = cw;
      } else if (typeof this.container.getBoundingClientRect === 'function') {
        try {
          const rect = this.container.getBoundingClientRect();
          const rw = rect ? Number(rect.width) : 0;
          if (Number.isFinite(rw) && rw > 0) containerWidth = rw;
        } catch (err) {
          this.logger.debug('Could not read container bounds for preview dock mode.', err);
        }
      }
    }
    const windowWidth =
      typeof window !== 'undefined' &&
      window &&
      typeof window.innerWidth === 'number' &&
      Number.isFinite(window.innerWidth)
        ? window.innerWidth
        : 0;
    const viewportWidth = containerWidth > 0 ? containerWidth : windowWidth;
    return viewportWidth >= 1024 ? 'split' : 'bottom';
  },
  _isPreviewAutoReloadEnabled() {
    if (this.configuration && typeof this.configuration.get === 'function') {
      return this.configuration.get('preview.autoReload', true) !== false;
    }
    return this.previewState ? this.previewState.autoReload !== false : true;
  },
  _togglePreviewAutoReload() {
    const next = !this._isPreviewAutoReloadEnabled();
    if (this.previewState) {
      this.previewState.autoReload = next;
    }
    if (this.configuration && typeof this.configuration.setUserSetting === 'function') {
      const hadWsOverride =
        typeof this.configuration.inspect === 'function' &&
        this.configuration.inspect('preview.autoReload')?.workspaceValue !== void 0;
      this.configuration.setUserSetting('preview.autoReload', next);
      if (hadWsOverride && typeof this.configuration.setWorkspaceSetting === 'function') {
        this.configuration.setWorkspaceSetting('preview.autoReload', next);
      }
    }
    if (!next && this._previewReloadTimer) {
      clearTimeout(this._previewReloadTimer);
      this._previewReloadTimer = null;
      this._previewPendingReloadFull = false;
      if (this._previewPendingCssEdits) this._previewPendingCssEdits.clear();
    }
    this._updatePreviewAutoReloadUI();
    if (next && this.previewState && this.previewState.stale && this.previewState.port) {
      this.previewState.stale = false;
      this._updatePreviewAutoReloadUI();
      this._previewReload();
    }
    return next;
  },
  _updatePreviewAutoReloadUI() {
    if (!this.container) return;
    const enabled = this._isPreviewAutoReloadEnabled();
    const stale = Boolean(this.previewState && this.previewState.stale);
    const prevStale = Boolean(this._previewLastStaleState);
    this._previewLastStaleState = stale;
    const toggleBtn = this.container.querySelector('[data-cl-action="preview-auto-reload-toggle"]');
    if (toggleBtn) {
      toggleBtn.classList.toggle('active', enabled);
      toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
      toggleBtn.setAttribute(
        'title',
        enabled
          ? 'Auto-Reload is ON \u2014 click to pause live reloads while editing'
          : 'Auto-Reload is paused \u2014 click to resume live reloads'
      );
      const label = toggleBtn.querySelector('.codelab-preview-auto-label');
      if (label) {
        label.textContent = enabled ? 'Auto-Reload' : 'Auto-Reload: Off';
      }
    }
    const reloadBtn = this.container.querySelector('[data-cl-action="preview-reload"]');
    if (reloadBtn) {
      reloadBtn.classList.toggle('has-pending-changes', stale);
      reloadBtn.setAttribute('title', stale ? 'Reload preview (pending changes)' : 'Reload');
      reloadBtn.setAttribute(
        'aria-label',
        stale ? 'Reload preview, pending changes' : 'Reload preview'
      );
    }
    const badge = this.container.querySelector('#cl-preview-reload-badge');
    if (badge) {
      badge.setAttribute('aria-hidden', 'true');
      if (typeof badge.removeAttribute === 'function') badge.removeAttribute('aria-label');
      if (stale) {
        badge.hidden = false;
        if (typeof badge.removeAttribute === 'function') badge.removeAttribute('hidden');
      } else {
        badge.hidden = true;
        if (typeof badge.setAttribute === 'function') badge.setAttribute('hidden', '');
      }
    }
    const statusLive = this.container.querySelector('#cl-preview-status-live');
    if (statusLive) {
      if (!prevStale && stale) {
        statusLive.textContent = 'Preview has pending changes';
      } else if (prevStale && !stale) {
        statusLive.textContent = '';
      }
    }
  },
  _updatePreviewPopoutUI() {
    if (!this.container) return;
    const swReady = Boolean(this._previewSwReady);
    const popoutBtn = this.container.querySelector('[data-cl-action="preview-popout"]');
    const popoutTitle = swReady
      ? 'Open in a new browser tab'
      : 'Pop Out unavailable: requires the preview service worker (preview-sw.js) to serve /__preview/ URLs.';
    if (popoutBtn) {
      popoutBtn.disabled = !swReady;
      popoutBtn.setAttribute('title', popoutTitle);
      if (swReady) {
        if (typeof popoutBtn.removeAttribute === 'function') {
          popoutBtn.removeAttribute('disabled');
          popoutBtn.removeAttribute('aria-disabled');
        }
      } else {
        popoutBtn.setAttribute('disabled', '');
        popoutBtn.setAttribute('aria-disabled', 'true');
      }
    }
    const hintEl = this.container.querySelector('#cl-preview-hint');
    if (hintEl) {
      hintEl.textContent = swReady
        ? 'Serving from the in-browser virtual runtime. Use Pop Out for a standalone tab.'
        : 'Serving from the in-browser virtual runtime. Pop Out is disabled because the preview service worker is not active.';
    }
  },
  _openWebPreview(port, path = '/') {
    const p = Number(port) || this._firstListeningPort() || 3e3;
    this._dismissAllPortToasts();
    this._warnPreviewIsolation();
    this._installPreviewViolationListener();
    if (!this._hasExplicitPreviewDock) {
      const ws = this.container ? this.container.querySelector('.codelab-workspace') : null;
      const alreadySplit = Boolean(
        ws && ws.classList && ws.classList.contains('has-preview-split')
      );
      if (!alreadySplit) {
        this.previewState.dockMode = this._resolveResponsivePreviewDockMode();
      }
    }
    this.previewState.port = p;
    this.previewState.path = path || '/';
    this.previewState.url = `http://127.0.0.1:${p}${this.previewState.path}`;
    this.previewState.error = null;
    this.previewState.violations = [];
    this.previewHistory = this.previewHistory.slice(0, this.previewHistoryIdx + 1);
    this.previewHistory.push(this.previewState.url);
    this.previewHistoryIdx = this.previewHistory.length - 1;
    if (this.previewState.dockMode === 'split') {
      const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
      if (splitHost) {
        this._renderWebPreview(splitHost);
        if (this.drawerTab === 'preview') {
          this.switchDrawerTab('terminal');
        }
        if (this.editor && typeof this.editor.layout === 'function') {
          setTimeout(() => {
            if (this.editor && typeof this.editor.layout === 'function') this.editor.layout();
          }, 30);
        }
      }
    } else {
      this.switchDrawerTab('preview');
    }
    return this._previewLoadPromise || Promise.resolve();
  },
  // One-click "run the app in a browser": if nothing is listening yet, start the
  // built-in preview server (which transpiles TS/JSX to browser-native ESM and
  // resolves bare imports via jsDelivr) and then open the Web Preview.
  async previewApp() {
    const existing = this._firstListeningPort();
    if (existing) {
      this._openWebPreview(existing);
      return existing;
    }
    const htmlCandidates = ['public/index.html', 'index.html', 'site/index.html', 'src/index.html'];
    if (!htmlCandidates.some((f) => this.files && this.files[f])) {
      this.drawerTab = 'terminal';
      this._pushTerminalLog({
        type: 'system',
        text: '\nNo index.html found. Add an `index.html` (or run `serve <dir>` in the terminal) to preview your app.'
      });
      this._renderDrawerBody();
      return null;
    }
    const hasSrcScripts = Boolean(
      this.files && Object.keys(this.files).some((f) => /^src\/.+\.(?:[cm]?jsx?|tsx?)$/i.test(f))
    );
    const rootDir = this.files['index.html']
      ? '/workspace'
      : this.files['public/index.html'] && !hasSrcScripts
        ? '/workspace/public'
        : this.files['site/index.html']
          ? '/workspace/site'
          : '/workspace';
    if (!this.shell || typeof this.shell.execute !== 'function') return null;
    this._syncFilesToShellVfs();
    this.shell.cwd = this.cwd || '/workspace';
    this.drawerTab = 'terminal';
    this._pushTerminalLog({
      type: 'system',
      text: `
$ serve ${rootDir}`
    });
    this._renderDrawerBody();
    this._openingWebPreview = true;
    try {
      try {
        const res = await this.shell.execute(`serve ${rootDir}`, { isBackground: true });
        if (res && res.stdout)
          this._pushTerminalLog({ type: 'stdout', text: res.stdout.replace(/\n$/, '') });
        if (res && res.stderr)
          this._pushTerminalLog({ type: 'stderr', text: res.stderr.replace(/\n$/, '') });
      } catch (err) {
        this._pushTerminalLog({ type: 'stderr', text: String((err && err.message) || err) });
      }
      this._renderDrawerBody();
      const port = this._firstListeningPort();
      if (port) {
        this._openWebPreview(port);
        return port;
      }
      return null;
    } finally {
      this._openingWebPreview = false;
    }
  },
  _isLoopbackPreviewHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]'
    );
  },
  _parseValidPreviewPort(rawPort) {
    if (typeof rawPort === 'number') {
      return Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : null;
    }
    if (typeof rawPort === 'string' && /^\d+$/.test(rawPort)) {
      const parsed = Number(rawPort);
      return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : null;
    }
    return null;
  },
  _resolveLoopbackPreviewNavTarget(data) {
    if (!data || typeof data !== 'object') return null;
    const fallbackPort =
      this._parseValidPreviewPort(this.previewState && this.previewState.port) ||
      this._parseValidPreviewPort(this._firstListeningPort()) ||
      3e3;
    if (data.href !== void 0 && data.href !== null && data.href !== '') {
      if (typeof data.href !== 'string') return null;
      const rawHref = data.href.trim();
      if (!rawHref) return null;
      if (rawHref.startsWith('/')) {
        if (rawHref.startsWith('//') || rawHref.startsWith('/\\')) return null;
        try {
          const parsed = new URL(rawHref, `http://127.0.0.1:${fallbackPort}`);
          if (
            parsed.protocol !== 'http:' ||
            parsed.hostname !== '127.0.0.1' ||
            parsed.username ||
            parsed.password
          ) {
            return null;
          }
          const parsedPort = parsed.port ? this._parseValidPreviewPort(parsed.port) : 80;
          if (parsedPort !== fallbackPort) return null;
          return parsed.href;
        } catch (err) {
          this.logger.debug('Rejected invalid relative preview navigate href.', err);
          return null;
        }
      }
      try {
        const parsed = new URL(rawHref);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (parsed.username || parsed.password) return null;
        if (!this._isLoopbackPreviewHost(parsed.hostname)) return null;
        if (parsed.port && this._parseValidPreviewPort(parsed.port) === null) return null;
        return parsed.href;
      } catch (err) {
        this.logger.debug('Rejected non-loopback or malformed preview navigate href.', err);
        return null;
      }
    }
    if (data.path === void 0 || data.path === null || data.path === '') return null;
    if (typeof data.path !== 'string') return null;
    if (!data.path.startsWith('/') || data.path.startsWith('//') || data.path.startsWith('/\\'))
      return null;
    let port = fallbackPort;
    if (data.port !== void 0 && data.port !== null && data.port !== '') {
      const parsedPort = this._parseValidPreviewPort(data.port);
      if (parsedPort === null) return null;
      port = parsedPort;
    }
    try {
      const candidate = `http://127.0.0.1:${port}${data.path}`;
      const parsed = new URL(candidate);
      if (
        parsed.protocol !== 'http:' ||
        parsed.hostname !== '127.0.0.1' ||
        parsed.username ||
        parsed.password
      ) {
        return null;
      }
      const resolvedPort = parsed.port ? this._parseValidPreviewPort(parsed.port) : 80;
      if (resolvedPort !== port) return null;
      return parsed.href;
    } catch (err) {
      this.logger.debug('Rejected malformed preview navigate path/port.', err);
      return null;
    }
  },
  _previewGo(urlOrPath, { allowExternal = true } = {}) {
    let url = String(urlOrPath || '').trim();
    if (!url) return Promise.resolve();
    const loopbackPort = this.previewState.port || this._firstListeningPort() || 3e3;
    const localHostRe = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/.*)?$/i;
    if (!allowExternal && !/^https?:\/\//i.test(url) && !localHostRe.test(url)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//') || url.startsWith('/\\')) {
        return Promise.resolve();
      }
    }
    if (!/^https?:\/\//i.test(url)) {
      if (localHostRe.test(url)) {
        url = `http://${url}`;
      } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(url)) {
        url = `https://${url}`;
      } else {
        url = `http://127.0.0.1:${loopbackPort}${url.startsWith('/') ? '' : '/'}${url}`;
      }
    }
    let isExternal = false;
    try {
      const u = new URL(url);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        if (!allowExternal) return Promise.resolve();
      }
      isExternal = !this._isLoopbackPreviewHost(u.hostname);
    } catch (err) {
      this.logger.debug('Could not parse preview navigation URL.', err);
      if (!allowExternal) return Promise.resolve();
      isExternal = false;
    }
    if (isExternal) {
      if (!allowExternal) return Promise.resolve();
      let opened = false;
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        try {
          const win = window.open(url, '_blank', 'noopener,noreferrer');
          if (win) {
            try {
              win.opener = null;
            } catch (err) {
              this.logger.debug('Could not clear win.opener.', err);
            }
            opened = true;
          }
        } catch (err) {
          this.logger.debug('Could not open external preview URL.', err);
          opened = false;
        }
      }
      if (typeof this._showToast === 'function') {
        this._showToast(
          opened
            ? `Opened ${url} in a new tab`
            : `Could not open ${url} \u2014 allow pop-ups and try again`,
          opened ? 'info' : 'error'
        );
      }
      const inputEl = this.container.querySelector('#cl-preview-url-input');
      if (inputEl) inputEl.value = this.previewState.url || inputEl.value;
      return Promise.resolve();
    }
    let port = this.previewState.port;
    let path = '/';
    try {
      const u = new URL(url);
      port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
      path = u.pathname + (u.search || '') + (u.hash || '');
    } catch (err) {
      this.logger.debug('Failed to parse preview URL; using fallback port/path.', err);
    }
    this.previewState.port = port;
    this.previewState.path = path;
    this.previewState.url = url;
    this.previewState.error = null;
    this.previewHistory = this.previewHistory.slice(0, this.previewHistoryIdx + 1);
    this.previewHistory.push(url);
    this.previewHistoryIdx = this.previewHistory.length - 1;
    if (this.previewState.dockMode === 'split') {
      const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
      if (splitHost) this._renderWebPreview(splitHost);
    } else {
      this.switchDrawerTab('preview');
    }
    return this._previewLoadPromise || Promise.resolve();
  },
  _previewBack() {
    if (this.previewHistoryIdx <= 0) return;
    this.previewHistoryIdx -= 1;
    this._applyPreviewHistory();
  },
  _previewForward() {
    if (this.previewHistoryIdx >= this.previewHistory.length - 1) return;
    this.previewHistoryIdx += 1;
    this._applyPreviewHistory();
  },
  _applyPreviewHistory() {
    const url = this.previewHistory[this.previewHistoryIdx];
    if (!url) return;
    this.previewState.url = url;
    try {
      const u = new URL(url);
      this.previewState.port = Number(u.port || 80);
      this.previewState.path = u.pathname + (u.search || '');
    } catch (err) {
      this.logger.debug('Failed to parse preview history URL.', err);
    }
    const input = this.container.querySelector('#cl-preview-url-input');
    if (input) input.value = url;
    this._renderWebPreviewControls();
    return this._loadPreviewFrame();
  },
  _previewReload() {
    return this._loadPreviewFrame();
  },
  _previewClampDimension(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    return Math.min(2560, Math.max(240, Math.round(num)));
  },
  _previewApplyViewportStateInPlace() {
    const hasPreview = Boolean(this.container && this.container.querySelector('.codelab-preview'));
    if (hasPreview) {
      this._renderWebPreviewControls();
      return;
    }
    this._renderDrawerBody();
    if (this.previewState.dockMode === 'split') {
      const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
      if (splitHost) this._renderWebPreview(splitHost);
    }
  },
  _previewSetFrameMode(mode) {
    if (!['desktop', 'tablet', 'mobile', 'custom'].includes(mode)) return;
    this.previewState.frameMode = mode;
    if (mode === 'tablet') {
      this.previewState.viewportWidth = 768;
      this.previewState.viewportHeight = 1024;
      this.previewState.orientation = 'portrait';
    } else if (mode === 'mobile') {
      this.previewState.viewportWidth = 375;
      this.previewState.viewportHeight = 667;
      this.previewState.orientation = 'portrait';
    } else if (mode === 'desktop') {
      this.previewState.viewportWidth = null;
      this.previewState.viewportHeight = null;
      this.previewState.orientation = 'portrait';
    } else if (mode === 'custom') {
      const w = this._previewClampDimension(this.previewState.viewportWidth) || 768;
      const h = this._previewClampDimension(this.previewState.viewportHeight) || 1024;
      this.previewState.viewportWidth = w;
      this.previewState.viewportHeight = h;
      this.previewState.orientation = w > h ? 'landscape' : 'portrait';
    }
    this._previewApplyViewportStateInPlace();
  },
  _previewSetCustomDimensions(width, height) {
    const clampedW = this._previewClampDimension(width);
    const clampedH = this._previewClampDimension(height);
    if (clampedW === null && clampedH === null) {
      this._renderWebPreviewControls();
      return;
    }
    const nextW =
      clampedW !== null
        ? clampedW
        : this._previewClampDimension(this.previewState.viewportWidth) || 768;
    const nextH =
      clampedH !== null
        ? clampedH
        : this._previewClampDimension(this.previewState.viewportHeight) || 1024;
    this.previewState.frameMode = 'custom';
    this.previewState.viewportWidth = nextW;
    this.previewState.viewportHeight = nextH;
    this.previewState.orientation = nextW > nextH ? 'landscape' : 'portrait';
    this._previewApplyViewportStateInPlace();
  },
  _previewRotateViewport() {
    if (this.previewState.frameMode === 'desktop') return;
    const curW = this._previewClampDimension(this.previewState.viewportWidth);
    const curH = this._previewClampDimension(this.previewState.viewportHeight);
    if (curW === null || curH === null) return;
    this.previewState.viewportWidth = curH;
    this.previewState.viewportHeight = curW;
    this.previewState.orientation =
      this.previewState.orientation === 'landscape' ? 'portrait' : 'landscape';
    this._previewApplyViewportStateInPlace();
  },
  _previewSetZoom(zoom) {
    if (zoom === 'auto') {
      this.previewState.zoomMode = 'auto';
    } else {
      const parsed = Number(zoom);
      if (!Number.isFinite(parsed) || parsed <= 0) return;
      this.previewState.zoomMode = Math.min(2, Math.max(0.25, parsed));
    }
    this._previewApplyViewportStateInPlace();
  },
  _observePreviewViewport(viewportEl) {
    if (this._previewViewportResizeObserver) {
      this._previewViewportResizeObserver.disconnect();
      this._previewViewportResizeObserver = null;
    }
    if (typeof ResizeObserver !== 'undefined' && viewportEl) {
      this._previewViewportResizeObserver = new ResizeObserver(() => {
        this._updatePreviewViewportScale();
      });
      this._previewViewportResizeObserver.observe(viewportEl);
    }
  },
  _updatePreviewViewportScale() {
    if (!this.container) return 1;
    const viewport = this.container.querySelector('#cl-preview-viewport');
    const stage = this.container.querySelector('#cl-preview-stage');
    const iframe = this.container.querySelector('#cl-preview-iframe');
    const zoomSelect = this.container.querySelector('#cl-preview-zoom-select');
    const autoOption = zoomSelect ? zoomSelect.querySelector('option[value="auto"]') : null;
    if (!viewport || !stage || !iframe) return 1;
    const mode = this.previewState.frameMode;
    const targetWidth = this._previewClampDimension(this.previewState.viewportWidth);
    const targetHeight = this._previewClampDimension(this.previewState.viewportHeight);
    if (mode === 'desktop' || targetWidth === null || targetHeight === null) {
      stage.style.width = '100%';
      stage.style.height = '100%';
      iframe.style.width = '100%';
      iframe.style.height = '100%';
      iframe.style.transform = 'none';
      iframe.style.transformOrigin = '';
      this.previewState.computedScale = 1;
      viewport.setAttribute('data-scale', '1');
      if (autoOption) autoOption.textContent = 'Auto';
      return 1;
    }
    let scale = 1;
    if (this.previewState.zoomMode === 'auto') {
      const rawW = Number(viewport.clientWidth) || 0;
      const rawH = Number(viewport.clientHeight) || 0;
      let padX = 0;
      let padY = 0;
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        try {
          const cs = window.getComputedStyle(viewport);
          if (cs) {
            padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
            padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
          }
        } catch (err) {
          this.logger.debug('Unable to read computed preview viewport padding.', err);
        }
      }
      const availableW = Math.max(0, rawW - padX);
      const availableH = Math.max(0, rawH - padY);
      if (availableW > 0 && availableH > 0) {
        scale = Math.max(0.25, Math.min(1, availableW / targetWidth, availableH / targetHeight));
      } else if (availableW > 0) {
        scale = Math.max(0.25, Math.min(1, availableW / targetWidth));
      } else if (availableH > 0) {
        scale = Math.max(0.25, Math.min(1, availableH / targetHeight));
      } else {
        scale = 1;
      }
    } else {
      const explicit = Number(this.previewState.zoomMode);
      scale = Number.isFinite(explicit) && explicit > 0 ? Math.min(2, Math.max(0.25, explicit)) : 1;
    }
    const scaledWidth = Math.floor(targetWidth * scale * 100) / 100;
    const scaledHeight = Math.floor(targetHeight * scale * 100) / 100;
    iframe.style.width = `${targetWidth}px`;
    iframe.style.height = `${targetHeight}px`;
    iframe.style.transformOrigin = 'top left';
    iframe.style.transform = `scale(${scale})`;
    stage.style.width = `${scaledWidth}px`;
    stage.style.height = `${scaledHeight}px`;
    this.previewState.computedScale = scale;
    viewport.setAttribute('data-scale', String(scale));
    if (autoOption) {
      autoOption.textContent =
        this.previewState.zoomMode === 'auto' ? `Auto (${Math.round(scale * 100)}%)` : 'Auto';
    }
    return scale;
  },
  _togglePreviewDock() {
    const focusGuard = this._getPreviewFocusGuard();
    const doc =
      (this.container && this.container.ownerDocument) ||
      (typeof document !== 'undefined' ? document : null);
    const activeEl = doc ? doc.activeElement : null;
    const activeInPreview = Boolean(
      activeEl &&
      typeof activeEl.closest === 'function' &&
      activeEl.closest('.codelab-preview, .codelab-preview-split-notice')
    );
    const focusToken =
      focusGuard && activeInPreview ? focusGuard.capture(this.container, activeEl) : null;
    this.previewState.dockMode = this.previewState.dockMode === 'split' ? 'bottom' : 'split';
    this._hasExplicitPreviewDock = true;
    this._savedPreviewDockMode = this.previewState.dockMode;
    this._previewRenderKey = null;
    const ws = this.container ? this.container.querySelector('.codelab-workspace') : null;
    const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
    const splitBar = this.container ? this.container.querySelector('#cl-splitter-preview') : null;
    this._previewDockFocusManaging = true;
    try {
      if (this.previewState.dockMode === 'split') {
        if (ws) ws.classList.add('has-preview-split');
        if (splitBar) splitBar.style.display = 'block';
        if (splitHost) {
          splitHost.style.display = 'flex';
          this._renderWebPreview(splitHost);
        }
        if (this.drawerTab === 'preview') {
          this.switchDrawerTab('terminal');
        } else {
          this._renderDrawerBody();
        }
      } else {
        if (ws) ws.classList.remove('has-preview-split');
        if (splitBar) splitBar.style.display = 'none';
        if (splitHost) {
          splitHost.style.display = 'none';
          splitHost.innerHTML = '';
        }
        this.switchDrawerTab('preview');
      }
    } finally {
      this._previewDockFocusManaging = false;
    }
    if (focusGuard && focusToken) {
      const nextHost =
        this.previewState.dockMode === 'split'
          ? splitHost
          : this.container
            ? this.container.querySelector('#cl-drawer-body')
            : null;
      if (nextHost) {
        focusGuard.restore(nextHost, focusToken);
      }
    }
    this._syncSplitterAria();
    if (typeof this._scheduleSaveState === 'function') {
      this._scheduleSaveState();
    }
    if (this.editor && typeof this.editor.layout === 'function') {
      setTimeout(() => {
        if (this.editor && typeof this.editor.layout === 'function') this.editor.layout();
      }, 30);
    }
  },
  _togglePreviewMaximize() {
    this.previewState.maximized = !this.previewState.maximized;
    const previewEl = this.container ? this.container.querySelector('.codelab-preview') : null;
    if (previewEl) {
      previewEl.classList.toggle('is-maximized', Boolean(this.previewState.maximized));
    }
    const maxBtn = this.container
      ? this.container.querySelector('[data-cl-action="preview-maximize"]')
      : null;
    if (maxBtn) {
      const maxLabel = this.previewState.maximized ? 'Restore Preview' : 'Maximize Preview';
      syncToggleButtonState(maxBtn, Boolean(this.previewState.maximized), {
        ariaLabel: maxLabel
      });
      const labelEl = maxBtn.querySelector('.codelab-toolbar-overflow__label');
      if (labelEl) {
        labelEl.textContent = maxLabel;
      }
    }
    if (this.previewState.consoleOpen) {
      this._applyPreviewConsoleHeight(this.previewState.consoleHeight);
    }
  },
  _previewConsoleHeightStorage(px = void 0) {
    try {
      if (typeof sessionStorage === 'undefined' || !sessionStorage) return null;
      const key = `codelab:preview-console-height:${this.labId || 'default'}`;
      if (px === void 0) {
        const num = Number(sessionStorage.getItem(key));
        return Number.isFinite(num) && num >= 120 ? Math.round(num) : null;
      }
      if (px == null || !Number.isFinite(px)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, String(Math.round(px)));
      return null;
    } catch (err) {
      this.logger.debug('Preview console height storage unavailable.', err);
      return null;
    }
  },
  _computePreviewConsoleBounds() {
    const min = 120;
    const previewEl = this.container ? this.container.querySelector('.codelab-preview') : null;
    const hOf = (el, fallback) =>
      el && typeof el.getBoundingClientRect === 'function'
        ? el.getBoundingClientRect().height || fallback
        : fallback;
    const totalH = hOf(previewEl, 640);
    const chromeH = hOf(previewEl && previewEl.querySelector('.codelab-preview-chrome'), 38);
    const hintH = hOf(previewEl && previewEl.querySelector('.codelab-preview-hint'), 0);
    const splitH = hOf(previewEl && previewEl.querySelector('#cl-splitter-preview-console'), 8);
    const isDesktop =
      (typeof window !== 'undefined' && typeof window.innerWidth === 'number'
        ? window.innerWidth
        : 1280) >= 769;
    const minVp = isDesktop ? 220 : 120;
    const avail = Math.max(0, totalH - chromeH - hintH - splitH - 24);
    const max = Math.max(
      min,
      Math.min(Math.floor(totalH * 0.45), avail > minVp + min ? Math.floor(avail - minVp) : min)
    );
    return { min, max, defaultHeight: Math.min(max, Math.max(min, Math.round(totalH * 0.32))) };
  },
  _applyPreviewConsoleHeight(requestedPx = null, persist = false) {
    if (!this.container) return null;
    const drawer = this.container.querySelector('#cl-preview-console');
    const b = this._computePreviewConsoleBounds();
    const target =
      typeof requestedPx === 'number' && Number.isFinite(requestedPx)
        ? Math.min(b.max, Math.max(b.min, Math.round(requestedPx)))
        : b.defaultHeight;
    if (persist) {
      this.previewState.consoleHeight = requestedPx == null ? null : target;
      this._previewConsoleHeightStorage(this.previewState.consoleHeight);
    }
    if (drawer) drawer.style.height = `${target}px`;
    this._syncPreviewConsoleSplitterAria(target, b);
    return target;
  },
  _syncPreviewConsoleSplitterAria(currentPx = null, bounds = null) {
    const sp = this.container ? this.container.querySelector('#cl-splitter-preview-console') : null;
    if (!sp) return;
    const b = bounds || this._computePreviewConsoleBounds();
    const drawer = this.container.querySelector('#cl-preview-console');
    const h =
      drawer && typeof drawer.getBoundingClientRect === 'function'
        ? drawer.getBoundingClientRect().height
        : 0;
    const val = Math.round(
      typeof currentPx === 'number' && Number.isFinite(currentPx)
        ? currentPx
        : h > 0
          ? h
          : typeof this.previewState.consoleHeight === 'number'
            ? Math.min(b.max, Math.max(b.min, this.previewState.consoleHeight))
            : b.defaultHeight
    );
    sp.setAttribute('aria-valuemin', String(b.min));
    sp.setAttribute('aria-valuemax', String(b.max));
    sp.setAttribute('aria-valuenow', String(val));
    sp.setAttribute('aria-valuetext', `${val}px`);
    sp.setAttribute('tabindex', this.previewState.consoleOpen ? '0' : '-1');
  },
  _bindPreviewConsoleSplitter() {
    const sp = this.container ? this.container.querySelector('#cl-splitter-preview-console') : null;
    if (!sp) return;
    if (!sp._clDblBound) {
      sp._clDblBound = true;
      sp.addEventListener('dblclick', () => this._applyPreviewConsoleHeight(null, true));
    }
    let startY = 0;
    let startH = 0;
    const currentH = () => {
      const d = this.container.querySelector('#cl-preview-console');
      const h =
        d && typeof d.getBoundingClientRect === 'function' ? d.getBoundingClientRect().height : 0;
      return h > 0
        ? h
        : typeof this.previewState.consoleHeight === 'number'
          ? this.previewState.consoleHeight
          : this._computePreviewConsoleBounds().defaultHeight;
    };
    this._attachSplitterDrag(sp, {
      resizeClass: 'is-resizing-row',
      onStart: (ev) => {
        if (!this.previewState.consoleOpen) return false;
        startY = ev.clientY;
        startH = currentH();
        return true;
      },
      onMove: (ev) => this._applyPreviewConsoleHeight(startH + (startY - ev.clientY), true),
      onEnd: () => this._syncPreviewConsoleSplitterAria()
    });
    this._attachSplitterKeyboard(sp, {
      orientation: 'horizontal',
      invertDirection: false,
      getBounds: () => this._computePreviewConsoleBounds(),
      getValue: currentH,
      setValue: (nextH) => this._applyPreviewConsoleHeight(nextH, true),
      resetValue: () => this._applyPreviewConsoleHeight(null, true)
    });
  },
  _closePreviewMorePopover(opts = {}) {
    this._setPreviewMoreOpen(false, opts);
  },
  _togglePreviewMorePopover() {
    const pop = this.container ? this.container.querySelector('#cl-preview-more-popover') : null;
    this._setPreviewMoreOpen(Boolean(pop && (pop.hidden || !pop.classList.contains('open'))));
  },
  _setPreviewMoreOpen(open, opts = {}) {
    this._previewMoreOpen = Boolean(open);
    const pop = this.container ? this.container.querySelector('#cl-preview-more-popover') : null;
    const btn = this.container ? this.container.querySelector('#cl-preview-more-btn') : null;
    if (pop) {
      pop.hidden = !this._previewMoreOpen;
      pop.classList.toggle('open', this._previewMoreOpen);
    }
    if (btn) {
      btn.setAttribute('aria-expanded', this._previewMoreOpen ? 'true' : 'false');
      if (!this._previewMoreOpen && opts && opts.restoreFocus && typeof btn.focus === 'function') {
        btn.focus();
      }
    }
    this._updatePreviewViewportScale();
  },
  _pushPreviewConsoleEntry(entry) {
    if (!Array.isArray(this.previewState.consoleLogs)) this.previewState.consoleLogs = [];
    if (entry && typeof entry === 'object' && entry._seq === void 0) {
      entry._seq = ++this._previewConsoleEntrySeq;
    }
    this.previewState.consoleLogs.push(entry);
    while (this.previewState.consoleLogs.length > 200) {
      this.previewState.consoleLogs.shift();
    }
  },
  _resolveWorkspacePreviewFile(rawFile) {
    if (!rawFile || typeof rawFile !== 'string' || !this.files) return null;
    const trimmed = rawFile.trim();
    if (!trimmed) return null;
    const lower = trimmed.toLowerCase();
    if (
      lower.startsWith('data:') ||
      lower.startsWith('blob:') ||
      lower.startsWith('about:') ||
      lower.startsWith('javascript:')
    ) {
      return null;
    }
    let candidatePath = trimmed;
    if (lower.startsWith('codelab://workspace/')) {
      candidatePath = trimmed.slice('codelab://workspace/'.length);
    } else if (lower.startsWith('codelab:///')) {
      candidatePath = trimmed.slice('codelab:///'.length);
    } else if (lower.startsWith('http://') || lower.startsWith('https://')) {
      try {
        const u = new URL(trimmed);
        const hostOrigin =
          typeof window !== 'undefined' && window.location && window.location.origin
            ? window.location.origin
            : '';
        const isLocalHost =
          u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '0.0.0.0';
        const isHostOrigin = Boolean(
          hostOrigin && hostOrigin !== 'null' && u.origin === hostOrigin
        );
        const isPreviewPath = u.pathname && u.pathname.startsWith('/__preview/');
        if (!isLocalHost && !isHostOrigin && !isPreviewPath) {
          return null;
        }
        candidatePath = u.pathname || '';
      } catch (err) {
        void err;
        return null;
      }
    }
    candidatePath = candidatePath.split('?')[0].split('#')[0];
    if (candidatePath.startsWith('/__preview/')) {
      const rest = candidatePath.slice('/__preview/'.length);
      const slashIdx = rest.indexOf('/');
      candidatePath = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);
    } else if (candidatePath.startsWith('/workspace/')) {
      candidatePath = candidatePath.slice('/workspace/'.length);
    }
    candidatePath = candidatePath.replace(/^\.\//, '').replace(/^\/+/, '');
    if (!candidatePath) return null;
    if (Object.hasOwn(this.files, candidatePath)) {
      return candidatePath;
    }
    try {
      const decoded = decodeURIComponent(candidatePath);
      if (Object.hasOwn(this.files, decoded)) {
        return decoded;
      }
    } catch (err) {
      void err;
    }
    return null;
  },
  _resolvePreviewSourceLocation(file, line, col, stack, opts = null) {
    const alreadyMapped = Boolean(opts && opts.mapped);
    const finalize = (resolvedFile, rawLine, rawCol) => {
      const safeLine = Math.max(1, Math.floor(Number(rawLine) || 1));
      const safeCol = Math.max(1, Math.floor(Number(rawCol) || 1));
      if (!alreadyMapped) {
        const mappedPos = this._decodePreviewSourceMapPosition(resolvedFile, safeLine, safeCol);
        if (mappedPos) {
          return { file: resolvedFile, line: mappedPos.line, col: mappedPos.col };
        }
      }
      return { file: resolvedFile, line: safeLine, col: safeCol };
    };
    const directWorkspaceFile = this._resolveWorkspacePreviewFile(file);
    if (directWorkspaceFile) {
      return finalize(directWorkspaceFile, line, col);
    }
    if (typeof stack === 'string' && stack) {
      const lines = stack.split('\n');
      const locRe =
        /\(?((?:codelab:\/\/[^\s):]+|https?:\/\/[^\s)]+|\/[^\s):]+|[^\s():/]+(?:\/[^\s):]+)*)):(\d+)(?::(\d+))?\)?/;
      for (const stackLine of lines) {
        const match = stackLine.match(locRe);
        if (!match) continue;
        const resolved = this._resolveWorkspacePreviewFile(match[1]);
        if (resolved) {
          return finalize(resolved, match[2], match[3]);
        }
      }
    }
    return null;
  },
  _jumpToPreviewSource(file, line, col) {
    const resolved = this._resolveWorkspacePreviewFile(file);
    if (!resolved) return false;
    this.openFile(resolved);
    if (typeof this._revealLineColInActiveEditor === 'function') {
      this._revealLineColInActiveEditor(line || 1, col || 1);
    }
    return true;
  },
  _togglePreviewConsole(opts = null) {
    const wasOpen = Boolean(this.previewState.consoleOpen);
    const consoleDrawer = this.container
      ? this.container.querySelector('#cl-preview-console')
      : null;
    const doc =
      (this.container && this.container.ownerDocument) ||
      (typeof document !== 'undefined' ? document : null);
    const activeEl = doc ? doc.activeElement : null;
    const focusWasInsideConsole = Boolean(
      wasOpen &&
      consoleDrawer &&
      activeEl &&
      typeof consoleDrawer.contains === 'function' &&
      consoleDrawer.contains(activeEl)
    );
    this.previewState.consoleOpen = !wasOpen;
    if (!wasOpen && opts && opts.filterErrors) {
      this.previewState.consoleFilter = 'error';
    }
    this._updatePreviewConsoleUI();
    if (
      !this.previewState.consoleOpen &&
      ((opts && opts.returnFocusToToggle) || focusWasInsideConsole)
    ) {
      const toggleBtn = this.container
        ? this.container.querySelector('#cl-preview-console-toggle')
        : null;
      if (toggleBtn && typeof toggleBtn.focus === 'function') {
        try {
          toggleBtn.focus({ preventScroll: true });
        } catch (err) {
          void err;
          try {
            toggleBtn.focus();
          } catch (innerErr) {
            void innerErr;
          }
        }
      }
    }
  },
  _clearPreviewConsole() {
    this.previewState.consoleLogs = [];
    this.previewState.runtimeError = null;
    this._updatePreviewConsoleUI();
  },
  _setPreviewConsoleFilter(level) {
    const next = ['all', 'info', 'warn', 'error'].includes(level) ? level : 'all';
    this.previewState.consoleFilter = next;
    this._updatePreviewConsoleUI();
  },
  _togglePreviewConsoleClearOnReload() {
    this.previewState.consoleClearOnReload = this.previewState.consoleClearOnReload === false;
    this._updatePreviewConsoleUI();
  },
  _cancelPendingPreviewEvals(reason = '') {
    if (!this._pendingPreviewEvals || this._pendingPreviewEvals.size === 0) return;
    for (const pending of this._pendingPreviewEvals.values()) {
      if (pending && pending.timer) clearTimeout(pending.timer);
    }
    const hadPending = this._pendingPreviewEvals.size > 0;
    this._pendingPreviewEvals.clear();
    if (hadPending && reason) {
      this._pushPreviewConsoleEntry({
        level: 'warn',
        kind: 'repl-error',
        text: reason,
        timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
      });
    }
  },
  _evalPreviewExpression(rawExpr) {
    const expr = String(rawExpr || '').trim();
    if (!expr) return null;
    if (!Array.isArray(this.previewState.replHistory)) this.previewState.replHistory = [];
    const hist = this.previewState.replHistory;
    if (hist.length === 0 || hist[hist.length - 1] !== expr) {
      hist.push(expr);
      if (hist.length > 100) hist.shift();
    }
    this.previewState.replHistoryIdx = -1;
    this.previewState.replDraft = '';
    this._pushPreviewConsoleEntry({
      level: 'info',
      kind: 'repl-in',
      text: expr,
      timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
    });
    const iframe = this.container ? this.container.querySelector('#cl-preview-iframe') : null;
    if (
      !iframe ||
      !iframe.contentWindow ||
      typeof iframe.contentWindow.postMessage !== 'function'
    ) {
      this._pushPreviewConsoleEntry({
        level: 'error',
        kind: 'repl-error',
        text: 'No active preview frame available to evaluate expression.',
        timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
      });
      this._updatePreviewConsoleUI();
      return null;
    }
    const reqId = `cl_eval_${++this._previewEvalSeq}_${Date.now()}`;
    const timeoutMs =
      Number(this._previewEvalTimeoutMs) > 0 ? Number(this._previewEvalTimeoutMs) : 4e3;
    const timer = setTimeout(() => {
      if (!this._pendingPreviewEvals || !this._pendingPreviewEvals.has(reqId)) return;
      this._pendingPreviewEvals.delete(reqId);
      this._pushPreviewConsoleEntry({
        level: 'error',
        kind: 'repl-error',
        text: 'Evaluation timed out (preview frame did not respond or was reloaded).',
        timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
      });
      this._updatePreviewConsoleUI();
    }, timeoutMs);
    if (!this._pendingPreviewEvals) this._pendingPreviewEvals = /* @__PURE__ */ new Map();
    this._pendingPreviewEvals.set(reqId, { timer, expr });
    this._updatePreviewConsoleUI();
    try {
      iframe.contentWindow.postMessage(
        {
          type: 'codelab:preview-eval',
          reqId,
          code: expr
        },
        '*'
      );
    } catch (err) {
      clearTimeout(timer);
      this._pendingPreviewEvals.delete(reqId);
      this._pushPreviewConsoleEntry({
        level: 'error',
        kind: 'repl-error',
        text: `Failed to send expression to preview frame: ${String((err && err.message) || err)}`,
        timestamp: /* @__PURE__ */ new Date().toLocaleTimeString()
      });
      this._updatePreviewConsoleUI();
      return null;
    }
    return reqId;
  },
  _navigatePreviewReplHistory(inputEl, direction) {
    const hist = Array.isArray(this.previewState.replHistory) ? this.previewState.replHistory : [];
    if (!hist.length || !inputEl) return;
    if (direction < 0) {
      if (this.previewState.replHistoryIdx === -1) {
        this.previewState.replDraft = inputEl.value || '';
        this.previewState.replHistoryIdx = hist.length - 1;
      } else if (this.previewState.replHistoryIdx > 0) {
        this.previewState.replHistoryIdx -= 1;
      }
      inputEl.value = hist[this.previewState.replHistoryIdx] || '';
    } else if (direction > 0) {
      if (this.previewState.replHistoryIdx === -1) return;
      if (this.previewState.replHistoryIdx < hist.length - 1) {
        this.previewState.replHistoryIdx += 1;
        inputEl.value = hist[this.previewState.replHistoryIdx] || '';
      } else {
        this.previewState.replHistoryIdx = -1;
        inputEl.value = this.previewState.replDraft || '';
      }
    }
  },
  _isPreviewReplEntry(entry) {
    const kind = entry && entry.kind ? String(entry.kind) : '';
    return kind === 'repl-in' || kind === 'repl-out' || kind === 'repl-error';
  },
  _matchesPreviewConsoleFilter(entry, filter, searchLower) {
    if (this._isPreviewReplEntry(entry)) return true;
    const level = entry && entry.level ? String(entry.level) : 'log';
    if (filter === 'info' && level !== 'info' && level !== 'log') return false;
    if (filter === 'warn' && level !== 'warn') return false;
    if (filter === 'error' && level !== 'error') return false;
    if (searchLower) {
      const hay = `${entry.text || ''} ${entry.file || ''} ${entry.stack || ''}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  },
  _updatePreviewConsoleUI() {
    if (!this.container) return;
    const consoleDrawer = this.container.querySelector('#cl-preview-console');
    const consoleSplitter = this.container.querySelector('#cl-splitter-preview-console');
    const previewRoot = this.container.querySelector('.codelab-preview');
    const consoleBody = this.container.querySelector('#cl-preview-console-body');
    const consolePill = this.container.querySelector('#cl-preview-console-pill');
    const consoleBtn =
      this.container.querySelector('#cl-preview-console-toggle') ||
      this.container.querySelector('[data-cl-action="preview-console-toggle"]');
    const errorStrip = this.container.querySelector('#cl-preview-console-error-strip');
    const clearOnReloadBtn = this.container.querySelector('#cl-preview-console-clear-reload');
    const logs = Array.isArray(this.previewState.consoleLogs) ? this.previewState.consoleLogs : [];
    const activeFilter = this.previewState.consoleFilter || 'all';
    const searchQuery = String(this.previewState.consoleSearch || '').trim();
    const searchLower = searchQuery.toLowerCase();
    let errorCount = 0;
    let warnCount = 0;
    let infoCount = 0;
    for (const entry of logs) {
      if (entry.level === 'error') errorCount += 1;
      else if (entry.level === 'warn') warnCount += 1;
      else infoCount += 1;
    }
    if (consolePill) {
      consolePill.setAttribute('aria-hidden', 'true');
      consolePill.classList.toggle('has-errors', errorCount > 0);
      consolePill.classList.toggle('has-warnings', errorCount === 0 && warnCount > 0);
      if (errorCount > 0 || warnCount > 0) {
        const parts = [];
        if (errorCount > 0) {
          parts.push(
            `<span class="codelab-preview-console-badge codelab-preview-console-badge--error" title="${errorCount} error${errorCount === 1 ? '' : 's'}">\u2715 ${errorCount}</span>`
          );
        }
        if (warnCount > 0) {
          parts.push(
            `<span class="codelab-preview-console-badge codelab-preview-console-badge--warn" title="${warnCount} warning${warnCount === 1 ? '' : 's'}">\u26A0 ${warnCount}</span>`
          );
        }
        consolePill.innerHTML = parts.join('');
      } else {
        consolePill.textContent = String(logs.length);
      }
    }
    if (consoleBtn) {
      syncToggleButtonState(consoleBtn, Boolean(this.previewState.consoleOpen), {
        ariaLabel: formatPreviewConsoleAriaLabel({
          total: logs.length,
          errors: errorCount,
          warnings: warnCount
        })
      });
      consoleBtn.classList.toggle('has-errors', errorCount > 0);
      consoleBtn.classList.toggle('has-warnings', errorCount === 0 && warnCount > 0);
      consoleBtn.setAttribute('aria-expanded', this.previewState.consoleOpen ? 'true' : 'false');
      consoleBtn.setAttribute('aria-controls', 'cl-preview-console');
      consoleBtn.setAttribute(
        'aria-label',
        this._formatPreviewConsoleToggleLabel(logs.length, errorCount, warnCount)
      );
    }
    if (previewRoot) {
      previewRoot.classList.toggle('has-console-open', Boolean(this.previewState.consoleOpen));
    }
    if (consoleSplitter) {
      consoleSplitter.style.display = this.previewState.consoleOpen ? 'flex' : 'none';
    }
    if (consoleDrawer) {
      consoleDrawer.style.display = this.previewState.consoleOpen ? 'flex' : 'none';
      if (this.previewState.consoleOpen) {
        this._applyPreviewConsoleHeight(this.previewState.consoleHeight);
      } else {
        this._syncPreviewConsoleSplitterAria();
      }
    }
    const filterBtns = this.container.querySelectorAll('[data-cl-action="preview-console-filter"]');
    if (filterBtns && filterBtns.forEach) {
      const counts = { all: logs.length, info: infoCount, warn: warnCount, error: errorCount };
      filterBtns.forEach((btn) => {
        const lvl = btn.dataset && btn.dataset.level ? btn.dataset.level : 'all';
        const isActive = lvl === activeFilter;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        const countEl = btn.querySelector('.codelab-preview-console__filter-count');
        if (countEl) {
          countEl.textContent = String(counts[lvl] || 0);
        }
      });
    }
    if (clearOnReloadBtn) {
      const enabled = this.previewState.consoleClearOnReload !== false;
      clearOnReloadBtn.classList.toggle('active', enabled);
      clearOnReloadBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    }
    if (errorStrip) {
      const rtErr = this.previewState.runtimeError;
      if (rtErr && rtErr.message) {
        const loc = this._resolvePreviewSourceLocation(
          rtErr.file,
          rtErr.line,
          rtErr.col,
          rtErr.stack,
          { mapped: Boolean(rtErr.mapped) }
        );
        const locHtml = loc
          ? `<button type="button" class="codelab-preview-console__source-link" data-cl-action="preview-console-jump" data-file="${escapeHtml(loc.file)}" data-line="${loc.line}" data-col="${loc.col}">${escapeHtml(loc.file)}:${loc.line}</button>`
          : rtErr.file
            ? `<span class="codelab-preview-console__source-external">${escapeHtml(rtErr.file)}${rtErr.line ? `:${rtErr.line}` : ''}</span>`
            : '';
        errorStrip.innerHTML = `<span class="codelab-preview-console__error-strip-msg">\u2715 ${escapeHtml(rtErr.message)}</span>${locHtml}`;
        errorStrip.hidden = false;
        errorStrip.style.display = 'flex';
      } else {
        errorStrip.innerHTML = '';
        errorStrip.hidden = true;
        errorStrip.style.display = 'none';
      }
    }
    if (consoleBody) {
      const renderRowHtml = (entry) => {
        const kind = entry.kind || 'console';
        const level = entry.level || 'log';
        const rowKindClass =
          kind !== 'console' ? ` codelab-preview-console__row--${escapeHtml(kind)}` : '';
        const prefix =
          kind === 'repl-in'
            ? '<span class="codelab-preview-console__prefix codelab-preview-console__prefix--in" aria-hidden="true">&gt;</span>'
            : kind === 'repl-out'
              ? '<span class="codelab-preview-console__prefix codelab-preview-console__prefix--out" aria-hidden="true">&larr;</span>'
              : kind === 'repl-error'
                ? '<span class="codelab-preview-console__prefix codelab-preview-console__prefix--err" aria-hidden="true">\u2715</span>'
                : '';
        const loc =
          level === 'error'
            ? this._resolvePreviewSourceLocation(entry.file, entry.line, entry.col, entry.stack, {
                mapped: Boolean(entry.mapped)
              })
            : null;
        const sourceHtml = loc
          ? `<button type="button" class="codelab-preview-console__source-link" data-cl-action="preview-console-jump" data-file="${escapeHtml(loc.file)}" data-line="${loc.line}" data-col="${loc.col}">${escapeHtml(loc.file)}:${loc.line}</button>`
          : entry.file
            ? `<span class="codelab-preview-console__source-external">${escapeHtml(entry.file)}${entry.line ? `:${entry.line}` : ''}</span>`
            : '';
        return `<div class="codelab-preview-console__row codelab-preview-console__row--${escapeHtml(level)}${rowKindClass}"><span class="codelab-preview-console__time">${escapeHtml(entry.timestamp || '')}</span>${prefix}<span class="codelab-preview-console__text">${escapeHtml(entry.text || '')}</span>${sourceHtml}</div>`;
      };
      const logCtrl = this._getPreviewLogController(consoleBody);
      const filtered =
        logs.length === 0
          ? []
          : logs.filter((entry) =>
              this._matchesPreviewConsoleFilter(entry, activeFilter, searchLower)
            );
      const emptyHtml =
        logs.length === 0
          ? `<div class="codelab-preview-console__empty">No console output from preview frame yet.</div>`
          : `<div class="codelab-preview-console__empty">No matching console entries.</div>`;
      if (logCtrl && typeof logCtrl.sync === 'function') {
        logCtrl.sync(filtered, {
          getKey: (entry, idx) => {
            if (entry && typeof entry === 'object') {
              if (entry._seq === void 0) {
                entry._seq = ++this._previewConsoleEntrySeq;
              }
              return String(entry._seq);
            }
            return `${idx}:${String(entry)}`;
          },
          renderEntry: renderRowHtml,
          emptyState: emptyHtml,
          filterKey: `${activeFilter}|${searchLower}`
        });
      } else if (filtered.length === 0) {
        consoleBody.innerHTML = emptyHtml;
      } else {
        consoleBody.innerHTML = filtered.map(renderRowHtml).join('');
        consoleBody.scrollTop = consoleBody.scrollHeight;
      }
    }
  },
  _renderWebPreviewControls() {
    if (!this.container) return;
    const viewport = this.container.querySelector('#cl-preview-viewport');
    if (viewport) {
      viewport.className = `codelab-preview-viewport codelab-preview-viewport--${this.previewState.frameMode}`;
    }
    const portBadge = this.container.querySelector('#cl-preview-port-badge');
    if (portBadge) {
      if (this.previewState.port) {
        portBadge.textContent = `:${this.previewState.port}`;
        portBadge.hidden = false;
      } else {
        portBadge.textContent = '';
        portBadge.hidden = true;
      }
    }
    const modeBtns = this.container.querySelectorAll('[data-cl-action="preview-mode"]');
    for (const btn of modeBtns) {
      const isActive = btn.dataset && btn.dataset.mode === this.previewState.frameMode;
      syncToggleButtonState(btn, Boolean(isActive));
    }
    const isDesktop = this.previewState.frameMode === 'desktop';
    const widthInput = this.container.querySelector('#cl-preview-width-input');
    if (widthInput) {
      widthInput.value =
        !isDesktop && this.previewState.viewportWidth
          ? String(this.previewState.viewportWidth)
          : '';
    }
    const heightInput = this.container.querySelector('#cl-preview-height-input');
    if (heightInput) {
      heightInput.value =
        !isDesktop && this.previewState.viewportHeight
          ? String(this.previewState.viewportHeight)
          : '';
    }
    const rotateBtn = this.container.querySelector('[data-cl-action="preview-rotate"]');
    if (rotateBtn) {
      rotateBtn.disabled = isDesktop;
      const isLandscape = !isDesktop && this.previewState.orientation === 'landscape';
      syncToggleButtonState(rotateBtn, isLandscape);
    }
    const zoomSelect = this.container.querySelector('#cl-preview-zoom-select');
    if (zoomSelect) {
      zoomSelect.value = String(this.previewState.zoomMode || 'auto');
    }
    this._updatePreviewViewportScale();
    const backBtn = this.container.querySelector('[data-cl-action="preview-back"]');
    if (backBtn) backBtn.disabled = this.previewHistoryIdx <= 0;
    const fwdBtn = this.container.querySelector('[data-cl-action="preview-forward"]');
    if (fwdBtn) fwdBtn.disabled = this.previewHistoryIdx >= this.previewHistory.length - 1;
    this._updatePreviewConsoleUI();
    this._updatePreviewAutoReloadUI();
    this._updatePreviewPopoutUI();
  },
  _popoutPreview() {
    if (!this._previewSwReady) {
      const msg =
        'Standalone Pop Out requires the preview service worker (preview-sw.js), which is not active in this context.';
      this._updatePreviewPopoutUI();
      if (typeof this._showToast === 'function') {
        this._showToast(msg, 'info');
      }
      return null;
    }
    const url = this._previewUrl();
    let popout = this._previewFrameUrl(this.previewState.port || 3e3, '/');
    try {
      const u = new URL(url);
      popout = this._previewFrameUrl(u.port, `${u.pathname}${u.search || ''}`);
    } catch (err) {
      this.logger.debug('Failed to parse popout preview URL.', err);
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      try {
        window.open(popout, '_blank', 'noopener');
      } catch (err) {
        this.logger.warn('window.open failed for preview popout.', err);
      }
    }
    return popout;
  },
  _renderWebPreview(bodyEl) {
    if (!bodyEl) return;
    this._installPreviewViolationListener();
    this._warnPreviewIsolation();
    const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
    const splitBar = this.container ? this.container.querySelector('#cl-splitter-preview') : null;
    const ws = this.container ? this.container.querySelector('.codelab-workspace') : null;
    let targetHost = bodyEl;
    if (this.previewState.dockMode === 'split' && splitHost) {
      if (ws) ws.classList.add('has-preview-split');
      if (splitBar) splitBar.style.display = 'block';
      splitHost.style.display = 'flex';
      this._syncSplitterAria();
      if (bodyEl !== splitHost) {
        bodyEl.innerHTML = `
            <div class="codelab-preview-split-notice">
              <span>Web Preview is docked to the right split pane.</span>
              <button type="button" class="codelab-btn codelab-btn--sm" data-cl-action="preview-dock-toggle">Dock to Bottom Drawer</button>
            </div>
          `;
      }
      targetHost = splitHost;
    } else {
      if (ws) ws.classList.remove('has-preview-split');
      if (splitBar) splitBar.style.display = 'none';
      if (splitHost && bodyEl !== splitHost) {
        splitHost.style.display = 'none';
        splitHost.innerHTML = '';
      }
    }
    const servers =
      this.portTable && typeof this.portTable.listServers === 'function'
        ? this.portTable.listServers()
        : [];
    if (!this.previewState.port) {
      this.previewState.port = servers.length ? Number(servers[0].port) : null;
    }
    this.previewState.url = this._previewUrl();
    const portOptionsKey = servers.length
      ? servers.map((s) => `${s.port}:${s.name || 'server'}`).join('|')
      : `default:${this.previewState.port || 3e3}`;
    const portOptions = servers.length
      ? servers
          .map(
            (s) =>
              `<option value="${s.port}" ${Number(s.port) === Number(this.previewState.port) ? 'selected' : ''}>Port ${s.port} \xB7 ${escapeHtml(s.name || 'server')}</option>`
          )
          .join('')
      : `<option value="${this.previewState.port || 3e3}">Port ${this.previewState.port || 3e3}</option>`;
    const nextTarget = `${this.previewState.port || ''}|${this.previewState.path || '/'}`;
    const renderKey = `${this.previewState.dockMode}|${servers.length > 0 ? 1 : 0}`;
    if (
      targetHost.querySelector &&
      targetHost.querySelector('.codelab-preview') &&
      this._previewRenderKey === renderKey
    ) {
      const targetChanged = this._previewLoadedTarget !== nextTarget;
      const urlInput = targetHost.querySelector('#cl-preview-url-input');
      const doc =
        (this.container && this.container.ownerDocument) ||
        (typeof document !== 'undefined' ? document : null);
      if (urlInput && (targetChanged || !doc || doc.activeElement !== urlInput)) {
        urlInput.value = this.previewState.url;
      }
      const portSelect = targetHost.querySelector('#cl-preview-port-select');
      if (portSelect) {
        if (this._previewPortOptionsKey !== portOptionsKey) {
          portSelect.innerHTML = portOptions;
          this._previewPortOptionsKey = portOptionsKey;
        }
        portSelect.value = String(this.previewState.port || 3e3);
      }
      this._renderWebPreviewControls();
      this._updatePreviewCspStatus();
      if (targetChanged) {
        this._previewLoadedTarget = nextTarget;
        this._loadPreviewFrame();
      }
      return;
    }
    const focusGuard = !this._previewDockFocusManaging ? this._getPreviewFocusGuard() : null;
    const focusToken = focusGuard ? focusGuard.capture(targetHost) : null;
    this._previewRenderKey = renderKey;
    this._previewPortOptionsKey = portOptionsKey;
    this._previewLoadedTarget = nextTarget;
    const cspMode = (this.previewCsp && this.previewCsp.mode) || 'balanced';
    const cspHosts = this._previewNetworkHosts();
    const cspBadge =
      cspMode === 'strict'
        ? 'CSP: strict'
        : !cspHosts.length
          ? 'CSP: custom'
          : `CSP: ${cspHosts.join(', ')}`;
    const cspBadgeTitle =
      cspMode === 'strict'
        ? 'Strict Content-Security-Policy: previews cannot reach any remote host.'
        : `Previews may load scripts, fonts and data from: ${cspHosts.join(', ') || 'no remote hosts'}. Use previewCsp: 'strict' to block remote hosts.`;
    const logs = Array.isArray(this.previewState.consoleLogs) ? this.previewState.consoleLogs : [];
    const logsCount = logs.length;
    let initialErrorCount = 0;
    let initialWarnCount = 0;
    for (const entry of logs) {
      if (entry && entry.level === 'error') initialErrorCount += 1;
      else if (entry && entry.level === 'warn') initialWarnCount += 1;
    }
    const consoleToggleAriaLabel = formatPreviewConsoleAriaLabel({
      total: logsCount,
      errors: initialErrorCount,
      warnings: initialWarnCount
    });
    const isSplit = this.previewState.dockMode === 'split';
    const autoReloadEnabled = this._isPreviewAutoReloadEnabled();
    const isStale = Boolean(this.previewState.stale);
    const swReady = Boolean(this._previewSwReady);
    const moreOpen = Boolean(this._previewMoreOpen);
    const activePort = this.previewState.port;
    const popoutTitle = swReady
      ? 'Open in a new browser tab'
      : 'Pop Out unavailable: requires the preview service worker (preview-sw.js) to serve /__preview/ URLs.';
    const maximizeLabel = this.previewState.maximized ? 'Restore Preview' : 'Maximize Preview';
    targetHost.innerHTML = `
        <div class="codelab-preview ${this.previewState.maximized ? 'is-maximized' : ''} ${this.previewState.consoleOpen ? 'has-console-open' : ''}">
          <div class="codelab-preview-chrome">
            <div class="codelab-preview-nav">
              ${renderIconButton({
                variant: 'preview',
                action: 'preview-back',
                ariaLabel: 'Back',
                title: 'Back',
                disabled: this.previewHistoryIdx <= 0,
                iconHtml: CL_ICONS.arrowLeft || '\u2190'
              })}
              ${renderIconButton({
                variant: 'preview',
                action: 'preview-forward',
                ariaLabel: 'Forward',
                title: 'Forward',
                disabled: this.previewHistoryIdx >= this.previewHistory.length - 1,
                iconHtml: CL_ICONS.arrowRight || '\u2192'
              })}
              ${renderIconButton({
                variant: 'preview',
                className: `codelab-preview-reload-btn ${isStale ? 'has-pending-changes' : ''}`,
                action: 'preview-reload',
                ariaLabel: isStale ? 'Reload preview, pending changes' : 'Reload preview',
                title: isStale ? 'Reload preview (pending changes)' : 'Reload',
                iconHtml: CL_ICONS.refresh || '\u27F3',
                suffixHtml: `<span class="codelab-preview-reload-badge" id="cl-preview-reload-badge" aria-hidden="true" ${isStale ? '' : 'hidden'}></span>`
              })}
            </div>
            <div class="codelab-preview-url-wrap">
              <input type="text" class="codelab-preview-url-input" id="cl-preview-url-input" value="${escapeHtml(this.previewState.url)}" placeholder="127.0.0.1:3000/ or https://example.com" aria-label="Preview URL" title="Localhost/virtual ports load in-frame; public URLs open in a new tab" />
              <span class="codelab-preview-port-badge" id="cl-preview-port-badge" title="Active preview port" ${activePort ? '' : 'hidden'}>${activePort ? `:${activePort}` : ''}</span>
            </div>
            <span class="codelab-preview-csp codelab-preview-csp--blocked" id="cl-preview-csp-status" role="status" hidden></span>
            ${renderToggleButton({
              variant: 'preview',
              id: 'cl-preview-console-toggle',
              action: 'preview-console-toggle',
              pressed: Boolean(this.previewState.consoleOpen),
              ariaLabel: consoleToggleAriaLabel,
              ariaExpanded: Boolean(this.previewState.consoleOpen),
              ariaControls: 'cl-preview-console',
              title: 'Toggle Preview Console',
              contentHtml: `${CL_ICONS.terminal || '&gt;_'} <span class="codelab-preview-console-pill" id="cl-preview-console-pill" aria-hidden="true">${logsCount}</span>`
            })}
            <div class="codelab-preview-more" id="cl-preview-more">
              ${renderIconButton({
                variant: 'preview',
                className: 'codelab-preview-more__btn',
                id: 'cl-preview-more-btn',
                action: 'preview-more-toggle',
                ariaHaspopup: 'dialog',
                ariaExpanded: moreOpen,
                ariaControls: 'cl-preview-more-popover',
                title: 'Preview settings & more actions',
                ariaLabel: 'More preview options',
                iconHtml: CL_ICONS.moreVertical || CL_ICONS.more || '\u22EE'
              })}
              <div class="codelab-toolbar-overflow__menu codelab-preview-more__popover ${moreOpen ? 'open' : ''}" id="cl-preview-more-popover" role="dialog" aria-label="Preview settings" ${moreOpen ? '' : 'hidden'}>
                <div class="codelab-toolbar-overflow__section">
                  <label class="codelab-toolbar-overflow__heading" for="cl-preview-port-select">Port</label>
                  <select class="codelab-preview-port-select" id="cl-preview-port-select" data-cl-action="preview-port-change" aria-label="Preview port">${portOptions}</select>
                </div>
                <div class="codelab-toolbar-overflow__section">
                  <div class="codelab-toolbar-overflow__heading">Viewport</div>
                  <div class="codelab-preview-modes" role="group" aria-label="Preview viewport preset">
                    ${[
                      ['desktop', 'Desktop', CL_ICONS.monitor],
                      ['tablet', 'Tablet', CL_ICONS.tablet],
                      ['mobile', 'Mobile', CL_ICONS.smartphone]
                    ]
                      .map(([m, lbl, ic]) =>
                        renderToggleButton({
                          variant: 'custom',
                          className: 'codelab-toolbar-overflow__pill',
                          action: 'preview-mode',
                          dataset: { mode: m },
                          pressed: this.previewState.frameMode === m,
                          title: lbl,
                          ariaLabel: lbl,
                          iconHtml: ic,
                          label: lbl
                        })
                      )
                      .join('')}
                  </div>
                  <div class="codelab-preview-viewport-controls">
                    <input type="number" class="codelab-preview-dim-input" id="cl-preview-width-input" data-cl-action="preview-width-change" min="240" max="2560" step="1" value="${this.previewState.frameMode !== 'desktop' && this.previewState.viewportWidth ? this.previewState.viewportWidth : ''}" placeholder="W" aria-label="Viewport width (px)" title="Viewport width (240\u20132560px)" />
                    <span class="codelab-preview-dim-sep" aria-hidden="true">\xD7</span>
                    <input type="number" class="codelab-preview-dim-input" id="cl-preview-height-input" data-cl-action="preview-height-change" min="240" max="2560" step="1" value="${this.previewState.frameMode !== 'desktop' && this.previewState.viewportHeight ? this.previewState.viewportHeight : ''}" placeholder="H" aria-label="Viewport height (px)" title="Viewport height (240\u20132560px)" />
                    ${renderToggleButton({
                      variant: 'preview',
                      action: 'preview-rotate',
                      pressed:
                        this.previewState.frameMode !== 'desktop' &&
                        this.previewState.orientation === 'landscape',
                      ariaLabel: 'Rotate viewport',
                      title: 'Rotate viewport',
                      disabled: this.previewState.frameMode === 'desktop',
                      iconHtml: CL_ICONS.rotate || '\u21BB'
                    })}
                    <select class="codelab-preview-zoom-select" id="cl-preview-zoom-select" data-cl-action="preview-zoom-change" aria-label="Viewport zoom" title="Viewport zoom">
                      <option value="auto" ${this.previewState.zoomMode === 'auto' ? 'selected' : ''}>Auto</option>
                      <option value="0.5" ${Number(this.previewState.zoomMode) === 0.5 ? 'selected' : ''}>50%</option>
                      <option value="0.75" ${Number(this.previewState.zoomMode) === 0.75 ? 'selected' : ''}>75%</option>
                      <option value="1" ${Number(this.previewState.zoomMode) === 1 ? 'selected' : ''}>100%</option>
                      <option value="1.25" ${Number(this.previewState.zoomMode) === 1.25 ? 'selected' : ''}>125%</option>
                    </select>
                  </div>
                </div>
                <div class="codelab-toolbar-overflow__divider"></div>
                <div class="codelab-toolbar-overflow__actions">
                  ${renderToggleButton({
                    variant: 'custom',
                    className: 'codelab-toolbar-overflow__item',
                    action: 'preview-auto-reload-toggle',
                    pressed: autoReloadEnabled,
                    title: autoReloadEnabled
                      ? 'Auto-Reload is ON \u2014 click to pause live reloads while editing'
                      : 'Auto-Reload is paused \u2014 click to resume live reloads',
                    contentHtml: `<span class="codelab-preview-auto-dot" aria-hidden="true"></span><span class="codelab-toolbar-overflow__label codelab-preview-auto-label">${autoReloadEnabled ? 'Auto-Reload' : 'Auto-Reload: Off'}</span>`
                  })}
                  ${renderToggleButton({
                    variant: 'custom',
                    className: 'codelab-toolbar-overflow__item',
                    action: 'preview-dock-toggle',
                    pressed: isSplit,
                    title: isSplit
                      ? 'Dock Preview to Bottom Drawer'
                      : 'Dock Preview to Right Split Pane',
                    contentHtml: `<span class="codelab-toolbar-overflow__icon">${CL_ICONS.layout || '\u25EB'}</span><span class="codelab-toolbar-overflow__label">${isSplit ? 'Dock Bottom' : 'Dock Right'}</span>`
                  })}
                  ${renderToggleButton({
                    variant: 'custom',
                    className: 'codelab-toolbar-overflow__item',
                    action: 'preview-maximize',
                    pressed: Boolean(this.previewState.maximized),
                    ariaLabel: maximizeLabel,
                    title: 'Maximize / Restore Preview',
                    contentHtml: `<span class="codelab-toolbar-overflow__icon">${CL_ICONS.maximize || '\u26F6'}</span><span class="codelab-toolbar-overflow__label">${maximizeLabel}</span>`
                  })}
                  <button type="button" class="codelab-toolbar-overflow__item" data-cl-action="preview-popout" title="${escapeHtml(popoutTitle)}" ${swReady ? '' : 'disabled aria-disabled="true"'}>
                    <span class="codelab-toolbar-overflow__icon">${CL_ICONS.externalLink || '\u2197'}</span>
                    <span class="codelab-toolbar-overflow__label">Pop Out</span>
                  </button>
                </div>
                <div class="codelab-toolbar-overflow__divider"></div>
                <div class="codelab-toolbar-overflow__section">
                  <div class="codelab-toolbar-overflow__heading">Content Security Policy</div>
                  <div class="codelab-preview-csp codelab-preview-more__csp" id="cl-preview-csp-badge" title="${escapeHtml(cspBadgeTitle)}">${escapeHtml(cspBadge)}</div>
                  <div class="codelab-preview-more__csp-desc">${escapeHtml(cspBadgeTitle)}</div>
                </div>
              </div>
            </div>
          </div>
          <span class="codelab-sr-only" id="cl-preview-status-live" role="status" aria-live="polite" aria-atomic="true"></span>
          <div class="codelab-preview-viewport codelab-preview-viewport--${this.previewState.frameMode}" id="cl-preview-viewport">
            <div class="codelab-preview-stage" id="cl-preview-stage">
              <iframe class="codelab-preview-iframe" id="cl-preview-iframe" sandbox="allow-scripts allow-forms allow-modals" allow="camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'" referrerpolicy="no-referrer-when-downgrade" title="Web Preview"></iframe>
            </div>
          </div>
          <div class="codelab-splitter-preview-console" id="cl-splitter-preview-console" role="separator" tabindex="${this.previewState.consoleOpen ? '0' : '-1'}" aria-orientation="horizontal" aria-label="Resize preview console" aria-controls="cl-preview-console" aria-valuemin="120" aria-valuemax="320" aria-valuenow="200" aria-valuetext="200px" title="Drag or use arrow keys to resize preview console (double-click or Enter to reset)" style="display:${this.previewState.consoleOpen ? 'flex' : 'none'}">
            <span class="codelab-splitter-preview-console__grip" aria-hidden="true"></span>
          </div>
          <div class="codelab-preview-console" id="cl-preview-console" style="display:${this.previewState.consoleOpen ? 'flex' : 'none'}">
            <div class="codelab-preview-console__bar">
              <div class="codelab-preview-console__bar-left">
                <span class="codelab-preview-console__title">Console</span>
                <div class="codelab-preview-console__filters" role="group" aria-label="Filter console by severity">
                  ${[
                    ['all', 'All', logsCount],
                    ['info', 'Info', 0],
                    ['warn', 'Warn', 0],
                    ['error', 'Error', 0]
                  ]
                    .map(([lvl, lbl, cnt]) => {
                      const act = (this.previewState.consoleFilter || 'all') === lvl;
                      return `<button type="button" class="codelab-preview-console__filter-btn ${act ? 'active' : ''}" data-cl-action="preview-console-filter" data-level="${lvl}" aria-pressed="${act}">${lbl} <span class="codelab-preview-console__filter-count">${cnt}</span></button>`;
                    })
                    .join('')}
                </div>
              </div>
              <div class="codelab-preview-console__bar-right">
                <input type="search" class="codelab-preview-console__search" id="cl-preview-console-search" value="${escapeHtml(this.previewState.consoleSearch || '')}" placeholder="Filter logs..." aria-label="Filter console logs" />
                <button type="button" class="codelab-preview-btn codelab-preview-console__toggle ${this.previewState.consoleClearOnReload !== false ? 'active' : ''}" id="cl-preview-console-clear-reload" data-cl-action="preview-console-clear-on-reload-toggle" aria-pressed="${this.previewState.consoleClearOnReload !== false ? 'true' : 'false'}" title="Clear console logs and errors when preview reloads" aria-label="Clear console on reload">${CL_ICONS.refresh}</button>
                <button type="button" class="codelab-preview-btn" data-cl-action="preview-console-clear" title="Clear console" aria-label="Clear console">${CL_ICONS.ban}</button>
                <button type="button" class="codelab-preview-btn" data-cl-action="preview-console-toggle" title="Close console" aria-label="Close console">${CL_ICONS.close}</button>
              </div>
            </div>
            <div class="codelab-preview-console__error-strip" id="cl-preview-console-error-strip" hidden style="display:none"></div>
            <div class="codelab-preview-console__body" id="cl-preview-console-body" role="log" aria-live="polite" aria-relevant="additions text" aria-label="Preview console output"></div>
            <div class="codelab-preview-console__repl">
              <span class="codelab-preview-console__repl-prompt" aria-hidden="true">&gt;</span>
              <input type="text" class="codelab-preview-console__repl-input" id="cl-preview-console-repl" placeholder="Evaluate JS in preview (Enter to run, \u2191/\u2193 history)..." aria-label="Preview JavaScript REPL" autocomplete="off" spellcheck="false" />
            </div>
          </div>
          ${
            servers.length
              ? `<div class="codelab-preview-hint" id="cl-preview-hint">${swReady ? 'Serving from the in-browser virtual runtime. Use Pop Out for a standalone tab.' : 'Serving from the in-browser virtual runtime. Pop Out is disabled because the preview service worker is not active.'}</div>`
              : `<div class="codelab-preview-empty">
                 <div class="codelab-preview-empty__icon">${CL_ICONS.globe || '\u{1F310}'}</div>
                 <div class="codelab-preview-empty__title">No server running</div>
                 <div class="codelab-preview-empty__text">Start the built-in preview server to render your <code>index.html</code>. TypeScript, TSX and JSX are transpiled for the browser automatically &mdash; no bundler required.</div>
                 <button type="button" class="codelab-btn codelab-btn--primary codelab-btn--sm" data-cl-action="preview-app">${CL_ICONS.play || '\u25B6'} <span>Run &amp; Preview</span></button>
                 <div class="codelab-preview-empty__hint">or run <code>serve</code> in the terminal</div>
               </div>`
          }
        </div>
      `;
    this._observePreviewViewport(
      this.container ? this.container.querySelector('#cl-preview-viewport') : null
    );
    this._getPreviewLogController(
      this.container ? this.container.querySelector('#cl-preview-console-body') : null
    );
    this._renderWebPreviewControls();
    this._bindPreviewConsoleSplitter();
    this._updatePreviewCspStatus();
    this._loadPreviewFrame();
    if (focusGuard && focusToken) {
      focusGuard.restore(targetHost, focusToken);
    }
  },
  _loadPreviewFrame() {
    this._previewLoadPromise = this._performPreviewLoad();
    return this._previewLoadPromise;
  },
  _performPreviewLoad() {
    const iframe = this.container.querySelector('#cl-preview-iframe');
    if (!iframe) return Promise.resolve();
    const port = this.previewState.port;
    if (!port) {
      this.previewState.error = 'No port selected';
      return Promise.resolve();
    }
    this._syncFilesToShellVfs();
    this._cancelPendingPreviewEvals();
    this._cancelPendingPreviewCssUpdates();
    if (this.previewState.consoleClearOnReload !== false) {
      this.previewState.consoleLogs = [];
      this.previewState.runtimeError = null;
      this._updatePreviewConsoleUI();
    }
    const fullUrl = this._previewUrl();
    this.previewState.loading = true;
    this.previewState.error = null;
    this.previewState.stale = false;
    this._updatePreviewAutoReloadUI();
    if (this.options && this.options.useServiceWorkerForIframe === true && this._previewSwReady) {
      try {
        const u = new URL(fullUrl);
        if (typeof iframe.removeAttribute === 'function') iframe.removeAttribute('srcdoc');
        iframe.setAttribute('src', this._previewFrameUrl(u.port, u.pathname + (u.search || '')));
        this.previewState.loading = false;
        return Promise.resolve();
      } catch (err) {
        this.logger.warn('Failed to set Service Worker preview URL; falling back to srcdoc.', err);
      }
    }
    return this._dispatchPreviewRequest({ port, url: fullUrl, method: 'GET' })
      .then((res) => {
        const headers = (res && res.headers) || {};
        let contentType = '';
        if (typeof headers.get === 'function') {
          contentType = headers.get('content-type') || '';
        } else {
          for (const key of Object.keys(headers)) {
            if (key.toLowerCase() === 'content-type') {
              contentType = String(headers[key] || '');
              break;
            }
          }
        }
        const mimeType = contentType.split(';')[0].trim().toLowerCase();
        const isHtmlLike = mimeType === 'text/html' || mimeType === 'application/xhtml+xml';
        const isTextLike =
          !mimeType ||
          mimeType.startsWith('text/') ||
          mimeType === 'application/javascript' ||
          mimeType === 'application/ecmascript' ||
          mimeType === 'application/json' ||
          mimeType === 'application/xml' ||
          mimeType === 'application/xhtml+xml' ||
          mimeType === 'image/svg+xml' ||
          mimeType.endsWith('+json') ||
          mimeType.endsWith('+xml');
        const rawBody = res ? res.body : null;
        let body = '';
        if (
          rawBody instanceof ArrayBuffer ||
          ArrayBuffer.isView(rawBody) ||
          Object.prototype.toString.call(rawBody) === '[object ArrayBuffer]'
        ) {
          if (isTextLike) {
            body = new TextDecoder('utf-8').decode(rawBody);
          } else {
            const byteLen = rawBody.byteLength || 0;
            body = `Binary asset (${mimeType}, ${byteLen} bytes)`;
          }
        } else if (rawBody != null) {
          body = String(rawBody);
        }
        if (!isHtmlLike) {
          body = `<!doctype html><html><head><meta charset="utf-8"></head><body><pre style="margin:0;padding:12px;white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,monospace">${escapeHtml(body)}</pre></body></html>`;
        }
        body = this._injectPreviewCsp(body, port);
        this.previewState.srcdoc = body;
        this.previewState.loading = false;
        if (typeof iframe.removeAttribute === 'function') iframe.removeAttribute('src');
        iframe.setAttribute('srcdoc', body);
        return res;
      })
      .catch((err) => {
        this.previewState.loading = false;
        this.previewState.error = String((err && err.message) || err);
        const msg = `<body style="font-family:system-ui;padding:24px;color:#888"><h2>Preview unavailable</h2><p>${escapeHtml(this.previewState.error)}</p></body>`;
        iframe.setAttribute('srcdoc', this._injectPreviewCsp(msg, port));
      });
  },
  toggleWebPreview() {
    const ws = this.container ? this.container.querySelector('.codelab-workspace') : null;
    const splitHost = this.container ? this.container.querySelector('#cl-preview-split') : null;
    const splitBar = this.container ? this.container.querySelector('#cl-splitter-preview') : null;
    const isSplitOpen = Boolean(
      (ws && ws.classList && ws.classList.contains('has-preview-split')) ||
      (splitHost &&
        splitHost.style &&
        splitHost.style.display === 'flex' &&
        splitHost.querySelector &&
        splitHost.querySelector('.codelab-preview'))
    );
    if (isSplitOpen) {
      if (ws) ws.classList.remove('has-preview-split');
      if (splitBar) splitBar.style.display = 'none';
      if (splitHost) {
        splitHost.style.display = 'none';
        splitHost.innerHTML = '';
      }
      this._previewRenderKey = null;
      if (this.drawerTab === 'preview') {
        this.switchDrawerTab('terminal');
      }
      if (this.editor && typeof this.editor.layout === 'function') {
        setTimeout(() => {
          if (this.editor && typeof this.editor.layout === 'function') this.editor.layout();
        }, 30);
      }
      return;
    }
    if (this.drawerTab === 'preview') {
      this.switchDrawerTab('terminal');
      return;
    }
    const existingPort =
      (this.previewState && this.previewState.port) || this._firstListeningPort();
    if (existingPort) {
      this._openWebPreview(existingPort);
    } else if (this._hasWebContent()) {
      this.previewApp();
    } else {
      this._openWebPreview(3e3);
    }
  },
  openPortsPanel() {
    const slot = this.container ? this.container.querySelector('#cl-modal-slot') : null;
    if (slot && slot.innerHTML) slot.innerHTML = '';
    this.setPanelVisible(true, { skipRender: true });
    this.switchDrawerTab('ports', { ensureVisible: true });
  },
  _getPreviewFocusGuard() {
    if (!this._previewFocusGuard) {
      const mod = getModular();
      if (mod && typeof mod.PanelFocusGuard === 'function') {
        this._previewFocusGuard = new mod.PanelFocusGuard();
      }
    }
    return this._previewFocusGuard;
  },
  _getPreviewLogController(consoleBody) {
    const mod = getModular();
    if (!this._previewLogController && mod && typeof mod.LiveLogController === 'function') {
      this._previewLogController = new mod.LiveLogController(consoleBody, {
        ariaLabel: 'Preview console output',
        autoScroll: true
      });
    } else if (this._previewLogController && consoleBody) {
      this._previewLogController.attach(consoleBody);
    }
    return this._previewLogController;
  },
  _formatPreviewConsoleToggleLabel(totalCount, errorCount, warnCount) {
    return formatPreviewConsoleAriaLabel({
      total: Number(totalCount) || 0,
      errors: Number(errorCount) || 0,
      warnings: Number(warnCount) || 0
    });
  },
  _getPreviewSourceMap(filePath) {
    if (!filePath || typeof filePath !== 'string') return null;
    const canonKey = `codelab://workspace/${filePath.replace(/^\/+/, '')}`;
    const srcdoc = this.previewState && this.previewState.srcdoc;
    if (typeof srcdoc === 'string' && srcdoc) {
      if (this._cachedPreviewSrcdoc !== srcdoc) {
        this._cachedPreviewSrcdoc = srcdoc;
        this._cachedPreviewSourceMaps = null;
        const m =
          /<script\b[^>]*\bid=["']codelab-preview-sourcemaps["'][^>]*>([\s\S]*?)<\/script>/i.exec(
            srcdoc
          );
        if (m && m[1]) {
          try {
            const parsed = JSON.parse(m[1]);
            if (parsed && typeof parsed === 'object') {
              this._cachedPreviewSourceMaps = parsed;
            }
          } catch (err) {
            void err;
          }
        }
      }
      if (
        this._cachedPreviewSourceMaps &&
        Object.hasOwn(this._cachedPreviewSourceMaps, canonKey) &&
        this._cachedPreviewSourceMaps[canonKey] &&
        this._cachedPreviewSourceMaps[canonKey].map
      ) {
        return this._cachedPreviewSourceMaps[canonKey].map;
      }
    }
    const content =
      this.files && typeof this.files[filePath] === 'string' ? this.files[filePath] : null;
    if (content === null) return null;
    if (!this._fallbackSourceMapCache) this._fallbackSourceMapCache = /* @__PURE__ */ new Map();
    const cached = this._fallbackSourceMapCache.get(filePath);
    if (cached && cached.content === content) return cached.map;
    try {
      const transpileFn =
        root && root.CodeLabRuntime && typeof root.CodeLabRuntime.transpileForBrowser === 'function'
          ? root.CodeLabRuntime.transpileForBrowser
          : null;
      if (transpileFn) {
        const res = transpileFn(content, filePath, { keepEsm: true, sourceMap: true });
        const map = res && typeof res === 'object' && res.map ? res.map : null;
        this._fallbackSourceMapCache.set(filePath, { content, map });
        return map;
      }
    } catch (err) {
      void err;
    }
    return null;
  },
  _decodePreviewSourceMapPosition(filePath, genLine1, genCol1) {
    try {
      const map = this._getPreviewSourceMap(filePath);
      if (!map || typeof map.mappings !== 'string' || !genLine1 || genLine1 < 1) return null;
      const lines = map.mappings.split(';');
      const targetLine = genLine1 - 1;
      if (targetLine >= lines.length) return null;
      const targetCol = Math.max(0, (genCol1 || 1) - 1);
      const vlqChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      let origLine = 0;
      let origCol = 0;
      for (let ln = 0; ln <= targetLine; ln++) {
        const segStr = lines[ln];
        if (!segStr) continue;
        let genCol = 0;
        let best = null;
        let first = null;
        let pos = 0;
        while (pos < segStr.length) {
          if (segStr[pos] === ',') {
            pos++;
            continue;
          }
          const fields = [];
          while (pos < segStr.length && segStr[pos] !== ',') {
            let res = 0;
            let shift = 0;
            let cont = true;
            while (cont && pos < segStr.length) {
              const digit = vlqChars.indexOf(segStr[pos++]);
              if (digit === -1) return null;
              cont = (digit & 32) !== 0;
              res += (digit & 31) << shift;
              shift += 5;
            }
            const neg = (res & 1) === 1;
            const val = res >> 1;
            fields.push(neg ? -val : val);
          }
          if (fields.length >= 4) {
            genCol += fields[0];
            origLine += fields[2];
            origCol += fields[3];
            if (ln === targetLine) {
              const cand = { line: origLine + 1, origCol, genCol };
              if (!first) first = cand;
              if (genCol <= targetCol) best = cand;
            }
          }
        }
        if (ln === targetLine) {
          const chosen = best || first;
          if (!chosen) return null;
          const colShift = best ? Math.max(0, targetCol - best.genCol) : 0;
          return { line: chosen.line, col: Math.max(1, chosen.origCol + colShift + 1) };
        }
      }
    } catch (err) {
      void err;
    }
    return null;
  },
  _normalizePreviewCssPath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '';
    return rawPath
      .trim()
      .replace(/\\/g, '/')
      .split(/[?#]/)[0]
      .replace(/^(?:\.\/)+/, '')
      .replace(/^\/+/, '');
  },
  _cssContainsImportDirective(cssText) {
    if (!cssText || typeof cssText !== 'string') return false;
    const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
    return /@import\b/i.test(stripped);
  },
  _isPreviewSrcdocMode(iframe) {
    if (this.options && this.options.useServiceWorkerForIframe === true && this._previewSwReady) {
      return false;
    }
    if (!iframe || typeof iframe.getAttribute !== 'function') return false;
    const srcdoc = iframe.getAttribute('srcdoc');
    const src = iframe.getAttribute('src');
    return Boolean(srcdoc) && !src;
  },
  _canHotSwapPreviewCss(filename, cssText) {
    if (this.options && this.options.useServiceWorkerForIframe === true && this._previewSwReady) {
      return false;
    }
    const normPath = this._normalizePreviewCssPath(filename);
    if (!normPath || !/\.css$/i.test(normPath)) return false;
    if (this._cssContainsImportDirective(String(cssText ?? ''))) return false;
    return true;
  },
  _cancelPendingPreviewCssUpdates() {
    if (!this._pendingPreviewCssUpdates || this._pendingPreviewCssUpdates.size === 0) return;
    for (const pending of this._pendingPreviewCssUpdates.values()) {
      if (pending && pending.timer) clearTimeout(pending.timer);
    }
    this._pendingPreviewCssUpdates.clear();
  },
  _hotSwapPreviewCss(rawPath, cssText) {
    const normPath = this._normalizePreviewCssPath(rawPath);
    const css = String(cssText ?? '');
    if (!this._canHotSwapPreviewCss(normPath, css)) {
      this._previewReload();
      return null;
    }
    const iframe = this.container ? this.container.querySelector('#cl-preview-iframe') : null;
    if (
      !iframe ||
      !this._isPreviewSrcdocMode(iframe) ||
      !iframe.contentWindow ||
      typeof iframe.contentWindow.postMessage !== 'function'
    ) {
      this._previewReload();
      return null;
    }
    if (this.shell && this.shell.vfs && typeof this.shell.vfs.writeFileSync === 'function') {
      try {
        const parts = normPath.split('/');
        if (parts.length > 1 && typeof this.shell.vfs.mkdirSync === 'function') {
          this.shell.vfs.mkdirSync('/workspace/' + parts.slice(0, -1).join('/'), {
            recursive: true
          });
        }
        this.shell.vfs.writeFileSync('/workspace/' + normPath, css);
      } catch (err) {
        this.logger.debug(`Could not sync "${normPath}" to shell VFS for CSS hot-swap.`, err);
      }
    }
    if (!this._pendingPreviewCssUpdates) this._pendingPreviewCssUpdates = /* @__PURE__ */ new Map();
    for (const [oldReqId, oldPending] of this._pendingPreviewCssUpdates.entries()) {
      if (oldPending && oldPending.path === normPath) {
        if (oldPending.timer) clearTimeout(oldPending.timer);
        this._pendingPreviewCssUpdates.delete(oldReqId);
      }
    }
    const reqId = `cl_css_${++this._previewCssUpdateSeq}_${Date.now()}`;
    const timeoutMs =
      Number(this._previewCssUpdateTimeoutMs) > 0 ? Number(this._previewCssUpdateTimeoutMs) : 500;
    const timer = setTimeout(() => {
      if (!this._pendingPreviewCssUpdates || !this._pendingPreviewCssUpdates.has(reqId)) return;
      this._pendingPreviewCssUpdates.delete(reqId);
      if (!this._destroyed) {
        this._previewReload();
      }
    }, timeoutMs);
    this._pendingPreviewCssUpdates.set(reqId, { timer, path: normPath });
    try {
      iframe.contentWindow.postMessage(
        {
          type: 'codelab:preview-css-update',
          reqId,
          path: normPath,
          css
        },
        '*'
      );
    } catch (err) {
      clearTimeout(timer);
      this._pendingPreviewCssUpdates.delete(reqId);
      this.logger.debug('CSS hot-swap postMessage failed; falling back to preview reload.', err);
      this._previewReload();
      return null;
    }
    return reqId;
  }
};
export { WEB_PREVIEW_METHODS };
