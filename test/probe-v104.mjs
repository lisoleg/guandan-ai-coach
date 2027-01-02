/**
 * probe-v104.mjs —— 实战 AI 与 passScore 同类门槛/红线审计（fix104）
 * 锁三件事：
 *   ① 五要管：对手剩5张领顺子、只有同花顺能压时，必须压（修复前 100% pass）；
 *   ② 六必治：对手剩6张同场景，炸/同花顺已可进候选池（修复前 100% pass）；
 *   ③ 硬牌红线：blocked 标记真正返回 → 禁止过牌时宁可过，也绝不拆炸弹凑三张
 *      （修复前 scorePlay 漏返回 blocked，-893 拆炸 > -999 过牌，AI 把 8888 拆成三个8）。
 * 回归：枪不打四/不压对家由 probe-v103 锁，逢五必管小单由 probe-v103 S1 锁。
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
const N = 200;
const LEVELS = [4, 5, 6, 7, 8, 10, 11, 12, 13, 14];

function decide(hand, last, lastPlayer, counts, lv) {
  const ai = createAI(2, lv, 'master');
  return ai.decide({
    hand, last, lastPlayer, nextSeat: 2, nextCount: hand.length,
    counts: [counts[0], counts[1], hand.length, counts[3]],
    totalLeft: counts[0] + counts[1] + hand.length + counts[3],
    history: last ? [{ seat: lastPlayer, combo: last, cards: last.cards }] : [],
    passes: [], level: lv,
  });
}
/* 同花顺 45678（黑桃）+ 散牌（组不出能压顺子的普通牌型）；对手剩 oppN 张领 34567 顺子 */
const tonghuaHand = () => [mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0),
  mk(3, 1), mk(6, 2), mk(10, 1), mk(12, 2), mk(14, 3), mk(3, 2)];
const lastShunzi = () => ({ t: 'shunzi', rank: 3, cards: [mk(3, 3), mk(4, 3), mk(5, 3), mk(6, 3), mk(7, 3)] });

check('S1 五要管：对手剩5张领顺子、只有同花顺能压 → 压率须 ≥90%（修复前 0%，100% pass）', () => {
  let tot = 0, bomb = 0;
  for (let i = 0; i < N; i++) {
    const lv = LEVELS[i % LEVELS.length];
    const r = decide(tonghuaHand(), lastShunzi(), 1, [20, 5, 0, 20], lv);
    tot++; if (r && ['bomb', 'tonghua', 'saturn'].includes(r.t)) bomb++;
  }
  const rate = bomb / tot;
  console.log(`   压率 ${bomb}/${tot} = ${(rate * 100).toFixed(1)}%`);
  assert(rate >= 0.9, `五要管失效：同花顺压率仅 ${(rate * 100).toFixed(1)}%`);
});

check('S2 六必治：对手剩6张同场景，炸/同花顺须可进候选池 → 压率 ≥90%', () => {
  let tot = 0, bomb = 0;
  for (let i = 0; i < N; i++) {
    const lv = LEVELS[i % LEVELS.length];
    const r = decide(tonghuaHand(), lastShunzi(), 1, [20, 6, 0, 20], lv);
    tot++; if (r && ['bomb', 'tonghua', 'saturn'].includes(r.t)) bomb++;
  }
  const rate = bomb / tot;
  console.log(`   压率 ${bomb}/${tot} = ${(rate * 100).toFixed(1)}%`);
  assert(rate >= 0.9, `六必治炸候选失效：压率仅 ${(rate * 100).toFixed(1)}%`);
});

check('S3 硬牌红线：blocked 真生效 → 对手剩7张领三张、仅拆 8888 能压时必须过，绝不拆炸', () => {
  let tot = 0, passCnt = 0, split = 0;
  const lvs = LEVELS.filter(x => x !== 8);
  for (let i = 0; i < N; i++) {
    const lv = lvs[i % lvs.length];
    const hand = [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(4, 0), mk(6, 2), mk(10, 1), mk(12, 2), mk(14, 3)];
    const last = { t: 'triple', rank: 3, cards: [mk(3, 0), mk(3, 1), mk(3, 2)] };
    const r = decide(hand, last, 1, [20, 7, 0, 20], lv);
    tot++;
    // guard.hard 在手 → passScore=-999（不许过），修复前此时会回退选拆炸的 "-893 三个8"
    if (!r) passCnt++; else if (r.t === 'triple') split++;
  }
  console.log(`   pass ${passCnt}/${tot}，拆炸 ${split}/${tot}`);
  assert(split === 0, `硬牌红线失效：拆炸 ${split} 次`);
  assert(passCnt === tot, `应全部过牌（不拆炸），实际过 ${passCnt}/${tot}`);
});

check('S4 源码锁：blocked 返回 / canBomb<=6 / passScore 保持<=5 禁过+fix147 便宜必治（六必治不放宽到强制跟贵牌）+ fix151 双配配炸开口 + fix104 注释', () => {
  const src = readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  assert(/return \{ s, why, blocked \};/.test(src), 'scorePlay 未返回 blocked');
  assert(/const canBomb = bombs\.length && \(counter \|\| oppMin <= 6 \|\| ctx\.hand\.length <= 6\s*\|\| \(mustContest && builtWildBomb\)\);/.test(src), 'canBomb 未放开到 <=6 或 fix151 双配配炸开口缺失');
  /* fix147/151：≤5/留炸禁过的不变量保留，只把「六必治」的强制跟收窄为廉价跟牌 -30 */
  assert(/passScore: mustContest \? -999\s*\n?\s*: \(cheapFollow6 \? -30 : PASS_SCORE\),/.test(src), 'passScore 门槛不是 <=5 或便宜必治结构缺失');
  assert(/const mustContest = oppMin <= 5 \|\| !!ctx\.guard\?\.hard\?\.length;/.test(src), 'mustContest 不变量缺失');
  assert(/const builtWildBomb = ctx\.hand\.filter\(c => isWildCard\(c, lv\)\)\.length >= 2/.test(src), 'fix151 builtWildBomb 门控缺失');
  assert(/const cheapFollow6 = oppMin === 6/.test(src), 'fix147 cheapFollow6 缺失');
  assert(/fix104/.test(src), '缺 fix104 注释');
});

check('S5 场景有效性：同花顺确实合法压顺子、对手手牌剩5/6张、我手牌>6（避免手短豁免）', () => {
  const lv = 7;
  const hand = tonghuaHand();
  const last = lastShunzi();
  const ps = C.legalPlays(hand, last, lv);
  assert(ps.some(p => p.t === 'tonghua'), '场景构造错：同花顺应能压顺子');
  assert(!ps.some(p => p.t !== 'tonghua' && C.orderOfRank(p.rank ?? 0, lv) >= 0 && p.t === 'shunzi'),
    '场景构造错：不应有普通顺子能压');
  assert(hand.length > 6, '手牌应 >6 张');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
