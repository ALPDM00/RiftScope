// Local, read-only UI walkthrough. Uses the normal backend and captures this window only.
const {app}=require('electron');
const fs=require('fs'),path=require('path');
const out=fs.mkdtempSync(path.resolve(__dirname,'../data/tmp/live-'));
console.log(out);
if(process.env.RIFTSCOPE_MOCK || process.env.RIFTSCOPE_SMOKE) throw Error('Expected real client');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.once('browser-window-created',(_,win)=>{
  const wc=win.webContents; wc.setBackgroundThrottling(false);
  const read=code=>wc.executeJavaScript(code);
  async function snap(name) {
    await wait(1300);
    wc.invalidate(); await wait(300);
    const img=await wc.capturePage(undefined,{stayAwake:true});
    fs.writeFileSync(path.join(out,name+'.png'),img.resize({width:1300}).toPNG());
  }
  wc.once('did-finish-load',async()=>{
    try{
      for(let i=0;i<32;i++){
        await wait(1000);
        const state=await read("({connected:!!document.querySelector('#connPill.on'),rows:document.querySelectorAll('#matches .match-row').length,profile:!!document.querySelector('.w22-art'),waiting:!!document.querySelector('.client-wait')})");
        if(i%10===0)console.log(state);
        if(state.profile && state.connected){
          await wait(2500); await snap('home');
          await read("document.querySelector('#w22-charts')?.scrollIntoView()");
          await snap('charts');
          console.log('LIVE',state);
          break;
        }
        if(i===30)await snap('status');
      }
      await read("document.querySelector('#themeTab').click()");
      await snap('settings');
      await read("document.querySelector('[data-tab=ongoing]').click()");
      await wait(1300);
      await snap('waiting');
      for (const stage of ['playins','groups','finals']){
        await read(`RS.theme.syncFromSettings({stage:'${stage}'},false);document.querySelector('[data-tab=profile]').click()`);
        await snap(stage);
        await read("document.querySelector('[data-tab=ongoing]').click()");
        await snap(stage+'-waiting');
      }
    }finally{app.quit()}
  });
});
require('../main');
