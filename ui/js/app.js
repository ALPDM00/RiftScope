/* RiftScope 观峡 · 主渲染层 */
(function () {
  const RS = window.RS;
  const U = RS.util;
  const api = RS.api;
  const esc = U.esc;

  const REGION_LIST = ['HN1', 'HN10', 'BGP2', 'NJ100', 'GZ100', 'CQ100', 'TJ100', 'TJ101', 'PBE', 'PREPBE'];
  const REGION_NAMES = { HN1: '艾欧尼亚', HN10: '黑色玫瑰', BGP2: '峡谷之巅', NJ100: '联盟一区', GZ100: '联盟二区', CQ100: '联盟三区', TJ100: '联盟四区', TJ101: '联盟五区', PBE: '体验服', PREPBE: '体验服' };

  const S = {
    state: null, meta: null, settings: {}, scoreCfg: null, savedScoreCfg: null,
    scoreInit: false, view: '', profile: emptyProfile(), ongoing: emptyOngoing(),
    detail: emptyDetail(), records: { tab: 'watched', list: [] },
    lists: { watched: [], encounters: [], loaded: false },
    report: { open: false, period: 'week', anchor: Date.now(), loading: false, html: '', error: null, range: null, progress: null, requestId: 0, key: '' },
    search: { history: [], show: false },
    modal: null, _profileToken: 0, _detailToken: 0,
    _ongoingLimiter: makeLimiter(2), _detailRankLimiter: makeLimiter(2),
  };

  // ── 基础小工具 ───────────────────────────────────────────────────
  function deepClone(o) { return JSON.parse(JSON.stringify(o)); }
  function makeLimiter(max) {
    let active = 0; const queue = [];
    const next = () => {
      if (active >= max || !queue.length) return;
      active++;
      const { fn, resolve, reject } = queue.shift();
      Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); });
    };
    return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
  }
  function emptyProfile() {
    return { puuid: null, isSelf: true, info: {}, loading: false, error: null, games: [], ranked: null, mode: 'all', warnings: [], token: 0 };
  }
  function emptyOngoing() {
    return { phase: 'None', ready: false, data: null, side: 'teamOne', players: {}, summoners: {}, batchLoaded: false, pending: false, timeoutMsg: null, pendingSince: 0 };
  }
  function emptyDetail() {
    return { gameId: null, focusPuuid: null, data: null, loading: false, error: null, ranks: {} };
  }
  function mergeScoreCfg(saved) {
    const cfg = deepClone(RS.SCORE);
    if (saved && typeof saved === 'object') {
      if (saved.weights) for (const k of Object.keys(cfg.weights)) if (saved.weights[k] != null && isFinite(Number(saved.weights[k]))) cfg.weights[k] = Number(saved.weights[k]);
      if (saved.baselines) for (const k of Object.keys(cfg.baselines)) if (saved.baselines[k] != null && isFinite(Number(saved.baselines[k]))) cfg.baselines[k] = Number(saved.baselines[k]);
      if (saved.winBonus != null && isFinite(Number(saved.winBonus))) cfg.winBonus = Number(saved.winBonus);
    }
    // themes not needed; keep defaults for grades
    return cfg;
  }
  function selfInfo() {
    const lcu = S.state && S.state.lcu;
    if (!lcu || !lcu.connected || !lcu.summoner) return null;
    const s = lcu.summoner;
    return { puuid: s.puuid, gameName: s.gameName, tagLine: s.tagLine, riotId: s.riotId || `${s.gameName}#${s.tagLine}`, profileIconId: s.profileIconId, summonerLevel: s.summonerLevel, region: s.region, self: true };
  }
  function currentRegion() {
    const r = S.state && S.state.region;
    if (r && r.id) return r;
    const si = selfInfo();
    if (si && si.region) return { id: si.region, name: REGION_NAMES[si.region] || si.region };
    return { id: '', name: '' };
  }
  function metaSafe() {
    return S.meta || { ready: false, champions: { byId: {}, byAlias: {} }, items: {}, runes: {}, runeTrees: {} };
  }
  function watchedMap() {
    const m = {};
    for (const w of S.lists.watched) m[w.puuid] = w;
    return m;
  }
  function refreshWatchedMap() { S._watched = watchedMap(); }

  // ── 启动 ─────────────────────────────────────────────────────────
  async function boot() {
    initChrome();
    bindGlobalEvents();
    applyReducedMotion();
    initRiftListeners();
    try {
      const st = await api.getState();
      // 仅在启动时恢复外观。连接状态消息可能携带切换前的设置快照。
      if (st.settings?.theme) RS.theme.syncFromSettings(st.settings.theme, false);
      applyState(st);
    } catch (e) { U.toast('初始化失败：' + (e.message || e), 'error', 4200); }
    if (!selfInfo() && !S.view) switchView('profile', { skipPixel: true });
    window.dispatchEvent(new Event('rift-ready'));
    await refreshLists();
    const live = await api.ongoing().catch(() => null);
    if (live?.ready) await onOngoingUpdate(live);
    else if (['ChampSelect','InProgress'].includes(S.state?.lcu?.phase)) beginRoster(S.state.lcu.phase);
    else if (selfInfo()) loadProfile(selfInfo(), { skipPixel: true }).catch(e => U.toast(e.message,'error'));
    else if (!S.view) switchView('profile', { skipPixel: true });
    if (!S.meta || !S.meta.ready) pollMeta();
    window.rift.send('win:ready');
  }

  function applyReducedMotion() {
    if (U.reducedMotion()) document.body.classList.add('reduced-motion');
  }

  function applyState(st) {
    const prevConnected = S.state && S.state.lcu && S.state.lcu.connected;
    S.state = st || {};
    if (st && st.ddragon) {S.meta=st.ddragon; U.applyResources(S.meta);}
    if (st && st.settings) {
      S.settings = st.settings;
      S.search.history = Array.isArray(st.settings.history) ? st.settings.history : [];
      if (!S.scoreInit) {
        S.scoreCfg = mergeScoreCfg(st.settings.score);
        S.savedScoreCfg = deepClone(S.scoreCfg);
        S.scoreInit = true;
      }
    }
    updateChrome();
  }

  function pollMeta() {
    let tries = 0;
    const t = setInterval(async () => {
      if (document.hidden) return;
      tries++;
      if (S.meta && S.meta.ready) { clearInterval(t); return; }
      if (tries > 40) { clearInterval(t); return; }
      try {
        const st = await api.getState();
        if (st.ddragon && st.ddragon.ready) {
          S.meta = st.ddragon; U.applyResources(S.meta); S.state = Object.assign({}, S.state, { lcu: st.lcu, ddragon: st.ddragon });
          clearInterval(t); renderCurrent();
        }
      } catch (_) {}
    }, 1500);
  }

  // ── 顶栏/标签 ────────────────────────────────────────────────────
  const isWorlds = () => RS.theme.current === 'worlds-2022';

  function initChrome() {
    const set = (id, icon) => { const el = document.getElementById(id); if (el) el.innerHTML = window.RS_ICONS[icon] || ''; };
    set('btnMin', 'minus'); set('btnMax', 'square'); set('btnClose', 'cross');
    document.getElementById('btnMin').addEventListener('click', () => window.rift.send('win:minimize'));
    document.getElementById('btnMax').addEventListener('click', () => window.rift.send('win:toggleMax'));
    document.getElementById('btnClose').addEventListener('click', () => window.rift.send('win:close'));
    window.rift.on('win:maximized', (isMax) => { const b = document.getElementById('btnMax'); b.innerHTML = window.RS_ICONS[isMax ? 'square' : 'square'] || ''; b.title = isMax ? '还原' : '最大化'; });
    const brand = document.getElementById('brandBtn');
    if (brand) brand.addEventListener('click', (e) => { e.preventDefault(); const p = document.querySelector('.tab[data-tab="profile"]'); if (p) p.click(); });
    // 搜索历史下拉
    const input = document.getElementById('searchInput');
    input.addEventListener('focus', () => showSearchHist(true));
    input.addEventListener('blur', () => setTimeout(() => showSearchHist(false), 160));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } if (e.key === 'Escape') { input.blur(); } });
    document.getElementById('searchBtn').addEventListener('click', doSearch);
  }

  function updateChrome() {
    const st = S.state || {};
    const lcu = st.lcu || {};
    const pill = document.getElementById('connPill');
    const txt = document.getElementById('connText');
    if (!pill) return;
    pill.classList.remove('on', 'game');
    const phase = lcu.phase || 'None';
    if (lcu.connected) {
      pill.classList.add('on');
      if (['InProgress', 'ChampSelect', 'GameStart', 'PreEndOfGame', 'EndOfGame', 'WaitingForStats'].includes(phase)) pill.classList.add('game');
      const region = currentRegion();
      const id = region.id || (typeof lcu.region === 'string' ? lcu.region : lcu.region?.id);
      const name = region.name || REGION_NAMES[id] || lcu.region?.name;
      txt.textContent = [name, id !== name && id].filter(Boolean).join(' · ') || '已连接';
      pill.title = `凭据来源：${lcu.source || 'unknown'} · 点击查看连接方式`;
    } else {
      txt.textContent = '正在连接';
      pill.title = (lcu.error ? lcu.error + ' · ' : '') + '点击查看连接方式';
    }
    const pn = document.getElementById('demoActions');
    if (pn) {
      let s = '';
      if (st.mock) {
        s = `<span class="badge-pill gold">演示模式</span><button class="btn sm" data-act="mock-postgame">模拟结算</button><button class="btn sm" data-act="mock-ongoing">模拟开局</button><button class="btn sm" data-act="mock-end">模拟结束</button>`;
      }
      pn.innerHTML = s && isWorlds()
        ? `<details><summary>演示模式</summary><div>${s}</div></details>` : s;
    }
    updateChromeTabsOnly();
  }
  function activeTabKey() {
    return S.view === 'detail' || S.view === 'records' || S.view === 'ongoing' || S.view === 'report' || S.view === 'preferences' || S.view === 'theme' ? S.view : 'profile';
  }

  function showSearchHist(show) {
    S.search.show = !!show;
    const box = document.getElementById('searchHist');
    if (!box) return;
    const hist = S.search.history || [];
    if (!show || !hist.length) { box.classList.remove('show'); return; }
    box.innerHTML = `<div class="sh-title">最近搜索</div>` + hist.slice(0, 6).map((h) => `<button type="button" data-act="search-history" data-idx="${hist.indexOf(h)}">${U.icon('clock', 'ic-sm')}<span>${esc(h.riotId || `${h.gameName}#${h.tagLine}`)}</span><small>${esc(h.region || '')}</small></button>`).join('');
    box.classList.add('show');
  }

  async function doSearch() {
    const input = document.getElementById('searchInput');
    const raw = (input.value || '').trim();
    if (!raw) return;
    let gameName = raw, tagLine = '';
    const i = raw.lastIndexOf('#');
    if (i > 0) { gameName = raw.slice(0, i).trim(); tagLine = raw.slice(i + 1).trim(); }
    if (!gameName || !tagLine) { U.toast('请输入完整的 名字#Tag（国服按完整 Riot ID 查询）', 'error'); return; }
    const btn = document.getElementById('searchBtn');
    if (btn) { btn.disabled = true; btn.textContent = '查询中'; }
    try {
      const s = await api.search(gameName, tagLine);
      if (!s || !s.puuid) throw new Error('未找到该玩家');
      addSearchHistory({ gameName: s.gameName || gameName, tagLine: s.tagLine || tagLine, riotId: `${s.gameName || gameName}#${s.tagLine || tagLine}`, puuid: s.puuid, region: currentRegion().id || s.region || '', profileIconId: s.profileIconId, at: Date.now() });
      showSearchHist(false);
      input.blur();
      if (selfInfo() && selfInfo().puuid === s.puuid) { await loadProfile(selfInfo()); }
      else await loadProfile(Object.assign({}, s, { source: 'search' }));
    } catch (e) {
      U.toast(e.message || '查询失败', 'error', 3600);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '查询'; }
    }
  }

  function addSearchHistory(entry) {
    const hist = (S.search.history || []).filter((h) => !(h.puuid === entry.puuid || (h.riotId || '').toLowerCase() === (entry.riotId || '').toLowerCase()));
    hist.unshift(entry);
    S.search.history = hist.slice(0, 8);
    S.settings.history = S.search.history;
    api.saveSettings({ history: S.search.history }).catch(() => {});
  }

  // ── 视图切换 ─────────────────────────────────────────────────────
  let pageMotion;
  function switchView(view, opts = {}) {
    const host = document.getElementById('view');
    if (!host) return;
    const same = S.view === view;
    const tabs = [...document.querySelectorAll('.tab')].map(t => t.dataset.tab);
    const direction = tabs.indexOf(view) < tabs.indexOf(S.view) ? -1 : 1;
    if (!same) {
      pageMotion?.cancel();
      document.getElementById('main').scrollTop = 0;
    }
    S.view = view;
    updateChromeTabsOnly();
    renderCurrent();
    // Animate the persistent host so late data can replace its contents safely.
    if (!same && !U.reducedMotion() && !document.querySelector('.theme-fading')) {
      const edge = direction > 0 ? '0 100% 0 0' : '0 0 0 100%';
      pageMotion = host.animate(isWorlds() ? [
        { clipPath: 'inset(' + edge + ')', transform: 'translateX(' + direction * 12 + 'px)' },
        { clipPath: 'inset(0)', transform: 'none' }
      ] : [
        { opacity: 0, transform: `translateX(${direction * 22}px)` },
        { opacity: 1, transform: 'translateX(0)' }
      ], { duration: 280, easing: 'cubic-bezier(.2,.75,.25,1)' });
    }
  }
  function updateChromeTabsOnly() {
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t.dataset.tab === activeTabKey();
      t.classList.toggle('active', active);
      if (active) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
  }
  function renderCurrent() {
    const host = document.getElementById('view');
    if (!host) return;
    const reveal = isWorlds() && S.view === 'profile' && !host.querySelector('.w22-art') && !U.reducedMotion();
    host.dataset.view = S.view;
    host.innerHTML = renderViewHtml(S.view);
    RS.worlds.mount(host);
    if (reveal) host.querySelector('.w22-art')?.classList.add('w22-reveal');
    afterRender(S.view);
  }
  function renderViewHtml(view) {
    if (view === 'profile') return profileViewHtml();
    if (view === 'ongoing') return ongoingViewHtml();
    if (view === 'detail') return detailViewHtml();
    if (view === 'records') return recordsViewHtml();
    if (view === 'report') return reportViewHtml();
    if (view === 'preferences') return RS.theme.preferencesHtml(S.settings.closeAction,S.settings.startMaximized,S.settings.memorySaver);
    if (view === 'theme') return RS.theme.pageHtml();
    return '';
  }
  async function resourceStatus(data) {
    const root=document.getElementById('gameResources');
    if(!root) return;
    const note=root.querySelector('[role=status]');
    try {
      const r=data || await U.invoke('resources:status');
      if(!root.isConnected) return;
      const date=ms=>ms ? '更新于 '+U.fmtDate(ms) : '内置资源';
      root.querySelector('.resource-info').textContent=[
        '英雄 '+r.champions+' · 符文 '+r.runes+'　 Data Dragon '+(r.version || '—')+'　'+date(r.updated),
        '装备 '+r.itemCount+'　'+r.itemSource+'　'+date(r.itemTime || r.updated),
        '海克斯 '+r.count+'　'+r.source+'　'+date(r.hexTime)
      ].join('\n');
      const auto=root.querySelector('[data-act=resource-auto]');
      auto.setAttribute('aria-pressed',String(r.auto));
      auto.textContent=r.auto?'自动更新已开启':'自动更新已关闭';
      root.querySelectorAll('[data-act=resource-refresh],[data-act=resource-repair]').forEach(b=>b.disabled=r.running);
      note.textContent=r.message || '优先使用客户端装备与海克斯，下架资源保留 7 天后自动清理。';
    } catch(e) { note.textContent=e.message; }
  }

  function afterRender(view) {
    // 量化线场主题：线条化 ID 卡 + 线条画图表（canvas 线场引擎），其余情况不挂载
    if (view === 'theme' || view === 'preferences') RS.theme.syncControls();
    if (view==='preferences') {
      resourceStatus();
      const label = document.getElementById('releaseVersion');
      U.invoke('release:info').then(info=>{
        if (!label?.isConnected) return;
        label.textContent = '观峡 v'+info.version;
        document.querySelector('[data-act=release-check]').disabled = !info.enabled;
        if (!info.enabled) document.getElementById('releaseStatus').textContent='尚未配置 GitHub 发布仓库';
      }).catch(()=>{});
    }
    clearTimeout(rankTimer);
    if (view === 'detail' && document.getElementById('matchRanking')) {
      updateRanking(S.detail.metric || 'damage');
    }
    if (RS.linefield) RS.linefield.destroy();
    if (view === 'profile' && RS.linefield && RS.theme && RS.theme.current === 'quantized-line-field' && S._qlfData) {
      RS.linefield.attach(S._qlfData);
    }
  }

  // ── 主页：数据加载 ───────────────────────────────────────────────
  // 保留进入他人主页前的视图和筛选；刷新当前玩家时不增加历史。
  const profileHistory = [];
  async function returnFromProfile() {
    const prev = profileHistory.pop();
    if (!prev) return onTabClick('profile');
    S.profile = prev.profile;
    S._comp = null;
    if (prev.detail) S.detail = prev.detail;
    if (prev.profile.loading) {
      await loadProfile(prev.profile.info, {noSwitch:true, restoring:true});
    }
    switchView(prev.view);
    document.getElementById('main').scrollTop = prev.scroll;
  }

  async function loadProfile(target, opts = {}) {
    if (!target || !target.puuid) return;
    const puuid = target.puuid;
    const si = selfInfo();
    const isSelf = !!(si && si.puuid === puuid);
    const info = Object.assign({}, target, { puuid });
    if (isSelf) Object.assign(info, { gameName: si.gameName, tagLine: si.tagLine, riotId: si.riotId, profileIconId: si.profileIconId || info.profileIconId, self: true });
    const previous = S.profile;
    if (!opts.restoring && !opts.quiet && !opts.keepView && !opts.noSwitch) {
      if (isSelf) profileHistory.length = 0;
      else if (S.view && (S.view !== 'profile' || previous.puuid !== puuid)) {
        profileHistory.push({view:S.view, profile:previous,
          detail:S.view==='detail' ? S.detail : null,
          scroll:document.getElementById('main').scrollTop});
        if (profileHistory.length > 12) profileHistory.shift();
      }
    }
    const token = ++S._profileToken;
    S.profile = { puuid, isSelf, info, loading: true, error: null, games: [], ranked: null, mode: RS.QUEUE_GROUPS.find(g => g.key === S.settings.profileMode)?.key || 'all', warnings: [], token };
    if (!opts.quiet) {
      if (opts.noSwitch || (S.view === 'profile' && opts.keepView)) renderCurrent();
      else switchView('profile');
    }
    const force = !!opts.force;
    const [p0, rk] = await Promise.allSettled([
      api.history(puuid, 0, 20, force),
      api.ranked(puuid, force),
    ]);
    if (S.profile.token !== token) return;
    if (p0.status === 'rejected' && opts.quiet && previous.puuid === puuid) {
      S.profile = previous;
      if (S.view === 'profile') renderCurrent();
      return;
    }
    if (p0.status === 'rejected') {
      S.profile.loading = false;
      S.profile.error = (p0.reason && p0.reason.message) || '战绩读取失败';
      renderCurrent(); return;
    }
    const res0 = p0.value || {};
    const warnings = [];
    const history = new RS.MatchHistory(puuid);
    history.accept(res0);
    if (res0.warning) warnings.push(res0.warning);
    else if (res0.fallback) warnings.push('SGP 不可用，已回退客户端最近 20 场（可能不完整）');
    // 第二批用于近 20 场与此前 20 场的对比。再早的战绩由用户翻页时读取。
    if (!history.done) {
      try { history.accept(await api.history(puuid, history.offset, 20, force)); }
      catch { history.retry = true; }
      if (S.profile.token !== token) return;
    }
    if (opts.latest) history.append([opts.latest]);
    S.profile.history = history;
    S.profile.games = history.games;
    S.profile.updatedAt = Date.now();
    S.profile.warnings = warnings;
    if (res0.games?.length && !history.games.length) warnings.push('战绩响应缺少玩家身份标识，无法匹配本人数据');
    S.profile.ranked = rk.status === 'fulfilled' ? rk.value : { ok: false, error: (rk.reason && rk.reason.message) || '段位暂不可读', solo: null, flex: null };
    S.profile.loading = false;
    if (S.view === 'profile') renderCurrent();
    // 补全缺失的昵称/头像（批量接口失败时使用已有信息）
    if (!info.gameName || !info.profileIconId || !info.tagLine) {
      api.summoners([puuid]).then((map) => {
        const s = map[puuid];
        if (s && S.profile.token === token && S.profile.puuid === puuid) {
          S.profile.info = Object.assign({}, S.profile.info, s, { puuid });
          if (S.view === 'profile') renderCurrent();
        }
      }).catch(() => {});
    }
    if (isSelf && (S.settings.lastPlayer?.puuid!==puuid || S.settings.lastPlayer.gameName!==info.gameName || S.settings.lastPlayer.tagLine!==info.tagLine)) {
      S.settings.lastPlayer = { puuid, gameName: info.gameName, tagLine: info.tagLine };
      api.saveSettings({ lastPlayer: S.settings.lastPlayer }).catch(() => {});
    }
  }

  function inModeGroup(g, gd) {
    if (!gd || gd.key === 'all') return true;
    if (gd.category && g.queueCategory === gd.category) return true;
    if (gd.ids && gd.ids.includes(Number(g.queueId))) return true;
    if (gd.queueTypes && gd.queueTypes.includes(String(g.queueType || '').toUpperCase())) return true;
    return false;
  }

  async function changeMatchPage(direction) {
    const pf = S.profile;
    const history = pf.history;
    if (!history || history.busy) return;
    const group = RS.QUEUE_GROUPS.find(g=>g.key===pf.mode);
    const active = () => S.profile===pf && S.view==='profile' && pf.mode===group.key;
    const matches = g=>inModeGroup(g,group);
    const startPage = history.page;
    if (direction==='prev') history.page = Math.max(0,history.page-1);
    else {
      history.busy = true;
      history.retry = false;
      const before = pf.games.filter(matches).length;
      document.querySelectorAll('.history-pager button').forEach(b=>b.disabled=true);
      document.querySelectorAll('.history-pager [role=status]').forEach(s=>s.textContent='正在加载…');
      try {
        await history.advance(matches,api.history,active);
        if (active() && history.page===startPage && pf.games.filter(matches).length===before)
          U.toast(history.done ? '已到最后一页' : '这批战绩没有匹配的对局，可继续往前查找');
      } catch (e) {
        history.retry = true;
        if (active()) U.toast('加载失败，可重试：'+e.message,'error');
      } finally {
        history.busy = false;
      }
    }
    if (S.profile!==pf || S.view!=='profile') return;
    renderCurrent();
    if (active() && history.page!==startPage) {
      const list = document.getElementById('matches');
      list?.scrollIntoView({block:'start'});
      list?.querySelector('.history-pager button:enabled')?.focus({preventScroll:true});
    }
  }

  function matchPager(history, count) {
    const page = history.page+1;
    const next = history.retry ? '重试' : count<page*20 && !history.done ? '加载更多' : '下一页';
    const label = history.busy ? '正在加载…' : '第 '+page+' 页 · '+Math.max(0,Math.min(20,count-history.page*20))+' 场';
    return `<nav class="history-pager" aria-label="战绩翻页">
      <button type="button" data-act="match-page" data-dir="prev" ${!history.page || history.busy?'disabled':''}>上一页</button>
      <span role="status">${label}</span>
      <button type="button" data-act="match-page" data-dir="next" ${!history.canAdvance(count) || history.busy?'disabled':''}>${next}</button>
    </nav>`;
  }

  function statsOf(scored) {
    const n = scored.length;
    const wins = scored.filter((v) => v.me.win).length;
    const avgKda = n ? scored.reduce((a, v) => a + (v.me.kills + v.me.assists) / Math.max(1, v.me.deaths), 0) / n : 0;
    const avgScore = n ? scored.reduce((a, v) => a + v.score.total, 0) / n : 0;
    const avgDamage = n ? scored.reduce((a, v) => a + v.me.damage, 0) / n : 0;
    return { n, wins, losses: n - wins, winRate: n ? (wins / n) * 100 : 0, avgKda, avgScore, avgDamage };
  }
  // Count games, not slots. Classic ARAM (450) still has runes.
  function frequency(games, mode) {
    const items = new Map(), runes = new Map(), hex = new Map();
    function add(map, ids) {
      for (const id of new Set((ids || []).filter(Boolean).map(String))) {
        if (id !== '0') map.set(id, (map.get(id) || 0) + 1);
      }
    }
    // 相同强化在不同队列中可有不同 ID。按名称和品质合并，再按局去重。
    const canonical = new Map();
    function augmentKey(id) {
      const name = Object.hasOwn(RS.augmentNames,id) && RS.augmentNames[id];
      if (!name) return id;
      const key = name + '/' + RS.augmentTiers[id];
      if (!canonical.has(key)) canonical.set(key,id);
      return canonical.get(key);
    }
    let special = 0;
    for (const g of games) {
      add(items, g.me.items?.slice(0, 6));
      if (RS.render.isHex(g) || mode === 'arena' || mode === 'aram') {
        special++;
        add(hex, g.me.augments?.map(augmentKey));
      } else add(runes, g.me.perkIds?.slice(0, 6));
    }
    const mixed = special > 0 && special < games.length;
    const onlyHex = mode === 'aram' || mode === 'arena' || (special && !mixed);
    return { size: games.length, items, runes, hex, onlyHex, mixed,
      label: mixed ? '符文与海克斯' : onlyHex ? '海克斯' : '符文' };
  }

  function frequencyData(stats, meta) {
    // Shared scale keeps equal counts at the same height in both panels.
    const peak = Math.max(1, ...stats.items.values(), ...stats.runes.values(), ...stats.hex.values());
    function series(kind) {
      const entries = [...stats[kind]].sort((a,b) => b[1] - a[1]).slice(0, 10);
      return entries.map(([id, n]) => {
          const obj = kind === 'items' ? U.item(meta, id) : kind === 'runes' ? U.rune(meta, id) : null;
          const name = obj?.name || (kind === 'hex'
            ? (Object.hasOwn(RS.augmentNames, id) ? RS.augmentNames[id] : (/^\d+$/.test(id) ? '未知强化' : id))
            : '未知符文');
          const iconId = kind === 'hex' && RS.augmentIcons[id];
          const src = obj?.icon || (Number.isInteger(iconId) && `${U.assetBase()}/augment/${id}`);
          const icon = src ? U.imgBox(src, name, iconId ? esc(RS.augmentTiers[id]) : '', name[0]) : `<span class="hex-mark">${esc(name[0])}</span>`;
          return { name, icon, n, peak };
      });
    }
    return { ...stats, items:series('items'), runes:series('runes'), hex:series('hex') };
  }

  function frequencyHtml(stats) {
    function table(kind, title) {
      const cells = stats[kind].map(({name,icon,n,peak})=>
        `<td data-tip="${esc(name)} · ${n} 次">
          <div class="frequency-plot"><div class="frequency-bar" style="height:${100*n/peak}%"><strong>${n}<small> 次</small></strong></div></div>
          ${icon}<span class="loadout-name">${esc(name)}</span></td>`);
      const body = cells.length ? `<tr>${cells.join('')}${'<td></td>'.repeat(10 - cells.length)}</tr>` : '';
      return `<table class="loadout-table" data-kind="${kind}" aria-label="${title}" ${stats.mixed && kind === 'hex' ? 'hidden' : ''}><tbody>${body || `<tr><td colspan="10">暂无${title}记录</td></tr>`}</tbody></table>`;
    }
    return `<div><h2 class="freq-title">高频出装</h2>${table('items','装备')}</div>
      <div>${stats.mixed ? `<div class="frequency-tabs"><button data-act="frequency" data-stat="runes" aria-pressed="true">符文统计</button><button data-act="frequency" data-stat="hex" aria-pressed="false">海克斯统计</button></div>` : `<h2 class="freq-title">${stats.label}统计</h2>`}
      ${stats.onlyHex ? '' : table('runes','符文')}${stats.onlyHex || stats.mixed ? table('hex','海克斯强化') : ''}</div>`;

  }

  function deriveProfile() {
    const pf = S.profile;
    const meta = metaSafe();
    const gd = RS.QUEUE_GROUPS.find((x) => x.key === pf.mode) || RS.QUEUE_GROUPS[0];
    const filtered = pf.games.filter((g) => inModeGroup(g, gd));
    const recent = filtered.slice(0, 20);
    const prev = filtered.slice(20, 40);
    const sc = RS.score.scoreRecent(recent, S.scoreCfg);
    const scored = sc.scored;
    const st = statsOf(scored);
    const prevSc = prev.length ? RS.score.scoreRecent(prev, S.scoreCfg) : null;
    const prevStats = prevSc ? statsOf(prevSc.scored) : null;

    // 英雄选用榜：仅近 20 场内出场 > 2 场（≥3）
    const heroMap = new Map();
    for (const v of scored) {
      const id = v.me.championId;
      const h = heroMap.get(id) || { championId: id, championName: v.me.championName, count: 0, wins: 0, kdaSum: 0, scoreSum: 0 };
      h.count++; if (v.me.win) h.wins++;
      h.kdaSum += (v.me.kills + v.me.assists) / Math.max(1, v.me.deaths);
      h.scoreSum += v.score.total;
      heroMap.set(id, h);
    }
    const heroList = Array.from(heroMap.values()).map((h) => {
      const c = U.champion(meta, h.championId, h.championName);
      const avgScore = h.count ? h.scoreSum / h.count : 0;
      return {
        championId: h.championId, name: c.name, icon: c.icon, count: h.count,
        pickRate: (h.count / scored.length) * 100, winrate: (h.wins / h.count) * 100,
        avgKda: h.count ? h.kdaSum / h.count : 0, avgScore, grade: RS.score.gradeOf(avgScore, S.scoreCfg), wins: h.wins,
      };
    }).filter((h) => h.count > 2).sort((a, b) => b.count - a.count || b.winrate - a.winrate);

    // 本人 vs 同队均值（输出/抗伤/减免/治疗）
    const teamVals = { damage: [], taken: [], mitigated: [], heal: [] };
    for (const v of scored) {
      const mates = v.participants.filter((p) => p.teamId === v.me.teamId);
      if (!mates.length) continue;
      teamVals.damage.push(mates.reduce((a, p) => a + p.damage, 0) / mates.length);
      teamVals.taken.push(mates.reduce((a, p) => a + p.damageTaken, 0) / mates.length);
      teamVals.mitigated.push(mates.reduce((a, p) => a + p.damageSelfMitigated, 0) / mates.length);
      teamVals.heal.push(mates.reduce((a, p) => a + p.totalHeal, 0) / mates.length);
    }
    const avgOf = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
    const teamAvg = { damage: avgOf(teamVals.damage), taken: avgOf(teamVals.taken), mitigated: avgOf(teamVals.mitigated), heal: avgOf(teamVals.heal) };
    const myAvg = {
      damage: st.n ? scored.reduce((a, v) => a + v.me.damage, 0) / st.n : 0,
      taken: st.n ? scored.reduce((a, v) => a + v.me.damageTaken, 0) / st.n : 0,
      mitigated: st.n ? scored.reduce((a, v) => a + v.me.damageSelfMitigated, 0) / st.n : 0,
      heal: st.n ? scored.reduce((a, v) => a + v.me.totalHeal, 0) / st.n : 0,
    };
    const teamCmp = [
      { name: '输出', mine: myAvg.damage, team: teamAvg.damage },
      { name: '抗伤', mine: myAvg.taken, team: teamAvg.taken },
      { name: '减免', mine: myAvg.mitigated, team: teamAvg.mitigated },
      { name: '治疗', mine: myAvg.heal, team: teamAvg.heal },
    ].map((c) => ({ name: c.name, me: c.mine, team: c.team, meText: U.fmtK(c.mine), teamText: U.fmtK(c.team) }));

    const builds = frequency(filtered.slice(0, 40), pf.mode);

    const comp = {
      mode: pf.mode, modeLabel: gd.label, filtered, scored, recentCount: st.n, wins: st.wins, losses: st.losses,
      winRate: st.winRate, avgKda: st.avgKda, avgScore: st.avgScore, grade: RS.score.gradeOf(st.avgScore, S.scoreCfg), avgDamage: st.avgDamage,
      recentAsc: scored.slice().reverse(), prev, prevStats, heroList, builds, myAvg, teamAvg, teamCmp,
      noModeGames: computed_no_games(filtered.length, pf.games.length),
    };
    S._comp = comp;
    return comp;
  }
  function computed_no_games(filteredLen, totalLen) { return totalLen > 0 && filteredLen === 0; }

  // ── 主页：渲染 ───────────────────────────────────────────────────
  function profileViewHtml() {
    const pf = S.profile;
    S._qlfData = null;
    if (!pf.puuid) return connectGuideHtml();
    const back = pf.isSelf ? '' : '<button class="btn primary" data-act="profile-back">返回</button>';
    if (pf.loading && !pf.games.length) return back + profileSkeletonHtml(pf);
    if (pf.error) return `<div class="panel empty-state"><b>读取失败</b>${esc(pf.error)}<div style="margin-top:12px"><button class="btn" data-act="refresh-profile">${U.icon('refresh', 'ic-sm')}重试</button> <button class="btn ghost" data-act="open-connect">连接说明</button> ${back}</div></div>`;
    const comp = deriveProfile();
    return profileHtml(pf, comp);
  }

  function connectGuideHtml() {
    return `<section class="client-wait" role="status">${RS.worlds.ident()}
      <span>正在连接英雄联盟客户端…</span></section>`;
  }

  function profileSkeletonHtml(pf) {
    return `<div class="empty-state profile-wait">${isWorlds() ? RS.worlds.ident() : U.loader('auto', 40)}<b>正在加载 ${esc(pf.info?.gameName || '玩家')} 的战绩…</b></div>`;
  }

  function profileHtml(pf, comp) {
    const meta = metaSafe();
    const info = pf.info || {};
    const watched = S._watched || {};
    const w = watched[pf.puuid];
    const isOnline = !!(S.state && S.state.lcu && S.state.lcu.connected);
    // 量化线场主题：ID 卡走 hero 线场字（canvas），图表走单卡线场（canvas）
    const qlf = !!(RS.theme && RS.theme.current === 'quantized-line-field' && RS.linefield);

    const swiss = RS.theme.current === 'swiss-poster';
    const radio = RS.theme.current === 'night-radio';
    const worlds = isWorlds();
    const studio = worlds || radio || RS.theme.current === 'studio-bold';
    const name = info.gameName || info.riotId || '未知玩家';
    const tag = info.tagLine ? '#' + info.tagLine : '';
    const badge = qlf ? 'badge' : swiss ? 'tag-blk' : 'chip';
    const labels = [pf.isSelf ? '我的主页' : '他人主页',
      pf.isSelf && !isOnline && '离线缓存', w && ['已标记',...(w.tags || []),w.note].filter(Boolean).join(' · '), ...pf.warnings]
      .filter(Boolean).map((text, i) => `<span class="${badge}${qlf && !i ? ' fill' : swiss && i ? ' out' : ''}">${esc(text)}</span>`).join('');
    const details = `<span class="cell">已载入 <b>${pf.games.length}</b> 场</span>
      <span class="cell">当前筛选 <b>${esc(comp.modeLabel)}</b></span>
      <span class="cell">更新 ${esc(U.fmtDate(Date.now()).slice(5))}</span>`;
    const button = (act, text, primary = false) => {
      if (worlds) {
        const icon = { 'toggle-watch':'bookmark', 'back-self':'arrow-left', 'profile-back':'arrow-left', 'refresh-profile':'refresh', 'export-snapshot':'download' }[act];
        return `<button class="btn${primary ? ' primary' : ''}" data-act="${act}">${icon ? U.icon(icon) : ''}${text}</button>`;
      }
      const cls = qlf ? (primary ? 'pillbtn solid' : 'pillbtn') : swiss ? (primary ? 'blkbtn line' : 'blkbtn') : (primary ? 'cta' : 'linkbtn');
      return `<button type="button" class="${cls}" data-act="${act}">${text}</button>`;
    };
    const actions = (pf.isSelf ? '' : button('toggle-watch', w ? '编辑备注' : '标记玩家') + button('back-self', '切回自己'))
      + button('refresh-profile', '刷新') + button('copy-id', '复制 ID') + (pf.isSelf ? button('export-snapshot', '导出快照 PNG', true) : button('profile-back', '返回', true));
    const heading = `<h1>${esc(name)}${tag ? ` <span class="tag">${esc(tag)}</span>` : ''}</h1>`;
    const ranks = RS.render.rankCardHtml('单双排位 · Ranked Solo', pf.ranked, 'solo')
      + RS.render.rankCardHtml('灵活组排 · Ranked Flex', pf.ranked, 'flex');

    const summary = `<div class="${swiss ? 'stats-row' : 'stats'}">
      <div class="stat"><div class="k">近 ${comp.recentCount || 20} 场胜率</div><div class="v">${comp.recentCount ? Math.round(comp.winRate) + '<em>%</em>' : '—'}</div><div class="s">${comp.wins} 胜 ${comp.losses} 负 · ${esc(comp.modeLabel)}</div></div>
      <div class="stat"><div class="k">平均评分</div><div class="v">${comp.recentCount ? comp.avgScore.toFixed(1) + `<span class="rating">${esc(RS.theme.gradeName(comp.grade))}</span>` : '—'}</div><div class="s">六维加权 + 胜 +5 / 负 +0</div></div>
      <div class="stat"><div class="k">场均 KDA</div><div class="v">${comp.recentCount ? comp.avgKda.toFixed(2) : '—'}</div><div class="s">（击杀 + 助攻）/ 阵亡</div></div>
      <div class="stat"><div class="k">场均伤害</div><div class="v">${comp.recentCount ? U.fmtK(comp.avgDamage) : '—'}</div><div class="s">对英雄伤害 · 近 ${comp.recentCount} 场</div></div>
      <div class="stat"><div class="k">英雄池</div><div class="v">${comp.heroList.length}<small>名 ≥3 场</small></div><div class="s">${comp.heroList.length ? '最常用：' + esc(comp.heroList[0].name) + ' ' + comp.heroList[0].count + ' 场' : '近 20 场没有出场 ≥3 次的英雄'}</div></div>
    </div>`;

    const modes = RS.QUEUE_GROUPS.map((g) => `<button class="${swiss ? 'fchip' : 'chip'} ${comp.mode === g.key ? 'on' : ''}" data-act="mode" data-mode="${g.key}" aria-pressed="${comp.mode === g.key}">${esc(g.label)}<small>${pf.games.filter(game => inModeGroup(game, g)).length}</small></button>`).join('');
    const filter = `<div class="${swiss ? 'filterbar' : 'filter-head'}"><span class="lbl">模式筛选</span>${modes}${swiss ? '<span class="fnote">统计、评分、图表和英雄榜随模式同步更新</span>' : ''}</div>${swiss ? '' : '<p class="filter-note">统计、评分、图表和英雄榜均按当前模式的最近 20 场重算。</p>'}`;

    const signed = (v, digits, suffix = '') => {
      if (suffix === 'K' && Math.abs(v) < 0.05) return signed(v * 1000, 0);
      const rounded = Number(v.toFixed(digits));
      return (rounded > 0 ? '+' : '') + rounded.toFixed(digits) + suffix;
    };
    const recent = comp.scored.map((v) => {
      const c = U.champion(meta, v.me.championId, v.me.championName);
      return {
        win: !!v.me.win, champ: c.name || '未知英雄', glyph: (c.name || '?').slice(0, 1),
        score: v.score.total, dmg: v.me.damage, date: U.fmtDate(v.gameCreation, false).slice(5),
      };
    });
    const rungs = comp.teamCmp;
    let compare = [];
    if (comp.prev.length === 20 && comp.prevStats) {
      const p = comp.prevStats;
      compare = [
        { name: '胜率', me: comp.winRate, team: p.winRate, now: Math.round(comp.winRate) + '%', was: Math.round(p.winRate) + '%', meText: Math.round(comp.winRate) + '%', teamText: Math.round(p.winRate) + '%', delta: comp.winRate - p.winRate, deltaText: signed(comp.winRate - p.winRate, 0, '%') },
        { name: '场均 KDA', me: comp.avgKda, team: p.avgKda, now: comp.avgKda.toFixed(2), was: p.avgKda.toFixed(2), meText: comp.avgKda.toFixed(2), teamText: p.avgKda.toFixed(2), delta: comp.avgKda - p.avgKda, deltaText: signed(comp.avgKda - p.avgKda, 2) },
        { name: '场均评分', me: comp.avgScore, team: p.avgScore, now: comp.avgScore.toFixed(1), was: p.avgScore.toFixed(1), meText: comp.avgScore.toFixed(1), teamText: p.avgScore.toFixed(1), delta: comp.avgScore - p.avgScore, deltaText: signed(comp.avgScore - p.avgScore, 1) },
        { name: '场均伤害', me: comp.avgDamage / 1000, team: p.avgDamage / 1000, now: (comp.avgDamage / 1000).toFixed(1) + 'K', was: (p.avgDamage / 1000).toFixed(1) + 'K', meText: U.fmtK(comp.avgDamage), teamText: U.fmtK(p.avgDamage), delta: (comp.avgDamage - p.avgDamage) / 1000, deltaText: signed((comp.avgDamage - p.avgDamage) / 1000, 1, 'K') },
      ];
    }
    const d = { builds: frequencyData(comp.builds,meta), recent, wins: comp.wins, winRate: comp.winRate, avgScore: comp.avgScore, avgKda: comp.avgKda, avgDmg: comp.avgDamage, rungs, compare, label: esc(comp.modeLabel) };
    S._qlfData = qlf ? { name, tag, d } : null;
    const charts = qlf ? RS.linefield.chartsHtml(d) : RS.profileCharts[studio ? 'studio-bold' : RS.theme.current](d);

    const row = swiss ? 'mrow' : 'match-row';
    const head = studio || !recent.length ? '' : `<div class="${row} head"><span>结果</span>${swiss ? '<span></span>' : ''}<span>英雄 / 表现</span><span>模式 / 时间</span><span>KDA</span><span>评分</span><span>装备与强化</span></div>`;
    const ownId = !pf.isSelf && selfInfo()?.puuid;
    const pager = matchPager(pf.history,comp.filtered.length);
    const shown = pf.history.page ? RS.score.scoreRecent(pf.history.visible(comp.filtered),S.scoreCfg).scored : comp.scored;
    const matches = pager + head + (shown.map((v, index) => {
      const me = v.me;
      const c = U.champion(meta, me.championId, me.championName);
      const icon = U.imgBox(c.icon, c.name, 'glyph', (c.name || '?').slice(0, 1));
      const shared = ownId && v.participants.some(p => p.puuid === ownId);
      const who = `<div><b>${esc(c.name)}${shared ? '<span class="shared-me">我</span>' : ''}</b><small>对英雄伤害 ${U.fmtK(me.damage)} · ${U.fmtDuration(v.gameDuration)}</small></div>`;
      return `<div class="${row}" ${worlds ? `id="w22-match-${index}" role="link" tabindex="0"` : ''} data-act="open-match" data-gameid="${esc(String(v.gameId))}" data-focus="${esc(pf.puuid)}">
        <div><span class="res ${me.win ? 'win' : 'lose'}">${qlf ? '<i></i>' : ''}${me.win ? '胜' : '负'}</span></div>
        ${swiss ? `<div>${icon}</div><div class="champ">${who}</div>` : `<div class="who">${icon}${who}</div>`}
        <div class="${swiss ? 'mcell' : 'cell mode'}"><b>${esc(v.queueLabel || '对局')}</b><small>${U.fmtShort(v.gameCreation)}</small></div>
        <div class="${swiss ? 'kcell' : 'cell kda'}"><b>${me.kills}/${me.deaths}/${me.assists}</b><small>KDA ${U.fmtKda(me.kills, me.deaths, me.assists)}</small></div>
        <div class="${swiss ? 'scell' : 'cell score'}"><span class="rating">${esc(RS.theme.gradeName(v.score.grade))}</span><small>${v.score.total.toFixed(1)}</small></div>
        <div class="match-kit">${RS.render.itemsInline(meta, me.items)}${me.augments?.length ? `<div class="augment-list">${RS.render.augmentsHtml(me.augments)}</div>` : ''}</div></div>`;
    }).join('') || '<div class="empty">已载入的战绩中没有该模式的对局</div>') + (shown.length>5 ? pager : '');
    const heroTable = comp.heroList.length ? `<table class="${studio ? 'table' : 'htable'}"><thead><tr><th>英雄</th><th class="num">场次</th><th class="num">选用率</th><th class="num">胜率</th><th class="num">场均 KDA</th><th class="num">场均评分</th></tr></thead><tbody>${comp.heroList.map((h, i) => `<tr class="${!i ? 'top' : ''}"><td><div class="hname">${U.imgBox(h.icon, h.name, 'glyph', (h.name || '?').slice(0, 1))}<span>${esc(h.name)}</span></div></td><td class="num">${h.count}</td><td class="num">${Math.round(h.pickRate)}%</td><td class="num">${Math.round(h.winrate)}%</td><td class="num">${h.avgKda.toFixed(2)}</td><td class="num">${h.avgScore.toFixed(1)} <span class="rating">${esc(RS.theme.gradeName(h.grade))}</span></td></tr>`).join('')}</tbody></table>` : `<div class="empty"><b>暂无上榜英雄</b><small>近 20 场内使用同一英雄至少 3 次即可上榜。</small></div>`;
    const buildCards = qlf ? '' : frequencyHtml(d.builds);
    const page = content => `<div class="profile-page" data-mode="${RS.theme.mode}">${content}</div>`;
    if (worlds) {
      return page(RS.worlds.profile({ info, name, labels, heading, actions, ranks, modes,
        comp, matches, heroTable, charts, buildCards, loadedCount: pf.games.length,
        winBonus: S.scoreCfg.winBonus, updated: U.fmtDate(pf.updatedAt || Date.now()).slice(5) }));
    }
    if (studio) {
      return page(`<section class="hero">
          <div class="wrap">
            ${radio ? `<div class="radio-id"><i></i> 夜航电台 &nbsp; / &nbsp; ON AIR</div>
            <div class="radio-wave" aria-hidden="true">${Array.from({length:99},(_,i)=>{
              const amp = .48 + .23*Math.sin(i*.22) + .2*Math.cos(i*.51);
              return `<i style="--amp:${Math.round(12+amp*145*Math.pow(Math.sin(i*Math.PI/99),.65))}px;--delay:-${i*57}ms"></i>`;
            }).join('')}</div>` : '<p class="eyebrow">Player Profile / 个人主页</p>'}
            ${heading}
            <div class="hero-row"><div class="hero-meta"><div class="chips">${labels}</div><div>${details}</div></div><div class="hero-actions">${actions}</div></div>
          </div>
        </section>
        <section class="block light"><div class="wrap"><div class="ranks">${ranks}</div>${summary}${filter}</div></section>
        <section class="block dark tight-top">
          <div class="wrap">
            <div class="sec-head">
              <div>
                <p class="eyebrow">Recent Matches</p>
                <h2 class="sec">对局记录</h2>
              </div>
              <p class="sec-note" id="matchNote">${esc(comp.modeLabel)}</p>
            </div>
            <div class="match-list" id="matches">${matches}</div>
          </div>
        </section>

        <section class="block dark" style="padding-top:0">
          <div class="wrap">
            <div class="sec-head">
              <div>
                <p class="eyebrow">Charts</p>
                <h2 class="sec">数据图表</h2>
              </div>
            </div>
            ${charts}
          </div>
        </section>
        <section class="block light">
          <div class="wrap">
            <div class="sec-head">
              <div>
                <p class="eyebrow">Champion Pool</p>
                <h2 class="sec">英雄选用榜</h2>
              </div>
              <p class="sec-note" id="heroNote">近 20 场 · 出场至少 3 次</p>
            </div>
            <div id="heroes">${heroTable}</div>
          </div>
        </section>
        <section class="block light tight-top" style="padding-top:0">
          <div class="wrap">
            <div class="frequency" id="builds">${buildCards}</div>
          </div>
        </section>`);
    }
    if (qlf) {
      const header = RS.linefield.heroHtml({ name, tag, eyebrow: 'Profile / 个人主页', metaHtml: labels + details, actionsHtml: actions });
      return page(`<div class="wrap"><div class="content">${header}
          ${summary}${filter}<section class="ranks">${ranks}</section>
          ${charts}
      <section class="section-gap">
          <div class="sec-head">
            <div>
              <p class="eyebrow">Recent Matches</p>
              <h2 class="sec">对局记录</h2>
            </div>
            <p class="sec-note" id="matchNote">${esc(comp.modeLabel)}</p>
          </div>
          <div class="card pale" id="matches">${matches}</div>
        </section>

        <section class="section-gap">
          <div class="sec-head">
            <div>
              <p class="eyebrow">Champion Pool</p>
              <h2 class="sec">英雄选用榜</h2>
            </div>
            <p class="sec-note" id="heroNote">近 20 场 · 出场至少 3 次</p>
          </div>
          <div class="card pale" id="heroes">${heroTable}</div>
        </section>

        </div></div>`);
    }
    if (swiss) {
      return page(`<div class="page"><section class="hero">
            <div class="hero-main">
              <p class="eyebrow">Profile 01 — 个人主页</p>
              ${heading}
              <div class="hero-meta">${labels}${details}</div><div class="hero-act">${actions}</div>
            </div><div class="hero-side">${ranks}</div>
          </section>
          ${summary}${filter}
          <section>
            <div class="band-head red">
              <span class="idx">02</span>
              <h2>对局记录</h2>
              <span class="note" id="matchNote">${esc(comp.modeLabel)}</span>
            </div>
            <div id="matches">${matches}</div>
          </section>

          <section>
            <div class="band-head">
              <span class="idx">03</span>
              <h2>数据图表</h2>
            </div>
            ${charts}
          </section>
          <section>
            <div class="band-head blue">
              <span class="idx">04</span>
              <h2>英雄选用榜</h2>
              <span class="note" id="heroNote">近 20 场 · 出场至少 3 次</span>
            </div>
            <div id="heroes">${heroTable}</div>
          </section>
          <section>
            <div class="frequency" id="builds">${buildCards}</div>
          </section></div>`);
    }
  }

  // ── 对局详情 ─────────────────────────────────────────────────────
  const rankMetrics = [
    { key: 'damage', label: '伤害', title: '全场伤害排行', stat: '对英雄伤害' },
    { key: 'damageTaken', label: '抗伤', title: '全场抗伤排行', stat: '承受伤害' },
    { key: 'totalHeal', label: '治疗', title: '全场治疗排行', stat: '输出治疗效果' },
  ];
  let rankTimer;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(rankTimer);
    if (!document.hidden && S.ongoing.ready) ensureSideLoaded(S.ongoing.side);
    if (!document.hidden && S.view==='detail' && S.detail.data) updateRanking(S.detail.metric);
  });
  function updateRanking(key) {
    const box = document.getElementById('matchRanking');
    const index = rankMetrics.findIndex(metric => metric.key === key);
    if (!box || index < 0) return;
    const metric = rankMetrics[index];
    const moving = box.dataset.shown && box.dataset.shown !== key && !U.reducedMotion();
    box.dataset.shown = key;
    S.detail.metric = key;
    box.querySelector('.rank-title').textContent = metric.title;
    box.querySelector('.rank-caption').textContent = metric.stat;
    box.querySelectorAll('[data-metric]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.metric === key));
    });
    const bars = box.querySelector('.dmg-bars');
    const values = S.detail.data.participants.map(p => Math.max(0, Number(p[key]) || 0));
    const max = Math.max(1, ...values);
    const rows = Array.from(bars.children);
    // Capture the current visual positions, including any interrupted animation.
    const before = moving && rows.map(row => ({
      row, top: row.getBoundingClientRect().top,
      width: row.querySelector('.fill').getBoundingClientRect().width
    }));
    rows.sort((a,b) => values[b.dataset.index] - values[a.dataset.index] || a.dataset.index - b.dataset.index);
    for (const row of rows) {
      const value = values[row.dataset.index];
      row.querySelector('.fill').style.width = (value / max * 100) + '%';
      row.querySelector('.val').textContent = U.fmtK(value);
      row.title = metric.stat + ' ' + U.fmtInt(value);
      bars.append(row);
    }
    if (moving) {
      for (const animation of bars.getAnimations({subtree:true})) animation.cancel();
      const frames = before.map(({row, top, width}) => ({
        row, offset: top - row.getBoundingClientRect().top, width
      }));
      const timing = { duration: 520, easing: 'cubic-bezier(.22,.72,.22,1)' };
      for (const {row, offset, width} of frames) {
        row.animate([{transform:`translateY(${offset}px)`}, {transform:'translateY(0)'}], timing);
        row.querySelector('.fill').animate([{width:`${width}px`}, {width:row.querySelector('.fill').style.width}], timing);
        row.querySelector('.val').animate([{opacity:0}, {opacity:1}], {duration:340});
      }
    }
    clearTimeout(rankTimer);
    if (!document.hidden) rankTimer = setTimeout(() => updateRanking(rankMetrics[(index + 1) % rankMetrics.length].key), 10000);
  }

  async function openDetail(gameId, focusPuuid, opts = {}) {
    const gid = Number(gameId) || gameId;
    const token = ++S._detailToken;
    S.detail = { gameId: gid, focusPuuid: focusPuuid || null, data: null, loading: true, error: null, ranks: {} };
    if (!opts.noSwitch) switchView('detail'); else renderCurrent();
    try {
      const d = await api.matchDetail(gid);
      if (S._detailToken !== token) return;
      S.detail.data = d; S.detail.loading = false;
      if (S.view === 'detail') renderCurrent();
      loadDetailRanks(d, token);
      loadDetailRelations(S.detail, selfInfo()?.puuid);
    } catch (e) {
      if (S._detailToken !== token) return;
      S.detail.loading = false; S.detail.error = e.message || '对局详情暂不可用';
      if (S.view === 'detail') renderCurrent();
    }
  }

  async function loadDetailRanks(d, token) {
    const ids = Array.from(new Set((d.participants || []).map((p) => p.puuid).filter((p) => p && !String(p).startsWith('manual:') && String(p).length > 10)));
    await Promise.all(ids.map((id) => S._detailRankLimiter(async () => {
      const rk = await api.ranked(id);
      if (S._detailToken !== token) return;
      S.detail.ranks[id] = rk;
    })));
    if (S._detailToken === token && S.view === 'detail') renderCurrent();
  }

  async function loadDetailRelations(dt, selfId) {
    const d = dt.data;
    const refresh = () => { if (S.detail === dt && S.view === 'detail') renderCurrent(); };
    const friends = await api.reportFriends().catch(()=>null);
    if (S.detail!==dt) return;
    dt.friends = new Map(Object.keys(friends || {}).map(id=>[id,'英雄联盟好友']));
    dt.friends.delete(selfId);
    if (dt.friends.size) refresh();
    const anchor = d.participants.find(p=>p.puuid && p.puuid===selfId)
      || d.participants.find(p=>p.puuid && p.puuid===dt.focusPuuid);
    if (!anchor || ![100,200].includes(anchor.teamId) || d.queueCategory==='arena' || !d.gameCreation) return;
    const enemies = d.participants.filter(p=>p.teamId===300-anchor.teamId);
    if (enemies.length!==5) return;
    const candidates = enemies.filter(p=>!dt.friends.has(p.puuid));
    if (candidates.length<2) return;
    const players = {};
    await Promise.all(candidates.map(({puuid})=>S._ongoingLimiter(async ()=>{
      if (!puuid || puuid.startsWith('manual:')) return;
      const matches = [];
      // 限制历史回溯，旧对局或战绩不可见时保留未知。
      for (let start=0; start<60 && matches.length<10 && S.detail===dt; start+=20) {
        const page = await api.history(puuid,start,20).catch(()=>null);
        if (!page?.games?.length) break;
        for (const g of page.games) {
          if (!g.gameCreation || g.gameCreation>=d.gameCreation || String(g.gameId)===String(d.gameId)) continue;
          const me = g.participants?.find(p=>p.puuid===puuid);
          if (me) matches.push({gameId:g.gameId,gameCreation:g.gameCreation,queueCategory:g.queueCategory,me});
        }
        if (page.fallback || page.rawCount<20) break;
      }
      players[puuid] = {matches:matches.sort((a,b)=>b.gameCreation-a.gameCreation)};
    })));
    if (S.detail!==dt) return;
    dt.parties = RS.score.parties(candidates,players,d.gameId);
    refresh();
  }

  function detailViewHtml() {
    const dt = S.detail;
    if (!dt.gameId) return `<div class="panel empty-state" style="margin-top:30px"><b>还没有选择对局</b>请从战绩列表选择一场对局。</div>`;
    if (dt.loading) return `<div class="panel"><div class="empty-state">${U.loader('auto', 40)}<div style="margin-top:12px">正在读取对局 ${esc(String(dt.gameId))} 的 10 人详情…</div></div></div>`;
    if (dt.error) return `<div class="panel empty-state"><b>无法读取这场对局</b>${esc(dt.error)}<div style="margin-top:12px"><button class="btn" data-act="retry-detail" data-gameid="${esc(String(dt.gameId))}">${U.icon('refresh', 'ic-sm')}重试</button></div></div>`;
    const d = dt.data; const meta = metaSafe();
    const self = selfInfo();
    const focus = dt.focusPuuid || (self && self.puuid) || null;
    const me = focus ? d.participants.find((p) => p.puuid === focus) : null;
    const playerLabel = p => {
      if (!p.puuid) return '';
      if (p.puuid === self?.puuid) return '我';
      return p.puuid === focus ? '查看中' : '';
    };
    const hasAugments = d.participants.some(p => p.augments?.length);
    const hasTeams = d.queueCategory !== 'arena' && [100, 200].every(id => d.participants.some(p => p.teamId === id))
      && d.participants.every(p => p.teamId === 100 || p.teamId === 200);
    const winSide = me ? me.win : (d.teams.find((t) => t.win) || {}).win;
    const banner = `<div class="detail-banner ${winSide ? 'win' : 'lose'}">
      <span class="res">${winSide ? '胜利' : '失败'}</span>
      <div class="meta">${esc(d.queueLabel || '对局')} · 时长 ${U.fmtDuration(d.gameDuration)} · ${U.fmtDate(d.gameCreation)}<br>对局 ID <span class="mono">${esc(String(d.gameId))}</span>${me ? ` · ${playerLabel(me)} · ${esc(U.champion(meta, me.championId, me.championName).name)} ${me.kills}/${me.deaths}/${me.assists}` : ''}</div>
      <span class="spacer"></span>
      <div class="bigstat"><div class="v">${d.participants.length}</div><div class="k">参与者</div></div>
      <div class="bigstat"><div class="v">${U.fmtK(d.participants.reduce((a, p) => a + p.damage, 0))}</div><div class="k">全场英雄伤害</div></div>
    </div>`;

    const groups = [];
    if (hasTeams) {
      for (const tid of [100, 200]) {
        const ps = d.participants.filter((p) => p.teamId === tid);
        if (ps.length) groups.push({ tid, label: `${tid === 100 ? '蓝方' : '红方'} · ${ps.some((p) => p.win) ? '胜' : '负'}`, ps: ps.slice().sort((a, b) => b.damage - a.damage) });
      }
    } else groups.push({ tid: 0, label: `全部参与者 · ${d.queueLabel || ''}`, ps: d.participants.slice().sort((a, b) => b.damage - a.damage) });
    const board = RS.render.scoreboard(groups, dt, meta, playerLabel, hasAugments, S.scoreCfg);

    // 全场伤害排行 + 焦点玩家伤害构成
    const bars = d.participants.map((p, index) => {
      const c = U.champion(meta, p.championId, p.championName);
      const label = playerLabel(p);
      const side = !hasTeams ? '' : p.teamId === 100 ? '蓝方' : '红方';
      return `<div class="dmg-bar-row player-damage" data-index="${index}" data-team="${hasTeams ? p.teamId : 0}">
        <span class="dmg-player" title="${esc(c.name)}">${side ? `<b>${side}</b>` : ''}<span>${esc(c.name)}</span>${label ? `<strong>${label}</strong>` : ''}</span>
        <div class="track"><div class="fill"></div></div>
        <span class="val"></span></div>`;
    }).join('');
    const champ = me && U.champion(meta, me.championId, me.championName);
    const score = me && RS.score.scoreParticipant(me, d, S.scoreCfg);
    const focusDmg = me ? `<div class="panel match-focus" style="margin-top:14px">
      <div class="panel-title">${U.imgBox(champ.icon,champ.name,'focus-avatar',champ.name[0])}
        <span>${esc(champ.name)}</span><span class="sub">评分 ${score.total.toFixed(1)}</span>
        <span class="rating">${esc(RS.theme.gradeName(score.grade))}</span>
      </div>
      <div class="match-kpis">
        ${[['英雄伤害',me.damage],['承受伤害',me.damageTaken],['输出治疗',me.totalHeal]].map(([label,value]) =>
          `<div>${label}<strong>${U.fmtInt(value)}</strong></div>`).join('')}
      </div>
      <div class="dmg-bars">
        <div class="dmg-bar-row"><span>物理伤害</span><div class="track"><div class="fill" style="width:${me.damage ? (me.physicalDamage / me.damage) * 100 : 0}%"></div></div><span class="val">${U.fmtInt(me.physicalDamage)}</span></div>
        <div class="dmg-bar-row"><span>魔法伤害</span><div class="track"><div class="fill" style="width:${me.damage ? (me.magicDamage / me.damage) * 100 : 0}%;background:var(--damage-magic,#267dba)"></div></div><span class="val">${U.fmtInt(me.magicDamage)}</span></div>
        <div class="dmg-bar-row"><span>真实伤害</span><div class="track"><div class="fill" style="width:${me.damage ? (me.trueDamage / me.damage) * 100 : 0}%;background:var(--damage-true,#cb7a34)"></div></div><span class="val">${U.fmtInt(me.trueDamage)}</span></div>
      </div>
      ${RS.render.isHex(d) ? '' : `<div class="build-rune" style="margin-top:12px">${RS.render.runeHtml(meta, me)}</div>`}
      <div class="build-items" style="margin-top:8px">${RS.render.itemsInline(meta, me.items)}</div>
      ${me.augments && me.augments.length ? `<div class="augment-list">${RS.render.augmentsHtml(me.augments)}</div>` : ''}
    </div>` : '';
    const btns = `<div class="detail-head"><button class="btn" data-act="detail-back">${U.icon('arrow-left', 'ic-sm')}返回主页</button><span class="muted small">对局详情</span></div>`;
    const ranking = `<div id="matchRanking" class="panel" style="margin-top:14px">
      <div class="panel-title">${U.icon('fire', 'ic-sm')}<span class="rank-title"></span>
        <div class="rank-options" role="group" aria-label="排行指标">
          ${rankMetrics.map(m => `<button type="button" data-act="rank-metric" data-metric="${m.key}">${m.label}</button>`).join('')}
        </div>
      </div>
      <div class="rank-note"><span class="rank-caption"></span> · ${d.participants.length} 人 · 每 10 秒轮换</div>
      <div class="dmg-bars">${bars}</div>
    </div>`;
    return `${btns}${banner}<div class="detail-grid">${focusDmg || `<div class="panel" style="margin-top:14px"><div class="panel-title">${U.icon('target', 'ic-sm')}伤害构成</div><div class="empty-state">从主页或结算弹窗打开可查看该玩家的数据。</div></div>`}${ranking}</div>${board}`;
  }

  // ── 局内速查 ─────────────────────────────────────────────────────
  function ongoingRoster(side) {
    const og = S.ongoing; if (!og.data) return [];
    if (og.data.arena || og.data.unassigned) return og.data.all || [];
    return (og.data.teams && og.data.teams[side]) || [];
  }

  function ensureOngoingBatch() {
    const og = S.ongoing;
    if (!og.data || og.batchLoaded) return;
    og.batchLoaded = true;
    const ids = [];
    const add = (p) => { if (p && p.puuid) ids.push(p.puuid); };
    if (og.data.arena || og.data.unassigned) (og.data.all || []).forEach(add);
    else { (og.data.teams.teamOne || []).forEach(add); (og.data.teams.teamTwo || []).forEach(add); }
    const key = og.rosterKey;
    api.reportFriends().catch(()=>null).then(friends=>{
      if (S.ongoing !== og || key !== og.rosterKey) return;
      og.friends = new Set(Object.keys(friends || {}));
      if (S.view==='ongoing') renderCurrent();
    });
    api.summoners(ids).then(async (map) => {
      if (S.ongoing !== og || key !== og.rosterKey) return;
      og.namesDone = true;
      og.summoners = map || {};
      for (const p of Object.values(og.players)) if (map && map[p.puuid]) p.summoner = map[p.puuid];
      if (S.view === 'ongoing') renderCurrent();
      // 解析出昵称后再补一次已标记重逢检查（用于手写录入兜底）
      const players = [];
      const list = (og.data.arena || og.data.unassigned) ? (og.data.all || []) : [...(og.data.teams.teamOne || []), ...(og.data.teams.teamTwo || [])];
      for (const p of list) { const s = og.summoners[p.puuid]; if (!s) continue; players.push({ puuid: p.puuid, riotId: `${s.gameName}#${s.tagLine}`, championId: p.championId, championName: U.champion(metaSafe(), p.championId).name, region: currentRegion().id }); }
      if (players.length) api.checkReminders(players, { context: og.phase === 'ChampSelect' ? 'champselect' : 'ingame', gameId: og.data.gameId, region: currentRegion().id }).catch(() => {});
    }).catch(() => {
      if (S.ongoing === og && key === og.rosterKey) {
        og.namesDone = true; og.batchLoaded = false;
        if (S.view === 'ongoing') renderCurrent();
      }
    });
  }

  function initOngoingPlayer(p, extra) {
    const og = S.ongoing;
    if (!p.puuid) return;
    if (!og.players[p.puuid]) {
      og.players[p.puuid] = { puuid: p.puuid, championId: p.championId || 0, summoner: null, ranked: null, status: 'idle', error: null, matches: null, warning: null };
    } else og.players[p.puuid].championId = p.championId || 0;
    if (extra) Object.assign(og.players[p.puuid], extra);
  }

  function loadOngoingPlayer(puuid) {
    const og = S.ongoing;
    const p = og.players[puuid];
    if (!p || p.status === 'loading' || p.status === 'done') return;
    p.status = 'loading'; p.error = null;
    S._ongoingLimiter(async () => {
      if (S.ongoing.players[puuid] !== p) return;
      if (document.hidden) { p.status = 'idle'; return; }
      const req = Promise.all([api.ranked(puuid, false), api.history(puuid, 0, 20).catch((e) => ({ __error: e }))]);
      const [rk, h] = await req;
      const cur = S.ongoing.players[puuid];
      if (cur !== p) return;
      p.ranked = rk;
      if (h && h.__error) { p.status = 'error'; p.error = h.__error.message || '读取失败'; }
      else if (h) {
        const views = [];
        for (const g of (h.games || [])) {
          const me = g.participants.find((x) => x.puuid === puuid);
          if (me) views.push(Object.assign({}, g, { me }));
        }
        views.sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
        p.matches = views.slice(0, 10);
        p.warning = h.warning || null; p.fallback = !!h.fallback; p.source = h.source || 'sgp';
        p.status = 'done';
      }
      if (S.view === 'ongoing') renderCurrent();
    }).catch((e) => { p.status = 'error'; p.error = e.message || '读取失败'; if (S.view === 'ongoing') renderCurrent(); });
  }

  function visiblePlayers(side) {
    const offset = (S.ongoing.page || 0)*5;
    return ongoingRoster(side).slice(offset,offset+5);
  }

  function ensureSideLoaded(side) {
    if (document.hidden) return;
    for (const p of visiblePlayers(side)) if (p.puuid) loadOngoingPlayer(p.puuid);
  }

  function beginRoster(phase) {
    S.ongoing = Object.assign(emptyOngoing(), {phase,pending:true,pendingSince:Date.now()});
    switchView('ongoing');
  }

  async function onOngoingUpdate(o) {
    if (!o?.ready) return;
    const phase = o.phase === 'ChampSelect' ? 'ChampSelect' : 'InProgress';
    const draft = phase === 'ChampSelect';
    const prev = S.ongoing;
    const same = prev.data && prev.phase === phase && (draft || String(prev.data.gameId) === String(o.gameId));
    const og = same ? prev : emptyOngoing();
    const list = o.arena || o.unassigned ? o.all : [...o.teams.teamOne, ...o.teams.teamTwo];
    const rosterKey = list.map(p=>p.puuid || '').join('|');
    if (og.rosterKey !== rosterKey) { og.batchLoaded = false; og.namesDone = false; }
    Object.assign(og,{data:o,ready:true,pending:false,phase,timeoutMsg:null,rosterKey});
    if (!same) og.side = !draft && !o.arena && !o.unassigned && o.teams.teamTwo.length ? 'teamTwo' : 'teamOne';
    S.ongoing = og;
    list.forEach(p=>initOngoingPlayer(p));
    if (!same && (prev.data || prev.phase !== phase) && S.view !== 'ongoing') switchView('ongoing');
    else if (S.view === 'ongoing') renderCurrent();
    ensureOngoingBatch();
    ensureSideLoaded(og.side);
  }

  function onOngoingClear() {
    if (!S.ongoing.data && !S.ongoing.pending) return;
    S.ongoing = emptyOngoing();
    if (S.view === 'ongoing') renderCurrent();
  }

  function ongoingRowHtml(p, party) {
    const og = S.ongoing; const meta = metaSafe();
    const op = og.players[p.puuid] || { puuid: p.puuid, championId: p.championId, status: 'idle' };
    const si = selfInfo();
    const isMe = si && si.puuid === p.puuid;
    const summ = op.summoner || og.summoners[p.puuid] || null;
    const fallbackChamp = U.champion(meta, op.championId || p.championId, '');
    const name = summ?.gameName || summ?.riotId || (isMe ? si.gameName : p.puuid ? (og.namesDone ? '未知玩家' : '读取中…') : '身份隐藏');
    const tag = summ && summ.tagLine ? `#${summ.tagLine}` : '';
    const watched = (S._watched || {})[p.puuid];

    let rankHtml;
    if (op.ranked) rankHtml = RS.render.rankSmallHtml(op.ranked); else if (op.status === 'loading') rankHtml = `${U.loader('auto', 13)}`; else rankHtml = '<span class="muted">—</span>';
    let sumHtml = '<span class="muted">—</span>'; let cells = '';
    if (op.status === 'done' && op.matches) {
      const ms = op.matches;
      const n = ms.length;
      const wins = ms.filter((m) => m.me.win).length;
      const kda = n ? ms.reduce((a, m) => a + (m.me.kills + m.me.assists) / Math.max(1, m.me.deaths), 0) / n : 0;
      const avgScore = n ? ms.reduce((a, m) => a + RS.score.scoreParticipant(m.me, m, S.scoreCfg).total, 0) / n : 0;
      sumHtml = n ? `<span>胜率<b>${Math.round(wins/n*100)}%</b></span><span>KDA<b>${kda.toFixed(2)}</b></span><span>评分<b>${avgScore.toFixed(1)}</b></span><span>评价<b class="quick-grade">${esc(RS.theme.gradeName(RS.score.gradeOf(avgScore,S.scoreCfg),RS.theme.settings.rating))}</b></span>` : '暂无战绩';
      for (let i = 0; i < 10; i++) {
        const m = ms[i];
        if (!m) { cells += `<div class="qcell empty">—</div>`; continue; }
        const c = U.champion(meta, m.me.championId, m.me.championName);
        const tip = `${esc(c.name)} · ${m.me.win ? '胜' : '负'} · KDA ${m.me.kills}/${m.me.deaths}/${m.me.assists}\n${esc(m.queueLabel || '')} · ${U.fmtDuration(m.gameDuration)} · ${U.fmtShort(m.gameCreation)}\n伤害 ${U.fmtInt(m.me.damage)} · 承伤 ${U.fmtInt(m.me.damageTaken)}`;
        cells += `<div class="qcell ${m.me.win ? 'win' : 'lose'}" data-act="open-match" data-gameid="${esc(String(m.gameId))}" data-focus="${esc(p.puuid)}" data-tip="${tip.replace(/"/g, '&quot;')}">
          <span class="imgbox cico"><img loading="lazy" src="${esc(c.icon)}" alt=""></span>
          <span class="rst">${m.me.win ? '胜' : '负'}</span><span class="kline">${m.me.kills}/${m.me.deaths}/${m.me.assists}</span>
        </div>`;
      }
    } else if (op.status === 'error') {
      sumHtml = `<span style="color:var(--lose)">读取失败</span><br><button class="btn sm" data-act="retry-ongoing-player" data-puuid="${esc(p.puuid)}" style="margin-top:3px">重试</button>`;
      cells = `<div class="qcell empty" style="width:100%;flex:1;font-size:11px;padding:0 8px;text-align:left;color:var(--lose)" data-tip="${esc(op.error || '')}">${esc((op.error || '读取失败').slice(0, 22))}</div>`;
    } else {
      sumHtml = `${U.loader('auto', 13)} <span class="muted">加载中…</span>`;
      for (let i = 0; i < 10; i++) cells += `<div class="qcell loading">${i === 0 ? U.loader('auto', 12) : ''}</div>`;
    }
    const mark = [og.friends?.has(p.puuid) ? '朋友' : '', party ? (party.count ? party.label + ' · 同队' + party.count + '局' : party.label) : '', isMe ? '我' : '', ...(watched?.tags || []), watched?.note].filter(Boolean).join(' · ');
    const image = p.championId ? U.imgBox(fallbackChamp.icon,fallbackChamp.name,'current-champ',fallbackChamp.name[0]) : '<span class="current-champ">?</span>';
    return `<div class="quick-row ${isMe ? 'me' : ''}" ${p.puuid ? `data-act="view-profile" data-puuid="${esc(p.puuid)}" role="link" tabindex="0"` : ''}>
      <div class="quick-person"><b title="${esc(name+tag)}">${esc(name+tag)}</b>${image}<div>
        <small>${p.championId ? esc(fallbackChamp.name) : '待选英雄'}</small>
        ${mark ? `<small class="quick-mark" title="${esc(mark)}">${esc(mark)}</small>` : ''}</div></div>
      <div class="qrank">${rankHtml}</div><div class="qsum">${p.puuid ? sumHtml : '—'}</div>
      <div class="cells">${p.puuid ? cells : ''}</div>
    </div>`;
  }

  function ongoingViewHtml() {
    const og = S.ongoing;
    const draft = og.phase === 'ChampSelect';
    const flat = og.data?.arena || og.data?.unassigned;
    const side = og.side;
    const count = ongoingRoster(side).length;
    const parties = flat || !og.friends ? new Map() : RS.score.parties(ongoingRoster(side),og.players,og.data?.gameId,selfInfo()?.puuid,og.friends);
    const pages = Math.ceil(count/5);
    const live = og.pending || og.ready;
    return `<section class="live-board">
      <div class="ongoing-head"><h2>局内速查</h2>
        ${live && !flat ? `<div class="team-toggle">
          <button data-act="ongoing-side" data-side="teamOne" class="${side==='teamOne'?'active':''}">我方</button>
          <button data-act="ongoing-side" data-side="teamTwo" class="${side==='teamTwo'?'active':''}" ${draft || !og.ready ? 'disabled' : ''}>敌方</button>
        </div>` : ''}
        ${pages>1 ? `<div class="team-toggle">${Array.from({length:pages},(_,i)=>`<button data-act="roster-page" data-page="${i}" class="${i===(og.page||0)?'active':''}">${i*5+1}–${Math.min(i*5+5,count)}</button>`).join('')}</div>` : ''}
        <span style="flex:1"></span>${esc(og.data?.queueLabel || '')}
        ${live ? '<button class="btn sm" data-act="refresh-ongoing">刷新</button>' : ''}
      </div>
      ${count ? `<div class="quick-table">
        <div class="quick-headrow"><span>英雄 / 玩家 <span data-tip="近 10 局至少 2 次同队才推测组队。两组双排或一组四排时，推断余下一人为单排。">ⓘ</span></span><span>当前段位</span><span>近 10 场汇总</span><span>近期战绩</span></div>
        ${visiblePlayers(side).map(p=>ongoingRowHtml(p,parties.get(p.puuid))).join('')}
      </div>` : `<div class="ongoing-empty">${og.timeoutMsg ? '' : isWorlds() ? RS.worlds.ident() : '<div class="ring">' + U.loader('auto',42) + '</div>'}<div class="big">${esc(og.timeoutMsg || (live ? '正在读取阵容…' : S.state?.lcu?.connected ? '等待进入选人' : '等待连接客户端'))}</div></div>`}
    </section>`;
  }

  // ── 玩家记录 ─────────────────────────────────────────────────────
  async function refreshLists() {
    try {
      const [w, e] = await Promise.all([api.watchedList(), api.encountersList()]);
      S.lists.watched = w || []; S.lists.encounters = e || []; S.lists.loaded = true;
      refreshWatchedMap();
      if (S.view === 'records') renderCurrent();
      if (S.view === 'ongoing' && S.ongoing.ready) renderCurrent();
    } catch (_) {}
  }

  function recordsViewHtml() {
    const tab = S.records.tab;
    const watched = S.lists.watched || [];
    const enc = S.lists.encounters || [];
    const head = `<div class="panel" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <div class="panel-title" style="margin:0">${U.icon('bookmark', 'ic-sm')}玩家记录</div>
      <span style="flex:1"></span>
      <div class="rec-tabs" style="margin:0"><button class="chip ${tab === 'watched' ? 'active' : ''}" data-act="records-tab" data-tab="watched">已标记玩家 (${watched.length})</button><button class="chip ${tab === 'freq' ? 'active' : ''}" data-act="records-tab" data-tab="freq">常用玩家榜 (${enc.length})</button>
      <button class="chip" data-act="open-manual-add">${U.icon('plus', 'ic-sm')}手动添加标记</button></div>
    </div>`;
    let body = '';
    if (tab === 'watched') {
      if (!watched.length) {
        body = `<div class="panel empty-state" style="margin-top:12px"><b>还没有标记任何玩家</b>可从玩家主页标记或手动添加。</div>`;
      } else {
        body = `<div class="watch-grid" style="margin-top:12px">${watched.map((w) => {
          const name = w.riotId || `${w.gameName || ''}${w.tagLine ? '#' + w.tagLine : ''}` || '未知玩家';
          const manual = String(w.puuid).startsWith('manual:');
          return `<div class="watch-card hover-rise">
            ${U.imgBox(U.profileIcon(w.profileIconId || 29), name, 'round bordered', (name || '玩').slice(0, 1))}
            <div class="wi"><div class="wname">${esc(name)}${manual ? '<span class="badge-pill muted">手动记录</span>' : ''}${w.region ? `<span class="badge-pill muted">${esc(w.region)}</span>` : ''}</div>
              <div class="record-tags">${(w.tags || []).map(tag=>`<span>${esc(tag)}</span>`).join('')}</div><div class="wnote">${w.note ? esc(w.note) : '<span class="muted">（无备注）</span>'}</div>
              <div class="wmeta">相遇 ${w.encounterCount || 0} 次 · 最近相遇 ${w.lastMetAt ? U.relTime(w.lastMetAt) + '（' + U.fmtDate(w.lastMetAt, false) + '）' : '尚未在结算中相遇'} · 标记于 ${U.fmtDate(w.addedAt, false)}</div>
            </div>
            <div class="wactions"><button class="btn sm" data-act="edit-note" data-puuid="${esc(w.puuid)}">编辑备注</button>${!manual ? `<button class="btn sm" data-act="view-profile" data-puuid="${esc(w.puuid)}">主页</button>` : ''}<button class="btn sm danger" data-act="delete-watch" data-puuid="${esc(w.puuid)}">删除</button></div>
          </div>`;
        }).join('')}</div>`;
      }
    } else {
      if (!enc.length) {
        body = `<div class="panel empty-state" style="margin-top:12px"><b>近 14 天内暂无相遇两次以上的玩家</b></div>`;
      } else {
        body = `<div class="panel" style="margin-top:12px"><div class="panel-title">${U.icon('users', 'ic-sm')}常用玩家榜</div>
          <table class="freq-table"><thead><tr><th>#</th><th>玩家 / 备注</th><th>近 14 天相遇</th><th>队友</th><th>对手</th><th>最近英雄</th><th>最近相遇</th><th></th></tr></thead><tbody>
          ${enc.map((e, i) => { const manual = String(e.puuid).startsWith('manual:'); return `<tr data-act="${manual ? '' : 'view-profile'}" data-puuid="${esc(e.puuid)}">
            <td class="mono">${i + 1}</td>
            <td><div class="freq-name">${esc(e.riotId || e.gameName || '未知玩家')}${e.friend ? '<span class="badge-pill friend">朋友</span>' : ''}${e.watched ? '<span class="badge-pill gold">已标记</span>' : ''}${e.region ? `<span class="badge-pill muted">${esc(e.region)}</span>` : ''}</div>${e.note ? `<div class="small" style="color:var(--gold-2);margin-top:2px">${esc(e.note)}</div>` : ''}</td>
            <td><b style="font-size:15px;color:var(--gold-2)">${e.count}</b></td><td>${e.asTeammate}</td><td>${e.asOpponent}</td>
            <td>${e.lastChampionId ? esc(U.champion(metaSafe(),e.lastChampionId,e.lastChampion).name) : esc(e.lastChampion || '—')}</td><td>${e.lastMetAt ? U.fmtDate(e.lastMetAt, false) : '—'}</td>
            <td>${!manual ? `<button class="btn sm" data-act="view-profile" data-puuid="${esc(e.puuid)}">主页</button>` : ''}</td>
          </tr>`; }).join('')}
          </tbody></table>
        </div>`;
      }
    }
    return head + body;
  }

  // ── 弹窗（设置 / 备注 / 手动添加 / 连接 / 报告）────────────────────
  let overlay, overlayContent;
  function openOverlay(html, cls = '') {
    overlay.classList.add('show');
    overlayContent.className = cls;
    overlayContent.innerHTML = html;
  }
  function closeOverlay() {
    overlay.classList.remove('show'); overlayContent.innerHTML = ''; S.modal = null;
    if (S.report.open) { S.report.open = false; }
    if (S._settingsWorking) {
      S.scoreCfg = deepClone(S.savedScoreCfg || S.scoreCfg);
      S._settingsWorking = null;
      if (S.view === 'profile') renderCurrent();
    }
  }
  function modalShell(title, icon, body, actions, cls = '') {
    return `<div class="modal ${cls}">
      <div class="modal-head"><span class="ic" style="color:var(--gold)">${window.RS_ICONS[icon] || ''}</span><h3>${esc(title)}</h3><span class="grow"></span><button class="modal-close" data-act="close-modal">${window.RS_ICONS.cross || ''}</button></div>
      ${body}${actions ? `<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:16px">${actions}</div>` : ''}
    </div>`;
  }

  function openConnectModal() {
    const lcu = (S.state && S.state.lcu) || {};
    const body = `<div class="settings-section"><h4>连接状态</h4>
      <div class="score-preview" style="margin-bottom:10px"><b style="font-size:13px">${lcu.connected ? '已连接客户端' : '尚未连接'}</b><span>${lcu.connected ? `凭据来源：${esc(lcu.source || '—')} · 大区 ${esc((S.state.region || {}).name || '')}` : esc(lcu.error || '请先登录客户端并进入大厅')}</span></div>
      <div class="settings-hint" style="margin-bottom:12px">优先检测运行中的客户端，再检查已知安装位置的日志和 lockfile。检测失败时可手动连接。</div>
      <button class="btn" data-act="retry-connect">${U.icon('refresh', 'ic-sm')}重新检测</button></div>
      <div class="settings-section"><h4>手动连接（仅本次运行内存保存）</h4>
      <div class="form-row"><label>端口 app-port</label><input type="text" id="manPort" placeholder="例如 54321" value=""></div>
      <div class="form-row"><label>remoting-auth-token</label><input type="text" id="manToken" placeholder="客户端日志中的令牌" value=""></div>
      <div style="display:flex;gap:8px"><button class="btn primary" data-act="apply-manual">使用手动凭据</button><button class="btn ghost" data-act="clear-manual">清除手动凭据</button></div>
      <div class="settings-hint">手动凭据只保存在内存，不写入 settings/log；本工具只访问 127.0.0.1 与 *.lol.qq.com。</div></div>`;
    openOverlay(modalShell('连接客户端', 'link', body, `<button class="btn ghost" data-act="close-modal">关闭</button>`));
  }

  function tagEditor(selected=[]) {
    const choices = new Set(['配合默契','操作好','指挥好','心态好','可双排','挂机','消极游戏','言语不当',...selected,...S.lists.watched.flatMap(w=>w.tags || [])]);
    return `<div class="tag-editor"><div class="tag-choices">${[...choices].map(tag =>
      `<button type="button" data-act="toggle-tag" aria-pressed="${selected.includes(tag)}">${esc(tag)}</button>`).join('')}</div>
      <input type="text" id="customTags" placeholder="自定义标签，多个用逗号分隔" maxlength="180"></div>`;
  }
  function selectedTags() {
    const chosen = [...document.querySelectorAll('.tag-choices [aria-pressed=true]')].map(b=>b.textContent);
    const extra = document.getElementById('customTags').value.split(/[,，、]/).map(t=>t.trim()).filter(Boolean);
    const tags = [...new Set([...chosen,...extra])];
    if (tags.length>12 || tags.some(t=>t.length>16)) throw new Error('最多 12 个标签，每个不超过 16 个字');
    return tags;
  }

  function openNoteModal(puuid, name) {
    const w = (S._watched || {})[puuid];
    if (!w) return;
    const body = `<div class="settings-hint" style="margin-bottom:8px">玩家：<b>${esc(name || w.riotId || '')}</b></div>${tagEditor(w.tags)}
      <textarea id="noteText" rows="4" maxlength="120" placeholder="例如：上一把的亚索 / 朋友小号 / 爱送一血" style="width:100%">${esc(w.note || '')}</textarea>
`;
    openOverlay(modalShell('编辑备注', 'pencil', body, `<button class="btn danger" data-act="delete-watch" data-puuid="${esc(puuid)}">删除标记</button><span style="flex:1"></span><button class="btn ghost" data-act="close-modal">取消</button><button class="btn primary" data-act="save-note" data-puuid="${esc(puuid)}">保存</button>`));
    setTimeout(() => { const t = document.getElementById('noteText'); if (t) { t.focus(); t.select(); } }, 30);
  }

  function openManualAddModal() {
    const reg = currentRegion().id || 'HN1';
    const opts = REGION_LIST.map((r) => `<option value="${r}" ${r === reg ? 'selected' : ''}>${REGION_NAMES[r]} · ${r}</option>`).join('');
    const body = `
      <div class="settings-section"><div class="form-row"><label>游戏 ID（名字#Tag）</label><input type="text" id="manName" placeholder="例如：疾风剑豪#12345"></div>
      <div class="form-row"><label>大区</label><select id="manRegion" style="background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:9px;padding:7px 9px;font-size:12.5px">${opts}</select></div>
      ${tagEditor()}<div class="form-row"><label>备注（可选）</label><input type="text" id="manNote" maxlength="120" placeholder="例如：上把挂机的那个"></div></div>`;
    openOverlay(modalShell('手动添加标记', 'user-add', body, `<button class="btn ghost" data-act="close-modal">取消</button><button class="btn primary" data-act="save-manual-add">保存标记</button>`));
  }

  function openSettingsModal() {
    const cfg = deepClone(S.scoreCfg);
    S._settingsWorking = cfg;
    S._previewAvgBefore = S._comp ? S._comp.avgScore : null;
    const w = cfg.weights, b = cfg.baselines;
    const row = (key, label, min, max, step, unit) => `<div class="form-row"><label>${label}</label><input type="range" data-score="w.${key}" min="${min}" max="${max}" step="${step}" value="${w[key]}"><span class="val" id="val-w-${key}">${w[key]}${unit || ''}</span></div>`;
    const brow = (key, label, min, max, step) => `<div class="form-row"><label>${label}</label><input type="range" data-score="b.${key}" min="${min}" max="${max}" step="${step}" value="${b[key]}"><span class="val" id="val-b-${key}">${b[key]}</span></div>`;
    const body = `<div class="score-preview" id="scorePreview"><span>近 20 场平均评分预览</span><b id="prevScore">${S._comp && S._comp.recentCount ? S._comp.avgScore.toFixed(1) : '—'}</b><span id="prevGrade" class="grade-chip grade-${S._comp ? esc(S._comp.grade) : 'C'}">${S._comp ? esc(RS.theme.gradeName(S._comp.grade)) : '—'}</span><span class="muted small" id="prevDiff"></span></div>
      <div class="settings-section"><h4>六维权重（合计 <span id="wSum">${w.kda + w.damage + w.tank + w.kp + w.farm + w.vision}</span>，按权重和归一化）</h4>
      ${row('kda', 'KDA', 0, 40, 1)}${row('damage', '输出占比', 0, 40, 1)}${row('tank', '承伤/减免占比', 0, 40, 1)}${row('kp', '参团率', 0, 40, 1)}${row('farm', '发育（金币/分）', 0, 40, 1)}${row('vision', '视野/控制', 0, 40, 1)}</div>
      <div class="settings-section"><h4>基准值（达到 100 分所需）</h4>
      ${brow('kda', 'KDA 基准', 1, 12, 0.1)}${brow('goldPerMin', '金币/分钟基准', 200, 900, 10)}${brow('visionPerMin', '视野分/分钟基准', 0.5, 5, 0.1)}${brow('ccPerMin', '控制时长秒/分钟（无视野模式）', 0.3, 4, 0.1)}
      <div class="form-row"><label>胜场修正 +</label><input type="range" data-score="winBonus" min="0" max="15" step="1" value="${cfg.winBonus}"><span class="val" id="val-winBonus">${cfg.winBonus}</span></div></div>
      <div class="settings-hint">海斗侧重输出与承伤中更突出的一项，提高参团和控制权重，降低经济权重。峡谷辅助侧重视野与参团。六维得分 0–100 加权平均（权重和归一化）+ 胜场修正（胜 +${cfg.winBonus} / 负 +0），钳制 0–100；等级 S≥85 / A 75–84 / B 65–74 / C 50–64 / D&lt;50。本评分为本工具自定义口径，非官方数据。</div>`;
    openOverlay(modalShell('评分设置', 'settings', body, `<button class="btn ghost" data-act="score-reset">恢复默认</button><span style="flex:1"></span><button class="btn ghost" data-act="close-modal">取消</button><button class="btn primary" data-act="save-settings">保存并应用</button>`));
  }

  function onScoreInput(e) {
    const inp = e.target.closest('[data-score]');
    if (!inp || !S._settingsWorking) return;
    const key = inp.getAttribute('data-score'); const val = Number(inp.value);
    if (key.startsWith('w.')) { const k = key.slice(2); S._settingsWorking.weights[k] = val; const el = document.getElementById('val-w-' + k); if (el) el.textContent = val; }
    else if (key.startsWith('b.')) { const k = key.slice(2); S._settingsWorking.baselines[k] = val; const el = document.getElementById('val-b-' + k); if (el) el.textContent = val; }
    else if (key === 'winBonus') { S._settingsWorking.winBonus = val; const el = document.getElementById('val-winBonus'); if (el) el.textContent = val; }
    const ws = S._settingsWorking.weights; const sum = ws.kda + ws.damage + ws.tank + ws.kp + ws.farm + ws.vision; const sel = document.getElementById('wSum'); if (sel) sel.textContent = sum;
    const oldCfg = S.scoreCfg;
    S.scoreCfg = deepClone(S._settingsWorking);
    if (S.view === 'profile' && S.profile.puuid && S.profile.games.length) {
      const before = S._previewAvgBefore != null ? S._previewAvgBefore : (S._comp ? S._comp.avgScore : null);
      renderCurrent();
      const comp = S._comp;
      const ps = document.getElementById('prevScore'); if (ps) ps.textContent = comp && comp.recentCount ? comp.avgScore.toFixed(1) : '—';
      const pg = document.getElementById('prevGrade'); if (pg) { pg.textContent = comp ? RS.theme.gradeName(comp.grade) : '—'; pg.className = 'grade-chip grade-' + (comp ? comp.grade : 'C'); }
      const pd = document.getElementById('prevDiff'); if (pd && before != null && comp) { const d = comp.avgScore - before; pd.textContent = `（较调整前 ${before.toFixed(1)}，${d >= 0 ? '+' : ''}${d.toFixed(1)}）`; }
    }
  }

  // 报告
  function openReportModal(period) {
    S.report = { open: true, period, anchor: Date.now(), loading: false, html: '', error: null, range: null, progress: null, requestId: 0, key: '', meta: null, prevLoaded: false, htmlReady: false };
    const overlayHtml = `<div class="modal wide" id="reportModal">
      <div class="report-top">
        <span class="ic" style="color:var(--gold)">${window.RS_ICONS.calendar || ''}</span><h3 id="repTitle">${esc(RS.REPORTS[period].label)}</h3>
        <span class="badge-pill muted" id="repTpl">${esc(RS.REPORTS[period].template)}</span>
        <span class="grow"></span>
        <button class="btn sm primary" data-act="report-export" data-kind="copy" id="repCopyBtn">复制图片</button>
        <button class="modal-close" data-act="close-modal" aria-label="关闭报告">${window.RS_ICONS.cross || ''}</button>
      </div>
      <div class="report-body" id="repBody"></div>
      <div class="report-foot"><span class="muted small" id="repFoot">图片包含同伴昵称，隐藏区服标签。</span><span style="flex:1"></span><label class="muted small" style="display:flex;gap:5px;align-items:center"><input type="checkbox" id="repAlias" ${S.settings.reportAlias ? 'checked' : ''}> 优先显示本地备注名</label></div>
    </div>`;
    openOverlay(overlayHtml);
    S.report.open = true;
    updateReportHeader();
    generateReport();
  }
  function updateReportHeader() {
    const r = S.report; if (!r.open) return;
    const range = RS.report.periodRange(r.period, r.anchor);
    r.range = range;
    const { label } = RS.REPORTS[r.period];
    const t = document.getElementById('repTitle');
    if (t) t.textContent = `${label} · ${range.label}`;
    const tp = document.getElementById('repTpl');
    if (tp) tp.textContent = RS.theme.THEMES[RS.theme.current].name;
  }
  function setReportButtons(disabled) {
    const button = document.getElementById('repCopyBtn');
    if (button) button.disabled = disabled;
  }
  function reportBodyState(html) { const b = document.getElementById('repBody'); if (b) b.innerHTML = html; }

  async function generateReport() {
    const r = S.report; if (!r.open) return;
    const self = selfInfo();
    updateReportHeader();
    if (!self) { reportBodyState(`<div class="empty-state"><b>需要先连接客户端</b>报告基于本人（当前登录账号）的战绩生成，请先登录客户端并进入大厅。</div>`); setReportButtons(true); return; }
    r.loading = true; r.error = null; r.htmlReady = false; r.html = '';
    setReportButtons(true);
    const requestId = ++S._reportReq || (S._reportReq = 1);
    r.requestId = requestId;
    const since = r.range.since, until = r.range.until, prevSince = r.range.prevSince, prevUntil = r.range.prevUntil;
    reportBodyState(`<div class="report-loading">${U.loader('auto', 44)}<div id="repProgress">正在拉取 ${esc(r.range.label)} 的战绩（串行分页，避免触发限流）…</div><div class="report-progress"><i></i></div><div class="muted small">年报分页较多时会自动缓存；同一周期 10 分钟内再次打开不重复请求</div></div>`);
    const maxPages = r.period === 'year' ? 200 : r.period === 'month' ? 100 : 24;
    const prevMax = r.period === 'year' ? 80 : r.period === 'month' ? 50 : 16;
    try {
      const friends = api.reportFriends().catch(() => null);
      const cur = await api.reportFetch({ puuid: self.puuid, since, until, requestId, maxPages, ttlMs: 10 * 60 * 1000 });
      if (!S.report.open || S.report.requestId !== requestId) return;
      let prevGames = [];
      try {
        const prev = await api.reportFetch({ puuid: self.puuid, since: prevSince, until: prevUntil, requestId, maxPages: prevMax, ttlMs: 30 * 60 * 1000 });
        prevGames = prev.games || [];
      } catch (_) { prevGames = []; }
      if (!S.report.open || S.report.requestId !== requestId) return;
      const friendNames = await friends;
      if (!S.report.open || S.report.requestId !== requestId) return;
      // 用当前生效的评分配置（与主页一致）
      const out = RS.report.buildReport({ period: r.period, games: cur.games, friendNames, warning: cur.warning || (cur.truncated ? '分页达到上限，仅统计已获取对局' : null), prevGames, range: { since, until, label: r.range.label, prevSince, prevUntil }, meta: metaSafe(), scoreCfg: S.scoreCfg, self, watched: S._watched || {}, alias: !!S.settings.reportAlias });
      if (out.keys?.length) {
        const images = await U.invoke('report:icons', {keys:out.keys}).catch(()=>({}));
        if (!S.report.open || S.report.requestId !== requestId) return;
        out.html = out.html.replace(/<!--icon:([a-z]+:\d+)-->/g, (_,key) =>
          images?.[key] ? '<img alt="" src="'+images[key]+'">' : '');
      }
      r.loading = false; r.range = Object.assign({}, r.range); r.html = out.html; r.htmlReady = true; r.warning = cur.warning || null; r.cached = !!cur.cached; r.gamesCount = (cur.games || []).length;
      if (out.empty) {
        reportBodyState(`<div class="empty-state"><b>${esc(r.range.label)} 没有对局记录</b>该周期内没有找到本人参与的对局（SGP 返回 0 场${cur.warning ? ' · ' + esc(cur.warning) : ''}）。可以返回报告页选择其他周期，或确认该时间段是否玩过游戏。</div>`);
        setReportButtons(true);
        return;
      }
      renderReportFrame(out.html);
      setReportButtons(false);
    } catch (e) {
      if (!S.report.open || S.report.requestId !== requestId) return;
      r.loading = false; r.error = e.message || '报告生成失败';
      reportBodyState(`<div class="empty-state"><b>报告生成失败</b>${esc(r.error)}${/SGP/.test(r.error) ? '<br>请确认客户端已登录且 SGP 大区节点可达。' : ''}<div style="margin-top:12px"><button class="btn" data-act="report-regen">重试</button></div></div>`);
      setReportButtons(true);
    }
  }

  function renderReportFrame(html) {
    const body = document.getElementById('repBody');
    if (!body) return;
    body.innerHTML = '<div class="report-frame-wrap" id="repFrameWrap"><iframe id="repFrame" sandbox="allow-same-origin"></iframe></div>';
    const wrap = document.getElementById('repFrameWrap');
    const frame = document.getElementById('repFrame');
    frame.style.width = '1080px';
    frame.style.transform = 'scale(1)';
    frame.setAttribute('scrolling','no');
    frame.style.pointerEvents = 'none';
    frame.addEventListener('load', () => {
      const main = frame.contentDocument?.querySelector('main');
      if (!main) return;
      function fit() {
        const h = Math.ceil(main.getBoundingClientRect().height);
        const css = getComputedStyle(body);
        const scale = Math.min(1,(body.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight))/1080);
        frame.style.height = h+'px';
        frame.style.transform = 'scale('+scale+')';
        wrap.style.width = Math.ceil(1080*scale)+'px';
        wrap.style.height = Math.ceil(h*scale)+'px';
      }
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(body);
      observer.observe(main);
      frame.contentWindow.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
    });
    frame.srcdoc = html;
  }

  // ── 报告（独立页面：选周期打开报告弹窗）─────────────────────────────
  function reportViewHtml() {
    if (isWorlds()) return RS.worlds.reports();
    const cards = Object.keys(RS.REPORTS).map((k) => {
      const r = RS.REPORTS[k];
      return `<button type="button" class="report-btn" data-act="open-report" data-period="${k}"><b>${esc(r.label)}</b><span class="small">${esc(r.template)}</span><span class="small">点击预览并复制图片</span></button>`;
    }).join('');
    return `<div class="section-gap" style="margin-top:0">
      <div class="sec-head"><div><p class="eyebrow">Reports</p><h2 class="sec">报告</h2></div>
        <p class="sec-note">图片包含同伴昵称，隐藏区服标签。同一周期 10 分钟内再次打开不重复请求。</p></div>
      <div class="report-cards">${cards}</div>
    </div>`;
  }

  // ── 全局事件绑定 ─────────────────────────────────────────────────
  function syncCloseAction(action) {
    S.settings.closeAction = action;
    document.querySelectorAll('#closeAction button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.close===action)));
  }
  function bindGlobalEvents() {
    const prompt = document.getElementById('closePrompt');
    const remember = document.getElementById('rememberClose');
    window.rift.on('win:prompt', () => {
      if (!prompt.open) { remember.checked = false; prompt.showModal(); }
    });
    async function saveClose(action) {
      try {
        await api.saveSettings({closeAction:action});
        syncCloseAction(action);
      } catch { U.toast('关闭方式保存失败','error'); }
    }
    prompt.addEventListener('click', async e => {
      const action = e.target.closest('button')?.value;
      if (!action) return;
      prompt.close();
      if (action === 'cancel') return;
      if (remember.checked) await saveClose(action);
      window.rift.send('win:' + action);
    });
    document.addEventListener('click', e => {
      const mode = e.target.closest('[data-render]');
      if (mode) {
        api.saveSettings({memorySaver: mode.dataset.render==='eco'}).then(saved=>{
          S.settings.memorySaver = saved.memorySaver;
          document.querySelectorAll('[data-render]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.render==='eco')===saved.memorySaver)));
          U.toast('渲染模式已保存，重启观峡后生效','ok');
        }).catch(err=>U.toast(err.message,'error'));
      }
      const size = e.target.closest('[data-start-size]');
      if (size) {
        const startMaximized = size.dataset.startSize === 'max';
        api.saveSettings({startMaximized}).then(saved=>{
          S.settings.startMaximized = saved.startMaximized;
          document.querySelectorAll('[data-start-size]').forEach(b=>b.setAttribute('aria-pressed',String((b.dataset.startSize==='max')===saved.startMaximized)));
        }).catch(err=>U.toast(err.message,'error'));
      }
      const button = e.target.closest('#closeAction button');
      if (button) saveClose(button.dataset.close);
    });
    overlay = document.getElementById('overlay');
    overlayContent = document.getElementById('overlayContent');
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeOverlay(); });

    document.addEventListener('click', async (e) => {
      const menu = document.querySelector('#demoActions details[open]');
      if (menu && !e.target.closest('summary')) menu.open = false;
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const act = el.getAttribute('data-act');
      try { await handleAction(act, el, e); } catch (err) { U.toast(err.message || String(err), 'error', 3600); }
    });
    document.addEventListener('input', (e) => {
      if (e.target.closest('[data-score]')) onScoreInput(e);
    });
    document.addEventListener('change', async (e) => {
      if (e.target && e.target.id === 'repAlias') {
        const checked = !!e.target.checked;
        S.settings.reportAlias = checked;
        api.saveSettings({ reportAlias: checked }).catch(() => {});
        if (S.report.open && S.report.htmlReady) generateReport();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (prompt.open) return;
      if (e.key === 'Enter' && e.target.matches('.quick-row[role=link], .match-row[role=link]')) { e.target.click(); return; }
      if (e.key === 'Escape' && overlay.classList.contains('show')) closeOverlay();
      if (e.key === 'Escape') document.querySelector('#demoActions details[open]')?.removeAttribute('open');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); const i = document.getElementById('searchInput'); if (i) { i.focus(); i.select(); } }
    });
    // tab 切换
    document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => onTabClick(t.getAttribute('data-tab'))));
    // 主题切换后：切换主题（reason=switch）→ 回到主页并渐显；在主题设置页调色/昼夜 → 原地同步；其余重绘当前视图
    document.addEventListener('rs-theme', (e) => {
      const { reason, ...themeSettings } = e.detail;
      S.settings.theme = themeSettings;
      if (reason === 'switch') {
        updateChrome();
        if (S.view !== 'profile') switchView('profile'); else renderCurrent();
        return;
      }
      if (S.view === 'theme') return;
      if (S.view) renderCurrent();
    });
  }

  async function onTabClick(tab) {
    if (S.report.open) { /* modal open: ignore */ }
    if (tab === 'profile') {
      const si = selfInfo();
      if (si) {
        if (S.profile.puuid !== si.puuid || !S.profile.isSelf) await loadProfile(si);
        else switchView('profile');
      } else { S.profile = emptyProfile(); switchView('profile'); }
      return;
    }
    if (tab === 'ongoing') { switchView('ongoing'); return; }
    if (tab === 'detail') {
      if (!S.view || S.view !== 'detail') switchView('detail');
      else renderCurrent();
      return;
    }
    if (tab === 'records') { switchView('records'); await refreshLists(); return; }
    if (tab === 'theme' || tab === 'preferences') { switchView(tab); return; }
    if (tab === 'report') { switchView('report'); return; }
  }

  function markDisabled(el, disabled, text) {
    if (!el) return;
    el.disabled = !!disabled;
    if (text != null) { el.dataset.orig = el.dataset.orig || el.innerHTML; el.innerHTML = disabled ? text : el.dataset.orig; }
  }

  async function handleAction(act, el, e) {
    // ── 窗口/弹层 ──
    if (act === 'close-modal') { closeOverlay(); return; }
    if (act === 'search-history') {
      const h = S.search.history[Number(el.getAttribute('data-idx'))];
      if (!h) return;
      const input = document.getElementById('searchInput'); if (input) input.value = h.riotId || `${h.gameName}#${h.tagLine}`;
      showSearchHist(false);
      if (selfInfo() && selfInfo().puuid === h.puuid) await loadProfile(selfInfo());
      else await loadProfile(Object.assign({}, h, { source: 'history' }));
      return;
    }
    if (act === 'rank-metric') { updateRanking(el.dataset.metric); return; }
    if (act === 'chart-tab') { RS.linefield.setChart(el.getAttribute('data-chart-tab')); return; }
    if (act === 'open-report') { openReportModal(el.getAttribute('data-period') || 'week'); return; }
    if (act === 'report-regen') { generateReport(); return; }
    if (act === 'report-export') {
      const kind = el.getAttribute('data-kind'); const r = S.report;
      if (!r.html) return;
      el.disabled = true;
      try {
        const label = RS.REPORTS[r.period].label;
        const res = await api.exportReport({ kind, html: r.html, defaultName: `RIFTSCOPE 观峡-${label}-${r.range.label}`, width: 1080 });
        if (res?.copied) U.toast('报告图片已复制，可直接粘贴到聊天框', 'ok', 3200);
        else if (res && !res.canceled) U.toast(`${kind.toUpperCase()} 已保存：${res.path}` , 'ok', 3600);
      } catch (err) { U.toast('导出失败：' + (err.message || err), 'error', 3600); }
      finally { el.disabled = false; }
      return;
    }

    // ── 连接 ──
    if (act === 'open-connect') { openConnectModal(); return; }
    if (act === 'retry-connect') {
      el.disabled = true; const old = el.innerHTML; el.innerHTML = `${U.loader('auto', 14)} 检测中…`;
      try {
        const st = await api.refreshIdentity(); applyState(Object.assign({}, S.state, st, { settings: S.settings }));
        if (st.lcu && st.lcu.connected) { U.toast('已连接客户端', 'ok'); closeOverlay(); const si = selfInfo(); if (si) await loadProfile(si); }
        else { U.toast('尚未检测到已登录的客户端', 'error'); renderCurrent(); if (overlay.classList.contains('show')) openConnectModal(); }
      } finally { el.disabled = false; el.innerHTML = old; }
      return;
    }
    if (act === 'apply-manual') {
      const port = (document.getElementById('manPort') || {}).value || '';
      const token = (document.getElementById('manToken') || {}).value || '';
      if (!port || !token) { U.toast('请填写端口与令牌', 'error'); return; }
      try {
        const st = await api.setManual(port.trim(), token.trim()); applyState(Object.assign({}, S.state, st, { settings: S.settings }));
        if (st.lcu && st.lcu.connected) { U.toast('手动凭据连接成功', 'ok'); closeOverlay(); const si = selfInfo(); if (si) await loadProfile(si); }
        else U.toast('连接失败：请检查端口与令牌', 'error');
      } catch (err) { U.toast(err.message || '连接失败', 'error'); }
      return;
    }
    if (act === 'clear-manual') { const st = await api.clearManual(); applyState(Object.assign({}, S.state, st, { settings: S.settings })); U.toast('已清除手动凭据', 'ok'); return; }

    // ── 主页 ──
    if (act === 'refresh-profile') { await loadProfile(Object.assign({}, S.profile.info, { puuid: S.profile.puuid }), { force: true, keepView: true }); return; }
    if (act === 'profile-back') { await returnFromProfile(); return; }
    if (act === 'back-self') { const si = selfInfo(); if (si) await loadProfile(si); else U.toast('未连接客户端', 'error'); return; }
    if (act === 'copy-id') {
      const { gameName, tagLine, riotId } = S.profile.info;
      const id = gameName && tagLine ? `${gameName}#${tagLine}` : riotId || gameName;
      if (!id) { U.toast('暂无可复制的玩家 ID', 'error'); return; }
      try {
        await navigator.clipboard.writeText(id);
        el.textContent = '已复制';
        el.disabled = true;
        setTimeout(() => { el.textContent = '复制 ID'; el.disabled = false; }, 1400);
      } catch (_) { U.toast('复制失败，请检查剪贴板权限', 'error'); }
      return;
    }
    if (act === 'frequency') {
      const wrap = el.closest('.frequency');
      for (const button of wrap.querySelectorAll('[data-act=frequency]')) button.setAttribute('aria-pressed', button === el);
      for (const table of wrap.querySelectorAll('table:not([data-kind=items])')) table.hidden = table.dataset.kind !== el.dataset.stat;
      return;
    }
    if (act === 'match-page') return changeMatchPage(el.dataset.dir);
    if (act === 'jump') {
      if (el.dataset.target.startsWith('w22-match-') && S.profile.history?.page) {
        S.profile.history.page = 0;
        renderCurrent();
      }
      const target = document.getElementById(el.dataset.target);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'start', behavior: U.reducedMotion() ? 'instant' : 'smooth' });
      return;
    }
    if (act === 'mode') {
      const mode = el.dataset.mode;
      if (!RS.QUEUE_GROUPS.some(g => g.key === mode)) return;
      S.profile.history.page = 0;
      S.profile.mode = S.settings.profileMode = mode;
      const keyboard = el.matches(':focus-visible');
      renderCurrent();
      if (keyboard) document.querySelector(`[data-act="mode"][data-mode="${mode}"]`)?.focus({ preventScroll: true });
      if (isWorlds() && !U.reducedMotion()) {
        document.querySelector('.stats')?.animate([
          { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }
        ], { duration: 280, easing: 'cubic-bezier(.18,.78,.18,1)' });
      }
      await api.saveSettings({ profileMode: mode });
      return;
    }
    if (act === 'toggle-watch') {
      const w = (S._watched || {})[S.profile.puuid];
      if (w) { openNoteModal(S.profile.puuid, S.profile.info.riotId); return; }
      const info = S.profile.info;
      try {
        await api.watchedAdd({ puuid: info.puuid, gameName: info.gameName, tagLine: info.tagLine, riotId: info.riotId || `${info.gameName}#${info.tagLine}`, region: currentRegion().id || info.region || '', profileIconId: info.profileIconId, source: 'profile' }, '');
        await refreshLists(); renderCurrent(); openNoteModal(info.puuid,info.riotId);
      } catch (err) { U.toast(err.message || '标记失败', 'error'); }
      return;
    }
    if (act === 'export-snapshot') {
      el.disabled = true; const old = el.innerHTML; el.innerHTML = `${U.loader('auto', 14)} 生成中…`;
      try {
        const pf = S.profile; const comp = S._comp || deriveProfile();
        const si = selfInfo();
        const tpl = currentRegion();
        const info2 = Object.assign({}, pf.info, { regionName: tpl.name, regionId: tpl.id });
        const html = RS.report.snapshotHtml({ comp, pfInfo: info2, meta: metaSafe(), scoreCfg: S.scoreCfg, isSelf: pf.isSelf, avg: comp.avgScore });
        const res = await api.exportReport({ kind: 'png', html, defaultName: `RIFTSCOPE 观峡-快照-${pf.isSelf ? (pf.info.gameName || '我') : '他人'}`, width: 960 });
        if (res && !res.canceled) U.toast('快照已保存：' + res.path, 'ok', 4200);
      } catch (err) { U.toast('快照导出失败：' + (err.message || err), 'error', 3600); }
      finally { el.disabled = false; el.innerHTML = old; }
      return;
    }
    if (act === 'open-match') { const gid = el.getAttribute('data-gameid'); openDetail(gid, el.getAttribute('data-focus') || null); return; }
    if (act === 'view-profile') {
      const puuid = el.getAttribute('data-puuid'); if (!puuid) return;
      const info = resolvePlayerInfo(puuid);
      await loadProfile(info);
      return;
    }

    // ── 对局详情 ──
    if (act === 'retry-detail') { openDetail(el.getAttribute('data-gameid'), S.detail.focusPuuid, { noSwitch: S.view === 'detail' }); return; }
    if (act === 'detail-back') { switchView('profile'); return; }
    // ── 局内速查 ──
    if (act === 'roster-page') {
      S.ongoing.page = Number(el.dataset.page); renderCurrent(); ensureSideLoaded(S.ongoing.side); return;
    }
    if (act === 'ongoing-side') {
      if (el.disabled || S.ongoing.phase === 'ChampSelect') return;
      S.ongoing.page = 0;
      const side = el.getAttribute('data-side');
      if (!side || side === S.ongoing.side) return;
      S.ongoing.side = side; renderCurrent(); ensureSideLoaded(side);
      return;
    }
    if (act === 'refresh-ongoing') {
      el.disabled = true; const old = el.innerHTML; el.innerHTML = `${U.loader('auto', 14)} 读取中…`;
      try {
        const o = await api.ongoing(true);
        if (o?.ready) {
          for (const player of visiblePlayers(S.ongoing.side)) {
            const op = S.ongoing.players[player.puuid];
            if (op && op.status !== 'loading') op.status = 'idle';
          }
        }
        if (o && o.ready) await onOngoingUpdate(o);
        else { S.ongoing.pending = !!(o && ['InProgress','ChampSelect'].includes(o.phase)); S.ongoing.pendingSince = S.ongoing.pendingSince || Date.now(); S.ongoing.timeoutMsg = null; renderCurrent(); }
      } catch (err) { U.toast(err.message || '刷新失败', 'error'); }
      finally { if (document.body.contains(el)) { el.disabled = false; el.innerHTML = old; } }
      return;
    }
    if (act === 'retry-ongoing-player') { const id = el.getAttribute('data-puuid'); const p = S.ongoing.players[id]; if (p) { p.status = 'idle'; loadOngoingPlayer(id); } return; }
    // ── 记录面板 ──
    if (act === 'records-tab') { S.records.tab = el.getAttribute('data-tab') || 'watched'; await refreshLists(); renderCurrent(); return; }
    if (act === 'open-manual-add') { openManualAddModal(); return; }
    if (act === 'save-manual-add') {
      const nameRaw = ((document.getElementById('manName') || {}).value || '').trim();
      const region = ((document.getElementById('manRegion') || {}).value || '').trim();
      const note = ((document.getElementById('manNote') || {}).value || '').trim();
      const i = nameRaw.lastIndexOf('#');
      if (i <= 0 || i === nameRaw.length - 1) { U.toast('请输入完整 名字#Tag', 'error'); return; }
      const gameName = nameRaw.slice(0, i).trim(), tagLine = nameRaw.slice(i + 1).trim();
      let player = { gameName, tagLine, riotId: `${gameName}#${tagLine}`, region, source: 'manual' };
      // 已连接客户端时尝试解析真实 PUUID
      if (S.state.lcu && S.state.lcu.connected) {
        try { const s = await api.search(gameName, tagLine); if (s && s.puuid) player = Object.assign({}, s, { region, source: 'manual-search' }); } catch (_) {}
      }
      if (!player.puuid) player.puuid = `manual:${nameRaw.toLowerCase().replace(/\s+/g, '')}`;
      try { await api.watchedAdd({...player,tags:selectedTags()}, note); await refreshLists(); closeOverlay(); S.records.tab = 'watched'; renderCurrent(); U.toast('已添加标记', 'ok'); } catch (err) { U.toast(err.message || '添加失败', 'error'); }
      return;
    }
    if (act === 'toggle-tag') {
      el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true')); return;
    }
    if (act === 'edit-note') { const puuid = el.getAttribute('data-puuid'); const w = (S._watched || {})[puuid]; if (w) openNoteModal(puuid, w.riotId); return; }
    if (act === 'save-note') {
      const puuid = el.getAttribute('data-puuid'); const note = ((document.getElementById('noteText') || {}).value || '').trim();
      await api.watchedUpdate(puuid, note, selectedTags()); await refreshLists(); closeOverlay(); U.toast('备注已保存', 'ok');
      if (S.view === 'profile' && S.profile.puuid === puuid) renderCurrent();
      return;
    }
    if (act === 'delete-watch') {
      const puuid = el.getAttribute('data-puuid');
      if (!puuid) return;
      try { await api.watchedRemove(puuid); await refreshLists(); closeOverlay(); U.toast('已删除标记', 'ok'); if (S.view === 'records') renderCurrent(); if (S.view === 'profile') renderCurrent(); } catch (err) { U.toast(err.message || '删除失败', 'error'); }
      return;
    }
    // ── 评分设置 ──
    if (['resource-auto','resource-refresh','resource-repair'].includes(act)) {
      const auto=act==='resource-auto';
      const repair=act==='resource-repair';
      const root=document.getElementById('gameResources');
      root.querySelector('[role=status]').textContent=auto?'正在保存…':repair?'正在校验图标并修复缺失资源…':'正在检查游戏资源…';
      root.querySelectorAll('button').forEach(b=>b.disabled=true);
      try {
        await resourceStatus(await (auto ? U.invoke('resources:auto',{enabled:el.getAttribute('aria-pressed')!=='true'})
          : U.invoke('resources:refresh',{repair})));
      } finally {
        root.querySelector('[data-act=resource-auto]').disabled=false;
        await resourceStatus();
      }
      return;
    }
    if (act === 'release-check') {
      const status = document.getElementById('releaseStatus');
      status.textContent='正在查询 GitHub…';
      el.disabled=true;
      try {
        const release = await U.invoke('release:check');
        status.textContent=release.newer ? '发现 v'+release.version+' ' : '已是最新正式版';
        if (release.newer) {
          const button=document.createElement('button');
          button.className='ts-link';
          button.textContent='前往 GitHub 下载';
          button.onclick=()=>U.invoke('release:open',{url:release.url}).catch(e=>U.toast(e.message,'error'));
          status.append(button);
        }
      } catch(e) { status.textContent=e.message; }
      finally { el.disabled=false; }
      return;
    }
    if (act === 'restart-ux') {
      try {
        if (await U.invoke('client:restart-ux')) U.toast('已请求重启客户端界面');
      } catch (e) { U.toast(e.message,'error'); }
      return;
    }
    if (act === 'open-settings') { openSettingsModal(); return; }
    if (act === 'score-reset') {
      S._settingsWorking = deepClone(RS.SCORE); S.scoreCfg = deepClone(RS.SCORE);
      openSettingsModal(); // 重新渲染滑块
      if (S.view === 'profile' && S.profile.puuid) renderCurrent();
      return;
    }
    if (act === 'save-settings') {
      const cfg = S._settingsWorking || S.scoreCfg;
      try {
        const saved = await api.saveSettings({ score: cfg });
        S.settings = saved; S.scoreCfg = mergeScoreCfg(saved.score); S.savedScoreCfg = deepClone(S.scoreCfg); S._settingsWorking = null;
        closeOverlay(); U.toast('评分设置已保存并应用', 'ok'); updateChrome(); renderCurrent();
      } catch (err) { U.toast(err.message || '保存失败', 'error'); }
      return;
    }
    // ── 演示模式触发（仅 RIFTSCOPE_MOCK=1 时显示按钮）──
    if (act === 'mock-postgame') { api.mockTrigger('postgame'); U.toast('已触发模拟结算弹窗', 'ok'); return; }
    if (act === 'mock-ongoing') { api.mockTrigger('ongoing'); U.toast('已触发模拟开局', 'ok'); return; }
    if (act === 'mock-end') { api.mockTrigger('end'); U.toast('已触发模拟对局结束', 'ok'); return; }
  }

  // 从缓存信息里解析玩家资料（用于点击任意 PUUID 打开主页）
  function resolvePlayerInfo(puuid) {
    const meta = metaSafe();
    const info = { puuid, source: 'click' };
    // 已缓存召唤师
    const cached = api.cache.summoners.get(puuid);
    if (cached) Object.assign(info, cached);
    // watched
    const w = (S._watched || {})[puuid];
    if (w) Object.assign(info, { gameName: w.gameName, tagLine: w.tagLine, riotId: w.riotId, region: w.region, profileIconId: w.profileIconId || info.profileIconId });
    // ongoing players
    const op = S.ongoing.players[puuid];
    if (op && op.summoner) Object.assign(info, op.summoner);
    // detail data / popup-provided data
    const tryParticipants = (d) => { const p = d && (d.participants || []).find((x) => x.puuid === puuid); if (p) Object.assign(info, { gameName: p.gameName, tagLine: p.tagLine, riotId: p.riotId, profileIconId: p.profileIcon || info.profileIconId, region: currentRegion().id }); };
    tryParticipants(S.detail && S.detail.data);
    tryParticipants(S.profile && S.profile.games && { participants: S.profile.games.flatMap((g) => g.participants) });
    if (S.ongoing.data) { const all = S.ongoing.data.arena ? S.ongoing.data.all : [...S.ongoing.data.teams.teamOne, ...S.ongoing.data.teams.teamTwo]; if (all.some((p) => p.puuid === puuid) && !info.region) info.region = currentRegion().id; }
    if (!info.region) info.region = currentRegion().id || '';
    return info;
  }

  // ── 主进程事件 ───────────────────────────────────────────────────
  function initRiftListeners() {
    window.rift.on('lcu:status', (st) => {
      if (!st) return;
      const prev = S.state || {};
      const wasConn = !!(prev.lcu && prev.lcu.connected);
      const wasPuuid = prev.lcu && prev.lcu.summoner && prev.lcu.summoner.puuid;
      if (st.settings?.closeAction) syncCloseAction(st.settings.closeAction);
      applyState(Object.assign({}, prev, st, { settings: S.settings }));
      const nowConn = !!(st.lcu && st.lcu.connected);
      const nowPuuid = st.lcu && st.lcu.summoner && st.lcu.summoner.puuid;
      if (wasConn && (!nowConn || wasPuuid !== nowPuuid)) {
        profileHistory.length = 0;
        Object.values(api.cache).forEach(c => c.clear());
      }
      if (nowConn && (!wasConn || wasPuuid !== nowPuuid)) {
        S.scoreInit = false;
        const sst = st.settings || S.settings;
        S.scoreCfg = mergeScoreCfg(sst.score); S.savedScoreCfg = deepClone(S.scoreCfg); S.scoreInit = true;
        if (S.view === 'profile' || S.view === '') { const si = selfInfo(); if (si) loadProfile(si, { skipPixel: S.view !== 'profile' }); }
      } else if (!nowConn && wasConn) {
        S.ongoing = emptyOngoing(); S.detail = emptyDetail();
        if (S.view === 'profile' && S.profile.isSelf) { S.profile = emptyProfile(); renderCurrent(); }
        else if (S.view === 'ongoing' || S.view === 'detail') renderCurrent();
      }
    });
    window.rift.on('lcu:phase', ({phase}) => {
      if (S.state?.lcu) S.state.lcu.phase = phase;
      updateChrome();
      if (phase === 'ChampSelect' || phase === 'InProgress') beginRoster(phase);
      else if (phase === 'None' || phase === 'Lobby') onOngoingClear();
    });
    window.rift.on('ongoing:update', (o) => { onOngoingUpdate(o).catch(() => {}); });
    window.rift.on('ongoing:pending', (o) => {
      if (!S.ongoing.data) {
        const alreadyWaiting = S.ongoing.pending;
        S.ongoing.pending = true; S.ongoing.pendingSince = (o && o.since) || S.ongoing.pendingSince || Date.now();
        if (o && o.gameId) S.ongoing.pendingGameId = o.gameId;
        // The tracker repeats this event while polling. Keep the active animation running.
        if (S.view === 'ongoing' && !alreadyWaiting) renderCurrent();
      }
    });
    window.rift.on('ongoing:timeout', (o) => {
      S.ongoing.timeoutMsg = (o && o.message) || '读条超过 90 秒仍未拿到对局阵容，请稍后点击刷新';
      if (S.view === 'ongoing') renderCurrent();
    });
    window.rift.on('ongoing:clear', () => onOngoingClear());
    const refreshed = new Set();
    window.rift.on('postgame:done', async ({gameId, detail}) => {
      if (!gameId || refreshed.has(gameId)) return;
      refreshed.add(gameId);
      api.cache.history.clear();
      api.cache.ranked.clear();
      const si = selfInfo();
      if (si && (!S.profile.puuid || S.profile.isSelf)) await loadProfile(si,{force:true,noSwitch:true,quiet:true,latest:detail});
      else if (si) await Promise.allSettled([api.history(si.puuid,0,20,true),api.history(si.puuid,20,20,true),api.ranked(si.puuid,true)]);
      if (S.view === 'ongoing' && !S.ongoing.data) renderCurrent();
    });
    window.rift.on('postgame:failed', (d) => {
      U.toast(`上局战绩尚未入库（对局 ${d.gameId || ''}）：已轮询约 60 秒，可稍后重试`, 'error', 5200);
    });
    window.rift.on('reminder:shown', () => {});
    window.rift.on('watched:changed', (list) => {
      S.lists.watched = list || [];
      refreshWatchedMap();
      if (S.view === 'records') renderCurrent();
      if (S.view === 'ongoing' && S.ongoing.ready) renderCurrent();
      if (S.view === 'profile' && S.profile.puuid) renderCurrent();
    });
    window.rift.on('encounters:changed', () => { refreshLists(); });
    window.rift.on('ddragon:updated', (meta) => {
      if (meta) {
        S.meta=meta;
        U.applyResources(meta);
        if(S.view==='preferences') resourceStatus();
        else renderCurrent();
      }
    });
    window.rift.on('win:snapshot', epoch => {
      const search = document.getElementById('searchInput');
      const dirtyLabels = [...document.querySelectorAll('.grade-editor input')].some(input=>input.value!==input.defaultValue);
      const busy = dirtyLabels || S.report.open || S._settingsWorking || overlay.classList.contains('show') ||
        document.querySelector('dialog[open], [aria-busy="true"], textarea:focus, input:focus:not(#searchInput), button:disabled[data-act="export-snapshot"]');
      window.rift.send('win:sleep', {epoch, snapshot: busy ? null : {
        account:selfInfo()?.puuid, region:currentRegion().id, view:S.view, tab:S.records.tab, query:search.value,
        profile:S.profile.info, gameId:S.detail.gameId, focus:S.detail.focusPuuid,
        scroll:document.getElementById('main').scrollTop
      }});
    });
    window.rift.on('app:navigate', async (nav) => {
      if (nav?.resume) {
        const s = nav.resume;
        if (s.account !== selfInfo()?.puuid || s.region !== currentRegion().id) return;
        S.records.tab = s.tab;
        document.getElementById('searchInput').value = s.query || '';
        if (s.view === 'detail' && s.gameId) await openDetail(s.gameId,s.focus);
        else if (s.view === 'profile' && s.profile?.puuid && !s.profile.self) await loadProfile(s.profile);
        else if (s.view && s.view !== 'profile') await onTabClick(s.view);
        requestAnimationFrame(() => { document.getElementById('main').scrollTop = s.scroll; });
        return;
      }
      if (!nav) return;
      if (nav.view === 'profile' && nav.openProfile) {
        closeOverlay();
        await loadProfile(Object.assign({}, nav.openProfile, { source: 'popup' }));
      } else if (nav.view === 'detail' && nav.gameId) {
        closeOverlay();
        await openDetail(nav.gameId, nav.focusPuuid || null);
      }
    });
    window.rift.on('report:progress', (p) => {
      if (!S.report.open || p.requestId !== S.report.requestId) return;
      const el = document.getElementById('repProgress');
      if (el) el.textContent = `正在拉取 ${S.report.range ? S.report.range.label : ''} 的战绩：已扫描 ${p.scanned || 0} 场，命中 ${p.fetched || 0} 场（第 ${p.pages || 1} 页，串行低并发）…`;
    });
  }

  // 启动
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot().catch((e) => { console.error(e); U.toast('启动失败：' + (e.message || e), 'error', 5000); }));
  else boot().catch((e) => { console.error(e); U.toast('启动失败：' + (e.message || e), 'error', 5000); });
})();
