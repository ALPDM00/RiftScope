const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Ddragon}=require('../src/main/ddragon');
const {Resources,decode,validImage}=require('../src/main/resources');
const {writeJson}=require('../src/main/store');
const png=fs.readFileSync(path.join(__dirname,'../ui/assets/augments/1.png'));
const list=(count,fn)=>Array.from({length:count},(_,i)=>fn(i+1));
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rift-res-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const dd=new Ddragon(dir);
  dd.meta={version:'16.1.1',fetchedAt:Date.now(),champions:{byId:{}},runes:{},items:{999:{name:'旧装备'}}};
  writeJson(dd.metaPath(),dd.meta);
  const r=new Resources(dd,async()=>{throw Error('offline')},()=>{});
  const items=list(110,id=>({id,name:'装备'+id,iconPath:'/lol-game-data/assets/ASSETS/Items/'+id+'.png'}));
  const hex=list(200,i=>({id:i+8000,nameTRA:'强化'+i,rarity:'kGold',augmentSmallIconPath:'/lol-game-data/assets/ASSETS/Hex/'+i+'.png'}));
  r.lcu={connected:true,request:async(method,url,body,binary)=>{
    assert.equal(method,'GET');
    if(binary)return png;
    if(url==='/lol-game-data/assets/v1/items.json')return items;
    if(url==='/lol-game-data/assets/v1/cherry-augments.json')return hex;
    throw Error(url);
  }};
  return {r,dd,dir,items,hex};
}
test('客户端自动重连时复用有效期内的本地资源',async t=>{
  const {r}=setup(t);
  await r.run('auto');
  assert.equal(r.status().source,'本机客户端');
  const requests=t.mock.method(r.lcu,'request');
  const writes=t.mock.method(fs,'writeFileSync');
  await r.run('auto');
  assert.equal(requests.mock.callCount(),0);
  assert.equal(writes.mock.callCount(),0);
});
test('本机客户端新增与下架，保留旧名称、品质和已缓存图标',async t=>{
  const {r,dd,dir,items,hex}=setup(t);
  await r.run('connect');
  assert.equal(dd.getMeta().items[110].name,'装备110');
  assert.equal(dd.getMeta().augments.tiers[8200],'kGold');
  const icon=await r.icon(8200), item=await dd.asset('item','110');
  assert.ok(validImage(icon)&&validImage(item));
  items.pop();hex.pop();
  await r.run('client');
  assert.equal(r.status().count,199);
  assert.equal(r.status().itemCount,109);
  const fresh=new Ddragon(dir);
  const reload=new Resources(fresh,async()=>{throw Error('offline')},()=>{});
  assert.equal(fresh.getMeta().items[110].name,'装备110');
  assert.equal(fresh.getMeta().augments.names[8200],'强化200');
  assert.equal(await reload.icon(8200),icon);
  assert.equal(await fresh.asset('item','110'),item);
  assert.match((await reload.run('manual')).message,/沿用/);
  assert.equal(reload.status().count,199);
});
test('手动检查、关闭自动更新、坏图标修复及不完整清单保护',async t=>{
  const {r,hex}=setup(t);
  r.auto=false;
  await r.run('connect');
  assert.equal(r.hex,undefined);
  await r.run('manual');
  const icon=await r.icon(8200);
  fs.writeFileSync(icon,'not png');
  await r.run('repair');
  assert.ok(validImage(icon));
  assert.throws(()=>decode(hex.slice(0,5)));
  assert.equal(await r.localFile('/lol-game-data/assets/ASSETS/../file.png'),null);
  assert.equal(await r.icon('../'),null);
});
test('客户端接口不可读时使用公开源，装备换代后仍可查旧名称',async t=>{
  const {r,dd,hex}=setup(t);
  r.lcu.connected=false;
  const data=Object.fromEntries(list(110,id=>[id,{id:'Hero'+id,key:id,name:'名称'+id}]));
  const fetcher=async url=>{
    const value=url.endsWith('versions.json')?['16.2.1']:url.endsWith('augments.json')?hex:
      url.endsWith('runesReforged.json')?[{id:1,slots:[{runes:list(25,id=>({id,name:'符文'+id}))}]}]:{data};
    return new Response(JSON.stringify(value));
  };
  const publicSource=new Resources(dd,fetcher,()=>{});
  const state=await publicSource.run('manual');
  assert.equal(state.version,'16.2.1');
  assert.equal(state.source,'CommunityDragon');
  assert.equal(dd.getMeta().items[999].name,'旧装备');
  assert.equal(dd.getMeta().items[1].name,'名称1');
});

const week=7*86400000;
test('下架满七天跨重启清理，离线也能到期，旧装备和图标不再回填',async t=>{
  const {r,dd,dir,items,hex}=setup(t);
  await r.run('connect');
  const icon=await r.icon(8200), item=await dd.asset('item','110');
  items.pop();hex.pop();
  await r.run('client');
  const stamps=[r.items.removed[110],r.catalog.removed[8200]];
  await r.run('client');
  assert.deepEqual([r.items.removed[110],r.catalog.removed[8200]],stamps);
  const fresh=new Ddragon(dir);
  const reload=new Resources(fresh,async()=>{throw Error('offline')},()=>{},false);
  reload.cleanup(Math.min(...stamps)+week-1);
  assert.ok(validImage(icon)&&validImage(item));
  fresh.itemHistory[888]={version:'16.0.1',removedAt:stamps[0]};
  const old=path.join(fresh.dir,'cdn','16.0.1','img','item','888.png');
  fs.mkdirSync(path.dirname(old),{recursive:true});
  fs.writeFileSync(old,png);
  assert.ok(reload.cleanup(Math.max(...stamps)+week));
  for(const file of [item,icon,old]) assert.equal(fs.existsSync(file),false,file);
  assert.equal(await reload.icon(8200),null);
  assert.equal(await fresh.asset('item','110'),null);
  const restart=new Resources(new Ddragon(dir),null,()=>{},false);
  for(const table of Object.values(restart.hex)) assert.equal(table[8200],undefined);
  assert.equal(restart.dd.getMeta().items[110],undefined);
  assert.equal(restart.dd.getMeta().items[888],undefined);
  assert.ok(restart.dd.getMeta().items[999]);
});
test('重新上架取消计时，仍在使用的共用图标不删除',async t=>{
  const {r,dd,items,hex}=setup(t);
  items.at(-1).iconPath=items.at(-2).iconPath;
  await r.run('connect');
  const shared=await dd.asset('item','110'), icon=await r.icon(8200);
  items.pop();
  const entry=hex.pop();
  await r.run('client');
  hex.push(entry);
  await r.run('client');
  assert.equal(r.catalog.removed[8200],undefined);
  r.cleanup(Date.now()+week);
  assert.equal(r.items.entries[110],undefined);
  assert.ok(r.hex.names[8200]);
  assert.ok(validImage(shared)&&validImage(icon));
});
test('旧版缓存从迁移时开始计时，不完整的清单不会新增下架记录',async t=>{
  const {r,dir,items,hex}=setup(t);
  await r.run('connect');
  items.pop();hex.pop();
  await r.run('client');
  for(const [file,data] of [[r.itemsFile,r.items],[r.file,r.catalog]]) {
    delete data.removed;
    data.time=Date.now()-week*2;
    writeJson(file,data);
  }
  const now=Date.now();
  const reload=new Resources(new Ddragon(dir),async()=>{throw Error('offline')},()=>{});
  assert.ok(reload.items.removed[110]>=now);
  assert.ok(reload.catalog.removed[8200]>=now);
  reload.lcu=r.lcu;
  items.length=3;
  hex.length=3;
  await reload.run('client');
  assert.equal(reload.items.removed[109],undefined);
  assert.equal(reload.catalog.removed[8199],undefined);
  assert.ok(reload.hex.names[8200] && reload.items.entries[110]);
});
