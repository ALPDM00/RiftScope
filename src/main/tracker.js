'use strict';

const { EventEmitter } = require('events');
const { normalizeMatch, queueLabel } = require('./normalize');

const EMPTY_PUUID_RE = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const POSTGAME_DELAYS = [0, 3000, 5000, 10000, 10000, 10000, 10000, 10000]; // 约 58s

function validPuuid(p) {
  return typeof p === 'string' && p.length > 10 && !EMPTY_PUUID_RE.test(p) && p !== 'EMPTY_PUUID';
}

function parseSession(session) {
  const gd = (session && session.gameData) || {};
  const queue = gd.queue || {};
  const queueId = Number(queue.id != null ? queue.id : (gd.queueId != null ? gd.queueId : 0)) || 0;
  const queueType = String(queue.type || gd.queueType || '').toUpperCase();
  const gameMode = String(queue.gameMode || gd.gameMode || '').toUpperCase();
  const selections = Array.isArray(gd.playerChampionSelections) ? gd.playerChampionSelections : [];
  const selMap = new Map();
  for (const s of selections) {
    if (s && validPuuid(s.puuid)) selMap.set(s.puuid, s);
  }
  const extract = (arr) => (Array.isArray(arr) ? arr : []).map((x) => {
    if (typeof x === 'string') {
      const sel = selMap.get(x);
      return { puuid: x, championId: sel ? Number(sel.championId || 0) : 0 };
    }
    if (x && typeof x === 'object') {
      const puuid = x.puuid || x.playerUuid || x.summonerPuuid || '';
      const sel = selMap.get(puuid);
      return {
        puuid,
        championId: Number(x.championId || (sel && sel.championId) || 0),
        summonerId: x.summonerId || null,
        teamId: x.teamId || null,
      };
    }
    return { puuid: '', championId: 0 };
  }).filter((p) => validPuuid(p.puuid));
  let teamOne = extract(gd.teamOne);
  let teamTwo = extract(gd.teamTwo);
  const arena = queueType === 'CHERRY' || (queueId >= 1700 && queueId < 1800);
  // 斗魂竞技场（及没有分队信息的队列）：按 playerChampionSelections 过滤真人归为全员列表
  let all = [];
  if (arena) {
    const seen = new Set();
    for (const s of selections) {
      if (!s || !validPuuid(s.puuid) || seen.has(s.puuid)) continue;
      seen.add(s.puuid);
      all.push({ puuid: s.puuid, championId: Number(s.championId || 0), summonerId: s.summonerId || null });
    }
    teamOne = [];
    teamTwo = [];
  } else if (!teamOne.length && !teamTwo.length && selections.length) {
    // 部分模式 gameData.teamOne 尚未填充，先用选择列表兜底
    const seen = new Set();
    for (const s of selections) {
      if (!s || !validPuuid(s.puuid) || seen.has(s.puuid)) continue;
      seen.add(s.puuid);
      all.push({ puuid: s.puuid, championId: Number(s.championId || 0), summonerId: s.summonerId || null });
    }
  }
  const gameId = gd.gameId || session.gameId || 0;
  const ready = arena ? all.length > 0 : (teamOne.length + teamTwo.length > 0 || all.length > 0);
  return {
    ready,
    gameId: Number(gameId) || 0,
    queueId,
    queueType,
    gameMode,
    queueLabel: queueLabel(queueId, queueType),
    arena,
    teams: { teamOne, teamTwo },
    all,
    selectionsCount: selections.length,
  };
}

class GameTracker extends EventEmitter {
  constructor({ lcu, sgp, store, log, mock }) {
    super();
    this.lcu = lcu;
    this.sgp = sgp;
    this.store = store;
    this.log = log || (() => {});
    this.mock = mock || null;
    this.phase = 'None';
    this.timer = null;
    this.ongoing = { ready: false, phase: 'None' };
    this.ongoingWaitStart = 0;
    this.trackedGameId = 0;
    this.reminded = new Set();
    this.settled = new Set();
    this.postgameBusy = false;
    this.draftVersion = 0;
    this._ensureSettled();
  }

  _ensureSettled() {
    try {
      const s = this.store.getSettings();
      const arr = Array.isArray(s.settledGameIds) ? s.settledGameIds : (s.lastSettledGameId ? [String(s.lastSettledGameId)] : []);
      this.settled = new Set(arr.slice(0, 80).map(String));
    } catch (_) {}
  }

  _markSettled(gameId) {
    this.settled.add(String(gameId));
    const arr = Array.from(this.settled).slice(-80);
    try { this.store.saveSettings({ settledGameIds: arr, lastSettledGameId: String(gameId) }); } catch (_) {}
  }

  start() {
    clearInterval(this.timer);
    this.lcu.on('phase', (p, old) => { this.handlePhase(p, old).catch((e) => this.log('phase: ' + e.message)); });
    this.lcu.on('champSelect', data => { this.refreshChampSelect(data).catch(() => {}); });
    this.lcu.on('disconnected', () => {
      this.stop();
      this.phase = 'None';
      this.ongoing = { ready: false, phase: 'None' };
      this.trackedGameId = 0;
      this.emit('ongoing-clear');
    });
    if (this.lcu.phase) this.handlePhase(this.lcu.phase, null).catch(() => {});
  }

  stop() { clearInterval(this.timer); this.timer = null; }

  async handlePhase(phase, old) {
    this.stop();
    this.phase = phase;
    ++this.draftVersion;
    if (phase === 'InProgress') {
      this.ongoing = { ready:false, phase, waitingSince:Date.now() };
      this.ongoingWaitStart = Date.now();
      this.ongoingTimeout = false;
      this.reminded.clear();
      const read = async () => {
        if (this.phase !== phase || !this.lcu.connected) return;
        await this.tickOngoing();
        if (this.phase === phase && !this.ongoing.ready && !this.ongoingTimeout)
          this.timer = setTimeout(read, 2000);
      };
      await read();
    } else if (phase === 'ChampSelect') {
      this.reminded.clear();
      this.ongoing = { ready:false, phase };
      await this.refreshChampSelect();
      if (this.phase === phase) this.timer = setInterval(() => {
        if (!this.lcu.wsReady || !this.ongoing.ready) this.refreshChampSelect().catch(()=>{});
      }, 3000);
    } else {
      const ends = ['PreEndOfGame','EndOfGame','WaitingForStats'];
      if (old === 'InProgress' || (!ends.includes(old) && ends.includes(phase))) {
        if (ends.includes(phase)) {
          this.handlePossibleEnd(phase).catch((e) => this.log('postgame: ' + e.message));
        } else if (old === 'InProgress' && phase !== 'InProgress' && phase !== 'Reconnect') {
          // 可能是直接回到大厅：若曾跟踪到 gameId，尝试结算
          if (this.trackedGameId) this.handlePossibleEnd('phase-left:' + phase).catch(() => {});
        }
      }
      if (phase !== 'Reconnect' && phase !== 'InProgress') {
        this.ongoing = { ready: false, phase };
        this.trackedGameId = 0;
        this.emit('ongoing-clear');
      }
    }
  }

  async tickOngoing(force=false) {
    if (this.phase !== 'InProgress') return;
    const waitMs = Date.now() - (this.ongoingWaitStart || Date.now());
    if (this.ongoing.ready && !force) return;
    if (waitMs > 90000) {
      if (!this.ongoingTimeout) {
        this.ongoingTimeout = true;
        this.emit('ongoing-timeout', { message: '读条超过 90 秒仍未拿到对局阵容，请稍后点击刷新' });
      }
      return;
    }
    let session = null;
    try { session = await this.lcu.safeGet('/lol-gameflow/v1/session'); } catch (_) {}
    if (!session) return;
    if (this.phase !== 'InProgress') return;
    const parsed = parseSession(session);
    const self = this.lcu.summoner?.puuid;
    const teams = parsed.teams;
    if (teams.teamTwo.some(p=>p.puuid===self)) [teams.teamOne,teams.teamTwo] = [teams.teamTwo,teams.teamOne];
    if (!parsed.arena && !teams.teamTwo.length && parsed.all.length && !teams.teamOne.length && waitMs >= 12000) {
      // Without side information, paginate the visible roster without guessing teams.
      parsed.unassigned = true;
    } else if (!parsed.arena && (!teams.teamOne.length || !teams.teamTwo.length ||
        (waitMs < 12000 && (teams.teamOne.length < 5 || teams.teamTwo.length < 5)))) parsed.ready = false;
    if (force && !parsed.ready && this.ongoing.ready) return;
    if (parsed.ready) {
      this.ongoing = Object.assign({}, parsed, { phase:'InProgress', waitingSince: this.ongoingWaitStart });
      if (parsed.gameId) this.trackedGameId = parsed.gameId;
      this.emit('ongoing', this.ongoing);
      // 已标记玩家（PUUID 维度）即时提醒；名字解析后的补充检查由渲染层调用 remindersFor
      const ids = parsed.arena ? parsed.all.map((p) => p.puuid) : [...parsed.teams.teamOne, ...parsed.teams.teamTwo].map((p) => p.puuid);
      this.remindersFor(ids.map((puuid) => ({ puuid })), { context: 'ingame', gameId: parsed.gameId, queueLabel: parsed.queueLabel });
    } else if (parsed.gameId) {
      this.trackedGameId = parsed.gameId;
      this.ongoing = { ready: false, phase: 'InProgress', gameId: parsed.gameId, waitingSince: this.ongoingWaitStart };
      this.emit('ongoing-pending', { gameId: parsed.gameId, elapsed: waitMs });
    }
  }

  async refreshChampSelect(snapshot) {
    if (this.mock || this.phase !== 'ChampSelect') return;
    const version = ++this.draftVersion;
    const session = snapshot?.myTeam ? snapshot : await this.lcu.safeGet('/lol-champ-select/v1/session');
    if (version !== this.draftVersion || this.phase !== 'ChampSelect' || !session?.myTeam) return;
    const myTeam = session.myTeam.map(p => ({
      puuid: validPuuid(p.puuid) ? p.puuid : null,
      championId: Number(p.championId || p.championPickIntent || 0), cellId:p.cellId
    }));
    const gameId = session.gameId || 0;
    if (!myTeam.length || (this.ongoing.ready && this.ongoing.gameId === gameId &&
        JSON.stringify(this.ongoing.teams.teamOne) === JSON.stringify(myTeam))) return;
    this.ongoing = { phase:'ChampSelect', ready:true, gameId, teams:{teamOne:myTeam,teamTwo:[]} };
    this.emit('ongoing', this.ongoing);
    const others = myTeam.filter(p=>p.puuid && p.puuid !== this.lcu.summoner?.puuid);
    this.remindersFor(others, { context:'champselect', gameId });
  }

  async resolveCandidateGameId() {
    if (this.trackedGameId) return this.trackedGameId;
    if (this.mock) return this.mock.nextGameId ? this.mock.nextGameId() : 0;
    // 1) 当前 gameflow session
    try {
      const s = await this.lcu.safeGet('/lol-gameflow/v1/session');
      const gid = s && s.gameData && s.gameData.gameId;
      if (gid) return Number(gid) || 0;
    } catch (_) {}
    const me = this.lcu.summoner && this.lcu.summoner.puuid;
    // 2) LCU 战绩列表首条
    if (me) {
      try {
        const list = await this.lcu.request('GET', `/lol-match-history/v1/products/lol/${encodeURIComponent(me)}/matches`);
        const games = (list && (list.games || list)) || [];
        const first = Array.isArray(games) ? games[0] : null;
        if (first && first.gameId) return Number(first.gameId) || 0;
      } catch (_) {}
      // 3) SGP 列表首条
      try {
        const h = await this.sgp.history(me, 0, 1);
        if (h.games && h.games[0]) return h.games[0].gameId;
      } catch (_) {}
    }
    return 0;
  }

  async handlePossibleEnd(reason) {
    if (this.mock) {
      return this.mock.handlePossibleEnd(this, reason);
    }
    if (this.postgameBusy) return;
    const gameId = await this.resolveCandidateGameId();
    if (this.postgameBusy) return;
    if (!gameId || this.settled.has(String(gameId))) return;
    this.postgameBusy = true;
    try {
      let detail = null;
      let lastErr = null;
      for (let i = 0; i < POSTGAME_DELAYS.length; i++) {
        if (POSTGAME_DELAYS[i]) await new Promise((r) => setTimeout(r, POSTGAME_DELAYS[i]));
        if (!this.lcu.connected && i > 2) break;
        try {
          detail = await this.getMatchDetail(gameId, { fromPostgame: true });
          if (detail && detail.participants && detail.participants.length >= 2) break;
          detail = null;
        } catch (e) { lastErr = e; detail = null; }
      }
      if (!detail) {
        this.emit('postgame-failed', { gameId, reason: lastErr ? lastErr.message : '战绩入库超时' });
        return;
      }
      const me = this.lcu.summoner && this.lcu.summoner.puuid;
      const result = this.archiveAndRemind(detail, me);
      this._markSettled(gameId);
      this.emit('postgame', { detail, myPuuid: me, reminders: result.reminders, newEncounters: result.count, reason });
    } finally {
      this.postgameBusy = false;
    }
  }

  // 获取单场详情：LCU 优先 → SGP SUMMARY → SGP 列表首 20 条里找
  async getMatchDetail(gameId, opts = {}) {
    if (this.mock) return this.mock.getMatchDetail(gameId, opts);
    const gid = Number(gameId) || gameId;
    let detail = null;
    let source = '';
    if (!opts.skipLcu) {
      try {
        const raw = await this.lcu.request('GET', `/lol-match-history/v1/games/${gid}`);
        const g = normalizeMatch(raw, { source: 'lcu' });
        if (g && g.participants.length >= 2) { detail = g; source = 'lcu'; }
      } catch (_) {}
    }
    if (!detail) {
      try {
        const g = await this.sgp.matchSummary(gid);
        if (g && g.participants.length >= 2) { detail = g; source = 'sgp'; }
      } catch (_) {}
    }
    if (!detail && this.lcu.summoner && this.lcu.summoner.puuid) {
      try {
        const h = await this.sgp.history(this.lcu.summoner.puuid, 0, 20);
        const g = h.games.find((x) => String(x.gameId) === String(gid));
        if (g && g.participants.length >= 2) { detail = g; source = 'sgp-list'; }
      } catch (_) {}
    }
    if (!detail) return null;
    detail.source = detail.source || source;
    return detail;
  }

  // 归档 9 名其他玩家并生成重逢提醒
  archiveAndRemind(detail, myPuuid) {
    const encStore = this.store;
    const watched = encStore.getWatched();
    const encounters = encStore.getEncounters({persistCleanup:false});
    let watchedChanged = false;
    const mine = detail.participants.find((p) => p.puuid === myPuuid) || null;
    const arena = detail.queueType === 'CHERRY' || (detail.queueId >= 1700 && detail.queueId < 1800);
    const reminders = [];
    let count = 0;
    for (const p of detail.participants) {
      if (!validPuuid(p.puuid) || p.puuid === myPuuid) continue;
      const relation = arena || !mine ? 'unknown' : (p.teamId === mine.teamId ? 'teammate' : 'opponent');
      // 提醒需在此次相遇写入前取“上一次相遇”
      const prevEncounters = encounters[p.puuid]?.encounters || [];
      const prev = prevEncounters.filter((e) => String(e.gameId) !== String(detail.gameId)).sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0))[0] || null;
      const hit = watched[p.puuid] || this._findManualWatched(watched, p, encStore);
      if (hit) {
        const key = `${detail.gameId}:${p.puuid}`;
        if (!this.reminded.has(key)) {
          this.reminded.add(key);
          reminders.push({
            key, puuid: p.puuid, context: 'postgame', gameId: detail.gameId,
            watched: hit,
            relation,
            currentChampion: p.championName || '',
            currentChampionId: p.championId,
            currentGame: { gameId: detail.gameId, gameCreation: detail.gameCreation, queueId: detail.queueId, queueLabel: detail.queueLabel, win: p.win, kills: p.kills, deaths: p.deaths, assists: p.assists, championName: p.championName },
            lastEncounter: prev,
            encountersCount: prevEncounters.filter((e) => String(e.gameId) !== String(detail.gameId)).length + 1,
          });
        }
      }
      const up = encStore.mergeEncounter(encounters, {
        puuid: p.puuid,
        riotId: p.riotId || p.gameName || '',
        gameName: p.gameName,
        tagLine: p.tagLine,
        profileIcon: p.profileIcon,
        region: (this.lcu.region || ''),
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
        watched[p.puuid].lastMetAt = detail.gameCreation || Date.now();
        watched[p.puuid].region = p.region || watched[p.puuid].region || this.lcu.region;
        watchedChanged = true;
      }
    }
    if (count) encStore.saveEncounters(encounters);
    if (watchedChanged) {
      try { encStore.saveWatched(watched); } catch (e) { this.log('标记更新时间保存失败',e.code); }
    }
    this.emit('encounters-changed');
    return { reminders, count };
  }

  _findManualWatched(watched, p, store) {
    // 手写录入兜底：按规范化 riotId（+大区）匹配
    const rid = store.normRiotId(p.riotId || ((p.gameName || '') + '#' + (p.tagLine || '')));
    if (!rid || rid === '#') return null;
    for (const w of Object.values(watched)) {
      if (!String(w.puuid).startsWith('manual:')) continue;
      if (store.normRiotId(w.riotId) === rid) return w;
    }
    return null;
  }

  // 渲染层解析出昵称后调用：传入 [{puuid, riotId, championId, championName}]，返回本次命中的提醒
  remindersFor(players, meta = {}) {
    const watched = this.store.getWatched();
    let encounters;
    const memo = this.store;
    const hits = [];
    for (const p of players || []) {
      if (!p || !p.puuid) continue;
      let hit = watched[p.puuid] || null;
      if (!hit && p.riotId) {
        const rid = memo.normRiotId(p.riotId);
        hit = Object.values(watched).find((w) => memo.normRiotId(w.riotId) === rid && (!w.region || !p.region || w.region === p.region)) || null;
      }
      if (!hit) continue;
      if (hit.puuid === (this.lcu.summoner && this.lcu.summoner.puuid)) continue;
      const key = `${meta.context || 'ingame'}:${meta.gameId || 0}:${hit.puuid}`;
      if (this.reminded.has(key) || this.reminded.has(`${meta.gameId || 0}:${hit.puuid}`)) continue;
      this.reminded.add(key);
      encounters ??= this.store.getEncounters();
      const enc = encounters[hit.puuid];
      const last = enc && enc.encounters && enc.encounters[0] ? enc.encounters[0] : null;
      hits.push({
        key, puuid: hit.puuid, context: meta.context || 'ingame', gameId: meta.gameId || 0,
        watched: hit, relation: meta.relation || 'unknown',
        currentChampion: p.championName || '', currentChampionId: p.championId || 0,
        lastEncounter: last, encountersCount: enc ? enc.encounters.length : 0,
      });
    }
    if (hits.length) this.emit('reminder', { hits, context: meta.context || 'ingame', gameId: meta.gameId || 0 });
    return hits;
  }
}

module.exports = { GameTracker, parseSession, validPuuid };
