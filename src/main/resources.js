'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { ensureDir, readJson, writeJson } = require('./store');
const bundled = require('./augment-paths.json');
const base = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/';
const interval = 12 * 3600000;
const retention = 7 * 86400000;

// 只在完整清单成功写入时更新下架时间。重复检查不会延长保留期。
function removedSince(previous, known, ids, now) {
  const active = new Set(ids);
  const missing = {};
  for(const id of known) {
    if (!active.has(id)) missing[id]=previous?.[id] || now;
  }
  return missing;
}
const expired=(stamp,now)=>Number.isSafeInteger(stamp) && stamp>0 && now-stamp>=retention;
const hashOf=value=>createHash('sha256').update(value.toLowerCase()).digest('hex');


function bundledHex() {
  const seed={names:{},tiers:{},icons:{},paths:{}};
  for(const [id,row] of Object.entries(bundled)) {
    if(!row.name) continue;
    seed.names[id]=row.name;
    seed.tiers[id]=row.tier;
    seed.icons[id]=Number(id);
    seed.paths[id]=row.path;
  }
  return seed;
}

function decode(rows) {
  if (!Array.isArray(rows)) throw Error('海克斯数据格式错误');
  const names={}, tiers={}, icons={}, paths={};
  for (const row of rows) {
    const {id, rarity, nameTRA, augmentSmallIconPath} = row;
    if (!Number.isSafeInteger(id) || id<=0) continue;
    const name = nameTRA?.trim() || (id===3176 ? '五杀乐队（通用）' : '');
    if (name && name.length<=120) names[id]=name;
    if (['kSilver','kGold','kPrismatic','kEventChoice'].includes(rarity)) tiers[id]=rarity;
    const icon=augmentSmallIconPath?.toLowerCase().replace(/^\/lol-game-data\/assets\//,'');
    if (/^assets\/[a-z0-9_./-]+\.png$/.test(icon) && !icon.includes('..')) {
      icons[id]=id;
      paths[id]=icon;
    }
  }
  if ([names,tiers,paths].some(o=>Object.keys(o).length<150))
    throw Error('海克斯数据不完整');
  return {names,tiers,icons,paths};
}

async function fetchBytes(fetcher,url) {
  const u=new URL(url);
  if(u.protocol!=='https:' || !['ddragon.leagueoflegends.com','raw.communitydragon.org'].includes(u.host))
    throw Error('资源地址无效');
  const res=await fetcher(url,{signal:AbortSignal.timeout(15000),credentials:'omit',redirect:'error'});
  if (!res.ok) throw Error('HTTP '+res.status);
  const chunks=[];
  let size=0;
  for await(const chunk of res.body) {
    size+=chunk.length;
    if (size>16*1024*1024) throw Error('资源文件太大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function png(bytes) {
  return bytes.length>40 && bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
    && bytes.subarray(-8,-4).toString()==='IEND';
}
function validImage(file) {
  try {return png(fs.readFileSync(file));} catch {return false;}
}
function saveImage(file,bytes) {
  if(!png(bytes)) throw Error('图标文件无效');
  ensureDir(path.dirname(file));
  const temp=file+'.'+process.pid+'.tmp';
  fs.writeFileSync(temp,bytes);
  fs.renameSync(temp,file);
}

class Resources {
  constructor(dd,fetcher,notify,enabled=true) {
    this.dd=dd; this.notify=notify;
    dd.fetcher=fetcher;
    this.bytes=url=>fetchBytes(fetcher,url);
    this.file=path.join(dd.dir,'augments.json');
    this.itemsFile=path.join(dd.dir,'client-items.json');
    this.pending=new Map();
    const data=this.catalog=readJson(this.file,null);
    if (data?.hex?.paths) {
      this.hex=data.hex;
      this.time=data.time;
      this.source=data.source;
      this.currentCount=data.count;
    }
    this.items=readJson(this.itemsFile,{});
    dd.clientItems=this.items.entries;
    dd.localIcon=(id,verify)=>this.itemIcon(id,verify);
    dd.augments=this.hex;
    this.auto=enabled;
    this.message='';
    try { this.migrate(); } catch(e) { dd.log('缓存迁移失败 '+e.message); }
    this.cleanup();
  }
  migrate() {
    const now=Date.now();
    if(this.hex && Array.isArray(this.catalog.ids) && !this.catalog.removed) {
      const seed=bundledHex();
      for(const key of Object.keys(seed)) this.hex[key]={...seed[key],...this.hex[key]};
      this.catalog.removed=removedSince(null,Object.keys(this.hex.names),this.catalog.ids,now);
      writeJson(this.file,this.catalog);
    }
    if(this.items.entries && Array.isArray(this.items.ids) && !this.items.removed) {
      this.items.removed=removedSince(null,Object.keys(this.items.entries),this.items.ids,now);
      writeJson(this.itemsFile,this.items);
    }
    const current=this.dd.meta || this.dd.loadMeta();
    if(!current?.items) return;
    let changed=false;
    for(const [id,row] of Object.entries(this.dd.itemHistory)) {
      if(!current.items[id] && !row.removedAt) { row.removedAt=now; changed=true; }
    }
    if(changed) writeJson(path.join(this.dd.dir,'item-history.json'),this.dd.itemHistory);
  }
  cleanup(now=Date.now()) {
    if(this.active) return false;
    try { return this.prune(now); }
    catch(e) { this.dd.log('清理资源缓存失败 '+e.message); return false; }
  }
  prune(now) {
    const local=new Set(), remote=new Set(), oldItems=new Set();
    let changed=false;
    const trim=(file,data,tables,isHex)=>{
      if(!Array.isArray(data?.ids) || !data.ids.length) return;
      const gone=Object.keys(data?.removed||{}).filter(id=>expired(data.removed[id],now));
      if(!gone.length) return;
      const active=new Set(data.ids);
      for(const id of gone) {
        delete data.removed[id];
        if(active.has(id)) continue;
        if(isHex) {
          const rel=this.hex.paths[id];
          if(rel) {local.add('/lol-game-data/assets/'+rel); remote.add(rel);}
        } else {
          if(data.entries[id]?.icon) local.add(data.entries[id].icon);
          oldItems.add(id);
        }
        for(const table of tables) delete table[id];
      }
      writeJson(file,data);
      changed=true;
    };
    trim(this.itemsFile,this.items,[this.items.entries],false);
    if(this.hex) trim(this.file,this.catalog,Object.values(this.hex),true);
    const history=this.dd.itemHistory;
    for(const [id,row] of Object.entries(history)) {
      if(expired(row.removedAt,now) && !this.dd.meta?.items[id]) {
        delete history[id]; oldItems.add(id);
      }
    }
    if(oldItems.size) {
      writeJson(path.join(this.dd.dir,'item-history.json'),history);
      changed=true;
    }
    if(!changed) return false;
    // 只删除本地缓存中确切匹配的文件，其他 ID 仍共用的图标必须保留。
    const used=new Set();
    for(const row of Object.values(this.items.entries||{})) if(typeof row.icon==="string") used.add(hashOf(row.icon));
    for(const rel of Object.values(this.hex?.paths||{})) {
      used.add(hashOf('/lol-game-data/assets/'+rel)); remote.delete(rel);
    }
    const remove=(...parts)=>{
      const target=path.join(this.dd.dir,...parts);
      try {
        if(fs.realpathSync(target)===path.resolve(target) && fs.lstatSync(target).isFile()) fs.unlinkSync(target);
      } catch(e) { if(e.code!=='ENOENT') this.dd.log('资源清理失败 '+e.message); }
    };
    for(const rel of local) if(!used.has(hashOf(rel))) remove('client-icons',hashOf(rel)+'.png');
    for(const rel of remote) remove('augments',hashOf(rel)+'.png');
    const cdn=path.join(this.dd.dir,'cdn');
    if(oldItems.size && fs.existsSync(cdn)) {
      for(const version of fs.readdirSync(cdn).filter(v=>/^\d+\.\d+\.\d+$/.test(v))) {
        for(const id of oldItems) {
          if(!/^\d+$/.test(id) || this.dd.meta?.items[id] || history[id] || this.items.entries?.[id]) continue;
          remove('cdn',version,'img','item',id+'.png');
        }
      }
    }
    return true;
  }
  status() {
    const meta=this.dd.getMeta();
    return {auto:this.auto,running:!!this.active,version:meta.version,updated:meta.fetchedAt,hexTime:this.time,
      count:this.currentCount || Object.keys(bundled).length,
      source:this.source || '安装包', itemTime:this.items.time, itemSource:this.items.source || 'Data Dragon',
      itemCount:this.items.count || Object.keys(this.dd.meta?.items||{}).length,
      champions:Object.keys(meta.champions.byId).length,items:Object.keys(meta.items).length,
      runes:Object.keys(meta.runes).length,message:this.message};
  }
  async clientTable(name) {
    if(!this.lcu?.connected) return null;
    return this.lcu.request('GET','/lol-game-data/assets/v1/'+name+'.json').catch(()=>null);
  }
  async updateItems() {
    const rows=await this.clientTable('items');
    if(!Array.isArray(rows)) return false;
    const active={};
    for(const row of rows) {
      if (!Number.isInteger(row.id) || row.id<=0 || typeof row.name!=='string' || !row.name.trim()) continue;
      active[row.id]={name:row.name.trim(),id:String(row.id),icon:row.iconPath};
    }
    const count=Object.keys(active).length;
    if(count<100) return false;
    const data={ids:Object.keys(active),time:Date.now(),source:'本机客户端',count,entries:{...this.items.entries,...active}};
    data.removed=removedSince(this.items.removed,Object.keys(data.entries),data.ids,data.time);
    writeJson(this.itemsFile,data);
    this.items=data;
    this.dd.clientItems=data.entries;
    return true;
  }
  async localFile(rel,verify) {
    if(typeof rel!=='string' || !/^\/lol-game-data\/assets\/assets\/[\w./ -]+\.png$/i.test(rel) || rel.includes('..')) return null;
    const hash=createHash('sha256').update(rel.toLowerCase()).digest('hex');
    const file=path.join(this.dd.dir,'client-icons',hash+'.png');
    if(verify ? validImage(file) : fs.existsSync(file)) return file;
    if(!this.lcu?.connected) return null;
    if(!this.pending.has(file)) {
      const request=this.lcu.request('GET',rel.replaceAll(' ','%20'),undefined,true)
        .then(bytes=>{saveImage(file,bytes);return file;})
        .catch(()=>null).finally(()=>this.pending.delete(file));
      this.pending.set(file,request);
    }
    return this.pending.get(file);
  }
  async itemIcon(id,verify) {
    return this.localFile(this.items.entries?.[id]?.icon,verify);
  }
  async updateHex() {
    const rows=await this.clientTable('cherry-augments');
    let next,source='本机客户端';
    try {next=decode(rows);} catch {
      source='CommunityDragon';
      next=decode(JSON.parse((await this.bytes(base+'zh_cn/v1/cherry-augments.json')).toString('utf8')));
    }
    const ids=Object.keys(next.names);
    const count=ids.length;
    // 下架不抹掉已知 ID，当前数量按本次返回的清单独立记录。
    const prior=this.hex || bundledHex();
    for (const key of Object.keys(next)) next[key]={...prior[key],...next[key]};
    const time=Date.now();
    const removed=removedSince(this.catalog?.removed,Object.keys(next.names),ids,time);
    const catalog={hex:next,time,source,count,ids,removed};
    writeJson(this.file,catalog);
    this.catalog=catalog;
    this.time=time;
    this.source=source;
    this.currentCount=count;
    this.hex=this.dd.augments=next;
  }
  async icon(id,verify=false) {
    if (!/^\d+$/.test(String(id))) return null;
    if(this.hex && !this.hex.names[id]) return null;
    const original=bundled[id];
    const rel=this.hex?.paths[id] || original?.path;
    if(!rel || !/^assets\/[\w./-]+\.png$/.test(rel) || rel.includes('..')) return null;
    const local=original && path.join(__dirname,'../../ui/assets/augments',original.icon+'.png');
    const usable=file=>file && (verify ? validImage(file) : fs.existsSync(file));
    if(original?.path===rel && usable(local)) return local;
    if (this.hex?.paths[id]) {
      const cached=await this.localFile('/lol-game-data/assets/'+rel,verify);
      if(cached) return cached;
    }
    const file=path.join(this.dd.dir,'augments',createHash('sha256').update(rel).digest('hex')+'.png');
    if(usable(file)) return file;
    if(!this.pending.has(file)) {
      const request=this.bytes(base+'default/'+rel).then(bytes=>{saveImage(file,bytes);return file;})
        .catch(()=>!verify && usable(local)?local:null).finally(()=>this.pending.delete(file));
      this.pending.set(file,request);
    }
    return this.pending.get(file);
  }
  run(mode='auto') {
    if (this.active) {
      if(mode==='client' || mode==='repair') return this.active.then(()=>this.run(mode));
      return this.active;
    }
    const now=Date.now();
    const current=this.dd.getMeta();
    const auto=mode==='auto';
    if((auto || mode==='client' || mode==='connect') && !this.auto) return Promise.resolve(this.status());
    const jobs=[];
    if (this.lcu?.connected && (!auto || now-(this.items.time||0)>=interval))
      jobs.push(['本机装备',()=>this.updateItems()]);
    if(mode!=='client' && ((!auto && mode!=='connect') || !current.ready || now-(current.fetchedAt||0)>=interval))
      jobs.push(['英雄、装备与符文',()=>this.dd.refresh()]);
    if(!auto || now-(this.time||0)>=interval || (this.lcu?.connected && this.source!=='本机客户端'))
      jobs.push(['海克斯',()=>this.updateHex()]);
    if(!jobs.length) return Promise.resolve(this.status());
    this.message=mode==='repair'?'正在检查资源和图标…':'正在检查游戏资源…';
    this.active=this.execute(jobs,mode).catch(e=>{this.message='资源检查失败，已保留缓存。'+e.message;}).finally(()=>{
      this.active=null;
      this.cleanup();
      this.notify(this.dd.getMeta());
    }).then(()=>this.status());
    return this.active;
  }
  async execute(jobs,mode) {
    // 客户端数据就绪后优先推送，不等待外网超时。
    const local=this.lcu?.connected && jobs.some(([label])=>label==='英雄、装备与符文');
    const requests=jobs.map(([,run])=>run());
    if(local) Promise.allSettled(requests.filter((_,i)=>jobs[i][0]!=='英雄、装备与符文'))
      .then(()=>{ if(this.active) this.notify(this.dd.getMeta()); });
    const results=await Promise.allSettled(requests);
    const failed=jobs.filter((_,i)=>results[i].status==='rejected').map(([label])=>label);
    if (jobs.some(([name],i)=>name==='本机装备' && results[i].status==='fulfilled' && !results[i].value)) failed.push('客户端装备');
    const notes=failed.length ? [failed.join('、')+'更新失败，沿用可用数据。'] : ['已完成资源检查。'];
    if(mode==='repair') {
      const tasks=this.dd.iconJobs();
      for(const id of Object.keys(this.hex?.paths||bundled))
        tasks.push(()=>this.icon(id,true));
      let missing=0,index=0;
      const worker=async()=>{
        while(index<tasks.length && missing<12) {
          const task=tasks[index++];
          if(!await task().catch(()=>null)) missing++;
        }
      };
      await Promise.all(Array.from({length:5},worker));
      notes.push(missing ? '部分图标不可用，请检查网络后重试。':'图标校验完成。');
    }
    this.message=notes.join(' ');
  }
}
module.exports={Resources,decode,fetchBytes,saveImage,validImage};

