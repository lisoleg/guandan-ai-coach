/* probe-v106.mjs — fix106 十一图反馈固化（2026-12-22）
 * 图6 对家领对A：归因必须是"不该压对家"，不是"压不过左手AI"
 * 图9/10/11 王出完后级牌是全场最大单张：拆级牌结构拿牌权是正当的
 * 图8 对家只剩3张：喂牌窗口放宽（三张型能一手接走对家）
 * 图5 拆级牌三张带对：文案不能套"三带二整走更稳"
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const ALL_JOKERS = [mk(15,S.SMALL_JOKER),mk(15,S.BIG_JOKER),mk(15,S.SMALL_JOKER,1),mk(15,S.BIG_JOKER,1)];

const run = (hand, counts, last, lastPlayer, lv, playedOut = []) => {
  const mem = createMemory(lv, 0, hand);
  const used = new Set([...hand, ...(last?.cards || []), ...playedOut]);
  const pool = C.makeDeck().filter(id => !used.has(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  const take = (n) => pool.slice(pi, pi += n);
  for (const s2 of [1, 2, 3]) {
    let need = 27 - counts[s2];
    const cards = [];
    if (s2 === lastPlayer && last) { cards.push(...last.cards); need -= last.cards.length; }
    if (need > 0) cards.push(...take(need));
    if (cards.length) { mem.play({ seat: s2, cards }); for (const c of cards) seen[c]++; }
  }
  for (const c of playedOut) seen[c]++;
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem, seen, level: lv, passes: [] });
};

console.log('probe-v106');

/* ── 图9/10/11：王出完后级牌单张是全场最大单张 ── */
const last6 = { t: 'single', rank: 6, cards: [mk(6, S.SPADE)] };
const H9 = [mk(5,S.SPADE),mk(5,S.DIAMOND),mk(5,S.CLUB),mk(8,S.DIAMOND),mk(8,S.CLUB),mk(6,S.CLUB),mk(4,S.CLUB)];
const H10 = [mk(5,S.SPADE),mk(5,S.DIAMOND),mk(5,S.CLUB),mk(8,S.DIAMOND),mk(8,S.CLUB),mk(6,S.CLUB)];
const H11 = [mk(5,S.SPADE),mk(5,S.DIAMOND),mk(8,S.DIAMOND),mk(8,S.CLUB),mk(6,S.CLUB),mk(4,S.CLUB)];
const r9 = run(H9, [7,17,0,11], last6, 1, 5, ALL_JOKERS);
const r10 = run(H10, [6,8,0,11], last6, 1, 5, ALL_JOKERS);
const r11 = run(H11, [6,13,0,11], last6, 1, 5, ALL_JOKERS);
check('S1 图9 王出完拆三带二拿级牌5：出级牌不 pass', () => {
  if (r9.pass) throw new Error('图9 仍 pass');
  if (!r9.combo || r9.combo.t !== 'single' || C.rankOf(r9.combo.cards[0]) !== 5) throw new Error('图9 没出级牌5');
  const ids = r9.combo.cards.slice().sort().join(',');
  const lvFact = (B.__dbg.last?.scored || []).find(x =>
    x.p.cards.slice().sort().join(',') === ids)?.facts.some(f => f.k === 'levelSingleTopControl');
  if (!lvFact) throw new Error('级牌单张没记 levelSingleTopControl fact');
});
check('S2 图10 王出完拆三带二拿级牌5', () => {
  if (r10.pass) throw new Error('图10 仍 pass');
  if (!r10.combo || C.rankOf(r10.combo.cards[0]) !== 5) throw new Error('图10 没出级牌5');
});
check('S3 图11 王出完拆对级牌拿牌权（不再 keepBigPair 否决）', () => {
  if (r11.pass) throw new Error('图11 仍 pass');
  if (!r11.combo || C.rankOf(r11.combo.cards[0]) !== 5) throw new Error('图11 没出级牌5');
  const s = [r11.text, ...(r11.story || [])].join(' ');
  if (/对子级牌留着能压对子/.test(s)) throw new Error('仍在说"对级牌留着"——逻辑矛盾');
});
check('S4 源码：级牌单张全大豁免 keepBigPair 与 fix57-I', () => {
  const b = src('../coach/brain.js');
  if (!/levelSingleTopControl/.test(b)) throw new Error('缺 levelSingleTopControl fact');
  if (!/&& !lvTopSingle/.test(b)) throw new Error('keepBigPair 未豁免级牌单张');
});

/* ── 图6：对家领对A，归因不该压对家 ── */
const H6 = [mk(9,S.SPADE),mk(9,S.HEART),mk(9,S.DIAMOND),mk(9,S.CLUB),mk(9,S.CLUB,1),
  mk(14,S.SPADE),mk(14,S.DIAMOND),mk(14,S.CLUB),
  mk(15,S.HEART),mk(15,S.DIAMOND),mk(15,S.CLUB),
  mk(5,S.SPADE),mk(5,S.DIAMOND),mk(5,S.CLUB),
  mk(8,S.DIAMOND),mk(8,S.CLUB),
  mk(13,S.HEART),mk(13,S.DIAMOND),mk(13,S.HEART,1),
  mk(6,S.CLUB),mk(4,S.CLUB)];
const lastA = { t: 'pair', rank: 14, cards: [mk(14,S.HEART),mk(14,S.HEART,1)] };
const r6 = run(H6, [22,17,15,15], lastA, 2, 5);
check('S5 图6 归因"不该压对家"，不说"压不过左手AI"', () => {
  const s = [r6.text, ...(r6.story || [])].join(' ');
  if (/压不过左手AI/.test(s)) throw new Error(`仍说压不过左手AI：${s}`);
  if (!/对家的牌|不该压|别抢自己人/.test(s)) throw new Error('没讲不该压对家');
});

/* ── 图5：拆级牌三头带对的文案 ── */
check('S6 图5 拆级牌三头文案按实物讲', () => {
  const e = src('../coach/explain.js');
  if (!/f.isLv/.test(e) || !/当三张压不住人/.test(e)) throw new Error('缺 isLv 分支文案');
  const b = src('../coach/brain.js');
  if (!/isLv: t3 === lv/.test(b)) throw new Error('fact 未带 isLv 标记');
});

/* ── 图8：对家剩3张喂牌窗口放宽 ── */
check('S7 图8 对家剩3张放宽 cost 门槛', () => {
  const b = src('../coach/brain.js');
  if (!/partnerFinish/.test(b) || !/partner.left <= 3/.test(b)) throw new Error('未放宽对家剩3张的喂牌门槛');
  const p = src('../guandan-partner.js');
  if (!/partner.left <= 3 && \(play.t === 'triple'/.test(p)) throw new Error('buildWindow 未给小三张喂牌加分');
});

console.log(`\nprobe-v106：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
