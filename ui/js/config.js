/* RiftScope 可调参数集中区：动效 / 评分 / 模式筛选 / 段位展示 */
(function () {
  const RS = (window.RS = window.RS || {});

  // ── 动效参数（MOTION）─────────────────────────────────────────────
  RS.MOTION = {
    pageDuration: 320,        // 页面/tab 切换过渡 ms
    pageEasing: 'cubic-bezier(.22,.8,.3,1)',
    hoverScale: 1.015,        // 卡片悬停放大
    hoverGlare: 0.16,         // 悬停高光强度 0–1
    clickSparkCount: 10,      // 点击火花条数
    clickSparkColors: ['#e7c27a', '#7fd7ff', '#ffffff'],
    reducedMotion: 'system',  // 'system' | 'force-on' | 'force-off'
    chartAnim: true,          // 图表入场动画开关
    popupEnter: 260,          // 弹窗进入 ms
  };

  // ── 评分参数（E2 面板可调，持久化到 data/settings.json）────────────
  // 权重为六维加权（按权重和归一化）；胜负修正：胜 +winBonus，负 +0。
  RS.SCORE = {
    weights: { kda: 25, damage: 20, tank: 15, kp: 15, farm: 10, vision: 10 },
    baselines: {
      kda: 5.0,           // (K + 0.7A) / max(1,D) 达到 100 分所需的 KDA 基准
      goldPerMin: 550,    // 每分钟金币达到 100 分所需基准
      visionPerMin: 2.5,  // 每分钟视野分达到 100 分所需基准
      ccPerMin: 1.5,      // 无视野模式（大乱斗/竞技场）改用 timeCCingOthers/分钟 的基准（秒/分）
    },
    winBonus: 5,
    grades: [
      { grade: 'S', min: 85 },
      { grade: 'A', min: 75 },
      { grade: 'B', min: 65 },
      { grade: 'C', min: 50 },
      { grade: 'D', min: 0 },
    ],
  };

  // ── 模式筛选（queueId 分组）───────────────────────────────────────
  RS.QUEUE_GROUPS = [
    { key: 'all', label: '全部', ids: null },
    { key: 'ranked', label: '排位', ids: [420, 440] },
    { key: 'normal', label: '匹配', ids: [430, 400, 490] },
    { key: 'aram', label: '海克斯大乱斗', ids: [2400, 2410], queueTypes: ['KIWI'] },
    { key: 'arena', label: '斗魂竞技场', ids: [1700, 1710, 1711, 1712, 1713, 1714, 1715, 1716, 1717, 1718, 1719], queueTypes: ['CHERRY'], category: 'arena' },
  ];

  // ── 段位展示 ─────────────────────────────────────────────────────
  RS.TIERS = {
    IRON: { cn: '黑铁', color: '#7b7f86' },
    BRONZE: { cn: '青铜', color: '#b07a52' },
    SILVER: { cn: '白银', color: '#bfc7d1' },
    GOLD: { cn: '黄金', color: '#e2b454' },
    PLATINUM: { cn: '铂金', color: '#5fd0c3' },
    EMERALD: { cn: '翡翠', color: '#3bbf7c' },
    DIAMOND: { cn: '钻石', color: '#7aa7ff' },
    MASTER: { cn: '超凡大师', color: '#c58cff' },
    GRANDMASTER: { cn: '傲世宗师', color: '#ff6f6f' },
    CHALLENGER: { cn: '最强王者', color: '#ffd166' },
    UNRANKED: { cn: '未定级', color: '#6b7280' },
  };

  // ── 报告模板（日/周/月/年）──────────────────────────────────────────
  RS.REPORTS = {
    day: { label: '日报', template: '今日战绩', tone: 'porcelain' },
    week: { label: '周报', template: '每周战绩', tone: 'porcelain' },
    month: { label: '月报', template: '月度战绩', tone: 'porcelain' },
    year: { label: '年报', template: '年度战绩', tone: 'wire' },
  };

  RS.DISCLAIMER = 'RiftScope 通过本机已登录客户端查询战绩，仅在手动确认后请求重启客户端界面，非官方工具，与腾讯 / Riot Games 无关；评分与统计为自定义口径，仅供参考。';
})();
