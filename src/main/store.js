'use strict';

const fs = require('fs');
const path = require('path');

// 零依赖 JSON 本地存储：所有写入走 临时文件 + rename 原子替换。
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function writeJson(file, data) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const body = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, body, 'utf8');
  fs.renameSync(tmp, file);
}

function createStore(dataDir) {
  ensureDir(dataDir);
  const f = (name) => path.join(dataDir, name);

  const DEFAULTS = {
    settings: {
      score: null, // 由渲染层 config.js 的 SCORE 缺省填充
      history: [], // 搜索历史 [{gameName, tagLine, puuid, region, at}]
      lastSettledGameId: null,
      lastPlayer: null,
      reportAlias: false,
      startMaximized: true,
      memorySaver: true,
    },
  };

  function getSettings() {
    const s = readJson(f('settings.json'), {});
    return Object.assign({}, DEFAULTS.settings, s || {});
  }
  function saveSettings(patch) {
    const cur = getSettings();
    const next = Object.assign({}, cur, patch || {});
    if (JSON.stringify(cur) !== JSON.stringify(next)) writeJson(f('settings.json'), next);
    return next;
  }

  // watched.json: { "<puuid>": { puuid, riotId, gameName, tagLine, region, note, addedAt, lastMetAt, source } }
  function getWatched() {
    const d = readJson(f('watched.json'), {});
    return d && typeof d === 'object' ? d : {};
  }
  function saveWatched(d) {
    writeJson(f('watched.json'), d);
  }
  // 规范化 riotId 键：小写 + 去空格，用于手写录入兜底匹配
  function normRiotId(riotId) {
    return String(riotId || '').toLowerCase().replace(/\s+/g, '');
  }
  function normalizeTags(tags) {
    return [...new Set((Array.isArray(tags) ? tags : []).map(x=>String(x).trim().slice(0,16)).filter(Boolean))].slice(0,12);
  }
  function addWatched(entry) {
    const d = getWatched();
    const puuid = entry.puuid || `manual:${normRiotId(entry.riotId)}`;
    const prev = d[puuid] || {};
    const riotId = entry.riotId || [entry.gameName, entry.tagLine].filter(Boolean).join('#') || prev.riotId || '';
    const next = {
      puuid,
      riotId,
      gameName: entry.gameName || prev.gameName || (riotId.split('#')[0] || ''),
      tagLine: entry.tagLine || prev.tagLine || (riotId.split('#')[1] || ''),
      region: entry.region || prev.region || '',
      tags: normalizeTags(entry.tags ?? prev.tags),
      note: entry.note != null ? String(entry.note) : (prev.note || ''),
      source: entry.source || prev.source || 'manual',
      addedAt: prev.addedAt || Date.now(),
      lastMetAt: entry.lastMetAt || prev.lastMetAt || null,
    };
    d[puuid] = next;
    saveWatched(d);
    return next;
  }
  function updateWatched(puuid, patch) {
    const d = getWatched();
    if (!d[puuid]) return null;
    const tags = normalizeTags(patch?.tags ?? d[puuid].tags);
    d[puuid] = Object.assign({}, d[puuid], patch || {}, {tags});
    if (d[puuid].note != null) d[puuid].note = String(d[puuid].note);
    saveWatched(d);
    return d[puuid];
  }
  function removeWatched(puuid) {
    const d = getWatched();
    const existed = !!d[puuid];
    delete d[puuid];
    saveWatched(d);
    // 同步清理 encounters 中的 watched 标记（记录本身保留为相遇）
    return existed;
  }
  function setWatchedMeta(puuid, patch) {
    const d = getWatched();
    if (!d[puuid]) return null;
    const tags = normalizeTags(patch?.tags ?? d[puuid].tags);
    d[puuid] = Object.assign({}, d[puuid], patch || {}, {tags});
    saveWatched(d);
    return d[puuid];
  }

  // encounters.json: { "<puuid>": { puuid, riotId, gameName, tagLine, region, firstMetAt, lastMetAt, encounters: [...] } }
  function getEncounters({persistCleanup=true}={}) {
    const d = readJson(f('encounters.json'), {});
    if (!d || typeof d !== 'object') return {};
    const cutoff = Date.now() - 14 * 86400000;
    let dirty = false;
    for (const [key, player] of Object.entries(d)) {
      const seen = new Set();
      const rows = player.encounters || [];
      const kept = rows.filter(row => {
        const id = String(row.gameId);
        if ((row.gameCreation || player.lastMetAt || 0) < cutoff || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).sort((a,b) => b.gameCreation - a.gameCreation);
      if (!kept.length) { delete d[key]; dirty = true; continue; }
      if (kept.length !== rows.length) dirty = true;
      player.encounters = kept;
      player.firstMetAt = kept.at(-1).gameCreation || player.firstMetAt;
      player.lastMetAt = kept[0].gameCreation || player.lastMetAt;
    }
    if (dirty && persistCleanup) saveEncounters(d);
    return d;
  }
  function saveEncounters(d) {
    writeJson(f('encounters.json'), d);
  }

  // 同一场对局先在内存中合并，按 gameId + puuid 去重。
  function mergeEncounter(d, entry) {
    const puuid = entry.puuid;
    if (!puuid) return null;
    const cur = d[puuid] || {
      puuid,
      riotId: entry.riotId || '',
      gameName: entry.gameName || '',
      tagLine: entry.tagLine || '',
      region: entry.region || '',
      firstMetAt: entry.gameCreation || Date.now(),
      lastMetAt: entry.gameCreation || Date.now(),
      encounters: [],
    };
    cur.riotId = entry.riotId || cur.riotId;
    cur.gameName = entry.gameName || cur.gameName;
    cur.tagLine = entry.tagLine || cur.tagLine;
    cur.region = entry.region || cur.region;
    const exists = cur.encounters.some((e) => String(e.gameId) === String(entry.gameId));
    if (!exists) {
      cur.encounters.push({
        gameId: entry.gameId,
        gameCreation: entry.gameCreation || Date.now(),
        queueId: entry.queueId || null,
        queueLabel: entry.queueLabel || '',
        win: entry.win,
        relation: entry.relation || 'unknown', // teammate | opponent | unknown
        championId: entry.championId || 0,
        championName: entry.championName || '',
        kills: entry.kills || 0,
        deaths: entry.deaths || 0,
        assists: entry.assists || 0,
        damage: entry.damage || 0,
        championOfMine: entry.championOfMine || '',
      });
      cur.encounters.sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
      cur.lastMetAt = Math.max(cur.lastMetAt || 0, entry.gameCreation || 0) || entry.gameCreation || cur.lastMetAt;
      cur.firstMetAt = Math.min(cur.firstMetAt || entry.gameCreation || 0, entry.gameCreation || 0) || cur.firstMetAt;
    }
    d[puuid] = cur;
    return cur;
  }

  function upsertEncounter(entry) {
    const d = getEncounters({persistCleanup:false});
    const cur = mergeEncounter(d, entry);
    if (cur) saveEncounters(d);
    return cur;
  }

  function encountersList(friends) {
    const enc = getEncounters();
    const watched = getWatched();
    const arr = Object.values(enc).filter(e=>e.encounters.length >= 2).map((e) => {
      const es = e.encounters || [];
      const tm = es.filter((x) => x.relation === 'teammate').length;
      const op = es.filter((x) => x.relation === 'opponent').length;
      const w = watched[e.puuid] || null;
      return {
        puuid: e.puuid,
        riotId: (w && w.riotId) || e.riotId,
        gameName: (w && w.gameName) || e.gameName,
        tagLine: (w && w.tagLine) || e.tagLine,
        region: (w && w.region) || e.region,
        note: w ? w.note : '',
        watched: !!w,
        friend: !!friends && Object.hasOwn(friends,e.puuid),
        lastChampionId: es[0].championId,
        count: es.length,
        asTeammate: tm,
        asOpponent: op,
        other: es.length - tm - op,
        lastMetAt: e.lastMetAt,
        firstMetAt: e.firstMetAt,
        lastChampion: es[0] ? es[0].championName : '',
        recent: es.slice(0, 3),
      };
    });
    arr.sort((a, b) => b.count - a.count || (b.lastMetAt || 0) - (a.lastMetAt || 0));
    return arr;
  }

  function seedWatchedFromEncounter(def) {
    // 标记玩家时，从已有相遇记录回填 lastMetAt
    const e = getEncounters()[def.puuid];
    return addWatched(Object.assign({}, def, { lastMetAt: e ? e.lastMetAt : def.lastMetAt }));
  }

  return {
    dataDir,
    path: f,
    getSettings,
    saveSettings,
    getWatched,
    saveWatched,
    addWatched,
    updateWatched,
    removeWatched,
    setWatchedMeta,
    normRiotId,
    encountersList,
    getEncounters,
    saveEncounters,
    mergeEncounter,
    upsertEncounter,
    seedWatchedFromEncounter,
    readJson,
    writeJson,
  };
}

module.exports = { createStore, readJson, writeJson, ensureDir };
