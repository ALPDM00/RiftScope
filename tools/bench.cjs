// node tools/bench.cjs [baseline|A|B] [iterations] [sleep seconds]
const fs=require('fs'), path=require('path'), cp=require('child_process');
const group=process.argv[2] || 'B', count=Number(process.argv[3]||1), delay=Number(process.argv[4]||35);
const root=path.resolve(__dirname,'..'), dir=fs.mkdtempSync(path.join(root,'.build','bench-'));
const source=group==='baseline'?path.join(root,'.build'):root;
for(const file of ['ui','src','preload.js','package.json','test/mock.js']) fs.cpSync(path.join(source,file),path.join(dir,file),{recursive:true});
const seed=path.join(dir,'data/ddragon');
fs.cpSync(path.join(root,'data/ddragon'),seed,{recursive:true,filter:f=>!f.includes('.tmp')});
const meta=path.join(seed,'meta.json');
fs.writeFileSync(meta,JSON.stringify({...JSON.parse(fs.readFileSync(meta)),fetchedAt:Date.now()}));
let entry=fs.readFileSync(path.join(source,'main.js'),'utf8').replace(/\r\n/g,'\n').replace('const ROOT = __dirname;', "app.setPath('userData',path.join(__dirname,'profile')); const ROOT = __dirname;")
.replace('createMainWindow();\n    if (','createMainWindow();\n    runCheck();\n    if (');
if(process.env.BENCH_GPU==='1') fs.writeFileSync(path.join(dir,'data/settings.json'),JSON.stringify({memorySaver:false}));
fs.mkdirSync(path.join(dir,'profile'));
if(!entry.includes('runCheck();'))throw Error('entry hook');
async function runCheck(){
  const sleep=ms=>new Promise(r=>setTimeout(r,ms)), start=Number(process.env.START_TIME);
  const log=data=>fs.appendFileSync(path.join(ROOT,'results.jsonl'),JSON.stringify({ms:Date.now()-start,...data})+'\n');
  const wait=async fn=>{for(let i=0;i<250;i++){if(await fn())return;await sleep(40)}throw Error(String(fn))};
  const js=s=>mainWin.webContents.executeJavaScript(s);
  const sample=stage=>{
    const tree=app.getAppMetrics();
    const ids=tree.map(p=>p.pid).join(',');
    const ps='(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -in @('+ids+') } | Measure-Object WorkingSetPrivate -Sum).Sum';
    const priv=Number(require('child_process').execFileSync('powershell.exe',['-NoProfile','-Command',ps],{windowsHide:true}).toString().trim());
    const sum=key=>Math.round(tree.reduce((a,p)=>a+p.memory[key],0)/1024*10)/10;
    log({stage,tree:tree.map(p=>[p.type,Math.round(p.memory.privateBytes/1024)]),privateWsMiB:priv?Math.round(priv/104857.6)/10:null,processes:tree.length,privateMiB:sum('privateBytes'),wsSumMiB:sum('workingSetSize'),cpu:tree.reduce((a,p)=>a+p.cpu.percentCPUUsage,0)});
  };
  try {
    await new Promise(resolve=>mainWin.once('ready-to-show',resolve));
    log({event:'ready-to-show'});
    if(process.env.LONG==='1'){
      await sleep(process.env.GROUP==='layout'?1500:495);
      log({layer:await js("document.querySelector('#splash')?.className || 'removed'")});
      fs.writeFileSync(path.join(ROOT,'intro.png'),(await mainWin.webContents.capturePage()).resize({width:900}).toPNG());
    }
    await wait(()=>js("!!document.querySelector('#builds .loadout-table strong')"));
    log({event:'mock-home'});
    if(process.env.LONG!=='1')return app.exit(0);
    if(process.env.GROUP==='layout'){
      const shot=async name=>fs.writeFileSync(path.join(ROOT,name+'.png'),(await mainWin.webContents.capturePage()).resize({width:1140}).toPNG());
      await wait(()=>js("!document.getElementById('splash')"));
      log({event:'intro-end'});
      await js("document.querySelector('#view').innerHTML='<div class=\"empty-state profile-wait\">'+RS.worlds.ident()+'<b>正在加载 观峡测试 的战绩…</b></div>'");
      await sleep(800);
      log({centers:await js("['.profile-wait .w22-ident','.profile-wait b'].map(q=>{const r=document.querySelector(q).getBoundingClientRect();return r.x+r.width/2})")});
      await shot('wait');
      backend.mockTrigger('ongoing');
      await wait(()=>js("document.querySelectorAll('.quick-grade').length===5"));
      for(const [width,height] of [[1440,920],[1140,700]]){
        mainWin.setContentSize(width,height);
        await sleep(900);
        log({width,layout:await js("(()=>{const q=s=>document.querySelector(s).getBoundingClientRect();return [q('.quick-person>b').bottom,q('.current-champ').top,q('.qcell .rst').width,q('.qcell .cico').width,q('.qcell .cico').height,q('.quick-table').bottom,document.querySelector('#main').scrollWidth-innerWidth,document.querySelector('.quick-grade').textContent]})()")});
        await shot('live'+width);
      }
      return app.exit(0);
    }
    if(process.env.GROUP==='themes'){
      for(const theme of ['studio-bold','quantized-line-field','night-radio','swiss-poster','worlds-2022']){
        await js("document.querySelector('#themeTab').click()");
        await sleep(500);
        await js("document.querySelector('.ts-theme[data-theme="+theme+"]').click()");
        await sleep(1200);
        const actual=await js("RS.api.getSettings().then(s=>[RS.theme.current,s.theme.theme,document.querySelectorAll('[data-act=open-match]').length])");
        log({theme,actual});
        if(actual[0]!==theme||actual[1]!==theme||!actual[2])throw Error(theme);
        fs.writeFileSync(path.join(ROOT,theme+'.png'),(await mainWin.webContents.capturePage()).resize({width:900}).toPNG());
      }
      return app.exit(0);
    }
    await wait(()=>!startupWindow); await sleep(2000);
    if(process.env.GROUP==='screens'){
      if(mainWin.isMaximized())mainWin.unmaximize();
      mainWin.setContentSize(1440,940);
      const shot=async name=>{
        await sleep(1600);
        const page=await mainWin.webContents.capturePage();
        for(const width of [1440,490]) fs.writeFileSync(path.join(ROOT,name+'-'+width+'.png'),page.resize({width,quality:'best'}).toPNG());
      };
      await shot('home');
      await js("document.querySelector('[data-act=open-match]').click()");
      await shot('match');
      await js("document.querySelector('#themeTab').click()");
      await shot('themes');
      backend.mockTrigger('ongoing');
      await shot('live');
      return app.exit(0);
    }
    if(process.env.GROUP==='resume'){
      const original=mainWin, maximized=mainWin.isMaximized();
      await js("document.querySelector('#settingsTab').click()");
      await wait(()=>js("!!document.querySelector('[data-render=eco]')"));
      for(const mode of ['gpu','eco']){
        await js("document.querySelector('[data-render="+mode+"]').click()");
        await wait(()=>store.getSettings().memorySaver===(mode==='eco'));
      }
      await js("document.querySelector('.grade-editor input').value='test'");
      toTray(); armSleep(50);
      await sleep(900);
      if(mainWin!==original || snapshot) throw Error('lost draft');
      wake();
      await js("const field=document.querySelector('.grade-editor input');field.value=field.defaultValue;document.querySelector('#searchInput').value='demo'");
      toTray(); armSleep(50); wake();
      await sleep(400);
      if(mainWin!==original || sleeping)throw Error('late sleep');
      toTray(); armSleep(50);
      await wait(()=>!mainWin);
      wake();
      await wait(()=>mainWin && ready && js("document.querySelector('#searchInput').value==='demo' && !!document.querySelector('[data-render=eco]')"));
      if(maximized!==mainWin.isMaximized() || startupWindow) throw Error('window state');
      log({event:'resume',maximized,settings:true,search:true,draft:true,cancel:true});
      return app.exit(0);
    }
    sample('home');
    if(process.env.GROUP==='B')toTray();else mainWin.minimize();
    if(Number(process.env.DELAY)>60){ await sleep(35000); sample('35s'); await sleep((Number(process.env.DELAY)-35)*1000); } else await sleep(Number(process.env.DELAY)*1000);
    sample('background');
    if(process.env.GROUP==='B'){
      if(mainWin)throw Error('window retained');
      backend.mockTrigger('postgame');
      await wait(()=>[...popups.values()].some(p=>p.kind==='postgame'&&p.ready));
      const list=[...popups.values()].filter(p=>p.kind==='postgame');
      if(mainWin || list.length!==1)throw Error('popup count');
      const p=list[0], t=Date.now();
      await p.win.webContents.executeJavaScript("window.rift.invoke('popup:action',{action:'open-match',payload:{gameId:"+p.payload.detail.gameId+"}})");
      await wait(()=>mainWin && ready && js("!!document.querySelector('#view .scoreboard, #view .detail, #view .match-detail, #view .d-head, #view [data-act=detail-back]')"));
      log({event:'detail',wakeMs:Date.now()-t,popups:list.length,splash:await js("!!document.querySelector('#splash')")});
      await sleep(600);
      fs.writeFileSync(path.join(ROOT,'detail.png'),(await mainWin.webContents.capturePage()).resize({width:900}).toPNG());
    }
    app.exit(0);
  }catch(e){log({error:String(e)});app.exit(1)}
}
fs.writeFileSync(path.join(dir,'main.js'),entry+'\n'+runCheck.toString());
console.log(dir);
for(let i=1;i<=count;i++){
 const p=cp.spawnSync(path.join(root,'runtime/electron.exe'),[dir,'--host-resolver-rules=MAP * ~NOTFOUND'],{env:{...process.env,RIFTSCOPE_MOCK:'1',RIFTSCOPE_E2E:'',RIFTSCOPE_SMOKE:'',LONG:String(+(i===count)),GROUP:group,DELAY:String(delay),START_TIME:String(Date.now())},timeout:(delay+50)*1000,windowsHide:true});
 if(p.status!==0){console.error(p.status,p.error,p.stderr?.toString().slice(-600));process.exitCode=1;break}
}
console.log(fs.readFileSync(path.join(dir,'results.jsonl'),'utf8'));

