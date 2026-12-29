'use strict';

// ---------------------------------------------------------------------------
// 数据归一化：把 SGP / LCU 两种返回形态统一成同一套字段，供渲染层、评分与报告共用。
// ---------------------------------------------------------------------------

const QUEUE_LABELS = {
  400: '匹配模式', 420: '单双排位', 430: '匹配模式', 440: '灵活组排', 450: '极地大乱斗',
  490: '快速匹配', 700: '冠军杯赛', 720: '冠军杯赛', 820: '人机对战', 830: '人机对战',
  840: '人机对战', 850: '人机对战', 1700: '斗魂竞技场', 1710: '斗魂竞技场',
  2400: '海克斯大乱斗', 2410: '海克斯大乱斗',
};

function queueLabel(queueId, queueType) {
  if (queueType === 'CHERRY') return '斗魂竞技场';
  if (queueType === 'KIWI') return '海克斯大乱斗';
  if (QUEUE_LABELS[queueId]) return QUEUE_LABELS[queueId];
  if (queueId >= 1700 && queueId < 1800) return '斗魂竞技场';
  if (queueId >= 2400 && queueId < 2500) return '海克斯大乱斗';
  return queueId ? `队列 ${queueId}` : '未知模式';
}

function queueCategory(queueId, queueType, gameMode) {
  if (queueType === 'CHERRY') return 'arena';
  if (queueType === 'KIWI') return 'aram';
  if (queueId === 420 || queueId === 440) return 'ranked';
  if (queueId === 430 || queueId === 400 || queueId === 490) return 'normal';
  if ((queueId >= 2400 && queueId < 2500) || queueId === 450 || gameMode === 'KIWI') return 'aram';
  if (queueId >= 1700 && queueId < 1800) return 'arena';
  if (gameMode === 'ARAM') return 'aram';
  return 'other';
}

function num(v, d = 0) {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : d;
}

function str(v) {
  return v == null ? '' : String(v);
}

function toMs(v) {
  let n = num(v, 0);
  if (!n) return 0;
  if (n < 1e11) n *= 1000;
  return Math.round(n);
}

function toSeconds(v) {
  let n = num(v, 0);
  if (n > 100000) n = n / 1000;
  return Math.max(0, Math.round(n));
}

function pickNum(sources, keys, d = 0) {
  for (const k of keys) {
    for (const s of sources) {
      if (s && s[k] != null && s[k] !== '') {
        const n = Number(s[k]);
        if (Number.isFinite(n)) return n;
      }
    }
  }
  return d;
}

function pickStr(sources, keys, d = '') {
  for (const k of keys) {
    for (const s of sources) {
      if (s && s[k] != null && s[k] !== '') return String(s[k]);
    }
  }
  return d;
}

function pickBool(sources, keys, d) {
  for (const k of keys) {
    for (const s of sources) {
      if (s && s[k] != null) return !!s[k];
    }
  }
  return d;
}

const CHALLENGE_KEYS = [
  'teamDamagePercentage', 'damageTakenOnTeamPercentage', 'killParticipation',
  'damagePerMinute', 'goldPerMinute', 'effectiveHealAndShielding', 'abilityUses',
  'skillshotsDodged', 'skillshotsHit', 'soloKills', 'multikills', 'legendaryCount',
  'turretPlatesTaken', 'epicMonsterSteals', 'bountyGold', 'objectivesStolen',
];

function pickChallenges(sources) {
  const out = {};
  for (const k of CHALLENGE_KEYS) {
    for (const s of sources) {
      const ch = s && s.challenges;
      if (ch && ch[k] != null) { out[k] = ch[k]; break; }
    }
  }
  return out;
}

function normalizeParticipant(p, rawGame, idMap, teamWinMap, duration) {
  const st = (p && p.stats && typeof p.stats === 'object') ? p.stats : p || {};
  const src = [st, p, (p && p.player) || {}, idMap || {}];
  const idn = (p && idMap && idMap[p.participantId]) || {};
  const idnPlayer = idn.player || idn || {};

  let puuid = pickStr(src, ['puuid', 'playerUuid'], '');
  if (!puuid) puuid = str(idnPlayer.puuid || '');
  let gameName = pickStr(src, ['riotIdGameName', 'gameName', 'summonerName', 'playerName'], '');
  let tagLine = pickStr(src, ['riotIdTagline', 'riotIdTagLine', 'tagLine'], '');
  if (!gameName) gameName = str(idnPlayer.gameName || idnPlayer.summonerName || '');
  if (!tagLine) tagLine = str(idnPlayer.tagLine || '');
  if (gameName.includes('#') && !tagLine) {
    const i = gameName.lastIndexOf('#');
    tagLine = gameName.slice(i + 1);
    gameName = gameName.slice(0, i);
  }

  const teamId = pickNum(src, ['teamId', 'team'], 0) || 0;
  let win = pickBool(src, ['win'], null);
  if (win == null && teamWinMap && teamWinMap[teamId] != null) win = teamWinMap[teamId];
  if (win == null) win = false;

  const kills = pickNum(src, ['kills', 'championsKilled']);
  const deaths = pickNum(src, ['deaths', 'numDeaths']);
  const assists = pickNum(src, ['assists']);
  const damage = pickNum(src, ['totalDamageDealtToChampions', 'damageDealtToChampions']);
  const damageTaken = pickNum(src, ['totalDamageTaken', 'damageTaken']);
  const mitigated = pickNum(src, ['damageSelfMitigated']);
  const heal = pickNum(src, ['totalHeal']);
  const totalMinionsKilled = pickNum(src, ['totalMinionsKilled', 'minionsKilled']);
  const neutralMinionsKilled = pickNum(src, ['neutralMinionsKilled', 'neutralMinionsKilledTeamJungle', 'neutralMinionsKilledEnemyJungle']);
  const goldEarned = pickNum(src, ['goldEarned']);
  const visionScore = pickNum(src, ['visionScore']);
  const timeCCingOthers = pickNum(src, ['timeCCingOthers', 'totalTimeCrowdControlDealt']);
  const minutes = Math.max(duration / 60, 1 / 60);

  const items = [];
  for (let i = 0; i <= 6; i++) items.push(pickNum(src, [`item${i}`], 0));

  // 符文：SGP perks（真实 SUMMARY 为 {statPerks,styles:[{description,style,selections:[{perk}]}]}）或 LCU perk0..6
  const perks = (p && p.perks) || st.perks || {};
  let perkIds = Array.isArray(perks.perkIds) ? perks.perkIds.map(Number) : [];
  let perkStyle = num(perks.perkStyle || perks.perkPrimaryStyle || pickNum(src, ['perkPrimaryStyle']), 0);
  let perkSubStyle = num(perks.perkSubStyle || perkSubStyleOf(src), 0);
  if (!perkIds.length && Array.isArray(perks.styles)) {
    const pri = perks.styles.find((s) => s && s.description === 'primaryStyle') || perks.styles[0];
    const sub = perks.styles.find((s) => s && s.description === 'subStyle') || perks.styles[1];
    const selIds = (s) => (s && Array.isArray(s.selections) ? s.selections.map((x) => num(x && x.perk, 0)).filter(Boolean) : []);
    if (pri) { if (!perkStyle) perkStyle = num(pri.style, 0); perkIds = perkIds.concat(selIds(pri)); }
    if (sub) { if (!perkSubStyle) perkSubStyle = num(sub.style, 0); perkIds = perkIds.concat(selIds(sub)); }
  }
  if (!perkIds.length) {
    for (let i = 0; i <= 8; i++) {
      const v = pickNum(src, [`perk${i}`], 0);
      if (v) perkIds.push(v);
    }
  }

  // 海克斯强化（斗魂竞技场 / 海克斯大乱斗 历史字段）
  const augments = [];
  const slots = [p?.augments, st.augments, p?.playerAugments, st.playerAugments].find(x => Array.isArray(x) && x.length);
  for (let i = 1; i <= 6; i++) {
    const key = `playerAugment${i}`;
    const slot = slots?.[i - 1];
    const value = [p?.[key], st[key], slot?.id ?? slot].find(v => v != null && v !== '' && v !== '0' && v !== 0);
    if (value != null) augments.push(Number.isFinite(Number(value)) ? Number(value) : String(value));
  }

  const challenges = pickChallenges([st, p]);
  const challengesFallback = (p && p.challenges) || {};

  const kpRaw = challenges.killParticipation != null ? num(challenges.killParticipation) : null;
  const tdpRaw = challenges.teamDamagePercentage != null ? num(challenges.teamDamagePercentage) : null;
  const dtpRaw = challenges.damageTakenOnTeamPercentage != null ? num(challenges.damageTakenOnTeamPercentage) : null;

  return {
    participantId: pickNum(src, ['participantId'], 0),
    puuid,
    gameName,
    tagLine,
    riotId: gameName ? (tagLine ? `${gameName}#${tagLine}` : gameName) : '',
    profileIcon: pickNum(src, ['profileIcon', 'profileIconId'], 0),
    teamId,
    subteamId: pickNum(src, ['playerSubteamId', 'subteamId'], 0),
    championId: pickNum(src, ['championId', 'champion'], 0),
    championName: pickStr(src, ['championName'], ''),
    teamPosition: pickStr(src, ['teamPosition', 'position', 'individualPosition', 'lane', 'role'], '').toUpperCase(),
    lane: pickStr(src, ['lane'], ''),
    role: pickStr(src, ['role'], ''),
    win,
    kills, deaths, assists,
    kda: deaths === 0 ? kills + assists : (kills + assists) / deaths,
    goldEarned,
    goldSpent: pickNum(src, ['goldSpent'], 0),
    totalMinionsKilled,
    neutralMinionsKilled,
    cs: totalMinionsKilled + neutralMinionsKilled,
    damage,
    physicalDamage: pickNum(src, ['physicalDamageDealtToChampions']),
    magicDamage: pickNum(src, ['magicDamageDealtToChampions']),
    trueDamage: pickNum(src, ['trueDamageDealtToChampions']),
    damageTaken,
    physicalDamageTaken: pickNum(src, ['physicalDamageTaken']),
    magicDamageTaken: pickNum(src, ['magicDamageTaken']),
    trueDamageTaken: pickNum(src, ['trueDamageTaken']),
    damageSelfMitigated: mitigated,
    totalHeal: heal,
    totalHealsOnTeammates: pickNum(src, ['totalHealsOnTeammates']),
    damageShieldedOnTeammates: pickNum(src, ['totalDamageShieldedOnTeammates']),
    visionScore,
    timeCCingOthers,
    wardsPlaced: pickNum(src, ['wardsPlaced']),
    wardsKilled: pickNum(src, ['wardsKilled']),
    damageDealtToObjectives: pickNum(src, ['damageDealtToObjectives']),
    damageDealtToTurrets: pickNum(src, ['damageDealtToTurrets']),
    doubleKills: pickNum(src, ['doubleKills']),
    tripleKills: pickNum(src, ['tripleKills']),
    quadraKills: pickNum(src, ['quadraKills']),
    pentaKills: pickNum(src, ['pentaKills']),
    largestMultiKill: pickNum(src, ['largestMultiKill']),
    firstBloodKill: pickBool(src, ['firstBloodKill'], false),
    champLevel: pickNum(src, ['champLevel', 'level'], 0),
    items,
    perkIds,
    perkStyle,
    perkSubStyle,
    augments,
    challenges,
    // 归一化后的派生值（在 decorate 里按队伍重算/补齐）
    killParticipationRaw: kpRaw,
    teamDamagePctRaw: tdpRaw,
    damageTakenPctRaw: dtpRaw,
    killParticipation: 0,
    teamDamagePct: 0,
    damageTakenPct: 0,
    damagePerMinute: 0,
    goldPerMinute: 0,
    minutes,
    roleScore: 0,
  };
}

function perkSubStyleOf(src) {
  for (const s of src) {
    if (s && s.perkSubStyle != null) return s.perkSubStyle;
    if (s && s.subStyle != null) return s.subStyle;
  }
  return 0;
}

function decorateGame(game) {
  const mins = Math.max(game.gameDuration / 60, 1 / 60);
  const teams = {};
  for (const p of game.participants) {
    const t = (teams[p.teamId] = teams[p.teamId] || { teamId: p.teamId, kills: 0, damage: 0, taken: 0, win: false, count: 0 });
    t.kills += p.kills;
    t.damage += p.damage;
    t.taken += p.damageTaken + p.damageSelfMitigated;
    t.count += 1;
    if (p.win) t.win = true;
  }
  for (const p of game.participants) {
    const t = teams[p.teamId] || { kills: 1, damage: 1, taken: 1 };
    const tpRaw = p.teamDamagePctRaw;
    p.teamDamagePct = tpRaw != null ? (tpRaw <= 1.5 ? tpRaw * 100 : tpRaw) : (t.damage > 0 ? (p.damage / t.damage) * 100 : 0);
    const dtRaw = p.damageTakenPctRaw;
    p.damageTakenPct = dtRaw != null ? (dtRaw <= 1.5 ? dtRaw * 100 : dtRaw) : (t.taken > 0 ? ((p.damageTaken + p.damageSelfMitigated) / t.taken) * 100 : 0);
    const kpRaw = p.killParticipationRaw;
    p.killParticipation = kpRaw != null ? (kpRaw <= 1.5 ? kpRaw * 100 : kpRaw) : (t.kills > 0 ? ((p.kills + p.assists) / t.kills) * 100 : 0);
    p.damagePerMinute = (p.challenges && p.challenges.damagePerMinute != null) ? num(p.challenges.damagePerMinute) : p.damage / mins;
    p.goldPerMinute = (p.challenges && p.challenges.goldPerMinute != null) ? num(p.challenges.goldPerMinute) : p.goldEarned / mins;
    if (p.damagePerMinute === 0) p.damagePerMinute = p.damage / mins;
    if (p.goldPerMinute === 0) p.goldPerMinute = p.goldEarned / mins;
    p.minutes = mins;
  }
  game.teams = Object.values(teams);
  return game;
}

function normalizeMatch(raw, opts = {}) {
  if (!raw || typeof raw !== 'object') return null;
  raw = unwrapGameItem(raw); // 兼容 SGP 的 {metadata, json} 外壳
  if (!raw || typeof raw !== 'object') return null;
  const gameId = pickNum([raw], ['gameId'], 0) || str(raw.gameId);
  const duration = toSeconds(pickNum([raw], ['gameDuration', 'gameLength'], 0));
  const creation = toMs(pickNum([raw], ['gameCreation', 'gameCreationDate', 'gameStartTime'], 0));
  const queueId = pickNum([raw, raw.queue || {}], ['queueId', 'id'], 0);
  const queueType = pickStr([raw, raw.queue || {}], ['queueType'], '');
  const gameMode = pickStr([raw], ['gameMode'], '');
  const gameType = pickStr([raw], ['gameType'], '');

  const teamWinMap = {};
  if (Array.isArray(raw.teams)) {
    for (const t of raw.teams) {
      if (t && t.teamId != null) teamWinMap[t.teamId] = !!t.win;
    }
  }
  const idMap = {};
  if (Array.isArray(raw.participantIdentities)) {
    for (const pi of raw.participantIdentities) {
      if (pi && pi.participantId != null) idMap[pi.participantId] = pi.player || pi;
    }
  }
  const rawParts = Array.isArray(raw.participants) ? raw.participants : [];
  const participants = rawParts.map((p) => normalizeParticipant(p, raw, idMap, teamWinMap, duration));

  const game = {
    gameId: Number.isFinite(Number(gameId)) ? Number(gameId) : String(gameId),
    platformId: str(raw.platformId || opts.platformId || ''),
    gameCreation: creation,
    gameEndTimestamp: creation ? creation + duration * 1000 : 0,
    gameDuration: duration,
    gameMode,
    gameType,
    queueId,
    queueType,
    queueLabel: queueLabel(queueId, queueType),
    queueCategory: queueCategory(queueId, queueType, gameMode),
    mapId: pickNum([raw], ['mapId'], 0),
    participants,
    teams: [],
    source: opts.source || '',
  };
  decorateGame(game);
  return game;
}

// 兼容 SGP SUMMARY 与 LCU matches 两种列表响应
function extractGames(resp) {
  if (!resp) return [];
  if (Array.isArray(resp)) return resp;
  if (Array.isArray(resp.games)) return resp.games;
  if (resp.games && Array.isArray(resp.games.games)) return resp.games.games;
  return [];
}

// 真实 SGP SUMMARY 每条为 { metadata, json }，json 内才是标准对局对象；LCU 为扁平对象
function unwrapGameItem(rg) {
  if (rg && typeof rg === 'object' && rg.json && typeof rg.json === 'object' && !Array.isArray(rg.participants)) {
    return Object.assign({}, rg.json, { _meta: rg.metadata || null });
  }
  return rg;
}

function normalizeHistory(resp, puuid, opts = {}) {
  const rawGames = extractGames(resp);
  const out = [];
  for (const rg of rawGames) {
    const g = normalizeMatch(unwrapGameItem(rg), opts);
    if (g && g.participants.length) out.push(g);
  }
  return out;
}

// 为列表场景抽取“某个玩家视角”的摘要
function viewOfGame(game, puuid) {
  const me = game.participants.find((p) => p.puuid && p.puuid === puuid) || game.participants[0] || null;
  if (!me) return null;
  return Object.assign({}, game, { me });
}

// --------------------------- 段位归一化 ---------------------------

const TIER_NAMES = {
  UNRANKED: '未定级', IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金',
  PLATINUM: '铂金', EMERALD: '翡翠', DIAMOND: '钻石', MASTER: '超凡大师',
  GRANDMASTER: '傲世宗师', CHALLENGER: '最强王者',
};
const TIER_ORDER = ['UNRANKED', 'IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const TIER_KEY = { iron: 'IRON', bronze: 'BRONZE', silver: 'SILVER', gold: 'GOLD', platinum: 'PLATINUM', plat: 'PLATINUM', emerald: 'EMERALD', diamond: 'DIAMOND', master: 'MASTER', grandmaster: 'GRANDMASTER', challenger: 'CHALLENGER' };

function normTier(v) {
  if (v == null) return '';
  if (typeof v === 'number') {
    // 极少数返回数字阶
    const idx = v;
    if (idx >= 0 && idx < TIER_ORDER.length) return TIER_ORDER[idx];
    return '';
  }
  const s = String(v).trim();
  if (!s) return '';
  if (TIER_NAMES[s.toUpperCase()]) return s.toUpperCase();
  if (TIER_KEY[s.toLowerCase()]) return TIER_KEY[s.toLowerCase()];
  const up = s.toUpperCase().replace(/[\s_-]/g, '');
  for (const k of TIER_ORDER) if (k === up) return k;
  if (/^\d+$/.test(up)) {
    const idx = Number(up);
    if (idx >= 0 && idx < TIER_ORDER.length) return TIER_ORDER[idx];
  }
  if (up === 'NONE' || up === 'NA' || up === 'N/A' || up === 'NULL' || up === 'UNRANK') return 'UNRANKED';
  return '';
}

function normDivision(v) {
  if (v == null) return '';
  const s = String(v).trim().toUpperCase();
  if (!s) return '';
  if (s === '1') return 'I';
  if (s === '2') return 'II';
  if (s === '3') return 'III';
  if (s === '4') return 'IV';
  const roman = /^(IV|III|II|I)$/.exec(s.replace(/[^IVX]/g, ''));
  if (roman) return roman[1];
  return '';
}

function pickRankValue(q, names) {
  for (const n of names) {
    if (q && q[n] != null && q[n] !== '' && q[n] !== 0) return q[n];
  }
  return null;
}

function buildRank(q, queueKey) {
  if (!q || typeof q !== 'object') return null;
  const tier = normTier(pickRankValue(q, ['tier', 'currentTier', 'rankTier']));
  if (!tier || tier === 'UNRANKED') {
    // 有些对象 tier 为空但 LP/wins 也无；视为未定级
    return null;
  }
  const division = normDivision(pickRankValue(q, ['rank', 'division', 'currentDivision', 'highestRank', 'highestDivision']));
  let lp = pickRankValue(q, ['leaguePoints', 'leaguePointsTotal', 'lp', 'leaguePoint']);
  lp = lp != null ? num(lp) : 0;
  const wins = pickRankValue(q, ['wins']);
  const losses = pickRankValue(q, ['losses']);
  const prov = pickRankValue(q, ['provisionalGamesRemaining']);

  // 历史最高：highestTier/highestRank，缺失时按顺序回退上赛季字段
  const fallbacks = [
    ['highestTier', 'highestRank', 'highestDivision'],
    ['previousSeasonAchievedTier', 'previousSeasonAchievedRank', 'previousSeasonAchievedDivision'],
    ['previousSeasonHighestTier', 'previousSeasonHighestRank', 'previousSeasonHighestDivision'],
    ['previousSeasonEndTier', 'previousSeasonEndRank', 'previousSeasonEndDivision'],
    ['highestCurrentSeasonAchievedTier', 'highestCurrentSeasonAchievedRank', 'highestCurrentSeasonAchievedDivision'],
    ['highestPreviousSeasonAchievedTier', 'highestPreviousSeasonAchievedRank', 'highestPreviousSeasonAchievedDivision'],
  ];
  let highest = null;
  for (const [tk, rk, dk] of fallbacks) {
    const ht = normTier(q[tk]);
    if (ht && ht !== 'UNRANKED') {
      const hd = normDivision(q[rk] != null ? q[rk] : q[dk]);
      if (highest == null || TIER_ORDER.indexOf(ht) > TIER_ORDER.indexOf(highest.tier) ||
        (TIER_ORDER.indexOf(ht) === TIER_ORDER.indexOf(highest.tier) && hd && 'IV>III>II>I'.split('>').indexOf(hd) > 'IV>III>II>I'.split('>').indexOf(highest.division))) {
        highest = { tier: ht, division: hd, source: tk };
      }
    }
  }
  const curTierIdx = TIER_ORDER.indexOf(tier);
  if (highest && TIER_ORDER.indexOf(highest.tier) < curTierIdx) highest = null; // 历史最高不应低于当前
  if (!highest) highest = { tier, division, source: 'current' };

  return {
    queueType: queueKey,
    tier,
    tierName: TIER_NAMES[tier] || tier,
    division,
    leaguePoints: lp,
    wins: wins != null ? num(wins) : 0,
    losses: losses != null ? num(losses) : 0,
    provisionalGamesRemaining: prov != null ? num(prov) : 0,
    highestTier: highest.tier,
    highestTierName: TIER_NAMES[highest.tier] || highest.tier,
    highestDivision: highest.division,
    highestSource: highest.source,
  };
}

function normalizeRankedPayload(resp) {
  if (!resp) return { ok: false, error: '无段位数据', solo: null, flex: null };
  const map = {};
  if (resp.queueMap && typeof resp.queueMap === 'object') {
    for (const k of Object.keys(resp.queueMap)) {
      if (resp.queueMap[k] && typeof resp.queueMap[k] === 'object') map[k] = resp.queueMap[k];
    }
  }
  if (Array.isArray(resp.queues)) {
    for (const q of resp.queues) {
      if (!q || typeof q !== 'object') continue;
      const key = q.queueType || q.queueKey || q.queue || q.type;
      if (key) map[String(key)] = Object.assign({}, map[String(key)] || {}, q);
    }
  }
  const solo = buildRank(map.RANKED_SOLO_5x5 || map.solo || map['420'], 'RANKED_SOLO_5x5');
  const flex = buildRank(map.RANKED_FLEX_SR || map.flex || map['440'], 'RANKED_FLEX_SR');
  return { ok: true, solo, flex };
}

// LCU /lol-ranked/v1/current-ranked-stats 归一化（SGP 不可用时的兜底）
function normalizeLcuRanked(resp) {
  if (!resp) return { ok: false, error: '无段位数据', solo: null, flex: null };
  const map = resp.queueMap || resp;
  const solo = buildRank(map.RANKED_SOLO_5x5 || {}, 'RANKED_SOLO_5x5');
  const flex = buildRank(map.RANKED_FLEX_SR || {}, 'RANKED_FLEX_SR');
  return { ok: true, solo, flex };
}

// --------------------------- 召唤师归一化 ---------------------------

function normalizeSummoner(s, region) {
  if (!s || typeof s !== 'object') return null;
  const puuid = str(s.puuid || s.playerUuid || '');
  let gameName = str(s.gameName || s.displayName || s.name || s.riotIdGameName || '');
  let tagLine = str(s.tagLine || s.riotIdTagline || '');
  if (gameName.includes('#') && !tagLine) {
    const i = gameName.lastIndexOf('#');
    tagLine = gameName.slice(i + 1);
    gameName = gameName.slice(0, i);
  }
  return {
    puuid,
    gameName,
    tagLine,
    riotId: gameName ? (tagLine ? `${gameName}#${tagLine}` : gameName) : '',
    profileIconId: num(s.profileIconId != null ? s.profileIconId : s.profileIcon, 0),
    summonerLevel: num(s.summonerLevel != null ? s.summonerLevel : s.level, 0),
    summonerId: num(s.summonerId != null ? s.summonerId : s.id, 0),
    region: region || str(s.rsoPlatformId || s.platformId || s.region || ''),
  };
}

function normalizeSummonerBatch(resp) {
  const out = {};
  const put = (s) => {
    const n = normalizeSummoner(s);
    if (n && n.puuid) out[n.puuid] = n;
  };
  if (Array.isArray(resp)) resp.forEach(put);
  else if (resp && typeof resp === 'object') {
    if (resp.summoners && Array.isArray(resp.summoners)) resp.summoners.forEach(put);
    else if (resp.puuids && typeof resp.puuids === 'object') Object.values(resp.puuids).forEach(put);
    else {
      for (const k of Object.keys(resp)) {
        const v = resp[k];
        if (Array.isArray(v)) v.forEach(put);
        else if (v && typeof v === 'object') put(Object.assign({ puuid: v.puuid || k }, v));
      }
    }
  }
  return out;
}

module.exports = {
  QUEUE_LABELS, TIER_NAMES, TIER_ORDER,
  queueLabel, queueCategory, normalizeMatch, normalizeHistory, normalizeParticipant,
  extractGames, decorateGame, viewOfGame,
  normalizeRankedPayload, normalizeLcuRanked, buildRank,
  normalizeSummoner, normalizeSummonerBatch,
  num, str, toMs, toSeconds,
};
