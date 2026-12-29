'use strict';

const https = require('https');
const { regionInfo, isAllowedSgpHost, SGP_PORT } = require('./regions');
const {
  normalizeHistory, normalizeRankedPayload, normalizeSummonerBatch, normalizeMatch, extractGames,
} = require('./normalize');

// ---------------------------------------------------------------------------
// SGP 客户端（国服按大区）：令牌只在内存，主机名白名单 *.lol.qq.com，
// 严格校验证书，不跟随重定向，不把令牌或响应原文写入日志。
// ---------------------------------------------------------------------------

function sgpError(message, code, statusCode) {
  const e = new Error(message);
  e.code = code || 'SGP_ERROR';
  if (statusCode) e.statusCode = statusCode;
  return e;
}

class SgpClient {
  constructor({ lcu, logger }) {
    this.lcu = lcu;
    this.log = logger || (() => {});
    this.tokens = { ent: { value: null, at: 0 }, league: { value: null, at: 0 } };
    this.cache = new Map(); // 简单内存缓存：key -> {at, value}
  }

  regionId() {
    if (this.lcu && this.lcu.region) return String(this.lcu.region).toUpperCase();
    const st = this.lcu && this.lcu.status && this.lcu.status();
    return st && st.region ? st.region.id : null;
  }

  _region(override) {
    const id = override ? String(override).toUpperCase() : this.regionId();
    if (!id) throw sgpError('未连接客户端，无法确定大区', 'NO_REGION');
    const info = regionInfo(id);
    if (!info.host || !isAllowedSgpHost(info.host)) throw sgpError('大区节点不在白名单内', 'BAD_HOST');
    return info;
  }

  async _token(kind, force) {
    const k = kind === 'league' ? 'league' : 'ent';
    const slot = this.tokens[k];
    const TTL = 8 * 60 * 1000;
    if (!force && slot.value && Date.now() - slot.at < TTL) return slot.value;
    let v = null;
    try {
      v = kind === 'league' ? await this.lcu.getLeagueSessionToken() : await this.lcu.getEntitlementsToken();
    } catch (_) { v = null; }
    if (!v) {
      slot.value = null;
      throw sgpError(kind === 'league' ? '无法读取 leagueSessionToken（请确认客户端已登录）' : '无法读取 entitlements token（请确认客户端已登录）', 'NO_TOKEN');
    }
    slot.value = v;
    slot.at = Date.now();
    return v;
  }

  clearTokens() {
    this.tokens.ent = { value: null, at: 0 };
    this.tokens.league = { value: null, at: 0 };
  }

  // 低层请求：仅发往 *.lol.qq.com:21019，校验证书，禁重定向。
  // 国服大区存在新旧两种节点命名（-k8s-sgp / -sgp），按 hosts 顺序尝试，成功者记忆。
  async _raw(opts) {
    const info = opts.info;
    let hosts = (info && Array.isArray(info.hosts) && info.hosts.length) ? info.hosts.slice() : (info && info.host ? [info.host] : []);
    hosts = hosts.filter((h) => isAllowedSgpHost(h));
    if (!hosts.length) throw sgpError('主机名不在白名单内', 'BAD_HOST');
    if (this.hostCache && hosts.includes(this.hostCache)) {
      hosts = [this.hostCache].concat(hosts.filter((h) => h !== this.hostCache));
    }
    let lastErr = null;
    for (const host of hosts) {
      try {
        const r = await this._rawTo(host, opts);
        this.hostCache = host;
        return r;
      } catch (e) {
        lastErr = e;
        if (e && e.retryHost) { this.log('SGP 节点不可达，换下一个: ' + host); continue; }
        throw e;
      }
    }
    throw lastErr;
  }

  _rawTo(host, { info, path, method = 'GET', token, tokenKind = 'ent', body }) {
    return new Promise((resolve, reject) => {
      if (!isAllowedSgpHost(host)) return reject(sgpError('主机名不在白名单内', 'BAD_HOST'));
      let payload = null;
      if (body !== undefined) {
        payload = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
      }
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Accept-Encoding': 'identity',
        'User-Agent': 'RiftScope/1.0',
      };
      if (tokenKind === 'ent') headers['x-akari-token-type'] = 'entitlements';
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
      }
      const req = https.request({
        host,
        port: (info && info.port) || SGP_PORT,
        servername: host,
        path,
        method,
        headers,
        rejectUnauthorized: true, // SGP 必须验证证书
        agent: false,
      }, (res) => {
        // 禁重定向：3xx 直接视为错误，不向 Location 发请求
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return reject(sgpError(`SGP 返回重定向（已拒绝跟随）`, 'REDIRECT', res.statusCode));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode >= 400) {
            const err = sgpError(`SGP ${res.statusCode}`, res.statusCode === 401 || res.statusCode === 403 ? 'AUTH' : 'HTTP', res.statusCode);
            err.bodyPreview = text.slice(0, 120);
            return reject(err);
          }
          if (!text) return resolve(null);
          try { resolve(JSON.parse(text)); } catch (_) { resolve(text); }
        });
      });
      req.setTimeout(15000, () => req.destroy(sgpError('SGP 请求超时', 'TIMEOUT')));
      req.on('error', (err) => {
        const e = sgpError('SGP 网络错误: ' + err.message, err.code === 'TIMEOUT' ? 'TIMEOUT' : 'NET');
        // 仅 DNS / 连接类失败才换节点重试；超时不重试
        if (e.code === 'NET') e.retryHost = true;
        reject(e);
      });
      if (payload) req.write(payload);
      req.end();
    });
  }

  async _withToken(kind, fn) {
    let token = await this._token(kind, false);
    try {
      return await fn(token);
    } catch (e) {
      if (e && e.code === 'AUTH') {
        token = await this._token(kind, true);
        return await fn(token);
      }
      throw e;
    }
  }

  _enc(s) { return encodeURIComponent(String(s)); }

  // GET /match-history-query/v1/products/lol/player/{puuid}/SUMMARY?startIndex=N&count=20
  async history(puuid, startIndex = 0, count = 20, regionOverride) {
    if (!puuid) throw sgpError('缺少 PUUID', 'BAD_ARG');
    const info = this._region(regionOverride);
    const path = `/match-history-query/v1/products/lol/player/${this._enc(puuid)}/SUMMARY?startIndex=${Number(startIndex) || 0}&count=${Number(count) || 20}`;
    const resp = await this._withToken('ent', (token) => this._raw({ info, path, token, tokenKind: 'ent' }));
    const games = normalizeHistory(resp, puuid, { platformId: info.id, source: 'sgp' });
    const rawCount = extractGames(resp).length;
    return { ok: true, games, rawCount, startIndex: Number(startIndex) || 0, count: Number(count) || 20, region: info.id, source: 'sgp' };
  }

  // GET /leagues-ledge/v2/rankedStats/puuid/{puuid}，Bearer leagueSessionToken
  async ranked(puuid, regionOverride) {
    if (!puuid) throw sgpError('缺少 PUUID', 'BAD_ARG');
    const info = this._region(regionOverride);
    const path = `/leagues-ledge/v2/rankedStats/puuid/${this._enc(puuid)}`;
    const resp = await this._withToken('league', (token) => this._raw({ info, path, token, tokenKind: 'league' }));
    return normalizeRankedPayload(resp);
  }

  // POST /summoner-ledge/v1/regions/{subId}/summoners/puuids（body 为 PUUID 数组）
  async summoners(puuids, regionOverride) {
    const ids = Array.from(new Set((puuids || []).filter((x) => typeof x === 'string' && x.length > 10)));
    if (!ids.length) return {};
    const info = this._region(regionOverride);
    const path = `/summoner-ledge/v1/regions/${this._enc(info.id)}/summoners/puuids`;
    let resp;
    try {
      resp = await this._withToken('league', (token) => this._raw({ info, path, method: 'POST', token, tokenKind: 'league', body: ids }));
    } catch (e) {
      // 极少数环境 leagueSessionToken 不适用，降级 entitlements 再试一次（仍走同一白名单主机）
      if (e && e.code === 'AUTH') {
        resp = await this._withToken('ent', (token) => this._raw({ info, path, method: 'POST', token, tokenKind: 'ent', body: ids }));
      } else {
        throw e;
      }
    }
    return normalizeSummonerBatch(resp);
  }

  // 单场 SUMMARY（SGP）：/match-history-query/v1/products/lol/{subId}_{gameId}/SUMMARY
  async matchSummary(gameId, regionOverride) {
    const info = this._region(regionOverride);
    const path = `/match-history-query/v1/products/lol/${this._enc(info.id)}_${this._enc(gameId)}/SUMMARY`;
    const resp = await this._withToken('ent', (token) => this._raw({ info, path, token, tokenKind: 'ent' }));
    if (!resp) return null;
    const raw = resp.json || (resp.game && (resp.game.json || resp.game)) || resp;
    return normalizeMatch(raw, { platformId: info.id, source: 'sgp' });
  }

}

module.exports = { SgpClient };
