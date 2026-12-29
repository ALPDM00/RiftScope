/* 弹窗：赛后结算卡 / 重逢提醒卡（独立窗口，showInactive 不抢焦点） */
(function () {
  const RS = window.RS;
  const U = RS.util;
  const esc = U.esc;

  const qs = new URLSearchParams(location.search);
  let popupId = qs.get('id') || '';
  let kind = qs.get('kind') || 'postgame';
  let payload = null;
  let meta = null;
  let scoreCfg = RS.SCORE;
  let ranksMap = {};
  let watchedMap = {};

  const inv = window.rift.invoke;

  function unwrap(res) { if (res && res.ok) return res.data; throw new Error((res && res.error && res.error.message) || '请求失败'); }

  function normalizeScoreCfg(saved) {
    const s = JSON.parse(JSON.stringify(RS.SCORE));
    if (saved && typeof saved === 'object') {
      if (saved.weights) for (const k of Object.keys(s.weights)) s.weights[k] = Number(saved.weights[k] ?? s.weights[k]);
      if (saved.baselines) for (const k of Object.keys(s.baselines)) s.baselines[k] = Number(saved.baselines[k] ?? s.baselines[k]);
      if (saved.winBonus != null) s.winBonus = Number(saved.winBonus);
    }
    return s;
  }

  function setTitle() {
    const t = document.getElementById('popTitle');
    t.textContent = kind === 'postgame' ? '赛后结算 · RIFTSCOPE 观峡' : '重逢提醒 · RIFTSCOPE 观峡';
    document.title = t.textContent;
    document.getElementById('icMin').innerHTML = window.RS_ICONS.minus || '';
    document.getElementById('icClose').innerHTML = window.RS_ICONS.cross || '';
  }

  async function refreshWatched() {
    try {
      const list = unwrap(await inv('watched:list'));
      watchedMap = {};
      for (const w of list) watchedMap[w.puuid] = w;
    } catch (_) {}
  }

  async function loadRanks() {
    if (kind !== 'postgame' || !payload || !payload.detail) return;
    const ids = Array.from(new Set(payload.detail.participants.map((p) => p.puuid).filter((p) => p && !String(p).startsWith('manual:'))));
    if (!ids.length) return;

    let idx = 0;
    const worker = async () => {
      while (idx < ids.length) {
        const id = ids[idx++];
        try {
          const res = await inv('sgp:ranked', { puuid: id });
          ranksMap[id] = res.ok ? res.data : { ok: false, error: (res.error && res.error.message) || '段位不可读', solo: null, flex: null };
        } catch (e) {
          ranksMap[id] = { ok: false, error: e.message || '段位不可读', solo: null, flex: null };
        }
        const cell = [...document.querySelectorAll('.result-board .prow[data-puuid]')].find(row=>row.dataset.puuid===id)?.querySelector('.rank-mini');
        if (cell) cell.innerHTML = RS.render.rankSmallHtml(ranksMap[id]);
      }
    };
    await Promise.all([worker(), worker()]);
  }

  function render() {
    const body = document.getElementById('popBody');
    if (!payload) return;
    if (kind === 'postgame') {
      body.classList.add('settlement');
      body.innerHTML = RS.render.settlementBody(payload, meta, ranksMap, scoreCfg);
    } else {
      const r = RS.render.reminderBody(Object.assign({}, payload, { watchedSet: watchedMap }));
      body.innerHTML = r.head + r.body + `<div class="popup-actions"><span class="grow"></span><button class="btn sm" data-act="close-popup">知道了</button></div>`;
    }
  }

  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-act');
    if (act === 'close-popup') { window.rift.send('popup:close', popupId); return; }
    if (act === 'view-player') {
      const p = (payload.detail.participants || []).find((x) => x.puuid === btn.getAttribute('data-puuid'));
      if (!p) return;
      await inv('popup:action', { action: 'open-profile', payload: { puuid: p.puuid, gameName: p.gameName, tagLine: p.tagLine, riotId: p.riotId, profileIconId: p.profileIcon, region: payload.region || '' } });
      window.rift.send('popup:close', popupId);
      return;
    }
    if (act === 'rem-view-profile' || act === 'rem-record') {
      const h = (payload.hits || []).find((x) => x.puuid === btn.getAttribute('data-puuid'));
      if (!h) return;
      const w = h.watched || {};
      if (act === 'rem-record') {
        try {
          await inv('popup:action', { action: 'record-player', payload: { puuid: h.puuid, gameName: w.gameName, tagLine: w.tagLine, riotId: w.riotId, note: w.note || '', source: 'reminder' } });
          await refreshWatched(); U.toast('已加入标记', 'ok'); render();
        } catch (err) { U.toast(err.message, 'error'); }
      } else {
        await inv('popup:action', { action: 'open-profile', payload: { puuid: h.puuid, gameName: w.gameName, tagLine: w.tagLine, riotId: w.riotId, note: w.note, source: 'watched' } });
        window.rift.send('popup:close', popupId);
      }
      return;
    }
    if (act === 'rem-view-match') {
      const gid = btn.getAttribute('data-gameid');
      if (gid) {
        await inv('popup:action', { action: 'open-match', payload: { gameId: Number(gid) || gid } });
        window.rift.send('popup:close', popupId);
      }
      return;
    }
  });

  async function boot() {
    const popBody = document.getElementById('popBody');
    if (popBody) popBody.innerHTML = `<div class="report-loading">${U.loader('auto', 34)}<span>载入中…</span></div>`;
    setTitle();
    if (U.reducedMotion()) document.body.classList.add('reduced-motion');
    document.getElementById('popMin').addEventListener('click', () => window.rift.send('popup:minimize', popupId));
    document.getElementById('popClose').addEventListener('click', () => window.rift.send('popup:close', popupId));

    window.rift.on('ddragon:updated', next=>{
      meta=next; U.applyResources(meta);
      if(payload && kind==='postgame') render();
    });
    window.rift.on('popup:data', (d) => { payload = d; if (kind !== 'postgame') render(); });
    // 先取状态（缩略图元数据、评分设置）
    try {
      const st = unwrap(await inv('app:state'));
      if (RS.theme && st.settings && st.settings.theme) RS.theme.syncFromSettings(st.settings.theme, false);
      meta = st.ddragon; U.applyResources(meta);
      scoreCfg = normalizeScoreCfg(st.settings && st.settings.score);
      if (!popupId) popupId = qs.get('id') || '';
    } catch (e) {}
    try {
      const got = unwrap(await inv('popup:get', { id: popupId }));
      if (got) { kind = got.kind || kind; payload = got.payload || payload; }
    } catch (_) {}
    if (kind !== 'postgame') await refreshWatched();
    if (payload) { render(); loadRanks(); }
    else throw new Error('未收到结算数据');
  }
  boot().catch((e) => {
    const b = document.getElementById('popBody');
    if (b) b.innerHTML = `<div class="empty-state"><b>弹窗加载失败</b>${esc(e.message || '')}</div>`;
  }).finally(() => {
    if (kind === 'postgame' && document.querySelector('.result-strip') && RS.theme.current === 'worlds-2022') RS.worlds.intro();
    requestAnimationFrame(() => requestAnimationFrame(() => window.rift.send('popup:ready', popupId)));
  });
})();
