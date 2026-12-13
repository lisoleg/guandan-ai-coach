/* audit-ledger-v91.mjs —— 炸弹账本自洽审计（独立重算，不靠账本自证）
 *
 * 前 89 轮的审计在问"某个函数算得对不对"；这一关问的是**账本自己**：
 *   ① 账本的天然部分必须等于 countBombs（两套实现不许打架——本轮之前
 *      牌力/定位/提示正是三个各算一套的现场）；
 *   ② playable === natural + wildBuilt + quasi，且 items 条数 === playable；
 *   ③ wildBuilt + quasi 用掉的配 ≤ 手里配的张数（配只有一张，不许两处各算一次）；
 *   ④ 坯子必须"真有第 4 张料"：quasi 只能来自手里恰好三张的门（三连对/钢板
 *      占住 2 张的门不算——对 7 在三连对 556677 里时 7 不是准炸料，用户截图③）。
 *      这条用定向例子在 probe-v91 B2 锁，本审计只查随机手牌的结构自洽。
 *   ⑤ 文案必须点名具体牌型，长度受 620 护栏约束的一部分（≤ 80 字）。
 *
 * 随机源固定（mulberry32 / seed 9101），避免偶发假失败。
 * 用法：node test/audit-ledger-v91.mjs [手数=400]
 */
import { makeDeck, isWildCard } from '../guandan-core.js';
import { bombLedger, countBombs } from '../coach/tactics.js';

const N = Number(process.argv[2] || 400);

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(9101);
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const LEVELS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const bad = [];
for (let it = 0; it < N; it++) {
  const lv = LEVELS[it % LEVELS.length];
  const deck = shuffle(makeDeck());
  const hand = deck.slice(0, 6 + Math.floor(rnd() * 22));      // 6~27 张
  const led = bombLedger(hand, lv);
  const tag = `#${it} 打${lv} ${hand.length}张`;

  if (led.natural !== countBombs(hand, lv)) bad.push(`${tag} natural=${led.natural} vs countBombs=${countBombs(hand, lv)}`);
  if (led.playable !== led.natural + led.wildBuilt + led.quasi) bad.push(`${tag} playable 分解不平`);
  if (led.items.length !== led.playable) bad.push(`${tag} items=${led.items.length} vs playable=${led.playable}`);
  const wilds = hand.filter(c => isWildCard(c, lv)).length;
  if (led.wildBuilt + led.quasi > wilds) bad.push(`${tag} 配被算了 ${led.wildBuilt + led.quasi} 次（手里只有 ${wilds} 张）`);

  if (led.text.length > 80) bad.push(`${tag} 文案 ${led.text.length} 字`);
  if (led.playable > 0 && !led.text.includes('同花顺') && !led.text.includes('张') && !led.text.includes('天王'))
    bad.push(`${tag} 文案没点名：${led.text}`);
}

console.log(`炸弹账本审计：${N} 手 / seed 9101 / 13 个级牌档`);
if (bad.length) {
  console.log(`  ❌ ${bad.length} 处不一致`);
  bad.slice(0, 8).forEach(x => console.log(`     ${x}`));
  process.exit(1);
}
console.log('  ✅ 天然=countBombs｜分解平｜items=playable｜配不重复计｜文案点名');
