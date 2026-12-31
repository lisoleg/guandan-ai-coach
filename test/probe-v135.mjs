/* probe-v135.mjs — fix135（2026-12-31 截图反馈）
 * 「这里把对8拆了打没价值也拿不到牌权，不要让对家走就好了」
 * 图1：对家剩2张、对手领单7，我拆对子8出单8（外面40张单能压），
 *      s=24 刚好高于 ③ 搭档让牌阈值 15，导致推荐出牌且文案三处打架
 *      （「我出8」+「反制资产救不回整组，让对家继续走更值」+「先清累赘」）。
 *
 * 用法：node test/probe-v135.mjs
 */
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;                    // 打2
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const rep = (cs) => cs.map(c => {
  const r = ((c % 108) % 15) + 3, s = Math.floor((c % 108) / 15);
  return s === 4 ? '小王' : s === 5 ? '大王' : (r === 15 && s === 1) ? '★' : `${r === 15 ? '2' : r}${['♠','♥','♦','♣'][s]}`;
}).join(' ');
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

console.log('probe-v135');

/* 图1 手牌（16 张，截图逐张）：6♠7♠8♠9♠ 配2 J♥J♣J♣ Q♠Q♣Q♦ 9♦9♣ 8♠8♥ 6♣ */
const HAND = [
  mk(6,0), mk(7,0), mk(8,0), mk(9,0), mk(15,1),
  mk(11,1), mk(11,3), mk(11,3,1),
  mk(12,0), mk(12,3), mk(12,2),
  mk(9,2), mk(9,3),
  mk(8,0,1), mk(8,1), mk(6,3),
];
const LAST = { t: 'single', rank: 7, cards: [mk(7,3,0)] };
const inHand = new Set([...HAND, mk(7,3,0)]);

function makeSeen(keepByRank) {
  const seen = new Array(196).fill(0);
  const byRank = new Map();
  for (const c of C.makeDeck().filter(c => !inHand.has(c))) {
    const r = C.rankOf(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r).push(c);
  }
  for (const [r, cs] of byRank) {
    const keep = keepByRank[r] ?? 0;
    for (let i = keep; i < cs.length; i++) seen[cs[i]] = 1;
  }
  return seen;
}
/* 顶栏口径：王/级牌/A 都出完，K 还有，外面单张 8 以上大把 */
const SEEN_REAL = makeSeen({ 13:3, 12:5, 11:5, 10:5, 9:4, 8:2, 7:2, 6:2, 5:2, 4:2, 3:2 });
const advise = (o) => B.advise({
  myHand: HAND, mySeat: 0, last: LAST, lastPlayer: 3, lastWon: false,
  partnerSeat: 2, counts: [16, 23, 2, 8], totalLeft: 49, log: noLog,
  mem: createMemory(LV, 0, HAND), seen: SEEN_REAL, level: LV,
  passes: [{ seat: 2, t: 'pass' }], tributeCount: 0, tributeToPartner: [], endgame: null,
  ...o,
});

/* ── Y1 图1 精确复现：拆对8换不到牌权 → 不要 + 带数字的正确理由 ── */
check('ITEM-Y1 图1：拆对8出单8(外面有牌压) → 不要，文案无「我出8」与自相矛盾', () => {
  const r = advise();
  assert(r?.pass === true && !r.combo, `仍推荐出牌：${r?.combo ? rep(r.combo.cards) : '?'}`);
  const story = JSON.stringify(r?.story || '');
  assert(!story.includes('所以这一手我出'), `仍输出「所以这一手我出」：${story.slice(0, 160)}`);
  assert(!story.includes('桌上是对家的牌'), '对手领牌却说「桌上是对家的牌」');
  assert(story.includes('对家只剩 2 张') && story.includes('对子8'),
    `理由没点明对家剩牌与拆了什么：${story.slice(0, 200)}`);
  assert(story.includes('拿不到牌权'), `理由没说清拿不到牌权：${story.slice(0, 200)}`);
  assert(!/反制资产救不回|放过去让对家顺着走更值/.test(story),
    `出牌方向的矛盾理由仍混进不要文案：${story.slice(0, 240)}`);
  const top = (B.__dbg.last?.usable || [])[0];
  assert(top && top.brk && top.facts.some(f => f.k === 'structHit'),
    '候选池里未复现「拆对子8 + structHit」的真实账');
  assert((top.facts.find(f => f.k === 'unsafe') || {}).n > 0, '外面压得住的牌数未 >0');
});

/* ── Y2 拦人豁免：对手 ≤4 张时不被让位规则误拦 ── */
check('ITEM-Y2 对手剩4张：抢牌权拦人不被让位规则误拦', () => {
  const r = advise({ counts: [16, 4, 2, 8] });
  assert(r?.pass !== true && r?.combo, '对手快走完时错误过牌，没拦人');
});

/* ── Y3 口径边界：单8外面压得住（真能拿牌权）时不误判成「白拆」 ── */
check('ITEM-Y3 单8外面压不住(能拿牌权)：拆对8不误拦', () => {
  const seenCapped = makeSeen({});   // 8 以上全出完
  const r = advise({ seen: seenCapped });
  assert(r?.pass !== true && r?.combo, '单8已能拿牌权却仍被劝不要');
  assert(C.rankOf(r.combo.cards[0]) === 8, `推荐不是单8：${rep(r.combo.cards)}`);
});

/* ── Y4 旧口径保留：对家领牌的 yieldPartner 文案不丢 ── */
check('ITEM-Y4 对家领牌：yieldPartner 默认文案照常', () => {
  const r = advise({ last: { t: 'single', rank: 7, cards: [mk(7,3,0)] }, lastPlayer: 2 });
  assert(r?.pass === true, '对家领牌时应过牌让位');
  const story = JSON.stringify(r?.story || '');
  assert(story.includes('桌上是对家的牌'), `对家领牌的默认文案丢失：${story.slice(0, 160)}`);
});

console.log(`\nprobe-v135 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
