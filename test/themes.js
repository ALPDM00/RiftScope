const assert = require('node:assert/strict');

module.exports = async function testThemes(page, sleep) {
  for (const theme of ['worlds-2022', 'studio-bold', 'quantized-line-field', 'night-radio', 'swiss-poster']) {
    await page.click('#themeTab');
    assert.equal(await page.eval("return !!document.querySelector('#view .ts-page') && !document.querySelector('#view .profile-page, .overlay.show')"), true);
    assert.equal(await page.eval(`
      const checked = document.querySelector('.ts-theme[aria-checked=true]');
      return checked?.dataset.theme === RS.theme.current &&
        document.querySelector('.ts-mode[aria-pressed=true]')?.dataset.mode === RS.theme.mode &&
        (RS.theme.current === 'worlds-2022' ? !document.querySelector('#tsColor') : document.querySelector('#tsHex').textContent === RS.theme.accent) &&
        getComputedStyle(checked.querySelector('.ts-check')).visibility === 'visible';
    `), true);
    await page.click('#settingsTab');
    await page.click('.rating-options [data-rating="'+(theme==='night-radio'?'comic':'horse')+'"]');
    assert.equal(await page.eval("return RS.theme.gradeName('D')"),theme==='night-radio'?'泉水股东':'纯牛马');
    await page.shot('settings-' + await page.eval('return RS.theme.current'));
    await page.click('#themeTab');
    await page.click('.ts-theme[data-theme="' + theme + '"]');

    await sleep(950);
    assert.equal(await page.eval("return RS.api.getSettings().then(s => s.theme.theme)"), theme);
    assert.equal(await page.eval(`
      const top = s => document.querySelector(s).getBoundingClientRect().top;
      return Math.max(top('#matches'),top('#chartCard, .charts')) < top('#heroes') && (document.querySelector('#chartCard') ? !document.querySelector('#builds') : top('#heroes') < top('#builds'));
    `), true);
    const result = await page.eval(`
      const q = s => document.querySelector(s);
      return {theme: RS.theme.current, active: q('.tab.active')?.dataset.tab,
        rows: document.querySelectorAll('[data-act="open-match"]').length,
        stats: document.querySelectorAll('.stat').length,
        charts: document.querySelectorAll('.chart svg').length,

        width: [q('#main').scrollWidth, q('#main').clientWidth],
        canvas: q('#heroCanvas')?.width, search: q('#searchBtn').getBoundingClientRect().right,
        invalid: /NaN|undefined/.test(q('#view').innerHTML)};
    `);
    console.log(result, page.issues.slice(0, 3));
    assert.ok(await page.eval("return !document.querySelector('#matches .arrow') && parseFloat(getComputedStyle(document.querySelector('#matches .res')).fontSize)>=20"));
    await page.shot(theme);
    if (theme === 'worlds-2022') {
      await checkWorlds(page, sleep);
      assert.equal(await page.eval(`
        const q = sel => document.querySelector(sel);
        const fits = el => el.scrollWidth <= el.clientWidth + 1;
        const emblems = [...document.querySelectorAll('.w22-emblem img')];
        return emblems.length === 2 && emblems.every(el => el.naturalWidth > 0) &&
          q('.tabbar').getBoundingClientRect().right <= q('.win-controls').getBoundingClientRect().left &&
          [q('.tabbar'), q('.hero'), q('.stats'), ...document.querySelectorAll('#matches .match-row, #matches .items')].every(fits);
      `), true);
      await page.click('.w22-run button:last-child');
      assert.equal(await page.eval("return document.activeElement.id"), 'w22-match-0');
      await page.click('[data-target="w22-charts"]');
      assert.equal(await page.eval("return document.activeElement.id"), 'w22-charts');
      await sleep(800);
      await page.eval("document.getElementById('main').scrollTop=0");
    }
    if (page.movePointer) {
      const initial = await page.eval('return RS.theme.mode');
      for (const mode of [initial === 'dark' ? 'light' : 'dark', initial]) {
        await page.eval(`RS.theme.syncFromSettings({mode:'${mode}'}, true)`);
        await sleep(250);
        const pos = await page.eval(`
          const row = document.querySelector('[data-act=open-match]');
          row.scrollIntoView({block:'center'});
          return Math.round(row.getBoundingClientRect().top + 20);
        `);
        page.movePointer(300,pos);
        await sleep(420);
        await page.shot('hover-' + theme + '-' + mode);
        assert.ok(await page.eval(`return !!document.querySelector('[data-act=open-match]:hover') && !document.querySelector('.footbar')`));
        page.movePointer(4,4);
      }
      await page.eval("document.querySelector('#main').scrollTop=0");
    }
    if(theme==='quantized-line-field'){
      assert.equal(await page.eval("return document.querySelectorAll('.cc-tabs .cc-tab').length"),7);
      assert.ok(await page.eval(`
        const def=RS.linefield.CHART_DEFS.find(c=>c.key==='score');
        return [36.2,0,40,74.3].every(score=>{
          const d={recent:[{score,date:'01-01'},{score:100,date:'01-02'}]};
          const f=def.build(d).a;
          const points=[];
          const ctx=document.createElement('canvas').getContext('2d');
          ctx.arc=(x,y)=>points.push(y);
          def.decorate(ctx,{GX:140,GY:84,cell:5,plotX:0,plotY:0,W:700,H:420},d);
          return points.length===2 && points.every(y=>y>22 && y<388) &&
            f[Math.round(points[1]/5-.5)*140+132]>.9;
        });
      `));
      await page.click('[data-chart-tab=items]');
      await page.eval("document.querySelector('#chartCard').scrollIntoView({block:'center'})");
      await sleep(600);
      await page.shot('items-axis');
      await page.click('.cc-tabs [data-chart-tab=runes]');
      await page.click('#ccKinds [data-chart-tab=hex]');
      assert.ok(await page.eval("return !!document.querySelector('.cc-frequency li')"));
      await page.eval("document.querySelector('#chartCard').scrollIntoView({block:'center'})");
    }else{
    await page.click('[data-act=frequency][data-stat=hex]');
    assert.ok(await page.eval("return !document.querySelector('[data-kind=hex]').hidden && document.querySelector('[data-kind=runes]').hidden"));
    await page.click('[data-act=frequency][data-stat=runes]');
    await page.eval("document.querySelector('#builds').scrollIntoView()");
    }
    await sleep(450);
    if(theme==='quantized-line-field') assert.ok(await page.eval("return document.querySelectorAll('#ccIcons img').length===document.querySelectorAll('.cc-frequency li').length && document.querySelector('#ccIcons').offsetWidth>0"));
    await page.shot('mixed-' + theme);
    await page.eval("document.querySelector('#main').scrollTop=0");
    assert.equal(await page.eval(`
      const q = s => document.querySelector(s);
      const pill = q('#connPill').getBoundingClientRect(), input = q('#searchInput').getBoundingClientRect();
      return !q('.hero').innerText.includes('艾欧尼亚') && pill.right <= input.left && input.left - pill.right < 20 &&
        Math.abs(pill.top + pill.height / 2 - input.top - input.height / 2) < 2;
    `), true);
    // 拦截测试窗口的剪贴板请求，避免覆盖系统剪贴板。
    await page.eval("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async id=>{window.copiedId=id}}})");
    await page.click('[data-act="copy-id"]');
    assert.equal(await page.eval("return window.copiedId"), '观峡测试#HN1');
    assert.equal(await page.eval("return document.querySelector('[data-act=copy-id]').textContent"), '已复制');
    await page.eval("delete navigator.clipboard");
    if (theme === 'night-radio') {
      await page.click('[data-tab=report]');
      for (const period of ['week','month','year']) {
        await page.click('[data-act=open-report][data-period='+period+']');
        assert.ok(await page.waitFor('report '+period, '/本人回来|村口|全勤|人也交了|分红/.test(document.querySelector("#repFrame")?.srcdoc)',5000));
        await sleep(300);
        await page.shot('rating-'+period);
        await page.click('[data-act=close-modal]');
      }
      await page.click('[data-tab=profile]');
    }
    if (theme === 'studio-bold') {
      await page.eval("document.querySelector('.filter-head').scrollIntoView({block:'center'})");
      await page.shot('studio-filter');
      assert.equal(await page.eval(`
        const q = s => document.querySelector(s);
        return q('.filter-head button').scrollHeight <= q('.filter-head button').clientHeight &&
          q('.chart:last-child').offsetWidth === q('.charts').offsetWidth &&
          q('.cmp table').offsetWidth >= q('.cmp table').parentElement.clientWidth - 1;
      `),true);
      await page.eval("document.querySelector('.chart:last-child').scrollIntoView()");
      await page.shot('studio-compare');
    }
    await page.click('[data-tab="ongoing"]');
    assert.ok(await page.eval("return RS.util.reducedMotion() || document.querySelector('#view').getAnimations().length > 0"));
    const loader = {'worlds-2022':'worlds','night-radio':'waveform','studio-bold':'square','quantized-line-field':'waveform','swiss-poster':'hatch'}[theme];
    if (theme === 'worlds-2022') {
      for (const ms of [650,2150,4050]) {
        assert.equal(await page.eval(`const animations = document.querySelector('.ongoing-empty .w22-ident').getAnimations({subtree:true});
          animations.forEach(a=>{ a.pause(); a.currentTime=${ms} });
          return animations.length === 1 && !!document.querySelector(".ongoing-empty worlds-motion canvas")`),true);
        await page.shot('loading-worlds-' + ms);
      }
    } else {
      assert.equal(await page.eval(`return document.querySelector('.ongoing-empty .rs-ldr-${loader}').getAnimations({subtree:true}).length > 0`),true);
      await page.shot('loading-' + loader);
    }
    await page.click('[data-tab="profile"]');
    if (theme === 'quantized-line-field' && result.canvas) {
      await page.eval("document.querySelector('#chartCard').scrollIntoView({block:'center'})");
      await sleep(450);
      await page.shot('field-chart');
      for (const tab of ['score','rungs','damage','compare','barcode']) {
        await page.click('[data-chart-tab="' + tab + '"]');
        await sleep(500);
        if(tab==='score'||tab==='damage') await page.shot('axis-'+tab);
        console.log(await page.eval("return document.querySelector('#chartTitle').innerText"));
      }
    }
    if (theme !== 'quantized-line-field') {
      assert.equal(result.charts, 4);
      await page.eval("document.querySelector('.charts').scrollIntoView()");
      await page.shot(theme + '-charts');
    } else {
      assert.ok(result.canvas);
      assert.equal(await page.eval(`
        const sections = ['#fieldCard','.stats','.ranks','#chartCard','#matches'].map(s => document.querySelector(s).getBoundingClientRect());
        return sections.every((rect,i) => !i || rect.top >= sections[i-1].bottom);
      `), true);
    }
    assert.equal(result.active, 'profile');
    assert.equal(result.width[0], result.width[1]);
    assert.equal(result.theme, theme);
    assert.equal(result.rows, 20);
    assert.equal(result.stats, 5);
    assert.equal(result.invalid, false);
    await page.click('[data-act="mode"][data-mode="ranked"]');
    assert.equal(await page.eval("return !!document.querySelector('[data-mode=ranked].on') && !/NaN|undefined/.test(document.querySelector('#view').innerHTML)"), true);
    assert.ok(await page.eval(`return !!document.querySelector('#builds [data-kind=runes],[data-chart-tab=runes]')`));
    await page.click('[data-act="mode"][data-mode="aram"]');
    if(theme==='quantized-line-field') await page.click('[data-chart-tab=hex]');
    assert.ok(await page.eval(`document.querySelector('#builds,#chartCard').scrollIntoView({block:'center'});
      return !!document.querySelector('.cc-frequency li, #builds [data-kind=hex] strong') && !document.querySelector('#builds [data-kind=runes]')`));
    await sleep(350);
    await page.shot('freq-' + theme);
    assert.ok(await page.eval(`return [...document.querySelectorAll('.loadout-table:not([hidden])')].every(t=>{
      const h = [...t.querySelectorAll('.frequency-bar')].map(el=>el.getBoundingClientRect().height);
      return h[0]>0 && h.every((v,i)=>v>0 && (!i||h[i-1]>=v));
    })`));
    await page.click('[data-act="open-match"]');
    await page.waitFor('damage ranking', '!!document.querySelector(".player-damage")', 3000);
    await sleep(350);
    await page.shot('detail-' + theme);
    assert.ok(await page.eval(`document.querySelector('.score-panel').scrollIntoView();
      return document.querySelectorAll('.squad').length === 2 && document.querySelectorAll('.prow[data-act=view-profile]').length === 10 && !document.querySelector('.prow button')`));
    await sleep(350);
    await page.shot('board-' + theme);
    assert.ok(await page.eval(`return [...document.querySelectorAll('.score-board .aug')].every(x=>x.dataset.tier)`));
    for (const key of ['damageTaken', 'totalHeal','damage']) {
      await page.click('[data-metric="' + key + '"]');
      assert.equal(await page.eval(`
        if (!RS.util.reducedMotion() && !document.querySelector('#matchRanking').getAnimations({subtree:true}).length) return false;
        const widths = [...document.querySelectorAll('.player-damage .fill')].map(el => parseFloat(el.style.width));
        return document.querySelector('[data-metric][aria-pressed=true]').dataset.metric === '${key}' &&
          widths[0] === 100 && widths.every((w,i) => !i || w <= widths[i-1]);
      `), true);
    }
    if (theme === 'quantized-line-field') {
      await sleep(10300);
      assert.equal(await page.eval("return document.querySelector('[data-metric][aria-pressed=true]').dataset.metric"), 'damageTaken');
      await page.shot('ranking-taken');
    }
    const detail = await page.eval(`
      const q = s => document.querySelector(s);
      const fills = Array.from(document.querySelectorAll('.player-damage .fill'));
      const augments = Array.from(document.querySelectorAll('.augment-list .aug'));
      return {
        me: q('.board .badge-pill')?.textContent,
        mine: q('.dmg-player strong')?.textContent,
        sides: new Set(fills.map(x => getComputedStyle(x).backgroundColor)).size,
        players: fills.length, names: augments.length,
        invalid: augments.some(x => /未知|#|^\\d+$/.test(x.textContent))
      };
    `);
    assert.deepEqual(detail, { me: '我', mine: '我', sides: 2, players: 10, names: 33, invalid: false });
    await page.click('[data-act="detail-back"]');
    if (theme === 'studio-bold') {
      await page.click('[data-act="mode"][data-mode="arena"]');
      await page.click('[data-act="open-match"]');
      assert.ok(await page.waitFor('arena', '!!document.querySelector(".board .aug")', 3000));
      assert.equal(await page.eval(`
        return !document.querySelector('.dmg-player b') && !document.querySelector('.board').innerText.includes('未知强化');
      `), true);
      await page.click('[data-act="detail-back"]');
    }
    await page.click('[data-act="mode"][data-mode="all"]');
    await page.click('[data-tab="detail"]');
    assert.equal(await page.eval("return document.querySelector('.tab.active').dataset.tab"), 'detail');
    assert.deepEqual(page.issues, []);
    if (theme === 'quantized-line-field') {
      await page.click('[data-tab="profile"]');
      await page.click('[data-act="mode"][data-mode="aram"]');
      await page.click('#themeTab');
      await page.click('.ts-sw[data-accent="#10B981"]');
      await page.click('.ts-mode[data-mode="dark"]');
      await sleep(300);
      const expected = { theme, rating:'horse', accent: '#10B981', mode: 'dark' };
      assert.deepEqual(await page.eval('return RS.api.getSettings().then(s => s.theme)'), expected);
      await page.eval("localStorage.removeItem('riftscope.theme'); setTimeout(() => location.reload(), 50);");
      await sleep(1400);
      assert.deepEqual(await page.eval("return {theme:RS.theme.current,rating:RS.theme.settings.rating,accent:RS.theme.accent,mode:RS.theme.mode}"), expected);
      assert.equal(await page.eval("return document.querySelector('[data-act=mode].on').dataset.mode"), 'aram');
      await page.shot('restored-line-field');
      await page.click('[data-act="mode"][data-mode="all"]');
    }
    if (theme === 'swiss-poster') {
      const name = await page.eval("return document.querySelector('.prow:not(.me) .player-name b').title");
      await page.click('.prow:not(.me) .identity');
      assert.ok(await page.waitFor('player profile', '!!document.querySelector(".profile-page .hero")', 5000));
      const view = await page.eval("return document.querySelector('.hero').textContent");
      assert.ok(view.includes(name.split('#')[0]), view);
    }
  }
};

async function checkWorlds(page, sleep) {
  const stages = ['playins','groups','knockouts','finals'];
  const expected = ['#321BDD','#F2F2F2','#181818','#D6B598'];
  const mode = await page.eval('return RS.theme.mode');
  assert.equal(await page.eval(`return [...document.querySelectorAll('.w22-art img')].filter(i=>i.naturalWidth > 0).length`), 5);
  for (let i=0; i<4; i++) {
    const key = stages[i];
    await page.click('#themeTab');
    await sleep(740);
    assert.equal(await page.eval("return document.querySelectorAll('[data-preset]').length"),5);
    if (!i) await page.shot('worlds-presets');
    await page.click('[data-preset="' + key + '"]');
    await sleep(300);
    assert.equal(await page.eval("return RS.api.getSettings().then(s=>s.theme.stage)"),key);
    assert.equal(await page.eval("return RS.theme.accent"),expected[i]);
    assert.equal(await page.eval("return !document.querySelector('.ts-mode-row').offsetHeight && !document.querySelector('#tsColor')"),true);
    await page.shot('preset-' + key);
    await page.click('[data-tab=profile]');
    await sleep(650);
    assert.equal(await page.eval("return document.querySelectorAll('.w22-art button').length"),0);
    assert.equal(await page.eval("return document.querySelector('#main').scrollWidth <= document.querySelector('#main').clientWidth"),true);
    await page.shot('profile-' + key);
  }
  await page.click('#themeTab');
  await page.click('[data-preset=default]');
  assert.equal(await page.eval("return RS.theme.stage === '' && !!document.querySelector('.ts-mode-row').offsetHeight"),true);
  assert.equal(await page.eval("return RS.theme.mode"),mode);
  for (const m of [mode === 'dark' ? 'light' : 'dark', mode]) {
    await page.click('.ts-mode[data-mode="' + m + '"]');
    await page.click('[data-tab=profile]');
    await sleep(380);
    const fills = await page.eval("return [...new Set([...document.querySelectorAll('.chart:first-child svg rect')].map(el=>getComputedStyle(el).fill))].sort()");
    assert.deepEqual(fills, ['rgb(214, 181, 152)','rgb(50, 27, 221)']);
    await page.eval("document.querySelector('#w22-charts').scrollIntoView()");
    await sleep(350);
    await page.shot('worlds-chart-' + m);
    if (m !== mode) await page.click('#themeTab');
  }
  await page.eval("document.getElementById('main').scrollTop=0");

  await sleep(600);
}
