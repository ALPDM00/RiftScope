/* 战绩图表：lieflat-charts 手写 SVG 系（Lupi Editorial / Basics），纯字符串 SVG，零依赖。
   对应模板：L3 Barcode Lollipop / L2 Dot Cascade / F2 Hairline Line / F3 Hairline Area /
   F6 Paired Rungs / L14 Hundred Field。骨架沿用 gallery 的坐标与编码，仅替换数据与色板。 */
(function () {
  const RS = (window.RS = window.RS || {});
  const esc = (s) => RS.util.esc(s);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const f = (n) => Math.round(n * 10) / 10;

  const MONO = {
    ink: '#1C1C1A', paper: '#F0EFEB', muted: '#8F8E88', grid: '#DEDDD6', faint: '#C6C5BF',
    soft: '#B0AFA9', mid: '#6A6963', strong: '#1C1C1A', accent: '#1C1C1A',
    shades: ['#1C1C1A', '#55554F', '#8F8E88', '#B0AFA9', '#C6C5BF'],
  };
  const PALETTES = {
    mono: MONO,
    porcelain: {
      ink: '#081F5C', paper: '#F7F2EB', muted: 'rgba(8,31,92,.60)', grid: 'rgba(8,31,92,.16)', faint: 'rgba(8,31,92,.32)',
      soft: '#7096D1', mid: '#334EAC', strong: '#081F5C', accent: '#334EAC',
      shades: ['#081F5C', '#334EAC', '#7096D1', '#BAD6EB', '#D9E2EE'],
    },
    wire: {
      ink: '#1F1E1C', paper: '#F0F0EE', muted: 'rgba(31,30,28,.60)', grid: 'rgba(31,30,28,.16)', faint: 'rgba(31,30,28,.32)',
      soft: '#8F8E86', mid: '#22211F', strong: '#22211F', accent: '#F5572F',
      shades: ['#22211F', '#8F8E86', '#C0BFB7', '#D9D8D2', '#E3E2DC'],
    },
  };
  const DARK = { ink: '#F0EFEB', paper: '#1C1C1A', muted: '#8F8E88', grid: '#4A4944', faint: '#55554F', soft: '#B3B0A4', mid: '#6A6963', strong: '#F0EFEB', accent: '#F0EFEB', num: '#F0EFEB' };

  function pal(opt) {
    const base = (opt && opt.palette) || (RS.theme ? RS.theme.chartPalette(!!(opt && opt.dark)) : (opt && opt.dark ? DARK : MONO));
    return Object.assign({}, MONO, base);
  }
  const tip = (s) => `<title>${esc(s)}</title>`;
  const txt = (x, y, s, attrs = '') => `<text x="${f(x)}" y="${f(y)}" ${attrs}>${esc(s)}</text>`;
  const cls = (opt, c) => (opt && opt.noAnim ? '' : ` class="${c}"`);
  const delay = (opt, ms) => (opt && opt.noAnim ? '' : ` style="animation-delay:${ms}s"`);
  const rnd = (i, k) => Math.abs(((i * 73856093) ^ (k * 19349663)) % 1000) / 1000;

  function svgOpen(w, h, opt) {
    const anim = opt && opt.noAnim ? '' : 'rs-anim';
    return `<svg class="rs-chart ${anim}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" font-family="Inter,'Segoe UI','Microsoft YaHei','PingFang SC',sans-serif">`;
  }
  function empty(msg) {
    return `<svg class="rs-chart" viewBox="0 0 400 200" role="img"><text x="200" y="104" text-anchor="middle" font-size="11" fill="#8F8E88" font-family="'Microsoft YaHei',sans-serif">${esc(msg || '暂无数据')}</text></svg>`;
  }

  // ════ L3 · Barcode Lollipop（逐场胜负条码：胜=高位实点，负=低位淡点）════
  function barcodeLollipop(items, opt = {}) {
    if (!items || !items.length) return empty('暂无对局');
    const p = pal(opt);
    const W = 800, H = 300, n = items.length;
    const left = 30, right = 786;
    const xOf = (i) => (n === 1 ? (left + right) / 2 : left + i * ((right - left) / (n - 1)));
    const base = 250, yWin = 92, yLoss = 204;
    let s = svgOpen(W, H, opt);
    // barcode calendar: one hairline per game, full height
    for (let i = 0; i < n; i++) {
      const x = xOf(i);
      s += `<line x1="${f(x)}" y1="26" x2="${f(x)}" y2="${base + 8}" stroke="${p.grid}" stroke-width=".7"${cls(opt, 'c-fade')}${delay(opt, i * 0.006)}/>`;
    }
    s += `<line x1="${left - 8}" y1="${base + 8}" x2="${right + 8}" y2="${base + 8}" stroke="${p.grid}" stroke-width=".9"${cls(opt, 'c-fade')}/>`;
    items.forEach((it, i) => {
      const x = xOf(i);
      const win = !!it.win;
      const y = win ? yWin : yLoss;
      const r = win ? 4.2 : 2.8;
      const stemEnd = base + 4 - rnd(i + 1, 9) * 10;
      const label = `${it.date || ''} · ${win ? '胜' : '负'} · ${it.champion || ''} · ${it.kda || ''}`;
      s += `<g${cls(opt, 'c-fade')}${delay(opt, 0.12 + i * 0.012)}>${tip(label)}`;
      s += `<line x1="${f(x)}" y1="${f(y)}" x2="${f(x)}" y2="${f(stemEnd)}" stroke="${win ? p.ink : p.soft}" stroke-width="${win ? 1.2 : 0.9}"/>`;
      if (win) s += `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${p.ink}"${cls(opt, 'c-pop')}${delay(opt, 0.2 + i * 0.012)}/>`;
      else s += `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${p.paper}" stroke="${p.soft}" stroke-width="1.5"${cls(opt, 'c-pop')}${delay(opt, 0.2 + i * 0.012)}/>`;
      s += `</g>`;
    });
    // period labels
    const tickIdx = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    tickIdx.forEach((idx) => {
      if (!items[idx] || !items[idx].date) return;
      const x = clamp(xOf(idx), 46, W - 46);
      s += txt(x, 282, items[idx].date, `font-size="9" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".06em"`);
    });
    s += txt(left, 34, '胜 · 高位实点', `font-size="9" font-weight="700" fill="${p.mid}" letter-spacing=".06em"`);
    s += txt(left + 92, 34, '负 · 低位空心', `font-size="9" font-weight="700" fill="${p.muted}" letter-spacing=".06em"`);
    s += `</svg>`;
    return s;
  }

  // ════ L2 · Dot Cascade（每点 = 1 场；倒序升序排列）════
  function dotCascade(items, opt = {}) {
    if (!items || !items.length) return empty('暂无满足条件的英雄');
    const p = pal(opt);
    const W = 400, H = 320;
    const sorted = items.slice().sort((a, b) => a.count - b.count).slice(-8);
    const n = sorted.length;
    const maxC = Math.max(1, ...sorted.map((d) => d.count));
    const step = Math.min(8.8, 150 / maxC);
    const base = 272;
    const xOf = (i) => (n <= 1 ? 200 : 60 + i * (280 / (n - 1)));
    const dotR = sorted.length > 6 ? 1.9 : 2.2;
    let s = svgOpen(W, H, opt);
    s += `<line x1="36" y1="${base + 4}" x2="364" y2="${base + 4}" stroke="${p.grid}" stroke-width="1" stroke-dasharray="2 4"${cls(opt, 'c-fade')}/>`;
    sorted.forEach((d, i) => {
      const bx = xOf(i), count = Math.max(1, Math.round(d.count));
      for (let k = 0; k < count - 1; k++) {
        s += `<circle cx="${f(bx)}" cy="${f(base - 12 - k * step)}" r="${dotR}" fill="${p.soft}" opacity=".9"${cls(opt, 'c-pop')}${delay(opt, i * 0.05 + k * 0.02)}/>`;
      }
      const topY = base - 12 - (count - 1) * step;
      const topR = sorted.length > 6 ? 3.9 : 4.6;
      s += `<g${cls(opt, 'c-pop')}${delay(opt, i * 0.05 + count * 0.02)}>${tip(`${d.name} — ${count} 场`)}<circle cx="${f(bx)}" cy="${f(topY)}" r="${topR}" fill="${p.strong}"/></g>`;
      s += txt(bx, topY - 9, String(count), `font-size="9.5" font-weight="700" fill="${p.strong}" text-anchor="middle" class="${opt && opt.noAnim ? '' : 'c-fade'}"${delay(opt, 0.2 + i * 0.05)}`);
      const label = (d.name || '').slice(0, 4);
      if (n === 1) s += txt(bx, base + 16, d.name || '', `font-size="9" font-weight="700" fill="${p.mid}" text-anchor="middle" letter-spacing=".04em"`);
      else s += txt(bx, base + 12, label, `font-size="8.5" font-weight="600" fill="${p.mid}" text-anchor="end" transform="rotate(-90 ${f(bx)} ${base + 12})" letter-spacing=".04em"`);
    });
    s += txt(200, 312, opt.caption || 'ONE DOT = ONE GAME', `font-size="7.5" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".1em"`);
    s += `</svg>`;
    return s;
  }

  // ════ F6 · Paired Rungs（双梯对比：淡档 = 对照，实档 = 当前）════
  function pairedRungs(cats, opt = {}) {
    if (!cats || !cats.length) return empty('暂无对比数据');
    const p = pal(opt);
    const W = 400, H = 320, n = cats.length;
    const maxC = Math.max(1, ...cats.map((c) => Math.max(c.was, c.now)));
    const step = Math.min(5.4, 172 / maxC);
    const base = 258;
    const spacing = n > 1 ? Math.min(78, 310 / (n - 1)) : 0;
    const cx = (i) => 200 + (i - (n - 1) / 2) * spacing;
    const HW = spacing && spacing < 54 ? 7.5 : 10;
    const off = spacing && spacing < 54 ? 10 : 13;
    let s = svgOpen(W, H, opt);
    cats.forEach((c, i) => {
      const x0 = cx(i);
      const xa = x0 - off, xb = x0 + off;
      const was = Math.max(0, Math.round(c.was)), now = Math.max(0, Math.round(c.now));
      for (let k = 0; k < was; k++) {
        const y = base - k * step, w = HW - 1.2 + rnd(k + 1, i + 2) * 2.4;
        s += `<line x1="${f(xa - w)}" y1="${f(y)}" x2="${f(xa + w)}" y2="${f(y)}" stroke="${p.soft}" stroke-width="1" opacity="${f(0.5 + rnd(k + 2, i + 3) * 0.4)}"${cls(opt, 'c-fade')}${delay(opt, i * 0.08 + k * 0.008)}/>`;
      }
      for (let k = 0; k < now; k++) {
        const y = base - k * step, w = HW - 1.2 + rnd(k + 1, i + 7) * 2.4;
        s += `<line x1="${f(xb - w)}" y1="${f(y)}" x2="${f(xb + w)}" y2="${f(y)}" stroke="${p.ink}" stroke-width="1" opacity="${f(0.6 + rnd(k + 2, i + 8) * 0.4)}"${cls(opt, 'c-fade')}${delay(opt, 0.1 + i * 0.08 + k * 0.008)}/>`;
      }
      const topB = was > 0 ? base - (was - 1) * step - 9 : base - 9;
      const topN = now > 0 ? base - (now - 1) * step - 9 : base - 9;
      const wLab = c.wasLabel != null ? c.wasLabel : String(was);
      const nLab = c.nowLabel != null ? c.nowLabel : String(now);
      s += txt(xa, topB, wLab, `font-size="8" font-weight="700" fill="${p.soft}" text-anchor="middle"`);
      s += txt(xb, topN, nLab, `font-size="9.5" font-weight="800" fill="${p.ink}" text-anchor="middle"`);
      s += txt(x0, base + 18, (c.name || '').slice(0, 6), `font-size="8" font-weight="700" fill="${p.muted}" text-anchor="middle" letter-spacing=".04em"`);
    });
    s += `<line x1="26" y1="${base + 4}" x2="374" y2="${base + 4}" stroke="${p.grid}" stroke-width=".8"${cls(opt, 'c-fade')}/>`;
    s += txt(200, 306, opt.caption || 'FAINT = 对照 · INK = 当前', `font-size="7.5" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".1em"`);
    s += `</svg>`;
    return s;
  }

  // ════ F2 · Hairline Line（逐场折线 + 日历地板）════
  function hairlineLine(items, opt = {}) {
    if (!items || !items.length) return empty('暂无走势数据');
    const p = pal(opt);
    const W = 400, H = 320, n = items.length;
    const base = 262, top = 56;
    const vals = items.map((d) => Math.max(0, Number(d.value) || 0));
    const maxV = Math.max(0.01, ...vals) * 1.08;
    const mapY = (v) => base - (v / maxV) * (base - top);
    const xOf = (i) => (n === 1 ? 200 : 30 + i * (340 / (n - 1)));
    const fmt = opt.fmt || ((v) => String(v));
    let s = svgOpen(W, H, opt);
    // date floor
    for (let i = 0; i < n; i++) {
      const x = xOf(i);
      s += `<line x1="${f(x)}" y1="${base}" x2="${f(x)}" y2="${base - 7}" stroke="${p.faint}" stroke-width=".6"${cls(opt, 'c-fade')}${delay(opt, i * 0.008)}/>`;
    }
    s += `<line x1="24" y1="${base}" x2="376" y2="${base}" stroke="${p.grid}" stroke-width=".8"${cls(opt, 'c-fade')}/>`;
    // horizontal guides (0 / mid / max)
    [0.5, 1].forEach((r) => {
      const y = mapY((maxV / 1.08) * r);
      s += `<line x1="30" y1="${f(y)}" x2="370" y2="${f(y)}" stroke="${p.grid}" stroke-width=".5" stroke-dasharray="2 5"${cls(opt, 'c-fade')}/>`;
      s += txt(372, y - 3, fmt((maxV / 1.08) * r), `font-size="7" font-weight="600" fill="${p.muted}" text-anchor="end"`);
    });
    // top-2 peaks kept apart
    const tops = [];
    const order = vals.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    for (const [, idx] of order) {
      if (tops.every((t) => Math.abs(t - idx) >= Math.max(2, Math.floor(n / 4)))) tops.push(idx);
      if (tops.length === 2) break;
    }
    const pts = vals.map((v, i) => `${f(xOf(i))} ${f(mapY(v))}`).join(' L ');
    s += `<path d="M${pts}" fill="none" stroke="${p.ink}" stroke-width="1" pathLength="1"${cls(opt, 'c-draw')}${opt.noAnim ? '' : ' style="animation-duration:1.1s"'}/>`;
    items.forEach((d, i) => {
      const x = xOf(i), y = mapY(vals[i]);
      const big = tops.includes(i);
      const hollow = d.hollow != null ? d.hollow : false;
      const r = big ? 4 : 2.2;
      s += `<g${cls(opt, 'c-pop')}${delay(opt, 0.15 + i * 0.025)}><title>${esc(d.title || d.label || `${i + 1}: ${fmt(vals[i])}`)}</title>`;
      s += `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${hollow ? p.paper : p.ink}" stroke="${p.ink}" stroke-width="${hollow ? 1.2 : 0}"/></g>`;
      if (big) {
        s += txt(x, y - 11, fmt(vals[i]), `font-size="9.5" font-weight="800" fill="${p.ink}" text-anchor="middle" paint-order="stroke" stroke="${p.paper}" stroke-width="3" class="${opt.noAnim ? '' : 'c-fade'}"${delay(opt, 0.9 + i * 0.01)}`);
      }
    });
    const ticks = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    ticks.forEach((i) => {
      if (i < 0 || i >= n || !items[i].axis) return;
      s += txt(clamp(xOf(i), 34, 366), base + 18, items[i].axis, `font-size="8" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".06em"`);
    });
    s += txt(200, 306, opt.caption || 'ONE DOT = ONE GAME', `font-size="7.5" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".1em"`);
    s += `</svg>`;
    return s;
  }

  // ════ F3 · Hairline Area（面积由逐场发丝组成）════
  function hairlineArea(items, opt = {}) {
    if (!items || !items.length) return empty('暂无走势数据');
    const p = pal(opt);
    const W = 400, H = 320, n = items.length;
    const base = 262, top = 50;
    const vals = items.map((d) => Math.max(0, Number(d.value) || 0));
    const maxV = Math.max(0.01, ...vals) * 1.08;
    const mapY = (v) => base - (v / maxV) * (base - top);
    const xOf = (i) => (n === 1 ? 200 : 28 + i * (344 / (n - 1)));
    const fmt = opt.fmt || ((v) => String(v));
    let s = svgOpen(W, H, opt);
    s += `<line x1="22" y1="${base}" x2="378" y2="${base}" stroke="${p.grid}" stroke-width=".8"${cls(opt, 'c-fade')}/>`;
    let peak = 0;
    vals.forEach((v, i) => { if (v > vals[peak]) peak = i; });
    vals.forEach((v, i) => {
      const h = Math.max(0.8, base - mapY(v));
      const isPeak = i === peak;
      s += `<line x1="${f(xOf(i))}" y1="${base}" x2="${f(xOf(i))}" y2="${f(mapY(v))}" stroke="${isPeak ? p.ink : p.soft}" stroke-width="${isPeak ? 1.1 : 0.55}" opacity="${isPeak ? 1 : f(0.5 + rnd(i + 1, 7) * 0.45)}"${cls(opt, 'c-fade')}${delay(opt, i * 0.012)}><title>${esc(items[i].title || `第 ${i + 1} 场：${fmt(v)}`)}</title></line>`;
    });
    const pts = vals.map((v, i) => `${f(xOf(i))} ${f(mapY(v))}`).join(' L ');
    s += `<path d="M${pts}" fill="none" stroke="${p.ink}" stroke-width="1.2" pathLength="1"${cls(opt, 'c-draw')}${opt.noAnim ? '' : ' style="animation-delay:.35s;animation-duration:1.1s"'}/>`;
    s += `<g${cls(opt, 'c-pop')}${delay(opt, 1.0)}><title>${esc(`最高：${fmt(vals[peak])}`)}</title><circle cx="${f(xOf(peak))}" cy="${f(mapY(vals[peak]))}" r="4.2" fill="${p.ink}"/></g>`;
    s += txt(clamp(xOf(peak), 30, 370), mapY(vals[peak]) - 11, fmt(vals[peak]), `font-size="9.5" font-weight="800" fill="${p.ink}" text-anchor="middle" paint-order="stroke" stroke="${p.paper}" stroke-width="3" class="${opt.noAnim ? '' : 'c-fade'}"${delay(opt, 1.1)}`);
    const ticks = n <= 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    ticks.forEach((i) => {
      if (!items[i] || !items[i].axis) return;
      s += txt(clamp(xOf(i), 30, 370), base + 18, items[i].axis, `font-size="8" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".06em"`);
    });
    s += txt(200, 306, opt.caption || 'ONE HAIRLINE = ONE GAME, FLOOR TO PEAK', `font-size="7.5" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".1em"`);
    s += `</svg>`;
    return s;
  }

  // ════ L14 · Hundred Field（1 点 = 1%；占比 100% 构成）════
  function hundredField(segs, opt = {}) {
    const p = pal(opt);
    const items = (segs || []).filter((s) => s && s.value > 0).slice(0, 5);
    if (!items.length) return empty('暂无构成数据');
    // 归一化到 100 点（取整，末尾吸收误差）
    const total = items.reduce((a, s) => a + s.value, 0);
    const counts = items.map((s) => Math.round((s.value / total) * 100));
    let diff = 100 - counts.reduce((a, b) => a + b, 0);
    if (diff !== 0) counts[0] += diff;
    const n = items.length;
    const POS = {
      1: [[200, 150]],
      2: [[128, 150], [272, 150]],
      3: [[118, 132], [284, 136], [200, 246]],
      4: [[124, 132], [284, 118], [146, 244], [296, 236]],
      5: [[104, 124], [292, 108], [114, 246], [290, 242], [200, 178]],
    }[n];
    const W = 400, H = 320;
    const colors = p.shades || MONO.shades;
    const D2R = Math.PI / 180;
    let s = svgOpen(W, H, opt);
    // dashed constellation hairlines tying cluster cores
    const links = n === 4 ? [[0, 1], [0, 2], [1, 3], [2, 3]] : n === 3 ? [[0, 1], [0, 2], [1, 2]] : [];
    links.forEach(([a, b], k) => {
      s += `<line x1="${POS[a][0]}" y1="${POS[a][1]}" x2="${POS[b][0]}" y2="${POS[b][1]}" stroke="${p.grid}" stroke-width=".7" stroke-dasharray="2 5"${cls(opt, 'c-fade')}${delay(opt, 0.8 + k * 0.08)}/>`;
    });
    const maxCount = Math.max(...counts);
    const scale = maxCount > 60 ? 4.3 : maxCount > 35 ? 5.3 : 6.0;
    items.forEach((seg, ci) => {
      const [cx, cy] = POS[ci];
      const v = counts[ci];
      const shade = colors[ci % colors.length];
      let edge = 0;
      for (let k = 0; k < v; k++) {
        const a = k * 137.508 + ci * 55;
        const rr = 3.5 + Math.sqrt(k) * scale + rnd(k + 1, ci + 2) * 2.4;
        edge = Math.max(edge, rr);
        const x = cx + rr * Math.cos(a * D2R), y = cy + rr * Math.sin(a * D2R);
        if (k % 5 === 0) s += `<line x1="${f(cx)}" y1="${f(cy)}" x2="${f(x)}" y2="${f(y)}" stroke="${p.faint}" stroke-width=".6"${cls(opt, 'c-fade')}${delay(opt, ci * 0.1 + k * 0.008)}/>`;
        s += `<g${cls(opt, 'c-pop')}${delay(opt, ci * 0.1 + k * 0.008)}><title>${esc(`${seg.name} — 100 场中约 ${v} 场`)}</title><circle cx="${f(x)}" cy="${f(y)}" r="${f(1.5 + rnd(k + 2, ci + 3) * 1.5)}" fill="${shade}" opacity=".9"/></g>`;
      }
      s += `<g${cls(opt, 'c-pop')}${delay(opt, ci * 0.1)}><circle cx="${cx}" cy="${cy}" r="2.6" fill="${p.ink}"/></g>`;
      s += txt(cx, Math.min(H - 26, cy + edge + 13), `${(seg.name || '').slice(0, 5)} · ${v}%`, `font-size="8.5" font-weight="800" fill="${p.ink}" text-anchor="middle" letter-spacing=".04em" paint-order="stroke" stroke="${p.paper}" stroke-width="3" class="${opt.noAnim ? '' : 'c-fade'}"${delay(opt, 0.45 + ci * 0.1)}`);
    });
    s += txt(200, 312, opt.caption || 'ONE DOT = 1% · 100% COMPOSITION', `font-size="7.5" font-weight="600" fill="${p.muted}" text-anchor="middle" letter-spacing=".1em"`);
    s += `</svg>`;
    return s;
  }

  RS.charts = { barcodeLollipop, dotCascade, pairedRungs, hairlineLine, hairlineArea, hundredField, empty, PALETTES, palettes: PALETTES, MONO, DARK, pal };
})();
