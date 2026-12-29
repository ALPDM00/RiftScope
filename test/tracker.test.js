'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {GameTracker} = require('../src/main/tracker');
const makeTeam = prefix => Array.from({length:5},(_,i)=>({puuid:prefix+'-player-0000'+i,championId:i+1}));
test('选人只发布我方，隐藏身份保持隐藏，进入游戏按本人位置校正双方', async t=>{
  const allies = makeTeam('ally'), enemies=makeTeam('enemy');
  const draft = {gameId:123,myTeam:[allies[0],{cellId:1,championPickIntent:77}],theirTeam:enemies};
  const lcu = {connected:true,wsReady:true,summoner:allies[0],safeGet:async url=>url.includes('champ-select')?draft:{
    gameData:{gameId:123,teamOne:enemies,teamTwo:allies}
  }};
  const tracker = new GameTracker({lcu,store:{getSettings:()=>({}),getWatched:()=>({})}});
  t.after(()=>tracker.stop());
  const events=[];
  tracker.on('ongoing',o=>events.push(o));
  await tracker.handlePhase('ChampSelect','Lobby');
  assert.equal(events[0].teams.teamOne[1].puuid,null);
  assert.equal(events[0].teams.teamOne[1].championId,77);
  assert.deepEqual(events[0].teams.teamTwo,[]);
  await tracker.refreshChampSelect(draft);
  assert.equal(events.length,1);
  draft.myTeam[1].championId=99;
  await tracker.refreshChampSelect(draft);
  assert.equal(events[1].teams.teamOne[1].championId,99);
  await tracker.handlePhase('InProgress','ChampSelect');
  assert.equal(events[2].teams.teamTwo[0].puuid,enemies[0].puuid);
  assert.equal(tracker.timer,null);
  await tracker.refreshChampSelect(draft);
  assert.equal(events.length,3);
});
test('连续三个结算阶段只发起一次结算',async()=>{
  const tracker = new GameTracker({lcu:{},store:{getSettings:()=>({})}});
  let calls=0;
  tracker.handlePossibleEnd=async()=>calls++;
  let old='InProgress';
  for(const phase of ['WaitingForStats','PreEndOfGame','EndOfGame','Lobby']){
    await tracker.handlePhase(phase,old); old=phase;
  }
  assert.equal(calls,1);
});
