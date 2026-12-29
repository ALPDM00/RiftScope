/* 渲染层 API：统一信封解包 + 会话内缓存（切回我方/对方不重复请求） */
(function () {
  const RS = (window.RS = window.RS || {});
  const invoke = RS.util.invoke;

  class SessionCache extends Map {
    constructor(limit, ttl) { super(); this.limit = limit; this.ttl = ttl; this.expiry = new Map(); }
    clear() { this.expiry.clear(); super.clear(); }
    delete(k) { this.expiry.delete(k); return super.delete(k); }
    has(k) {
      if (Date.now() >= this.expiry.get(k)) this.delete(k);
      return super.has(k);
    }
    get(k) { return this.has(k) ? super.get(k) : undefined; }
    set(k, value) {
      this.delete(k);
      this.expiry.set(k, Date.now() + this.ttl);
      super.set(k, value);
      if (this.size > this.limit) this.delete(this.keys().next().value);
      return this;
    }
  }
  const cache = {
    history: new SessionCache(48,120000),   // key -> { at, value }
    ranked: new SessionCache(160,300000),    // puuid -> { at, value }
    summoners: new SessionCache(320,1800000), // puuid -> value
    details: new SessionCache(60,1800000),   // gameId -> value
  };
  const HISTORY_TTL = 120 * 1000;
  const RANKED_TTL = 5 * 60 * 1000;

  async function mapPool(items, limit, fn) {
    const out = new Array(items.length);
    let idx = 0;
    const worker = async () => {
      while (idx < items.length) {
        const i = idx++;
        try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: e }; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length || 1) }, worker));
    return out;
  }

  async function history(puuid, startIndex = 0, count = 20, force = false) {
    if (!puuid) throw new Error('缺少 PUUID');
    const key = `${puuid}:${startIndex}:${count}`;
    const hit = cache.history.get(key);
    if (!force && hit && Date.now() - hit.at < HISTORY_TTL) return hit.value;
    const value = await invoke('sgp:history', { puuid, startIndex, count, force });
    cache.history.set(key, { at: Date.now(), value });
    return value;
  }

  async function ranked(puuid, force = false) {
    if (!puuid) return { ok: false, error: '缺少 PUUID', solo: null, flex: null };
    const hit = cache.ranked.get(puuid);
    if (!force && hit && Date.now() - hit.at < RANKED_TTL) return hit.value;
    let value;
    try {
      value = await invoke('sgp:ranked', { puuid, force });
    } catch (e) {
      // 明确区分“接口不可读”与“未定级”：失败时不伪造未定级
      value = { ok: false, error: e.message || '段位暂不可读', code: e.code || 'ERR', solo: null, flex: null };
    }
    cache.ranked.set(puuid, { at: Date.now(), value });
    return value;
  }

  async function summoners(puuids, force = false) {
    const ids = Array.from(new Set((puuids || []).filter((x) => typeof x === 'string' && x.length > 10)));
    const missing = [];
    if (force) cache.summoners.clear();
    for (const id of ids) if (!cache.summoners.has(id)) missing.push(id);
    const out = {};
    for (const id of ids) if (cache.summoners.has(id)) out[id] = cache.summoners.get(id);
    if (missing.length) {
      // 分块请求，避免单次 body 过大
      for (let i = 0; i < missing.length; i += 40) {
        const chunk = missing.slice(i, i + 40);
        try {
          const got = await invoke('sgp:summoners', { puuids: chunk });
          for (const id of chunk) {
            if (got && got[id]) {
              cache.summoners.set(id, got[id]);
              out[id] = got[id];
            }
          }
        } catch (e) {
          // 单块失败不影响其他块；调用方用对局内名字兜底
        }
      }
    }
    return out;
  }

  async function search(gameName, tagLine) {
    const s = await invoke('summoner:search', { gameName, tagLine });
    if (s && s.puuid) cache.summoners.set(s.puuid, s);
    return s;
  }

  async function matchDetail(gameId) {
    const key = String(gameId);
    if (cache.details.has(key)) return cache.details.get(key);
    const d = await invoke('match:detail', { gameId });
    cache.details.set(key, d);
    if (cache.details.size > 60) cache.details.delete(cache.details.keys().next().value);
    return d;
  }

  RS.api = {
    cache, mapPool,
    getState: () => invoke('app:state'),
    refreshIdentity: () => invoke('lcu:refresh'),
    setManual: (port, token) => invoke('lcu:setManual', { port, token }),
    clearManual: () => invoke('lcu:clearManual'),
    history, ranked, summoners, search, matchDetail,
    ongoing: (refresh=false) => invoke('ongoing:get', {refresh}),
    checkReminders: (players, meta) => invoke('reminders:check', { players, meta }),
    watchedList: () => invoke('watched:list'),
    watchedAdd: (player, note) => invoke('watched:add', { player, note }),
    watchedUpdate: (puuid, note, tags) => invoke('watched:update', { puuid, note, tags }),
    watchedRemove: (puuid) => invoke('watched:remove', { puuid }),
    encountersList: () => invoke('encounters:list'),
    getSettings: () => invoke('settings:get'),
    saveSettings: (patch) => invoke('settings:save', patch),
    refreshDdragon: () => invoke('ddragon:refresh'),
    reportFriends: () => invoke('report:friends'),
    reportFetch: (payload) => invoke('report:fetch', payload),
    exportReport: (payload) => invoke('export:report', payload),
    popupGet: (id) => invoke('popup:get', { id }),
    popupAction: (action, payload) => invoke('popup:action', { action, payload }),
    mockTrigger: (type) => window.rift.send('mock:trigger', type),
  };

  // 悬停高光跟随（GlareHover / SpotlightCard 原生移植）
  document.addEventListener('pointermove', (e) => {
    const g = e.target.closest('.glare, .spot');
    if (!g) return;
    const r = g.getBoundingClientRect();
    g.style.setProperty('--gx', ((e.clientX - r.left) / r.width * 100).toFixed(1) + '%');
    g.style.setProperty('--gy', ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%');
  });
})();
