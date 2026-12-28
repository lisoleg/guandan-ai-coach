/* 探查脚本：验证 fix128 noNewOrphans 判据在三类场景下的实际行为 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };

function run(name, ranks, last, LV) {
  const seen = new Set();
  const hand = [];
  for (const r of ranks) {
    let s = 0, d = 0;
    while (seen.has(mk(r, s, d))) { s = (s + 1) % 4; if (s === 0) { s = 1; d = d ? 0 : 1; } }
    const c = mk(r, s, d); seen.add(c); hand.push(c);
  }
  const g = A.arrangeHand(hand, LV).groups;
  console.log(`\n=== ${name} (lv=${LV}, ${hand.length}张) ===`);
  console.log('组牌:', g.map(x => `${x.kind}:${x.label}`).join(' | '));
  const r = B.advise({
    myHand: hand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2,
    counts: [hand.length, 20, 17, 20], totalLeft: 108 - hand.length - 57, log: noLog,
    mem: createMemory(LV, 0, hand), seen: new Array(216).fill(0), level: LV, passes: [],
  });
  console.log('推荐:', r.combo ? C.comboText(r.combo, LV) : '不要', '—', (r.text || '').slice(0, 90));
  const sc = B.__dbg.last?.scored || [];
  for (const x of sc) {
    const facts = (x.facts || []).map(f => f.k).join(',');
    if (x.p.t === 'single' || x.p.t === 'pair') {
      console.log(`  cand ${x.p.t}${x.p.rank} keep=${x.keep} score=${x.score} facts=[${facts}]`);
    }
  }
}

/* S1 正例：顺子 910JQK 占一张Q，散Q 跟单9 出——出散Q 应零拆损不罚 */
run('S1 顺子占Q+散Q 跟单9', [4, 5, 6, 7, 8, 8, 9, 10, 11, 12, 13, 12, 20],
  { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 }, 2);

/* S2 负例：真对K 无结构占用，跟单9 出单K 应仍罚 */
run('S2 真对K 跟单9', [4, 5, 6, 7, 8, 8, 13, 13, 9],
  { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 }, 2);

/* S3 负例：真三张Q（无结构占用），跟对9 出对Q 应仍罚（fix47 语义保留） */
run('S3 真三张Q 跟对9', [4, 5, 6, 7, 8, 12, 12, 12, 20],
  { t: 'pair', rank: 9, cards: [mk(9, 1), mk(9, 2)], len: 2 }, 2);

/* S4 正例：三张Q里一张被顺子占用（对Q+散Q 组牌），跟对9 出对Q 不罚 */
run('S4 顺子占Q+对Q 跟对9', [4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 12, 20],
  { t: 'pair', rank: 9, cards: [mk(9, 1), mk(9, 2)], len: 2 }, 2);
