'use strict';

// 离线自测台（不依赖 Electron）：Node 起 HTTP + SSE 服务承载 ui/ 静态文件与 mock 后端，
// 再用本机 Chrome 无头模式（CDP over WebSocket）驱动界面、抓图、收集报错。
// 用法：node test/web-harness.js [--keep]
// 产物：data/e2e-web/shots/*.png、data/e2e-web/report.json、data/e2e-web/export/*.html

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const UI_DIR = path.join(ROOT, 'ui');
const DATA_DIR = path.join(ROOT, 'data');
const WEB_ROOT = path.join(DATA_DIR, 'e2e-web');
const RUN_TAG = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(6, 15);
const OUT_DIR = path.join(WEB_ROOT, 'run-' + RUN_TAG);
const SHOT_DIR = path.join(OUT_DIR, 'shots');
const EXPORT_DIR = path.join(OUT_DIR, 'export');
const STORE_DIR = path.join(OUT_DIR, 'store');
const PROFILE_DIR = path.join(OUT_DIR, 'chrome-profile');

const { createStore } = require('../src/main/store');
const { createMockBackend } = require('./mock');

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

// ── 极简 WebSocket 客户端（CDP）────────────────────────────────────
class Ws {
  constructor(url) {
    this.url = new URL(url);
    this.buf = Buffer.alloc(0); this.frag = null; this.seq = 0;
    this.pending = new Map(); this.handlers = new Map(); this.socket = null; this.closed = false;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const req = http.request({
        host: this.url.hostname, port: this.url.port, path: this.url.pathname + this.url.search,
        headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13' },
      });
      req.on('upgrade', (res, socket, head) => {
        const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
        if (res.headers['sec-websocket-accept'] !== accept) { socket.destroy(); return reject(new Error('ws accept mismatch')); }
        this.socket = socket;
        socket.setNoDelay(true);
        socket.on('data', (c) => this._onData(c));
        socket.on('close', () => { this.closed = true; });
        socket.on('error', () => {});
        if (head && head.length) this._onData(head);
        resolve();
      });
      req.on('response', (res) => { res.resume(); reject(new Error('ws rejected HTTP ' + res.statusCode)); });
      req.on('error', reject);
      req.end();
    });
  }
  _send(opcode, payload) {
    if (this.closed || !this.socket) return;
    const len = payload.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) { header = Buffer.alloc(2); header[0] = 0x80 | opcode; header[1] = 0x80 | len; }
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
  _onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (true) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, pos = 2;
      if (len === 126) { if (this.buf.length < pos + 2) return; len = this.buf.readUInt16BE(pos); pos += 2; }
      else if (len === 127) { if (this.buf.length < pos + 8) return; len = Number(this.buf.readBigUInt64BE(pos)); pos += 8; }
      let mask = null;
      if (masked) { if (this.buf.length < pos + 4) return; mask = this.buf.subarray(pos, pos + 4); pos += 4; }
      if (this.buf.length < pos + len) return;
      const payload = Buffer.from(this.buf.subarray(pos, pos + len));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(pos + len);
      if (opcode === 0x9) { this._send(0xa, payload); continue; }
      if (opcode === 0xa) continue;
      if (opcode === 0x8) { try { this.socket.end(); } catch (_) {} this.closed = true; return; }
      if (opcode === 0x1 || opcode === 0x2) { if (fin) this._msg(payload); else this.frag = payload; }
      else if (opcode === 0x0 && this.frag) { this.frag = Buffer.concat([this.frag, payload]); if (fin) { const f = this.frag; this.frag = null; this._msg(f); } }
    }
  }
  _msg(payload) {
    let m; try { m = JSON.parse(payload.toString('utf8')); } catch (_) { return; }
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id); this.pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message || JSON.stringify(m.error))); else p.res(m.result);
    } else if (m.method) {
      for (const cb of this.handlers.get(m.method) || []) { try { cb(m.params); } catch (_) {} }
    }
  }
  send(method, params, timeout = 30000) {
    return new Promise((res, rej) => {
      const id = ++this.seq;
      const timer = setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); rej(new Error('CDP timeout: ' + method)); }
      }, timeout);
      this.pending.set(id, {
        res: (v) => { clearTimeout(timer); res(v); },
        rej: (e) => { clearTimeout(timer); rej(e); },
      });
      this._send(0x1, Buffer.from(JSON.stringify({ id, method, params: params || {} }), 'utf8'));
    });
  }
  on(method, cb) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(cb);
  }
  close() { try { this._send(0x8, Buffer.alloc(0)); } catch (_) {} try { this.socket && this.socket.end(); } catch (_) {} }
}

// ── 浏览器页面封装 ─────────────────────────────────────────────────
function httpGet(url) {
  return new Promise((resolve) => {
    http.get(url, (r) => { const cs = []; r.on('data', (c) => cs.push(c)); r.on('end', () => resolve(Buffer.concat(cs).toString('utf8'))); }).on('error', () => resolve(''));
  });
}

class Page {
  constructor(ws, tag, report, targetId, debugPort) {
    this.ws = ws; this.tag = tag; this.report = report; this.issues = report.issues;
    this.targetId = targetId; this.debugPort = debugPort;
  }
  async activate() { try { await httpGet(`http://127.0.0.1:${this.debugPort}/json/activate/${this.targetId}`); } catch (_) {} }
  async close() { try { await httpGet(`http://127.0.0.1:${this.debugPort}/json/close/${this.targetId}`); } catch (_) {} try { this.ws.close(); } catch (_) {} }
  attach() {
    const w = this.ws;
    w.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error') return;
      const txt = (p.args || []).map((a) => (a.value != null ? String(a.value) : (a.description || a.type))).join(' ');
      this.issues.push(`[console:${this.tag}] ${txt.slice(0, 400)}`);
    });
    w.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      const desc = (d.exception && (d.exception.description || d.exception.value)) || d.text || '';
      this.issues.push(`[exception:${this.tag}] ${String(desc).slice(0, 500)} @${d.url || ''}:${d.lineNumber}`);
    });
    w.on('Log.entryAdded', (p) => {
      const e = p.entry || {};
      if (e.level === 'error' && !/favicon/.test(e.text || '')) this.issues.push(`[log:${this.tag}] ${String(e.text || '').slice(0, 300)} ${e.url || ''}`);
    });
  }
  async eval(code) {
    try {
      const r = await this.ws.send('Runtime.evaluate', {
        expression: `(function(){ try { ${code} } catch (e) { return { __err: String((e && e.stack) || e) }; } })()`,
        returnByValue: true, awaitPromise: true, userGesture: true,
      });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        return { __exc: String((d.exception && (d.exception.description || d.exception.value)) || d.text) };
      }
      return r.result ? r.result.value : undefined;
    } catch (e) {
      return { __exc: String((e && e.message) || e) };
    }
  }
  async waitFor(label, expr, timeout = 15000, interval = 200) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = await this.eval(`return !!(${expr});`);
      if (v === true) return true;
      await sleep(interval);
    }
    this.issues.push(`[timeout] ${label}: ${expr}`);
    return false;
  }
  async click(selector, idx = 0) {
    return this.eval(`const els = document.querySelectorAll(${JSON.stringify(selector)}); const el = els[${idx}]; if (!el) return { ok: false, count: els.length }; el.scrollIntoView({ block: 'center', inline: 'center' }); el.click(); return { ok: true, count: els.length, text: String(el.innerText || el.value || '').slice(0, 60) };`);
  }
  async shot(name, opts = {}) {
    await sleep(opts.wait == null ? 200 : opts.wait);
    try {
      const params = { format: 'png', fromSurface: true };
      if (opts.fullPage) {
        const m = await this.ws.send('Page.getLayoutMetrics');
        const cs = m.cssContentSize || m.contentSize;
        params.captureBeyondViewport = true;
        params.clip = { x: 0, y: 0, width: cs.width, height: Math.min(cs.height, 16000), scale: 1 };
      }
      const r = await this.ws.send('Page.captureScreenshot', params);
      const file = path.join(SHOT_DIR, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
      this.report.shots.push({ name, file, kb: Math.round(fs.statSync(file).size / 1024) });
      return file;
    } catch (e) {
      this.issues.push(`[shot:${name}] ${e.message}`);
      return null;
    }
  }
}

// ── 主流程 ─────────────────────────────────────────────────────────
async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  fs.mkdirSync(STORE_DIR, { recursive: true });

  const report = { t0: Date.now(), startedAt: new Date().toISOString(), issues: [], shots: [], steps: [], exports: [], popups: [] };
  const store = createStore(STORE_DIR);
  const log = (...a) => { if (process.env.HARNESS_DEBUG) console.log(...a); };
  const backend = createMockBackend({ store, log, dataDir: DATA_DIR });

  if (process.argv.includes('--themes')) {
    store.saveSettings({ theme: { theme: 'swiss-poster', mode: 'light', accent: '#FF0000' } });
  }

  // ── SSE 广播 & 弹窗登记 ─────────────────────────────────────────
  const sseClients = new Set();
  function broadcast(channel, payload) {
    const line = `data: ${JSON.stringify({ channel, payload })}\n\n`;
    for (const res of sseClients) { try { res.write(line); } catch (_) {} }
  }
  const popups = new Map(); // id -> {kind, payload}
  let popupSeq = 0;
  let lastPostId = null;
  function openPopup(kind, payload) {
    const id = `p${++popupSeq}`;
    popups.set(id, { kind, payload });
    report.popups.push({ id, kind, gameId: payload && payload.detail ? payload.detail.gameId : (payload && payload.gameId) });
    return id;
  }

  backend.emitter.on('state', () => broadcast('lcu:status', fullState()));
  backend.emitter.on('phase', (p, old) => {
    broadcast('lcu:phase', { phase: p, old });
    if (p === 'InProgress' || p === 'ChampSelect') broadcast('app:phase', { phase: p });
  });
  backend.emitter.on('ongoing', (o) => broadcast('ongoing:update', o));
  backend.emitter.on('ongoing-pending', (o) => broadcast('ongoing:pending', o));
  backend.emitter.on('ongoing-timeout', (o) => broadcast('ongoing:timeout', o));
  backend.emitter.on('ongoing-clear', () => broadcast('ongoing:clear'));
  backend.emitter.on('reminder', (o) => {
    const id = openPopup('reminder', Object.assign({}, o, { region: 'HN1' }));
    broadcast('reminder:shown', { count: (o.hits || []).length, context: o.context, popupId: id });
  });
  backend.emitter.on('postgame', (o) => {
    const payload = Object.assign({}, o, { app: 'RiftScope', region: 'HN1' });
    const id = openPopup('postgame', payload);
    lastPostId = id;
    broadcast('postgame:done', { gameId: o.detail.gameId, reminders: (o.reminders || []).length, popupId: id });
    if (o.reminders && o.reminders.length) {
      setTimeout(() => {
        const rid = openPopup('reminder', { hits: o.reminders, context: 'postgame', gameId: o.detail.gameId, region: 'HN1' });
        broadcast('reminder:shown', { count: o.reminders.length, context: 'postgame', popupId: rid });
      }, 420);
    }
  });
  backend.emitter.on('postgame-failed', (o) => broadcast('postgame:failed', o));
  backend.emitter.on('encounters-changed', () => { broadcast('encounters:changed'); broadcast('watched:changed', watchedList()); });

  let disconnected = false;
  function fullState() {
    const state = Object.assign({}, backend.getState(), { ddragon: backend.ddragon.getMeta(), settings: store.getSettings(), mock: true });
    if (disconnected) state.lcu = { connected: false, phase: 'None', error: '尚未检测到已登录的客户端' };
    return state;
  }
  function watchedList() {
    const w = store.getWatched(); const enc = store.getEncounters();
    const arr = Object.values(w).map((x) => {
      const e = enc[x.puuid];
      return Object.assign({}, x, { encounterCount: e ? e.encounters.length : 0, lastMetAt: x.lastMetAt || (e ? e.lastMetAt : null) });
    });
    arr.sort((a, b) => (b.lastMetAt || b.addedAt || 0) - (a.lastMetAt || a.addedAt || 0));
    return arr;
  }
  // report:fetch 复刻 main.js 的分页逻辑
  const reportCache = new Map();
  async function reportFetch({ puuid, since, until, maxPages = 120, requestId, force }) {
    if (!puuid) throw Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' });
    const key = `${puuid}|${since}|${until}`;
    if (!force && reportCache.has(key)) return reportCache.get(key);
    const seen = new Set(); const all = []; let pages = 0; let truncated = false; let warning = null; let idx = 0;
    const emit = (extra) => broadcast('report:progress', Object.assign({ requestId, pages, fetched: all.length, scanned: seen.size }, extra || {}));
    for (let page = 0; page < maxPages; page++) {
      const r = await backend.history(puuid, idx, 20, { force: true, noFallback: true });
      const games = (r && r.games) || [];
      pages += 1;
      if (!games.length) break;
      let fresh = 0; let oldest = Infinity;
      for (const g of games) {
        const id = String(g.gameId);
        if (seen.has(id)) continue;
        seen.add(id); fresh += 1;
        const t = g.gameCreation || 0;
        if (t && t < oldest) oldest = t;
        if (t >= since && t <= until) all.push(g);
      }
      emit({ page: pages + 1 });
      if (fresh === 0) { warning = '检测到重复页，已停止'; break; }
      if (oldest < since) break;
      if (games.length < 20) break;
      idx += 20;
      if (page === maxPages - 1) truncated = true;
    }
    all.sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
    const result = { games: all, pagesFetched: pages, cached: false, truncated, warning };
    reportCache.set(key, result);
    return result;
  }

  async function invokeChannel(channel, payload) {
    const p = payload || {};
    switch (channel) {
      case 'app:state': return fullState();
      case 'lcu:refresh': return fullState();
      case 'lcu:setManual': case 'lcu:clearManual': return fullState();
      case 'sgp:history': return backend.history(p.puuid, p.startIndex || 0, p.count || 20, { force: !!p.force });
      case 'sgp:ranked': return backend.ranked(p.puuid, { force: !!p.force });
      case 'sgp:summoners': return backend.summoners(p.puuids || []);
      case 'summoner:search': return backend.search(p.gameName, p.tagLine);
      case 'match:detail': {
        const d = await backend.matchDetail(p.gameId, { timeline: !!p.timeline });
        if (!d) throw Object.assign(new Error('对局详情暂不可用（可能尚未入库）'), { code: 'NOT_READY' });
        return d;
      }
      case 'ongoing:get': return backend.ongoing();
      case 'reminders:check': return backend.checkReminders(p.players || [], p.meta || {});
      case 'ddragon:refresh': { const m = await backend.ddragon.refresh().catch(() => backend.ddragon.getMeta()); broadcast('ddragon:updated', m); return backend.ddragon.getMeta(); }
      case 'watched:list': return watchedList();
      case 'watched:add': {
        if (!p.player || (!p.player.puuid && !p.player.riotId)) throw Object.assign(new Error('缺少玩家信息'), { code: 'BAD_ARG' });
        const entry = store.seedWatchedFromEncounter({
          puuid: p.player.puuid || undefined,
          riotId: p.player.riotId || [p.player.gameName, p.player.tagLine].filter(Boolean).join('#'),
          gameName: p.player.gameName, tagLine: p.player.tagLine, region: p.player.region || 'HN1',
          tags:p.player.tags, note: p.note != null ? p.note : (p.player.note || ''), source: p.player.source || 'manual',
        });
        broadcast('watched:changed', watchedList());
        return entry;
      }
      case 'watched:update': { const e = store.updateWatched(p.puuid, { note: p.note, tags:p.tags }); broadcast('watched:changed', watchedList()); return e; }
      case 'watched:remove': { const ok = store.removeWatched(p.puuid); broadcast('watched:changed', watchedList()); return { removed: ok }; }
      case 'encounters:list': return store.encountersList();
      case 'settings:get': return store.getSettings();
      case 'settings:save': {
        const allowed = {};
        for (const k of ['score', 'history', 'reportAlias', 'lastPlayer', 'theme', 'profileMode']) if (p && k in p) allowed[k] = p[k];
        const saved = store.saveSettings(allowed);
        if (allowed.theme) broadcast('lcu:status', fullState());
        return saved;
      }
      case 'report:friends': return null;
      case 'report:icons': return {};
      case 'report:fetch': return reportFetch(p);
      case 'export:report': {
        const kind = p.kind || 'html'; const ext = kind === 'png' ? 'png' : kind === 'pdf' ? 'pdf' : 'html';
        const base = String(p.defaultName || 'RiftScope').replace(/[\\/:*?"<>|]+/g, '_');
        const file = path.join(EXPORT_DIR, `${base}.${ext}`);
        if (kind === 'html') fs.writeFileSync(file, p.html, 'utf8');
        else fs.writeFileSync(file.replace(/\.(png|pdf)$/, '.html'), p.html, 'utf8'); // 仅自测：同时留一份 HTML 供检查
        report.exports.push({ kind, file, kb: p.html ? Math.round(Buffer.byteLength(p.html) / 1024) : 0 });
        return kind === 'copy' ? { copied: true } : { canceled: false, path: file };
      }
      case 'popup:get': return popups.get(p.id) || null;
      case 'popup:action': {
        const act = p.action; const data = p.payload || {};
        if (act === 'record-player') {
          const entry = store.seedWatchedFromEncounter({
            puuid: data.puuid || undefined, riotId: data.riotId || [data.gameName, data.tagLine].filter(Boolean).join('#'),
            gameName: data.gameName, tagLine: data.tagLine, region: data.region || 'HN1', note: data.note || '',
            source: data.source || 'postgame', lastMetAt: data.lastMetAt || undefined,
          });
          broadcast('watched:changed', watchedList());
          return entry;
        }
        if (act === 'refresh-postgame') {
          const rec = Array.from(popups.values()).reverse().find((x) => x.kind === 'postgame');
          if (!rec) throw Object.assign(new Error('结算弹窗已关闭'), { code: 'NO_POPUP' });
          const gameId = Number(data.gameId) || Number(rec.payload.detail.gameId);
          const detail = await backend.matchDetail(gameId, { timeline: false });
          if (!detail) throw Object.assign(new Error('对局数据仍未入库，请稍后再试'), { code: 'NOT_READY' });
          rec.payload = Object.assign({}, rec.payload, { detail });
          broadcast('popup:data', rec.payload);
          return { gameId, refreshed: true };
        }
        if (act === 'open-profile') { broadcast('app:navigate', { view: 'profile', openProfile: data }); return true; }
        if (act === 'open-match') { broadcast('app:navigate', { view: 'detail', gameId: data.gameId }); return true; }
        return null;
      }
      default: throw Object.assign(new Error(`未知通道 ${channel}`), { code: 'NO_CHANNEL' });
    }
  }

  // ── HTTP 服务 ───────────────────────────────────────────────────
  const shimJs = `(function(){
  window.RIFT_ASSET_BASE = location.origin + '/asset';
  var listeners = {};
  var es = new EventSource('/events');
  es.onmessage = function(ev){ try { var m = JSON.parse(ev.data); var arr = listeners[m.channel] || []; for (var i=0;i<arr.length;i++){ try { arr[i](m.payload); } catch(e){ console.error(e); } } } catch(_){} };
  window.rift = {
    invoke: function(channel, payload){ return fetch('/invoke', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ channel: channel, payload: payload }) }).then(function(r){ return r.json(); }); },
    on: function(channel, cb){ (listeners[channel] = listeners[channel] || []).push(cb); return function(){ var a = listeners[channel] || []; var i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); }; },
    send: function(channel, payload){ fetch('/send', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ channel: channel, payload: payload }) }).catch(function(){}); },
    assetUrl: function(kind, key){ return location.origin + '/asset/' + encodeURIComponent(kind) + '/' + encodeURIComponent(key); }
  };
  window.addEventListener('error', function(e){ fetch('/client-log', { method:'POST', body: JSON.stringify({ type:'error', message: String(e.message), src: String(e.filename), line: e.lineno }) }).catch(function(){}); });
  window.addEventListener('unhandledrejection', function(e){ fetch('/client-log', { method:'POST', body: JSON.stringify({ type:'rejection', message: String(e.reason && (e.reason.stack || e.reason)) }) }).catch(function(){}); });
})();`;

  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const pn = u.pathname;
      if (pn === '/harness/shim.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }); return res.end(shimJs); }
      if (pn === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write('retry: 400\n\n');
        sseClients.add(res);
        res.on('close', () => sseClients.delete(res));
        return;
      }
      if (req.method === 'POST' && (pn === '/invoke' || pn === '/send' || pn === '/client-log')) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (_) {}
        if (pn === '/client-log') {
          report.issues.push(`[client:${body.type}] ${String(body.message || '').slice(0, 400)} ${body.src || ''}:${body.line || ''}`);
          res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}');
        }
        if (pn === '/send') {
          if (body.channel === 'mock:trigger') { try { backend.mockTrigger(body.payload); } catch (e) { log('trigger err', e); } }
          res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}');
        }
        try {
          const data = await invokeChannel(body.channel, body.payload);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: true, data: data === undefined ? null : data }));
        } catch (e) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: false, error: { code: (e && e.code) || 'ERR', message: (e && e.message) || String(e) } }));
        }
      }
      if (pn.startsWith('/asset/')) {
        const parts = pn.split('/').filter(Boolean);
        const kind = decodeURIComponent(parts[1] || ''); const key = decodeURIComponent(parts[2] || '');
        const file = await backend.ddragon.asset(kind, key);
        if (!file) { res.writeHead(404); return res.end(''); }
        res.writeHead(200, { 'Content-Type': MIME['.png'], 'Cache-Control': 'max-age=3600' });
        return fs.createReadStream(file).pipe(res);
      }
      if (pn === '/' || pn === '/ui' || pn === '/ui/') { res.writeHead(302, { Location: '/ui/index.html' }); return res.end(); }
      if (pn === '/export-raw') {
        const name = path.basename(u.searchParams.get('file') || '');
        const file = path.join(EXPORT_DIR, name);
        if (!name || !fs.existsSync(file)) { res.writeHead(404); return res.end(''); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return fs.createReadStream(file).pipe(res);
      }
      if (pn.startsWith('/ui/')) {
        const rel = decodeURIComponent(pn.slice('/ui/'.length));
        const file = path.normalize(path.join(UI_DIR, rel));
        if (!file.startsWith(UI_DIR)) { res.writeHead(403); return res.end(''); }
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(''); }
        const ext = path.extname(file).toLowerCase();
        const type = MIME[ext] || 'application/octet-stream';
        if (ext === '.html') {
          let html = fs.readFileSync(file, 'utf8');
          html = html.replace('</head>', '<script src="/harness/shim.js"></script></head>');
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
          return res.end(html);
        }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        return fs.createReadStream(file).pipe(res);
      }
      res.writeHead(404); res.end('');
    } catch (e) {
      try { res.writeHead(500); res.end(String(e && e.message)); } catch (_) {}
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  report.base = base;

  await backend.start();

  // electron test/web-harness.js --themes 直接使用 SDK 内置的 Chromium。
  if (process.versions.electron && process.argv.includes('--themes')) {
    const { app, BrowserWindow } = require('electron');
    await app.whenReady();
    const win = new BrowserWindow({ show: false, width: process.argv.includes("--compact") ? 1140 : 1440, height: 920, frame: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, partition: 'theme-test' } });
    const page = new Page(null, 'main', report);
    const wc = win.webContents;
    wc.on('console-message', (_, details) => {
      if (details.level === 'error') page.issues.push(details.message);
    });
    page.movePointer = (x,y) => wc.sendInputEvent({ type:'mouseMove', x, y });
    page.eval = code => wc.executeJavaScript(`(() => { ${code} })()`, true);
    page.shot = async name => {
      await sleep(200);
      const image = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('未收到截图帧 ' + name)), 3000);
        wc.once('paint', (_, rect, frame) => { clearTimeout(timer); resolve(frame); });
        wc.invalidate();
      });
      fs.writeFileSync(path.join(SHOT_DIR, name + '.png'), image.toPNG());
    };
    await win.loadURL(base + '/ui/index.html');
    await page.waitFor('profile', '!!document.querySelector(".profile-page")', 5000);
    await require('./themes')(page, sleep);
    console.log('Theme screenshots', SHOT_DIR);
    app.exit(0);
    return;
  }

  // ── 启动 Chrome 无头 ────────────────────────────────────────────
  const debugPort = 9400 + Math.floor(Math.random() * 300);
  const profileDir = PROFILE_DIR;
  fs.mkdirSync(profileDir, { recursive: true });
  const chrome = spawn(CHROME, [
    '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
    '--window-size=1440,920', '--force-device-scale-factor=1', '--hide-scrollbars', '--disable-gpu',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking',
    '--disable-features=Translate,MediaRouter', '--mute-audio',
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    'about:blank',
  ], { stdio: 'ignore' });

  const httpGetJson = (url) => new Promise((resolve, reject) => {
    http.get(url, (r) => { const cs = []; r.on('data', (c) => cs.push(c)); r.on('end', () => { try { resolve(JSON.parse(Buffer.concat(cs).toString('utf8'))); } catch (e) { reject(e); } }); }).on('error', reject);
  });
  let version = null;
  for (let i = 0; i < 60 && !version; i++) {
    try { version = await httpGetJson(`http://127.0.0.1:${debugPort}/json/version`); } catch (_) { await sleep(300); }
  }
  if (!version) throw new Error('Chrome 未能启动（CDP 不可达）');

  async function openPage(url, tag, width, height) {
    const t = await httpGetJson(`http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`).catch(async () => {
      // 某些版本要求 PUT
      return await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: debugPort, path: `/json/new?${encodeURIComponent(url)}`, method: 'PUT' }, (r) => {
          const cs = []; r.on('data', (c) => cs.push(c)); r.on('end', () => { try { resolve(JSON.parse(Buffer.concat(cs).toString('utf8'))); } catch (e) { reject(e); } });
        });
        req.on('error', reject); req.end();
      });
    });
    const ws = new Ws(t.webSocketDebuggerUrl);
    await ws.connect();
    const page = new Page(ws, tag, report, t.id, debugPort);
    page.attach();
    await ws.send('Runtime.enable'); await ws.send('Log.enable'); await ws.send('Page.enable');
    await ws.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (tag === 'popup') await ws.send('Page.navigate', { url });
    return { page, targetId: t.id };
  }

  // 先用 about:blank 建页，再导航到主界面
  const { page: mainPage } = await openPage('about:blank', 'main', process.argv.includes('--compact') ? 1140 : 1440, 920);
  await mainPage.ws.send('Page.navigate', { url: `${base}/ui/index.html` });
  await sleep(1200);

  // ── 工具 ────────────────────────────────────────────────────────
  const domStats = () => mainPage.eval(`
    const q = (s) => document.querySelectorAll(s).length;
    const imgs = [...document.querySelectorAll('img')];
    return {
      view: document.getElementById('view') ? document.getElementById('view').className : '',
      charts: q('#view .chart, #chartCanvas'), svgs: q('#view .chart svg'), rankCards: q('#view .rank, #view .hero-side .field'),
      matchRows: q('#view [data-act="open-match"]'), tableRows: q('#view table tbody tr'), empties: q('#view .empty-state'),
      quickRows: q('#view .quick-row'), watchCards: q('.watch-card'), boards: q('#view .score-board .prow'),
      dmgBars: q('#view .dmg-bars > *'),
      imgs: imgs.length, broken: q('img.is-broken'), loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      overlay: document.getElementById('overlay') ? document.getElementById('overlay').classList.contains('show') : null,
      toast: [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | '),
      conn: (document.getElementById('connText') || {}).innerText || '',
      scrollH: document.documentElement.scrollHeight,
      text: (document.getElementById('view') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 600),
    };
  `);

  const flush = () => { try { fs.writeFileSync(path.join(OUT_DIR, 'report.partial.json'), JSON.stringify(report, null, 1), 'utf8'); } catch (_) {} };
  const step = async (label, fn) => {
    console.log('[step-start] ' + label + ' t=' + ((Date.now() - report.t0) / 1000).toFixed(1) + 's');
    try {
      await mainPage.activate();
      const data = await fn();
      report.steps.push({ step: label, data });
      console.log('[step-ok] ' + label + ' t=' + ((Date.now() - report.t0) / 1000).toFixed(1) + 's');
      flush();
      return data;
    } catch (e) {
      report.issues.push(`[step:${label}] ${(e && e.stack) || e}`);
      report.steps.push({ step: label, error: String((e && e.message) || e) });
      console.log('[step-fail] ' + label + ': ' + ((e && e.message) || e));
      flush();
      return null;
    }
  };

  async function waitPopupTab(id, kind, width, height) {
    // 弹窗通过独立标签页加载 popup.html?id=...
    const url = `${base}/ui/popup.html?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`;
    const { page } = await openPage('about:blank', 'popup', width, height);
    await page.ws.send('Page.navigate', { url });
    if (kind === 'postgame') {
      await page.waitFor('postgame intro', "!!document.querySelector('.w22-intro')", 4500, 50);
      await sleep(580);
      await page.shot('15-postgame-intro', {wait:0});
    } else await sleep(1500);
    return page;
  }

  // ── 1. 主页 ─────────────────────────────────────────────────────
  if (process.argv.includes('--themes')) {
    try {
      await require('./themes')(mainPage, sleep);
      console.log('Theme screenshots', SHOT_DIR);
      if (report.issues.length) console.log(report.issues.slice(0, 5));
    } finally {
      chrome.kill();
      server.close();
    }
    return;
  }
  await mainPage.waitFor('boot profile', `!!document.querySelector('#view .chart svg, #chartCanvas')`, 20000);
  await sleep(1500);
  await step('01-profile', async () => {
    const st = await domStats();
    await mainPage.shot('01-profile');
    return st;
  });

  await step('02-profile-modes', async () => {
    const out = {};
    for (const m of ['ranked', 'aram', 'arena']) {
      await mainPage.click(`[data-act="mode"][data-mode="${m}"]`);
      await sleep(900);
      const st = await domStats();
      out[m] = { charts: st.charts, matchRows: st.matchRows, empties: st.empties, text: st.text.slice(0, 240) };
      await mainPage.shot(`02-profile-${m}`);
    }
    await mainPage.click('[data-act="mode"][data-mode="all"]');
    await sleep(800);
    return out;
  });

  await step('03-settings', async () => {
    const before = await mainPage.eval("return document.querySelector('.stat:nth-child(2) .v')?.textContent");
    await mainPage.click('[data-act="open-settings"]');
    await sleep(800);
    const info = await mainPage.eval(`return { sliders: document.querySelectorAll('#overlay input[data-score]').length, ranges: document.querySelectorAll('#overlay input[type="range"]').length, modal: !!document.querySelector('#overlay .modal'), text: (document.getElementById('overlayContent') || {}).innerText.replace(/\\s+/g, ' ').slice(0, 360) };`);
    await mainPage.shot('03-settings');
    await mainPage.eval(`const el = document.querySelector('#overlay input[data-score]'); if (el) { el.value = String(Number(el.value) + 10); el.dispatchEvent(new Event('input', { bubbles: true })); } return true;`);
    await sleep(600);
    const preview = await mainPage.eval(`return { prev: (document.getElementById('prevScore') || {}).textContent, grade: (document.getElementById('prevGrade') || {}).textContent, diff: (document.getElementById('prevDiff') || {}).textContent, wsum: (document.getElementById('wSum') || {}).textContent };`);
    await mainPage.shot('04-settings-preview');
    await mainPage.click('[data-act="score-reset"]');
    await sleep(400);
    await mainPage.eval("const el = document.querySelector('[data-score=winBonus]'); el.value='15'; el.dispatchEvent(new Event('input', {bubbles:true}));");
    const temporary = await mainPage.eval("return document.querySelector('.stat:nth-child(2) .v')?.textContent");
    await mainPage.click('[data-act="close-modal"]');
    await sleep(400);
    const restored = await mainPage.eval("return document.querySelector('.stat:nth-child(2) .v')?.textContent");
    if (!before || before === temporary || before !== restored) throw new Error('取消评分预览未恢复原值');
    return { info, preview, before, temporary, restored };
  });

  await step('04-records-add', async () => {
    await mainPage.click('.tab[data-tab="records"]');
    await sleep(900);
    const before = await domStats();
    await mainPage.shot('05-records-empty');
    await mainPage.click('[data-act="open-manual-add"]');
    await sleep(500);
    await mainPage.eval(`document.getElementById('manName').value = '夜航星#HN1'; document.getElementById('manRegion').value = 'HN1'; document.getElementById('manNote').value = '演示：老队友，见到提醒'; return true;`);
    await mainPage.shot('06-manual-add');
    await mainPage.click('[data-act="save-manual-add"]');
    await sleep(1400);
    const after = await domStats();
    await mainPage.shot('07-records-watched');
    await mainPage.click('[data-act="records-tab"][data-tab="freq"]');
    await sleep(600);
    await mainPage.shot('08-records-freq-before');
    return { before: { empties: before.empties, text: before.text.slice(0, 140) }, after: { watchCards: after.watchCards, text: after.text.slice(0, 300) } };
  });

  // ── 2. 周报 + 导出 ──────────────────────────────────────────────
  await step('05-report-week', async () => {
    await mainPage.click('#reportTab');
    await mainPage.shot('09-report-hub', { wait: 400 });
    await mainPage.click('[data-act="open-report"][data-period="week"]');
    await mainPage.waitFor('week frame', `(() => { const b = document.getElementById('repCopyBtn'); return !!(document.getElementById('repFrame') && b && !b.disabled); })()`, 25000);
    await sleep(1300);
    await mainPage.shot('09-report-week');
    const info = await mainPage.eval(`const f = document.getElementById('repFrame'); let inside = {}; try { const d = f.contentDocument; inside = { text: (d.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 260), svgs: d.querySelectorAll('svg').length, height: d.documentElement.scrollHeight, title: (d.querySelector('title') || {}).innerText || '' }; } catch (e) { inside = { err: String(e) }; } const w = document.getElementById('repFrameWrap'); return { period: (document.querySelector('#repFrame')?.contentDocument?.querySelector('header') || {}).innerText, title: (document.getElementById('repTitle') || {}).innerText, wrapH: w ? w.style.height : '', wrapW: w ? w.style.width : '', inside };`);
    const html = await mainPage.eval(`const f = document.getElementById('repFrame'); return f ? f.srcdoc : '';`);
    if (html) fs.writeFileSync(path.join(EXPORT_DIR, 'report-week.html'), html, 'utf8');
    return info;
  });

  await step('06-report-export', async () => {
    await mainPage.click('#repCopyBtn');
    await sleep(1200);
    const toast = await mainPage.eval(`return [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | ')`);
    await mainPage.click('[data-act="close-modal"]');
    await sleep(500);
    return { toast };
  });

  // 周报 HTML 独立打开（1080 宽）整页截图
  await step('07-report-render', async () => {
    const file = path.join(EXPORT_DIR, 'report-week.html');
    if (!fs.existsSync(file)) return { skip: true };
    const { page } = await openPage('about:blank', 'report-week', 1080, 900);
    await page.ws.send('Page.navigate', { url: `${base}/export-raw?file=${encodeURIComponent('report-week.html')}` });
    await sleep(1800);
    const info = await page.eval(`const q=(s)=>document.querySelectorAll(s).length; return { svgs: q('svg'), text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300), h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, bg: getComputedStyle(document.body).backgroundColor };`);
    await page.shot('10-report-week-full', { fullPage: true });
    return info;
  });

  // ── 3. 局内速查 → 详情 ─────────────────────────────────
  await step('08-ongoing', async () => {
    await mainPage.click('.tab[data-tab="ongoing"]');
    await sleep(600);
    await mainPage.shot('11-ongoing-idle');
    broadcast('ongoing:pending', { gameId: 4200 });
    await mainPage.waitFor('waiting for roster', "!!document.querySelector('.w22-ident') && !!document.querySelector('[data-act=refresh-ongoing]')");
    await mainPage.eval("document.querySelector('.w22-ident').dataset.test='keep'");
    broadcast('ongoing:pending', {gameId:4200});
    await sleep(200);
    if (!await mainPage.eval("return !!document.querySelector('.w22-ident[data-test=keep]')")) throw new Error('Loading animation restarted during polling');
    backend.mockTrigger('ongoing');
    await mainPage.waitFor('ongoing rows', `document.querySelectorAll('#view .quick-row').length >= 5`, 12000);
    await mainPage.waitFor('ongoing cells', `document.querySelectorAll('#view .qcell.win, #view .qcell.lose').length >= 25`, 15000);
    await sleep(900);
    const a = await domStats();
    await mainPage.shot('12-ongoing-team1');
    await mainPage.click('[data-act="ongoing-side"][data-side="teamTwo"]');
    await sleep(1600);
    const b = await domStats();
    await mainPage.shot('13-ongoing-team2');
    return { team1: { rows: a.quickRows, broken: a.broken, loaded: a.loaded, imgs: a.imgs, text: a.text.slice(0, 300) }, team2: { rows: b.quickRows, text: b.text.slice(0, 260) } };
  });

  await step('09-detail', async () => {
    await mainPage.click('[data-act="ongoing-side"][data-side="teamOne"]');
    await sleep(900);
    await mainPage.click('#view .qcell[data-act="open-match"]', 2);
    await mainPage.waitFor('detail board', `document.querySelectorAll('#view .score-board .prow').length >= 8`, 12000);
    await mainPage.waitFor('detail ranks', `(() => { const t = [...document.querySelectorAll('#view .score-board .rank-mini')].map(x => x.innerText).join(' '); return t.length > 10 && !/加载中/.test(t); })()`, 10000);
    await sleep(800);
    await mainPage.shot('14-detail');
    const st = await domStats();
    return { boards: st.boards, dmgBars: st.dmgBars, broken: st.broken, text: st.text.slice(0, 320) };
  });

  // ── 4. 结算 + 重逢弹窗 ──────────────────────────────────────────
  let postPage = null; let reminderPage = null;
  await step('10-postgame-popup', async () => {
    backend.mockTrigger('end');
    await sleep(900);
    const rec = report.popups.filter((x) => x.kind === 'postgame').pop();
    if (!rec) return { error: 'no postgame popup' };
    postPage = await waitPopupTab(rec.id, 'postgame', 940, 800);
    await postPage.waitFor('postgame ranks', `(() => { const t = [...document.querySelectorAll('#popBody .result-player .rank-mini')].map(x => x.innerText).join(' '); return t.length > 10 && !/加载中/.test(t); })()`, 12000);
    await sleep(900);
    const info = await postPage.eval(`const q=(s)=>document.querySelectorAll(s).length; return { boardRows: q('#popBody .result-player'), ssBox: q('#popBody .ss-box'), items: q('#popBody .result-player .items img'), rankText: [...document.querySelectorAll('#popBody .result-player .rank-mini')].slice(0, 6).map(x => x.innerText.replace(/\\s+/g, ' ')), text: (document.getElementById('popBody').innerText || '').replace(/\\s+/g, ' ').slice(0, 420), broken: q('img.is-broken'), imgs: q('img'), bodyH: document.getElementById('popBody').scrollHeight };`);
    await postPage.waitFor('postgame ready', "!document.querySelector('.w22-intro') && !!document.querySelector('.result-strip')");
    await postPage.shot('16-popup-postgame');
    if (await postPage.eval("RS.worlds.intro(); document.querySelector('.w22-intro').click(); return !!document.querySelector('.w22-intro')") !== false) throw new Error('Intro could not be skipped');
    await postPage.ws.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'reduce'}]});
    if (await postPage.eval("RS.worlds.intro(); return !!document.querySelector('.w22-intro')") !== false) throw new Error('Reduced motion intro');
    return info;
  });

  await step('11-reminder-popup', async () => {
    await sleep(700);
    const rec = report.popups.filter((x) => x.kind === 'reminder').pop();
    if (!rec) return { error: 'no reminder popup', popups: report.popups };
    const page = await waitPopupTab(rec.id, 'reminder', 620, 520);
    reminderPage = page;
    await sleep(700);
    const info = await page.eval(`const q=(s)=>document.querySelectorAll(s).length; return { hits: q('#popBody .rem-hit'), text: (document.getElementById('popBody').innerText || '').replace(/\\s+/g, ' ').slice(0, 420), title: (document.getElementById('popTitle') || {}).innerText, h: document.documentElement.scrollHeight };`);
    await page.shot('18-popup-reminder');
    report._remPage = true;
    return info;
  });

  await step('12-records-after', async () => {
    if (postPage) { await postPage.close(); postPage = null; }
    if (reminderPage) { await reminderPage.close(); reminderPage = null; }
    await sleep(400);
    await mainPage.click('.tab[data-tab="records"]');
    await sleep(900);
    await mainPage.click('[data-act="records-tab"][data-tab="freq"]');
    await sleep(700);
    await mainPage.shot('19-records-freq');
    const st = await domStats();
    return { rows: st.tableRows, text: st.text.slice(0, 380) };
  });

  // ── 5. 斗魂竞技场 ───────────────────────────────────────────────
  await step('13-arena', async () => {
    await mainPage.click('.tab[data-tab="ongoing"]');
    await sleep(500);
    backend.mockTrigger('ongoing-arena');
    await mainPage.waitFor('arena rows', `document.querySelectorAll('#view .quick-row').length === 5`, 12000);
    await mainPage.waitFor('arena cells', `document.querySelectorAll('#view .qcell.win, #view .qcell.lose').length >= 40`, 15000);
    await sleep(900);
    const st = await domStats();
    await mainPage.shot('20-ongoing-arena');
    backend.mockTrigger('end');
    await sleep(1600);
    return { rows: st.quickRows, text: st.text.slice(0, 300), popups: report.popups.slice(-3) };
  });

  // ── 6. 月报 / 年报 ──────────────────────────────────────────────
  await step('14-month-year', async () => {
    const out = {};
    await mainPage.click('#reportTab');
    await sleep(900);
    for (const period of ['month', 'year']) {
      await mainPage.click(`[data-act="open-report"][data-period="${period}"]`);
      const ok = await mainPage.waitFor(`${period} frame`, `(() => { const b = document.getElementById('repCopyBtn'); return !!(document.getElementById('repFrame') && b && !b.disabled); })()`, 25000);
      await sleep(1300);
      await mainPage.shot(period === 'month' ? '21-report-month' : '22-report-year');
      out[period] = await mainPage.eval(`const f = document.getElementById('repFrame'); let inside = {}; try { const d = f.contentDocument; inside = { text: (d.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200), svgs: d.querySelectorAll('svg').length, height: d.documentElement.scrollHeight, bg: getComputedStyle(d.body).backgroundColor }; } catch (e) { inside = { err: String(e) }; } const w = document.getElementById('repFrameWrap'); return { ok: ${ok ? 'true' : false}, title: (document.getElementById('repTitle') || {}).innerText, period: (document.querySelector('#repFrame')?.contentDocument?.querySelector('header') || {}).innerText, wrapH: w ? w.style.height : '', inside };`);
      const html = await mainPage.eval(`const f = document.getElementById('repFrame'); return f ? f.srcdoc : '';`);
      if (html) fs.writeFileSync(path.join(EXPORT_DIR, `report-${period}.html`), html, 'utf8');
      await mainPage.click('[data-act="close-modal"]');
      await sleep(700);
    }
    return out;
  });

  // 月报 / 年报整页截图
  await step('15-report-full-shots', async () => {
    const out = {};
    for (const period of ['month', 'year']) {
      const name = `report-${period}.html`;
      if (!fs.existsSync(path.join(EXPORT_DIR, name))) { out[period] = 'missing'; continue; }
      const width = period === 'month' ? 1080 : 1080;
      const { page } = await openPage('about:blank', `report-${period}`, width, 900);
      await page.ws.send('Page.navigate', { url: `${base}/export-raw?file=${encodeURIComponent(name)}` });
      await sleep(1800);
      const info = await page.eval(`return { h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, svgs: document.querySelectorAll('svg').length, bg: getComputedStyle(document.body).backgroundColor };`);
      await page.shot(`23-report-${period}-full`, { fullPage: true });
      out[period] = info;
    }
    return out;
  });

  // ── 7. 他人主页 + 快照 ──────────────────────────────────────────
  await step('16-other-profile', async () => {
    await mainPage.click('.tab[data-tab="records"]');
    await sleep(800);
    await mainPage.click('[data-act="records-tab"][data-tab="watched"]');
    await sleep(600);
    const c = await mainPage.click('.watch-card [data-act="view-profile"]', 0);
    await mainPage.waitFor('other profile', `!!document.querySelector('#view .chart svg, #chartCanvas') && !document.querySelector('#view .rs-ldr-spin')`, 15000);
    await sleep(1300);
    const st = await domStats();
    await mainPage.shot('24-other-profile');
    const head = await mainPage.eval(`const el = document.querySelector('#view .prof') || document.getElementById('view'); return { text: (el.innerText || '').replace(/\\s+/g, ' ').slice(0, 260), snap: !!document.querySelector('[data-act="export-snapshot"]'), back: !!document.querySelector('[data-act="back-self"]') };`);
    return { click: c, charts: st.charts, head };
  });

  await step('17-snapshot', async () => {
    await mainPage.click('[data-act="export-snapshot"]');
    await sleep(1800);
    const toast = await mainPage.eval(`return [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | ')`);
    const files = fs.readdirSync(EXPORT_DIR);
    const snap = files.find((n) => /快照|snapshot/.test(n));
    let snapInfo = null;
    if (snap) {
      // 把快照 HTML（自测台同时落盘）整页截图
      const htmlName = snap.replace(/\.(png|pdf)$/, '.html');
      if (files.includes(htmlName)) {
        const { page } = await openPage('about:blank', 'snapshot', 960, 900);
        await page.ws.send('Page.navigate', { url: `${base}/export-raw?file=${encodeURIComponent(htmlName)}` });
        await sleep(1600);
        snapInfo = await page.eval(`return { h: document.documentElement.scrollHeight, text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 260), masked: (document.body.innerText || '').includes('***') };`);
        await page.shot('25-snapshot-full', { fullPage: true });
      }
    }
    return { toast, files, snapInfo };
  });

  await step('18-back-self', async () => {
    await mainPage.click('[data-act="back-self"]');
    await sleep(1000);
    await mainPage.click('.tab[data-tab="profile"]');
    await mainPage.waitFor('self again', `!!document.querySelector('#view .chart svg, #chartCanvas')`, 12000);
    await sleep(1000);
    await mainPage.shot('26-profile-final');
    return await domStats();
  });

  await step('19-long-id', async () => {
    await mainPage.eval("document.getElementById('searchInput').value = '超长玩家名称LayoutTest123456789#HN1'");
    await mainPage.click('#searchBtn');
    await mainPage.waitFor('long player ID', 'document.querySelector(".hero h1")?.textContent.includes("LayoutTest")', 5000);
    await mainPage.shot('27-long-id', { wait: 500 });
    return mainPage.eval("const hero = document.querySelector('.hero'); return { overflow: hero.scrollWidth - hero.clientWidth }");
  });
  await step('worlds-persistence', async () => {
    await mainPage.click('#themeTab');
    await sleep(550);
    await mainPage.shot('worlds-stage-cards');
    await mainPage.click('[data-preset=finals]');
    await sleep(400);
    await mainPage.eval("localStorage.removeItem('riftscope.theme')");
    await mainPage.ws.send('Page.reload', {});
    await mainPage.waitFor('restore finals from store', "RS.theme.stage === 'finals' && !!document.querySelector('.w22-art img.visible')");
    const first = await mainPage.eval("return document.querySelector('.w22-art img.visible').dataset.flag");
    await mainPage.ws.send('Emulation.setFocusEmulationEnabled',{enabled:true});
    await mainPage.eval("document.querySelector('.w22-art').scrollIntoView({block:'center'});window.dispatchEvent(new Event('focus'))");
    await mainPage.waitFor('second flag', "document.querySelector('.w22-art img.visible').dataset.flag === '1'",13500);
    await mainPage.shot('worlds-finals', {wait:650});
    await mainPage.eval("window.dispatchEvent(new Event('blur'))");
    await sleep(10200);
    if (await mainPage.eval("return document.querySelector('.w22-art img.visible').dataset.flag") !== '1') throw Error('Background rotation');
    await mainPage.ws.send('Emulation.setFocusEmulationEnabled',{enabled:false});
    await mainPage.click('#themeTab');
    await mainPage.click('[data-preset=default]');
    await sleep(350);
    await mainPage.click('.ts-mode[data-mode=light]');
    await mainPage.click('.tab[data-tab=profile]');
    await sleep(500);
    await mainPage.eval("document.querySelector('#w22-charts').scrollIntoView()");
    await mainPage.shot('worlds-performance', {wait:500});
    await mainPage.click('#themeTab');
    await mainPage.click('.ts-mode[data-mode=dark]');
    await sleep(450);
    return {first};
  });
  await step('20-disconnected', async () => {
    disconnected = true;
    await mainPage.ws.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'reduce'}]});
    await mainPage.ws.send('Page.reload', {});
    await mainPage.waitFor('connection guide', '!!document.querySelector("#view .client-wait")', 5000);
    if (!await mainPage.eval("return !!document.querySelector('.client-wait worlds-motion canvas') && !document.querySelector('.client-wait .rs-ldr')")) throw Error('Missing disconnected ident');
    await mainPage.shot('28-disconnected');
    await mainPage.ws.send('Emulation.setEmulatedMedia', {features:[]});
    await mainPage.waitFor('connection animation', "document.querySelector('.client-wait canvas').getAnimations()[0]?.currentTime > 500", 4000);
    await mainPage.shot('28-connecting');
    await mainPage.ws.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'reduce'}]});
    await mainPage.click('#connPill');
    await mainPage.waitFor('manual port form', '!!document.querySelector("#overlay #manPort")', 2000);
    return mainPage.eval("return {reduced:RS.util.reducedMotion(), guideAnimations:document.querySelector('#view').getAnimations({subtree:true}).length, manual:!!document.getElementById('manToken')}");
  });
  // ── 收尾 ────────────────────────────────────────────────────────
  report.finishedAt = new Date().toISOString();
  report.watched = Object.values(store.getWatched()).map((w) => ({ puuid: String(w.puuid).slice(0, 24), riotId: w.riotId, note: w.note, source: w.source }));
  report.encounters = Object.keys(store.getEncounters()).length;
  report.popupMap = [...popups.entries()].map(([id, v]) => ({ id, kind: v.kind }));
  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('HARNESS_DONE dir=' + OUT_DIR + ' shots=' + report.shots.length + ' issues=' + report.issues.length + ' steps=' + report.steps.length);
  if (report.issues.length) report.issues.slice(0, 30).forEach((x) => console.log('ISSUE ' + x));
  try { chrome.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  await sleep(300);
  process.exit(0);
}

main().catch((e) => {
  fs.writeFileSync(path.join(OUT_DIR, 'error.txt'), String(e.stack || e));
  console.error('HARNESS_FAIL', (e && e.stack) || e);
  process.exit(1);
});
