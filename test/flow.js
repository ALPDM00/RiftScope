'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.run=async ({app,getMainWin,getBackend,store,popups,DATA_DIR})=>{
  const win=getMainWin(), backend=getBackend();
  const exec=(code,w=win)=>w.webContents.executeJavaScript(code,true);
  async function until(fn,label) {
    for(let i=0;i<80;i++) { if(await fn())return; await wait(125); }
    throw Error('timeout '+label);
  }
  const find=(sel,w=win)=>until(()=>exec(`!!document.querySelector('${sel}')`,w),sel);
  const click=(sel,w=win)=>exec(`document.querySelector('${sel}').click()`,w);
  async function shot(name,w=win){
    await wait(400);
    const image = w.webContents.isOffscreen() ? await new Promise(resolve=>{
      w.webContents.once('paint',(_e,_rect,frame)=>resolve(frame)); w.webContents.invalidate();
    }) : await w.webContents.capturePage();
    fs.writeFileSync(path.join(DATA_DIR,name+'.png'),image.toPNG());
    console.log(name,await exec(`(()=>{const el=document.querySelector('#popBody,#main');return [el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight]})()`,w));
  }
  await find('.profile-page');
  await until(()=>win.isVisible() && win.isMaximized(),'startup maximize');
  await wait(1500);
  console.log('STARTUP',win.isVisible(),win.isMaximized(),win.isFocused(),win.getBounds());
  assert.deepEqual(await exec("['S','A','B','C','D'].map(g=>RS.theme.gradeName(g,'horse'))"),['千里马','上等马','中等马','下等马','纯牛马']);
  const marks=await exec(`['dark','light'].map(mode=>{
    RS.theme.syncFromSettings({theme:'worlds-2022',stage:'',mode},true);
    const css=getComputedStyle(document.querySelector('.brand-mark'));
    return [css.maskImage,css.backgroundColor];
  })`);
  assert.deepEqual(marks[0],marks[1]);
  assert.ok(marks[0][0].includes('worlds-reverse.svg'));
  await find('[data-act=export-snapshot]');
  await exec("RS.theme.syncFromSettings({theme:'studio-bold',rating:'comic',mode:'light',accent:'#ff6b6b'},true)");
  await wait(300);
  await click('#themeTab');
  await find('.ts-theme');
  await click('#settingsTab');
  await find('#applyLabels');
  await until(()=>exec("document.querySelector('.resource-info')?.textContent.includes('海克斯')"),'resource status');
  await click('[data-act=resource-auto]');
  await until(()=>store.getSettings().autoResources===false,'auto updates off');
  await exec("document.querySelector('#gameResources').scrollIntoView({block:'center'})");
  await shot('resource-settings');
  const r=backend.resources;
  const baseFetch=r.dd.fetcher;
  const bytes=r.bytes;
  r.dd.fetcher=r.bytes=async()=>{throw Error('offline')};
  await click('[data-act=resource-refresh]');
  await until(()=>exec("document.querySelector('#gameResources [role=status]').innerText.includes('沿用')"),'offline fallback');
  r.bytes=bytes;r.dd.fetcher=baseFetch;
  await exec("document.querySelector('#main').scrollTop=0");
  await click('[data-start-size=normal]');
  await until(()=>store.getSettings().startMaximized===false,'setting normal');
  await click('[data-start-size=max]');
  await until(()=>store.getSettings().startMaximized===true,'setting max');
  await exec("document.querySelectorAll('.grade-editor input')[1].value='超神队友'");
  await click('#applyLabels');
  await until(()=>store.getSettings().theme?.labels?.[1]==='超神队友','custom labels');
  assert.equal(await exec("RS.theme.gradeName('A')"),'超神队友');
  await shot('settings');
  await click('[data-tab=profile]');
  backend.mockTrigger('draft');
  await find('[data-side=teamTwo]:disabled');
  await find('.quick-row .qsum b');
  await shot('draft');
  backend.mockTrigger('ongoing');
  await find('[data-side=teamTwo].active');
  await until(()=>exec("document.querySelectorAll('.quick-row .qsum b').length===20"),'five summaries');
  await shot('enemy');
  await click('.quick-row .current-champ');
  await find('[data-act=toggle-watch]');
  assert.equal(await exec("!!document.querySelector('[data-act=export-snapshot]')"),false);
  await click('[data-act=refresh-profile]');
  await find('[data-act=toggle-watch]');
  await click('[data-act=profile-back]');
  await find('[data-side=teamTwo].active');
  await click('.quick-row .current-champ');
  await find('[data-act=toggle-watch]');
  await click('[data-act=toggle-watch]');
  await find('#customTags');
  await click('.tag-choices button');
  await exec("document.querySelector('#customTags').value='测试标签'");
  await click('[data-act=save-note]');
  await until(()=>Object.values(store.getWatched()).some(w=>w.tags?.includes('测试标签') && w.tags.includes('配合默契')),'tags');
  await click('[data-tab=records]');
  await find('.record-tags span');
  await shot('records');
  await click('#view [data-act=view-profile]');
  await find('[data-act=toggle-watch]');
  await click('[data-act=profile-back]');
  await find('.record-tags span');
  await click('[data-tab=ongoing]');
  backend.mockTrigger('ongoing-arena');
  await find('[data-page="1"]');
  await click('[data-page="1"]');
  assert.equal(await exec("document.querySelectorAll('.quick-row').length"),3);
  const seen=new Set();
  for(const type of ['postgame-hex','postgame','postgame-arena']){
    backend.mockTrigger(type);
    const current=()=>[...popups.values()].find(p=>p.kind==='postgame' && !seen.has(p) && p.ready);
    await until(current,type);
    const p=current();seen.add(p);
    const w=p.win;
    await find('.result-board .prow .rank-mini b',w);
    await shot(type,w);
    assert.equal(await exec("document.querySelectorAll('.result-board .board-grade').length",w),type==='postgame-arena'?8:10);
    assert.equal(await exec("document.querySelectorAll('.result-board .prow').length",w), type==='postgame-arena'?8:10);
    const hex=type!=='postgame';
    assert.ok(await exec(`document.querySelector('.result-stats').innerText.includes('${hex?'控制':'视野分'}') && !!document.querySelector('${hex?'.result-board .prow .aug':'.result-board .prow .result-runes img'}')`,w));
    if(type==='postgame-hex'){
      const {detail, myPuuid} = p.payload;
      const self = detail.participants.find(row=>row.puuid===myPuuid);
      const friend = detail.participants.find(row=>row.teamId===self.teamId && row!==self);
      const enemyIds = detail.participants.filter(row=>row.teamId!==self.teamId).map(row=>row.puuid);
      await exec(`(()=>{
        const enemies=${JSON.stringify(enemyIds)}, time=${detail.gameCreation};
        const {history,reportFriends}=RS.api;
        window.restoreHistory=()=>Object.assign(RS.api,{history,reportFriends});
        RS.api.reportFriends=async()=>({[${JSON.stringify(friend.puuid)}]:'朋友'});
        RS.api.history=async id=>{
          const j=enemies.indexOf(id);
          const games=Array.from({length:12},(_,i)=>({
            gameCreation:time+(1-i)*1000,
            gameId:i<2 ? 200+i : 1000*(i<4 ? Math.floor(j/2)+1 : j+1)+i,
            participants:[{puuid:id,teamId:100}]
          }));
          return {games,rawCount:12};
        };
      })()`);
      win.webContents.send('app:navigate',{view:'detail',gameId:detail.gameId,focusPuuid:myPuuid});
      await find('.score-panel .player-name .friend');
      await find('.score-panel .player-name .party');
      assert.deepEqual(await exec("Array.from(document.querySelectorAll('.score-panel .party'),el=>el.textContent).sort()"),['A队','A队','B队','B队','疑似单排']);
      await exec(`(()=>{
        window.friendRequested=false;
        const history=RS.api.history;
        RS.api.reportFriends=async()=>({[${JSON.stringify(enemyIds[4])}]:'敌方好友'});
        RS.api.history=async id=>{
          if (id===${JSON.stringify(enemyIds[4])}) window.friendRequested=true;
          return history(id);
        };
      })()`);
      win.webContents.send('app:navigate',{view:'detail',gameId:detail.gameId,focusPuuid:myPuuid});
      await until(()=>exec("document.querySelectorAll('.score-panel .party').length===4 && !!document.querySelector('.score-panel .friend')"),'skip friend');
      assert.equal(await exec('window.friendRequested'),false);
      await exec("restoreHistory();document.querySelector('.match-focus').scrollIntoView({block:'center'})");
      await shot('focus');
      assert.ok(await exec(`(()=>{
        const card=document.querySelector('.match-focus');
        const a=card.querySelector('.aug');
        const b=document.querySelector('.score-panel .aug[data-tier="'+a.dataset.tier+'"]');
        return card.querySelector('.focus-avatar img').naturalWidth>0 &&
          !/我的数据构成|玩家数据构成|海克斯强化/.test(card.innerText) &&
          getComputedStyle(a).color===getComputedStyle(b).color &&
          getComputedStyle(a).backgroundImage===getComputedStyle(b).backgroundImage;
      })()`));
      await exec("document.querySelector('.score-panel').scrollIntoView()");
      await shot('relations');
      assert.ok(await exec("document.querySelector('.match-focus').getBoundingClientRect().left < document.querySelector('#matchRanking').getBoundingClientRect().left"));
      const scroll=await exec("document.querySelector('#main').scrollTop");
      assert.ok(scroll>0);
      await click('.score-panel .prow:not(.me)');
      await find('[data-act=toggle-watch]');
      await shot('other-profile');
      await click('[data-act=profile-back]');
      await find('.score-panel .party');
      assert.equal(await exec("document.querySelector('#main').scrollTop"),scroll);
      w.setSize(1140,700);await shot('small',w);
      await click('.result-board .prow:not(.me) .identity',w);
      await find('[data-act=toggle-watch]');
    } else w.close();
  }
  console.log('FLOW OK');
  app.exit(0);
};
