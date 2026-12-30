/* 渲染片段：段位徽章、玩家行、结算卡与重逢提醒（主窗与弹窗共用） */
(function () {
  const RS = (window.RS = window.RS || {});
  const U = RS.util;
  const esc = U.esc;

  const REL_LABEL = { teammate: '队友', opponent: '对手', unknown: '同局' };

  function pickRank(ranked) {
    if (!ranked || !ranked.ok) return null;
    return ranked.solo || ranked.flex || null;
  }
  function rankTitle(rank) {
    if (!rank) return '未定级';
    const t = rank.tierName || (RS.TIERS[rank.tier] && RS.TIERS[rank.tier].cn) || rank.tier || '未定级';
    const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(rank.tier);
    return t + (!apex && rank.division ? ' ' + rank.division : '');
  }
  function rankLineHtml(ranked) {
    if (!ranked) return '<span class="muted">段位加载中…</span>';
    if (!ranked.ok) return `<span class="muted" data-tip="${esc(ranked.error || '段位暂不可读')}">段位暂不可读</span>`;
    const r = pickRank(ranked);
    if (!r) return '<span class="muted">未定级</span>';
    const tier = RS.TIERS[r.tier] || { color: '#6b7280' };
    return `<b style="--rank-ink:${tier.color};color:color-mix(in srgb,var(--rank-ink) 60%,var(--card-fg))">${esc(rankTitle(r))}</b><span class="muted"> · ${Math.round(r.leaguePoints || 0)} LP</span>`;
  }
  function rankSmallHtml(ranked) {
    if (!ranked) return '<span class="muted">加载中…</span>';
    if (!ranked.ok) return '<span class="muted">段位不可读</span>';
    const r = pickRank(ranked);
    if (!r) return '<span class="muted">未定级</span>';
    const tier = RS.TIERS[r.tier] || { color: '#6b7280' };
    return `<b style="--rank-ink:${tier.color};color:color-mix(in srgb,var(--rank-ink) 60%,var(--card-fg))">${esc(rankTitle(r))}</b> <span class="muted">${Math.round(r.leaguePoints || 0)} LP</span>`;
  }
  function rankCardHtml(queueLabel, ranked, key) {
    const solo = key === 'solo';
    const r = ranked && ranked.ok && ranked[key];
    const [cn, en] = queueLabel.split(' · ');
    const label = `<strong>${esc(cn)}</strong> <small>· ${esc(en)}</small>`;
    const title = !ranked ? '加载中…' : !ranked.ok ? '暂不可读' : rankTitle(r);
    const lp = r ? Math.round(r.leaguePoints || 0) : 0;
    let meta = !ranked ? '正在读取段位…' : !ranked.ok ? esc(ranked.error || '段位接口暂不可用') : '本赛季该队列暂无段位记录';
    if (r) {
      const highest = r.highestTier ? rankTitle({tier:r.highestTier, tierName:r.highestTierName, division:r.highestDivision}) : rankTitle(r);
      const previous = r.highestSource && !['current', 'highestTier'].includes(r.highestSource);
      meta = `${r.wins || 0} 胜 ${r.losses || 0} 负 · 历史最高 <b>${esc(highest)}</b>${previous ? '（上赛季）' : ''}`;
      if (r.provisionalGamesRemaining) meta += ` · 定级赛剩 ${r.provisionalGamesRemaining} 场`;
    }
    if (RS.theme.current === 'swiss-poster') {
      return `<div class="field ${solo ? 'red' : 'blue'}"><span class="lab">${label}</span>
        <div><div class="big">${esc(title)}</div>${r ? `<div class="lp">${lp} LP</div>` : ''}</div>
        <div class="meta">${meta}</div></div>`;
    }
    return `<div class="rank ${solo ? 'pale' : 'night'}">
      ${RS.theme.current === 'worlds-2022' ? RS.worlds.emblem(r) : ''}
      <div class="q">${label}</div>
      <div class="tier"><b>${esc(title)}</b>${r ? `<span class="lp">${lp} LP</span>` : ''}</div>
      <div class="bar"><i style="width:${Math.max(0, Math.min(100, lp))}%"></i></div>
      <div class="meta">${meta}</div>
    </div>`;
  }

  function itemsInline(meta, items, cls = '') {
    const arr = Array.isArray(items) ? items : [];
    let s = `<span class="items ${cls}">`;
    for (let i = 0; i < 7; i++) {
      const id = arr[i];
      if (!id) continue;
      const it = U.item(meta, id);
      if (!it) continue;
      s += `<span class="imgbox" data-tip="${esc(it.name)}"><img loading="lazy" src="${esc(it.icon)}" alt=""></span>`;
    }
    return s + '</span>';
  }
  function itemGrid(meta, items) {
    let s = '<div class="build-items">';
    let any = false;
    for (let i = 0; i < 7; i++) {
      const id = items && items[i];
      if (!id) continue;
      const it = U.item(meta, id);
      if (!it) continue;
      any = true;
      s += `<span class="imgbox" data-tip="${esc(it.name)}"><img loading="lazy" src="${esc(it.icon)}" alt=""></span>`;
    }
    if (!any) s += '<span class="muted small">无装备记录</span>';
    return s + '</div>';
  }
  function isHex(g) {
    return g.queueCategory === 'arena' || ['CHERRY','KIWI'].includes(g.queueType)
      || ['CHERRY','KIWI'].includes(g.gameMode) || (g.queueId >= 2400 && g.queueId < 2500)
      || (g.queueId >= 1700 && g.queueId < 1720) || !!g.me?.augments?.length;
  }
  function augmentsHtml(augs) {
    if (!augs || !augs.length) return '';
    return augs.slice(0, 6).map(id => {
      const name = Object.hasOwn(RS.augmentNames, id) && RS.augmentNames[id];
      const text = name || (/^[0-9]+$/.test(id) ? '未知强化' : String(id));
      const tier = RS.augmentTiers?.[id];
      const rarity = { kSilver:'银色', kGold:'金色', kPrismatic:'棱彩' }[tier];
      return `<span class="aug" data-tier="${esc(tier || '')}" data-tip="${rarity || '海克斯'}强化 · ID ${esc(id)}">${esc(text)}</span>`;
    }).join('');
  }
  function runeHtml(meta, p) {
    if (!p || !p.perkIds || !p.perkIds.length) return '<span class="muted">无符文记录</span>';
    const keystone = U.rune(meta, p.perkIds[0]);
    const tree = U.runeTree(meta, p.perkStyle);
    const sub = U.runeTree(meta, p.perkSubStyle);
    return `${keystone ? `<span class="imgbox" data-tip="${esc(keystone.name)}"><img src="${esc(keystone.icon)}" alt=""></span><b>${esc(keystone.name)}</b>` : ''}
      ${tree ? `<span class="dotsep">·</span>主系 ${esc(tree)}` : ''}
      ${sub ? `<span class="dotsep">·</span>副系 ${esc(sub)}` : ''}`;
  }
  function scoreTag(score) {
    return `<span class="score-tag"><b>${esc(score.total.toFixed(1))}</b><span class="grade-chip grade-${esc(score.grade)}">${esc(RS.theme.gradeName(score.grade))}</span></span>`;
  }

  // ── 赛后结算卡 ────────────────────────────────────────────────────
  function settlementBody(payload, meta, ranksMap, scoreCfg) {
    const detail = payload.detail;
    const myPuuid = payload.myPuuid;
    const me = detail.participants.find((p) => p.puuid === myPuuid) || detail.participants[0];
    if (!me) return '<div class="empty-state">对局数据不完整</div>';
    const meChamp = U.champion(meta, me.championId, me.championName);
    const score = RS.score.scoreParticipant(me, detail, scoreCfg);
    const hex = isHex(detail) || detail.participants.some(p => p.augments?.length);
    const noVision = hex || RS.score.isNoVision(detail);
    const metrics = [
      ['英雄伤害', U.fmtInt(me.damage)], ['承受伤害', U.fmtInt(me.damageTaken)],
      ['减免伤害', U.fmtInt(me.damageSelfMitigated)], ['治疗', U.fmtInt(me.totalHeal)],
      ['参团率', me.killParticipation.toFixed(0)+'%'], ['补刀', U.fmtInt(me.cs)],
      ['金币', U.fmtInt(me.goldEarned)], noVision ? ['控制', U.fmtInt(me.timeCCingOthers)+' 秒'] : ['视野分', U.fmtInt(me.visionScore)]
    ];
    const hero = `<header class="result-strip">
      ${U.imgBox(meChamp.icon, meChamp.name, 'hero-picture', meChamp.name[0])}
      <div><b class="outcome ${me.win ? 'won' : 'lost'}">${me.win ? '胜利' : '失败'}</b> ${esc(meChamp.name)}
        <small>${esc(detail.queueLabel)} · ${U.fmtDuration(detail.gameDuration)} · ${U.fmtDate(detail.gameCreation)}</small></div>
      <div class="result-kda">${me.kills} / ${me.deaths} / ${me.assists}<small>KDA ${((me.kills+me.assists)/Math.max(1,me.deaths)).toFixed(2)}</small></div>
      <div class="result-score">评分 <strong>${score.total.toFixed(1)}</strong><b>${esc(RS.theme.gradeName(score.grade))}</b></div>
    </header><div class="result-stats">${metrics.map(([label,value]) => `<div class="ss-box">${label}<b>${value}</b></div>`).join('')}</div>`;
    const split = detail.queueCategory !== 'arena' && detail.participants.every(p => [100,200].includes(p.teamId));
    const groups = (split ? [100,200] : [0]).map(tid=>{
      const ps = detail.participants.filter(p=>!tid || p.teamId===tid).sort((a,b)=>b.damage-a.damage);
      return {tid, ps, label:tid ? (tid===100?'蓝方':'红方') + (ps.some(p=>p.win)?' · 胜':' · 负') : '全部参与者'};
    }).filter(g=>g.ps.length);
    return hero + scoreboard(groups,{data:detail,ranks:ranksMap},meta,p=>p.puuid && p.puuid===myPuuid?'我':'',hex,scoreCfg,true);
  }

  function scoreboard(groups, dt, meta, playerLabel, hasAugments, cfg, popup = false) {
    const teams = groups.map(({tid, label, ps}) => {
      const sum = key => ps.reduce((total, p) => total + p[key], 0);
      const damage = sum('damage');
      const rows = ps.map(p => {
        const c = U.champion(meta, p.championId, p.championName);
        const score = RS.score.scoreParticipant(p, dt.data, cfg);
        const rank = dt.ranks[p.puuid], badge = playerLabel(p);
        const friend = dt.friends?.get(p.puuid);
        const party = dt.parties?.get(p.puuid);
        const badges = [
          badge && `<span class="badge-pill gold">${esc(badge)}</span>`,
          friend && `<span class="badge-pill gold friend" data-tip="${esc(friend)}">朋友</span>`,
          party && `<span class="badge-pill party ${party.count ? 'gold' : 'muted'}" data-tip="${party.count ? '疑似开黑 · 本场前 10 局中同队 ' + party.count + ' 次' : party.label==='单排' ? '根据其余四人的组队情况推断' : '本场前 10 局未发现重复同队'}">${esc(party.label)}</span>`
        ].filter(Boolean).join('');
        const name = p.riotId || [p.gameName, p.tagLine].filter(Boolean).join('#') || '未知玩家';
        const share = damage ? Math.round(p.damage / damage * 100) : 0;
        const link = p.puuid ? `data-act="${popup ? 'view-player' : 'view-profile'}"  data-puuid="${esc(p.puuid)}"` : 'disabled';
        return `<button type="button" class="prow${badge ? ' me' : ''}" ${link}>
          <span class="identity">${U.imgBox(c.icon, c.name, '', c.name[0])}
            <span><span class="player-name"><b title="${esc(name)}">${esc(name)}</b>${badges}</span>
            <small>${esc(c.name)}${p.champLevel ? ' · Lv.' + p.champLevel : ''}</small></span>
          </span>
          <span class="rank-mini">${rank ? RS.render.rankSmallHtml(rank) : popup ? '—' : U.loader('auto', 12)}</span>
          <span class="board-grade" title="${esc(RS.theme.gradeName(score.grade))}"><b>${score.total.toFixed(1)}</b><small>${esc(RS.theme.gradeName(score.grade))}</small></span>
          <span>${p.kills}/${p.deaths}/${p.assists}<small>参团 ${p.killParticipation > 100 ? '—' : p.killParticipation.toFixed(0) + '%'}</small></span>
          <span><b>${U.fmtInt(p.damage)}</b><small class="share"><i style="--share:${share}%"></i>${share}%</small></span>
          <span>${U.fmtInt(p.damageTaken)}<small>减免 ${U.fmtInt(p.damageSelfMitigated)}</small></span>
          <span>${U.fmtInt(p.totalHeal)}</span>
          <span>${U.fmtK(p.goldEarned)}<small>补刀 ${p.cs}</small></span>
          <span class="loadout"><span class="items-mini">${RS.render.itemsInline(meta, p.items)}</span>${p.augments?.length ? `<span class="augment-list">${RS.render.augmentsHtml(p.augments)}</span>` : popup && !hasAugments ? '<span class="result-runes">' + (p.perkIds || []).slice(0,6).map(id=>U.rune(meta,id)).filter(Boolean).map(r=>`<span data-tip="${esc(r.name)}">${U.imgBox(r.icon,r.name,'',r.name[0])}</span>`).join('') + '</span>' : ''}</span>
        </button>`;
      }).join('');
      return `<section class="squad" data-team="${tid}">
        <header><b>${esc(label)}</b><span>${sum('kills')} 击杀</span><span>${U.fmtK(damage)} 伤害</span><span>${U.fmtK(sum('goldEarned'))} 金币</span></header>
        <div class="score-head"><span>玩家 / 英雄</span><span>当前段位</span><span>评分</span><span>KDA</span><span>输出 / ${tid ? '团队' : '全场'}占比</span><span>承受伤害</span><span>治疗</span><span>金币</span><span>${hasAugments ? '装备与强化' : '装备'}</span></div>${rows}</section>`;
    }).join('');
    if (popup) return `<div class="result-board score-board">${teams}</div>`;
    return `<div class="panel score-panel"><div class="panel-title">${dt.data.participants.length} 人记分板</div><div class="board score-board">${teams}</div></div>`;
  }

  function reminderBody(payload) {
    const hits = (payload && payload.hits) || [];
    const head = `<div class="reminder-hero">${U.icon('bookmark')}<div><div class="rt">${payload.context === 'postgame' ? '赛后重逢提醒' : payload.context === 'champselect' ? '队友中有你标记的玩家' : '局内重逢提醒'}</div><div class="rs">${hits.length} 名已标记玩家出现在本局 · 仅本地提示，不发送聊天消息</div></div></div>`;
    let body = '';
    hits.forEach((h) => {
      const w = h.watched || {};
      const name = w.riotId || ((w.gameName || '') + (w.tagLine ? '#' + w.tagLine : '')) || '未知玩家';
      const rel = REL_LABEL[h.relation] || '同局';
      const cur = h.currentChampion ? `<span class="badge-pill blue">本局 ${esc(h.currentChampion)}</span>` : '';
      const manual = String(h.puuid || '').startsWith('manual:');
      const last = h.lastEncounter;
      const lastHtml = last
        ? `<div class="last">上次相遇：<b>${U.fmtDate(last.gameCreation)}</b> · ${esc(last.queueLabel || '对局')} · 你使用 <b>${esc(last.championOfMine || '—')}</b> 时对方 ${esc(last.championName || '—')} · KDA <b>${last.kills}/${last.deaths}/${last.assists}</b> · ${last.win ? '胜' : '负'} · 累计相遇 <b>${h.encountersCount || 1}</b> 次</div>`
        : `<div class="last">此前没有更早的相遇记录（这是记录后的第一次重逢）</div>`;
      body += `<div class="rem-hit">
        <div class="rh"><span class="nm">${esc(name)}</span><span class="badge-pill ${h.relation === 'teammate' ? 'teal' : h.relation === 'opponent' ? 'lose' : 'muted'}">${esc(rel)}</span>${cur}${w.region ? `<span class="badge-pill muted">${esc(w.region)}</span>` : ''}</div>
        ${w.note ? `<div class="note">备注：${esc(w.note)}</div>` : '<div class="note muted" style="color:var(--txt-3)">（无备注）</div>'}
        <div class="last">首次标记：${w.addedAt ? U.fmtDate(w.addedAt) : '—'}</div>
        ${lastHtml}
        <div class="actions">
          ${!manual ? `<button class="btn sm primary" data-act="rem-view-profile" data-puuid="${esc(h.puuid)}">查看主页</button>` : ''}
          ${last ? `<button class="btn sm" data-act="rem-view-match" data-gameid="${esc(last.gameId)}">看上次对局</button>` : ''}
          ${!manual && !(payload.watchedSet && payload.watchedSet[h.puuid]) ? `<button class="btn sm" data-act="rem-record" data-puuid="${esc(h.puuid)}">加入标记</button>` : ''}
          <span class="grow"></span>
        </div>
      </div>`;
    });
    return { head, body };
  }

  RS.render = {
    REL_LABEL, pickRank, rankTitle, rankLineHtml, rankSmallHtml, rankCardHtml,
    itemsInline, itemGrid, isHex, augmentsHtml, runeHtml, scoreTag, scoreboard, settlementBody, reminderBody,
  };
})();
