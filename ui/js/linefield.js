/* RiftScope 观峡 · 量化线场（quantized-line-field 主题）
   — 线条化 ID 卡（hero 线场字） + 线条画图表（单卡量化线场，选项切换 / 指针扫描 / 倾斜抬升）
   引擎移植自 redesign/02-quantized-line-field.html：亮度场 → 每 2 行一段竖线，线宽 4 档、透明度 4 档。 */
(function () {
  'use strict';
  const RS = (window.RS = window.RS || {});
  const U = RS.util;
  const esc = U.esc;

  // ── 调参（与参考 HTML 同一套数值；tiltX / tiltY 设 0 可关掉卡片倾斜）──
  const LE = {
    gridX: 140, gridY: 84,
    widths: [0.38, 1.12, 2.28, 3.80],      // 四档线宽，乘 (cell / 5.25)
    alphas: [0.11, 0.60, 0.93, 1],
    buckets: [0.12, 0.42, 0.89],            // 亮度分档阈值
    flow: 0.17,                             // 噪声向下流动速度
    pulse: 5.5,                             // 指针脉冲衰减
    radiusK: 0.28,                          // 斥力半径 / 网格短边
    force: 30,                              // 斥力目标位移 px
    springK: 145, springC: 19,              // 每格斥力弹簧
    tiltX: 2.4, tiltY: 2.4, lift: 5,        // 卡片倾斜角度与抬升
    rotateMs: 10000,                        // 图表自动轮播间隔（点选项会重置）
  };
  const CFG = { rotate: true };

  function bucketOf(v) { return v < LE.buckets[0] ? 0 : v < LE.buckets[1] ? 1 : v < LE.buckets[2] ? 2 : 3; }

  const noiseLattice = new Float32Array(128 * 128);
  (function () {
    let s = 7319;
    for (let i = 0; i < noiseLattice.length; i += 1) {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
      noiseLattice[i] = (s >>> 0) / 4294967295 * 2 - 1;
    }
  })();
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = noiseLattice[(iy & 127) * 128 + (ix & 127)];
    const b = noiseLattice[(iy & 127) * 128 + ((ix + 1) & 127)];
    const c = noiseLattice[((iy + 1) & 127) * 128 + (ix & 127)];
    const d = noiseLattice[((iy + 1) & 127) * 128 + ((ix + 1) & 127)];
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }

  // ── 共享 rAF 循环 ────────────────────────────────────────────
  const fields = [];
  let raf = 0, lastT = 0, clock = 0;
  let motionOn = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMq = (e) => { motionOn = !e.matches; lastT = 0; requestFrame(); };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
    else if (mq.addListener) mq.addListener(onMq);
  }
  function requestFrame() {
    if (raf || document.hidden || !fields.length) return;
    raf = requestAnimationFrame(tick);
  }
  function tick(ts) {
    raf = 0;
    if (document.hidden || !fields.length) return;
    const dt = lastT ? Math.min((ts - lastT) / 1000, 1 / 30) : 1 / 60;
    lastT = ts;
    if (motionOn) clock += dt;
    let busy = false;
    for (let i = fields.length - 1; i >= 0; i -= 1) {
      if (fields[i].visible && fields[i].draw(dt)) busy = true;
    }
    if (busy) raf = requestAnimationFrame(tick);
    else lastT = 0;
  }
  document.addEventListener('visibilitychange', () => { restartRotate(); if (!document.hidden) { lastT = 0; requestFrame(); } });

  function createLineField(o) {
    const GX = o.gx || LE.gridX, GY = o.gy || LE.gridY;
    const COUNT = GX * GY;
    const canvas = o.canvas, host = o.host || canvas;
    const ctx = canvas.getContext('2d');
    let ink = o.ink || '#141614';
    let ink2 = o.ink2 || ink;
    let dim = o.dim || 'rgba(27,29,27,.56)';
    const seed = o.seed == null ? 7 : o.seed;
    const padX = o.padX == null ? 40 : o.padX;
    const padTop = o.padTop == null ? 36 : o.padTop;
    const padBottom = o.padBottom == null ? 44 : o.padBottom;
    const tiltOn = o.tilt !== false && LE.tiltX > 0;
    let decorate = o.decorate || null;
    const flowV = o.flowV == null ? 0.75 : o.flowV;
    const onStatus = o.status || null;

    const zeroField = new Float32Array(COUNT);
    let field = o.field || new Float32Array(COUNT);
    let field2 = o.field2 || zeroField;
    let prevField = null, prevField2 = null, morph = 1;
    let W = 0, H = 0, dpr = 0, cell = 4, plotX = 0, plotY = 0, widthScale = 1, radius = 80;

    const ax = new Float32Array(COUNT), ay = new Float32Array(COUNT);
    const avx = new Float32Array(COUNT), avy = new Float32Array(COUNT);
    const ptr = { x: -1e4, y: -1e4, ix: -1e4, iy: -1e4, pulse: 0, active: false };
    let hoverMix = 0;
    const tilt = { rx: 0, ry: 0, ty: 0, vrx: 0, vry: 0, vty: 0, trx: 0, try_: 0, tty: 0 };
    let statusText = '';
    let ro = null, io = null;

    function setStatus(text) {
      if (text === statusText) return;
      statusText = text;
      if (onStatus) onStatus(text);
    }

    function resize() {
      if (!canvas.isConnected) return;
      const r = canvas.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      W = Math.max(120, r.width); H = Math.max(120, r.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const availW = W - padX * 2, availH = H - padTop - padBottom;
      cell = Math.max(1.2, Math.min(availW / GX, availH / GY));
      widthScale = Math.min(1.35, cell / 4.9);
      plotX = (W - cell * GX) / 2;
      plotY = padTop + Math.max(0, (availH - cell * GY) / 2);
      radius = Math.max(40, Math.min(cell * GX, cell * GY) * LE.radiusK);
      ax.fill(0); ay.fill(0); avx.fill(0); avy.fill(0);
      requestFrame();
    }

    function setField(next, next2, animate) {
      next = next || zeroField;
      next2 = next2 || zeroField;
      if (animate && motionOn) {
        prevField = field;
        prevField2 = field2;
        field = next;
        field2 = next2;
        morph = 0;
        if (ptr.active) ptr.pulse = Math.max(ptr.pulse, 0.85);
      } else {
        prevField = null;
        prevField2 = null;
        field = next;
        field2 = next2;
        morph = 1;
      }
      requestFrame();
    }

    function draw(dt) {
      if (!W) resize();
      if (!W) return false;
      ctx.clearRect(0, 0, W, H);

      if (morph < 1) morph = motionOn ? Math.min(1, morph + dt / 0.4) : 1;
      const e = morph >= 1 ? 1 : 1 - Math.pow(1 - morph, 3);
      if (morph >= 1) { prevField = null; prevField2 = null; }

      const active = ptr.active;
      if (motionOn) hoverMix += ((active ? 1 : 0) - hoverMix) * (1 - Math.exp(-dt * 9));
      else hoverMix = active ? 1 : 0;
      if (hoverMix < 0.001) hoverMix = 0;

      const strength = motionOn && active ? ptr.pulse : 0;
      if (motionOn) {
        ptr.pulse *= Math.exp(-dt * LE.pulse);
        if (ptr.pulse < 0.001) ptr.pulse = 0;
      }

      const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const paths2 = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const nx = (60 / GX) * 0.15, ny = (60 / GY) * 0.16;
      const R = radius;
      let row, col;
      for (row = 0; row < GY; row += 2) {
        const baseY = plotY + (row + 1) * cell;
        const baseA = row * GX, baseB = (row + 1) * GX;
        for (col = 0; col < GX; col += 1) {
          const idx = baseA + col;
          let v, vb = 0;
          if (prevField) {
            const a1 = prevField[idx], b1 = field[idx];
            const a2 = prevField[baseB + col], b2 = field[baseB + col];
            v = ((a1 + (b1 - a1) * e) + (a2 + (b2 - a2) * e)) * 0.5;
            const c1 = prevField2[idx], d1 = field2[idx];
            const c2 = prevField2[baseB + col], d2 = field2[baseB + col];
            vb = ((c1 + (d1 - c1) * e) + (c2 + (d2 - c2) * e)) * 0.5;
          } else {
            v = (field[idx] + field[baseB + col]) * 0.5;
            vb = (field2[idx] + field2[baseB + col]) * 0.5;
          }
          if (v < 0) v = 0; else if (v > 1) v = 1;
          if (vb < 0) vb = 0; else if (vb > 1) vb = 1;
          const flow = vnoise(col * nx + seed, row * ny - clock * LE.flow);
          const signal = v * 0.94 + flow * 0.12 * (0.25 + v * flowV);

          const baseX = plotX + (col + 0.5) * cell;
          if (motionOn) {
            let tx = 0, ty = 0;
            if (active && strength > 0.0001) {
              const px = baseX - ptr.x, py = baseY - ptr.y;
              const dist = Math.max(0.1, Math.sqrt(px * px + py * py));
              const infl = 1 - dist / R;
              if (infl > 0) {
                const force = infl * infl * strength * LE.force;
                tx = px / dist * force;
                ty = py / dist * force * 0.58;
              }
            }
            avx[idx] += ((tx - ax[idx]) * LE.springK - avx[idx] * LE.springC) * dt;
            avy[idx] += ((ty - ay[idx]) * LE.springK - avy[idx] * LE.springC) * dt;
            ax[idx] += avx[idx] * dt;
            ay[idx] += avy[idx] * dt;
          }
          const x = baseX + ax[idx];
          const y = baseY + ay[idx];

          const level = bucketOf(signal);
          const half = Math.max(0.35, (cell * 2 - 0.7) / 2);
          const path = paths[level];
          path.moveTo(x, y - half);
          path.lineTo(x, y + half);
          if (vb > 0.005) {
            const sig2 = vb * 0.94 + flow * 0.12 * (0.25 + vb * flowV);
            const lv2 = bucketOf(sig2);
            paths2[lv2].moveTo(x, y - half);
            paths2[lv2].lineTo(x, y + half);
          }
        }
      }

      ctx.lineCap = 'butt';
      ctx.strokeStyle = ink;
      for (let lv = 0; lv < 4; lv += 1) {
        ctx.lineWidth = LE.widths[lv] * widthScale * (o.idField && lv>=2 ? 1.24 : 1);
        ctx.globalAlpha = LE.alphas[lv];
        ctx.stroke(paths[lv]);
      }

      if (ink2 !== ink) {
        ctx.strokeStyle = ink2;
        for (let lv = 0; lv < 4; lv += 1) {
          ctx.lineWidth = LE.widths[lv] * widthScale;
          ctx.globalAlpha = LE.alphas[lv];
          ctx.stroke(paths2[lv]);
        }
      }
      ctx.globalAlpha = 1;

      if (decorate) {
        ctx.save();
        decorate(ctx, {
          plotX: plotX, plotY: plotY, cell: cell, GX: GX, GY: GY, W: W, H: H,
          ink: ink, ink2: ink2, dim: dim,
          px: ptr.x, py: ptr.y, gx: (ptr.x - plotX) / cell, gy: (ptr.y - plotY) / cell, active: active,
        });
        ctx.restore();
      }

      if (tiltOn) {
        const pairs = [['rx', 'trx', 'vrx'], ['ry', 'try_', 'vry'], ['ty', 'tty', 'vty']];
        for (let ti = 0; ti < 3; ti += 1) {
          const k0 = pairs[ti][0], k1 = pairs[ti][1], k2 = pairs[ti][2];
          const acc = -300 * (tilt[k0] - tilt[k1]) - 34 * tilt[k2];
          tilt[k2] += acc * dt;
          tilt[k0] += tilt[k2] * dt;
        }
        host.style.setProperty('--rx', tilt.rx.toFixed(3) + 'deg');
        host.style.setProperty('--ry', tilt.ry.toFixed(3) + 'deg');
        host.style.setProperty('--ty', tilt.ty.toFixed(2) + 'px');
      }

      if (active) setStatus('Scanning');
      else if (hoverMix < 0.05) setStatus('Hover to scan');

      return motionOn;
    }

    function toLocal(e) {
      const r = canvas.getBoundingClientRect();
      ptr.x = e.clientX - r.left;
      ptr.y = e.clientY - r.top;
    }
    function aimTilt(e, on) {
      if (!tiltOn || !motionOn) return;
      if (!on) {
        tilt.trx = 0; tilt.try_ = 0; tilt.tty = 0;
        host.classList.remove('is-lifted');
        return;
      }
      const r = host.getBoundingClientRect();
      const fx = (e.clientX - r.left) / Math.max(1, r.width);
      const fy = (e.clientY - r.top) / Math.max(1, r.height);
      tilt.trx = LE.tiltX * 2 * (0.5 - fy);
      tilt.try_ = LE.tiltY * 2 * (fx - 0.5);
      tilt.tty = -LE.lift;
      host.classList.add('is-lifted');
    }
    function onEnter(e) {
      if (e.pointerType !== 'touch') ptr.active = true;
      ptr.pulse = 1;
      toLocal(e);
      if (e.pointerType !== 'touch') aimTilt(e, true);
      requestFrame();
    }
    function onMove(e) {
      if (Math.hypot(e.clientX - ptr.ix, e.clientY - ptr.iy) > 1.5) {
        ptr.pulse = 1; ptr.ix = e.clientX; ptr.iy = e.clientY;
      }
      toLocal(e);
      if (e.pointerType !== 'touch') { ptr.active = true; aimTilt(e, true); }
      requestFrame();
    }
    function onLeave() {
      ptr.active = false; ptr.pulse = 0;
      aimTilt(null, false);
      requestFrame();
    }
    function onDown(e) {
      if (e.pointerType === 'touch') { ptr.active = true; ptr.pulse = 1; toLocal(e); requestFrame(); }
    }
    function onUp(e) {
      if (e.pointerType === 'touch') onLeave();
    }
    function onFocusIn() { ptr.active = true; requestFrame(); }
    function onFocusOut(e) { if (!host.contains(e.relatedTarget)) { ptr.active = false; ptr.pulse = 0; aimTilt(null, false); requestFrame(); } }
    host.addEventListener('pointerenter', onEnter);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointerleave', onLeave);
    host.addEventListener('pointercancel', onLeave);
    host.addEventListener('pointerup', onUp);
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('focusout', onFocusOut);

    const api = {
      visible: true,
      draw: draw,
      setField: setField,
      resize: resize,
      redraw: function () { requestFrame(); },
      setHandlers: function (h) {
        if (h) {
          if ('decorate' in h) decorate = h.decorate;
        }
        statusText = '';
        requestFrame();
      },
      setPalette: function (p) {
        if (p.ink) ink = p.ink;
        if (p.ink2) ink2 = p.ink2;
        if (p.dim) dim = p.dim;
        requestFrame();
      },
      destroy: function () {
        api.visible = false;
        const i = fields.indexOf(api);
        if (i >= 0) fields.splice(i, 1);
        if (ro) { try { ro.disconnect(); } catch (_) {} ro = null; }
        if (io) { try { io.disconnect(); } catch (_) {} io = null; }
        host.removeEventListener('pointerenter', onEnter);
        host.removeEventListener('pointermove', onMove);
        host.removeEventListener('pointerdown', onDown);
        host.removeEventListener('pointerleave', onLeave);
        host.removeEventListener('pointercancel', onLeave);
        host.removeEventListener('pointerup', onUp);
        host.removeEventListener('focusin', onFocusIn);
        host.removeEventListener('focusout', onFocusOut);
      },
    };
    fields.push(api);

    if (window.ResizeObserver) {
      ro = new ResizeObserver(function () { if (canvas.isConnected) resize(); });
      ro.observe(canvas);
    }
    if (window.IntersectionObserver) {
      io = new IntersectionObserver(function (entries) {
        api.visible = entries[0].isIntersecting;
        if (api.visible) requestFrame();
      }, { rootMargin: '80px' });
      io.observe(host);
    }
    resize();
    return api;
  }

  // ── 图表：把数据写成亮度场（x 左旧右新；y=0 顶部） ─────────────
  function newField() { return new Float32Array(LE.gridX * LE.gridY); }
  function chronoOf(d) { return d.recent.slice().reverse(); }

  // 条码：一场四列、组间距均匀铺满；baseY 在上下正中
  function barcodeLayout(n) {
    const gap = Math.max(6, Math.min(12, Math.floor(LE.gridX / Math.max(1, n))));
    const x0 = Math.round((LE.gridX - gap * n) / 2) + Math.floor((gap - 4) / 2);
    return { gap: gap, x0: x0, baseY: LE.gridY / 2 };
  }
  // 伤害柱：保持原密布局
  function denseLayout(n) {
    const cp = Math.max(4, Math.min(6, Math.floor((LE.gridX - 20) / Math.max(1, n))));
    return { cp: cp, x0: Math.round((LE.gridX - n * cp) / 2) };
  }

  function buildBarcode(chrono) {
    const F = newField(), GX = LE.gridX, GY = LE.gridY;
    if (!chrono.length) return F;
    const L = barcodeLayout(chrono.length);
    const maxLen = L.baseY - 3;
    for (let i = 0; i < chrono.length; i += 1) {
      const g = chrono[i];
      const len = Math.max(5, Math.min(maxLen, maxLen * (g.score - 45) / 55));
      const peak = g.win ? 1.02 : 0.4;
      for (let k = 0; k < 4; k += 1) {
        const x = L.x0 + i * L.gap + k;
        if (x < 0 || x >= GX) continue;
        for (let r = 0; r < GY; r += 1) {
          const dist = g.win ? (L.baseY - 1 - r) : (r - L.baseY);
          if (dist < 0) continue;
          const t = dist / len;
          if (t >= 1) continue;
          const v = Math.min(1, peak * Math.pow(1 - t, 0.55));
          const idx = r * GX + x;
          if (v > F[idx]) F[idx] = v;
        }
      }
    }
    return F;
  }

  // Keep the 100-point ceiling and leave space below the lowest score.
  function scoreScale(games) {
    const low = Math.max(0, Math.min(40, Math.floor((Math.min(...games.map(g=>g.score))-4)/10)*10));
    const ticks = [low];
    for (let v=low+20; v<=100; v+=20) ticks.push(v);
    if (ticks.at(-1)!==100) ticks.push(100);
    return {low, ticks, row: value => 8 + (100-value)/(100-low)*(LE.gridY-16)};
  }

  function buildScore(chrono) {
    const F = newField(), GX = LE.gridX, GY = LE.gridY;
    if (!chrono.length) return F;
    const x0 = 8, x1 = GX - 8, n = chrono.length;
    const scale = scoreScale(chrono);
    const scores = chrono.map((g) => g.score);
    for (let col = x0 - 1; col <= x1 + 1; col += 1) {
      if (col < 0 || col >= GX) continue;
      const t = Math.max(0, Math.min(1, (col - x0) / (x1 - x0)));
      const pos = t * (n - 1);
      const i0 = Math.floor(pos), i1 = Math.min(n - 1, i0 + 1), f = pos - i0;
      const s = scores[i0] + (scores[i1] - scores[i0]) * f;
      const rowF = scale.row(s);
      for (let r = 0; r < GY; r += 1) {
        const dd = r - rowF;
        const v = Math.exp(-(dd * dd) / (2 * 1.85 * 1.85)) * 1.03 + Math.exp(-(dd * dd) / (2 * 5 * 5)) * 0.05;
        if (v > 0.03) F[r * GX + col] = Math.min(1, v);
      }
    }
    return F;
  }

  function buildDamage(chrono) {
    const GX = LE.gridX, GY = LE.gridY;
    const winF = newField(), loseF = newField();
    if (!chrono.length) return { a: loseF, b: winF };
    const L = denseLayout(chrono.length);
    const baseY = GY - 8, topLimit = 7;
    let maxD = 0;
    chrono.forEach((g) => { if (g.dmg > maxD) maxD = g.dmg; });
    maxD = Math.ceil(maxD / 4000) * 4000 || 1;
    for (let i = 0; i < chrono.length; i += 1) {
      const g = chrono[i];
      const F = g.win ? winF : loseF;
      const h = Math.max(2, g.dmg / maxD * (baseY - topLimit));
      const peak = g.win ? 1.02 : 0.94;
      for (let k = 0; k < L.cp; k += 1) {
        const x = L.x0 + i * L.cp + k;
        if (x < 0 || x >= GX) continue;
        const edge = (k === 0 || k === L.cp - 1) ? 0.82 : 1;
        for (let r = 0; r < GY; r += 1) {
          const dist = baseY - r;
          if (dist < 0 || dist > h) continue;
          const t = dist / h;
          const v = Math.min(1, peak * edge * (0.26 + 0.78 * Math.pow(1 - t, 0.62)));
          const idx = r * GX + x;
          if (v > F[idx]) F[idx] = v;
        }
      }
    }
    return { a: loseF, b: winF };
  }

  // 双条对比：每行恰好两条（按采样带整带写入，不写高斯尾巴）：
  // a = 对照（同队 / 前 20 场，灰），b = 本人 / 近 20 场（蓝）
  function pairedGeom(rows) {
    const n = rows.length, GX = LE.gridX, GY = LE.gridY;
    const top = 2, bot = 2, blockH = (GY - top - bot) / Math.max(1, n);
    const x0 = 8, avail = GX - 16, maxBand = GY / 2 - 1;
    return rows.map((r, b) => {
      const max = Math.max(r.me, r.team) * 1.04 || 1;
      let bandMe = Math.floor((top + blockH * b + blockH * 0.32) / 2);
      let bandTeam = Math.floor((top + blockH * b + blockH * 0.64) / 2);
      bandMe = Math.max(0, Math.min(maxBand, bandMe));
      bandTeam = Math.max(0, Math.min(maxBand, bandTeam));
      if (bandTeam <= bandMe) bandTeam = Math.min(maxBand, bandMe + 1);
      return {
        row: r, bandMe: bandMe, bandTeam: bandTeam,
        lenMe: Math.max(0.5, r.me / max * avail),
        lenTeam: Math.max(0.5, r.team / max * avail),
      };
    });
  }
  function buildPaired(rows) {
    const GY = LE.gridY, GX = LE.gridX;
    const teamF = newField(), meF = newField();
    if (!rows || !rows.length) return { a: teamF, b: meF };
    const x0 = 8;
    pairedGeom(rows).forEach((g) => {
      for (let x = 0; x < GX; x += 1) {
        const dx = x - x0;
        if (dx < 0) continue;
        const inMe = dx <= g.lenMe, inTeam = dx <= g.lenTeam;
        if (!inMe && !inTeam) continue;
        for (let k = 0; k < 2; k += 1) {
          const rMe = g.bandMe * 2 + k, rTeam = g.bandTeam * 2 + k;
          if (inMe && rMe < GY) meF[rMe * GX + x] = 1;
          if (inTeam && rTeam < GY) teamF[rTeam * GX + x] = 0.55;
        }
      }
    });
    return { a: teamF, b: meF };
  }

  // ── 图上极简标注（刻度 / 日期 / 悬停读数，不画边框） ─────────────
  function txt(ctx, x, y, s, color, align, size, weight) {
    ctx.font = (weight ? weight + ' ' : '') + (size || 10) + 'px Consolas, "Cascadia Mono", ui-monospace, monospace';
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
  }
  function footY(L) { return Math.min(L.H - 12, L.plotY + L.GY * L.cell + 17); }

  function decorateBarcode(ctx, L, d) {
    const ch = chronoOf(d), n = ch.length;
    if (!n) return;
    const lay = barcodeLayout(n), maxLen = lay.baseY - 3;
    const xa = L.plotX + lay.x0 * L.cell;
    const xb = L.plotX + (lay.x0 + (n - 1) * lay.gap + 4) * L.cell;
    const yBase = L.plotY + lay.baseY * L.cell;
    ctx.save();
    ctx.globalAlpha = 0.3; ctx.strokeStyle = L.ink; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(xa - 6, yBase); ctx.lineTo(xb + 6, yBase); ctx.stroke();
    ctx.restore();
    txt(ctx, xa, footY(L), ch[0].date.slice(0, 5), L.dim, 'left', 9.5);
    txt(ctx, xb, footY(L), ch[n - 1].date.slice(0, 5), L.dim, 'right', 9.5);
    // 右侧 y 轴：基线 = 45 分，刻度按「线长 = 评分」换算，上下各一组
    const ax = L.plotX + L.GX * L.cell + 8;
    const yTop = yBase - maxLen * L.cell;
    const yBot = yBase + maxLen * L.cell;
    ctx.save();
    ctx.globalAlpha = 0.3; ctx.strokeStyle = L.ink; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(ax, yTop); ctx.lineTo(ax, yBot); ctx.stroke();
    ctx.restore();
    const ticks = [45, 60, 80, 100];
    ticks.forEach((v) => {
      const off = v === 45 ? 0 : maxLen * (v - 45) / 55 * L.cell;
      const list = v === 45 ? [0] : [-off, off];
      list.forEach((dy) => {
        const y = yBase + dy;
        ctx.save();
        ctx.globalAlpha = 0.34; ctx.strokeStyle = L.ink; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(ax - 4, y); ctx.lineTo(ax, y); ctx.stroke();
        ctx.restore();
        txt(ctx, ax + 5, y + 3.3, String(v), L.dim, 'left', 9.5);
      });
    });
  }

  function decorateScore(ctx, L, d) {
    const ch = chronoOf(d), n = ch.length;
    if (!n) return;
    const x0 = 8, x1 = L.GX - 8;
    const scale = scoreScale(ch);
    scale.ticks.forEach((v) => {
      const rowF = scale.row(v);
      const y = L.plotY + (rowF + 0.5) * L.cell;
      ctx.save();
      ctx.globalAlpha = 0.26; ctx.strokeStyle = L.ink; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(L.plotX + x0 * L.cell, y); ctx.lineTo(L.plotX + (x0 + 2.2) * L.cell, y); ctx.stroke();
      ctx.restore();
      txt(ctx, L.plotX + (x0 - 0.9) * L.cell, y + 3.2, String(v), L.dim, 'right', 9.5);
    });
    txt(ctx, L.plotX + x0 * L.cell, footY(L), ch[0].date.slice(0, 5), L.dim, 'left', 9.5);
    txt(ctx, L.plotX + x1 * L.cell, footY(L), ch[n - 1].date.slice(0, 5), L.dim, 'right', 9.5);
    // 最高 / 最低分直接标在走势的波峰 / 波谷
    let hi = 0, lo = 0;
    for (let i = 1; i < n; i += 1) {
      if (ch[i].score > ch[hi].score) hi = i;
      if (ch[i].score < ch[lo].score) lo = i;
    }
    (hi === lo ? [[hi,-1]] : [[hi, -1], [lo, 1]]).forEach((pair) => {
      const g = ch[pair[0]];
      const t = n > 1 ? pair[0] / (n - 1) : 0.5;
      const px = L.plotX + (x0 + t * (x1 - x0) + 0.5) * L.cell;
      const py = L.plotY + (scale.row(g.score) + 0.5) * L.cell;
      ctx.save();
      ctx.fillStyle = L.ink;
      ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      const align = px > L.W - 44 ? 'right' : px < 44 ? 'left' : 'center';
      txt(ctx, px, pair[1] < 0 ? py - 22 : py + 32, g.score.toFixed(1), L.ink, align, 11.5, 600);
    });
  }

  function decorateDamage(ctx, L, d) {
    const ch = chronoOf(d), n = ch.length;
    if (!n) return;
    const lay = denseLayout(n);
    const baseY = L.GY - 8, topLimit = 7;
    let maxD = 0;
    ch.forEach((g) => { if (g.dmg > maxD) maxD = g.dmg; });
    maxD = Math.ceil(maxD / 4000) * 4000 || 1;
    const xa = L.plotX + lay.x0 * L.cell;
    const xb = L.plotX + (lay.x0 + n * lay.cp) * L.cell;
    txt(ctx, xa, footY(L), ch[0].date.slice(0, 5), L.dim, 'left', 9.5);
    txt(ctx, xb, footY(L), ch[n - 1].date.slice(0, 5), L.dim, 'right', 9.5);
    // 柱顶伤害数值：胜局蓝、负局黑，与横向条的条末数字同样式
    const fs = Math.min(8.5, lay.cp * L.cell * 0.3);
    if (fs < 6) return;
    for (let i = 0; i < n; i += 1) {
      const g = ch[i];
      const h = Math.max(2, g.dmg / maxD * (baseY - topLimit));
      const cx = L.plotX + (lay.x0 + i * lay.cp + lay.cp / 2) * L.cell;
      const topY = L.plotY + (baseY - h) * L.cell;
      txt(ctx, cx, topY - 5, U.fmtK(g.dmg), g.win ? L.ink2 : L.ink, 'center', fs, 600);
    }
  }

  function decoratePaired(ctx, L, rows) {
    if (!rows || !rows.length) return;
    const geom = pairedGeom(rows), x0 = 8;
    geom.forEach((g) => {
      const r = g.row;
      txt(ctx, L.plotX + (x0 + 0.5) * L.cell, L.plotY + (g.bandMe * 2 - 1.7) * L.cell, r.name, L.dim, 'left', 9.5);
      const yMe = L.plotY + (g.bandMe * 2 + 1) * L.cell;
      const yTeam = L.plotY + (g.bandTeam * 2 + 1) * L.cell;
      const xMe = L.plotX + (x0 + g.lenMe) * L.cell + 8;
      const xTeam = L.plotX + (x0 + g.lenTeam) * L.cell + 8;
      if (r.meText) {
        const rightMe = xMe > L.W - 50;
        txt(ctx, rightMe ? L.W - 8 : xMe, yMe + 3.4, r.meText, L.ink2, rightMe ? 'right' : 'left', 10.5, 600);
      }
      if (r.teamText) {
        const rightTeam = xTeam > L.W - 50;
        txt(ctx, rightTeam ? L.W - 8 : xTeam, yTeam + 3.4, r.teamText, L.dim, rightTeam ? 'right' : 'left', 10.5);
      }
    });
  }

  // ── 左栏读数 ─────────────────────────────────────────────────
  function legendHtml(inner) { return '<div class="cc-legend">' + inner + '</div>'; }
  function listHtml(items) {
    if (!items.length) return '';
    return '<ul class="cc-read">' + items.map((it) =>
      '<li><span class="rn">' + esc(it.n) + '</span>' +
      (it.s ? '<span class="rs">' + esc(it.s) + '</span>' : '') +
      '<span class="rv' + (it.cls ? ' ' + it.cls : '') + '">' + esc(it.v) + '</span></li>').join('') + '</ul>';
  }

  const CHART_DEFS = [
    {
      key: 'barcode', tab: '01 胜负条码', title: '逐场胜负条码',
      desc: '以中线为基线：一场四条竖线，向上为胜、向下为负；评分越高越长、越低越短，离基线越远越淡。右侧 y 轴为评分刻度。',
      build: (d) => ({ a: buildBarcode(chronoOf(d)), b: null }),
      decorate: decorateBarcode,
      side: (d) => {
        const ch = chronoOf(d), n = ch.length;
        if (!n) return '';
        let wins = 0, best = 0;
        ch.forEach((g) => { if (g.win) wins += 1; if (g.score > best) best = g.score; });
        return legendHtml('<span><i class="h4"></i>胜 · 向上</span><span><i class="h2"></i>负 · 向下</span><span>线长 = 评分 · 45 起</span>') +
          listHtml([
            { n: '战绩', s: '近 ' + n + ' 场', v: wins + ' 胜 ' + (n - wins) + ' 负' },
            { n: '胜率', s: '', v: Math.round(wins / n * 100) + '%' },
            { n: '最高评分', s: '', v: best.toFixed(1) },
          ]);
      },
    },
    {
      key: 'score', tab: '02 评分走势', title: '近 20 场评分走势',
      desc: '把每场评分连成一条亮度带：中线满亮成粗线，向两侧逐档收细到发丝；最高分与最低分的位置直接标出数值。',
      build: (d) => ({ a: buildScore(chronoOf(d)), b: null }),
      decorate: decorateScore,
      side: (d) => {
        const ch = chronoOf(d), n = ch.length;
        if (!n) return '';
        let best = ch[0], worst = ch[0], sum = 0;
        ch.forEach((g) => { if (g.score > best.score) best = g; if (g.score < worst.score) worst = g; sum += g.score; });
        return listHtml([
          { n: '最高评分', s: best.champ, v: best.score.toFixed(1) },
          { n: '最低评分', s: worst.champ, v: worst.score.toFixed(1) },
          { n: '场均评分', s: '', v: (sum / n).toFixed(1) },
        ]) + legendHtml('<span><i class="h4"></i>亮带 = 逐场评分</span><span>旧 → 新 · 纵轴 ' + scoreScale(ch).low + '–100</span>');
      },
    },
    {
      key: 'rungs', tab: '03 本人 vs 同队', title: '本人 vs 同队均值',
      desc: '每行两条：上条本人（蓝）、下条同队 5 人均值（灰）；每行按最大值归一，条末标出原始数值。',
      build: (d) => buildPaired(d.rungs || []),
      decorate: (ctx, L, d) => decoratePaired(ctx, L, d.rungs || []),
      side: (d) => {
        const rows = d.rungs || [];
        if (!rows.length) return '';
        return legendHtml('<span><i class="me"></i>本人</span><span><i class="team"></i>同队 5 人均值</span>') +
          listHtml(rows.map((r) => ({ n: r.name, s: '本人 / 队均', v: r.meText + ' / ' + r.teamText })));
      },
    },
    {
      key: 'damage', tab: '04 伤害走势', title: '对英雄伤害走势',
      desc: '每场一段竖柱，高度即伤害；胜局蓝色、负局黑色，柱顶标出该场伤害数值。',
      build: (d) => buildDamage(chronoOf(d)),
      decorate: decorateDamage,
      side: (d) => {
        const ch = chronoOf(d), n = ch.length;
        if (!n) return '';
        let best = 0, bestG = ch[0], sum = 0;
        ch.forEach((g) => { sum += g.dmg; if (g.dmg > best) { best = g.dmg; bestG = g; } });
        return legendHtml('<span><i class="me"></i>胜局</span><span><i class="h4"></i>负局</span><span>高度 = 伤害</span>') +
          listHtml([
            { n: '场均伤害', s: '近 ' + n + ' 场', v: U.fmtK(sum / n) },
            { n: '单场最高', s: bestG.champ, v: U.fmtK(best) },
          ]);
      },
    },
    {
      key: 'compare', tab: '05 两期对比', title: '两期对比',
      desc: '四行指标每行两条：上条近 20 场（蓝）、下条前 20 场（灰）；每行按最大值归一，条末标出数值。不足 40 场不对比。',
      build: (d) => buildPaired(d.compare || []),
      decorate: (ctx, L, d) => decoratePaired(ctx, L, d.compare || []),
      side: (d) => {
        const rows = d.compare || [];
        if (!rows.length) return '<p class="cc-extra-note">前 20 场样本不足（当前筛选下不足 40 场），暂不做两期对比，也不补零。</p>';
        return legendHtml('<span><i class="me"></i>近 20 场</span><span><i class="team"></i>前 20 场</span>') +
          listHtml(rows.map((r) => {
            const up = r.delta >= 0;
            return { n: r.name, s: r.was + ' → ' + r.now, v: (up ? '▲ ' : '▼ ') + r.deltaText, cls: up ? 'up' : 'dn' };
          }));
      },
    },
  ];

  // ── 线场字（线条化 ID）：把玩家 ID + 编号画到离屏画布，再按覆盖率栅格化成亮度场 ──
  // 调参：idRows / tagRows / gapRows = 字号与间距（单位：格），S = 超采样倍数；
  //       放不下时自动整体缩小；最后一行 v 的映射决定笔画粗细（cov 越小越细）
  const ID_FONT = 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif';
  const TAG_FONT = 'Consolas, "Cascadia Mono", ui-monospace, Menlo, monospace';
  function buildIdField(name, tag, gx, gy) {
    const F = new Float32Array(gx * gy);
    const S = 4, GW = gx * S, GH = gy * S;
    const cv = document.createElement('canvas');
    cv.width = GW; cv.height = GH;
    const c = cv.getContext('2d');
    c.textBaseline = 'alphabetic';
    const idRows = gy * .64, tagRows = gy * .39, gapRows = gy * .1;
    let w1 = 0, w2 = 0, gap = 0, k = 1;
    function idFont(kk) { return '600 ' + (idRows * kk * S).toFixed(1) + 'px ' + ID_FONT; }
    function tagFont(kk) { return '600 ' + (tagRows * kk * S).toFixed(1) + 'px ' + TAG_FONT; }
    function layout(kk) {
      c.font = idFont(kk); w1 = c.measureText(name).width;
      c.font = tagFont(kk); w2 = c.measureText(tag).width;
      gap = gapRows * kk * S;
    }
    layout(1);
    k = Math.min(1, (gx - 6) * S / Math.max(1, w1 + gap + w2));
    if (k < 1) layout(k);
    const x0 = (GW - (w1 + gap + w2)) / 2;
    const baseY = (gy * 0.5 + idRows * k * 0.36) * S;
    c.fillStyle = '#fff';
    c.font = idFont(k);
    c.fillText(name, x0, baseY);
    c.font = tagFont(k);
    c.fillText(tag, x0 + w1 + gap, baseY);
    const data = c.getImageData(0, 0, GW, GH).data;
    for (let y = 0; y < gy; y += 1) {
      for (let x = 0; x < gx; x += 1) {
        let sum = 0;
        for (let dy = 0; dy < S; dy += 1) {
          const off = ((y * S + dy) * GW + x * S) * 4 + 3;
          for (let dx = 0; dx < S; dx += 1) sum += data[off + dx * 4];
        }
        const cov = sum / (S * S * 255);
        if (cov <= 0.06) continue;
        F[y * gx + x] = Math.min(1, Math.pow((cov - 0.06) / 0.66, 0.8));
      }
    }
    return F;
  }

  // ── 页面骨架（由 app.js 拼进主页）─────────────────────────────
  function heroHtml(o) {
    return `<section class="hero">
      <div class="heroc" id="fieldCard" aria-label="量化线场：${esc(o.name)}${o.tag ? ' ' + esc(o.tag) : ''}">
        <canvas id="heroCanvas" aria-hidden="true"></canvas>
        <div class="hc-top">
          <p class="eyebrow">${o.eyebrow || ''}</p>
          <span class="hc-coord" id="fieldCoord">Hover to scan</span>
        </div>
        <div class="hc-bottom">
          <div class="hero-meta">${o.metaHtml || ''}</div>
          <div class="hero-actions">${o.actionsHtml || ''}</div>
        </div>
      </div>
    </section>`;
  }

  function frequencyChart(key, tab, title, builds) {
    const rows = builds[key];
    const step = LE.gridX / Math.max(rows.length,4);
    const offset = (LE.gridX - rows.length * step) / 2;
    const base = LE.gridY;
    const height = r => Math.max(2,2*Math.round((base-8)/2*r.n/rows[0].n));
    let lastSize = '';

    return { key, tab, title, desc: `近 ${builds.size} 场 · 同一场只计一次`, frequency:true,
      resetLayout() { lastSize = ""; },
      icons: rows.map(({name,icon,n})=>`<span data-tip="${esc(name)} · ${n} 次">${icon}</span>`).join(''),
      side: () => `<ol class="cc-frequency" data-kind="${key}">${rows.map(({icon,name,n},i)=>`<li><small>${i+1}</small>${icon}<span>${esc(name)}</span><b>${n} 次</b></li>`).join('')}</ol>`,
      build() {
        const a=newField(), b=newField();
        rows.forEach((r,i)=>{
          const center=offset+step*(i+.5);
          const half=Math.floor(step*.33);
          for(let y=base-height(r);y<base;y++) {
            const start=y*LE.gridX+Math.round(center);
            (i ? a : b).fill(1,start-half,start+half);
          }
        });
        return {a,b};
      },
      decorate(ctx,L) {
        const size = L.W + '/' + L.H;
        if (lastSize !== size) {
          const strip = document.getElementById('ccIcons');
          strip.style.left = (L.plotX+offset*L.cell)+'px';
          strip.style.width = (rows.length*step*L.cell)+'px';
          strip.style.top = (L.plotY+base*L.cell+5)+'px';
          strip.style.setProperty('--icon',Math.min(34,step*L.cell*.8)+'px');
          lastSize = size;
        }
        rows.forEach((r,i)=>{
          const x=L.plotX+(offset+step*(i+.5))*L.cell;
          txt(ctx,x,L.plotY+(base-height(r))*L.cell-10,r.n,i?L.ink:L.ink2,'center',20,700);

        });
      }
    };
  }

  function chartsHtml({builds}) {
    CHART_DEFS.splice(5);
    CHART_DEFS.push(frequencyChart('items','06 高频出装','高频出装',builds));
    const kind = builds.onlyHex ? 'hex' : 'runes';
    const title = builds.onlyHex ? '海克斯统计' : '符文统计';
    CHART_DEFS.push(frequencyChart(kind,builds.mixed ? '07 符文 / 海克斯' : '07 '+title,title,builds));
    return `<section class="section-gap">
      <div class="chartwrap">
        <div class="chartcard qlf" id="chartCard" tabindex="0" role="group" aria-label="量化线场图表，可切换选项并移动鼠标扫描">
          <div class="cc-bar">
            <h2 class="cc-kicker">数据图表</h2>
            <div class="cc-tabs" role="tablist" aria-label="图表选项">${CHART_DEFS.map((d) => `<button type="button" class="cc-tab" role="tab" aria-selected="false" data-act="chart-tab" data-chart-tab="${d.key}">${esc(d.tab)}</button>`).join('')}</div>
          </div>
          <div class="cc-main">
            <aside class="cc-side">
              ${builds.mixed ? `<div id="ccKinds" hidden><button class="cc-tab" data-act="chart-tab" data-chart-tab="runes">符文</button><button class="cc-tab" data-act="chart-tab" data-chart-tab="hex">海克斯</button></div>` : ''}
              <h3 class="cc-title" id="chartTitle"></h3>
              <p class="cc-desc" id="chartDesc"></p>
              <div id="chartExtra"></div>
              <div class="cc-status">
                <span id="chartStatus">Hover to scan</span>

              </div>
            </aside>
            <div class="cc-plot" id="ccPlot">
              <canvas id="chartCanvas" aria-hidden="true"></canvas>
              <div id="ccIcons" class="cc-icons"></div>
              <div class="cc-empty" id="ccEmpty" hidden><span>当前筛选下暂无对局</span><small>切换到有对局的模式即可查看线场图表。</small></div>
            </div>
          </div>
        </div>
      </div>
    </section>`;
  }

  // ── 挂载 / 卸载（视图渲染后调用；数据来自 app.js 的 comp）────────
  const state = { chart: 'barcode', kind:'runes' };
  let attached = false;
  let heroField = null, chartField = null;
  let lastD = null;
  let rotateTimer = 0;
  const P = { ink: '#1b1d1b', dim: 'rgba(27,29,27,.56)', blue: '#2152E7' };

  function readPalette() {
    const cs = getComputedStyle(document.getElementById('fieldCard'));
    const g = (n, fb) => (cs.getPropertyValue(n) || '').trim() || fb;
    P.ink = g('--card-ink', '#1b1d1b');
    P.dim = g('--card-dim', 'rgba(27,29,27,.56)');
    P.blue = g('--blue', '') || g('--accent', '#2152E7');
    if (!P.blue || P.blue.indexOf('var(') >= 0) P.blue = (RS.theme && RS.theme.accent) || '#2152E7';
  }

  function currentDef() {
    for (let i = 0; i < CHART_DEFS.length; i += 1) if (CHART_DEFS[i].key === state.chart) return CHART_DEFS[i];
    return CHART_DEFS[0];
  }

  function updateTabs() {
    const kinds = document.getElementById('ccKinds');
    if (kinds) kinds.hidden = state.chart !== 'runes';
    document.querySelectorAll('#chartCard .cc-tab').forEach((b) => {
      b.setAttribute('aria-selected', b.dataset.chartTab === (b.closest('#ccKinds') ? state.kind : state.chart) ? 'true' : 'false');
    });
  }

  function applyChart(animate) {
    if (!chartField || !lastD) return;
    const d = lastD;
    const def = d.builds.mixed && state.chart==='runes' && state.kind==='hex'
      ? frequencyChart('hex','','海克斯统计',d.builds) : currentDef();
    const tEl = document.getElementById('chartTitle');
    const dEl = document.getElementById('chartDesc');
    const eEl = document.getElementById('chartExtra');
    const mEl = document.getElementById('ccEmpty');
    if (tEl) tEl.textContent = def.title;
    if (dEl) dEl.textContent = def.desc;
    const empty = def.frequency ? !d.builds[def.key].length : !d.recent.length;
    if (eEl) eEl.innerHTML = empty ? '' : def.side(d);
    if (mEl) {
      mEl.hidden = !empty;
      mEl.textContent = def.frequency ? '暂无'+def.title+'记录' : '当前筛选下暂无对局';
    }
    const icons = document.getElementById('ccIcons');
    icons.dataset.kind = def.key;
    icons.innerHTML = def.icons || '';
    def.resetLayout?.();
    const built = def.build(d);
    chartField.setField(built.a, built.b, animate && !empty);
    chartField.setHandlers({ decorate: empty ? null : (ctx, L) => { def.decorate(ctx, L, d); } });

  }

  function setChart(key) {
    if (!attached) return;
    if(lastD.builds.mixed && (key==='runes' || key==='hex')) {
      state.kind=key;
      state.chart='runes';
      updateTabs();
      applyChart(true);
      restartRotate();
      return;
    }
    if (!CHART_DEFS.some((d) => d.key === key)) return;
    if (key === state.chart) return;
    state.chart = key;
    updateTabs();
    applyChart(true);
    restartRotate();
  }

  function rotateNext() {
    let idx = 0;
    for (let i = 0; i < CHART_DEFS.length; i += 1) if (CHART_DEFS[i].key === state.chart) idx = i;
    state.chart = CHART_DEFS[(idx + 1) % CHART_DEFS.length].key;
    updateTabs();
    applyChart(true);
  }
  function restartRotate() {
    if (rotateTimer) { clearInterval(rotateTimer); rotateTimer = 0; }
    if (document.hidden || !CFG.rotate || !attached) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    rotateTimer = setInterval(rotateNext, LE.rotateMs);
  }

  function destroy() {
    if (rotateTimer) { clearInterval(rotateTimer); rotateTimer = 0; }
    if (heroField) { heroField.destroy(); heroField = null; }
    if (chartField) { chartField.destroy(); chartField = null; }
    attached = false;
    lastD = null;
  }

  // profile = { name, tag, d: { recent, wins, winRate, avgScore, avgKda, avgDmg, rungs, compare } }
  function attach(profile) {
    destroy();
    if (!profile || !document.getElementById('heroCanvas') || !document.getElementById('chartCanvas')) return;
    readPalette();
    lastD = profile.d || { recent: [], rungs: [], compare: [] };
    if (!CHART_DEFS.some((d) => d.key === state.chart)) state.chart = 'barcode';

    const coordEl = document.getElementById('fieldCoord');
    heroField = createLineField({
      canvas: document.getElementById('heroCanvas'),
      host: document.getElementById('fieldCard'),
      gx: 408, gy: 80,
      ink: P.ink, dim: P.dim,
      idField:true, seed: 3, padX: 20, padTop: 48, padBottom: 78,
      field: buildIdField(profile.name || '未知玩家', profile.tag || '', 408, 80),
      status: (t) => { if (coordEl) coordEl.textContent = t; },
    });

    const statusEl = document.getElementById('chartStatus');
    chartField = createLineField({
      canvas: document.getElementById('chartCanvas'),
      host: document.getElementById('chartCard'),
      ink: P.ink, ink2: P.blue, dim: P.dim,
      seed: 11, padX: 44, padTop: 38, padBottom: 44,
      status: (t) => { if (statusEl) statusEl.textContent = (lastD && !lastD.recent.length) ? '—' : t; },
    });

    attached = true;
    updateTabs();
    applyChart(false);
    restartRotate();
  }

  RS.linefield = {
    LE, CFG, CHART_DEFS,
    get CARD_ROTATE() { return CFG.rotate; },
    heroHtml, chartsHtml, attach, destroy, setChart, active: () => attached,
  };
})();
