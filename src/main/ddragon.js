'use strict';

const fs = require('fs');
const path = require('path');
const {fetchBytes,saveImage,validImage}=require('./resources');
const { ensureDir, readJson, writeJson } = require('./store');

const DAGRAGON_HOST = 'ddragon.leagueoflegends.com';
const META_TTL = 12 * 3600 * 1000; // 12 小时检查一次版本

async function download(url,dest,fetcher=fetch) {
  const bytes=await fetchBytes(fetcher,url);
  if(dest.endsWith('.png')) return saveImage(dest,bytes);
  JSON.parse(bytes.toString('utf8'));
  ensureDir(path.dirname(dest));
  const tmp=dest+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,bytes);
  fs.renameSync(tmp,dest);
}

class Ddragon {
  constructor(dataDir, log) {
    this.dir = path.join(dataDir, 'ddragon');
    this.log = log || (() => {});
    this.meta = null;
    this.refreshing = null;
    this.inflight = new Map();
    this.fetcher=fetch;
    this.itemHistory=readJson(path.join(this.dir,'item-history.json'),{});
  }

  metaPath() { return path.join(this.dir, 'meta.json'); }

  loadMeta() {
    const m = readJson(this.metaPath(), null);
    if (m && m.version && m.champions) { this.meta = m; return m; }
    return null;
  }

  getMeta() {
    if (!this.meta) this.loadMeta();
    const m = this.meta;
    const augments=this.augments && {names:this.augments.names,tiers:this.augments.tiers,icons:this.augments.icons};
    if (!m) return { ready: false, version: null, champions: { byId: {}, byAlias: {} }, items: {...this.itemHistory,...this.clientItems}, augments, runes: {}, runeTrees: {} };
    return {
      ready: true, version: m.version, locale: m.locale || 'zh_CN', fetchedAt: m.fetchedAt,
      champions: m.champions, items: {...this.itemHistory,...m.items,...this.clientItems}, augments, runes: m.runes, runeTrees: m.runeTrees || {},
    };
  }

  async init({ force = false } = {}) {
    const m = this.loadMeta();
    if (m && !force && Date.now() - (m.fetchedAt || 0) < META_TTL) return this.getMeta();
    // 有旧缓存但过期：后台刷新，不阻塞启动
    if (m && !force) {
      this.refresh().catch((e) => this.log('ddragon refresh: ' + e.message));
      return this.getMeta();
    }
    try { await this.refresh(); } catch (e) { this.log('ddragon refresh: ' + e.message); }
    return this.getMeta();
  }

  refresh() {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this._refresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async _refresh() {
    ensureDir(this.dir);
    const tmp = path.join(this.dir, 'versions.json');
    await download(`https://${DAGRAGON_HOST}/api/versions.json`, tmp,this.fetcher);
    const versions = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    const version = versions[0];
    if (typeof version!=='string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('empty versions');
    const dataDir = path.join(this.dir, 'data', version);
    ensureDir(dataDir);
    const files = {
      champion: [`https://${DAGRAGON_HOST}/cdn/${version}/data/zh_CN/champion.json`, path.join(dataDir, 'champion.json')],
      item: [`https://${DAGRAGON_HOST}/cdn/${version}/data/zh_CN/item.json`, path.join(dataDir, 'item.json')],
      runes: [`https://${DAGRAGON_HOST}/cdn/${version}/data/zh_CN/runesReforged.json`, path.join(dataDir, 'runesReforged.json')],
    };
    for (const [, [url, file]] of Object.entries(files)) {
      await download(url,file,this.fetcher);
    }
    const champs = JSON.parse(fs.readFileSync(files.champion[1], 'utf8')).data || {};
    const byId = {};
    const byAlias = {};
    for (const alias of Object.keys(champs)) {
      const c = champs[alias];
      // zh_CN 的 name/title 可能与英文倒置：name 通常是称号，title 是英雄名
      const info = { key: String(c.key), alias: c.id, name: c.name || alias, title: c.title || '', tags: c.tags || [] };
      byId[String(c.key)] = info;
      byAlias[alias] = info;
    }
    const itemsRaw = JSON.parse(fs.readFileSync(files.item[1], 'utf8')).data || {};
    const items = {};
    for (const id of Object.keys(itemsRaw)) {
      const it = itemsRaw[id];
      items[id] = { name: it.name || id, id };
    }
    const runesRaw = JSON.parse(fs.readFileSync(files.runes[1], 'utf8'));
    const runes = {};
    const runeTrees = {};
    (runesRaw || []).forEach((tree) => {
      runeTrees[String(tree.id)] = { name: tree.name || tree.key, icon: tree.icon ? `cdn/img/${tree.icon}` : '' };
      (tree.slots || []).forEach((slot) => (slot.runes || []).forEach((r) => {
        runes[String(r.id)] = { name: r.name || r.key, icon: r.icon ? `cdn/img/${r.icon}` : '', tree: tree.name || '' };
      }));
    });
    const meta = {
      version, locale: 'zh_CN', fetchedAt: Date.now(),
      champions: { byId, byAlias }, items, runes, runeTrees,
    };
    if(Object.keys(byId).length<100 || Object.keys(items).length<100 || Object.keys(runes).length<20 ||
       Object.values(byId).some(c=>!/^[a-z0-9]+$/i.test(c.alias)) ||
       Object.values(runes).some(r=>r.icon && (!/^cdn\/img\/[\w./ -]+\.png$/i.test(r.icon) || r.icon.includes('..'))))
      throw Error('游戏资源不完整');
    if(this.meta) {
      for(const [id,item] of Object.entries(this.meta.items)) {
        if (!items[id] || this.meta.version!==version) this.itemHistory[id]={...item,version:this.meta.version};
      }
      for(const [id,row] of Object.entries(this.itemHistory)) {
        if(items[id]) delete row.removedAt;
        else row.removedAt ||= Date.now();
      }
      writeJson(path.join(this.dir,'item-history.json'),this.itemHistory);
    }
    writeJson(this.metaPath(), meta);
    this.meta = meta;
    return this.getMeta();
  }

  _safeKey(k) { return typeof k === 'string' && /^[\w.\-]+$/.test(k); }

  // 解析资源到本地文件；missing 时按需下载。返回本地绝对路径或 null
  async asset(kind, key, verify=false) {
    const meta = this.meta || this.loadMeta();

    if (kind==='item' && !meta?.items[key] && !this.clientItems?.[key] && !this.itemHistory[key]) return null;
    if (kind==='item' && this.localIcon && /^\d+$/.test(String(key))) {
      const local=await this.localIcon(key,verify);
      if(local) return local;
    }
    if (!meta || !meta.version) return null;
    const ver = kind==='item' && !meta.items[key] && this.itemHistory[key]?.version || meta.version;
    if(!/^\d+\.\d+\.\d+$/.test(ver)) return null;
    if (!this._safeKey(String(key))) return null;
    const k = String(key);
    let rel = null;
    let remote = null;
    if (kind === 'champion') {
      let c = meta.champions.byId[k] || meta.champions.byAlias[k];
      const alias = c ? c.alias : (/^[A-Za-z0-9]+$/.test(k) ? k : null);
      if (!alias) return null;
      rel = `cdn/${ver}/img/champion/${alias}.png`;
      remote = `https://${DAGRAGON_HOST}/${rel}`;
    } else if (kind === 'item') {
      rel = `cdn/${ver}/img/item/${k}.png`;
      remote = `https://${DAGRAGON_HOST}/${rel}`;
    } else if (kind === 'profileicon') {
      rel = `cdn/${ver}/img/profileicon/${k}.png`;
      remote = `https://${DAGRAGON_HOST}/${rel}`;
    } else if (kind === 'rune') {
      const r = meta.runes[k];
      if (!r || !r.icon) return null;
      rel = r.icon;
      remote = `https://${DAGRAGON_HOST}/${rel}`;
    } else {
      return null;
    }
    const file = path.join(this.dir, rel);
    if (!file.startsWith(this.dir+path.sep)) return null;
    try { if (verify ? validImage(file) : fs.statSync(file).size > 0) return file; } catch (_) {}
    if (this.inflight.has(file)) {
      try { await this.inflight.get(file); return fs.existsSync(file) ? file : null; } catch (_) { return null; }
    }
    const p = download(remote, file,this.fetcher).then(() => file);
    this.inflight.set(file, p);
    try {
      await p;
      return file;
    } catch (_) {
      if (!verify && kind==='item' && this.itemHistory[k]?.version) {
        const prior=path.join(this.dir,'cdn',this.itemHistory[k].version,'img/item',k+'.png');
        if (fs.existsSync(prior)) return prior;
      }
      return null;
    } finally {
      this.inflight.delete(file);
    }
  }

  iconJobs() {
    const meta=this.getMeta();
    const jobs=[];
    for (const [kind,entries] of [['champion',meta.champions.byId],['item',{...this.meta?.items,...this.clientItems}],['rune',meta.runes]]) {
      for(const key of Object.keys(entries)) jobs.push(()=>this.asset(kind,key,true));
    }
    return jobs;
  }
  async prewarm() {
    const jobs=this.iconJobs();
    await Promise.all(Array.from({length:5},async()=>{while(jobs.length) await jobs.pop()();}));
  }
}

module.exports = { Ddragon, download };
