'use strict';

// 离线自测脚本：由 main.js 在 RIFTSCOPE_E2E=1 时从主进程驱动界面并抓图。
// 结果写入 data/e2e/report.json，截图写入 data/e2e/*.png（导出文件在 RIFTSCOPE_E2E_SAVE_DIR）。

const fs = require('fs');
const path = require('path');

async function run(ctx) {
  const { app, getMainWin, getBackend, store, popups, DATA_DIR } = ctx;
  const outDir = path.join(DATA_DIR, 'e2e');
  const exportDir = process.env.RIFTSCOPE_E2E_SAVE_DIR || path.join(outDir, 'export');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(exportDir, { recursive: true });
  const report = { startedAt: new Date().toISOString(), steps: [], issues: [], shots: [], exports: [] };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const win = getMainWin();
  const hooked = new WeakSet();

  function hook(wc, tag) {
    if (!wc || hooked.has(wc)) return;
    hooked.add(wc);
    wc.on('console-message', (...args) => {
      let level, message, line, source;
      if (args[0] && typeof args[0] === 'object' && typeof args[0].message === 'string') {
        level = args[0].level; message = args[0].message; line = args[0].lineNumber; source = args[0].sourceId;
      } else { level = args[1]; message = args[2]; line = args[3]; source = args[4]; }
      const isErr = level === 3 || level === 'error';
      if (isErr) {
        report.issues.push(`[console:${tag}] ${String(message).slice(0, 500)} @${String(source || '').split(/[\\/]/).pop()}:${line == null ? '' : line}`);
      } else if (/Content Security Policy|Refused to|ERR_/.test(String(message))) {
        report.issues.push(`[warn:${tag}] ${String(message).slice(0, 300)}`);
      }
    });
    wc.on('render-process-gone', (e, d) => report.issues.push(`[gone:${tag}] ${JSON.stringify(d)}`));
    wc.on('preload-error', (e, p, err) => report.issues.push(`[preload:${tag}] ${p}: ${err && err.message}`));
    wc.on('did-fail-load', (e, code, desc, url) => report.issues.push(`[fail-load:${tag}] ${code} ${desc} ${url}`));
  }

  hook(win.webContents, 'main');
  const hookPoller = setInterval(() => {
    for (const [, p] of popups) if (p.win && !p.win.isDestroyed()) hook(p.win.webContents, p.kind);
  }, 150);

  async function js(w, code) {
    try {
      const r = await Promise.race([
        w.webContents.executeJavaScript(`(function(){ try { ${code} } catch (e) { return { __err: String((e && e.stack) || e) }; } })()`, true),
        sleep(12000).then(() => ({ __err: 'js_timeout: ' + String(code).replace(/\s+/g, ' ').slice(0, 80) })),
      ]);
      if (r && r.__err && String(r.__err).startsWith('js_timeout')) prog('js-timeout ' + String(code).replace(/\s+/g, ' ').slice(0, 90));
      return r;
    } catch (e) {
      return { __err: String((e && e.message) || e) };
    }
  }

  async function click(w, selector, idx = 0) {
    return js(w, `const els = document.querySelectorAll(${JSON.stringify(selector)}); const el = els[${idx}]; if (!el) return { ok: false, count: els.length }; el.scrollIntoView({ block: 'center', inline: 'center' }); el.click(); return { ok: true, count: els.length, text: String(el.innerText || el.value || '').slice(0, 60) };`);
  }

  async function waitFor(label, fn, timeout = 15000, interval = 250) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try {
        const v = await fn();
        if (v) return v;
      } catch (_) {}
      await sleep(interval);
    }
    report.issues.push(`[timeout] ${label}`);
    report.steps.push({ step: label, timeout: true, afterMs: Date.now() - t0 });
    prog('timeout ' + label);
    return null;
  }

  const prog = (s) => { try { fs.appendFileSync(path.join(outDir, 'progress.log'), `${new Date().toISOString().slice(11, 19)} ${s}\n`); } catch (_) {} };

  async function shot(w, name) {
    await sleep(200);
    try {
      prog('shot:' + name);
      const img = await Promise.race([
        w.webContents.capturePage(),
        sleep(15000).then(() => null),
      ]);
      if (!img) { report.issues.push(`[shot-timeout:${name}]`); prog('shot-timeout:' + name); return null; }
      const file = path.join(outDir, `${name}.png`);
      fs.writeFileSync(file, img.toPNG());
      const size = img.getSize();
      report.shots.push({ name, file, w: size.width, h: size.height, empty: img.isEmpty() });
      return file;
    } catch (e) {
      report.issues.push(`[shot:${name}] ${e.message}`);
      return null;
    }
  }

  async function step(label, fn) {
    prog('start ' + label);
    try {
      const data = await fn();
      report.steps.push({ step: label, data });
      prog('done ' + label);
      return data;
    } catch (e) {
      report.issues.push(`[step:${label}] ${(e && e.stack) || e}`);
      report.steps.push({ step: label, error: String((e && e.message) || e) });
      prog('error ' + label + ' ' + ((e && e.message) || e));
      return null;
    }
  }

  const domStats = (w) => js(w, `
    const q = (s) => document.querySelectorAll(s).length;
    const imgs = [...document.querySelectorAll('img')];
    return {
      view: document.getElementById('view') ? document.getElementById('view').className : '',
      charts: q('#view .chart, #chartCanvas'), svgs: q('#view .chart svg'), rankCards: q('#view .rank, #view .hero-side .field'),
      matchRows: q('#view [data-act="open-match"]'), tableRows: q('#view table tbody tr'), emptyStates: q('#view .empty-state'),
      quickRows: q('#view .quick-row'), watchCards: q('.watch-card'),
      boards: q('#view .score-board .prow'), dmgBars: q('#view .dmg-bars > *'),
      imgs: imgs.length, broken: q('img.is-broken'), loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflowX: document.body.scrollWidth - document.body.clientWidth,
      overlay: document.getElementById('overlay') ? document.getElementById('overlay').classList.contains('show') : null,
      toast: [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | '),
      conn: (document.getElementById('connText') || {}).innerText || '',
      text: (document.getElementById('view') || document.body).innerText.replace(/\\s+/g, ' ').slice(0, 700),
    };
  `);

  async function waitPopup(kind, timeout = 8000) {
    let found = null;
    await waitFor(`popup:${kind}`, () => {
      for (const [, p] of popups) {
        if (p.kind === kind && p.win && !p.win.isDestroyed() && p.win.webContents && !p.win.webContents.isLoading()) { found = p; return true; }
      }
      return false;
    }, timeout, 120);
    if (found) await sleep(500);
    return found;
  }

  async function waitExport(ext, namePart, timeout = 20000) {
    let file = null;
    await waitFor(`export:${ext}`, () => {
      let names = [];
      try { names = fs.readdirSync(exportDir); } catch (_) {}
      const hit = names.find((n) => n.endsWith(`.${ext}`) && (!namePart || n.includes(namePart)));
      if (hit) { file = path.join(exportDir, hit); return true; }
      return false;
    }, timeout, 300);
    if (file) {
      const st = fs.statSync(file);
      report.exports.push({ file, size: st.size });
      await sleep(600);
    }
    return file;
  }

  // ── 1. 主页 ─────────────────────────────────────────────────────
  await sleep(1500);
  await waitFor('boot charts', () => js(win, `return !!document.querySelector('#view .chart svg, #chartCanvas')`), 20000);
  await sleep(1500);
  await step('01-profile', async () => {
    const st = await domStats(win);
    await shot(win, '01-profile');
    return st;
  });

  await step('02-profile-modes', async () => {
    const out = {};
    for (const m of ['ranked', 'aram', 'arena']) {
      await click(win, `[data-act="mode"][data-mode="${m}"]`);
      await sleep(900);
      const st = await domStats(win);
      out[m] = { charts: st.charts, matchRows: st.matchRows, emptyStates: st.emptyStates, text: st.text.slice(0, 260) };
      await shot(win, `02-profile-${m}`);
    }
    await click(win, '[data-act="mode"][data-mode="all"]');
    await sleep(700);
    return out;
  });

  // ── 2. 评分设置（E2）────────────────────────────────────────────
  await step('03-settings', async () => {
    await click(win, '[data-act="open-settings"]');
    await sleep(800);
    const info = await js(win, `return { sliders: document.querySelectorAll('#overlay input[data-score]').length, ranges: document.querySelectorAll('#overlay input[type="range"]').length, saved: !!document.getElementById('overlay .modal'), text: (document.getElementById('overlayContent') || {}).innerText.replace(/\\s+/g, ' ').slice(0, 400) }`);
    await shot(win, '03-settings');
    await js(win, `const el = document.querySelector('#overlay input[data-score]'); if (el) { el.value = String(Number(el.value) + 10); el.dispatchEvent(new Event('input', { bubbles: true })); } return true;`);
    await sleep(600);
    const preview = await js(win, `return { prev: (document.getElementById('prevScore') || {}).textContent, grade: (document.getElementById('prevGrade') || {}).textContent, diff: (document.getElementById('prevDiff') || {}).textContent, wsum: (document.getElementById('wSum') || {}).textContent }`);
    await shot(win, '04-settings-preview');
    await click(win, '[data-act="score-reset"]');
    await sleep(400);
    await click(win, '[data-act="close-modal"]');
    await sleep(400);
    return { info, preview };
  });

  // ── 3. 记录：手动添加标记 ────────────────────────────────────────
  await step('05-records-add', async () => {
    await click(win, '.tab[data-tab="records"]');
    await sleep(900);
    const before = await domStats(win);
    await shot(win, '05-records-empty');
    await click(win, '[data-act="open-manual-add"]');
    await sleep(500);
    await js(win, `document.getElementById('manName').value = '夜航星#HN1'; document.getElementById('manRegion').value = 'HN1'; document.getElementById('manNote').value = '演示：老队友，见到提醒'; return true;`);
    await shot(win, '06-manual-add');
    await click(win, '[data-act="save-manual-add"]');
    await sleep(1400);
    const after = await domStats(win);
    await shot(win, '07-records-watched');
    await click(win, '[data-act="records-tab"][data-tab="freq"]');
    await sleep(600);
    await shot(win, '08-records-freq-before');
    return { before: { empty: before.emptyStates, text: before.text.slice(0, 160) }, after: { watchCards: after.watchCards, text: after.text.slice(0, 320) } };
  });

  // ── 4. 报告（周报）与导出 ────────────────────────────────────────
  await step('09-report-week', async () => {
    await click(win, '[data-act="open-report"][data-period="week"]');
    await waitFor('week report frame', () => js(win, `const b = document.getElementById('repCopyBtn'); return !!(document.getElementById('repFrame') && b && !b.disabled)`), 25000);
    await sleep(1200);
    await shot(win, '09-report-week');
    const info = await js(win, `const f = document.getElementById('repFrame'); let inside = {}; try { const d = f.contentDocument; inside = { title: (d.querySelector('.r-title, h1, .t') || {}).innerText || '', text: (d.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300), svgs: d.querySelectorAll('svg').length, height: d.documentElement.scrollHeight }; } catch (e) { inside = { err: String(e) }; } const w = document.getElementById('repFrameWrap'); return { period: (document.querySelector('#repFrame')?.contentDocument?.querySelector('header') || {}).innerText, title: (document.getElementById('repTitle') || {}).innerText, wrapH: w ? w.style.height : '', scaleW: w ? w.style.width : '', inside };`);
    return info;
  });

  await step('10-report-exports', async () => {
    const out = {};
    await js(win, `return RS.api.exportReport({kind:'html',html:document.querySelector('#repFrame').srcdoc,defaultName:document.querySelector('#repTitle').innerText,width:1080})`);
    out.html = await waitExport('html', '周报');
    await sleep(800);
    await js(win, `return RS.api.exportReport({kind:'png',html:document.querySelector('#repFrame').srcdoc,defaultName:document.querySelector('#repTitle').innerText,width:1080})`);
    out.png = await waitExport('png', '周报', 30000);
    await sleep(1200);
    await js(win, `return RS.api.exportReport({kind:'pdf',html:document.querySelector('#repFrame').srcdoc,defaultName:document.querySelector('#repTitle').innerText,width:1080})`);
    out.pdf = await waitExport('pdf', '周报', 30000);
    await sleep(1200);
    out.toast = await js(win, `return [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' | ')`);
    await shot(win, '10-report-week-after-export');
    await click(win, '[data-act="close-modal"]');
    await sleep(600);
    return out;
  });

  // ── 5. 模拟开局：局内速查 → 对局详情 ─────────────────────
  await step('11-ongoing-sr', async () => {
    await click(win, '.tab[data-tab="ongoing"]');
    await sleep(500);
    await shot(win, '11-ongoing-idle');
    getBackend().mockTrigger('ongoing');
    await waitFor('ongoing rows', () => js(win, `return document.querySelectorAll('#view .quick-row').length >= 5`), 12000);
    await waitFor('ongoing loaded', () => js(win, `return document.querySelectorAll('#view .qcell.win, #view .qcell.lose').length >= 25`), 12000);
    await sleep(900);
    const a = await domStats(win);
    await shot(win, '12-ongoing-team1');
    await click(win, '[data-act="ongoing-side"][data-side="teamTwo"]');
    await sleep(1400);
    const b = await domStats(win);
    await shot(win, '13-ongoing-team2');
    await click(win, '.tab[data-tab="ongoing"]');
    await sleep(300);
    return { team1: { rows: a.quickRows, cells: a.svgs, text: a.text.slice(0, 360) }, team2: { rows: b.quickRows, text: b.text.slice(0, 300) } };
  });

  await step('12-detail', async () => {
    // 回到我方视角后打开详情
    await click(win, '[data-act="ongoing-side"][data-side="teamOne"]');
    await sleep(800);
    const before = await domStats(win);
    await click(win, '#view .qcell[data-act="open-match"]', 2);
    await waitFor('detail board', () => js(win, `return document.querySelectorAll('#view .score-board .prow').length >= 8`), 12000);
    await waitFor('detail ranks', () => js(win, `return document.querySelectorAll('#view .score-board .rank-mini').length >= 8 && !/加载中|—/.test([...document.querySelectorAll('#view .score-board .rank-mini')].map(x => x.innerText).join(' '))`), 8000);
    await sleep(700);
    await shot(win, '14-detail');
    const st = await domStats(win);
    return { quickRowsBefore: before.quickRows, boards: st.boards, dmgBars: st.dmgBars, text: st.text.slice(0, 360) };
  });

  // ── 6. 模拟结束 → 结算弹窗 + 重逢提醒弹窗 ────────────────────────
  let postPopup = null;
  await step('13-postgame-popup', async () => {
    getBackend().mockTrigger('end');
    postPopup = await waitPopup('postgame', 9000);
    if (!postPopup) return { error: 'no postgame popup' };
    const w = postPopup.win;
    await waitFor('postgame ranks', () => js(w, `const t = [...document.querySelectorAll('#popBody .result-player .rank-mini')].map(x => x.innerText).join(' '); return t.length > 0 && !/加载中/.test(t)`), 9000);
    await sleep(1200);
    const info = await js(w, `const q=(s)=>document.querySelectorAll(s).length; return { boardRows: q('#popBody .result-player'), ssBox: q('#popBody .ss-box'), items: q('#popBody .result-player .items img'), rankText: [...document.querySelectorAll('#popBody .result-player .rank-mini')].slice(0, 4).map(x => x.innerText.replace(/\\s+/g,' ')), text: (document.getElementById('popBody').innerText || '').replace(/\\s+/g, ' ').slice(0, 500), broken: q('img.is-broken'), imgs: q('img') };`);
    await shot(w, '16-popup-postgame');
    return info;
  });

  await step('14-reminder-popup', async () => {
    const rem = await waitPopup('reminder', 8000);
    if (!rem) return { error: 'no reminder popup', popups: [...popups.values()].map((p) => p.kind) };
    const w = rem.win;
    await sleep(900);
    const info = await js(w, `const q=(s)=>document.querySelectorAll(s).length; return { hits: q('#popBody .rem-hit'), text: (document.getElementById('popBody').innerText || '').replace(/\\s+/g, ' ').slice(0, 500), title: (document.getElementById('popTitle') || {}).innerText };`);
    await shot(w, '17-popup-reminder');
    return info;
  });

  await step('15-close-popups', async () => {
    for (const [, p] of popups) {
      if (p.win && !p.win.isDestroyed()) {
        await click(p.win, '#popClose');
        await sleep(400);
      }
    }
    await sleep(900);
    const left = [...popups.values()].map((p) => p.kind);
    const st = await domStats(win);
    await shot(win, '18-main-after-postgame');
    // 回到记录页看常用玩家榜
    await click(win, '.tab[data-tab="records"]');
    await sleep(900);
    await click(win, '[data-act="records-tab"][data-tab="freq"]');
    await sleep(700);
    await shot(win, '19-records-freq');
    const rec = await domStats(win);
    return { popupsLeft: left, quickRows: st.quickRows, conn: st.conn, records: { rows: rec.tableRows, text: rec.text.slice(0, 360) } };
  });

  // ── 7. 斗魂竞技场（全员单列）─────────────────────────────────────
  await step('16-arena-ongoing', async () => {
    getBackend().mockTrigger('ongoing-arena');
    await waitFor('arena rows', () => js(win, `return document.querySelectorAll('#view .quick-row').length === 5`), 12000);
    await waitFor('arena cells', () => js(win, `return document.querySelectorAll('#view .qcell.win, #view .qcell.lose').length >= 40`), 12000);
    await sleep(800);
    const st = await domStats(win);
    await shot(win, '20-ongoing-arena');
    getBackend().mockTrigger('end');
    await sleep(2500);
    const kinds = [...popups.values()].map((p) => p.kind);
    return { rows: st.quickRows, text: st.text.slice(0, 300), popupKinds: kinds };
  });

  await step('17-close-arena-popups', async () => {
    await sleep(1200);
    const arenaPop = await waitPopup('postgame', 6000);
    if (arenaPop) await shot(arenaPop.win, '21-popup-postgame-arena');
    for (const [, p] of popups) {
      if (p.win && !p.win.isDestroyed()) { await click(p.win, '#popClose'); await sleep(350); }
    }
    await sleep(900);
    return { left: [...popups.values()].map((p) => p.kind) };
  });

  // ── 8. 月报 / 年报 ──────────────────────────────────────────────
  await step('18-report-month-year', async () => {
    const out = {};
    for (const period of ['month', 'year']) {
      await click(win, `[data-act="open-report"][data-period="${period}"]`);
      const ok = await waitFor(`${period} frame`, () => js(win, `const b = document.getElementById('repCopyBtn'); return !!(document.getElementById('repFrame') && b && !b.disabled)`), 20000);
      await sleep(1200);
      await shot(win, `22-report-${period}`);
      out[period] = await js(win, `const f = document.getElementById('repFrame'); let inside = {}; try { const d = f.contentDocument; inside = { text: (d.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 220), svgs: d.querySelectorAll('svg').length, height: d.documentElement.scrollHeight, bg: getComputedStyle(d.body).backgroundColor }; } catch (e) { inside = { err: String(e) }; } return { ok: ${ok ? 'true' : 'false'}, title: (document.getElementById('repTitle') || {}).innerText, period: (document.querySelector('#repFrame')?.contentDocument?.querySelector('header') || {}).innerText, inside };`);
      if (period === 'year') {
        await js(win, `return RS.api.exportReport({kind:'png',html:document.querySelector('#repFrame').srcdoc,defaultName:document.querySelector('#repTitle').innerText,width:1080})`);
        out.yearPng = await waitExport('png', '年报', 40000);
        await sleep(1200);
      }
      await click(win, '[data-act="close-modal"]');
      await sleep(600);
    }
    return out;
  });

  // ── 9. 他人主页 + 快照导出（E3）─────────────────────────────────
  await step('19-other-profile', async () => {
    await click(win, '.tab[data-tab="records"]');
    await sleep(800);
    await click(win, '[data-act="records-tab"][data-tab="watched"]');
    await sleep(600);
    const c = await click(win, '.watch-card [data-act="view-profile"]', 0);
    await waitFor('other profile', () => js(win, `return !!document.querySelector('#view .chart svg, #chartCanvas') && !document.querySelector('#view .rs-ldr-spin')`), 15000);
    await sleep(1200);
    const st = await domStats(win);
    await shot(win, '23-other-profile');
    const title = await js(win, `return { head: (document.querySelector('#view .prof') || document.querySelector('#view')).innerText.replace(/\\s+/g, ' ').slice(0, 260), snapshotBtn: !!document.querySelector('[data-act="export-snapshot"]'), backBtn: !!document.querySelector('[data-act="back-self"]') }`);
    return { click: c, charts: st.charts, title };
  });

  await step('20-snapshot-export', async () => {
    const btn = await js(win, `const b = document.querySelector('[data-act="export-snapshot"]'); if (!b) return { found: false }; return { found: true, label: b.innerText };`);
    if (!btn.found) return btn;
    await click(win, '[data-act="export-snapshot"]');
    const file = await waitExport('png', '快照', 25000);
    if (!file) {
      // 文件名可能是玩家名
      const any = fs.readdirSync(exportDir).filter((n) => n.endsWith('.png'));
      return { btn, file: null, existing: any };
    }
    const st = fs.statSync(file);
    return { btn, file, size: st.size };
  });

  await step('21-back-self', async () => {
    await click(win, '[data-act="back-self"]');
    await sleep(900);
    await click(win, '.tab[data-tab="profile"]');
    await waitFor('self again', () => js(win, `return !!document.querySelector('#view .chart svg, #chartCanvas')`), 12000);
    await sleep(900);
    await shot(win, '24-profile-final');
    return await domStats(win);
  });

  // ── 收尾 ────────────────────────────────────────────────────────
  clearInterval(hookPoller);
  report.finishedAt = new Date().toISOString();
  report.popupCount = popups.size;
  report.watched = Object.values(store.getWatched()).map((w) => ({ puuid: w.puuid, riotId: w.riotId, note: w.note, source: w.source }));
  report.encounters = Object.keys(store.getEncounters()).length;
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  // 简单摘要给 stdout
  const summary = {
    shots: report.shots.length,
    issues: report.issues,
    steps: report.steps.map((s) => ({ step: s.step, timeout: !!s.timeout, error: s.error })),
  };
  process.stdout.write('E2E_SUMMARY ' + JSON.stringify(summary) + '\n');
  await sleep(200);
  app.exit(report.issues.length ? 2 : 0);
}

module.exports = { run };
