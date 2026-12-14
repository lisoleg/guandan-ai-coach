/* probe-v94（2026-12-14，fix94："把各种掼蛋技巧实现彻底到位"第二轮）
 *
 * 这一轮先证伪、再动手（上一轮的教训：审计器与探针都会错）：
 *  · 送牌表我一开始判"提示只做 1/2、AI 做了 3/4/5"——探针差分打出 +40 而不是
 *    +22，说明 tactics.endgameAdjust 里早就有整套 1~5 档（+18）和 6~10 惯用型（+8），
 *    提示与 AI 共用同一张 PARTNER_TABLE。**我差一点又写一遍，造成重复加分。**
 *    所以 S1~S3 改成"已实现"的回归锁：差分必须正好等于表里那一档的分值。
 *  · 双贡局首攻出单张：全项目（提示 + 对手 AI）都没有进贡状态，这条技巧只能被
 *    "开局领最小牌探路"冒名引用——这才是真缺口。
 *  · 决策证书：11 处裸 s±= 不记账（注释却写"每一笔加减都记进 parts"）。
 *
 *  S1 对家剩 3 张：领三张 +18（tactics.PARTNER_TABLE，提示与 AI 同表）
 *  S2 对家剩 5 张：领三带二 +18
 *  S3 对家剩 4 张：顺子/小单 +18；6~10 张送惯用型 +8
 *  S4 双贡局首攻：单张带 doubleTributeLead
 *  S5 双贡局首攻出王：单独一层反例（−30），文案讲"王是最大控制张"
 *  S6 对照：无进贡/单贡局 → 不产生 doubleTributeLead（只认双贡）
 *  S7 记账完备性：所有候选 restScore 恒为 0（"每一笔都记账"变成不变量）
 *  S8 引用方向：leadSmallest 不再冒充《双贡局首攻出单张》
 *  S9 技巧页：送牌表数字 = PARTNER_TABLE 档位；单贡不出 2 显式标经验
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { PARTNER_TABLE } from '../coach/tactics.js';
import { TIP_REF } from '../coach/explain.js';
import { TIPS, tipEngine } from '../coach/tips.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [], tributeCount: 0,
    log: { partnerPlays: () => [], partnerPassed: () => false }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    counts: cnt, totalLeft: cnt[0] + cnt[1] + cnt[2] + cnt[3], ...o };
};
const scored = () => B.__dbg.last.scored || [];
const find = (sc, pred) => {
  const hit = sc.filter(x => pred(x.p));
  if (!hit.length) throw new Error('找不到候选');
  return hit[0];
};
const scoreOf = (o, pred) => {
  B.advise(ctx(o));
  return find(scored(), pred).s;
};
const hasFact = (x, k) => (x.facts || []).some(f => f.k === k);

/* 6 张：三个 8 + 小单 3 + 对 4 —— 候选只有 7 个，三张/三带二都进得去精算池
 * （引擎只精算 top 8，候选一多三张就会被挤出池子，断言会假失败） */
const HA = [mk(8, 0), mk(8, 1), mk(8, 2), mk(3, 0), mk(4, 0), mk(4, 1)];
/* 6 张：顺子 9-K + 小单 3 */
const HB = [mk(9, 0), mk(10, 1), mk(11, 2), mk(12, 3), mk(13, 0), mk(3, 1)];
const base = (hand, pn, extra = {}) => ({
  myHand: hand, last: null, lastPlayer: 0, level: 5,
  counts: [hand.length, 20, pn, 18], totalLeft: 108, ...extra,
});

check('S1 对家剩 3 张：领三张 +18（同一候选在 4 张档没有这笔；多一分就是重复实现）', () => {
  const pred = p => p.t === 'triple' && C.rankOf(p.cards[0]) === 8;
  const a = scoreOf(base(HA, 3), pred);
  const b = scoreOf(base(HA, 4), pred);
  if (Math.abs((a - b) - 18) > 1e-6) throw new Error(`差分 ${(a - b).toFixed(2)}，应为 18（>18 说明又写了一遍送牌表）`);
});

check('S2 对家剩 5 张：领三带二 +18（4 张档不加）', () => {
  const pred = p => p.t === 'trio2' && p.trio === 8;
  const a = scoreOf(base(HA, 5), pred);
  const b = scoreOf(base(HA, 4), pred);
  if (Math.abs((a - b) - 18) > 1e-6) throw new Error(`差分 ${(a - b).toFixed(2)}，应为 18`);
});

check('S3 对家剩 4 张：顺子/小单各 +18；剩 7 张时送他惯用型 +8', () => {
  const shun = p => p.t === 'shunzi';
  const one = p => p.t === 'single' && C.rankOf(p.cards[0]) === 3;
  const d1 = scoreOf(base(HB, 4), shun) - scoreOf(base(HB, 5), shun);
  const d2 = scoreOf(base(HB, 4), one) - scoreOf(base(HB, 5), one);
  if (Math.abs(d1 - 18) > 1e-6) throw new Error(`顺子差分 ${d1.toFixed(2)}，应为 18`);
  if (Math.abs(d2 - 18) > 1e-6) throw new Error(`小单差分 ${d2.toFixed(2)}，应为 18`);
  /* 6~10 张：没有"一手接完"的同型，只有"他惯用的型"这一档（+8） */
  const trip = p => p.t === 'triple' && C.rankOf(p.cards[0]) === 8;
  const pairLog = { partnerPlays: () => [{ voluntary: true, combo: { t: 'pair' } }, { voluntary: true, combo: { t: 'pair' } }] };
  const tripLog = { partnerPlays: () => [{ voluntary: true, combo: { t: 'triple' } }, { voluntary: true, combo: { t: 'triple' } }] };
  const withPair = scoreOf(base(HA, 7, { log: pairLog }), trip);
  const withTrip = scoreOf(base(HA, 7, { log: tripLog }), trip);
  if (Math.abs((withTrip - withPair) - 8) > 1e-6)
    throw new Error(`惯用型差分 ${(withTrip - withPair).toFixed(2)}，应为 8`);
});

check('S4 双贡局首攻：单张候选带 doubleTributeLead', () => {
  B.advise(ctx(base(HA, 12, { tributeCount: 2 })));   // totalLeft 108 → 首攻
  const s3 = find(scored(), p => p.t === 'single' && C.rankOf(p.cards[0]) === 3);
  if (!hasFact(s3, 'doubleTributeLead')) throw new Error('单3 缺 doubleTributeLead');
});

check('S5 双贡局首攻出王：单独一层 −30，且讲"王是最大控制张"', () => {
  const HAND = [...HA.slice(0, 10), mk(16, 5)];     // 加一张大王（suit 5）
  const pred = p => p.t === 'single' && p.cards.some(c => C.isJoker(c));
  const a = scoreOf(base(HAND, 12, { tributeCount: 2 }), pred);   // 双贡
  const b = scoreOf(base(HAND, 12, { tributeCount: 0 }), pred);   // 无贡
  if (Math.abs((b - a) - 30) > 1e-6) throw new Error(`差 ${(b - a).toFixed(2)}，应罚 30`);
  B.advise(ctx(base(HAND, 12, { tributeCount: 2 })));
  const hit = find(scored(), pred);
  if (!hasFact(hit, 'doubleTributeNoJoker')) throw new Error('缺 doubleTributeNoJoker');
});

check('S6 对照：无进贡 / 单贡局都不产生 doubleTributeLead（只认双贡）', () => {
  for (const n of [0, 1]) {
    B.advise(ctx(base(HA, 12, { tributeCount: n })));
    const bad = scored().filter(x => hasFact(x, 'doubleTributeLead'));
    if (bad.length) throw new Error(`tributeCount=${n} 也罚了 ${bad.length} 个候选`);
  }
});

check('S7 记账完备性：所有候选 restScore 恒为 0（不再有裸 s±=）', () => {
  /* 随机 12 手 × 3 种桌面，逐候选核 restScore —— 这条把"每一笔加减都记账"
   * 从注释里的承诺，变成会失败的断言。 */
  let n = 0;
  for (let g = 0; g < 12; g++) {
    const deck = C.makeDeck();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = (i * 7919 + g * 104729) % (i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const hand = deck.slice(0, 13);
    for (const last of [null, { t: 'single', rank: 6, cards: [mk(6, 0)] }]) {
      try { B.advise(ctx({ myHand: hand, last, lastPlayer: last ? 1 : null, level: 5, counts: [13, 16, 15, 14], totalLeft: 58 })); } catch { continue; }
      for (const x of scored()) {
        const rs = x.restScore ?? 0;
        if (Math.abs(rs) > 1e-9) { n++; if (n < 3) console.log(`     残差 ${rs}（${x.p.t} ${x.parts.map(p => p.k + ':' + p.d).join(' ')}）`); }
      }
    }
  }
  if (n) throw new Error(`${n} 个候选的账对不上总分`);
});

check('S8 引用方向：leadSmallest 不再冒充《双贡局首攻出单张》', () => {
  if (TIP_REF.leadSmallest === 'double-tribute-single')
    throw new Error('leadSmallest 仍挂在双贡技巧上（假引用没撤）');
  if (TIP_REF.doubleTributeLead !== 'double-tribute-single')
    throw new Error(`doubleTributeLead → ${TIP_REF.doubleTributeLead}`);
  if (TIP_REF.doubleTributeNoJoker !== 'double-tribute-single')
    throw new Error(`doubleTributeNoJoker → ${TIP_REF.doubleTributeNoJoker}`);
});

check('S9 技巧页：送牌表档位 = PARTNER_TABLE；单贡不出 2 显式标经验', () => {
  const tip = TIPS.find(t => t.id === 'endgame-feed-table');
  if (!tip) throw new Error('找不到 endgame-feed-table');
  const want = Object.keys(PARTNER_TABLE).map(Number).sort((a, b) => a - b);
  const said = [1, 2, 3, 4, 5].filter(n => tip.text.includes(`剩 ${n} `) || tip.text.includes(`剩 ${n}送`));
  const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (!eq(want, [1, 2, 3, 4, 5])) throw new Error(`PARTNER_TABLE 档位变成 ${want}`);
  if (!eq(said, want)) throw new Error(`技巧页写了 ${said}，表里是 ${want}`);
  if (tipEngine('tribute-no-2') !== 'advice') throw new Error('tribute-no-2 应标 advice');
  if (tipEngine('double-tribute-single') !== 'rule') throw new Error('double-tribute-single 应是 rule');
});

console.log(`\nprobe-v94：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
