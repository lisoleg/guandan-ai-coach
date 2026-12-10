/**
 * probe-v81.mjs —— 对手剩 3 张出三个Q，必须明说"开炸"
 * 用户截图（2026-12-10）：本局回放第 80 步，右手AI 只剩 3 张、出三个 Q，
 * 我方手上有同花顺→7 与 4 张炸，首选已是同花顺（炸），但提示只讲
 * "少一手/现成一整组"，最后还写"留着是常规打法"——玩家读成"没提示开炸"。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkCard, comboText } from '../guandan-core.js';
import { advise } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 2;
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass++; }
  catch (e) { console.log(`  ❌ ${name}：${e.message}`); fail++; }
}

const hand = [
  mk(3,2), mk(4,2), mk(5,2), mk(6,2), mk(7,0), mk(9,2), mk(10,0),
  mk(11,1), mk(12,1), mk(13,3), mk(15,3), mk(15,2), mk(15,0),
  mk(6,1), mk(6,3), mk(7,1), mk(7,3), mk(7,2), mk(4,0), mk(4,3),
  mk(3,0), mk(3,1), mk(17,4),
];
const last = { t:'trio', rank:12, cards:[mk(12,0),mk(12,2),mk(12,3)] };
function run(lv, counts) {
  return advise({
    myHand: hand, mySeat:0, last, lastPlayer:1, partnerSeat:2, level:lv,
    counts, totalLeft:44, seen:[], passes:[],
    log:createMatchLog(0,lv), mem:createMemory(lv,0,hand), endgame:null,
  });
}
const r = run(LV, [23,3,6,12]);
const story = r.story || [];
const all = story.join('');
const playLine = story.find(l => l.includes('所以这一手我出')) || '';

check('S1 首选仍是同花顺（打分不受文案改动影响）', () => {
  assert.equal(comboText(r.combo, LV), '同花顺→7');
});

check('S2 首选那句必须明说"开炸是救命"', () => {
  assert.match(playLine, /开炸是救命的|这时候开炸/, `首选句没讲开炸：${playLine}`);
});

check('S3 "这炸必须开"不能再被手数/整组账挤掉', () => {
  assert.ok(all.includes('一手就能走完') && all.includes('开炸'), `缺爆炸账：${all.slice(0,200)}`);
});

check('S4 炸弹盘点行不许再说"留着是常规打法"', () => {
  const bombLine = story.find(l => l.includes('你手上还有') && l.includes('炸弹')) || '';
  assert.ok(bombLine, '没找到炸弹盘点行');
  assert.doesNotMatch(bombLine, /留着是常规打法/, `仍是旧兜底：${bombLine}`);
  assert.match(bombLine, /这一手开的就是炸/, `没点明本手开炸：${bombLine}`);
});

check('S5 提示长度 ≤620', () => {
  assert.ok(all.length <= 620, `${all.length} 字超护栏`);
});

check('S6 对手远离时不误报"必须开炸"（正常兜底仍在）', () => {
  const r2 = run(LV, [23,18,6,12]);
  const s2 = (r2.story || []).join('');
  assert.ok(!s2.includes('开炸是救命的'), '对手还有 18 张时不能说救命');
});

check('S7 源码闸门：nextLine 按局面分叉、bombNow 进高优先链', () => {
  const s = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  assert.match(s, /if \(bn\) pick\(bn\)/, 'bombNow 未进 whyLines 高优先链');
  assert.match(s, /if \(chosenIsBomb && bn\)/, 'nextLine 未对本手已开炸分叉');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
