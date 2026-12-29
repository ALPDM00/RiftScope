'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

// 国服 LCU 凭据发现：日志优先 → lockfile → 进程命令行 → （由上层/界面提供的手动输入）
// 只读本机文件与进程信息，不写任何日志中的 token。

const PORT_RE = /--app-port=(\d+)/;
const TOKEN_RE = /--remoting-auth-token=([\w-]+)/;
const REGION_RE = /--region=([A-Za-z0-9]+)/;
const INSTALL_RE = /--install-directory=("[^"]+"|\S+)/;

function expandEnv(p) {
  return String(p || '').replace(/%([^%]+)%/g, (_, k) => process.env[k] || '');
}

function normDir(p) {
  let s = expandEnv(p).replace(/^"+|"+$/g, '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (/^[a-z]:/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  // 解析 . 与 ..（实测 RiotClientInstalls.json 里给出 ".../Riot Client/../LeagueClient"）
  const segs = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (segs.length > 1) segs.pop(); continue; }
    segs.push(seg);
  }
  return segs.join('/');
}

function parentDir(p) {
  const s = normDir(p);
  const i = s.lastIndexOf('/');
  return i > 0 ? s.slice(0, i) : '';
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch (_) { return false; }
}

function listDrives() {
  const drives = [];
  for (let c = 67; c <= 90; c++) { // C..Z
    const d = `${String.fromCharCode(c)}:/`;
    try { if (fs.existsSync(d)) drives.push(d); } catch (_) {}
  }
  return drives;
}

function readRiotInstalls() {
  const out = [];
  const pf = process.env.ProgramData || 'C:/ProgramData';
  const f = path.join(pf, 'Riot Games', 'RiotClientInstalls.json');
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const ac = j.associated_client || {};
    for (const k of Object.keys(ac)) out.push(normDir(k));
    ['rc_default', 'rc_live', 'rc_solutions'].forEach((k) => {
      if (typeof j[k] === 'string') out.push(normDir(path.dirname(j[k])));
    });
  } catch (_) {}
  return out;
}

function collectInstallDirs() {
  const dirs = new Set();
  const add = (d) => {
    d = normDir(d);
    if (!d || !exists(d)) return;
    // 去掉 "xxx/英雄联盟" 与 "xxx/英雄联盟/LeagueClient" 中重复的父目录，统一纳入
    dirs.add(d);
    const par = parentDir(d);
    if (par && (/(^|\/)(英雄联盟|League of Legends)$/i.test(par) || exists(path.join(par, 'Game', 'Logs', 'LeagueClient Logs')) || exists(path.join(par, 'LeagueClient')))) {
      dirs.add(par);
    }
  };
  if (process.env.RIFTSCOPE_LOL_DIR) add(process.env.RIFTSCOPE_LOL_DIR);
  readRiotInstalls().forEach(add);
  const local = process.env.LOCALAPPDATA || '';
  const drives = listDrives();
  const rels = [
    'WeGameApps/英雄联盟',
    'WeGameApps/英雄联盟/LeagueClient',
    'WeGameApps/League of Legends',
    'Riot Games/League of Legends',
    'Program Files/WeGameApps/英雄联盟',
    'Program Files (x86)/WeGameApps/英雄联盟',
    'Program Files/Riot Games/League of Legends',
    'Program Files (x86)/Riot Games/League of Legends',
    'Games/英雄联盟',
    'Games/League of Legends',
  ];
  for (const d of drives) for (const r of rels) add(d + r);
  if (local) {
    add(`${local}/WeGameApps/英雄联盟`);
    add(`${local}/Riot Games/League of Legends`);
  }
  return Array.from(dirs);
}

function candidateLogDirs(installDir) {
  const dir = normDir(installDir);
  const par = parentDir(dir);
  const out = [];
  const push = (d) => { d = normDir(d); if (d && !out.includes(d)) out.push(d); };
  // 国服（2026-12-24 实测）：<英雄联盟>/LeagueClient/*_LeagueClientUx.log（凭据在 Cef CommandLine 行，非首行）
  // 以及 <英雄联盟>/Game/Logs/LeagueClient Logs/*_LeagueClient.log（只有 riotclient 参数，无 --app-port）
  for (const r of [dir, par]) {
    if (!r) continue;
    push(`${r}/Game/Logs/LeagueClient Logs`);
    push(`${r}/Logs/LeagueClient Logs`);
    push(`${r}/LeagueClient Logs`);
    push(`${r}/Logs`);
    push(`${r}/LeagueClient`);
    push(r);
  }
  return out;
}

function parseArgs(text) {
  const mPort = PORT_RE.exec(text);
  const mToken = TOKEN_RE.exec(text);
  if (!mPort || !mToken) return null;
  const mReg = REGION_RE.exec(text);
  const mInst = INSTALL_RE.exec(text);
  return {
    port: Number(mPort[1]),
    token: mToken[1],
    region: mReg ? mReg[1].toUpperCase() : null,
    installDir: mInst ? normDir(mInst[1]) : null,
  };
}

// 只读文件头部（凭据在启动早期行；国服 Ux 日志在第 16 行前后的 Cef CommandLine 里）
const HEAD_BYTES = 65536;

function scanLogs(installDir) {
  const seen = new Set();
  for (const dir of candidateLogDirs(installDir)) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((n) => /\.log$/i.test(n) && !/Helper/i.test(n));
    } catch (_) { continue; }
    if (!files.length) continue;
    const list = [];
    for (const name of files) {
      const full = path.join(dir, name);
      try { const st = fs.statSync(full); list.push({ full, mtimeMs: st.mtimeMs }); } catch (_) {}
    }
    // 最新修改的优先（当前会话的 LeagueClientUx.log 始终最新）；每目录最多试 4 个
    list.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const f of list.slice(0, 4)) {
      let fd;
      try {
        fd = fs.openSync(f.full, 'r');
        const buf = Buffer.alloc(HEAD_BYTES);
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        const parsed = parseArgs(buf.slice(0, n).toString('utf8'));
        if (parsed) {
          // 忽略超过 24 小时未更新的历史日志（避免连向早已关闭的旧端口）
          if (Date.now() - f.mtimeMs > 24 * 3600 * 1000) break;
          return Object.assign(parsed, { source: 'log', logFile: path.basename(f.full) });
        }
      } catch (_) {
      } finally {
        if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      }
    }
  }
  return null;
}

function scanLockfile(installDir) {
  for (const p of [path.join(installDir, 'lockfile'), path.join(installDir, 'Game', 'lockfile')]) {
    try {
      const raw = fs.readFileSync(p, 'utf8').trim();
      // LeagueClient:pid:port:password:protocol
      const parts = raw.split(':');
      if (parts.length >= 5 && parts[2] && parts[3]) {
        return { port: Number(parts[2]), token: parts[3], region: null, source: 'lockfile' };
      }
    } catch (_) {}
  }
  return null;
}

let procCache = { at: 0, value: null };
function scanProcess() {
  if (Date.now() - procCache.at < 8000) return procCache.value;
  return new Promise((resolve) => {
    const cmd = 'Get-CimInstance Win32_Process -Filter "Name=\'LeagueClientUx.exe\'" | Select-Object -First 1 -ExpandProperty CommandLine';
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      let res = null;
      if (!err && stdout) {
        const parsed = parseArgs(stdout);
        if (parsed) res = Object.assign(parsed, { source: 'process' });
      }
      procCache = { at: Date.now(), value: res };
      resolve(res);
    });
  });
}

class Discovery {
  constructor(logger) {
    this.log = logger || (() => {});
    this.dirsCache = { at: 0, value: [] };
    this.lastSource = null;
  }

  dirs() {
    if (Date.now() - this.dirsCache.at > 30000) {
      let v = [];
      try { v = collectInstallDirs(); } catch (e) { this.log('discovery dirs error: ' + e.message); }
      this.dirsCache = { at: Date.now(), value: v };
    }
    return this.dirsCache.value;
  }

  async discover() {
    const dirs = this.dirs();
    for (const d of dirs) {
      const r = scanLogs(d);
      if (r) { this.lastSource = 'log'; return Object.assign({}, r, { installDir: d, region: r.region || null }); }
    }
    for (const d of dirs) {
      const r = scanLockfile(d);
      if (r) { this.lastSource = 'lockfile'; return Object.assign({}, r, { installDir: d }); }
    }
    const proc = await scanProcess();
    if (proc) {
      this.lastSource = 'process';
      if (proc.installDir) {
        const reg = proc.region || null;
        return Object.assign({}, proc, { region: reg });
      }
      return proc;
    }
    return null;
  }
}

module.exports = { Discovery, parseArgs, collectInstallDirs };
