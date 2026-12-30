const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('../ui/js/config');
require('../ui/js/score');
const {parties, scoreParticipant, gradeOf} = window.RS.score;
const roster = Array.from('abcde', puuid=>({puuid}));
function detect(groups, currentId, team = {}, selfId, friends) {
  const players = {};
  for (const {puuid:id} of roster) {
    const games = groups[id] || [];
    players[id] = {matches:Array.from({length:10},(_,i)=>({
      gameId:games[i] || id+i, me:{teamId:team[id] || 100}
    }))};
  }
  const result = parties(roster,players,currentId,selfId,friends);
  return roster.map(({puuid})=>result.get(puuid)?.label);
}

test('双排分两组，三排要求三人共同同队',()=>{
  assert.deepEqual(detect({a:[1,2],b:[2,1],c:[3,4],d:[4,3]}),['A队','A队','B队','B队','单排']);
  assert.deepEqual(detect({a:[1,2],b:[1,2],c:[1,2],d:[1,2]}),['A队','A队','A队','A队','单排']);
  assert.deepEqual(detect({a:[1,2],b:[2,1],c:[1,2]}),['A队','A队','A队','疑似单排','疑似单排']);
  assert.deepEqual(detect({a:[1,2],b:[1,2,3,4],c:[3,4]}).filter(v=>v==='A队').length,2);
});
test('本人和同队好友参与分组，首次同玩不推断单排',()=>{
  const friends = new Set(['b']);
  assert.deepEqual(detect({a:[1,2],b:[1,2]},null,{},'a',friends).slice(0,2),['A队','A队']);
  assert.deepEqual(detect({},null,{},'a',friends).slice(0,2),[undefined,undefined]);
  assert.equal(detect({b:[1,2],c:[1,2],d:[3,4],e:[3,4]},null,{},'a')[0],undefined);
});
test('排除敌方、重复、当前局和十局以前的交集，隐藏身份不判单排',()=>{
  const pair = {a:[1,2],b:[1,2]};
  assert.ok(!detect(pair,2).includes('A队'));
  assert.ok(!detect(pair,null,{b:200}).includes('A队'));
  assert.ok(!detect({a:[1,1],b:[1,1]}).includes('A队'));
  assert.equal(parties(roster,{}).size,0);
  const matches = Array.from({length:11},(_,i)=>({gameId:i+1,me:{teamId:100}}));
  assert.equal(parties(roster,{a:{matches},b:{matches:matches.slice(9)}}).size,0);
});
test('高贡献可达千里马，海斗侧重主贡献，显示与档位一致',()=>{
  const p = {kills:12,deaths:5,assists:12,killParticipation:80,teamDamagePct:34,damageTakenPct:17,
    goldEarned:12500,timeCCingOthers:28,visionScore:22,win:true};
  const game={gameDuration:1500};
  const standard=scoreParticipant(p,game);
  const hex=scoreParticipant(p,{...game,queueId:2400});
  assert.equal(hex.grade,'S');
  assert.notEqual(standard.total,hex.total);
  assert.equal(gradeOf(74.99),'A');
  assert.equal(gradeOf(65),'B');
  assert.equal(scoreParticipant({},game).grade,'D');
});
