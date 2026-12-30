/* 自定义评分（非官方口径）与汇总工具 */
(function () {
  const RS = (window.RS = window.RS || {});

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }

  function isNoVision(game) {
    const cat = game && game.queueCategory;
    return cat === 'aram' || cat === 'arena' || game?.gameMode === 'ARAM' ||
      ['KIWI','CHERRY'].includes(game?.gameMode) || ['KIWI','CHERRY'].includes(game?.queueType) ||
      (game?.queueId >= 2400 && game.queueId < 2500) || (game?.queueId >= 1700 && game.queueId < 1800);
  }

  // 六维加权 + 胜负修正；p 为已归一化的参赛者对象（含 teamDamagePct 等派生值）
  function scoreParticipant(p, game, scoreCfg) {
    const cfg = scoreCfg || RS.SCORE;
    const w = cfg.weights || RS.SCORE.weights;
    const b = cfg.baselines || RS.SCORE.baselines;
    const winBonus = num(cfg.winBonus, 5);
    const mins = Math.max(num(game && game.gameDuration, 0) / 60, 1 / 60);
    const K = num(p.kills), D = num(p.deaths), A = num(p.assists);
    const hex = game?.gameMode === 'KIWI' || game?.queueType === 'KIWI' ||
      (game?.queueId >= 2400 && game.queueId < 2500) ||
      (game?.queueCategory === 'aram' && p.augments?.length > 0);
    const support = !isNoVision(game) && ['UTILITY','SUPPORT'].includes(p.teamPosition);
    const pct = v => clamp(v,0,100);
    // 五人队均摊 20%，海斗的伤害更集中，按主贡献和次贡献分别计分。
    const damage = pct(num(p.teamDamagePct) * (hex ? 3 : 3.3));
    const tank = pct(num(p.damageTakenPct) * 3.3);
    const dims = { damage, tank };
    const kdaRaw = (K + (hex || support ? .85 : .7) * A) / Math.max(1,D);
    dims.kda = pct(100 * Math.sqrt(kdaRaw / Math.max(.01,num(b.kda,5) * (hex ? .86 : 1))));
    dims.kp = pct(num(p.killParticipation) / (hex ? .88 : .76));
    dims.farm = pct(num(p.goldEarned) / mins / Math.max(1,num(b.goldPerMin,550) * (hex ? 1.55 : support ? .78 : 1)) * 100);
    dims.vision = isNoVision(game)
      ? pct(num(p.timeCCingOthers) / mins / Math.max(.01,num(b.ccPerMin,1.5)) * 100)
      : pct(num(p.visionScore) / mins / Math.max(.01,num(b.visionPerMin,2.5)) * 100);
    const factors = hex
      ? { damage:damage >= tank ? 1.45 : .55, tank:tank > damage ? 1.8 : .65, kp:1.35, farm:.4, vision:1.15 }
      : support ? { damage:.45, kp:1.35, vision:2, farm:.6 } : {};
    let wSum = 0, acc = 0;
    for (const k of Object.keys(dims)) {
      const wk = num(w[k], 0) * (factors[k] ?? 1);
      wSum += wk;
      acc += dims[k] * wk;
    }
    const base = wSum > 0 ? acc / wSum : 0;
    const total = clamp(base + (p.win ? winBonus : 0), 0, 100);
    const rounded = Math.round(total * 10) / 10;
    return { total: rounded, grade: gradeOf(rounded,cfg), dims };
  }

  function gradeOf(total, cfg) {
    total = Math.round(total * 10) / 10;
    let grade = 'D';
    for (const g of ((cfg || RS.SCORE).grades || RS.SCORE.grades)) { if (total >= g.min) { grade = g.grade; break; } }
    return grade;
  }

  // 近 20 场逐场评分后取均值
  function scoreRecent(viewGames, scoreCfg) {
    const scored = [];
    for (const v of viewGames) {
      const s = scoreParticipant(v.me, v, scoreCfg);
      scored.push(Object.assign({}, v, { score: s }));
    }
    const avg = scored.length ? scored.reduce((a, x) => a + x.score.total, 0) / scored.length : 0;
    return { scored, avgScore: Math.round(avg * 10) / 10, grade: gradeOf(avg, scoreCfg) };
  }

  // 每名玩家只取最近十局，按同一场次、同一阵营交集推测。最多五人，穷举互不重叠的分组。
  function parties(roster, players, currentId, selfId, friends) {
    const ids = [...new Set(roster.map(p => p.puuid).filter(Boolean))];
    const result = new Map();
    if (ids.length > 5) return result;
    const histories = ids.map(id => {
      const games = (players[id]?.matches || []).filter(g => g.gameId && String(g.gameId) !== String(currentId)).slice(0,10);
      return new Set(games.filter(g => [100,200].includes(g.me?.teamId) && g.queueCategory !== 'arena')
        .map(g => g.gameId + '/' + g.me.teamId));
    });
    const candidates = [];
    for (let mask=1; mask < 1<<ids.length; mask++) {
      const indices = ids.map((_,i)=>i).filter(i => mask & (1<<i));
      if (indices.length < 2) continue;
      const count = [...histories[indices[0]]].filter(k=>indices.every(i=>histories[i].has(k))).length;
      if (count >= 2) candidates.push({mask,indices,count});
    }
    let best = [], high = 0;
    function visit(start, used, groups, points) {
      if (points > high) { high=points; best=groups; }
      for(let i=start;i<candidates.length;i++){
        const c = candidates[i];
        if (!(used & c.mask)) visit(i+1, used|c.mask, [...groups,c], points+c.count*c.indices.length*(c.indices.length-1));
      }
    }
    visit(0,0,[],0);
    best.forEach(({indices,count},i)=>indices.forEach(j=>result.set(ids[j],{label:'AB'[i]+'队',count})));
    // 好友也参与历史交集。自己和好友不靠缺少交集推断单排。
    if (ids.length===5 && roster.length===5) {
      const lone = result.size===4;
      const complete = histories.every(h=>h.size===10);
      for (const id of ids) {
        if (result.has(id) || id===selfId || friends?.has(id)) continue;
        if (lone || complete) result.set(id,{label:lone?'单排':'疑似单排',count:0});
      }
    }
    return result;
  }

  RS.score = { parties, scoreParticipant, scoreRecent, gradeOf, clamp, isNoVision };
})();
