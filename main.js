'use strict';

const { app, Tray, Menu, BrowserWindow, ipcMain, protocol, net, dialog, screen, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { EventEmitter } = require('events');

const { createStore, ensureDir, readJson, writeJson } = require('./src/main/store');

const ROOT = __dirname;
const portable = path.resolve(ROOT) === path.resolve(process.resourcesPath, 'app');
const smoke = process.env.RIFTSCOPE_SMOKE === '1' && fs.existsSync(path.join(ROOT,'test','mock.js'));
if (smoke) app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'rift-test-')));
// Keep the previous portable profile when the display name changes.
if (portable && !smoke) {
  const profileDir = path.join(app.getPath('appData'), 'RiftScope');
  ensureDir(profileDir);
  app.setPath('userData', profileDir);
  app.setPath('sessionData', profileDir);
}
const DATA_DIR = path.join(portable ? app.getPath('userData') : ROOT, 'data');
const WEB_DIR = path.join(ROOT, 'ui');
const MOCK = fs.existsSync(path.join(ROOT,'test','mock.js')) && (smoke || process.env.RIFTSCOPE_MOCK === '1');

protocol.registerSchemesAsPrivileged([
  { scheme: 'rift', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const ownsProfile = app.requestSingleInstanceLock();
if (!ownsProfile) { app.quit(); return; }
// 冷启动只预读窗口和渲染设置。首启备份、资源复制与客户端连接等动画窗口销毁后再做。
async function prepareData() {
  if (portable && !smoke) {
    const archive = path.join(DATA_DIR, 'backups', 'before-1.1.0');
    if (!fs.existsSync(path.join(archive, 'complete.json'))) {
      const files = ['settings.json', 'watched.json', 'encounters.json'].filter(name => fs.existsSync(path.join(DATA_DIR,name)));
      if (files.length) {
        ensureDir(archive);
        for (const name of files) {
          const file = path.join(DATA_DIR,name);
          const target = path.join(archive,name);
          if (!fs.existsSync(target)) fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
          if (!fs.readFileSync(file).equals(fs.readFileSync(target))) throw Error('个人数据备份不一致，已停止启动');
          JSON.parse(fs.readFileSync(file,'utf8'));
        }
        writeJson(path.join(archive,'complete.json'),{files});
      }
    }
  }
  if (portable && !fs.existsSync(path.join(DATA_DIR, 'ddragon', 'meta.json'))) {
    const seed = path.join(ROOT, 'seed');
    const dest = path.join(DATA_DIR, 'ddragon');
    await fs.promises.cp(seed, dest, { recursive:true, force:false, filter:src=>src!==path.join(seed,'meta.json') });
    // 资源复制完成才写入就绪标记，意外退出后下次可继续。
    await fs.promises.copyFile(path.join(seed,'meta.json'), path.join(dest,'meta.json'));
  }
}
const store = createStore(DATA_DIR);
// Electron 需要在 ready 之前选择渲染方式，运行中切换留到下次启动。
const startupSettings = store.getSettings();
if (startupSettings.memorySaver !== false) app.disableHardwareAcceleration();

function log(...args) {
  // 只写非敏感调试信息
  try {
    const line = `[${new Date().toISOString()}] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`;
    ensureDir(path.join(DATA_DIR, 'logs'));
    fs.appendFileSync(path.join(DATA_DIR, 'logs', 'app.log'), line);
  } catch (_) {}
  if (process.env.RIFTSCOPE_DEBUG) console.log(...args);
}

let mainWin = null;
let backend = null;
let popupSeq = 0;
const popups = new Map(); // id -> { win, kind, payload }
const popupDedupe = new Map(); // key -> id

// ---------------------------------------------------------------------------
// 真实后端（LCU + SGP + 追踪）
// ---------------------------------------------------------------------------
function createRealBackend() {
  const { Discovery } = require('./src/main/discovery');
  const { LcuClient } = require('./src/main/lcu');
  const { SgpClient } = require('./src/main/sgp');
  const { Ddragon } = require('./src/main/ddragon');
  const { GameTracker } = require('./src/main/tracker');
  const { normalizeSummoner, normalizeHistory, normalizeLcuRanked } = require('./src/main/normalize');
  const { regionInfo } = require('./src/main/regions');
  const emitter = new EventEmitter();
  const discovery = new Discovery(log);
  const lcu = new LcuClient({ discovery, logger: log });
  lcu.isBackground = () => sleeping || !mainWin || mainWin.isMinimized() || !mainWin.isVisible();
  const sgp = new SgpClient({ lcu, logger: log });
  const ddragon = new Ddragon(DATA_DIR, log);
  const { Resources } = require('./src/main/resources');
  const resources = new Resources(ddragon, urlFetch, meta=>{
    sendToMain('ddragon:updated',meta);
    for(const popup of popups.values()) if (!popup.win.isDestroyed()) popup.win.webContents.send('ddragon:updated',meta);
  }, store.getSettings().autoResources!==false);
  function urlFetch(url,opts) { return net.fetch(url,opts); }
  resources.lcu=lcu;
  let resourceTimer, cleanupTimer;
  let initialCheck;
  let deferredCheck = false;
  let pendingCheck = false;
  function checkResources() {
    if (quitting) return;
    deferredCheck = lcu.isBackground();
    if (deferredCheck || pendingCheck) return;
    if (resources.active) {
      pendingCheck = true;
      resources.active.then(() => { pendingCheck = false; checkResources(); });
    } else resources.run('auto');
  }
  lcu.on('connected',()=>{
    clearTimeout(initialCheck);
    checkResources();
  });
  const tracker = new GameTracker({ lcu, sgp, store, log });
  class LimitedMap extends Map {
    constructor(limit) { super(); this.limit = limit; }
    set(key, value) {
      this.delete(key);
      super.set(key, value);
      if (this.size > this.limit) this.delete(this.keys().next().value);
      return this;
    }
  }
  const historyCache = new LimitedMap(48);
  const rankedCache = new LimitedMap(160);
  const summonerCache = new LimitedMap(320);
  const detailCache = new Map();

  function state() {
    const st = lcu.status();
    return {
      lcu: st,
      region: st.region || (st.summoner && st.summoner.region ? regionInfo(st.summoner.region) : null),
      mock: false,
    };
  }

  lcu.on('status', () => emitter.emit('state', state()));
  lcu.on('connected', () => { sgp.clearTokens(); emitter.emit('state', state()); });
  lcu.on('disconnected', () => { sgp.clearTokens(); historyCache.clear(); rankedCache.clear(); summonerCache.clear(); detailCache.clear(); emitter.emit('state', state()); });
  lcu.on('phase', (p, old) => emitter.emit('phase', p, old));
  tracker.on('ongoing', (o) => emitter.emit('ongoing', o));
  tracker.on('ongoing-pending', (o) => emitter.emit('ongoing-pending', o));
  tracker.on('ongoing-timeout', (o) => emitter.emit('ongoing-timeout', o));
  tracker.on('ongoing-clear', () => emitter.emit('ongoing-clear'));
  tracker.on('reminder', (o) => emitter.emit('reminder', o));
  tracker.on('postgame', o => {
    historyCache.clear();
    rankedCache.clear();
    emitter.emit('postgame', o);
  });
  tracker.on('postgame-failed', (o) => emitter.emit('postgame-failed', o));
  tracker.on('encounters-changed', () => emitter.emit('encounters-changed'));

  async function history(puuid, startIndex = 0, count = 20, opts = {}) {
    if (!puuid) throw Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' });
    const key = `${puuid}:${startIndex}:${count}`;
    const hit = historyCache.get(key);
    if (!opts.force && hit && Date.now() - hit.at < 60000) return hit.value;
    try {
      const r = await sgp.history(puuid, startIndex, count);
      const value = { ok: true, games: r.games, rawCount: r.rawCount, startIndex, count, source: 'sgp' };
      historyCache.set(key, { at: Date.now(), value });
      return value;
    } catch (e) {
      if (!opts.noFallback && startIndex === 0 && lcu.connected) {
        try {
          const raw = await lcu.request('GET', `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches`);
          const games = normalizeHistory(raw, puuid, { source: 'lcu', platformId: lcu.region });
          const value = { ok: true, games: games.slice(0, count), rawCount: games.length, startIndex: 0, count, source: 'lcu', fallback: true, warning: 'SGP 不可用，已回退客户端最近 20 场（可能不完整）' };
          historyCache.set(key, { at: Date.now(), value });
          return value;
        } catch (_) {}
      }
      throw e;
    }
  }

  async function ranked(puuid, opts = {}) {
    if (!puuid) throw Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' });
    const hit = rankedCache.get(puuid);
    if (!opts.force && hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.value;
    try {
      const r = await sgp.ranked(puuid);
      const value = Object.assign({ source: 'sgp' }, r);
      rankedCache.set(puuid, { at: Date.now(), value });
      return value;
    } catch (e) {
      // 本人可回退 LCU 当前段位
      const me = lcu.summoner && lcu.summoner.puuid;
      if (puuid === me && lcu.connected) {
        try {
          const raw = await lcu.request('GET', '/lol-ranked/v1/current-ranked-stats');
          const r = normalizeLcuRanked(raw);
          const value = Object.assign({ source: 'lcu', fallback: true, warning: 'SGP 段位不可用，已回退客户端数据' }, r);
          rankedCache.set(puuid, { at: Date.now(), value });
          return value;
        } catch (_) {}
      }
      throw e;
    }
  }

  async function summoners(puuids) {
    const ids = Array.from(new Set((puuids || []).filter(Boolean)));
    const out = {};
    const missing = [];
    const now = Date.now();
    for (const id of ids) {
      const hit = summonerCache.get(id);
      if (hit && now - hit.at < 30 * 60 * 1000) out[id] = hit.value;
      else missing.push(id);
    }
    if (missing.length) {
      const got = await sgp.summoners(missing);
      for (const id of missing) {
        let s = got[id];
        if (!s) continue;
        // 国服 SGP 批量接口只给头像/等级/summonerId，name 恒为空（实测 2026-12-24）；
        // 用 summonerId 走 LCU 补 Riot ID（跨区查不到时保持空，界面显示"未知玩家"）
        if (!s.gameName && s.summonerId && lcu.connected) {
          try {
            const d = await lcu.request('GET', `/lol-summoner/v1/summoners/${s.summonerId}`);
            const n = normalizeSummoner(Array.isArray(d) ? d[0] : d, lcu.region);
            if (n && n.gameName) {
              s = Object.assign({}, s, {
                gameName: n.gameName,
                tagLine: n.tagLine,
                riotId: n.riotId,
                profileIconId: s.profileIconId || n.profileIconId,
                summonerLevel: s.summonerLevel || n.summonerLevel,
              });
            }
          } catch (_) {}
        }
        out[id] = s;
        summonerCache.set(id, { at: now, value: s });
      }
    }
    return out;
  }

  async function matchDetail(gameId) {
    const key = String(gameId);
    if (detailCache.has(key)) return detailCache.get(key);
    const d = await tracker.getMatchDetail(gameId);
    if (d) {
      detailCache.set(key, d);
      if (detailCache.size > 120) detailCache.delete(detailCache.keys().next().value);
    }
    return d;
  }

  async function search(gameName, tagLine) {
    if (!lcu.connected) throw Object.assign(new Error('请先登录并打开英雄联盟客户端'), { code: 'NEED_LCU' });
    const gn = String(gameName || '').trim();
    const tl = String(tagLine || '').trim().replace(/^#/, '');
    if (!gn || !tl) throw Object.assign(new Error('请输入完整的 名字#Tag'), { code: 'BAD_ARG' });
    let resp;
    try {
      resp = await lcu.request('GET', `/lol-summoner/v1/summoners-by-name-tags?gameName=${encodeURIComponent(gn)}&tagLine=${encodeURIComponent(tl)}`);
    } catch (e) {
      if (e.statusCode === 404) throw Object.assign(new Error('未找到该玩家（国服需完整「名字#Tag」，且仅限当前登录大区）'), { code: 'NOT_FOUND' });
      throw e;
    }
    const s = Array.isArray(resp) ? resp[0] : resp;
    const n = normalizeSummoner(s, lcu.region);
    if (!n || !n.puuid) throw Object.assign(new Error('未找到该玩家（国服需完整「名字#Tag」，且仅限当前登录大区）'), { code: 'NOT_FOUND' });
    return n;
  }

  return {
    emitter,
    ddragon, resources,
    start: async () => {
      if (!ddragon.meta) ddragon.loadMeta();
      initialCheck=setTimeout(checkResources,5000);
      cleanupTimer=setInterval(()=>{
        if(!lcu.isBackground() && resources.cleanup()) resources.notify(ddragon.getMeta());
      },3600000);
      resourceTimer=setInterval(checkResources,12*3600000);
      lcu.start();
      tracker.start();
    },
    stop: () => { clearTimeout(initialCheck);clearInterval(resourceTimer);clearInterval(cleanupTimer);tracker.stop(); lcu.stop(); },
    foreground() {
      if (deferredCheck) checkResources();
      if (!lcu.connected) lcu.tick();
    },
    releaseViewCaches() {
      historyCache.clear();
      detailCache.clear();
      summonerCache.clear();
      rankedCache.clear();
    },
    getState: state,
    async reportFriends() {
      const rows = await lcu.request('GET', '/lol-chat/v1/friends');
      if (!Array.isArray(rows)) return null;
      return Object.fromEntries(rows.filter(row=>row?.puuid).map(row => [row.puuid, row.gameName || row.name || '']));
    },
    refreshIdentity: async () => { await lcu.refreshIdentity(); emitter.emit('state', state()); return state(); },
    setManualCreds: async (port, token) => { await lcu.setManualCreds(port, token); return state(); },
    clearManual: async () => { await lcu.clearManual(); return state(); },
    search, history, ranked, summoners, matchDetail,
    async restartUx() {
      if (!lcu.connected) throw new Error('未连接到英雄联盟客户端');
      await lcu.request('POST','/riotclient/kill-and-restart-ux');
    },
    ongoing: async refresh => {
      if (refresh) {
        if (tracker.phase === 'ChampSelect') await tracker.refreshChampSelect();
        if (tracker.phase === 'InProgress') {
          tracker.ongoingWaitStart = Date.now();
          tracker.ongoingTimeout = false;
          await tracker.tickOngoing(true);
        }
      }
      return Object.assign({phase:lcu.phase || 'None'},tracker.ongoing);
    },
    checkReminders: (players, meta) => tracker.remindersFor(players, meta),
    clearTokens: () => sgp.clearTokens(),
    pickPuuid: () => lcu.summoner && lcu.summoner.puuid,
  };
}

// ---------------------------------------------------------------------------
// IPC 信封
// ---------------------------------------------------------------------------
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      await dataReady;
      const data = await fn(payload || {}, event);
      return { ok: true, data };
    } catch (e) {
      return { ok: false, error: { code: (e && e.code) || 'ERR', message: (e && e.message) || String(e) } };
    }
  });
}

function sendToMain(channel, payload) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
}

function safeName(s) {
  return String(s || 'RIFTSCOPE 观峡').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);
}

// ---------------------------------------------------------------------------
// 窗口
// ---------------------------------------------------------------------------
let quitting = false;
let tray, sleepTimer, snapshot, pendingNav, paused = false, sleeping = false, ready = false;
let sleepEpoch = 0;
let lastBounds, wasMaximized = false;
function trayStatus(status) {
  if (tray && !tray.isDestroyed()) tray.setToolTip('观峡  /  ' + status + '  ·  双击打开');
}
function wake(nav) {
  if (quitting) return;
  trayStatus('运行中');
  clearTimeout(sleepTimer);
  sleepEpoch++;
  sleeping = false;
  if (nav) pendingNav = nav;
  const existing = mainWin;
  const win = ensureMainWindow();
  if (existing && !startupWindow) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  if (ready && pendingNav) {
    sendToMain('app:navigate', pendingNav);
    pendingNav = null;
  }
}
function armSleep(delay=12000, attempt=0) {
  clearTimeout(sleepTimer);
  const epoch = ++sleepEpoch;
  const win = mainWin;
  const waiting = () => sleeping && !quitting && epoch === sleepEpoch && win === mainWin &&
    win && !win.isDestroyed() && !win.isVisible() && tray && !tray.isDestroyed();
  sleepTimer = setTimeout(() => {
    if (!waiting()) return;
    // 无响应时保留窗口，绝不强制丢弃编辑内容。
    sleepTimer = setTimeout(() => {
      if (!waiting()) return;
      trayStatus('等待窗口响应');
      armSleep(attempt < 2 ? 5000 : 60000, attempt+1);
    },5000);
    sendToMain('win:snapshot',epoch);
  },delay);
}
function toTray() {
  if (!mainWin || quitting) return;
  try {
    if (!tray || tray.isDestroyed()) {
      tray = new Tray(path.join(WEB_DIR,'assets','icon.png'));
      tray.setToolTip('观峡  /  双击打开');
      tray.on('double-click', () => wake());
      tray.setContextMenu(Menu.buildFromTemplate([
        {label:'打开观峡', click:() => wake()},
        {label:'暂停提醒', type:'checkbox', checked:paused, click:item => { paused = item.checked; }},
        {type:'separator'}, {label:'退出观峡', click:() => app.quit()}
      ]));
    }
    sleeping = true;
    wasMaximized = mainWin.isMaximized();
    lastBounds = mainWin.getNormalBounds();
    trayStatus('等待休眠');
    mainWin.hide();
    armSleep();
  } catch {
    tray?.destroy();
    tray = null;
    sleeping = false;
    mainWin.show();
    mainWin.minimize();
  }
}
ipcMain.on('win:tray', e => { if (e.sender === mainWin?.webContents) toTray(); });
ipcMain.on('win:sleep', (e, data) => {
  if (quitting || !sleeping || !tray || !mainWin || mainWin.isDestroyed() || mainWin.isVisible() || e.sender !== mainWin.webContents || data.epoch !== sleepEpoch) return;
  clearTimeout(sleepTimer);
  if (!data.snapshot || !ready) {
    trayStatus('暂缓休眠');
    return armSleep(15000);
  }
  sleepEpoch++;
  snapshot = data.snapshot;
  mainWin.destroy();
});
ipcMain.on('win:ready', e => {
  if (e.sender !== mainWin?.webContents) return;
  ready = true;
  if (pendingNav || snapshot) sendToMain('app:navigate', pendingNav || {resume:snapshot});
  pendingNav = snapshot = null;
});
// A disposable transparent surface keeps the desktop visible and the main window resizable.
let startupWindow;
function showStartup(win, showMain) {
  const {bounds} = screen.getDisplayMatching(win.getBounds());
  const overlay = new BrowserWindow({
    ...bounds, show:false, frame:false, transparent:true, backgroundColor:'#00000000',
    resizable:false, movable:false, skipTaskbar:true, hasShadow:false,
    fullscreen:true, alwaysOnTop:true,
    webPreferences:{preload:path.join(WEB_DIR,"js","startup-preload.js"), contextIsolation:true, sandbox:true, nodeIntegration:false, backgroundThrottling:false}
  });
  startupWindow = overlay;
  overlay.setAlwaysOnTop(true, 'screen-saver');
  let switchedAway = false;
  overlay.on('blur', () => {
    if (!win.isDestroyed() && !win.isFocused()) switchedAway = true;
  });
  overlay.on('focus', () => { switchedAway = false; });
  const reveal = event => {
    if (event.sender === overlay.webContents && !win.isDestroyed() && !sleeping && !quitting && !switchedAway) {
      win.showInactive();
      if (startupSettings.startMaximized !== false) win.maximize();
    }
  };
  // 在动画窗口释放焦点前记住用户是否切换到了其他应用。
  let activate;
  overlay.once('close', () => { activate = !switchedAway || win.isFocused(); });
  ipcMain.on('startup:reveal',reveal);
  const close = () => { if (!overlay.isDestroyed()) overlay.destroy(); };
  const timer = setTimeout(close,6500);
  win.once('closed',close);
  overlay.once('closed',() => {
    clearTimeout(timer);
    win.removeListener('closed',close);
    ipcMain.removeListener('startup:reveal',reveal);
    startupWindow = null;
    setImmediate(() => showMain(activate ?? !switchedAway));
  });
  overlay.once('ready-to-show',() => { if (!overlay.isDestroyed()) overlay.show(); });
  overlay.webContents.once('render-process-gone',close);
  overlay.loadFile(path.join(WEB_DIR,'startup.html')).catch(close);
}
function createMainWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    ...(lastBounds && screen.getAllDisplays().some(({workArea:r}) =>
      lastBounds.x+lastBounds.width>r.x+80 && lastBounds.x<r.x+r.width-80 &&
      lastBounds.y>=r.y && lastBounds.y<r.y+r.height-40) ? lastBounds : {}),
    minWidth: 1140,
    minHeight: 700,
    frame: false,
    backgroundColor: snapshot || pendingNav ? '#181818' : '#321bdd',
    show: false,
    icon: path.join(WEB_DIR, 'assets', 'icon.png'),
    title: 'RIFTSCOPE 观峡',
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  mainWin = win;
  ready = false;
  win.on('show', () => backend?.foreground?.());
  win.on('restore', () => backend?.foreground?.());
  const coldStart = !snapshot && !pendingNav && !smoke;
  win.loadFile(path.join(WEB_DIR, 'index.html'), {query: snapshot || pendingNav ? {resume:'1'} : {}});
  win.once('ready-to-show', () => {
    const showMain = (activate = true) => {
      finishStartup();
      if (smoke || sleeping || quitting || win.isDestroyed()) return;
      if (!win.isVisible()) win.showInactive();
      if ((coldStart ? startupSettings.startMaximized !== false : wasMaximized) && !win.isMaximized()) {
        if (activate) win.maximize();
        else win.once('focus', () => { if (!win.isDestroyed()) win.maximize(); });
      }
      if (activate) {
        win.show();
        win.moveTop();
        win.focus();
      }
      win.webContents.send('win:visible');
    };
    if (coldStart && !sleeping) {
      try { showStartup(win, showMain); }
      catch (error) { log('Startup overlay', error.message); showMain(); }
    } else showMain();
    if (smoke) {
      // A distinct status confirms that both preload and the bundled renderer ran.
      const check = setInterval(async () => {
        const loaded = await win.webContents.executeJavaScript("!!(window.rift && document.querySelector('#builds .loadout-table strong'))");
        if (loaded && portable && fs.existsSync(path.join(DATA_DIR, 'ddragon', 'meta.json'))) { clearInterval(check); app.exit(42); }
      }, 500);
    }
  });
  win.on('maximize', () => win.webContents.send('win:maximized', true));
  win.on('unmaximize', () => win.webContents.send('win:maximized', false));
  win.on('close', event => {
    if (quitting || smoke || (MOCK && process.env.RIFTSCOPE_E2E)) return;
    event.preventDefault();
    const action = store.getSettings().closeAction;
    if (win.webContents.isCrashed() || win.webContents.isLoadingMainFrame()) app.quit();
    else if (action === 'tray') toTray();
    else if (action === 'minimize') win.minimize();
    else if (action === 'exit') app.quit();
    else win.webContents.send('win:prompt');
  });
  win.on('closed', () => {
    if (win !== mainWin) return;
    mainWin = null;
    ready = false;
    if (sleeping && !quitting) {
      backend?.releaseViewCaches?.();
      trayStatus('已休眠');
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // 只允许应用内导航，外部链接一律拦截
    if (url.startsWith('file:') || url.startsWith('about:')) return { action: 'allow' };
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:') && !url.startsWith('about:')) e.preventDefault();
  });
  return win;
}

function ensureMainWindow() {
  if (mainWin && !mainWin.isDestroyed()) return mainWin;
  return createMainWindow();
}

function openPopup(kind, payload) {
  if (quitting) return;
  if (paused) {
    if (kind === 'postgame') sendToMain('postgame:done',{gameId:payload.detail.gameId, detail:payload.detail});
    return;
  }
  const dedupeKey = kind === 'postgame'
    ? `postgame:${payload && payload.detail ? payload.detail.gameId : Date.now()}`
    : `reminder:${payload && payload.hits ? payload.hits.map((h) => h.key).join('|') : Date.now()}`;
  if (popupDedupe.has(dedupeKey)) {
    const existing = popups.get(popupDedupe.get(dedupeKey));
    if (existing && existing.win && !existing.win.isDestroyed()) {
      existing.payload = payload;
      existing.win.webContents.send('popup:data', payload);
      if (existing.ready) existing.win.showInactive();
      return existing.id;
    }
    popupDedupe.delete(dedupeKey);
  }
  const id = `p${++popupSeq}`;
  const isPost = kind === 'postgame';
  const area = (mainWin ? screen.getDisplayMatching(mainWin.getBounds()) : screen.getPrimaryDisplay()).workArea;
  const width = Math.min(area.width - 12, isPost ? 1520 : 620);
  const height = Math.min(area.height - 12, isPost ? 1000 : 520);
  const win = new BrowserWindow({
    width, height,
    x: area.x + Math.max(0, isPost ? Math.round((area.width-width)/2) : area.width-width-28),
    y: area.y + Math.max(0, isPost ? Math.round((area.height-height)/2) : area.height-height-28),
    minWidth: Math.min(width, isPost ? 1040 : 520),
    minHeight: 420,
    frame: false,
    show: false,
    backgroundColor: '#0b1220',
    resizable: true,
    skipTaskbar: false,
    title: isPost ? 'RIFTSCOPE 观峡 · 赛后结算' : 'RIFTSCOPE 观峡 · 重逢提醒',
    icon: path.join(WEB_DIR, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  popups.set(id, { win, kind, payload });
  popupDedupe.set(dedupeKey, id);
  win.loadFile(path.join(WEB_DIR, 'popup.html'), { query: { kind, id } });
  win.on('closed', () => {
    popups.delete(id);
    for (const [k, v] of popupDedupe.entries()) if (v === id) popupDedupe.delete(k);
  });
  return id;
}

function sendState() {
  if (!backend || !mainWin || mainWin.isDestroyed()) return;
  const st = Object.assign({}, backend.getState(), {
    ddragon: backend.ddragon ? backend.ddragon.getMeta() : null,
    settings: store.getSettings(),
    mock: MOCK,
  });
  sendToMain('lcu:status', st);
}

// ---------------------------------------------------------------------------
// 导出：HTML / PDF / PNG 长图
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function exportContent({ kind, html, defaultName, width, height }) {
  if (!html || typeof html !== 'string') throw Object.assign(new Error('缺少导出内容'), { code: 'BAD_ARG' });
  const copy = kind === 'copy';
  const isPng = copy || kind === 'png';
  const isPdf = kind === 'pdf';
  const ext = isPng ? 'png' : isPdf ? 'pdf' : 'html';
  let dest;
  if (!copy && process.env.RIFTSCOPE_E2E_SAVE_DIR) {
    // 仅离线自测：不弹保存对话框，直接落到指定目录
    ensureDir(process.env.RIFTSCOPE_E2E_SAVE_DIR);
    dest = path.join(process.env.RIFTSCOPE_E2E_SAVE_DIR, `${safeName(defaultName || 'RIFTSCOPE 观峡')}.${ext}`);
  } else if (!copy) {
    const dlg = await dialog.showSaveDialog(mainWin || undefined, {
      title: '导出',
      defaultPath: `${safeName(defaultName || 'RIFTSCOPE 观峡')}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (dlg.canceled || !dlg.filePath) return { canceled: true };
    dest = dlg.filePath;
  }
  if (!isPng && !isPdf) {
    fs.writeFileSync(dest, html, 'utf8');
    return { canceled: false, path: dest };
  }
  const tmpDir = path.join(DATA_DIR, 'tmp');
  ensureDir(tmpDir);
  const tmpHtml = path.join(tmpDir, `export-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.html`);
  fs.writeFileSync(tmpHtml, html, 'utf8');
  let win = null;
  try {
    if (isPdf) {
      win = new BrowserWindow({
        show: false, width: Number(width) || 1080, height: 1400,
        webPreferences: { sandbox: false, contextIsolation: true, offscreen: false },
      });
      await win.loadFile(tmpHtml);
      await sleep(500);
      const buf = await win.webContents.printToPDF({
        printBackground: true, pageSize: 'A4', landscape: false,
        preferCSSPageSize: false, scale: 0.72,
        margins: { marginType: 'default' },
      });
      fs.writeFileSync(dest, buf);
      return { canceled: false, path: dest };
    }
    // PNG：离屏窗口，先把窗口拉到整页高度再截图
    const w = Number(width) || 1080;
    win = new BrowserWindow({
      show: false, width: w, height: 800, useContentSize: true,
      webPreferences: { sandbox: false, contextIsolation: true, offscreen: true },
    });
    await win.loadFile(tmpHtml);
    await sleep(700);
    let contentH = 900;
    try {
      contentH = await win.webContents.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, 600)');
    } catch (_) {}
    const h = Math.min(Math.max(Math.ceil(contentH), 400), 16000);
    win.setContentSize(w, h);
    await sleep(500);
    const img = await win.webContents.capturePage();
    if (img.isEmpty()) throw new Error('报告图片生成失败');
    if (copy) {
      clipboard.writeImage(img);
      return { copied: true };
    }
    fs.writeFileSync(dest, img.toPNG());
    return { canceled: false, path: dest };
  } finally {
    try { if (win && !win.isDestroyed()) win.destroy(); } catch (_) {}
    try { fs.unlinkSync(tmpHtml); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// 报告数据分页抓取（串行、重复页检测、缓存、进度）
// ---------------------------------------------------------------------------
async function reportFetch({ puuid, since, until, ttlMs = 10 * 60 * 1000, maxPages = 120, requestId, force }) {
  if (!puuid) throw Object.assign(new Error('缺少 PUUID'), { code: 'BAD_ARG' });
  const cacheDir = path.join(DATA_DIR, 'cache', 'reports');
  const key = crypto.createHash('md5').update(`${puuid}|${since}|${until}`).digest('hex');
  const cacheFile = path.join(cacheDir, `${key}.json`);
  if (!force) {
    const c = readJson(cacheFile, null);
    if (c && Date.now() - c.at < ttlMs && Array.isArray(c.games)) {
      return { games: c.games, pagesFetched: c.pagesFetched || 0, cached: true, truncated: !!c.truncated, warning: c.warning || null };
    }
  }
  const seen = new Set();
  const all = [];
  let pages = 0;
  let truncated = false;
  let warning = null;
  let idx = 0;
  const emit = (extra) => {
    for (const [, p] of popups) { /* 不打扰弹窗 */ }
    sendToMain('report:progress', Object.assign({ requestId, pages, fetched: all.length, scanned: seen.size }, extra || {}));
  };
  for (let page = 0; page < maxPages; page++) {
    let r = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 2 && !r; attempt++) {
      try {
        r = await backend.history(puuid, idx, 20, { force: true, noFallback: true });
      } catch (e) {
        lastErr = e;
        if (attempt === 0) await sleep(700);
      }
    }
    if (!r) {
      if (all.length) { warning = `第 ${page + 1} 页拉取失败：${lastErr ? lastErr.message : '网络错误'}（已有结果保留）`; break; }
      throw lastErr || new Error('SGP 请求失败');
    }
    const games = r.games || [];
    pages += 1;
    if (!games.length) break;
    let fresh = 0;
    let oldest = Infinity;
    for (const g of games) {
      const id = String(g.gameId);
      if (seen.has(id)) continue;
      seen.add(id);
      fresh += 1;
      const t = g.gameCreation || g.gameEndTimestamp || 0;
      if (t && t < oldest) oldest = t;
      if (t >= since && t <= until) all.push(g);
    }
    emit({ page: pages + 1 });
    if (fresh === 0) { warning = '检测到重复页，已停止（不视为历史已取完）'; break; }
    if (oldest < since) break;
    if (games.length < 20) break;
    idx += 20;
    if (page === maxPages - 1) truncated = true;
  }
  all.sort((a, b) => (b.gameCreation || 0) - (a.gameCreation || 0));
  const result = { games: all, pagesFetched: pages, cached: false, truncated, warning };
  try { writeJson(cacheFile, Object.assign({ at: Date.now() }, result)); } catch (_) {}
  return result;
}

// ---------------------------------------------------------------------------
// 存储类 IPC
// ---------------------------------------------------------------------------
function watchedList() {
  const w = store.getWatched();
  const enc = store.getEncounters();
  const arr = Object.values(w).map((x) => {
    const e = enc[x.puuid];
    return Object.assign({}, x, {
      encounterCount: e ? e.encounters.length : 0,
      lastMetAt: x.lastMetAt || (e ? e.lastMetAt : null),
    });
  });
  arr.sort((a, b) => (b.lastMetAt || b.addedAt || 0) - (a.lastMetAt || a.addedAt || 0));
  return arr;
}

function registerIpc() {
  const releases = require('./src/main/releases');
  const repo = require('./package.json').releaseRepo;
  const version = require('./package.json').version;
  handle('release:open', async ({url}) => {
    const base = 'https://github.com/'+repo+'/releases/tag/';
    if (!releases.validRepo(repo) || typeof url!=='string' || !url.startsWith(base) || !/^v?\d+\.\d+\.\d+$/.test(url.slice(base.length))) throw Error('发布地址无效');
    await shell.openExternal(url);
  });
  handle('release:info', () => ({version, enabled:releases.validRepo(repo)}));
  handle('release:check', () => releases.check(net,repo,version));
  handle('app:state', async () => {
    return Object.assign({}, backend.getState(), {
      ddragon: backend.ddragon ? backend.ddragon.getMeta() : null,
      settings: store.getSettings(),
      mock: MOCK,
    });
  });
  handle('lcu:refresh', async () => {
    const st = await backend.refreshIdentity();
    const full = Object.assign({}, st, { ddragon: backend.ddragon ? backend.ddragon.getMeta() : null, settings: store.getSettings(), mock: MOCK });
    sendToMain('lcu:status', full);
    return full;
  });
  handle('lcu:setManual', async ({ port, token }) => {
    const st = await backend.setManualCreds(port, token);
    const full = Object.assign({}, st, { ddragon: backend.ddragon ? backend.ddragon.getMeta() : null, settings: store.getSettings(), mock: MOCK });
    sendToMain('lcu:status', full);
    return full;
  });
  handle('lcu:clearManual', async () => {
    const st = await backend.clearManual();
    const full = Object.assign({}, st, { ddragon: backend.ddragon ? backend.ddragon.getMeta() : null, settings: store.getSettings(), mock: MOCK });
    sendToMain('lcu:status', full);
    return full;
  });
  handle('sgp:history', async ({ puuid, startIndex, count, force }) => backend.history(puuid, startIndex || 0, count || 20, { force: !!force }));
  handle('sgp:ranked', async ({ puuid, force }) => backend.ranked(puuid, { force: !!force }));
  handle('sgp:summoners', async ({ puuids }) => backend.summoners(puuids || []));
  handle('summoner:search', async ({ gameName, tagLine }) => backend.search(gameName, tagLine));
  handle('match:detail', async ({ gameId }) => {
    const d = await backend.matchDetail(gameId);
    if (!d) throw Object.assign(new Error('对局详情暂不可用（可能尚未入库）'), { code: 'NOT_READY' });
    return d;
  });
  let restarting = false;
  handle('client:restart-ux', async (_,event) => {
    if (event.sender !== mainWin?.webContents || MOCK || restarting) throw new Error('当前无法重启客户端界面');
    restarting = true;
    try {
      const {response} = await dialog.showMessageBox(mainWin,{
        type:'warning', buttons:['取消','重启界面'], defaultId:0, cancelId:0,
        message:'重启英雄联盟客户端界面？',
        detail:'大厅将暂时关闭，可能影响排队和选人。仅在界面卡死时使用。'
      });
      if (response !== 1) return false;
      await backend.restartUx();
      return true;
    } finally { restarting = false; }
  });
  handle('ongoing:get', async options => backend.ongoing(!!options?.refresh));
  handle('reminders:check', async ({ players, meta }) => backend.checkReminders(players || [], meta || {}));
  handle('resources:status',()=>backend.resources.status());
  handle('resources:auto',async ({enabled})=>{
    if(typeof enabled!=='boolean') throw Error('自动更新选项无效');
    store.saveSettings({autoResources:enabled});
    backend.resources.auto=enabled;
    if(enabled) backend.resources.run('auto');
    return backend.resources.status();
  });
  handle('resources:refresh',({repair})=>backend.resources.run(repair===true?'repair':'manual'));
  handle('ddragon:refresh', async () => {
    if (backend.ddragon) await backend.ddragon.refresh();
    const meta = backend.ddragon ? backend.ddragon.getMeta() : null;
    sendToMain('ddragon:updated', meta);
    return meta;
  });

  handle('watched:list', async () => watchedList());
  handle('watched:add', async ({ player, note }) => {
    if (!player || (!player.puuid && !player.riotId)) throw Object.assign(new Error('缺少玩家信息'), { code: 'BAD_ARG' });
    const entry = store.seedWatchedFromEncounter({
      puuid: player.puuid || undefined,
      riotId: player.riotId || [player.gameName, player.tagLine].filter(Boolean).join('#'),
      gameName: player.gameName, tagLine: player.tagLine,
      region: player.region || (backend.getState().region ? backend.getState().region.id : '') || '',
      tags: player.tags,
      note: note != null ? note : (player.note || ''),
      source: player.source || 'manual',
    });
    sendToMain('watched:changed', watchedList());
    return entry;
  });
  handle('watched:update', async ({ puuid, note, tags }) => {
    const e = store.updateWatched(puuid, { note, tags });
    sendToMain('watched:changed', watchedList());
    return e;
  });
  handle('watched:remove', async ({ puuid }) => {
    const ok = store.removeWatched(puuid);
    sendToMain('watched:changed', watchedList());
    return { removed: ok };
  });
  const clientFriends = async () => backend.reportFriends ? backend.reportFriends().catch(() => null) : null;
  handle('encounters:list', async () => store.encountersList(await clientFriends()));

  handle('settings:get', async () => store.getSettings());
  handle('settings:save', async (patch) => {
    const allowed = {};
    if (patch && typeof patch === 'object') {
      if (typeof patch.memorySaver === 'boolean') allowed.memorySaver = patch.memorySaver;
      if (typeof patch.startMaximized === 'boolean') allowed.startMaximized = patch.startMaximized;
      if (['ask', 'minimize', 'tray', 'exit'].includes(patch.closeAction)) allowed.closeAction = patch.closeAction;
      for (const k of ['score', 'history', 'reportAlias', 'lastPlayer', 'theme', 'profileMode']) {
        if (k in patch) allowed[k] = patch[k];
      }
    }
    const next = store.saveSettings(allowed);
    return next;
  });

  handle('report:icons', async ({keys}) => {
    const icons = {};
    const loading = Promise.all([...new Set(keys)].slice(0,8).map(async key => {
      if (!/^(champion|item|rune|augment):[0-9]+$/.test(key)) return;
      const [kind,id] = key.split(':');
      try {
        const file = kind === 'augment' ? await backend.resources.icon(id)
          : await backend.ddragon.asset(kind,id);
        if (file) icons[key] = 'data:image/png;base64,' + await fs.promises.readFile(file,'base64');
      } catch (_) { /* Keep the category icon when offline. */ }
    }));
    await Promise.race([loading,sleep(2500)]);
    return icons;
  });
  handle('report:friends', clientFriends);
  handle('report:fetch', async (payload, event) => {
    const data = await reportFetch(payload);
    return data;
  });
  handle('export:report', async (payload) => exportContent(payload));

  // 窗口控制
  ipcMain.on('win:minimize', () => { if (mainWin) mainWin.minimize(); });
  ipcMain.on('win:toggleMax', () => {
    if (!mainWin) return;
    if (mainWin.isMaximized()) mainWin.unmaximize(); else mainWin.maximize();
  });
  ipcMain.on('win:exit', event => {
    if (event.sender === mainWin?.webContents) app.quit();
  });
  ipcMain.on('win:close', () => { if (mainWin) mainWin.close(); });
  ipcMain.on('win:openExternal', (e, url) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) shell.openExternal(url).catch(() => {});
  });

  // 弹窗
  handle('popup:get', async (payload, event) => {
    const id = payload && payload.id;
    const p = popups.get(id);
    return p ? { kind: p.kind, payload: p.payload } : null;
  });
  ipcMain.on('popup:ready', (event,id) => {
    const popup = popups.get(id);
    if (!popup || popup.ready || popup.win.isDestroyed() || popup.win.webContents !== event.sender) return;
    popup.ready = true;
    popup.win.showInactive();
    if (popup.kind === 'postgame') sendToMain('postgame:done', { gameId:popup.payload.detail.gameId, detail:popup.payload.detail });
  });
  ipcMain.on('popup:close', (event, id) => {
    const p = popups.get(id);
    if (p && p.win && !p.win.isDestroyed()) p.win.close();
  });
  ipcMain.on('popup:minimize', (event, id) => {
    const p = popups.get(id);
    if (p && p.win && !p.win.isDestroyed()) p.win.minimize();
  });
  handle('popup:action', async ({ action, payload }) => {
    if (action === 'open-profile') {
      wake({ view: 'profile', openProfile: payload });
      return true;
    }
    if (action === 'open-match') {
      wake({ view: 'detail', gameId: payload.gameId });
      return true;
    }
    if (action === 'record-player') {
      const player = payload || {};
      const entry = store.seedWatchedFromEncounter({
        puuid: player.puuid || undefined,
        riotId: player.riotId || [player.gameName, player.tagLine].filter(Boolean).join('#'),
        gameName: player.gameName, tagLine: player.tagLine,
        region: player.region || '',
        note: player.note || '',
        source: player.source || 'postgame',
        lastMetAt: player.lastMetAt || undefined,
      });
      sendToMain('watched:changed', watchedList());
      return entry;
    }
    return null;
  });

  // 仅测试环境：触发 mock 事件
  if (MOCK) {
    ipcMain.on('mock:trigger', (event, type) => {
      if (backend && typeof backend.mockTrigger === 'function') backend.mockTrigger(type);
    });
  }
}

// ---------------------------------------------------------------------------
// 后端启动与事件
// ---------------------------------------------------------------------------
let finishStartup;
const dataReady = new Promise(resolve => { finishStartup = resolve; }).then(async () => {
  if (quitting) return;
  await prepareData();
  if (quitting) return;
  if (MOCK) {
    const { createMockBackend } = require('./test/mock');
    backend = createMockBackend({ store, log, dataDir: DATA_DIR });
    const { Resources }=require('./src/main/resources');
    backend.resources=new Resources(backend.ddragon,(url,opts)=>net.fetch(url,opts),meta=>sendToMain('ddragon:updated',meta),store.getSettings().autoResources!==false);
  } else {
    backend = createRealBackend();
  }
  wireBackend(backend);
  await backend.start();
});
dataReady.catch(error => {
  if (!quitting && !smoke) dialog.showErrorBox('观峡启动失败', error.message);
  app.quit();
});

function wireBackend(b) {
  const em = b.emitter;
  em.on('state', () => sendState());
  em.on('phase', (p, old) => {
    sendToMain('lcu:phase', { phase: p, old });
  });
  em.on('ongoing', (o) => sendToMain('ongoing:update', o));
  em.on('ongoing-pending', (o) => sendToMain('ongoing:pending', o));
  em.on('ongoing-timeout', (o) => sendToMain('ongoing:timeout', o));
  em.on('ongoing-clear', () => sendToMain('ongoing:clear'));
  em.on('postgame', (o) => {
    if (o && o.detail) {
      const payload = Object.assign({}, o, { app: 'RiftScope' });
      openPopup('postgame', payload);
      // 本局命中已标记玩家：在结算弹窗之后弹出重逢提醒（不抢焦点）
      if (o.reminders && o.reminders.length) {
        setTimeout(() => {
          try {
            openPopup('reminder', {
              hits: o.reminders, context: 'postgame', gameId: o.detail.gameId, region: o.region || '',
              watchedSet: null,
            });
            sendToMain('reminder:shown', { count: o.reminders.length, context: 'postgame' });
          } catch (_) {}
        }, 420);
      }
    }
  });
  em.on('postgame-failed', (o) => sendToMain('postgame:failed', o));
  em.on('reminder', (o) => {
    if (o && o.hits && o.hits.length) {
      openPopup('reminder', o);
      sendToMain('reminder:shown', { count: o.hits.length, context: o.context });
    }
  });
  em.on('encounters-changed', () => sendToMain('encounters:changed'));
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------
if (ownsProfile) {
  app.on('second-instance', () => {
    if (backend && !quitting) wake();
  });

  if (smoke) setTimeout(() => app.exit(2), 30000);
  app.whenReady().then(async () => {
    // 本地资源协议 rift://asset/<kind>/<key>（只映射到 data/ddragon）
    protocol.handle('rift', async (request) => {
      try {
        const u = new URL(request.url);
        if (u.hostname !== 'asset') return new Response('', { status: 404 });
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length < 2) return new Response('', { status: 404 });
        const kind = decodeURIComponent(parts[0]);
        const key = decodeURIComponent(parts.slice(1).join('/'));
        if (!backend || !backend.ddragon) return new Response('', { status: 404 });
        const file = kind==='augment' ? await backend.resources.icon(key) : await backend.ddragon.asset(kind, key);
        if (!file) return new Response('', { status: 404 });
        return net.fetch(pathToFileURL(file).toString());
      } catch (_) {
        return new Response('', { status: 404 });
      }
    });

    registerIpc();
    createMainWindow();
    if (MOCK && process.env.RIFTSCOPE_E2E) {
      await dataReady;
      // 仅离线自测：从主进程驱动界面并抓图，结果写到 data/e2e/
      require('./test/e2e').run({
        app, getMainWin: () => mainWin, getBackend: () => backend, store, popups, DATA_DIR, log,
      }).catch((e) => { log('e2e failed: ' + ((e && e.stack) || e)); try { app.exit(1); } catch (_) {} });
    }
  });

  app.on('activate', () => {
    if (backend && !quitting) wake();
  });

  app.on('window-all-closed', () => {
    if (sleeping && tray && !quitting) return;
    try { if (backend) backend.stop(); } catch (_) {}
    app.quit();
  });

  app.on('before-quit', () => {
    quitting = true;
    clearTimeout(sleepTimer);
    tray?.destroy();
    try { if (backend) backend.stop(); } catch (_) {}
  });
}
