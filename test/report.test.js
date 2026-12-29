const test = require('node:test');
const assert = require('node:assert/strict');
const RS = {
  util: { esc: String, icon: () => '', champion: () => ({name:'阿狸'}),
    item: () => ({name:'装备'}), rune: () => ({name:'符文'}) },
  charts: { PALETTES:{} },
  theme: { settings:{}, gradeName: String },
  render: { isHex: v => !!v.me.augments },
  score: { gradeOf: () => 'A', scoreParticipant: p => ({total:p.points}) },
  REPORTS: {week:{label:'周报'}}, augmentNames:{1:'强化',2:'强化'}, augmentTiers:{1:1,2:1},
};
global.window = {RS};
require('../ui/js/report');

test('日报按本地日期跨年回溯', () => {
  const r = RS.report.periodRange('day',new Date(2026,0,1,17));
  assert.equal(RS.report.periodKey('day',r),'2026-01-01');
  assert.equal(r.prevSince,+new Date(2025,11,31));
  assert.equal(r.prevUntil+1,r.since);
  assert.equal(r.until+1,+new Date(2026,0,2));
});

test('按局统计偏好，好友并列、胜负和对手区分', () => {
  const game = (win,points,friend) => ({participants:[
    {puuid:'self',teamId:100,win,points,championId:1,kills:4,deaths:2,assists:3,cs:60,
      items:[1,1,0,0,0,0,3],augments:[1,2]},
    {puuid:friend,teamId:100},{puuid:'other',teamId:200},{puuid:'random',teamId:100}
  ]});
  const {stats,html} = RS.report.buildReport({period:'week',range:{label:'本周'},
    games:[game(true,90,'a'),game(false,60,'b')], self:{puuid:'self'},
    friendNames:{a:'阿甲',b:'小乙',other:'对手'}});
  assert.equal(stats.favorites.item.count,2);
  assert.equal(stats.favorites.hex.count,2);
  assert.equal(stats.avgScore,75);
  assert.equal(stats.worstScore.score.total,60);
  assert.equal(stats.totals.cs,120);
  assert.match(html,/阿甲<br>小乙.*各 1 场/);
  assert.match(html,/最佳拍档<\/label><b>阿甲<\/b><small>1 胜/);
  assert.match(html,/区完了兄弟<\/label><b>小乙<\/b><small>1 负/);
  assert.doesNotMatch(html,/对手|random/);
});
