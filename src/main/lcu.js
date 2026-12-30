'use strict';

const https = require('https');
const { EventEmitter } = require('events');
const { LcuSocket } = require('./ws');
const { regionInfo } = require('./regions');

// ---------------------------------------------------------------------------
// 凭据只存内存（this.creds），不写日志、不落盘；LCU 仅访问 127.0.0.1。
// ---------------------------------------------------------------------------

class LcuClient extends EventEmitter {
  constructor({ discovery, logger }) {
    super();
    this.discovery = discovery;
    this.log = logger || (() => {});
    this.creds = null;
    this.manualCreds = null;
    this.phase = null;
    this.summoner = null;
    this.region = null;
    this.rankedLcu = null;
    this.ws = null;
    this.connected = false;
    this.timer = null;
    this.ticking = false;
    this.wsRetryAt = 0;
    this.lastError = null;
    this._stopped = false;
  }

  start() {
    this._stopped = false;
    clearTimeout(this.timer);
    const poll = () => {
      this.tick();
      // Discovery stops once connected. Keep the existing game-phase fallback.
      this.timer = setTimeout(poll, this.connected && this.summoner?.puuid ? 2500 :
        !this.connected && this.isBackground?.() ? 30000 : 10000);
    };
    poll();
  }

  stop() {
    this._stopped = true;
    clearTimeout(this.timer);
    this.timer = null;
    this._closeWs();
  }

  async tick() {
    if (this.ticking || this._stopped) return;
    this.ticking = true;
    try {
      if (!this.creds) {
        const c = this.manualCreds || await this.discovery.discover();
        if (c && c.port && c.token) {
          this.creds = c;
          this.source = c.source || (this.manualCreds ? 'manual' : 'unknown');
        } else {
          if (this.connected) this._dropConnection('客户端未运行');
          return;
        }
      }
      // WebSocket supplies phase changes. Keep only a slow health check while subscribed.
      if (this.connected && this.summoner?.puuid && this.wsReady && Date.now() - this.lastHealth < 45000) return;
      this.lastHealth = Date.now();
      let phase;
      try {
        phase = await this.request('GET', '/lol-gameflow/v1/gameflow-phase');
      } catch (e) {
        this._dropConnection(e.statusCode === 401 ? '凭据失效' : '客户端连接中断');
        if (this.manualCreds) this.manualCreds = null;
        this.creds = null;
        return;
      }
      if (!this.connected) {
        await this._onConnected();
      } else if (!this.summoner?.puuid) {
        await this._loadIdentity();
        if (this.summoner?.puuid) this.emit('status', this.status());
      }
      this.setPhase(typeof phase === 'string' ? phase : this.phase);
      if (!this.ws && Date.now() > this.wsRetryAt) this._connectWs();
    } catch (e) {
      this.log('lcu tick: ' + (e && e.message));
    } finally {
      this.ticking = false;
    }
  }

  async _onConnected() {
    this.connected = true;
    this.lastError = null;
    await this._loadIdentity();
    this.emit('connected', this.status());
  }

  _dropConnection(reason) {
    if (!this.connected && !this.creds) return;
    this.connected = false;
    this.lastError = reason || '连接中断';
    this._closeWs();
    this.phase = null;
    this.summoner = null;
    this.rankedLcu = null;
    this.region = null;
    this.creds = null;
    this.emit('disconnected', { reason: this.lastError });
    this.emit('status', this.status());
  }

  _closeWs() {
    const ws = this.ws;
    this.wsReady = false;
    this.ws = null;
    if (ws) {
      ws.removeAllListeners();
      ws.on('error', () => {});
      try { ws.close(); } catch (_) {}
    }
  }

  _connectWs() {
    if (!this.creds || this.ws) return;
    const ws = new LcuSocket({ port: this.creds.port, token: this.creds.token });
    this.ws = ws;
    ws.on('open', () => {
      this.wsReady = true;
      this.log('LCU WebSocket 已连接');
      // 订阅阶段与选人会话事件
      ws.send([5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase']);
      ws.send([5, 'OnJsonApiEvent_lol-champ-select_v1_session']);
    });
    ws.on('message', (msg) => {
      if (!Array.isArray(msg) || msg[0] !== 8) return;
      const uri = msg[1];
      const body = msg[2] || {};
      const data = body.data;
      if (uri === 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase') {
        if (typeof data === 'string') this.setPhase(data);
      } else if (uri === 'OnJsonApiEvent_lol-champ-select_v1_session') {
        this.emit('champSelect', data || null);
      }
    });
    ws.on('error', (e) => {
      this.log('LCU WS 错误: ' + (e && e.message));
    });
    ws.on('close', () => {
      if (this.ws === ws) { this.wsReady = false; this.ws = null; }
      this.wsRetryAt = Date.now() + 3000;
    });
    ws.connect();
  }

  setPhase(phase) {
    const next = phase || 'None';
    if (next === this.phase) return;
    const old = this.phase;
    this.phase = next;
    this.emit('phase', next, old);
    this.emit('status', this.status());
  }

  status() {
    return {
      connected: !!this.connected,
      phase: this.phase,
      source: this.connected ? (this.creds && (this.creds.source || 'unknown')) : null,
      summoner: this.summoner,
      region: this.region ? regionInfo(this.region) : null,
      error: this.connected ? null : (this.lastError || null),
    };
  }

  setManualCreds(port, token) {
    const p = Number(port);
    if (!p || !token) throw new Error('端口与令牌不能为空');
    this.manualCreds = { port: p, token: String(token), source: 'manual', region: null };
    this.creds = null;
    this.connected = false;
    this.lastError = null;
    return this.tick().then(() => this.status());
  }

  clearManual() {
    this.manualCreds = null;
    this.creds = null;
    return this.tick().then(() => this.status());
  }

  async _loadIdentity() {
    let s;
    try {
      s = await this.request('GET', '/lol-summoner/v1/current-summoner');
    } catch (e) {
      if (e.statusCode === 404) { this.summoner = null; return; }
      throw e;
    }
    if (!s || typeof s !== 'object') return;
    const puuid = s.puuid || s.playerUuid || '';
    const gameName = s.gameName || s.displayName || s.name || '';
    let tagLine = s.tagLine || '';
    if (!tagLine && typeof s.displayName === 'string' && s.displayName.includes('#')) {
      const i = s.displayName.lastIndexOf('#');
      tagLine = s.displayName.slice(i + 1);
    }
    this.summoner = {
      puuid,
      gameName,
      tagLine,
      displayName: s.displayName || (tagLine ? `${gameName}#${tagLine}` : gameName),
      riotId: `${gameName}${tagLine ? '#' + tagLine : ''}`,
      summonerId: s.summonerId || null,
      profileIconId: s.profileIconId || 0,
      summonerLevel: s.summonerLevel || 0,
      region: s.rsoPlatformId || s.platformId || null,
    };
    // 大区判定（国服实测：日志 --region=TENCENT 是启动区不是大区，真正大区在登录令牌里）：
    // 1) leagueSessionToken / idToken 内的 reg / cpid（如 CQ100 联盟三区）
    // 2) 召唤师对象上的 rsoPlatformId / platformId
    // 3) 凭据参数里的 region（仅当不是 TENCENT 这种启动区占位值）
    // 4) 兜底 HN1
    let region = await this._detectRegion();
    if (!region) region = this.summoner.region || null;
    const credRegion = this.creds && this.creds.region ? String(this.creds.region).toUpperCase() : null;
    if (!region && credRegion && !/^(TENCENT|PREPBE|PBE_CN)$/.test(credRegion)) region = credRegion;
    if (!region) region = 'HN1';
    this.region = String(region).toUpperCase();
    // 当前段位（LCU 兜底，国服优先走 SGP）
    try {
      const r = await this.request('GET', '/lol-ranked/v1/current-ranked-stats');
      this.rankedLcu = r || null;
    } catch (_) { this.rankedLcu = null; }
  }

  static decodeJwtPayload(token) {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    try {
      return JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    } catch (_) { return null; }
  }

  // 从登录令牌 / 会话里提取大区代码（形如 CQ100 / NJ100 / HN1 / BGP2）
  static regionFromPayload(p) {
    if (!p || typeof p !== 'object') return null;
    const cands = [];
    if (typeof p.reg === 'string') cands.push(p.reg);
    if (p.dat && typeof p.dat.r === 'string') cands.push(p.dat.r);
    if (Array.isArray(p.lol)) {
      for (const x of p.lol) {
        if (!x) continue;
        cands.push(x.cpid, x.pid);
      }
    }
    cands.push(p.cpid, p.pid, p.platformId);
    for (const c of cands) {
      if (typeof c === 'string' && /^[A-Za-z0-9_]{2,10}$/.test(c) && !/^(TENCENT|LOK)$/i.test(c)) return c.toUpperCase();
    }
    return null;
  }

  async _detectRegion() {
    // 1) leagueSessionToken 的 reg（最可靠，2026-12-24 国服实测 CQ100）
    try {
      const lt = await this.getLeagueSessionToken();
      const p = LcuClient.decodeJwtPayload(lt);
      const r = LcuClient.regionFromPayload(p);
      if (r) return r;
    } catch (_) {}
    // 2) /lol-login/v1/session 的 idToken（payload.lol[0].cpid/pid）
    try {
      const s = await this.request('GET', '/lol-login/v1/session');
      const p = LcuClient.decodeJwtPayload(s && s.idToken);
      const r = LcuClient.regionFromPayload(p);
      if (r) return r;
      if (s && (s.rsoPlatformId || s.platformId)) return String(s.rsoPlatformId || s.platformId).toUpperCase();
    } catch (_) {}
    const probes = [
      ['/lol-login/v1/session', (d) => d && (d.platformId || d.region)],
      ['/lol-platform-config/v1/namespaces/LoginDataPacket', (d) => d && (d.platformId || (d.loginDataPacket && d.loginDataPacket.platformId))],
      ['/lol-chat/v1/me', (d) => d && (d.platformId || d.region)],
    ];
    for (const [p, pick] of probes) {
      try {
        const d = await this.request('GET', p);
        const r = pick(d);
        if (r && !/^TENCENT$/i.test(String(r))) return String(r).toUpperCase();
      } catch (_) {}
    }
    return null;
  }

  async refreshIdentity() {
    if (!this.connected) {
      await this.tick();
      return this.status();
    }
    try { await this._loadIdentity(); } catch (_) {}
    return this.status();
  }

  // -------------------------------------------------------------------------
  // HTTP（仅 127.0.0.1:this.creds.port）
  // -------------------------------------------------------------------------
  request(method, apiPath, body, binary=false) {
    return new Promise((resolve, reject) => {
      if (!this.creds) { const e = new Error('LCU 未连接'); e.statusCode = 0; return reject(e); }
      if (!apiPath.startsWith('/')) return reject(new Error('invalid LCU path'));
      const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : null;
      const headers = {
        Authorization: 'Basic ' + Buffer.from('riot:' + this.creds.token).toString('base64'),
        Accept: binary ? 'image/png' : 'application/json',
      };
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
      }
      const req = https.request({
        host: '127.0.0.1',
        port: this.creds.port,
        path: apiPath,
        method,
        rejectUnauthorized: false, // 仅回环
        headers,
      }, (res) => {
        const chunks = [];
        let size=0;
        res.on('error',reject);
        res.on('data', c=>{
          size+=c.length;
          if(binary && size>4194304) return req.destroy(new Error('图标过大'));
          chunks.push(c);
        });
        res.on('end', () => {
          if(binary) return res.statusCode===200 ? resolve(Buffer.concat(chunks)) : reject(Error('LCU '+res.statusCode));
          const raw = Buffer.concat(chunks).toString('utf8');
          let data = raw;
          if (raw) { try { data = JSON.parse(raw); } catch (_) {} }
          if (res.statusCode >= 400) {
            const err = new Error(`LCU ${method} ${apiPath.split('?')[0]} -> ${res.statusCode}`);
            err.statusCode = res.statusCode;
            err.data = data;
            return reject(err);
          }
          resolve(data);
        });
      });
      req.setTimeout(8000, () => req.destroy(new Error('LCU timeout')));
      req.on('error', (err) => reject(err));
      if (payload) req.write(payload);
      req.end();
    });
  }

  async safeGet(apiPath) {
    try { return await this.request('GET', apiPath); } catch (_) { return null; }
  }

  // -------------------------------------------------------------------------
  // 令牌（仅内存）
  // -------------------------------------------------------------------------
  async getEntitlementsToken() {
    const candidates = [
      ['/entitlements/v1/token', (d) => d && (d.accessToken || d.token)],
      ['/lol-rso-auth/v1/authorization/entitlements', (d) => d && (d.accessToken || d.token || (d.entitlements && d.entitlements.accessToken))],
    ];
    for (const [p, pick] of candidates) {
      try {
        const d = await this.request('GET', p);
        const t = pick(d);
        if (t) return t;
      } catch (_) {}
    }
    return null;
  }

  async getLeagueSessionToken() {
    try {
      const d = await this.request('GET', '/lol-league-session/v1/league-session-token');
      if (typeof d === 'string') return d.replace(/^"|"$/g, '');
      if (d && typeof d === 'object') return d.leagueSessionToken || d.accessToken || d.token || d.sessionToken || null;
    } catch (_) {}
    // 兜底：部分版本放在 rso-auth 授权体里
    try {
      const d = await this.request('GET', '/lol-rso-auth/v1/authorization');
      if (d && typeof d === 'object') {
        const s = JSON.stringify(d);
        const m = /"leagueSessionToken"\s*:\s*"([^"]+)"/.exec(s);
        if (m) return m[1];
      }
    } catch (_) {}
    return null;
  }
}

module.exports = { LcuClient };
