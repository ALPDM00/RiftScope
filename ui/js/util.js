/* 通用工具：转义、格式化、图标、动效、加载态 */
(function () {
  const RS = (window.RS = window.RS || {});

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  function sum(arr, fn) { let s = 0; for (const x of arr) s += fn ? fn(x) : x; return s; }
  function avg(arr, fn) { return arr.length ? sum(arr, fn) / arr.length : 0; }

  function fmtInt(n) { return Math.round(num(n)).toLocaleString('zh-CN'); }
  function fmtK(n, digits = 1) {
    const v = num(n);
    if (Math.abs(v) >= 10000) return (v / 10000).toFixed(digits) + '万';
    if (Math.abs(v) >= 1000) return (v / 1000).toFixed(digits) + 'k';
    return String(Math.round(v));
  }
  function fmtKda(k, d, a) {
    const v = (num(k) + num(a)) / Math.max(1, num(d));
    return (Math.round(v * 100) / 100).toFixed(2);
  }
  function fmtDuration(sec) {
    const s = Math.max(0, Math.round(num(sec)));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtDate(ms, withTime = true) {
    const d = new Date(num(ms));
    if (!num(ms)) return '—';
    const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    return withTime ? `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : date;
  }
  function fmtShort(ms) {
    const d = new Date(num(ms));
    if (!num(ms)) return '—';
    return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function relTime(ms) {
    if (!ms) return '从未';
    const diff = Date.now() - num(ms);
    if (diff < 0) return fmtDate(ms);
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return `${m} 分钟前`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时前`;
    const d = Math.floor(h / 24);
    if (d < 30) return `${d} 天前`;
    return fmtDate(ms, false);
  }
  function fmtPct(v, digits = 0) { return `${num(v).toFixed(digits)}%`; }
  function shortPuuid(p) { return p ? String(p).slice(0, 8) : ''; }

  function unwrapEnvelope(res) {
    if (res && res.ok) return res.data;
    const err = new Error((res && res.error && res.error.message) || '请求失败');
    err.code = (res && res.error && res.error.code) || 'ERR';
    throw err;
  }
  async function invoke(channel, payload) {
    return unwrapEnvelope(await window.rift.invoke(channel, payload));
  }

  // ── 游戏静态数据解析 ──────────────────────────────────────────────
  // 默认走主进程注册的 rift://asset/<kind>/<key>；离线网页自测时可被 window.RIFT_ASSET_BASE 覆盖为 http 地址
  function assetBase() { return (typeof window !== 'undefined' && window.RIFT_ASSET_BASE) || 'rift://asset'; }
  function champion(meta, id, fallbackName) {
    const c = meta && meta.champions && (meta.champions.byId[String(id)] || null);
    if (c) return { name: c.title || c.name || fallbackName || `英雄 ${id}`, title: c.name || '', alias: c.alias, key: c.key, icon: `${assetBase()}/champion/${c.key}` };
    return { name: fallbackName || `英雄 ${id}`, title: '', alias: '', key: String(id), icon: `${assetBase()}/champion/${id}` };
  }
  function item(meta, id) {
    const idn = String(id || 0);
    if (!idn || idn === '0') return null;
    const it = meta && meta.items && meta.items[idn];
    return { id: idn, name: it ? it.name : `装备 ${idn}`, icon: `${assetBase()}/item/${idn}` };
  }
  function rune(meta, id) {
    const r = meta && meta.runes && meta.runes[String(id || 0)];
    if (!r) return null;
    return { id: String(id), name: r.name || '', icon: `${assetBase()}/rune/${id}`, tree: r.tree || '' };
  }
  function runeTree(meta, id) {
    const t = meta && meta.runeTrees && meta.runeTrees[String(id || 0)];
    return t ? t.name : '';
  }
  function profileIcon(id) { return `${assetBase()}/profileicon/${num(id, 29) || 29}`; }

  function imgBox(src, alt, cls = '', letter = '') {
    return `<span class="imgbox ${cls}" ${letter ? `data-letter="${esc(letter)}"` : ''}><img loading="lazy" src="${esc(src)}" alt="${esc(alt || '')}"></span>`;
  }
  function icon(name, cls = '') {
    const svg = (window.RS_ICONS && window.RS_ICONS[name]) || '';
    return `<span class="ic ${cls}" aria-hidden="true">${svg}</span>`;
  }

  // 图标错误兜底：img 加载失败时隐藏并露出父级背景字
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG') {
      t.classList.add('is-broken');
      const box = t.closest('.imgbox');
      if (box) box.classList.add('is-empty');
    }
  }, true);

  function reducedMotion() {
    const m = RS.MOTION || {};
    if (m.reducedMotion === 'force-on') return true;
    if (m.reducedMotion === 'force-off') return false;
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
  }

  // ── Toast ────────────────────────────────────────────────────────
  let toastWrap = null;
  function toast(msg, type = 'info', ms = 2600) {
    if (!toastWrap) {
      toastWrap = document.createElement('div');
      toastWrap.className = 'toast-wrap';
      toastWrap.id = 'toastWrap';
      document.body.appendChild(toastWrap);
    }
    const n = document.createElement('div');
    n.className = `toast toast-${type}`;
    n.innerHTML = `${icon(type === 'error' ? 'exclamation' : type === 'ok' ? 'check' : 'info', 'ic-sm')}<span>${esc(msg)}</span>`;
    toastWrap.appendChild(n);
    requestAnimationFrame(() => n.classList.add('show'));
    setTimeout(() => {
      n.classList.remove('show');
      setTimeout(() => n.remove(), 260);
    }, ms);
  }

  // ── 点击火花（ClickSpark 核心移植：确定性 canvas 粒子）──────────────
  let sparkCanvas = null, sparkCtx = null, sparks = [], sparkRaf = 0;
  function ensureSparkCanvas() {
    if (sparkCanvas) return;
    sparkCanvas = document.createElement('canvas');
    sparkCanvas.className = 'spark-canvas';
    document.body.appendChild(sparkCanvas);
    sparkCtx = sparkCanvas.getContext('2d');
    const resize = () => { sparkCanvas.width = innerWidth * devicePixelRatio; sparkCanvas.height = innerHeight * devicePixelRatio; };
    resize();
    window.addEventListener('resize', resize);
  }
  function clickSpark(x, y) {
    if (reducedMotion() || RS.theme?.current === 'worlds-2022') return;
    ensureSparkCanvas();
    const theme = RS.theme || {};
    const accent = theme.accent || '#FF6B6B';
    const isDark = theme.mode === 'dark';
    const colors = [accent, isDark ? '#f5f5f0' : '#1a1a1a', accent];
    const count = 10;
    const now = performance.now();
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (i % 2 ? 0.12 : -0.12);
      sparks.push({ x, y, vx: Math.cos(ang), vy: Math.sin(ang), color: colors[i % colors.length], start: now, duration: 420, radius: 16 + (i % 3) * 4, len: 7 + (i % 4) * 1.5 });
    }
    if (!sparkRaf) sparkRaf = requestAnimationFrame(drawSparks);
  }
  function drawSparks(t) {
    if (!sparkCtx) return;
    const dpr = devicePixelRatio;
    sparkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sparkCtx.clearRect(0, 0, innerWidth, innerHeight);
    const ease = (u) => 1 - Math.pow(1 - u, 3);
    sparks = sparks.filter((s) => t - s.start < s.duration);
    for (const s of sparks) {
      const p = clamp((t - s.start) / s.duration, 0, 1);
      const d = s.radius + ease(p) * s.radius * 1.25;
      const a = 1 - p;
      const sx = s.x + s.vx * d, sy = s.y + s.vy * d;
      const ex = sx + s.vx * s.len, ey = sy + s.vy * s.len;
      sparkCtx.globalAlpha = a;
      sparkCtx.strokeStyle = s.color;
      sparkCtx.lineWidth = 2;
      sparkCtx.lineCap = 'round';
      sparkCtx.beginPath();
      sparkCtx.moveTo(sx, sy);
      sparkCtx.lineTo(ex, ey);
      sparkCtx.stroke();
    }
    if (sparks.length) { sparkRaf = requestAnimationFrame(drawSparks); }
    else { sparkRaf = 0; sparkCtx.clearRect(0, 0, innerWidth, innerHeight); }
  }
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const t = e.target.closest('button, .spark');
    if (t) clickSpark(e.clientX, e.clientY);
  }, true);

  // ── 加载态（ldrs-loaders 移植，前缀 rs-ldr-* 防冲突，跟随主题）
  //    01 studio-bold → square | 02 quantized-line-field → waveform | 03 swiss-poster → hatch
  //    可调参数：--uib-size / --uib-color / --uib-speed（见 css/loaders.css）
  function loader(kind = 'auto', size = 22, color = 'currentColor') {
    const theme = RS.theme ? RS.theme.current : 'studio-bold';
    const c = color && color !== '#d8b46c' && color !== '#6f7f96' ? color : 'currentColor';
    const style = `--uib-size:${size}px;--uib-color:${c}`;
    if (theme === 'swiss-poster' || theme === 'worlds-2022') {
      return `<span class="rs-ldr-hatch" aria-hidden="true" style="--uib-size:${size};--uib-stroke:${size / 7};--uib-color:${c}"><span class="line"></span></span>`;
    }
    if (theme === 'quantized-line-field' || theme === 'night-radio') {
      return `<span class="rs-ldr-waveform" aria-hidden="true" style="${style};--uib-stroke:${size / 10}px">${'<i class="bar"></i>'.repeat(4)}</span>`;
    }
    return `<svg class="rs-ldr-square" viewBox="0 0 35 35" style="${style}" aria-hidden="true"><rect class="track" x="2.5" y="2.5" fill="none" stroke-width="5px" width="32.5" height="32.5"/><rect class="car" x="2.5" y="2.5" fill="none" stroke-width="5px" width="32.5" height="32.5" pathlength="100"/></svg>`;
  }

  // ── 悬停详情浮层（图表/小格通用）──────────────────────────────────
  let tipEl = null;
  function showTip(html, x, y) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'rs-tip'; document.body.appendChild(tipEl); }
    tipEl.innerHTML = html;
    tipEl.classList.add('show');
    const r = tipEl.getBoundingClientRect();
    let left = x + 14, top = y + 14;
    if (left + r.width > innerWidth - 8) left = x - r.width - 12;
    if (top + r.height > innerHeight - 8) top = y - r.height - 12;
    tipEl.style.left = Math.max(6, left) + 'px';
    tipEl.style.top = Math.max(6, top) + 'px';
  }
  function hideTip() { if (tipEl) tipEl.classList.remove('show'); }

  // 事件委托：带 data-tip 的元素悬停显示
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) return;
    showTip(t.getAttribute('data-tip'), e.clientX, e.clientY);
  });
  document.addEventListener('mousemove', (e) => {
    if (!tipEl || !tipEl.classList.contains('show')) return;
    if (e.target.closest('[data-tip]')) showTip(tipEl.innerHTML, e.clientX, e.clientY);
    else hideTip();
  });
  document.addEventListener('mouseleave', hideTip);

  // 数字滚动（Counter 简化）
  function countUp(node, to, ms = 600, fmt) {
    if (reducedMotion()) { node.textContent = fmt ? fmt(to) : String(Math.round(to)); return; }
    const from = 0, start = performance.now();
    const step = (t) => {
      const p = clamp((t - start) / ms, 0, 1);
      const v = from + (to - from) * (1 - Math.pow(1 - p, 3));
      node.textContent = fmt ? fmt(v) : String(Math.round(v));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function applyResources(meta) {
    const hex=meta?.augments;
    if (!hex) return;
    RS.augmentNames=Object.freeze({...hex.names});
    RS.augmentTiers=Object.freeze({...hex.tiers});
    RS.augmentIcons=Object.freeze({...hex.icons});
  }

  RS.util = {
    applyResources,assetBase,
    esc, clamp, num, sum, avg, fmtInt, fmtK, fmtKda, fmtDuration, fmtDate, fmtShort, relTime, fmtPct, shortPuuid,
    unwrapEnvelope, invoke, champion, item, rune, runeTree, profileIcon, imgBox, icon,
    reducedMotion, toast, clickSpark, loader, showTip, hideTip, countUp,
  };
})();
