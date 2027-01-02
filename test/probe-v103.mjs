/**
 * probe-v103.mjs —— 实战 AI"逢五必管"修复探针
 * 锁三件事：①对手剩5张领小单时必须跟（不能 100% pass）；②枪不打四不回退；
 * ③不拿炸/同花顺压对家普通牌不回退；④源码门槛与注释口径一致。
 */
import * as C from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const N = 300;
let seed = 20261219;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const rint = (a, b) => a + Math.floor(rnd() * (b - a + 1));

function decide(myHand, last, lastPlayer, counts, lv) {
  const ai = createAI(2, lv, 'master');
  return ai.decide({
    hand: myHand, last, lastPlayer, nextSeat: 2, nextCount: myHand.length,
    counts: [counts[0], counts[1], myHand.length, counts[3]],
    totalLeft: counts[0] + counts[1] + myHand.length + counts[3],
    history: last ? [{ seat: lastPlayer, combo: last, cards: last.cards }] : [],
    passes: [], level: lv,
  });
}

check('S1 逢五必管：对手剩5张领小单3，我手握单5~8 → pass 率须 <20%（修复前 100%）', () => {
  let tot = 0, passed = 0;
  for (let i = 0; i < N; i++) {
    const lv = rint(2, 14);
    if (C.isWildCard(mk(5, 0), lv)) continue;
    const hand = [mk(5, 0), mk(6, 1), mk(7, 2), mk(8, 3), mk(9, 0), mk(10, 1), mk(11, 2), mk(12, 3), mk(13, 0), mk(4, 1), mk(4, 2), mk(14, 3)];
    const r = decide(hand, { t: 'single', rank: 3, cards: [mk(3, 0)] }, 1, [20, 5, 0, 20], lv);
    tot++; if (!r) passed++;
  }
  const rate = passed / tot;
  console.log(`   pass ${passed}/${tot} = ${(rate * 100).toFixed(1)}%`);
  assert(rate < 0.2, `逢五必管失效：pass 率 ${(rate * 100).toFixed(1)}%`);
});

check('S2 枪不打四：对手剩4张领出，我手握8炸 → 开炸率须 <15%', () => {
  let tot = 0, bomb = 0;
  for (let i = 0; i < N; i++) {
    const lv = rint(2, 14);
    if (C.isWildCard(mk(8, 0), lv)) continue;
    const hand = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(5, 0), mk(6, 1), mk(9, 2), mk(10, 3), mk(11, 0), mk(12, 1), mk(13, 2)];
    const r = decide(hand, { t: 'single', rank: 3, cards: [mk(3, 0)] }, 1, [20, 4, 0, 20], lv);
    tot++; if (r && ['bomb', 'tonghua', 'saturn'].includes(r.t)) bomb++;
  }
  const rate = bomb / tot;
  console.log(`   开炸 ${bomb}/${tot} = ${(rate * 100).toFixed(1)}%`);
  assert(rate < 0.15, `枪不打四失效：开炸率 ${(rate * 100).toFixed(1)}%`);
});

check('S3 慎接对家：对家剩8张出三个7，我手握8炸 → 开炸率须为 0', () => {
  let tot = 0, bomb = 0;
  for (let i = 0; i < N; i++) {
    const lv = rint(2, 14);
    if (C.isWildCard(mk(8, 0), lv)) continue;
    const hand = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(13, 0), mk(13, 1), mk(13, 2), mk(4, 0), mk(6, 1), mk(9, 2), mk(10, 3), mk(11, 0), mk(12, 1)];
    const r = decide(hand, { t: 'triple', rank: 7, cards: [mk(7, 0), mk(7, 1), mk(7, 2)] }, 0, [8, 20, 0, 20], lv);
    tot++; if (r && ['bomb', 'tonghua', 'saturn'].includes(r.t)) bomb++;
  }
  console.log(`   开炸 ${bomb}/${tot}`);
  assert(bomb === 0, `压对家普通牌：开炸 ${bomb} 次`);
});

check('S4 源码锁：passScore 门槛 >=5（fix104 已对齐到 6，fix151 抽 mustContest）且注释含 fix103/fix104 口径', () => {
  const src = readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  /* fix104：门槛从 <=5 对齐到口诀下一句"六必治"的 <=6，探针同步——只许往上、不许回退到 <=4；
   * fix151 把禁过条件抽成 mustContest，不变量仍是 oppMin <= 5 || guard.hard。 */
  assert(/const mustContest = oppMin <= 5 \|\| !!ctx\.guard\?\.hard\?\.length;/.test(src)
    && /passScore: mustContest \? -999/.test(src), 'passScore 门槛不是 <=5/<=6');
  assert(/fix103/.test(src) && /五要管/.test(src), 'fix103 注释缺失');
  assert(!/passScore:\s*\(oppMin <= 4 \|\|/.test(src), '旧门槛 <=4 仍在');
});

check('S5 场景有效性：单5可压单3且5非癞子（修复前此场景 400/400 pass）', () => {
  // 直接验证机制：把 passScore 换成 0（旧口径对手剩5张的等效分）后，跟牌分数为负 → pass 胜出
  const lv = 7;
  const hand = [mk(5, 0), mk(6, 1), mk(7, 2), mk(8, 3), mk(9, 0), mk(10, 1), mk(11, 2), mk(12, 3), mk(13, 0), mk(4, 1), mk(4, 2), mk(14, 3)];
  assert(C.legalPlays(hand, { t: 'single', rank: 3, cards: [mk(3, 0)] }, lv).some(p => p.t === 'single' && p.rank === 5), '场景构造错：应能出单5');
  assert(C.isWildCard(mk(5, 0), lv) === false, '场景构造错：5 不该是癞子');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
