'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { normalizeMatch } = require('../src/main/normalize');
const RS = { util: { esc: String } };
for (const file of ['augments', 'render']) {
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/js/' + file), 'utf8'), { window: { RS } });
}

test('SGP 与 LCU 的强化字段均按槽位解析', () => {
  const game = normalizeMatch({ queueId: 2410, participants: [
    { playerAugment1: 1053, playerAugment2: '0', stats: { playerAugment2: 2103 } },
    { stats: { playerAugment1: '1004', playerAugment6: 1388 } },
    { playerAugments: [3176, { id: 1044 }] },
  ] });
  assert.equal(game.queueCategory, 'aram');
  assert.deepEqual(game.participants.map(p => p.augments), [[1053, 2103], [1004, 1388], [3176, 1044]]);
});

test('结算与详情共用中文词表，未收录的 ID 仅在提示中显示', () => {
  const html = RS.render.augmentsHtml([1053, 1388, 3176, 999999]);
  const text = html.replace(/<[^>]+>/g, '');
  assert.equal(text, '科学狂人无限循环往复五杀乐队（通用）未知强化');
  assert.match(html, /data-tip="[^"]*999999"/);
});
