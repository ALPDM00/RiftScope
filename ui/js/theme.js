/* RiftScope 观峡 · 主题切换
   主题色 / 白天黑夜持久化：localStorage['riftscope.theme'] + data/settings.json.theme
   主题设置是一个独立页面（渲染进 #view），切换主题时整页渐隐 → 回主页 → 渐显 */
(function () {
  const RS = (window.RS = window.RS || {});
  const root = document.documentElement;
  const STORE = 'riftscope.theme';
  const INK = '#181818', PAPER = '#F2F2F2', BLUE = '#321BDD', BRONZE = '#D6B598';
  // Order is significant: background, headline, shield (defaults to the headline).
  const stages = {
    playins: { label: '入围赛', lines: ['WORLDS 2022','PLAY-INS'], colors: [PAPER, BLUE, INK], mode: 'light' },
    groups: { label: '小组赛', lines: ['WORLDS 2022','GROUPS'], colors: [BLUE, PAPER], mode: 'dark' },
    knockouts: { label: '淘汰赛', lines: ['WORLDS 2022','KNOCKOUTS'], colors: [PAPER, INK, BRONZE], mode: 'light' },
    finals: { label: '决赛', lines: ['WORLDS','2022 FINALS'], colors: [INK, BRONZE, PAPER], mode: 'dark' },
  };
  const validStage = key => Object.hasOwn(stages, key) ? key : '';
  const THEMES = {
    'worlds-2022': { name: 'Worlds 2022', accent: BLUE, mode: 'dark', prev: [INK, BRONZE, BLUE] },
    'night-radio': { name: '夜航电台', accent: '#54E4BF', mode: 'dark', prev: ['#101829','#ab9aff','#54e4bf'] },
    'studio-bold': { name: '创意工作室风', accent: '#FF6B6B', mode: 'dark', prev: ['#1a1a1a', '#f5f5f0', '#ff6b6b'] },
    'quantized-line-field': { name: '量化线场', accent: '#2152E7', mode: 'light', prev: ['#fafaf8', '#202220', '#2152e7'] },
    'swiss-poster': { name: '瑞士海报风', accent: '#FF0000', mode: 'light', prev: ['#ffffff', '#000000', '#ff0000'] },
  };
  const PRESETS = [BLUE, BRONZE, '#FF6B6B', '#2152E7', '#FFB020', '#10B981', '#8B5CF6', '#FF0000'];
  const KEYS = Object.keys(THEMES);

  function normHex(s) {
    if (!s) return '';
    s = String(s).trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
    return /^[0-9a-fA-F]{6}$/.test(s) ? '#' + s.toUpperCase() : '';
  }
  function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function clamp(v) { return Math.max(0, Math.min(255, Math.round(v))); }
  function mix(hex, toWhite, k) {
    const a = hexRgb(hex), t = toWhite ? 255 : 0;
    const h = (v) => ('0' + clamp(v).toString(16)).slice(-2);
    return '#' + h(a[0] + (t - a[0]) * k) + h(a[1] + (t - a[1]) * k) + h(a[2] + (t - a[2]) * k);
  }
  function readQuery() {
    const q = {};
    location.search.replace(/[?&]([^=&]+)=([^&]*)/g, (_, k, v) => { q[decodeURIComponent(k)] = decodeURIComponent(v); });
    return q;
  }
  function reducedMotion() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; }
  }

  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { stored = {}; }
  const q = readQuery();
  const initTheme = THEMES[q.theme] ? q.theme : (THEMES[stored.theme] ? stored.theme : 'worlds-2022');
  const T = THEMES[initTheme];
  const ratings = {
    classic: ['字母评级','S','A','B','C','D'],
    horse: ['峡谷赛马','千里马','上等马','中等马','下等马','纯牛马'],
    comic: ['峡谷段子','代练本人','全村希望','带薪参团','闪现迁坟','泉水股东'],
  };
  const customLabels = values => ratings.horse.slice(1).map((fallback,i) =>
    typeof values?.[i] === 'string' ? values[i].trim().slice(0,8) || fallback : fallback);
  ratings.custom = ['自定义评分', ...customLabels(stored.labels)];
  function gradeName(g, style = settings.rating) {
    const i = ['S','A','B','C','D'].indexOf(g);
    return i < 0 ? g : ratings[style][i+1];
  }
  const settings = {
    labels: ratings.custom.slice(1),
    rating: Object.hasOwn(ratings,stored.rating) ? stored.rating : 'horse',
    theme: initTheme,
    accent: normHex(q.accent) || normHex(stored.accent) || T.accent,
    mode: (q.mode || stored.mode || T.mode) === 'dark' ? 'dark' : 'light',
  };
  let stage = validStage(stored.stage);
  let defaultMode = (stored.defaultMode || (initTheme === 'worlds-2022' && !stage ? settings.mode : 'dark')) === 'light' ? 'light' : 'dark';
  function isWorlds() { return settings.theme === 'worlds-2022'; }
  function snapshot() {
    return isWorlds() ? { ...settings, stage, defaultMode } : { ...settings };
  }

  function persist() {
    const theme = snapshot();
    try { localStorage.setItem(STORE, JSON.stringify({ ...theme, stage, defaultMode })); } catch (e) {}
    RS.api?.saveSettings({ theme }).catch(() => {
      RS.util.toast('主题未能保存到设置文件，请检查目录写入权限。', 'error');
    });
  }

  function luminance(hex) {
    const [r,g,b] = hexRgb(hex).map(v => v / 255).map(v =>
      v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return .2126*r + .7152*g + .0722*b;
  }
  function readableAccent(hex, darkSurface) {
    for (let step=0; step<=20; step++) {
      const candidate = mix(hex, darkSurface, step/20);
      const light = luminance(candidate);
      if (darkSurface ? light >= .28 : light <= .125) return candidate;
    }
    return darkSurface ? '#fff' : '#000';
  }
  function applyAccent() {
    if (isWorlds()) {
      settings.mode = stages[stage]?.mode || defaultMode;
      settings.accent = stages[stage]?.colors[1] || BLUE;
      root.dataset.stage = stage;
    } else {
      delete root.dataset.stage;
    }
    const a = settings.accent, rgb = hexRgb(a).join(', ');
    root.style.setProperty('--rs-accent', a);
    const onColor = isWorlds() ? (stages[stage]?.colors[0] || PAPER) : (luminance(a) > .179 ? '#000' : '#fff');
    root.style.setProperty('--on-accent', onColor);
    root.style.setProperty('--accent-light-bg', isWorlds() ? (a === BLUE || stage === 'groups' ? BLUE : INK) : readableAccent(a, false));
    root.style.setProperty('--accent-dark-bg', isWorlds() ? (stage === 'groups' ? PAPER : BRONZE) : readableAccent(a, true));
    root.style.setProperty('--rs-accent-rgb', rgb);
    root.style.setProperty('--rs-accent-d', mix(a, false, 0.14));
    if (['studio-bold','night-radio'].includes(settings.theme)) {
      root.style.setProperty('--coral', a);
      root.style.setProperty('--coral-d', mix(a, false, 0.12));
      root.style.setProperty('--glow', rgb);
    } else if (settings.theme === 'quantized-line-field') {
      root.style.setProperty('--blue', a);
      root.style.setProperty('--detect', mix(a, true, 0.22));
      root.style.setProperty('--accent-d', mix(a, false, 0.16));
    } else if (settings.theme === 'swiss-poster') {
      root.style.setProperty('--red', a);
    }
  }

  function stageCards() {
    return `<div class="ts-row w22-stages">
      <div class="ts-label">赛事配色</div>
      <div class="w22-posters" role="group" aria-label="Worlds 2022 赛段">
        ${Object.entries({default:{label:'默认', lines:['WORLDS 2022','ONE & ONLY'], colors:[INK,PAPER,BRONZE]}, ...stages}).map(([key,{ label, lines, colors }]) => {
          const [bg, fg, third] = colors;
          const width = {default:228, playins:172, groups:155, knockouts:239, finals:238}[key];
          return `<button type="button" class="w22-poster" data-preset="${key}" aria-label="${label}" title="${label}" aria-pressed="false"
              style="--base:${bg};--type:${fg};--shield:${key === 'finals' ? fg : third || fg}">
            <span class="w22-print" aria-hidden="true">
              <svg viewBox="0 0 350 315" fill="currentColor">
                <path fill="var(--shield)" d="M8 10V7h3v1H9v2zm6 0v3h-3v-1h2v-2zM8 13l6-6v1l-6 6Z"/>
                <text class="w22-fine" transform="translate(9 36) rotate(90)">WORLDS 2022</text>
                <text class="w22-fine" transform="translate(9 280) rotate(90)">ONE &amp; ONLY</text>
                <text x="32" y="70" textLength="${key === 'finals' ? 159 : 268}" lengthAdjust="spacingAndGlyphs">${lines[0]}</text>
                <text x="32" y="135" textLength="${width}" lengthAdjust="spacingAndGlyphs">${lines[1]}</text>
              </svg>
              <i class="brand-mark"></i>
            </span>
          </button>`;
        }).join('')}
      </div></div>`;
  }

  // ── 主题设置 · 独立页面 ────────────────────────────────────────
  function pageHtml() {
    return `<div class="ts-page">
      <div class="ts-wrap">
        <div class="ts-inner">
          <div class="ts-head">
            <div>
              <p class="ts-kicker">Appearance</p>
              <h2 class="ts-title">主题</h2>
            </div>
          </div>
          <div class="ts-row">
            <span class="ts-label">主题</span>
            <div class="ts-themes" role="radiogroup" aria-label="主题风格">
              ${KEYS.map((k) => `<button type="button" class="ts-theme" data-theme="${k}" role="radio" aria-checked="false">
                <span class="ts-prev" aria-hidden="true">${THEMES[k].prev.map((c, i) => `<i data-prev-idx="${i}"${i === 2 ? ' data-prev-accent' : ''} style="background:${i === 2 && k === settings.theme ? settings.accent : c}"></i>`).join('')}</span>
                <span class="ts-name">${THEMES[k].name}</span><span class="ts-check" aria-hidden="true">✓</span>
              </button>`).join('')}
            </div>
          </div>
          ${isWorlds() ? stageCards() : `<div class="ts-row">
            <span class="ts-label">主题色</span>
            <div class="ts-colors" id="tsColors">
              ${PRESETS.map((c) => `<button type="button" class="ts-sw" data-accent="${c}" style="--sw:${c}" aria-label="主题色 ${c}" aria-pressed="false" title="${c}"></button>`).join('')}
              <label class="ts-custom"><input type="color" id="tsColor" aria-label="自定义主题色"><span id="tsHex"></span></label>
            </div>
          </div>`}
          <div class="ts-row ts-mode-row">
            <span class="ts-label">白天 / 黑夜</span>
            <div class="ts-modes" role="group" aria-label="白天或黑夜">
              <button class="ts-mode" type="button" data-mode="light" aria-pressed="false">白天</button>
              <button class="ts-mode" type="button" data-mode="dark" aria-pressed="false">黑夜</button>
            </div>
          </div>
        </div></div></div>`;
  }

  function preferencesHtml(closeAction = 'ask', startMaximized = true, memorySaver = true) {
    return `<div class="ts-page preferences"><div class="ts-wrap"><div class="ts-inner">
          <div class="ts-head"><div><p class="ts-kicker">Preferences</p><h2 class="ts-title">设置</h2></div></div>
          <div class="ts-row">
            <span class="ts-label">评价风格</span>
            <div class="rating-options">${Object.entries(ratings).map(([key,[title,...labels]])=>`<button type="button" data-rating="${key}" aria-pressed="false"><b>${title}</b>${labels.map(t=>`<span>${RS.util.esc(t)}</span>`).join('')}</button>`).join('')}</div>
          </div>
          <div class="ts-row">
            <span class="ts-label">自定义名称</span>
            <div class="grade-editor">${settings.labels.map((v,i)=>`<label>${['S','A','B','C','D'][i]} · ${ratings.horse[i+1]}<input maxlength="8" value="${RS.util.esc(v)}"></label>`).join('')}
              <button class="ts-mode" id="applyLabels" type="button">保存并启用</button>
            </div>
          </div>
          <div class="ts-row"><span class="ts-label">客户端修复</span>
            <div class="ts-extra"><button class="ts-link" data-act="restart-ux">重启客户端界面</button>
            <span class="ts-hint">大厅卡死时使用。需要客户端后台仍能响应，不会结束游戏进程。</span></div>
          </div>
          <div class="ts-row">
            <span class="ts-label">启动窗口</span>
            <div class="ts-modes" role="group" aria-label="启动窗口">
              <button class="ts-mode" type="button" data-start-size="max" aria-pressed="${startMaximized}">最大化</button>
              <button class="ts-mode" type="button" data-start-size="normal" aria-pressed="${!startMaximized}">常规窗口</button>
            </div><span class="ts-hint">下次启动时生效</span>
          </div>
          <div class="ts-row">
            <span class="ts-label">渲染模式</span>
            <div class="ts-modes" role="group" aria-label="渲染模式">
              <button class="ts-mode" type="button" data-render="eco" aria-pressed="${memorySaver}">节省内存</button>
              <button class="ts-mode" type="button" data-render="gpu" aria-pressed="${!memorySaver}">硬件加速</button>
            </div><span class="ts-hint">重启后生效。动画卡顿时可选硬件加速。</span>
          </div>
          <div class="ts-row">
            <span class="ts-label">关闭主窗口时</span>
            <div class="ts-modes" id="closeAction" role="group" aria-label="关闭主窗口时">
              ${[['ask','每次询问'],['minimize','最小化到任务栏'],['tray','最小化到托盘'],['exit','直接退出']].map(([key,text]) => '<button class="ts-mode" type="button" data-close="'+key+'" aria-pressed="'+(key===closeAction)+'">'+text+'</button>').join('')}
            </div>
            <span class="ts-hint">缩到托盘约 12 秒后释放主窗口，仍可接收对局提醒。</span>
          </div>
          <div class="ts-row">
            <span class="ts-label">评分设置</span>
            <div class="ts-extra">
              <button type="button" class="ts-link" data-act="open-settings">调整评分权重</button>
              <span class="ts-hint">调整六项指标的权重，保存后立即生效。</span>
            </div>
          </div>
          <div class="ts-row">
            <span class="ts-label">游戏资源</span>
            <div id="gameResources">
              <div class="resource-info"></div>
              <div class="ts-extra">
                <button class="ts-mode" data-act="resource-auto" title="启动后及每 12 小时检查，客户端连接时同步本地资源" aria-pressed="true">自动更新</button>
                <button class="ts-link" data-act="resource-refresh">检查资源更新</button>
                <button class="ts-link" data-act="resource-repair">修复缺失资源</button>
              </div>
              <span role="status" class="ts-hint"></span>
            </div>
          </div>
          <div class="ts-row">
            <span class="ts-label">软件更新</span>
            <div class="ts-extra"><span id="releaseVersion"></span>
            <button class="ts-link" data-act="release-check" disabled>检查更新</button>
            <span class="ts-hint" id="releaseStatus" role="status"></span></div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function syncControls() {
    const page = document.querySelector('.ts-page');
    if (!page) return;
    if (isWorlds() && page.querySelector('.ts-mode-row')) {
      page.querySelectorAll('[data-preset]').forEach(b => b.setAttribute('aria-pressed', b.dataset.preset === (stage || 'default')));
      page.querySelector('.ts-mode-row').hidden = !!stage;
    }
    page.querySelectorAll('.ts-theme').forEach((b) => {
      const k = b.getAttribute('data-theme');
      b.setAttribute('aria-checked', k === settings.theme ? 'true' : 'false');
      const prev = b.querySelector('[data-prev-accent]');
      if (prev) prev.style.background = k === settings.theme ? settings.accent : THEMES[k].prev[2];
    });
    page.querySelectorAll('[data-rating]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.rating===settings.rating));
    page.querySelectorAll('.ts-sw').forEach((b) => b.setAttribute('aria-pressed', b.getAttribute('data-accent') === settings.accent ? 'true' : 'false'));
    page.querySelectorAll('.ts-mode[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.getAttribute('data-mode') === settings.mode ? 'true' : 'false'));
    const ci = document.getElementById('tsColor');
    if (ci) ci.value = settings.accent.toLowerCase();
    const hx = document.getElementById('tsHex');
    if (hx) hx.textContent = settings.accent;
    page.setAttribute('data-current', settings.theme);
  }

  function apply(dispatch, reason) {
    applyAccent();
    root.setAttribute('data-theme', settings.theme);
    root.dataset.rating = settings.rating;
    root.setAttribute('data-mode', settings.mode);
    root.style.colorScheme = settings.mode;
    syncControls();
    if (dispatch) {
      persist();
      document.dispatchEvent(new CustomEvent('rs-theme', { detail: { ...snapshot(), reason: reason || 'apply' } }));
    }
  }

  // ── 切换主题：整页渐隐 → 切到主页 → 渐显 ──────────────────────
  let fadeTimer = 0;
  function switchTheme(k) {
    if (!THEMES[k] || k === settings.theme) return;
    const app = document.querySelector('.app');
    const finish = () => {
      settings.theme = k;
      settings.mode = THEMES[k].mode;
      settings.accent = THEMES[k].accent;
      apply(true, 'switch');
      requestAnimationFrame(() => requestAnimationFrame(() => { if (app) app.classList.remove('theme-fading'); }));
    };
    if (!app || reducedMotion()) { finish(); return; }
    app.classList.add('theme-fading');
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(finish, 230);
  }

  function syncFromSettings(v, dispatch) {
    if (!v || typeof v !== 'object') return;
    let changed = false;
    if (Array.isArray(v.labels) && JSON.stringify(settings.labels)!==JSON.stringify(v.labels)) {
      settings.labels = customLabels(v.labels);
      ratings.custom = ['自定义评分',...settings.labels];
      changed = true;
    }
    if (Object.hasOwn(ratings,v.rating) && v.rating !== settings.rating) { settings.rating=v.rating; changed=true; }
    if (THEMES[v.theme] && v.theme !== settings.theme) { settings.theme = v.theme; changed = true; }
    const a = normHex(v.accent);
    if (a && a !== settings.accent) { settings.accent = a; changed = true; }
    const m = v.mode === 'dark' || v.mode === 'light' ? v.mode : null;
    if (isWorlds()) {
      // Older settings only specify mode/accent. Keep their light/dark preference.
      const next = (v.theme || Object.hasOwn(v,'stage')) ? validStage(v.stage) : stage;
      const mode = v.defaultMode || (!next && m);
      if (next !== stage) { stage = next; changed = true; }
      if ((mode === 'dark' || mode === 'light') && mode !== defaultMode) { defaultMode = mode; changed = true; }
    }
    if (m && m !== settings.mode) { settings.mode = m; changed = true; }
    if (changed) apply(!!dispatch);
  }

  // 图表色板跟随主题（ink/paper/accent/灰阶）
  function chartPalette(dark) {
    const a = settings.accent;
    const isDark = settings.mode === 'dark';
    if (isWorlds()) return worldsPalette();
    if (settings.theme === 'swiss-poster') {
      const darkCard = dark ? !isDark : isDark;
      const ink = darkCard ? '#f2f2ee' : '#000000', paper = darkCard ? '#0d0d0c' : '#ffffff';
      return { ink, paper, muted: ink, grid: ink, faint: ink, soft: ink, mid: ink, strong: ink, accent: a,
        shades: [ink, ink, '#0057b8', '#ffcc00', a] };
    }
    if (settings.theme === 'quantized-line-field') {
      const ink = dark ? '#eef0ec' : '#1b1d1b', paper = dark ? '#1a1d1b' : '#ffffff';
      const grid = dark ? 'rgba(238,240,236,.16)' : 'rgba(27,29,27,.14)';
      const soft = dark ? 'rgba(238,240,236,.42)' : 'rgba(27,29,27,.42)';
      const muted = dark ? 'rgba(238,240,236,.56)' : 'rgba(27,29,27,.56)';
      return { ink, paper, muted, grid, faint: grid, soft, mid: muted, strong: ink, accent: a,
        shades: [ink, a, soft, muted, grid] };
    }
    // studio-bold：卡片为暖纸（dark 模式）或墨黑（light 模式）
    const ink = isDark ? '#1a1a1a' : '#f5f5f0', paper = isDark ? '#f5f5f0' : '#1a1a1a';
    const soft = isDark ? '#8f8f88' : '#8a8a85';
    return { ink, paper, muted: soft, grid: isDark ? '#dcdcd5' : '#2c2c2c', faint: isDark ? '#dcdcd5' : '#2c2c2c',
      soft, mid: ink, strong: ink, accent: a, shades: [ink, a, soft, '#b9b9b0', isDark ? '#dcdcd5' : '#2c2c2c'] };
  }

  function worldsPalette(print = false) {
    const dark = !print && settings.mode === 'dark';
    const ink = dark ? PAPER : INK, paper = dark ? (stage === 'groups' ? BLUE : INK) : PAPER;
    const muted = dark ? '#B8B8B8' : '#585858', grid = dark ? '#474747' : '#CDCDCD';
    const accent = print ? (['knockouts','finals'].includes(stage) ? INK : BLUE) : settings.accent;
    const secondary = stage === 'playins' ? INK : stage === 'groups' ? (print ? INK : '#8A7EE7') : stage === 'finals' && !print ? PAPER : BRONZE;
    return { ink, paper, muted, grid, faint: grid, soft: secondary, mid: muted, strong: accent, accent,
      shades: [accent, secondary, muted, grid, dark ? '#878787' : '#979797'] };
  }

  function init() {
    document.addEventListener('click', (e) => {
      if (e.target.closest('#applyLabels')) {
        settings.labels = customLabels([...document.querySelectorAll('.grade-editor input')].map(el=>el.value));
        ratings.custom = ['自定义评分',...settings.labels];
        settings.rating = 'custom';
        apply(true,'rating');
        return;
      }
      const opt = e.target.closest('.rating-options [data-rating]');
      if (opt) { settings.rating = opt.dataset.rating; apply(true,'rating'); return; }
      const th = e.target.closest('.ts-theme[data-theme]');
      if (th) { switchTheme(th.getAttribute('data-theme')); return; }
      const preset = e.target.closest('[data-preset]');
      if (preset && isWorlds()) {
        stage = validStage(preset.dataset.preset);
        apply(true,'stage');
        return;
      }
      const sw = e.target.closest('.ts-sw[data-accent]');
      if (sw && !isWorlds()) { settings.accent = sw.getAttribute('data-accent'); apply(true, 'accent'); return; }
      const m = e.target.closest('.ts-mode[data-mode]');
      if (m && !(isWorlds() && stage)) {
        const next = m.getAttribute('data-mode');
        if (next === settings.mode) return;
        if (isWorlds()) defaultMode = next;
        settings.mode = next;
        apply(true, 'mode');
      }
    });
    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'tsColor') {
        const c = normHex(e.target.value);
        if (c) { settings.accent = c; apply(true, 'accent'); }
      }
    });
    apply(false);
  }

  RS.theme = {
    THEMES, PRESETS, settings, gradeName, worldsPalette, preferencesHtml,
    get stage() { return isWorlds() ? stage : ''; },
    get current() { return settings.theme; },
    get accent() { return settings.accent; },
    get mode() { return settings.mode; },
    apply, switchTheme, pageHtml, syncControls, syncFromSettings, chartPalette, normHex, hexRgb, mix,
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
