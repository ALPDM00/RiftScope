/* 周期报告与主页快照 */
(function () {
  const RS = (window.RS = window.RS || {});
  const U = RS.util;
  const esc = U.esc;
  const C = RS.charts;
  const CAT_LABEL = { ranked: '排位', normal: '匹配', aram: '大乱斗', arena: '竞技场', other: '其他' };

  const TPL = {
    porcelain: {
      bg: '#F7F2EB', txt: '#081F5C', mut: 'rgba(8,31,92,.60)', lab: 'rgba(8,31,92,.72)', faint: 'rgba(8,31,92,.32)',
      grid: 'rgba(8,31,92,.16)', data: '#334EAC', data2: '#7096D1', hero: '#081F5C', accent: '#334EAC',
      rule: 'rgba(8,31,92,.24)', font: "'Inter','Noto Sans SC','Microsoft YaHei','PingFang SC',sans-serif",
      numFont: "'Oswald','Noto Sans SC','Microsoft YaHei',Impact,sans-serif", serif: "'Noto Serif SC','Songti SC','SimSun',serif",
      palette: C.PALETTES.porcelain,
    },
    wire: {
      bg: '#F0F0EE', txt: '#1F1E1C', mut: 'rgba(31,30,28,.60)', lab: 'rgba(31,30,28,.72)', faint: 'rgba(31,30,28,.32)',
      grid: 'rgba(31,30,28,.16)', data: '#22211F', data2: '#8F8E86', hero: '#F5572F', accent: '#F5572F',
      rule: 'rgba(31,30,28,.24)', font: "'Inter','Noto Sans SC','Microsoft YaHei','PingFang SC',sans-serif",
      numFont: "'Oswald','Noto Sans SC','Microsoft YaHei',Impact,sans-serif", serif: "'Noto Serif SC','Songti SC','SimSun',serif",
      palette: C.PALETTES.wire,
    },
  };

  // Standalone reports always use the paper version of the selected stage.
  function templateFor(tone) {
    if (RS.theme.current !== 'worlds-2022') return TPL[tone];
    const palette = RS.theme.worldsPalette(true);
    return {
      worlds: true, palette: { ...palette, ink:palette.accent }, bg:palette.paper, txt:palette.ink, mut:palette.muted, lab:'#343434',
      faint:'#777777', grid:palette.grid, data:palette.ink, data2:palette.soft, hero:palette.accent,
      accent:palette.accent, labelAccent:palette.soft === palette.ink ? palette.paper : palette.soft,
      rule:'#A6A6A6', font:"Arial,'Microsoft YaHei',sans-serif",
      numFont:"'Manuka Bold',Anton,Impact,'Microsoft YaHei',sans-serif", serif:"Arial,'Microsoft YaHei',sans-serif",
    };
  }

  // ── 周期区间 ──────────────────────────────────────────────────────
  function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  function periodRange(period, anchor) {
    const d = new Date(anchor ?? Date.now());
    let start, end;
    if (period === 'day') {
      start = startOfDay(d);
      end = new Date(start); end.setHours(23, 59, 59, 999);
    } else if (period === 'week') {
      start = startOfDay(d);
      const dow = (start.getDay() + 6) % 7; // 周一 = 0
      start.setDate(start.getDate() - dow);
      end = new Date(start); end.setDate(end.getDate() + 7); end = new Date(end.getTime() - 1);
    } else if (period === 'month') {
      start = new Date(d.getFullYear(), d.getMonth(), 1);
      end = new Date(new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1);
    } else {
      start = new Date(d.getFullYear(), 0, 1);
      end = new Date(new Date(d.getFullYear() + 1, 0, 1).getTime() - 1);
    }
    const since = start.getTime(), until = end.getTime();
    // 上期
    let pStart, pEnd;
    if (period === 'day' || period === 'week') {
      pStart = new Date(start); pStart.setDate(pStart.getDate() - (period === 'day' ? 1 : 7));
      pEnd = new Date(since - 1);
    } else if (period === 'month') {
      pStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
      pEnd = new Date(since - 1);
    } else {
      pStart = new Date(start.getFullYear() - 1, 0, 1);
      pEnd = new Date(since - 1);
    }
    return { since, until, prevSince: pStart.getTime(), prevUntil: pEnd.getTime(), label: periodLabel(period, start), start, end };
  }
  function periodLabel(period, startDate) {
    const s = new Date(startDate);
    if (period === 'day') return s.getFullYear()+'年'+(s.getMonth()+1)+'月'+s.getDate()+'日';
    if (period === 'week') {
      const e = new Date(s); e.setDate(e.getDate() + 6);
      return `${s.getFullYear()}年${s.getMonth() + 1}月${s.getDate()}日 – ${e.getMonth() + 1}月${e.getDate()}日`;
    }
    if (period === 'month') return `${s.getFullYear()} 年 ${s.getMonth() + 1} 月`;
    return `${s.getFullYear()} 年度`;
  }
  function periodKey(period, range) {
    const s = new Date(range.since);
    if (period === 'day') return [s.getFullYear(), s.getMonth()+1, s.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
    return period === 'week' ? `${s.getFullYear()}W${String(Math.ceil(((s - new Date(s.getFullYear(), 0, 1)) / 86400000 + new Date(s.getFullYear(), 0, 1).getDay() + 1) / 7)).padStart(2, '0')}`
      : period === 'month' ? `${s.getFullYear()}-${String(s.getMonth() + 1).padStart(2, '0')}` : `${s.getFullYear()}`;
  }

  // ── 统计聚合 ─────────────────────────────────────────────────────
  function analyze(games, puuid, scoreCfg) {
    const views = [];
    for (const g of games) {
      const me = g.participants.find((p) => p.puuid === puuid);
      if (!me) continue;
      const score = RS.score.scoreParticipant(me, g, scoreCfg);
      views.push(Object.assign({}, g, { me, score }));
    }
    views.sort((a, b) => (a.gameCreation || 0) - (b.gameCreation || 0)); // 时间正序
    const n = views.length;
    const wins = views.filter((v) => v.me.win);
    const kdaOf = (v) => (v.me.kills + v.me.assists) / Math.max(1, v.me.deaths);
    const sum = (fn) => views.reduce((a, v) => a + fn(v), 0);
    const avg = (fn) => (n ? sum(fn) / n : 0);
    const bestScore = n ? views.reduce((a, b) => (b.score.total > a.score.total ? b : a)) : null;
    const topDamage = n ? views.reduce((a, b) => (b.me.damage > a.me.damage ? b : a)) : null;
    // 最长连胜（可为负连胜=连败，只算最长连胜）
    let streak = 0, bestStreak = 0, curSign = 0;
    for (const v of views) {
      const s = v.me.win ? 1 : -1;
      if (s === curSign) streak += 1; else { curSign = s; streak = 1; }
      if (s === 1 && streak > bestStreak) bestStreak = streak;
    }
    // 英雄
    const heroMap = new Map();
    for (const v of views) {
      const id = v.me.championId;
      const h = heroMap.get(id) || { championId: id, championName: v.me.championName, count: 0, wins: 0, kdaSum: 0, scoreSum: 0 };
      h.count += 1; if (v.me.win) h.wins += 1; h.kdaSum += kdaOf(v); h.scoreSum += v.score.total;
      if (!h.championName && v.me.championName) h.championName = v.me.championName;
      heroMap.set(id, h);
    }
    const heroes = Array.from(heroMap.values()).map((h) => ({ championId: h.championId, championName: h.championName, count: h.count, winrate: h.count ? (h.wins / h.count) * 100 : 0, avgKda: h.count ? h.kdaSum / h.count : 0, avgScore: h.count ? h.scoreSum / h.count : 0 }))
      .sort((a, b) => b.count - a.count || b.winrate - a.winrate);
    // 模式
    const modeCount = { ranked: 0, normal: 0, aram: 0, arena: 0, other: 0 };
    for (const v of views) modeCount[v.queueCategory || 'other'] = (modeCount[v.queueCategory || 'other'] || 0) + 1;
    const modes = Object.keys(modeCount).filter((k) => modeCount[k] > 0).map((k) => ({ key: k, name: CAT_LABEL[k] || '其他', value: modeCount[k], pct: n ? (modeCount[k] / n) * 100 : 0 }));
    // 按同队场次聚合，竞技场优先使用小队编号
    const mates = new Map();
    for (const v of views) {
      for (const p of v.participants) {
        if (!p.puuid || p.puuid === puuid) continue;
        if (v.me.subteamId ? p.subteamId !== v.me.subteamId : !v.me.teamId || p.teamId !== v.me.teamId) continue;
        const m = mates.get(p.puuid) || { puuid: p.puuid, games: 0, wins: 0 };
        m.name = p.gameName || p.riotId?.split('#')[0] || m.name;
        m.games += 1; if (v.me.win) m.wins += 1;
        mates.set(p.puuid, m);
      }
    }
    const teammates = Array.from(mates.values()).sort((a, b) => b.games - a.games || b.wins - a.wins);
    return {
      totals: Object.fromEntries(['kills','deaths','assists','cs','damage','goldEarned'].map(key=>[key,sum(v=>Number(v.me[key]) || 0)])),
      worstScore: n ? views.reduce((a,b)=>b.score.total < a.score.total ? b : a) : null,
      favorites: favorites(views),
      views, n, wins: wins.length, losses: n - wins.length,
      winrate: n ? (wins.length / n) * 100 : 0,
      avgGrade: RS.score.gradeOf(avg(v=>v.score.total),scoreCfg), avgKda: avg(kdaOf), avgScore: avg((v) => v.score.total), bestScore, topDamage,
      longestWinStreak: bestStreak,
      avgDamage: avg((v) => v.me.damage), avgTaken: avg((v) => v.me.damageTaken), avgMitigated: avg((v) => v.me.damageSelfMitigated), avgHeal: avg((v) => v.me.totalHeal),
      avgCs: avg((v) => v.me.cs), avgGold: avg((v) => v.me.goldEarned),
      heroes, modes, modeCount, teammates,
    };
  }

  function fmtVal(v, kind) {
    if (v == null || !isFinite(v)) return '—';
    if (kind === 'pct') return Math.round(v) + '%';
    if (kind === 'score') return (Math.round(v * 10) / 10).toFixed(1);
    if (kind === 'kda') return (Math.round(v * 100) / 100).toFixed(2);
    if (kind === 'k') return U.fmtK(v, 1);
    if (kind === 'int') return U.fmtInt(v);
    return String(v);
  }

  function reportGrade(g) {
    return `<strong style="display:inline-block;font:900 24px/1.35 sans-serif;border:2px solid;padding:0 7px;margin-left:6px;white-space:nowrap">${esc(RS.theme.gradeName(g))}</strong>`;
  }
  function coverRating(st) {
    if (!st.n) return '';
    const line = {
      horse: {S:'赤兔看了都想加好友',A:'这把缰绳交给你',B:'跑得稳，偶尔吃草',C:'马在峡谷，心在草原',D:'打完这把还得耕地'},
      comic: {S:'请本人回来领分',A:'村口已经挂上横幅',B:'团战打卡，全勤到账',C:'闪现交了，人也交了',D:'复活倒计时就是分红'}
    }[RS.theme.settings.rating]?.[st.avgGrade];
    return `<div style="margin:14px 0;font-size:16px;font-weight:700">${reportGrade(st.avgGrade)}　${line || '平均评分 '+fmtVal(st.avgScore,'score')}</div>`;
  }
  function favorites(views) {
    const items = new Map(), runes = new Map(), hex = new Map();
    function count(map, ids, win) {
      const seen = new Set();
      for (const id of ids || []) {
        if (!(Number(id) > 0)) continue;
        const name = map === hex && RS.augmentNames[id];
        const key = name ? name + '/' + RS.augmentTiers[id] : String(id);
        if (seen.has(key)) continue;
        seen.add(key);
        const entry = map.get(key) || { id, count: 0, wins: 0 };
        entry.count++;
        if (win) entry.wins++;
        map.set(key, entry);
      }
    }
    for (const v of views) {
      const p = v.me;
      count(items, p.items?.slice(0,6), p.win);
      if (RS.render.isHex(v)) count(hex, p.augments, p.win);
      else count(runes, p.perkIds?.slice(0,6), p.win);
    }
    const top = map => Array.from(map.values()).sort((a,b)=>b.count-a.count)[0];
    return { item: top(items), rune: top(runes), hex: top(hex) };
  }

  function reportStyle(period) {
    const dark = RS.theme.mode === 'dark';
    const accent = RS.theme.accent || '#321bdd';
    const designs = {
      'worlds-2022': `
        header{background:#181818;color:white;padding:16px 22px;border-left:14px solid #D6B598}
        main>section:first-of-type article{background:${({day:'#321bdd',week:'#181818',month:'#fff',year:'#d6b598'})[period]};color:${['year','month'].includes(period)?'#181818':'white'}}
        main>section:first-of-type b{color:inherit}
        h2{border-left:8px solid #321bdd;padding-left:12px}`,
      'studio-bold': `
        body{background:#f5f5f0;color:#191919}header{border-bottom:8px solid var(--brand)}
        section{gap:10px}article{border:2px solid #191919;background:#fff}
        main>section:first-of-type article{background:#191919;border-bottom:8px solid var(--brand)}
        b{color:#191919}h2{display:block;width:fit-content;background:var(--brand);color:var(--on);padding:4px 14px}`,
      'night-radio': `
        body{background:${dark?'#111628':'#efedff'};color:${dark?'#f4f2ff':'#171431'}}
        main{background:radial-gradient(ellipse at top right,#9677ff33,transparent 46%)}
        article{background:${dark?'#20273f':'#fff'};border-radius:22px}section{gap:10px}
        main>section:first-of-type article{background:#40366e}
        b{color:${dark?'#74ecd8':'#473989'}}small,footer{color:inherit;opacity:.8}
        header{letter-spacing:3px;border-color:var(--brand)}h2:before{content:'●  ';color:var(--brand)}`,
      'quantized-line-field': `
        body{background:${dark?'#131614':'#f3f6f5'};color:${dark?'#eef0ec':'#1b1d1b'}}
        main{background:repeating-linear-gradient(90deg,transparent 0 39px,#8881 39px 40px)}
        article{background:${dark?'#1a1d1b':'#fff'};border:1px solid #8886}
        b,header{font-family:Consolas,monospace;color:inherit}small,footer{color:inherit;opacity:.8}
        main>section:first-of-type article{background:var(--brand);color:var(--on)}
        main>section:first-of-type b{color:inherit}
        h2{border-top:1px dashed;padding-top:10px}`,
      'swiss-poster': `
        body{background:white;color:black}header{border-bottom:10px solid black}
        section{gap:0;border:2px solid black}article+article{border-left:2px solid black}
        main>section:first-of-type article{background:black}
        main>section:first-of-type article:last-child{background:var(--brand);color:var(--on)}
        main>section:first-of-type b{color:inherit}
        main{counter-reset:part}h2:before{counter-increment:part;content:'0' counter(part) ' / ';font-weight:900}
        b{color:black;letter-spacing:-.04em}h1{font-size:54px}`,
    };
    const rgb = RS.theme.hexRgb?.(accent) || [50,27,221];
    const lum = rgb.reduce((a,v,i)=>a+[.2126,.7152,.0722][i]*Math.pow((v/255+.055)/1.055,2.4),0);
    return `:root{--brand:${accent};--on:${lum>.18?'black':'white'};scrollbar-width:none}
      ::-webkit-scrollbar{display:none}
      article img{background:#171b29;display:block;width:64px;height:64px;object-fit:contain;margin:16px auto 0;border-radius:12px}
      main>small{display:block}
      article{text-align:center;display:flex;flex-direction:column}
      article label{text-align:left}
      article>b{padding:5px 0}
      .favorites label{justify-content:center;text-align:center}
      .picks b{margin:auto 0;padding:12px 0;line-height:1.42;text-wrap:balance}
      .favorites b{font-size:25px}
      main>section:nth-of-type(2) small{display:flex;align-items:center;justify-content:center;gap:12px;min-height:64px;margin-top:8px}
      main>section:nth-of-type(2) article:not(:last-child) small{font-size:25px;font-weight:700;color:inherit}
      article small img{width:64px;height:64px;flex:none;margin:0;border-radius:50%}
      ${designs[RS.theme.current] || ''}`;
  }

  function buildReport({period, games, prevGames, range, meta, scoreCfg, self, watched, alias, warning, friendNames}) {
    const st = analyze(games || [], self.puuid, scoreCfg);
    const tone = period === 'year' ? 'wire' : 'porcelain';
    if (!st.n) return { html:'', empty:true, stats:st, tone };
    const prev = analyze(prevGames || [], self.puuid, scoreCfg);
    const t = templateFor(tone);
    const title = RS.REPORTS[period].label;
    const name = self.riotId || [self.gameName,self.tagLine].filter(Boolean).join('#') || '我';
    const num = n => n.toLocaleString('zh-CN');
    const champ = p => U.champion(meta,p.championId,p.championName).name;
    const {kills,deaths,assists,cs,damage,goldEarned} = st.totals;
    const keys = new Set();
    function image(key) {
      if (!key || !/:\d+$/.test(key)) return '';
      keys.add(key);
      return '<!--icon:'+key+'-->';
    }
    const group = cells => `<section style="grid-template-columns:repeat(${cells.length},1fr)">${cells.map(([icon,label,value,detail,key])=>
      `<article><label>${U.icon(icon)}${label}</label>${image(key)}<b>${Array.isArray(value) ? value.map(esc).join('<br>') : esc(String(value))}</b>${detail ? '<small>'+image(detail.icon)+esc(detail.text || detail)+'</small>' : ''}</article>`).join('')}</section>`;
    const hero = st.heroes[0], {item,rune,hex} = st.favorites;
    const detail = f => f.count+' 场 · 胜率 '+Math.round(f.winrate ?? f.wins*100/f.count)+'%';
    const picks = [['user','最常用的英雄',champ(hero),detail(hero),'champion:'+hero.championId]];
    if (item) picks.push(['shield','最贴身的装备',U.item(meta,item.id).name,detail(item),'item:'+item.id]);
    if (hex) picks.push(['star','最喜欢的海克斯',RS.augmentNames[hex.id] || '强化 '+hex.id,detail(hex),'augment:'+hex.id]);
    if (rune) picks.push(['bookmark','最喜欢的符文',U.rune(meta,rune.id)?.name || '符文 '+rune.id,detail(rune),'rune:'+rune.id]);
    const last = {day:'昨日',week:'上周',month:'上月',year:'去年'}[period];
    const known = friendNames != null;
    const mates = st.teammates.filter(m => known ? Object.hasOwn(friendNames,m.puuid) : m.games >= 2);
    const displayName = m => (alias && watched?.[m.puuid]?.note) ||
      (friendNames?.[m.puuid] || m.name || '队友 '+(mates.indexOf(m)+1)).split('#')[0];
    function leaders(icon,label,value,unit) {
      const best = mates.reduce((n,m)=>Math.max(n,value(m)),0);
      if (!best) return [icon,label,'—','暂无记录'];
      const tied = mates.filter(m=>value(m)===best);
      return [icon,label,tied.map(displayName),(tied.length>1?'各 ':'')+best+' '+unit];
    }
    const teamCards = [
      leaders('users',known?'开黑最多':'同队最多',m=>m.games,'场'),
      leaders('trophy','最佳拍档',m=>m.wins,'胜'),
      leaders('shield','区完了兄弟',m=>m.games-m.wins,'负'),
    ];
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title} · ${esc(range.label)}</title>
    <style>
      *{box-sizing:border-box}body{margin:0;background:${t.bg};color:${t.txt};font:20px/1.45 ${t.font};font-variant-numeric:tabular-nums}
      main{max-width:1080px;margin:auto;padding:36px 46px}
      header,footer,label,.line{display:flex;align-items:center;justify-content:space-between;gap:14px}
      header{font-weight:800;letter-spacing:1px;border-bottom:3px solid;padding-bottom:14px}
      h1{font-size:44px;line-height:1.25;margin:22px 0;overflow-wrap:anywhere}
      .line>div{flex:none}section{display:grid;gap:2px;margin-bottom:12px;break-inside:avoid}
      article{background:#ffffffb0;padding:19px 22px;min-width:0;overflow-wrap:anywhere}
      label{justify-content:flex-start;gap:9px;font-weight:bold}
      .ic,.ic svg{display:block;width:22px;height:22px}
      b{display:block;font:800 40px/1.25 Arial,"Microsoft YaHei",sans-serif;margin-top:8px;color:${t.accent}}
      main>section:first-of-type article{background:${t.worlds && period==='day'?'#321bdd':t.txt};color:white}
      main>section:first-of-type b{color:white;font-size:54px}
      small,footer{font-size:18px;color:${t.mut}}.picks b{font-size:27px;margin:14px 0 8px}
      h2{font-size:24px;margin:22px 0 12px}p{margin:10px 0;overflow-wrap:anywhere}
      footer{margin-top:24px;border-top:2px solid;padding-top:14px;font-size:16px}
      @media print{main{padding:10px}article{padding:14px}label{font-size:17px}}
    ${reportStyle(period)}
    </style><main>
    <header><span>RIFTSCOPE　/　观峡　${title}</span>${esc(range.label)}</header>
    <div class="line"><h1>${esc(name)}</h1>${coverRating(st)}</div>
    ${group([['calendar','总场次',st.n],['trophy','胜场',st.wins],['cross','负场',st.losses],['target','胜率',st.winrate.toFixed(1)+'%']])}
    ${group([['arrow-up','最高分',st.bestScore.score.total.toFixed(1),{text:champ(st.bestScore.me),icon:'champion:'+st.bestScore.me.championId}],['arrow-down','最低分',st.worstScore.score.total.toFixed(1),{text:champ(st.worstScore.me),icon:'champion:'+st.worstScore.me.championId}],['star','平均分',st.avgScore.toFixed(1),prev.n ? last+' '+prev.avgScore.toFixed(1)+' 分' : '自定义评分']])}
    ${group([['sword','击杀英雄',num(kills)],['cross','死亡',num(deaths)],['users','助攻',num(assists)],['target','补刀',num(cs)]])}
    <h2>我的偏好</h2><div class="picks favorites">${group(picks)}</div>
    <small>按使用场次统计，每局去重，装备不含饰品。并列时展示最早出现的一项。</small>
    <h2>${({day:'当日',week:'本周',month:'本月',year:'本年'})[period]}${known?'开黑好友':'常遇队友'}</h2>
    <div class="picks">${group(teamCards)}</div>
    <small>${known?'按当前好友同队场次统计，无法确认是否预先组队。':'未获取到好友列表，仅统计同队至少两场的玩家。'}</small>
    <h2>对局回顾</h2>
    ${group([['fire','最长连胜',st.longestWinStreak],['user','使用英雄数',st.heroes.length],['sword','场均伤害',num(Math.round(damage/st.n))],['plus','场均金币',num(Math.round(goldEarned/st.n))]])}
    <p>${st.modes.map(m=>esc(m.name)+' '+m.value+' 场').join('　 /　 ')}</p>
    ${prev.n ? '<p>'+last+'　'+prev.n+' 场 · '+prev.wins+' 胜 '+prev.losses+' 负 · 胜率 '+prev.winrate.toFixed(1)+'%</p>' : ''}
    ${warning ? '<p>'+esc(warning)+'</p>' : ''}
    <footer><span>RIFTSCOPE　/　${period.toUpperCase()}</span>基于已获取的本人对局 · 评分仅供参考</footer>
    </main></html>`;
    return { html, keys:[...keys], empty:false, stats:st, tone };
  }


  function snapshotHtml({ comp, pfInfo, meta, scoreCfg, isSelf, avg }) {
    const t = templateFor('porcelain');
    const paper = t.worlds ? t.palette : C.PALETTES.mono;
    const st = comp;
    const maskedName = isSelf ? (pfInfo.gameName || '我') : ((pfInfo.gameName || '玩家').slice(0, 1) + '***');
    const maskedTag = isSelf ? (pfInfo.tagLine || '') : '****';
    const recent = comp.recentAsc;
    const scoreLine = C.hairlineLine(recent.map((v, i) => ({
      value: v.score.total, axis: (i === 0 || i === recent.length - 1) ? U.fmtDate(v.gameCreation, false).slice(5) : '',
      hollow: !v.me.win, title: `${U.fmtDate(v.gameCreation, false)} · ${v.me.win ? '胜' : '负'} · 评分 ${v.score.total.toFixed(1)}`,
    })), { palette: paper, noAnim: true, fmt: (x) => x.toFixed(0), caption: 'F2 HAIRLINE LINE · 1 点 = 1 场 · 空心 = 负' });
    const heroes = C.dotCascade(comp.heroList.slice(0, 8).map((h) => ({ name: h.name, count: h.count })), { palette: paper, noAnim: true, caption: 'L2 DOT CASCADE · 1 点 = 1 场 · 仅出场 ≥3 次' });
    const heroRows = comp.heroList.slice(0, 5).map((h) => `<tr><td>${U.imgBox(U.champion(meta, h.championId, h.championName).icon, h.name, 'sicon', (h.name || '?').slice(0, 1))}<b>${esc(h.name)}</b></td><td>${h.count}</td><td>${Math.round(h.winrate)}%</td><td>${h.avgKda.toFixed(2)}</td><td>${h.avgScore.toFixed(1)} ${reportGrade(h.grade)}</td></tr>`).join('');
    const tpl = pfInfo.regionName ? `${pfInfo.regionName} · ${pfInfo.regionId}` : (pfInfo.region || '');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>RIFTSCOPE 观峡 主页快照</title><style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{background:#e9e4d8;font-family:'Microsoft YaHei','PingFang SC',sans-serif;color:#1c1c1a;padding:24px;width:960px;-webkit-font-smoothing:antialiased}
    .card{background:#f5f2e9;border-radius:22px;padding:30px 32px;box-shadow:0 8px 30px rgba(40,30,10,.14)}
    .brand{display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #1c1c1a;padding-bottom:10px;font-size:10px;font-weight:700;letter-spacing:.16em}
    .brand .r{color:#8f8e88;font-weight:600}
    .ph{display:flex;align-items:center;gap:16px;margin-top:22px}
    .ph img{width:66px;height:66px;border-radius:50%;object-fit:cover;border:2px solid #c9a45c}
    .ph .nm{font-size:24px;font-weight:800;letter-spacing:.01em}
    .ph .nm small{color:#8f8e88;font-size:15px;font-weight:600;margin-left:2px}
    .ph .meta{font-size:11px;color:#6a6963;margin-top:4px}
    .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-top:20px}
    .sb{border-top:1px solid #1c1c1a;padding-top:8px}
    .sb .k{font-size:10px;color:#8f8e88;letter-spacing:.08em;font-weight:600}
    .sb .v{font-size:27px;font-weight:800;margin-top:3px;line-height:1.2}
    .sb .v small{font-size:11px;color:#6a6963;font-weight:600}
    .sb .s{font-size:10.5px;color:#6a6963;margin-top:2px}
    .grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:20px}
    .panel{background:#f0efeb;border-radius:16px;padding:16px 16px 8px;border:1px solid #e2dfd4}
    .panel h3{font-size:13.5px;font-weight:800;margin-bottom:2px}
    .panel .sub{font-size:10px;color:#8f8e88;margin-bottom:6px}
    .panel svg{width:100%;height:auto;display:block}
    table{width:100%;border-collapse:collapse;margin-top:12px;font-size:11.5px}
    th{text-align:right;font-size:9.5px;color:#8f8e88;letter-spacing:.06em;padding:5px 6px;border-bottom:1px solid #d8d5c9}
    th:first-child,td:first-child{text-align:left}
    td{text-align:right;padding:6px 6px;border-bottom:1px dotted #d8d5c9}
    td:first-child{display:flex;align-items:center;gap:7px}
    .sicon{width:24px;height:24px;border-radius:6px;display:inline-flex}
    .sicon img{width:100%;height:100%;border-radius:6px;object-fit:cover}
    .g{display:inline-block;min-width:18px;text-align:center;font-size:10px;font-weight:800;border-radius:5px;padding:1px 4px;background:#1c1c1a;color:#f0efeb}
    .g-S{background:#c9a45c;color:#231a06}.g-A{background:#1c1c1a}.g-B{background:#55554f}.g-C{background:#8f8e88}.g-D{background:#b0afa9}
    .foot{display:flex;justify-content:space-between;gap:12px;border-top:1px solid #1c1c1a;margin-top:20px;padding-top:9px;font-size:9.5px;color:#8f8e88;line-height:1.7}
    ${t.worlds ? `
    body{background:#181818;color:#181818}
    .card{background:#f2f2f2;box-shadow:none;border-radius:0;border-top:8px solid ${t.accent}}
    .card .brand{background:#181818;color:#f2f2f2;padding:12px}
    .card .g{background:#181818;color:#f2f2f2;border-radius:0}.card .g-S{background:${t.accent}}
    .brand .r{color:${t.labelAccent}}
    .ph img,.sicon img,.sicon,.panel{border-radius:0;border-color:#181818}
    .ph .nm{font-size:32px}
    .sb .v{font:normal 32px/1.2 ${t.numFont};color:${t.accent}}
    .ph .nm small,.panel .sub,.foot,.sb .k,th{color:#575A60}
    .panel{background:white;border:0;border-top:3px solid ${t.accent}}
    ` : ''}
    </style></head><body><div class="card">
      <div class="brand"><span>RIFTSCOPE 观峡 / 主页快照</span><span class="r">自定义评分 · 非官方 · 仅供参考</span></div>
      <div class="ph"><img src="${esc(U.profileIcon(pfInfo.profileIconId))}" alt=""><div><div class="nm">${esc(maskedName)}<small>#${esc(maskedTag)}</small></div><div class="meta">${esc(tpl)}${isSelf ? '' : ' · 他人数据已隐藏 Riot ID'} · 模式筛选：${esc(comp.modeLabel)} · 近 ${comp.recentCount} 场</div></div></div>
      <div class="stats">
        <div class="sb"><div class="k">胜率</div><div class="v">${comp.recentCount ? Math.round(comp.winRate) + '%' : '—'}</div><div class="s">${comp.wins} 胜 ${comp.losses} 负</div></div>
        <div class="sb"><div class="k">自定义评分</div><div class="v">${comp.avgScore.toFixed(1)} ${reportGrade(comp.grade)}</div><div class="s">六维加权 + 胜负修正</div></div>
        <div class="sb"><div class="k">场均 KDA</div><div class="v">${comp.recentCount ? comp.avgKda.toFixed(2) : '—'}</div><div class="s">（击杀 + 助攻）/ 阵亡</div></div>
        <div class="sb"><div class="k">场均伤害</div><div class="v">${comp.recentCount ? U.fmtK(comp.avgDamage) : '—'}</div><div class="s">对英雄伤害</div></div>
      </div>
      <div class="grid2">
        <div class="panel"><h3>近 20 场评分走势</h3><div class="sub">1 点 = 1 场 · 空心 = 负</div>${scoreLine}</div>
        <div class="panel"><h3>英雄选用榜</h3><div class="sub">1 点 = 1 场 · 仅近 20 场出场 ≥3 次</div>${heroes}</div>
      </div>
      <table><thead><tr><th>英雄</th><th>场次</th><th>胜率</th><th>KDA</th><th>评分</th></tr></thead><tbody>${heroRows || '<tr><td colspan="5" style="text-align:center;color:#8f8e88">近 20 场没有出场 ≥3 次的英雄</td></tr>'}</tbody></table>
      <div class="foot"><span>RIFTSCOPE 观峡 · ${esc(U.fmtDate(Date.now(), false))} 导出于本机</span><span>自定义评分口径（KDA 5.0 / 550 gold/min / 2.5 vision/min 基准），非官方数据。</span></div>
    </div></body></html>`;
  }

  RS.report = { periodRange, periodLabel, periodKey, analyze, buildReport, snapshotHtml, TPL };
})();
