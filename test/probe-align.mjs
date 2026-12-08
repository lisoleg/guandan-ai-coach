/**
 * probe-align.mjs —— v0.20 候选对齐一键理牌 的回归锁
 * 用户实例：跟对5，手里 J♥ 在红桃同花顺（9♥10♥J♥Q♥K♥）、J♠J♦ 成天然对，
 * 旧枚举抽牌不看归属，"对J"抓了 J♥+J♠ 被误判"拆同花顺"。
 * 修法：候选先对齐理牌分组（同型、同张数、同自然点数签名 → 换用理牌实体牌）。
 */
import { mkCard, rankOf, suitOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { fail++; console.log('✗', name, '\n   ', e.message); }
};

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 8;

// 复刻截图手牌：红桃 8 9 10 J Q + K♥（理牌成 9♥-K♥ 同花顺）；J♠J♦ 天然对
const hand = [
  mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1),
  mk(9, 0), mk(9, 3), mk(4, 3), mk(4, 0), mk(4, 1), mk(4, 2),
  mk(15, 0), mk(15, 1), mk(15, 2), mk(13, 3), mk(11, 0), mk(11, 3),
  mk(12, 0), mk(6, 3),
];
const last = { t: 'pair', rank: 5, cards: [mk(5, 0), mk(5, 1)] };
const mem = createMemory(LV, 0, hand);
const log = createMatchLog(0, LV);

t('跟对5：候选"对J"用的是 J♠J♦（理牌的天然对），不吃"拆同花顺"罚分', () => {
  advise({ myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, counts: [23, 25, 21, 15], totalLeft: 108, log, mem, seen: [], level: LV, passes: [] });
  const dbg = __dbg.last;
  const jj = dbg.scored.filter(x => x.p.t === 'pair' && x.p.rank === 11);
  if (!jj.length) throw new Error('候选池里没有对J');
  const bad = jj.filter(x => (x.why || []).some(w => w.includes('同花顺')));
  if (bad.length) throw new Error('对J 仍被"拆同花顺"罚分: ' + bad[0].why.join(' / '));
  const best = jj.sort((a, b) => b.s - a.s)[0];
  const suits = best.p.cards.map(c => suitOf(c)).sort().join(',');
  if (suits !== '0,3') throw new Error('对J 的实体牌不是 J♠J♦: suits=' + suits);
});

t('对齐后对J不吃"拆三张"误罚（fix47-A"三头不占"实话叙事除外）', () => {
  advise({ myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, counts: [23, 25, 21, 15], totalLeft: 108, log, mem, seen: [], level: LV, passes: [] });
  const dbg = __dbg.last;
  const jj = dbg.scored.filter(x => x.p.t === 'pair' && x.p.rank === 11);
  /* fix47-A（2026-11-26，用户"拆jjj是为了清牌不值"）：跟对时手上有三张 J
   * 要如实讲"三头不占"的账（剩孤 J 难走、不急这一手）——这不是误判，
   * 是用户点名要的解释。仍禁的是 v0.20 那种把对J误罚成"拆三张"的旧口径。 */
  const bad = jj.filter(x => (x.why || []).some(w =>
    (w.includes('三个J') || w.includes('三张')) && !w.includes('孤J') && !w.includes('不急这一手')
    && !w.includes('整走或凑炸') && !w.includes('不算真拆')));
  if (bad.length) throw new Error('仍报拆三张误判: ' + bad[0].why.join(' / '));
});

console.log(`\n对齐探针：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
