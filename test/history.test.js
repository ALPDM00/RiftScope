const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {RS:{}};
require('../ui/js/history');
const { MatchHistory } = window.RS;
const rows = (start,n=20)=>Array.from({length:n},(_,i)=>({
  gameId:start+i+1, gameCreation:10000-start-i, participants:[{puuid:'me'}]
}));
const all = ()=>true;
test('翻页按原始偏移继续，重复场次去重，末页保留余数',async()=>{
  const h = new MatchHistory('me');
  h.accept({games:rows(0)});
  h.accept({games:rows(20)});
  const requests = [];
  const fetch = async (id,start,size)=>{
    requests.push([id,start,size]);
    return {games:rows(39,6)};
  };
  await h.advance(all,fetch,all);
  assert.equal(h.visible(h.games).length,20);
  assert.equal(requests.length,0);
  await h.advance(all,fetch,all);
  assert.deepEqual(requests,[['me',40,20]]);
  assert.deepEqual(h.visible(h.games).map(g=>g.gameId),[41,42,43,44,45]);
  assert.equal(h.canAdvance(45),false);
});
test('模式筛选先补齐当前页，失效的请求和加载失败不改变页码或偏移',async()=>{
  const h = new MatchHistory('me');
  const even = g=>g.gameId%2===0;
  h.accept({games:rows(0)});
  const fetch = async (_,start)=>({games:rows(start)});
  await h.advance(even,fetch,()=>false);
  await assert.rejects(h.advance(even,async()=>{throw Error('offline');},all));
  assert.deepEqual([h.page,h.offset],[0,20]);
  await h.advance(even,fetch,all);
  assert.deepEqual([h.page,h.offset],[0,40]);
  await h.advance(even,fetch,all);
  assert.deepEqual([h.page,h.offset],[1,80]);
  assert.equal(h.visible(h.games.filter(even))[0].gameId,42);
});
test('客户端回退、空页或重复整页停止请求，稀疏模式单次最多查三批',async()=>{
  for (const response of [{games:rows(0),fallback:true},{games:[]},{games:rows(0)}]) {
    const h = new MatchHistory('me');
    h.accept({games:rows(0)});
    h.accept(response);
    assert.ok(h.done);
    assert.equal(h.canAdvance(h.games.length),false);
  }
  const h = new MatchHistory('me');
  await h.advance(()=>false,async(_,start)=>({games:rows(start)}),all);
  assert.deepEqual([h.offset,h.page,h.done],[60,0,false]);
});
