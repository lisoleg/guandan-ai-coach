/** probe-v147.mjs —— fix147 三靶行为锁定：R1 喂头游领单 / R2 便宜必治 / 对家防截胡
 * 场景全部走真实 decide()，断言按 why/选择判定，不写死计数。
 */
import { createAI } from '../guandan-ai.js';
import { mkCard } from '../guandan-core.js';

const LV = 2;
const c = (r, s) => mkCard(r, s, 0);
const c2 = (r, s) => mkCard(r, s, 1);

const results = [];
function check(name, fn) {
  try { fn(); results.push(`✅ ${name}`); }
  catch (e) { results.push(`❌ ${name}\n   ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const baseCtx = (hand, counts, extra = {}) => ({
  hand, last: null, lastPlayer: null,
  counts, totalLeft: 108, history: [], nextSeat: 1, nextCount: counts[1],
  ...extra,
});

/* ── ITEM-1：R1 喂头游领单——对家剩 2、手上有散单 → 必领单张且 why 带喂牌数字 ── */
check('ITEM-1 R1：对家剩2+有散单 → 领单张，why 带「喂他」与剩牌数', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(3, 0), c(9, 0),
    c(13, 0), c(13, 1),
    c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(4, 0), c2(5, 1), c2(9, 2), c2(12, 0), c2(14, 3),
  ];
  const pick = ai.decide(baseCtx(hand, [hand.length, 12, 2, 10]));
  assert(pick.t === 'single', `应领单张，实际 ${pick.t}`);
  const why = (pick.why || []).join('；');
  assert(why.includes('对家只剩 2 张') && why.includes('喂'), `why 应带喂牌说明，实际：${why}`);
});

/* ── ITEM-2：R1b 豁免——手上无自然散单（全是 ≥2 张同点）时允许领非单张 ── */
check('ITEM-2 R1b：手上无散单 → 不强制领单（教义豁免口径）', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(13, 0), c(13, 1), c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(13, 2), c2(13, 3), c2(5, 0), c2(5, 1),
    c2(12, 0), c2(12, 1), c2(11, 0), c2(11, 1),
  ];
  const pick = ai.decide(baseCtx(hand, [hand.length, 12, 2, 10]));
  /* 无散单时 AI 领对/多张都合法——只断言 why 里没有「喂他接牌权」的自相矛盾 */
  const why = (pick.why || []).join('；');
  if (pick.t === 'single') assert(why.includes('喂'), '领单张却没说喂牌？');
});

/* ── ITEM-3：R2 六必治——对手剩 6 领小单、有散单能压 → 必须管（不 pass） ── */
check('ITEM-3 R2：对手剩6领单7+我散单9能压 → 出牌不 pass', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(9, 0), c(14, 2),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(12, 0), c(12, 1), c(12, 2), c(12, 3),
    c(7, 0), c(7, 1), c(10, 0), c(10, 1),
    c2(5, 0), c2(5, 1), c2(11, 0), c2(11, 1),
    c2(13, 0), c2(13, 1), c2(9, 2), c2(4, 0),
  ];
  const last = { t: 'single', rank: 7, cards: [c(7, 3)] };
  const pick = ai.decide(baseCtx(hand, [hand.length, 6, 15, 14], { last, lastPlayer: 1 }));
  assert(pick !== null, '能压却 pass——违反六必治');
});

/* ── ITEM-4：便宜必治——无炸、散单能压、对手剩 6 → passScore -30 生效（仍压） ── */
check('ITEM-4 便宜必治：无炸+对手剩6领大牌K+散单A → 压不 pass', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(14, 2), c(13, 0),
    c(9, 0), c(9, 1),
    c(6, 0), c(6, 1), c(6, 2),
    c(7, 0), c(7, 1), c(7, 2),
    c(10, 0), c(10, 1), c(10, 2), c(10, 3),
    c2(5, 0), c2(5, 1), c2(5, 2), c2(5, 3),
    c2(11, 0), c2(11, 1), c2(12, 0), c2(12, 1),
  ];
  const last = { t: 'single', rank: 13, cards: [c(13, 1)] };
  const pick = ai.decide(baseCtx(hand, [hand.length, 6, 15, 14], { last, lastPlayer: 1 }));
  assert(pick !== null, '存在廉价散单 A 能压却 pass——便宜必治未生效');
});

/* ── ITEM-5：防截胡——对家剩 3~6 领出、零拆结构散牌能接 → 接住 ──
 * 注意场景设计：接牌用的对子必须真孤立（周围点数无 5 连可能，
 * 否则 arrangeHand 会把它组进顺子/结构，breakCost>0 被 AI 正确拒绝） */
check('ITEM-5 防截胡：对家剩4领对6+孤立对55能接 → 接住且 why 带「截胡」', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(10, 0),               // T 散单（9/J 缺，组不进 5 连）
    c(8, 0), c(8, 1),       // 88 孤立对
    c(7, 0), c(7, 1), c(7, 2), c(7, 3), // 7777 炸
    c(13, 0), c(13, 1),     // K♠K♥ 对（仅两张，不成炸）
    c(14, 0), c(14, 2),     // A♠A♦ 对
    c(15, 0), c(15, 1),     // 2♠2♥（rank15 对）
    c2(4, 0), c2(4, 1),     // 44 对
    c2(13, 2),              // K♦ 散单（K 仍只是对）
    c2(5, 0), c2(5, 1),     // 55 对（整组用零拆；4 有但只成对不连炸）
  ];
  const last = { t: 'pair', rank: 6, cards: [c(6, 0), c(6, 1)] };
  const pick = ai.decide(baseCtx(hand, [hand.length, 12, 4, 14], { last, lastPlayer: 2 }));
  const why = (pick.why || []).join('；');
  assert(pick !== null && why.includes('截胡'), `应用孤立对子接住防截胡，实际 ${pick ? pick.t : 'pass'}｜${why}`);
});

/* ── ITEM-6：防截胡不越界——对家剩 ≤2 时仍必须让（喂头游让走） ── */
check('ITEM-6 对家剩2领牌 → 仍然让牌不接', () => {
  const ai = createAI(0, LV, 'hard');
  const hand = [
    c(10, 0), c(13, 0), c(13, 1), c(14, 0), c(14, 2),
    c(8, 0), c(8, 1), c(8, 2),
    c(6, 0), c(6, 1), c(6, 2), c(6, 3),
    c(7, 0), c(7, 1), c(7, 2), c(7, 3),
    c2(5, 0), c2(5, 1), c2(11, 0), c2(11, 1), c2(12, 0), c2(12, 1),
  ];
  const last = { t: 'single', rank: 9, cards: [c(9, 0)] };
  const pick = ai.decide(baseCtx(hand, [hand.length, 12, 2, 14], { last, lastPlayer: 2 }));
  assert(pick === null, `对家剩2领牌必须让，实际出了 ${pick ? pick.t : ''}`);
});

/* ── ITEM-7：源码锁定三处判据存在 ── */
check('ITEM-7 源码锁定：喂牌判据/便宜必治/防截胡三段齐全', async () => {
  const fs = await import('node:fs');
  const s = fs.readFileSync(new URL('../guandan-ai.js', import.meta.url), 'utf8');
  assert(s.includes('partnerMinFeed <= 2 && enemyMin > 2'), 'R1 喂头游领单判据缺失');
  assert(s.includes('cheapFollow6 ? -30 : PASS_SCORE'), 'R2 便宜必治判据缺失');
  assert(s.includes('防对手截胡'), '防截胡判据缺失');
});

let pass = 0;
for (const line of results) {
  console.log(line);
  if (line.startsWith('✅')) pass++;
}
console.log(`\nprobe-v147：${pass}/${results.length} 通过`);
if (pass !== results.length) process.exit(1);
