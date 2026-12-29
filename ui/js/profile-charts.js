/* 三份原型中的 SVG 图表，数据由主页按当前筛选提供。 */
(function (RS) {
  const fmtK = RS.util.fmtK;
  RS.profileCharts = {};
  RS.profileCharts["studio-bold"] = function (d) {
    const C = { ink: "var(--ink)", coral: "var(--coral)", barLoss: "var(--bar-loss)", muted: "var(--muted)", dot: "var(--dot)", paper: "var(--paper)", lineDark: "var(--line-dark)", barRef: "var(--bar-ref)" };
    function svgBarcode(list, W, H) {
      var n = list.length, gap = 6, bw = Math.max(6, (W - 40 - gap * (n - 1)) / n), x0 = 20, base = H - 26;
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="逐场胜负条码">';
      var maxH = base - 18;
      list.forEach(function (g, i) {
        var x = x0 + i * (bw + gap);
        var h = Math.max(2, g.win ? maxH * (0.50 + (g.score - 50) / 100) : maxH * 0.34);
        var y = base - h;
        out += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (g.win ? C.coral : C.barLoss) + '"></rect>';
        if (i === 0 || i === n - 1) out += '<text x="' + x.toFixed(1) + '" y="' + (H - 6) + '" fill="' + C.muted + '" font-size="11" font-family="Arial" ' + (i === n - 1 ? 'text-anchor="end"' : '') + '>' + g.date.slice(0, 5) + '</text>';
      });
      out += '<line x1="20" y1="' + base + '" x2="' + (W - 20) + '" y2="' + base + '" stroke="' + C.dot + '" stroke-width="2"></line></svg>';
      return out;
    }
  
    function svgLine(list, W, H) {
      var padL = 36, padR = 18, padT = 16, padB = 30, n = list.length;
      var vals = list.map(function (g) { return g.score; });
      var min = 0, max = 100, x = function (i) { return padL + (n === 1 ? 0 : i / (n - 1) * (W - padL - padR)); }, y = function (v) { return padT + (1 - (v - min) / (max - min)) * (H - padT - padB); };
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="近 20 场评分走势">';
      [0, 25, 50, 75, 100].forEach(function (v) {
        out += '<line x1="' + padL + '" y1="' + y(v) + '" x2="' + (W - padR) + '" y2="' + y(v) + '" stroke="' + C.lineDark + '" stroke-width="1"></line>';
        out += '<text x="' + (padL - 8) + '" y="' + (y(v) + 4) + '" fill="' + C.muted + '" font-size="11" text-anchor="end" font-family="Arial">' + v + '</text>';
      });
      var d = list.map(function (g, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(g.score).toFixed(1); }).join(' ');
      out += '<path d="' + d + '" fill="none" stroke="' + C.paper + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"></path>';
      list.forEach(function (g, i) {
        if (g.win) out += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(g.score).toFixed(1) + '" r="5" fill="' + C.coral + '"></circle>';
        else out += '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(g.score).toFixed(1) + '" r="5" fill="' + C.ink + '" stroke="var(--loss-ring, var(--paper))" stroke-width="2"></circle>';
      });
      out += '<text x="' + padL + '" y="' + (H - 8) + '" fill="' + C.muted + '" font-size="11" font-family="Arial">旧</text>';
      out += '<text x="' + (W - padR) + '" y="' + (H - 8) + '" fill="' + C.muted + '" font-size="11" text-anchor="end" font-family="Arial">新 · ' + list[n - 1].date.slice(0, 5) + '</text></svg>';
      return out;
    }
  
    function svgRungs(rows, W, H, teamLabel, fmt) {
      // 每类一行：主条（珊瑚）与参考条（灰）两根横条，各自按该类最大值归一
      var padL = 92, padR = 92, rowH = H / rows.length, barH = 18;
      var tf = fmt || fmtK;
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + teamLabel + '双条对比">';
      rows.forEach(function (r, i) {
        var y0 = i * rowH + (rowH - barH * 2 - 6) / 2, max = Math.max(1, r.me, r.team) * 1.06;
        var wMe = (W - padL - padR) * r.me / max, wTeam = (W - padL - padR) * r.team / max;
        out += '<text x="0" y="' + (y0 + barH - 3) + '" fill="' + C.paper + '" font-size="15" font-weight="700" font-family="Arial">' + r.name + '</text>';
        out += '<rect x="' + padL + '" y="' + y0 + '" width="' + wMe.toFixed(1) + '" height="' + barH + '" fill="' + C.coral + '"></rect>';
        out += '<rect x="' + padL + '" y="' + (y0 + barH + 6) + '" width="' + wTeam.toFixed(1) + '" height="' + barH + '" fill="' + C.barRef + '"></rect>';
        out += '<text x="' + (padL + wMe + 8).toFixed(1) + '" y="' + (y0 + barH - 3) + '" fill="' + C.paper + '" font-size="12" font-weight="700" font-family="Arial">' + (r.now || tf(r.me)) + '</text>';
        out += '<text x="' + (W - padR + 8) + '" y="' + (y0 + barH * 2 + 3) + '" fill="' + C.muted + '" font-size="12" font-family="Arial">' + teamLabel + ' ' + (r.was || tf(r.team)) + '</text>';
      });
      out += '</svg>';
      return out;
    }
  
    function svgArea(list, W, H) {
      var padL = 44, padR = 16, padT = 16, padB = 28, n = list.length;
      var max = Math.max(36000, ...list.map(g => Math.ceil(g.dmg / 3000) * 3000)), base = H - padB;
      var bw = (W - padL - padR) / n, gap = bw * .24;
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="近 40 场对英雄伤害走势">';
      [0, max/3, max*2/3, max].forEach(function (v) {
        var yy = base - (v / max) * (base - padT);
        out += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy + '" stroke="' + C.lineDark + '" stroke-width="1"></line>';
        out += '<text x="' + (padL - 8) + '" y="' + (yy + 4) + '" fill="' + C.muted + '" font-size="11" text-anchor="end" font-family="Arial">' + (v ? v / 1000 + 'K' : '0') + '</text>';
      });
      list.forEach(function (g, i) {
        var h = (g.dmg / max) * (base - padT);
        out += '<rect x="' + (padL + i * bw + gap / 2).toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + (bw - gap).toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (g.win ? C.coral : C.dot) + '"></rect>';
      });
      out += '<line x1="' + padL + '" y1="' + base + '" x2="' + (W - padR) + '" y2="' + base + '" stroke="' + C.dot + '" stroke-width="2"></line>';
      out += '<text x="' + padL + '" y="' + (H - 8) + '" fill="' + C.muted + '" font-size="11" font-family="Arial">旧</text>';
      out += '<text x="' + (W - padR) + '" y="' + (H - 8) + '" fill="' + C.muted + '" font-size="11" text-anchor="end" font-family="Arial">新</text></svg>';
      return out;
    }
  
    function chartHtml(o) {
      return '<figure class="chart ' + (o.span2 ? 'span2' : '') + '" style="margin:0">' +
        '<figcaption><h3>' + o.title + '</h3><span class="src">' + o.src + '</span></figcaption>' +
        (o.legend || '') + o.svg + '<p class="foot">' + o.foot + '</p></figure>';
    }
  
    function renderCharts(d) {
      if (!d.recent.length) {
        return '<div class="empty" style="grid-column:1/-1">当前筛选下暂无图表<small>选择「排位」「匹配」或「全部」查看。</small></div>';
      }
      const rows = d.rungs;
      return [
        chartHtml({
          span2: true, title: '逐场胜负条码 · 近 ' + d.recent.length + ' 场', src: 'L3 BARCODE',
          legend: '<div class="legend"><span><i style="background:var(--coral)"></i>胜</span><span><i style="background:var(--bar-loss)"></i>负</span></div>',
          svg: svgBarcode(d.recent.slice().reverse(), 1320, 200),
          foot: '1 根柱 = 1 场对局 · 左旧右新 · 胜局柱高随评分变化'
        }),
        chartHtml({
          title: '近 ' + d.recent.length + ' 场评分走势', src: 'F2 HAIRLINE',
          legend: '<div class="legend"><span><i style="background:var(--coral);border-radius:50%"></i>胜</span><span><i style="background:var(--ink);border:2px solid var(--loss-ring, var(--paper));border-radius:50%"></i>负</span></div>',
          svg: svgLine(d.recent.slice().reverse(), 660, 240),
          foot: '1 点 = 1 场 · 实心 = 胜 / 空心 = 负 · 纵轴为自定义评分（0–100）'
        }),
        chartHtml({
          title: '本人 vs 同队均值', src: 'F6 PAIRED RUNGS',
          legend: '<div class="legend"><span><i style="background:var(--coral)"></i>本人</span><span><i style="background:var(--bar-ref)"></i>同队 5 人均值</span></div>',
          svg: svgRungs(rows, 660, 240, '队均'),
          foot: '四类各自归一 · 单位为对局内数值'
        }),
        chartHtml({
          span2: true, title: '对英雄伤害走势 · 近 ' + d.recent.length + ' 场', src: 'F3 COLUMN BLOCKS',
          legend: '<div class="legend"><span><i style="background:var(--coral)"></i>胜局</span><span><i style="background:var(--dot)"></i>负局</span></div>',
          svg: svgArea(d.recent.slice().reverse(), 1320, 240),
          foot: '1 根柱 = 1 场 · 高度 = 对英雄伤害'
        })
      ].join('');
    }
  
    // ── 两期对比 ────────────────────────────────────────────────
    function renderCompare(rows) {
      if (!rows.length) return '<p class="empty">当前模式不足 40 场，暂无两期对比。</p>';
      return '<div>' +
        '<p class="eyebrow">Last 20 vs Prev 20</p>' +
        '<table class="table"><thead><tr><th>指标</th><th class="num">前 20 场</th><th class="num">近 20 场</th><th class="num">变化</th></tr></thead><tbody>' +
        rows.map(function (r) {
          var up = r.delta >= 0;
          return '<tr><td>' + r.name + '</td><td class="num was">' + r.was + '</td><td class="num" style="font-weight:900;font-size:22px">' + r.now + '</td>' +
            '<td class="num"><span class="delta ' + (up ? 'up' : 'down') + '">' + (Number.parseFloat(r.deltaText) === 0 ? '—' : up ? '▲' : '▼') + ' ' + r.deltaText.replace(/^[+-]/, '') + '</span></td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="sec-note" style="margin-top:18px">按当前模式筛选后的最近 40 场切分；不足 40 场不做两期对比，不补零。</p>' +
        '</div><div class="cmp-plot"><p class="eyebrow">近 20 场 vs 前 20 场</p>' +
        '<div class="legend"><span><i style="background:var(--coral)"></i>近 20 场</span><span><i style="background:var(--bar-ref)"></i>前 20 场</span></div>' +
        svgRungs(rows, 640, 260, '前20', function (v) { return String(+v.toFixed(2)); }) + '</div>';
    }
  
    // ── 绑定与重绘 ──────────────────────────────────────────────
    return `<div class="charts">${renderCharts(d)}</div><div class="cmp">${renderCompare(d.compare)}</div>`;
  };
  RS.profileCharts["swiss-poster"] = function (d) {
    const C = { ink:"var(--black)",paper:"var(--white)",accent:"var(--red)",blue:"var(--blue)",yellow:"var(--yellow)" };
    function svgBarcode(list, W, H) {
      var n = list.length, padX = 24, base = H - 24, step = (W - padX * 2) / n, bw = step * .62;
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="逐场胜负条码">';
      list.forEach(function (g, i) {
        var x = padX + step * i + (step - bw) / 2;
        var h = Math.max(2, g.win ? 34 + (g.score - 50) * 1.9 : 22 + (g.score - 50) * .8);
        out += '<rect x="' + x.toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (g.win ? C.ink : C.accent) + '"></rect>';
        if (i === 0 || i === n - 1) {
          out += '<text x="' + (i === 0 ? padX : W - padX).toFixed(1) + '" y="' + (H - 4) + '" text-anchor="' + (i === 0 ? 'start' : 'end') + '" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">' + g.date.slice(0, 5) + '</text>';
        }
      });
      out += '<line x1="' + padX + '" y1="' + base + '" x2="' + (W - padX) + '" y2="' + base + '" stroke="' + C.ink + '" stroke-width="2"></line></svg>';
      return out;
    }
  
    function svgLine(list, W, H) {
      var padL = 40, padR = 16, padT = 14, padB = 28, n = list.length;
      var x = function (i) { return padL + (n === 1 ? 0 : i / (n - 1) * (W - padL - padR)); };
      var y = function (v) { return padT + (1 - v / 100) * (H - padT - padB); };
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="评分走势">';
      [0, 25, 50, 75, 100].forEach(function (v) {
        out += '<line x1="' + padL + '" y1="' + y(v) + '" x2="' + (W - padR) + '" y2="' + y(v) + '" stroke="' + C.ink + '" stroke-width="1" stroke-opacity=".25"></line>';
        out += '<text x="' + (padL - 8) + '" y="' + (y(v) + 4) + '" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">' + v + '</text>';
      });
      out += '<line x1="' + padL + '" y1="' + padT + '" x2="' + padL + '" y2="' + (H - padB) + '" stroke="' + C.ink + '" stroke-width="2"></line>';
      out += '<line x1="' + padL + '" y1="' + (H - padB) + '" x2="' + (W - padR) + '" y2="' + (H - padB) + '" stroke="' + C.ink + '" stroke-width="2"></line>';
      var d = list.map(function (g, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(g.score).toFixed(1); }).join(' ');
      out += '<path d="' + d + '" fill="none" stroke="' + C.ink + '" stroke-width="3" stroke-linejoin="miter"></path>';
      list.forEach(function (g, i) {
        var px = x(i), py = y(g.score);
        if (g.win) out += '<rect x="' + (px - 5).toFixed(1) + '" y="' + (py - 5).toFixed(1) + '" width="10" height="10" fill="' + C.accent + '"></rect>';
        else out += '<rect x="' + (px - 4.5).toFixed(1) + '" y="' + (py - 4.5).toFixed(1) + '" width="9" height="9" fill="' + C.paper + '" stroke="' + C.ink + '" stroke-width="2"></rect>';
      });
      out += '<text x="' + padL + '" y="' + (H - 6) + '" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">旧</text>';
      out += '<text x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">新 · ' + list[n - 1].date.slice(0, 5) + '</text></svg>';
      return out;
    }
  
    function svgRungs(rows, W, H, o) {
      o = o || {};
      var padL = 86, padR = 84, rowH = H / rows.length;
      var mainFill = o.mainFill || C.ink, refFill = o.refFill || C.blue, text = o.text || C.ink, refText = o.refText || C.ink;
      var refLabel = o.refLabel || '队均';
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="双条对比">';
      rows.forEach(function (r, i) {
        var cy = i * rowH + rowH / 2, max = Math.max(1, r.me, r.team) * 1.1, avail = W - padL - padR;
        var wMe = avail * r.me / max, wTeam = avail * r.team / max;
        out += '<text x="0" y="' + (cy + 5) + '" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="14" fill="' + text + '">' + r.name + '</text>';
        out += '<rect x="' + padL + '" y="' + (cy - 12).toFixed(1) + '" width="' + wMe.toFixed(1) + '" height="12" fill="' + mainFill + '"></rect>';
        out += '<rect x="' + padL + '" y="' + (cy + 4).toFixed(1) + '" width="' + wTeam.toFixed(1) + '" height="6" fill="' + refFill + '"></rect>';
        out += '<text x="' + (padL + wMe + 8).toFixed(1) + '" y="' + (cy - 3) + '" font-family="Helvetica, Arial, sans-serif" font-weight="900" font-size="12" fill="' + text + '">' + (r.now || (o.fmt ? o.fmt(r.me) : r.me)) + '</text>';
        out += '<text x="' + (W - padR + 8) + '" y="' + (cy + 12) + '" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + refText + '">' + refLabel + ' ' + (r.was || (o.fmt ? o.fmt(r.team) : r.team)) + '</text>';
      });
      out += '</svg>';
      return out;
    }
  
    function svgDamage(list, W, H) {
      var padL = 44, padR = 16, padT = 18, padB = 28, base = H - padB, max = Math.max(36000, ...list.map(g => Math.ceil(g.dmg / 3000) * 3000)), n = list.length;
      var step = (W - padL - padR) / n, bw = step * .66;
      var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="伤害走势">';
      [0, max/3, max*2/3, max].forEach(function (v) {
        var yy = base - v / max * (base - padT);
        out += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy + '" stroke="' + C.ink + '" stroke-width="' + (v === 0 ? 2 : 1) + '" stroke-opacity="' + (v === 0 ? 1 : .25) + '"></line>';
        out += '<text x="' + (padL - 8) + '" y="' + (yy + 4) + '" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">' + (v ? v / 1000 + 'K' : '0') + '</text>';
      });
      list.forEach(function (g, i) {
        var h = g.dmg / max * (base - padT), x = padL + step * i + (step - bw) / 2;
        out += '<rect x="' + x.toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" fill="' + (g.win ? C.ink : C.accent) + '"></rect>';
      });
      out += '<text x="' + padL + '" y="' + (H - 6) + '" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">旧</text>';
      out += '<text x="' + (W - padR) + '" y="' + (H - 6) + '" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="11" fill="' + C.ink + '">新</text></svg>';
      return out;
    }
  
    function chartHtml(o) {
      return '<figure class="chart ' + o.cls + '">' +
        '<figcaption><h3>' + o.title + '</h3><span class="src">' + o.src + '</span></figcaption>' +
        (o.legend || '') + o.svg + '<p class="foot">' + o.foot + '</p></figure>';
    }
  
    function renderCharts(d) {
      if (!d.recent.length) {
        return '<div class="empty" style="grid-column:1/-1"><b>当前筛选下暂无图表</b><small>选择「排位」「匹配」或「全部」查看。</small></div>';
      }
      const rows = d.rungs;
      return [
        chartHtml({
          cls: 'span12', title: '逐场胜负条码 · 近 ' + d.recent.length + ' 场', src: 'L3 BARCODE',
          legend: '<div class="legend"><span><i style="background:var(--black)"></i>胜 · 高度随评分</span><span><i style="background:var(--red)"></i>负</span></div>',
          svg: svgBarcode(d.recent.slice().reverse(), 1392, 190),
          foot: '1 块 = 1 场对局 · 左旧右新 · ' + d.label
        }),
        chartHtml({
          cls: 'span6 br', title: '近 ' + d.recent.length + ' 场评分走势', src: 'F2 HAIRLINE',
          legend: '<div class="legend"><span><i style="background:var(--red)"></i>胜</span><span><i style="background:var(--white);outline:2px solid var(--black)"></i>负</span></div>',
          svg: svgLine(d.recent.slice().reverse(), 640, 230),
          foot: '1 点 = 1 场 · 红方 = 胜 / 空心 = 负 · 纵轴为自定义评分（0–100）'
        }),
        chartHtml({
          cls: 'span6', title: '本人 vs 同队均值', src: 'F6 PAIRED RUNGS',
          legend: '<div class="legend"><span><i style="background:var(--black);height:12px"></i>本人</span><span><i style="background:var(--blue);height:6px"></i>同队 5 人均值</span></div>',
          svg: svgRungs(rows, 640, 230, { fmt: fmtK }),
          foot: '四类各自归一 · 单位为对局内数值'
        }),
        chartHtml({
          cls: 'span12', title: '对英雄伤害走势 · 近 ' + d.recent.length + ' 场', src: 'F3 COLUMN BLOCKS',
          legend: '<div class="legend"><span><i style="background:var(--black)"></i>胜局</span><span><i style="background:var(--red)"></i>负局</span></div>',
          svg: svgDamage(d.recent.slice().reverse(), 1392, 200),
          foot: '1 块 = 1 场 · 高度 = 对英雄伤害'
        })
      ].join('');
    }
  
    function renderCompare(rows) {
      if (!rows.length) return '<p class="empty">当前模式不足 40 场，暂无两期对比。</p>';
      return '<div class="cmp-left">' +
        '<table class="htable"><thead><tr><th>两期对比 · 指标</th><th class="num">前 20 场</th><th class="num">近 20 场</th><th class="num">变化</th></tr></thead><tbody>' +
        rows.map(function (r) {
          var up = r.delta >= 0;
          return '<tr><td>' + r.name + '</td><td class="num was">' + r.was + '</td><td class="num">' + r.now + '</td>' +
            '<td class="num"><span class="delta ' + (up ? 'up' : 'down') + '">' + (Number.parseFloat(r.deltaText) === 0 ? '— ' : up ? '▲ +' : '▼ ') + r.deltaText.replace(/^\+/, '') + '</span></td></tr>';
        }).join('') + '</tbody></table>' +
        '<p class="note">按当前模式筛选后的最近 40 场切分；不足 40 场不做两期对比，不补零。</p></div>' +
        '<div class="cmp-right">' +
        '<p class="eyebrow">近 20 场 vs 前 20 场</p>' +
        '<div class="legend"><span><i style="background:var(--white);height:10px"></i>近 20 场</span><span><i style="background:var(--yellow);height:5px"></i>前 20 场</span></div>' +
        svgRungs(rows, 500, 230, { mainFill: C.paper, refFill: C.yellow, text: C.paper, refText: C.paper, refLabel: '前20', fmt: v => String(+v.toFixed(2)) }) +
        '</div>';
    }
  
    return `<div class="charts">${renderCharts(d)}</div><div class="cmp">${renderCompare(d.compare)}</div>`;
  };
})(window.RS);
