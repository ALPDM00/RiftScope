/* Worlds 2022 · presentation only. All aggregates and actions come from app.js. */
(function (RS) {
  const U = RS.util;
  const esc = U.esc;
  const flags = ['蓝铜浪潮','彩色横旗','彩色竖旗','蓝白横旗','蓝白竖旗'];
  let current = 0, rotation, observer, banner;
  const artwork = `<div class="w22-art" aria-hidden="true">
    ${flags.map((label, i) => `<img src="assets/worlds-ribbons.png" alt="${label}" data-flag="${i}" draggable="false">`).join('')}
  </div>`;

  function displayFlag(index, animate) {
    current = index;
    const next = banner.children[index];
    for (const img of banner.children) {
      img.classList.toggle('under', animate && img.classList.contains('visible'));
      img.classList.toggle('visible', img === next);
    }
    if (animate) next.animate([{clipPath:'inset(0 100% 0 0)'}, {clipPath:'inset(0)'}],
      { duration:520, easing:'cubic-bezier(.7,0,.15,1)' });
  }

  let inView = false;
  function syncRotation() {
    clearInterval(rotation);
    if (!banner || !inView || U.reducedMotion() || document.hidden || !document.hasFocus() || flags.length < 2) return;
    rotation = setInterval(() => displayFlag((current+1)%flags.length, true), 10000);
  }
  window.addEventListener('focus', syncRotation);
  window.addEventListener('blur', () => clearInterval(rotation));
  document.addEventListener('visibilitychange', syncRotation);
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', syncRotation);
  function mount(host) {
    clearInterval(rotation);
    observer?.disconnect();
    inView = false;
    banner = host.querySelector('.w22-art');
    if (!banner) return;
    displayFlag(current, false);
    observer = new IntersectionObserver(([entry]) => {
      if (entry.target !== banner) return;
      inView = entry.isIntersecting;
      syncRotation();
    });
    observer.observe(banner);
  }

  function ident(once = false) {
    const variant = RS.theme.stage === 'groups' ? 'blue' : RS.theme.mode === 'dark' ? 'dark' : 'light';
    return '<worlds-motion class="w22-ident" data-variant="' + variant + '" aria-hidden="true"' + (once ? ' once' : '') + '></worlds-motion>';
  }

  function intro() {
    if (U.reducedMotion()) return;
    const layer = document.createElement('button');
    layer.className = 'w22-intro';
    layer.setAttribute('aria-label', '跳过动画，查看赛后结算');
    layer.innerHTML = ident(true);
    const finish = () => {
      layer.remove();
      document.removeEventListener('keydown', finish);
    };
    layer.addEventListener('click', finish);
    document.addEventListener('keydown', finish);
    layer.addEventListener('animationend', event => {
      if (event.target === layer) finish();
    });
    document.querySelector('.popup-shell').append(layer);
    setTimeout(finish, 2200);
  }

  function emblem(rank) {
    const tier = rank && rank.tier;
    if (!tier || tier === 'UNRANKED' || !Object.hasOwn(RS.TIERS, tier)) return U.icon('shield');
    return `<div class="w22-emblem"><img src="assets/ranks/${tier.toLowerCase()}.png" alt=""></div>`;
  }

  function sectionTitle(title, en, extra = '') {
    return `<div class="w22-heading"><h2>${title}</h2><span>${en}</span>${extra}</div>`;
  }

  function stats(c, winBonus) {
    const hasGames = c.recentCount > 0;
    const best = c.heroList[0];
    const group = (label, value, note, extra = '') => `<div class="stat">
      <div class="k">${label}</div><div class="v">${value}${extra}</div>
      <div class="s">${note}</div></div>`;
    const grade = `<span class="rating">${esc(RS.theme.gradeName(c.grade))}</span>`;
    const scoreSettings = `<button type="button" data-act="open-settings" title="调整评分权重" aria-label="调整评分权重">${U.icon('settings')}</button>`;
    return `<div class="stats" aria-live="polite">
      ${group(`近 ${c.recentCount || 20} 场胜率`, hasGames ? Math.round(c.winRate) + '<em>%</em>' : '—',
        `${c.wins} 胜 &nbsp; ${c.losses} 负`,
        hasGames ? `<span class="w22-ratio"><i style="width:${c.winRate}%"></i></span>` : '')}
      ${group('平均评分' + scoreSettings, hasGames ? c.avgScore.toFixed(1) : '—', `六维加权 · 胜局 +${Number(winBonus)} 分`, hasGames ? grade : '')}
      ${group('场均 KDA', hasGames ? c.avgKda.toFixed(2) : '—', '（击杀 + 助攻）/ 阵亡')}
      ${group('场均伤害', hasGames ? U.fmtK(c.avgDamage).replace(/(万|k)$/, '<small>$1</small>') : '—', '对英雄造成的伤害')}
      ${group('英雄池', c.heroList.length + '<small>名</small>', best ? `常用 · ${esc(best.name)} ${best.count} 场` : '出场至少 3 次的英雄',
        best ? `<span class="w22-picks">${c.heroList.slice(0, 3).map(h => U.imgBox(h.icon, h.name)).join('')}</span>` : '')}
    </div>`;
  }

  function profile({ info, name, labels, heading, actions, ranks, modes, comp, matches, heroTable, charts, buildCards, loadedCount, updated, winBonus }) {
    const avatar = U.imgBox(U.profileIcon(info.profileIconId), name, 'w22-avatar', name.slice(0, 1));
    const level = info.summonerLevel ? `<span>LV. ${esc(String(info.summonerLevel))}</span>` : '';
    const jump = (target, title) => `<button data-act="jump" data-target="${target}">${title}${U.icon('arrow-down')}</button>`;
    const run = comp.scored.slice().reverse().map((match, i) => {
      const win = match.me.win;
      const label = `${U.fmtShort(match.gameCreation)} · ${win ? '胜' : '负'} · 评分 ${match.score.total.toFixed(1)}`;
      return `<button type="button" data-act="jump" data-target="w22-match-${comp.scored.length - 1 - i}" class="${win ? 'win' : 'lose'}" data-tip="${esc(label)}" aria-label="${esc(label)}"></button>`;
    }).join('');
    return `<section class="hero">
      <div class="w22-width">
        <div class="w22-player">
          <div class="w22-portrait">${avatar}${level}</div>
          <div class="w22-id${Array.from(name).length > 12 ? ' w22-long' : ''}">
            <div class="w22-label">PLAYER PROFILE <span>/</span> ${labels}</div>
            ${heading}
            <div class="hero-actions">${actions}</div>
          </div>
        </div>
        ${artwork}
      </div>
    </section>
    <div class="w22-width w22-body">
      <div class="filter-head" role="group" aria-label="模式筛选">
        ${modes}
        <span class="w22-update">已载入 ${loadedCount} 场 &nbsp; · &nbsp; 更新于 ${esc(updated)}</span>
      </div>
      ${stats(comp, winBonus)}
      <div class="w22-split">
        <section class="w22-history">
          ${sectionTitle('对局记录', 'MATCH HISTORY', `<span class="w22-count" id="matchNote">${esc(comp.modeLabel)} &nbsp; / &nbsp; 已载入 ${comp.filtered.length} 场</span>`)}
          <div class="match-list" id="matches">${matches}</div>
        </section>
        <aside class="w22-rail">
          ${sectionTitle('排位段位', 'RANKED')}
          <div class="ranks">${ranks}</div>
          ${run ? `<div class="w22-form">
            <div><b>胜负走势</b><span>旧 → 新</span></div>
            <div class="w22-run">${run}</div>
            <div><span class="win">胜 ${comp.wins}</span><span class="lose">负 ${comp.losses}</span></div>
          </div>` : ''}
          <nav aria-label="跳至个人数据">${jump('w22-charts','数据图表')}${jump('w22-heroes','英雄选用榜')}${jump('builds','装备与强化统计')}</nav>
        </aside>
      </div>
      <section class="w22-section" id="w22-charts" tabindex="-1">${sectionTitle('数据图表','PERFORMANCE')}${charts}</section>
      <section class="w22-section" id="w22-heroes" tabindex="-1">
        ${sectionTitle('英雄选用榜','CHAMPION POOL','<span class="w22-count" id="heroNote">近 20 场 · 出场至少 3 次</span>')}
        <div id="heroes">${heroTable}</div>
      </section>
      <section class="frequency w22-section" id="builds" tabindex="-1">${buildCards}</section>
    </div>`;
  }
  function reports() {
    const cards = [
      ['day','DAY','当日战绩与拿手英雄'],
      ['week','WEEK','近况与上周对比'],
      ['month','MONTH','英雄表现与模式分布'],
      ['year','YEAR','年度高光与赛季回顾'],
    ].map(([key, word, caption]) => {
      const { label } = RS.report.periodRange(key);
      return `<button type="button" class="report-btn" data-act="open-report" data-period="${key}">
        <span class="w22-period">${esc(label)}</span>
        <span class="w22-word" aria-hidden="true">${word}</span>
        <b>${esc(RS.REPORTS[key].label)}</b>
        <span>${caption}</span>
        <span class="w22-preview">预览报告 ${U.icon('arrow-right')}</span>
      </button>`;
    }).join('');
    return `<section class="w22-reports">
      <div class="sec-head">
        <div><p class="eyebrow">PLAYER REPORTS</p><h2 class="sec">战绩报告</h2></div>
        <p class="sec-note">可直接复制报告图片。图片包含同伴昵称，隐藏区服标签。</p>
      </div>
      <div class="report-cards">${cards}</div>
      <p class="muted">同一周期的报告会缓存 10 分钟。</p>
    </section>`;
  }

  RS.worlds = { emblem, profile, reports, mount, ident, intro };
})(window.RS);

