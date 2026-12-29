'use strict';

// 演示 / 自测后端（RIFTSCOPE_MOCK=1 时由 main.js 加载，不触网、不接触客户端）。
// 生成一整套自洽的假数据：14 名常驻玩家、每人 45 场跨模式战绩、段位、对局详情与时间线。

const { EventEmitter } = require('events');
const { Ddragon } = require('../src/main/ddragon');
const { normalizeMatch, queueLabel, TIER_NAMES } = require('../src/main/normalize');
const { regionInfo } = require('../src/main/regions');

const REGION = 'HN1';
const DAY = 86400000;
const ANCHOR = Date.now();
const GAMES_PER_PLAYER = 45;
const SPACING = 2.2 * DAY;

const PLAYERS = [
  {
    puuid: 'mock-self-0000-4000-8000-000000000001', gameName: '观峡测试', tagLine: 'HN1', profileIconId: 29, summonerLevel: 386,
    solo: { tier: 'DIAMOND', division: 'II', lp: 43, wins: 128, losses: 96, highTier: 'MASTER', highDivision: '', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'PLATINUM', division: 'I', lp: 21, wins: 34, losses: 30, highTier: 'DIAMOND', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
  },
  {
    puuid: 'mock-p-0001-4000-8000-000000000002', gameName: '夜航星', tagLine: 'HN1', profileIconId: 588, summonerLevel: 512,
    solo: { tier: 'MASTER', division: '', lp: 312, wins: 88, losses: 61, highTier: 'GRANDMASTER', highDivision: '', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'DIAMOND', division: 'III', lp: 55, wins: 20, losses: 18, highTier: 'DIAMOND', highDivision: 'I', highSource: 'previousSeasonAchievedTier' },
  },
  {
    puuid: 'mock-p-0002-4000-8000-000000000003', gameName: '阿狸的第九条尾巴', tagLine: 'HN1', profileIconId: 4568, summonerLevel: 274,
    solo: { tier: 'EMERALD', division: 'III', lp: 76, wins: 60, losses: 55, highTier: 'DIAMOND', highDivision: 'III', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'GOLD', division: 'II', lp: 40, wins: 12, losses: 9, highTier: 'PLATINUM', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
  },
  {
    puuid: 'mock-p-0003-4000-8000-000000000004', gameName: '峡谷老司机', tagLine: 'HN1', profileIconId: 787, summonerLevel: 623,
    solo: { tier: 'PLATINUM', division: 'IV', lp: 12, wins: 45, losses: 48, highTier: 'PLATINUM', highDivision: 'IV', highSource: 'current' },
    flex: null,
  },
  {
    puuid: 'mock-p-0004-4000-8000-000000000005', gameName: '只会玩辅助', tagLine: 'HN1', profileIconId: 5405, summonerLevel: 188,
    solo: null,
    flex: { tier: 'GOLD', division: 'I', lp: 62, wins: 40, losses: 38, highTier: 'PLATINUM', highDivision: 'II', highSource: 'previousSeasonAchievedTier' },
  },
  {
    puuid: 'mock-p-0005-4000-8000-000000000006', gameName: '摸鱼中单', tagLine: 'HN10', profileIconId: 4401, summonerLevel: 333,
    solo: { tier: 'GOLD', division: 'IV', lp: 88, wins: 52, losses: 50, highTier: 'PLATINUM', highDivision: 'I', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'SILVER', division: 'I', lp: 15, wins: 9, losses: 11, highTier: 'GOLD', highDivision: 'III', highSource: 'previousSeasonAchievedTier' },
  },
  {
    puuid: 'mock-p-0006-4000-8000-000000000007', gameName: '上单霸主', tagLine: 'HN1', profileIconId: 4873, summonerLevel: 455,
    solo: { tier: 'DIAMOND', division: 'IV', lp: 5, wins: 70, losses: 65, highTier: 'DIAMOND', highDivision: 'II', highSource: 'previousSeasonAchievedTier' },
    flex: null,
  },
  {
    puuid: 'mock-p-0007-4000-8000-000000000008', gameName: 'AD点我', tagLine: 'HN1', profileIconId: 3957, summonerLevel: 240,
    solo: { tier: 'SILVER', division: 'I', lp: 60, wins: 30, losses: 32, highTier: 'GOLD', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'SILVER', division: 'II', lp: 22, wins: 8, losses: 9, highTier: 'SILVER', highDivision: 'II', highSource: 'current' },
  },
  { puuid: 'mock-p-0008-4000-8000-000000000009', gameName: '打野不抓人', tagLine: 'HN1', profileIconId: 3463, summonerLevel: 301, solo: null, flex: null, rankedError: '展示用：段位接口暂不可读（模拟 403）' },
  {
    puuid: 'mock-p-0009-4000-8000-00000000000a', gameName: '一只小猫咪', tagLine: 'HN1', profileIconId: 5021, summonerLevel: 150,
    solo: null, flex: null,
  },
  {
    puuid: 'mock-p-0010-4000-8000-00000000000b', gameName: '中单不给就送', tagLine: 'HN1', profileIconId: 621, summonerLevel: 410,
    solo: { tier: 'PLATINUM', division: 'II', lp: 37, wins: 58, losses: 52, highTier: 'EMERALD', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
    flex: null,
  },
  {
    puuid: 'mock-p-0011-4000-8000-00000000000c', gameName: '辅助只玩锤石', tagLine: 'HN1', profileIconId: 74, summonerLevel: 298,
    solo: { tier: 'EMERALD', division: 'I', lp: 90, wins: 66, losses: 58, highTier: 'DIAMOND', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'PLATINUM', division: 'III', lp: 10, wins: 15, losses: 14, highTier: 'PLATINUM', highDivision: 'III', highSource: 'current' },
  },
  {
    puuid: 'mock-p-0012-4000-8000-00000000000d', gameName: '野区是我家', tagLine: 'HN1', profileIconId: 904, summonerLevel: 366,
    solo: { tier: 'GOLD', division: 'III', lp: 24, wins: 48, losses: 47, highTier: 'PLATINUM', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
    flex: null,
  },
  {
    puuid: 'mock-p-0013-4000-8000-00000000000e', gameName: '再赢一把就睡', tagLine: 'HN1', profileIconId: 3521, summonerLevel: 221,
    solo: { tier: 'BRONZE', division: 'II', lp: 45, wins: 22, losses: 25, highTier: 'SILVER', highDivision: 'IV', highSource: 'previousSeasonAchievedTier' },
    flex: { tier: 'BRONZE', division: 'I', lp: 70, wins: 5, losses: 6, highTier: 'BRONZE', highDivision: 'I', highSource: 'current' },
  },
];
const SELF = PLAYERS[0];

const CHAMPS = [
  { id: 103, name: '阿狸' }, { id: 157, name: '亚索' }, { id: 222, name: '金克丝' }, { id: 64, name: '盲僧' },
  { id: 412, name: '锤石' }, { id: 86, name: '盖伦' }, { id: 99, name: '拉克丝' }, { id: 238, name: '劫' },
  { id: 81, name: '伊泽瑞尔' }, { id: 350, name: '悠米' }, { id: 84, name: '阿卡丽' }, { id: 266, name: '亚托克斯' },
  { id: 141, name: '凯隐' }, { id: 202, name: '烬' }, { id: 117, name: '璐璐' }, { id: 53, name: '布里茨' },
  { id: 89, name: '蕾欧娜' }, { id: 24, name: '贾克斯' }, { id: 11, name: '易' }, { id: 236, name: '卢锡安' },
];
const CHAMP_BY_ID = {};
for (const c of CHAMPS) CHAMP_BY_ID[c.id] = c;

// 自己近 24 场的英雄序列：保证前 20 场里有多名英雄出场 > 2 次
const ME_CHAMP_SEQ = [103, 103, 103, 103, 157, 157, 157, 222, 222, 222, 99, 99, 99, 64, 64, 64, 238, 238, 412, 412, 412, 86, 86, 86];

const ITEM_POOLS = {
  mage: [6655, 3020, 4645, 3089, 3157, 3135, 3165],
  marksman: [3006, 3031, 6672, 3094, 3036, 3072, 3047],
  tank: [3047, 3110, 2504, 2501, 2502, 2510, 3111],
  bruiser: [3111, 3053, 3100, 6657, 2510, 3057, 3161],
};
const SUPPORTS = new Set([412, 350, 117, 53, 89]);
const MAGES = new Set([103, 99, 238, 84, 266, 117]);
const MARKSMEN = new Set([222, 81, 202, 236]);
const TANKS = new Set([412, 86, 53, 89, 24]);

const RUNE_SETS = {
  mage: { perkIds: [8214, 8226, 8210, 8237, 8304, 8347], perkStyle: 8200, perkSubStyle: 8300 },
  marksman: { perkIds: [8005, 8009, 8010, 8014, 8304], perkStyle: 8000, perkSubStyle: 8300 },
  tank: { perkIds: [8021, 8009, 8010, 8014, 8400], perkStyle: 8000, perkSubStyle: 8400 },
  bruiser: { perkIds: [8112, 8126, 8139, 8143, 8200], perkStyle: 8100, perkSubStyle: 8200 },
};
const ARENA_AUGMENTS = [1, 2, 4, 5, 6, 7, 8, 9];
const KIWI_AUGMENTS = [1004, 1030, 1044, 1053, 1116, 1336, 1388, 2103];

const QUEUE_META = {
  420: { type: 'RANKED_SOLO_5x5', mode: 'CLASSIC' },
  440: { type: 'RANKED_FLEX_SR', mode: 'CLASSIC' },
  430: { type: 'NORMAL', mode: 'CLASSIC' },
  2400: { type: 'KIWI', mode: 'KIWI' },
  1700: { type: 'CHERRY', mode: 'CHERRY' },
};

function hash32(s) {
  let h = 2166136261 >>> 0;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function prng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rankObj(q, queueType) {
  if (!q || !q.tier) return null;
  const high = q.highTier || q.tier;
  return {
    queueType,
    tier: q.tier,
    tierName: TIER_NAMES[q.tier] || q.tier,
    division: q.division || '',
    leaguePoints: q.lp || 0,
    wins: q.wins || 0,
    losses: q.losses || 0,
    provisionalGamesRemaining: 0,
    highestTier: high,
    highestTierName: TIER_NAMES[high] || high,
    highestDivision: q.highDivision != null ? q.highDivision : (q.division || ''),
    highestSource: q.highSource || 'current',
  };
}

function queueForGame(gameId) {
  const r = prng(hash32(`${gameId}:queue`))();
  if (r < 0.48) return 420;
  if (r < 0.60) return 440;
  if (r < 0.78) return 430;
  if (r < 0.90) return 2400;
  return 1700;
}

function itemPoolFor(championId) {
  if (MAGES.has(championId)) return ITEM_POOLS.mage;
  if (MARKSMEN.has(championId)) return ITEM_POOLS.marksman;
  if (TANKS.has(championId)) return ITEM_POOLS.tank;
  return ITEM_POOLS.bruiser;
}
function runeSetFor(championId) {
  if (MAGES.has(championId)) return RUNE_SETS.mage;
  if (MARKSMEN.has(championId)) return RUNE_SETS.marksman;
  if (TANKS.has(championId)) return RUNE_SETS.tank;
  return RUNE_SETS.bruiser;
}

function playerByPuuid(puuid) {
  return PLAYERS.find((p) => p.puuid === puuid) || null;
}

// 构造原始 SGP 形态对局 → 统一走 normalizeMatch，确保 mock 与真实链路同构
function buildRawGame({ gameId, queueId, creation, entries, outcome }) {
  const qm = QUEUE_META[queueId] || QUEUE_META[420];
  const arena = queueId >= 1700 && queueId < 1800;
  const aram = queueId === 2400;
  const noVision = arena || aram;
  const duration = aram ? 600 + Math.floor(prng(hash32(`${gameId}:dur`))() * 480)
    : arena ? 900 + Math.floor(prng(hash32(`${gameId}:dur`))() * 600)
      : 1500 + Math.floor(prng(hash32(`${gameId}:dur`))() * 900);
  const mins = duration / 60;
  const half = Math.ceil(entries.length / 2);
  const team1Win = outcome != null ? !!outcome : prng(hash32(`${gameId}:win`))() < 0.56;
  const participants = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const r = prng(hash32(`${gameId}:s:${i}`));
    const isMe = i === 0;
    const teamId = i < half ? 100 : 200;
    const win = teamId === 100 ? team1Win : !team1Win;
    const championId = e.championId || CHAMPS[Math.floor(r() * CHAMPS.length)].id;
    const championName = (CHAMP_BY_ID[championId] && CHAMP_BY_ID[championId].name) || e.championName || '';
    const supp = SUPPORTS.has(championId);

    let kills, deaths, assists;
    if (isMe) {
      if (win) { kills = 5 + Math.floor(r() * 11); deaths = 1 + Math.floor(r() * 5); assists = 5 + Math.floor(r() * 11); }
      else { kills = 2 + Math.floor(r() * 8); deaths = 3 + Math.floor(r() * 6); assists = 3 + Math.floor(r() * 9); }
    } else if (win) { kills = 3 + Math.floor(r() * 12); deaths = 1 + Math.floor(r() * 6); assists = 5 + Math.floor(r() * 13); }
    else { kills = 1 + Math.floor(r() * 9); deaths = 3 + Math.floor(r() * 7); assists = 2 + Math.floor(r() * 10); }
    if (supp) { kills = Math.floor(kills * 0.35); assists += 6; }

    const damage = Math.round(supp ? 7000 + r() * 12000 : (isMe ? (win ? 20000 : 15000) + r() * 20000 : 8000 + r() * 22000));
    const damageTaken = Math.round((TANKS.has(championId) ? 16000 : isMe ? 15000 : 11000) + r() * 18000);
    const mitigated = Math.round(5000 + r() * 22000);
    const heal = Math.round((supp ? 4000 : 1500) + r() * 5500);
    const goldEarned = Math.round(mins * (isMe ? 480 + r() * 180 : 390 + r() * 220));
    const cs = noVision ? Math.round(10 + r() * (arena ? 30 : 70)) : Math.round(mins * (supp ? 1.2 + r() * 1.2 : 4.5 + r() * 4.5));
    const visionScore = noVision ? Math.round(r() * 5) : Math.round(mins * (supp ? 1.8 + r() * 1.4 : 0.5 + r() * 1.0));
    const timeCC = Math.round(noVision ? mins * (0.6 + r() * 1.6) : 10 + r() * 50);
    const pool = itemPoolFor(championId);
    const items = pool.map((id) => id);
    const runes = runeSetFor(championId);
    const magicPart = MAGES.has(championId) ? 0.78 : MARKSMEN.has(championId) ? 0.12 : 0.35;
    const magic = Math.round(damage * magicPart);
    const trueDmg = Math.round(damage * 0.06);
    const physical = Math.max(0, damage - magic - trueDmg);

    const p = {
      participantId: i + 1,
      teamId,
      puuid: e.puuid,
      riotIdGameName: e.gameName || '',
      riotIdTagline: e.tagLine || '',
      gameName: e.gameName || '',
      tagLine: e.tagLine || '',
      profileIcon: e.profileIconId || 29,
      championId,
      championName,
      win,
      kills, deaths, assists,
      totalDamageDealtToChampions: damage,
      physicalDamageDealtToChampions: physical,
      magicDamageDealtToChampions: magic,
      trueDamageDealtToChampions: trueDmg,
      totalDamageTaken: damageTaken,
      physicalDamageTaken: Math.round(damageTaken * 0.62),
      magicDamageTaken: Math.round(damageTaken * 0.32),
      trueDamageTaken: Math.round(damageTaken * 0.06),
      damageSelfMitigated: mitigated,
      totalHeal: heal,
      totalHealsOnTeammates: Math.round(heal * (supp ? 0.45 : 0.18)),
      totalDamageShieldedOnTeammates: Math.round(mitigated * (supp ? 0.22 : 0.1)),
      totalMinionsKilled: cs,
      neutralMinionsKilled: 0,
      goldEarned,
      visionScore,
      timeCCingOthers: timeCC,
      wardsPlaced: noVision ? 0 : Math.round(r() * 18),
      wardsKilled: noVision ? 0 : Math.round(r() * 8),
      damageDealtToObjectives: noVision ? 0 : Math.round(8000 + r() * 22000),
      damageDealtToTurrets: noVision ? 0 : Math.round(2000 + r() * 9000),
      doubleKills: Math.floor(r() * 3),
      tripleKills: r() < 0.2 ? 1 : 0,
      quadraKills: r() < 0.05 ? 1 : 0,
      pentaKills: 0,
      perks: Object.assign({}, runes),
    };
    for (let k = 0; k < 7; k++) p[`item${k}`] = items[k] || 0;
    if (noVision) {
      const pool = [...(arena ? ARENA_AUGMENTS : KIWI_AUGMENTS)];
      for (let k = 1; k <= 3; k++) p[`playerAugment${k}`] = pool.splice(Math.floor(r() * pool.length), 1)[0];
    }
    participants.push(p);
  }
  return {
    gameId,
    platformId: REGION,
    gameCreation: creation,
    gameDuration: duration,
    queueId,
    queueType: qm.type,
    gameMode: qm.mode,
    gameType: 'MATCHED_GAME',
    mapId: arena ? 30 : aram ? 12 : 11,
    teams: [
      { teamId: 100, win: team1Win },
      { teamId: 200, win: !team1Win },
    ],
    participants,
  };
}

function makeEncodedGame(meIndex, idx) {
  const gameId = 900000 + meIndex * 1000 + idx;
  const queueId = queueForGame(gameId);
  const arena = queueId >= 1700 && queueId < 1800;
  const creation = ANCHOR - Math.round(idx * SPACING) - (hash32(`t:${gameId}`) % 6) * 3600000;
  const need = arena ? 8 : 10;
  const others = [];
  for (let k = 0; k < PLAYERS.length; k++) if (k !== meIndex) others.push(k);
  const start = (idx * 3) % others.length;
  const order = [meIndex];
  for (let k = 0; k < others.length && order.length < need; k++) order.push(others[(start + k) % others.length]);
  const r = prng(hash32(`champ:${gameId}`));
  const entries = order.map((pi, slot) => {
    const P = PLAYERS[pi];
    let championId;
    if (slot === 0) championId = meIndex === 0 ? ME_CHAMP_SEQ[idx % ME_CHAMP_SEQ.length] : CHAMPS[Math.floor(r() * CHAMPS.length)].id;
    else championId = CHAMPS[Math.floor(r() * CHAMPS.length)].id;
    return { puuid: P.puuid, gameName: P.gameName, tagLine: P.tagLine, profileIconId: P.profileIconId, championId };
  });
  return buildRawGame({ gameId, queueId, creation, entries });
}

const EMPTY_PUUID_RE = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
function validPuuid(p) {
  return typeof p === 'string' && p.length > 10 && !EMPTY_PUUID_RE.test(p) && p !== 'EMPTY_PUUID';
}

function createMockBackend({ store, log = () => {}, dataDir }) {
  const emitter = new EventEmitter();
  const ddragon = new Ddragon(dataDir, log);

  const state = {
    lcu: {
      connected: true,
      phase: 'None',
      source: 'mock',
      summoner: {
        puuid: SELF.puuid,
        gameName: SELF.gameName,
        tagLine: SELF.tagLine,
        displayName: `${SELF.gameName}#${SELF.tagLine}`,
        riotId: `${SELF.gameName}#${SELF.tagLine}`,
        summonerId: null,
        profileIconId: SELF.profileIconId,
        summonerLevel: SELF.summonerLevel,
        region: REGION,
      },
      region: regionInfo(REGION),
      error: null,
    },
    region: regionInfo(REGION),
    mock: true,
  };

  const rawGameCache = new Map();
  const detailCache = new Map();
  const freshGames = []; // 演示中"刚刚打完"的对局（原始形态），会加入各参与者历史
  const freshIds = new Set();
  let freshSeq = 0;
  let lastOngoing = null;
  const synthesicPlayers = new Map();
  const reminded = new Set();

  // ── 数据生成 ──────────────────────────────────────────────────────
  function rawGameById(gameId) {
    const gid = Number(gameId);
    if (!gid) return null;
    if (rawGameCache.has(gid)) return rawGameCache.get(gid);
    const fresh = freshGames.find((g) => g.gameId === gid);
    if (fresh) { rawGameCache.set(gid, fresh); return fresh; }
    if (gid >= 900000 && gid < 950000) {
      const meIndex = Math.floor((gid - 900000) / 1000);
      const idx = (gid - 900000) % 1000;
      if (meIndex >= 0 && meIndex < PLAYERS.length && idx >= 0 && idx < GAMES_PER_PLAYER) {
        const raw = makeEncodedGame(meIndex, idx);
        rawGameCache.set(gid, raw);
        return raw;
      }
    }
    return null;
  }

  function detailOf(gameId) {
    const gid = Number(gameId);
    if (detailCache.has(gid)) return detailCache.get(gid);
    const raw = rawGameById(gid);
    if (!raw) return null;
    const d = normalizeMatch(raw, { source: 'mock' });
    if (d) detailCache.set(gid, d);
    return d;
  }

  function baseTimeline(detail) {
    const purchases = [];
    const dur = detail.gameDuration * 1000;
    for (const p of detail.participants) {
      const items = (p.items || []).filter((x) => x);
      items.forEach((itemId, i) => {
        purchases.push({ t: Math.round(((i + 0.6) / (items.length + 0.5)) * dur * 0.92), participantId: p.participantId, itemId });
      });
    }
    purchases.sort((a, b) => a.t - b.t);
    return { purchases, frames: Math.max(6, Math.round(detail.gameDuration / 60)) };
  }

  function gamesFor(puuid) {
    let meIndex = PLAYERS.findIndex((p) => p.puuid === puuid);
    const out = [];
    for (const fg of freshGames) {
      if ((fg.participants || []).some((p) => p.puuid === puuid)) {
        const d = detailOf(fg.gameId);
        if (d) out.push(d);
      }
    }
    if (meIndex >= 0) {
      for (let idx = 0; idx < GAMES_PER_PLAYER; idx++) {
        const d = detailOf(900000 + meIndex * 1000 + idx);
        if (d) out.push(d);
      }
    }
    out.sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
    return out;
  }

  function history(puuid, startIndex = 0, count = 20, opts = {}) {
    if (!puuid) return Promise.reject(Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' }));
    const all = gamesFor(puuid);
    const start = Number(startIndex) || 0;
    const n = Number(count) || 20;
    const games = all.slice(start, start + n);
    return Promise.resolve({ ok: true, games, rawCount: all.length, startIndex: start, count: n, source: 'mock', total: all.length });
  }

  function ranked(puuid) {
    if (!puuid) return Promise.reject(Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' }));
    const P = playerByPuuid(puuid);
    if (!P) {
      const sp = synthesicPlayers.get(puuid);
      if (sp && sp.rankedError) return Promise.resolve({ ok: false, error: sp.rankedError, solo: null, flex: null, source: 'mock' });
      return Promise.resolve({ ok: true, solo: rankObj({ tier: 'GOLD', division: 'III', lp: 35, wins: 21, losses: 24 }, 'RANKED_SOLO_5x5'), flex: null, source: 'mock' });
    }
    if (P.rankedError) return Promise.resolve({ ok: false, error: P.rankedError, solo: null, flex: null, source: 'mock' });
    return Promise.resolve({
      ok: true,
      solo: rankObj(P.solo, 'RANKED_SOLO_5x5'),
      flex: rankObj(P.flex, 'RANKED_FLEX_SR'),
      source: 'mock',
    });
  }

  function summonerOf(P) {
    return {
      puuid: P.puuid,
      gameName: P.gameName,
      tagLine: P.tagLine,
      riotId: `${P.gameName}#${P.tagLine}`,
      profileIconId: P.profileIconId || 29,
      summonerLevel: P.summonerLevel || 1,
      region: REGION,
    };
  }

  function summoners(puuids) {
    const out = {};
    for (const id of puuids || []) {
      if (!validPuuid(id)) continue;
      const P = playerByPuuid(id) || (synthesicPlayers.has(id) ? synthesicPlayers.get(id).player : null);
      if (P) out[id] = summonerOf(P);
    }
    return Promise.resolve(out);
  }

  function search(gameName, tagLine) {
    const gn = String(gameName || '').trim();
    const tl = String(tagLine || '').trim().replace(/^#/, '');
    if (!gn || !tl) return Promise.reject(Object.assign(new Error('请输入完整的 名字#Tag'), { code: 'BAD_ARG' }));
    const hit = PLAYERS.find((p) => p.gameName === gn && p.tagLine.toLowerCase() === tl.toLowerCase());
    if (hit) return Promise.resolve(summonerOf(hit));
    const puuid = `mock-search-${hash32(`${gn}#${tl}`).toString(16)}-4000-8000-000000000000`;
    if (!synthesicPlayers.has(puuid)) {
      const P = { puuid, gameName: gn, tagLine: tl, profileIconId: 29, summonerLevel: 50 };
      synthesicPlayers.set(puuid, { player: P });
    }
    return Promise.resolve(summonerOf(synthesicPlayers.get(puuid).player));
  }

  function matchDetail(gameId, opts = {}) {
    const d = detailOf(gameId);
    if (!d) return Promise.resolve(null);
    if (opts.timeline) {
      const out = Object.assign({}, d, { timeline: baseTimeline(d) });
      return Promise.resolve(out);
    }
    return Promise.resolve(d);
  }

  // ── 相遇归档 / 提醒 ────────────────────────────────────────────────
  function findManualWatched(watched, p) {
    const rid = store.normRiotId(p.riotId || `${p.gameName || ''}#${p.tagLine || ''}`);
    if (!rid) return null;
    for (const w of Object.values(watched)) {
      if (!String(w.puuid || '').startsWith('manual:')) continue;
      if (store.normRiotId(w.riotId) === rid) return w;
    }
    return null;
  }

  function archiveAndRemind(detail, myPuuid) {
    const watched = store.getWatched();
    const before = store.getEncounters();
    const mine = detail.participants.find((p) => p.puuid === myPuuid) || null;
    const arena = detail.queueType === 'CHERRY' || (detail.queueId >= 1700 && detail.queueId < 1800);
    const reminders = [];
    let count = 0;
    for (const p of detail.participants) {
      if (!validPuuid(p.puuid) || p.puuid === myPuuid) continue;
      const relation = arena || !mine ? 'unknown' : (p.teamId === mine.teamId ? 'teammate' : 'opponent');
      const prevList = (before[p.puuid] && before[p.puuid].encounters) || [];
      const prev = prevList.filter((e) => String(e.gameId) !== String(detail.gameId))
        .sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0))[0] || null;
      const hit = watched[p.puuid] || findManualWatched(watched, p);
      if (hit) {
        reminders.push({
          key: `${detail.gameId}:${p.puuid}`,
          puuid: p.puuid,
          context: 'postgame',
          gameId: detail.gameId,
          watched: hit,
          relation,
          currentChampion: p.championName || '',
          currentChampionId: p.championId,
          currentGame: {
            gameId: detail.gameId, gameCreation: detail.gameCreation, queueId: detail.queueId, queueLabel: detail.queueLabel,
            win: p.win, kills: p.kills, deaths: p.deaths, assists: p.assists, championName: p.championName,
          },
          lastEncounter: prev,
          encountersCount: prevList.filter((e) => String(e.gameId) !== String(detail.gameId)).length + 1,
        });
      }
      const up = store.upsertEncounter({
        puuid: p.puuid,
        riotId: p.riotId || p.gameName || '',
        gameName: p.gameName,
        tagLine: p.tagLine,
        profileIcon: p.profileIcon,
        region: REGION,
        gameId: detail.gameId,
        gameCreation: detail.gameCreation,
        queueId: detail.queueId,
        queueLabel: detail.queueLabel,
        win: p.win,
        relation,
        championId: p.championId,
        championName: p.championName,
        kills: p.kills, deaths: p.deaths, assists: p.assists,
        damage: p.damage,
        championOfMine: mine ? mine.championName : '',
      });
      if (up) count++;
      if (watched[p.puuid]) {
        try { store.updateWatched(p.puuid, { lastMetAt: detail.gameCreation || Date.now(), region: REGION }); } catch (_) {}
      }
    }
    emitter.emit('encounters-changed');
    return { reminders, count };
  }

  function checkReminders(players, meta = {}) {
    const watched = store.getWatched();
    const ctx = meta.context || 'ingame';
    const hits = [];
    for (const p of players || []) {
      if (!p || !p.puuid || p.puuid === SELF.puuid) continue;
      let w = watched[p.puuid] || null;
      if (!w && p.riotId) {
        const rid = store.normRiotId(p.riotId);
        w = Object.values(watched).find((x) => String(x.puuid).startsWith('manual:') && store.normRiotId(x.riotId) === rid
          && (!x.region || !p.region || x.region === p.region)) || null;
      }
      if (!w) continue;
      const key = `${ctx}:${meta.gameId || 0}:${w.puuid}`;
      if (reminded.has(key)) continue;
      reminded.add(key);
      const enc = store.getEncounters()[w.puuid];
      const last = enc && enc.encounters && enc.encounters[0] ? enc.encounters[0] : null;
      hits.push({
        key, puuid: w.puuid, context: ctx, gameId: meta.gameId || 0, watched: w, relation: meta.relation || 'unknown',
        currentChampion: p.championName || '', currentChampionId: p.championId || 0,
        lastEncounter: last, encountersCount: enc ? enc.encounters.length : 0,
      });
    }
    if (hits.length) emitter.emit('reminder', { hits, context: ctx, gameId: meta.gameId || 0 });
    return Promise.resolve(hits);
  }

  // ── 事件与演示触发 ────────────────────────────────────────────────
  function setPhase(phase) {
    const old = state.lcu.phase;
    if (old === phase) return;
    state.lcu.phase = phase;
    emitter.emit('state', getState());
    emitter.emit('phase', phase, old);
  }

  function buildOngoing({ queueId = 420, arena = false } = {}) {
    const gameId = 960000 + (++freshSeq);
    const champs = prng(hash32(`ongoing:${gameId}`));
    if (arena) {
      const all = [];
      for (let i = 0; i < 8; i++) {
        const P = PLAYERS[i];
        all.push({ puuid: P.puuid, championId: CHAMPS[Math.floor(champs() * CHAMPS.length)].id, summonerId: null });
      }
      return { ready: true, phase: 'InProgress', gameId, queueId: 1700, queueType: 'CHERRY', gameMode: 'CHERRY', queueLabel: queueLabel(1700, 'CHERRY'), arena: true, teams: { teamOne: [], teamTwo: [] }, all, waitingSince: Date.now() };
    }
    const qm = QUEUE_META[queueId] || QUEUE_META[420];
    const pick = (start) => {
      const out = [];
      for (let i = 0; i < 5; i++) {
        const P = PLAYERS[start + i];
        out.push({ puuid: P.puuid, championId: CHAMPS[Math.floor(champs() * CHAMPS.length)].id, summonerId: null });
      }
      return out;
    };
    return {
      ready: true, phase: 'InProgress', gameId, queueId, queueType: qm.type, gameMode: qm.mode,
      queueLabel: queueLabel(queueId, qm.type), arena: false,
      teams: { teamOne: pick(0), teamTwo: pick(5) }, all: [], waitingSince: Date.now(),
    };
  }

  function createFreshGame({ gameId, queueId = 420, roster = null, outcome = null }) {
    const gid = Number(gameId) || (950000 + (++freshSeq));
    if (freshIds.has(gid)) return detailOf(gid);
    const arena = queueId >= 1700 && queueId < 1800;
    const entries = [];
    if (roster && roster.length) {
      for (const item of roster) {
        const P = playerByPuuid(item.puuid) || { puuid: item.puuid, gameName: item.gameName || '玩家', tagLine: item.tagLine || '', profileIconId: 29 };
        entries.push({ puuid: P.puuid, gameName: P.gameName, tagLine: P.tagLine, profileIconId: P.profileIconId, championId: item.championId });
      }
    } else {
      const r = prng(hash32(`fresh:${gid}`));
      const need = arena ? 8 : 10;
      for (let i = 0; i < need; i++) {
        const P = PLAYERS[i];
        entries.push({
          puuid: P.puuid, gameName: P.gameName, tagLine: P.tagLine, profileIconId: P.profileIconId,
          championId: i === 0 ? ME_CHAMP_SEQ[0] : CHAMPS[Math.floor(r() * CHAMPS.length)].id,
        });
      }
    }
    const raw = buildRawGame({ gameId: gid, queueId, creation: Date.now(), entries, outcome });
    freshGames.unshift(raw);
    freshIds.add(gid);
    rawGameCache.set(gid, raw);
    return detailOf(gid);
  }

  function emitPostgame(detail, reason) {
    const me = detail.participants.find((p) => p.puuid === SELF.puuid) || detail.participants[0];
    const result = archiveAndRemind(detail, me.puuid);
    emitter.emit('postgame', {
      detail, myPuuid: SELF.puuid, reminders: result.reminders, newEncounters: result.count, reason: reason || 'mock',
      region: REGION,
    });
    return result;
  }

  function mockTrigger(type) {
    if (type === 'draft') {
      const o = buildOngoing({queueId:420});
      o.phase='ChampSelect'; o.teams.teamTwo=[];
      lastOngoing=o; setPhase(o.phase); emitter.emit('ongoing',o); return o;
    }
    if (type === 'postgame-hex') return emitPostgame(createFreshGame({queueId:2400}), 'mock-hex');
    if (type === 'ongoing') {
      const o = buildOngoing({ queueId: 420 });
      lastOngoing = o;
      reminded.clear();
      setPhase('InProgress');
      emitter.emit('ongoing', o);
      return o;
    }
    if (type === 'ongoing-arena') {
      const o = buildOngoing({ arena: true });
      lastOngoing = o;
      reminded.clear();
      setPhase('InProgress');
      emitter.emit('ongoing', o);
      return o;
    }
    if (type === 'end') {
      const prev = lastOngoing;
      setPhase('EndOfGame');
      emitter.emit('ongoing-clear');
      let detail;
      if (prev && prev.ready) {
        const roster = prev.arena ? prev.all : [...prev.teams.teamOne, ...prev.teams.teamTwo];
        detail = createFreshGame({ gameId: prev.gameId, queueId: prev.queueId, roster });
      } else {
        detail = createFreshGame({});
      }
      const res = emitPostgame(detail, prev ? 'mock-end' : 'mock-postgame');
      setTimeout(() => { try { setPhase('None'); } catch (_) {} }, 700);
      lastOngoing = null;
      return res;
    }
    if (type === 'postgame') {
      // 直接弹一局新的结算（不依赖是否进行过对局）
      const detail = createFreshGame({});
      return emitPostgame(detail, 'mock-trigger');
    }
    if (type === 'postgame-arena') {
      const detail = createFreshGame({ queueId: 1700 });
      return emitPostgame(detail, 'mock-trigger-arena');
    }
    if (type === 'reminder') {
      const watched = store.getWatched();
      const list = Object.values(watched);
      if (!list.length) return null;
      const w = list[0];
      const enc = store.getEncounters()[w.puuid];
      const hits = [{
        key: `manual:${Date.now()}:${w.puuid}`, puuid: w.puuid, context: 'postgame', gameId: 900000,
        watched: w, relation: 'teammate', currentChampion: '阿狸', currentChampionId: 103,
        lastEncounter: enc && enc.encounters && enc.encounters[0] ? enc.encounters[0] : null,
        encountersCount: enc ? enc.encounters.length : 1,
      }];
      emitter.emit('reminder', { hits, context: 'postgame', gameId: 900000 });
      return hits;
    }
    if (type === 'phase-champselect') { setPhase('ChampSelect'); return; }
    if (type === 'phase-lobby') { setPhase('Lobby'); return; }
    return null;
  }

  function getState() {
    return state;
  }

  async function start() {
    try { ddragon.loadMeta(); } catch (e) { log('mock ddragon init: ' + (e && e.message)); }
  }

  function ongoing() {
    if (!lastOngoing) return { ready: false, phase: state.lcu.phase || 'None' };
    return Object.assign({}, lastOngoing, { phase: state.lcu.phase || 'None' });
  }

  function nextGameId() {
    return lastOngoing && lastOngoing.gameId ? lastOngoing.gameId : (950000 + freshSeq + 1);
  }

  return {
    emitter,
    ddragon,
    start,
    stop: () => {},
    getState,
    refreshIdentity: async () => state,
    setManualCreds: async () => state,
    clearManual: async () => state,
    search, history, ranked, summoners, matchDetail,
    ongoing, checkReminders, clearTokens: () => {},
    pickPuuid: () => SELF.puuid,
    mockTrigger,
    nextGameId,
    handlePossibleEnd: (tracker, reason) => {
      const detail = createFreshGame({ gameId: nextGameId() });
      return Promise.resolve(emitPostgame(detail, reason));
    },
    getMatchDetail: (gameId, opts) => matchDetail(gameId, opts),
    archiveAndRemind,
    _players: PLAYERS,
  };
}

module.exports = { createMockBackend, PLAYERS, SELF };
