/* probe-v90（2026-12-13，fix90）
 * 本轮两条真 bug + 一条回归护栏：
 *  B1 顺牌级牌口径残留（与 fix85/fix89 同源）：`isPartnerHardPlay` 的顺子/连对/
 *     钢板分支还留着 `combo.high === level`——打7 的 34567（最小顺子）、打8 的
 *     45678、打7 的钢板 334455 全被当成"对家的硬牌/主攻路线"，AI 该压不压，
 *     解释还说"这是他的路线"。顺牌里级牌是下放的，压根不存在"级牌顺牌"。
 *  B2 劝"不要"的理由取自候选**最后一句 why**，而那一句可能是 G5 的加分理由
 *     （「这是唯一压得住的一手…不出就是白送牌权」）——推荐不要、理由却在劝你出。
 *     顺带把「压对家硬牌」这条硬规则从软账早退之后提到之前（硬规则先判）。
 *  B3 回归护栏：上面那条提前不能误伤"对手"领的牌（本轮第一版就被 v23/v53/v71
 *     等 10 个探针当场抓住：跟单A 手握双王竟然劝"不要"）。
 * 用法：node test/probe-v90.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as T from '../coach/tactics.js';
import * as E from '../coach/explain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [],
    log: { partnerPlays: () => [], partnerPassed: () => false }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    counts: cnt, totalLeft: cnt[1] + cnt[2] + cnt[3], ...o };
};

const RUN = (high, t = 'shunzi') => ({ t, high, len: t === 'shunzi' ? 5 : 3, cards: [] });

/* ── B1 顺牌硬牌口径：只看自然 high，级牌不下放就不该在某个点数上突起 ── */
check('B1-a 打7 的 34567（最小顺子）不算对家硬牌', () => {
  if (T.isPartnerHardPlay(RUN(7), 7)) throw new Error('high===级牌 被判硬牌');
});
check('B1-b 打8 的 钢板 45678、打7 的 连对 334455 也不算硬牌', () => {
  if (T.isPartnerHardPlay(RUN(8, 'gangban'), 8)) throw new Error('钢板 high===级牌 被判硬牌');
  if (T.isPartnerHardPlay(RUN(7, 'liandui'), 7)) throw new Error('连对 high===级牌 被判硬牌');
});
check('B1-c 对照：high≥13 的顺子/连对/钢板仍是硬牌，炸弹/同花顺照旧', () => {
  for (const t of ['shunzi', 'liandui', 'gangban']) {
    if (!T.isPartnerHardPlay(RUN(13, t), 7)) throw new Error(`${t} high=K 不算硬牌`);
    if (!T.isPartnerHardPlay(RUN(14, t), 7)) throw new Error(`${t} high=A 不算硬牌`);
  }
  if (!T.isPartnerHardPlay({ t: 'bomb', len: 4, rank: 5, cards: [] }, 7)) throw new Error('炸弹不算硬牌');
  if (!T.isPartnerHardPlay({ t: 'tonghua', high: 9, cards: [] }, 7)) throw new Error('同花顺不算硬牌');
});
check('B1-d 单调性 fuzz：13 个级牌档 × 3 种顺牌 × high 3~14，硬牌判定不得回撤', () => {
  const bad = [];
  for (let lv = 3; lv <= 15; lv++) {
    for (const t of ['shunzi', 'liandui', 'gangban']) {
      let seenTrue = false;
      for (let h = 3; h <= 14; h++) {
        const hard = T.isPartnerHardPlay(RUN(h, t), lv);
        if (seenTrue && !hard) bad.push(`打${lv} ${t} high=${h} 比 high=${h - 1} 更小却被判软`);
        seenTrue = seenTrue || hard;
      }
    }
  }
  if (bad.length) throw new Error(`${bad.length} 处回撤，例：${bad[0]}`);
});
check('B1-e 打2（级牌=2）时顺牌判定不因 level=15 误升档', () => {
  if (T.isPartnerHardPlay(RUN(13), 15) !== true) throw new Error('打2 的 K 头顺子不算硬牌');
  if (T.isPartnerHardPlay(RUN(6), 15) !== false) throw new Error('打2 的 23456 被判硬牌');
});

/* ── B1 行为面：对家领小顺子该压就压（手数 5→4）── */
const smallRun = { t: 'shunzi', high: 7, len: 5,
  cards: [mk(3, 0, 0), mk(4, 1, 0), mk(5, 2, 0), mk(6, 3, 0), mk(7, 0, 0)] };
const bigRun = { t: 'shunzi', high: 13, len: 5,
  cards: [mk(9, 0, 2), mk(10, 1, 2), mk(11, 2, 2), mk(12, 3, 2), mk(13, 0, 2)] };
const handBeatSmall = [mk(4, 0, 1), mk(5, 1, 1), mk(6, 2, 1), mk(7, 3, 1), mk(8, 0, 1),
  mk(3, 2, 1), mk(9, 1, 1), mk(12, 2, 1), mk(15, 3, 1)];
const handBeatBig = [mk(10, 0, 3), mk(11, 1, 3), mk(12, 2, 3), mk(13, 3, 3), mk(14, 0, 3),
  mk(3, 2, 3), mk(4, 1, 3), mk(15, 3, 3), mk(9, 2, 3)];

check('B2-a 打7 对家领 34567：能压且省手数，AI 应压（不再说"他的路线"）', () => {
  const r = B.advise(ctx({ myHand: handBeatSmall, level: 7, last: smallRun, lastPlayer: 2,
    counts: [9, 9, 9, 9] }));
  if (r.pass || !r.combo) throw new Error('劝了不要');
  if (C.comboText(r.combo, 7) !== '顺子 5→9') throw new Error(`实际出：${C.comboText(r.combo, 7)}`);
  const all = [...(r.reasons || [])].join(' ');
  if (/对家主动领出|他的路线/.test(all)) throw new Error(`理由仍称硬牌：${all}`);
});
check('B2-b 打7 对家领 K-Q-J-10-9（真大顺）：不要，且理由讲"他的路线"', () => {
  const r = B.advise(ctx({ myHand: handBeatBig, level: 7, last: bigRun, lastPlayer: 2,
    counts: [9, 9, 9, 9] }));
  if (!r.pass) throw new Error(`实际出：${C.comboText(r.combo, 7)}`);
  const all = (r.reasons || []).join(' ');
  if (!/他的路线|谁打谁收/.test(all)) throw new Error(`理由没说清：${all}`);
});
check('B3-a 劝不要的理由不得是加分理由（不出现"白送牌权/唯一压得住"）', () => {
  const r = B.advise(ctx({ myHand: handBeatBig, level: 7, last: bigRun, lastPlayer: 2,
    counts: [9, 9, 9, 9] }));
  if (!r.pass) throw new Error('本例应劝不要');
  const all = (r.reasons || []).join(' ');
  if (/白送牌权|唯一压得住/.test(all)) throw new Error(`理由自相矛盾：${all}`);
});
check('B3-b 回归护栏：对手领单A、我握双王 → 必须出大王（硬规则不得误伤对手）', () => {
  const last = { t: 'single', rank: 14, cards: [mk(14, 0, 5)] };
  const H = [mk(17, 5, 0), mk(18, 5, 0), mk(3, 0, 6), mk(4, 1, 6), mk(5, 2, 6), mk(6, 3, 6)];
  const r = B.advise(ctx({ myHand: H, level: 9, last, lastPlayer: 1, counts: [6, 6, 9, 9] }));
  if (r.pass || !r.combo) throw new Error('劝了不要');
  if (C.comboText(r.combo, 9) !== '大王') throw new Error(`实际出：${C.comboText(r.combo, 9)}`);
});

/* ── B4 技巧页引用：拆对的风险归属只看比较序 ── */
check('B4-a 技巧页：K/A 对→break-ak-defense；对2/对级牌→break-for-effect', () => {
  const sel = E.__test.TIP_REF.pairBreakRisky;
  const got = (f) => sel({ k: 'pairBreakRisky', n: 2, trio: false, ...f });
  if (got({ rank: 13, ord: 13 }) !== 'break-ak-defense') throw new Error(`对K 引用了 ${got({ rank: 13, ord: 13 })}`);
  if (got({ rank: 14, ord: 14 }) !== 'break-ak-defense') throw new Error(`对A 引用了 ${got({ rank: 14, ord: 14 })}`);
  if (got({ rank: 15, ord: 2 }) !== 'break-for-effect') throw new Error(`对2 引用了 ${got({ rank: 15, ord: 2 })}`);
  if (got({ rank: 6, ord: 16 }) !== 'break-for-effect') throw new Error(`对级牌6 引用了 ${got({ rank: 6, ord: 16 })}`);
  if (got({ rank: 13 }) !== 'break-ak-defense') throw new Error('旧 fact（无 ord）兜底坏了');
});
check('B4-b brain 的 pairBreakRisky fact 必须带比较序 ord（不只 rank）', () => {
  const last = { t: 'single', rank: 9, cards: [mk(9, 1, 5)] };
  const H = [mk(13, 0, 0), mk(13, 2, 0), mk(3, 1, 6), mk(4, 2, 6)];
  B.advise(ctx({ myHand: H, level: 6, last, lastPlayer: 1, counts: [4, 4, 4, 4] }));
  const fs = (B.__dbg.last.scored || []).flatMap((x) => (x.facts || []).filter((f) => f.k === 'pairBreakRisky'));
  if (!fs.length) throw new Error('本例应产出 pairBreakRisky fact');
  if (fs.some((f) => typeof f.ord !== 'number')) throw new Error(`fact 缺 ord：${JSON.stringify(fs[0])}`);
  if (!fs.some((f) => f.rank === 13 && f.ord === 13)) throw new Error(`对K 的 ord 不是 13：${JSON.stringify(fs[0])}`);
});

console.log(`\nprobe-v90：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
