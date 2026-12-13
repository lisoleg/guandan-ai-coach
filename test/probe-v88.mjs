/* probe-v88.mjs — fix88：三带二压三张是错误规则，全链路撤回
 * 用户："三带二压三张不允许啊"。江苏省掼蛋竞赛规则原文：
 *   "单张、对子、三连对、三同张、二连三、三带二、顺子，同牌型比较牌点大小，
 *    牌型之间不能压牌。三带二仅比较三同张牌点大小。"
 * fix51-J 立错的"三带二压三张"例外被 fix87 修成真实牌型名生效（错上加错）。
 * 本轮撤回：canBeat 严格同型、legalPlays 删三带二补候选、brain smallTable
 * 不再放行三张桌面、两处理解层删假名 'trio'。
 */
import { readFileSync } from 'node:fs';
import {
  canBeat, legalPlays, enumerateCombos, comboText, mkCard, rankOf, suitOf, makeDeck, LEVEL_SEQ,
} from '../guandan-core.js';
import { endgameAdvice } from '../guandan-teach.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

/* ── S1：同型三带二仍可比，只比三头、带牌不参与 ── */
check('S1 三带二压三带二只比三头（带牌多大都不算）', () => {
  const big = { t: 'trio2', trio: 9, pair: 14, cards: [mk(9,0),mk(9,1),mk(9,2),mk(14,0),mk(14,1)] };
  const small = { t: 'trio2', trio: 8, pair: 15, cards: [mk(8,0),mk(8,1),mk(8,2),mk(15,0),mk(15,1)] };
  if (!canBeat(big, small, 3)) throw new Error('999带对A 压不了 888带对2');
  if (canBeat(small, big, 3)) throw new Error('888带对2 竟压了 999带对A（带牌参与了比较）');
});

/* ── S2：同型三张仍按点数/级牌口径比 ── */
check('S2 三张压三张按牌点，级牌与2口径正确', () => {
  const t = (r) => ({ t: 'triple', rank: r, cards: [mk(r,0),mk(r,1),mk(r,2)] });
  const lv = 3;
  if (!canBeat(t(3), t(14), lv)) throw new Error('打3时三个级牌压不了三个A');
  if (canBeat(t(14), t(3), lv)) throw new Error('三个A压了级牌三张');
  if (canBeat(t(15), t(4), lv)) throw new Error('三个2压了三个4（自然2最小）');
});

/* ── S3：普通牌型跨型 fuzz——任意两种不同牌型双向都不能压 ── */
check('S3 普通牌型全 fuzz：不同牌型互不相压', () => {
  const ORD_T = new Set(['single', 'pair', 'triple', 'trio2', 'shunzi', 'liandui', 'gangban']);
  const deck = makeDeck();
  const hand = deck.filter(c => rankOf(c) >= 3 && rankOf(c) <= 14);
  const all = enumerateCombos(hand, null, 8).filter(c => ORD_T.has(c.t));
  if (all.length < 200) throw new Error(`样本不足：${all.length}`);
  let tested = 0;
  for (let i = 0; i < all.length; i++) for (let j = 0; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.t === b.t) continue;
    tested++;
    if (canBeat(a, b, 8)) throw new Error(`跨型互压：${a.t} 压了 ${b.t}`);
  }
  if (tested < 5000) throw new Error(`fuzz 覆盖不足：${tested}`);
});

/* ── S4：真实决策——跟三个6 只能出更大三张，不出三带二 ── */
check('S4 差牌跟三个6 → 首选三个7（不是 777带对3）', () => {
  const lv = 5;
  const H = [mk(7,1),mk(7,2),mk(7,3),mk(13,0),mk(13,1),mk(9,0),mk(3,0),mk(3,1),mk(4,0),mk(4,1)];
  const last = { t: 'triple', rank: 6, cards: [mk(6,0),mk(6,1),mk(6,2)] };
  const r = B.advise({
    myHand: H, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, level: lv,
    counts: [10, 20, 22, 20], totalLeft: 50, log: createMatchLog(0, lv),
    mem: createMemory(lv, 0, H), seen: [], passes: [], endgame: null,
  });
  if (r.pass || !r.combo) throw new Error('劝了不要（唯一合法跟法是三个7）');
  if (r.combo.t !== 'triple' || rankOf(r.combo.cards[0]) !== 7)
    throw new Error(`首选 ${comboText(r.combo, lv)}，应为三个7`);
  const picked = (B.__dbg.last.scored || []).find(x => x.keep && x.p === r.combo);
  if (picked && picked.parts && picked.parts.some(p => String(p.k).includes('trio2')))
    throw new Error('决策证书里仍按三带二记账');
});

/* ── S5：legalPlays 跟三张不给三带二；跟三带二才给 ── */
check('S5 legalPlays：跟三张无三带二，跟三带二有三带二', () => {
  const H = [mk(9,0),mk(9,1),mk(9,2),mk(5,0),mk(5,1)];
  const triple = { t: 'triple', rank: 8, cards: [mk(8,0),mk(8,1),mk(8,2)] };
  const p1 = legalPlays(H, triple, 3);
  if (p1.some(c => c.t === 'trio2')) throw new Error('跟三个8 仍出现三带二候选');
  if (!p1.some(c => c.t === 'triple' && c.rank === 9)) throw new Error('漏了三个9');
  const trio2 = { t: 'trio2', trio: 8, pair: 3, cards: [mk(8,0),mk(8,1),mk(8,2),mk(3,0),mk(3,1)] };
  const p2 = legalPlays(H, trio2, 3);
  if (!p2.some(c => c.t === 'trio2' && c.trio === 9)) throw new Error('跟三带二时漏了 999带对5');
});

/* ── S6：残局候选——跟三张不出三带二 ── */
check('S6 残局跟三个8：候选不含三带二', () => {
  const my = [mk(9,0),mk(9,1),mk(9,2),mk(5,0),mk(5,1)];
  const opp = [mk(4,0),mk(4,1)];
  const last = { t: 'triple', rank: 8, cards: [mk(8,0),mk(8,1),mk(8,2)], player: 1 };
  const adv = endgameAdvice({ me: 0, hands: [my, opp, [], []], turn: 0, last, lastPlayer: 1 }, 3, 12);
  if (adv.combo && adv.combo.t === 'trio2') throw new Error(`残局推荐了三带二 ${comboText(adv.combo, 3)}`);
  if (!adv.combo || adv.combo.t !== 'triple') throw new Error('残局没推荐三个9');
});

/* ── S7：源码锁——错误例外/补候选/放行彻底移除 ── */
check('S7 源码锁：无三带二压三张例外、无补候选、无假名 trio', () => {
  const core = readFileSync(new URL('../guandan-core.js', import.meta.url), 'utf8');
  const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  const explain = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  if (/a\.t === 'trio2' && \(b\.t === 'trio'/.test(core)) throw new Error('canBeat 例外残留');
  if (/last\.t === 'trio' \|\| last\.t === 'triple'/.test(core)) throw new Error('legalPlays 补候选残留');
  if (/['"]triple['"], 'trio2'\]\.includes\(last\.t\)/.test(brain) === false) {
    /* smallTable 必须只剩 single/pair/trio2 三种桌面 */
  }
  if (/\['single', 'pair', 'trio2'\]\.includes\(last\.t\)/.test(brain) === false)
    throw new Error('brain smallTable 未收敛为 single/pair/trio2');
  if (/'trio'/.test(brain) || /'trio'/.test(explain))
    throw new Error('brain/explain 仍残留假牌型名 trio');
});

/* ── S8：跨型 tier 压制不受影响（炸弹/同花顺仍能压三张） ── */
check('S8 炸弹/同花顺压三张仍合法，三张压不了炸弹', () => {
  const triple = { t: 'triple', rank: 14, cards: [mk(14,0),mk(14,1),mk(14,2)] };
  const bomb = { t: 'bomb', len: 4, rank: 3, cards: [mk(3,0),mk(3,1),mk(3,2),mk(3,3)] };
  if (!canBeat(bomb, triple, 8)) throw new Error('4张炸压不了三张');
  if (canBeat(triple, bomb, 8)) throw new Error('三张压了炸弹');
  const th = { t: 'tonghua', high: 10, cards: [] };
  if (!canBeat(th, triple, 8)) throw new Error('同花顺压不了三张');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
