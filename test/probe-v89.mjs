/* probe-v89（2026-12-13，fix89 主动审计）
 * 本轮三条真 bug（都是"口径分裂"：同一件事两个模块用两套牌点序）：
 *  B1 comboText 顺牌显示：打6 的 23456 显示成"顺子 2→级牌"、打7 的 34567 显示成
 *     "顺子 3→级牌"——可规则口径（fix85）是级牌在顺牌里**下放**按自然点数。
 *  B2 领小单卡下家：条件裸用 rankVal（原始 rank）——级牌单张被当"≤9 的小单"重罚
 *     并写"下家一张就接走"（实际只有王能压）；自然 2 反而逃过罚（它才是最小单张）。
 *  B3 natural/小接口：级牌对子被当"现成小牌先走"（+16）和"给对家的小对子接口"。
 * 用法：node test/probe-v89.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import * as trk from '../coach/tracker.js';
import * as T from '../coach/tactics.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [],
    log: { partnerPlays: () => [] }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    counts: cnt, totalLeft: 60, ...o };
};
const factOf = (comboText, k) => {
  const x = (B.__dbg.last.scored || []).find(y => C.comboText(y.p, B.__dbg.last.lv ?? 0) === comboText);
  return x ? (x.facts || []).filter(f => f.k === k) : [];
};

/* ── B1 顺牌显示：级牌落在顺牌点数里必须写自然点数 ── */
check('B1-a 打6 的 23456 显示"顺子 2→6"（不是"2→级牌"）', () => {
  const s = C.comboText({ t: 'shunzi', high: 6 }, 6);
  if (s !== '顺子 2→6') throw new Error(`实际：${s}`);
});
check('B1-b 打7 的 34567 显示"顺子 3→7"', () => {
  const s = C.comboText({ t: 'shunzi', high: 7 }, 7);
  if (s !== '顺子 3→7') throw new Error(`实际：${s}`);
});
check('B1-c 打8 的钢板 7-8 / 连对 4→6 / 同花顺→7 全部按自然点数', () => {
  const a = C.comboText({ t: 'gangban', high: 8, len: 2 }, 8);
  const b = C.comboText({ t: 'liandui', high: 6, len: 3 }, 6);
  const c = C.comboText({ t: 'tonghua', high: 7 }, 7);
  if (a !== '钢板 7-8') throw new Error(`钢板：${a}`);
  if (b !== '连对 4→6(3连)') throw new Error(`连对：${b}`);
  if (c !== '同花顺→7') throw new Error(`同花顺：${c}`);
});
check('B1-d 对照：级牌在单/对/三/炸里仍显示"级牌"（不误伤）', () => {
  if (C.comboText({ t: 'pair', rank: 6 }, 6) !== '对级牌') throw new Error('对级牌被改坏');
  if (C.comboText({ t: 'triple', rank: 9 }, 9) !== '三个级牌') throw new Error('三个级牌被改坏');
  if (C.comboText({ t: 'bomb', len: 4, rank: 6 }, 6) !== '4张炸·级牌') throw new Error('级牌炸被改坏');
  if (C.comboText({ t: 'single', rank: 6 }, 6) !== '级牌') throw new Error('级牌单张被改坏');
});
check('B1-e 记牌器"同花顺威胁"与理牌"逢人配补同花顺"也不得显示级牌', () => {
  const t = { jokers: { big: 0, small: 0 }, saturnThreat: false,
    tonghuaThreat: { suit: 0, low: 3, high: 7, need: 1 },
    levelLeft: 6, wildOut: 0, bigs: [], dead: [], threats: [], bombs: [], seatEst: [] };
  const line = trk.trackerLines(t, 7).find(l => l.includes('同花顺威胁')) || '';
  if (/→级牌|级牌→/.test(line)) throw new Error(`记牌器把顺子范围写成级牌：${line}`);
  if (!/3→7/.test(line)) throw new Error(`范围没按自然点数：${line}`);
  const H = [mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 1), mk(13, 3), mk(14, 1), mk(9, 2)];
  const g = A.arrangeHand(H, 7);
  const th = (g.groups || g).find(x => (x.kind || x.k) === 'tonghua');
  if (!th) throw new Error('理牌没认出同花顺');
  const label = th.label || th.text || '';
  if (/级牌/.test(label)) throw new Error(`理牌写成级牌：${label}`);
});

/* ── B2 领小单卡下家：按比较序判"小" ── */
const H_LV6 = [mk(6, 0), mk(9, 0), mk(9, 1), mk(4, 2), mk(11, 3), mk(12, 0), mk(3, 1), mk(13, 2)];
check('B2-a 打6 领单张级牌6（下家剩2张）：不得罚"递牌"', () => {
  B.advise(ctx({ myHand: H_LV6, level: 6, counts: [8, 2, 9, 9], totalLeft: 28 }));
  const hit = (B.__dbg.last.scored || []).some(x => x.p.t === 'single'
    && C.rankOf(x.p.cards[0]) === 6 && (x.facts || []).some(f => f.k === 'leadSmallRisk'));
  if (hit) throw new Error('级牌单张仍被判"领小单递牌"（它只有王能压）');
});
const H_2 = [mk(15, 0), mk(9, 0), mk(9, 1), mk(4, 2), mk(11, 3), mk(12, 0), mk(3, 1), mk(13, 2)];
check('B2-b 打7 领单张自然2（下家剩2张）：必须罚"递牌"（2 是全场最小）', () => {
  B.advise(ctx({ myHand: H_2, level: 7, counts: [8, 2, 9, 9], totalLeft: 28 }));
  const x = (B.__dbg.last.scored || []).find(y => y.p.t === 'single' && C.rankOf(y.p.cards[0]) === 15);
  if (!x) throw new Error('scored 里没有单张2');
  if (!(x.facts || []).some(f => f.k === 'leadSmallRisk'))
    throw new Error(`单张2 没有 leadSmallRisk（facts=${JSON.stringify(x.facts)}）`);
});
check('B2-c 打2（级牌就是2）领单张级牌2：不罚', () => {
  B.advise(ctx({ myHand: H_2, level: 15, counts: [8, 2, 9, 9], totalLeft: 28 }));
  const hit = (B.__dbg.last.scored || []).some(x => x.p.t === 'single'
    && C.rankOf(x.p.cards[0]) === 15 && (x.facts || []).some(f => f.k === 'leadSmallRisk'));
  if (hit) throw new Error('打2 时级牌2 仍被判小单');
});

/* ── B3 natural / 小对子接口：级牌不是"现成小牌" ── */
const H_PAIR66 = [mk(6, 0), mk(6, 2), mk(9, 0), mk(4, 1), mk(11, 3), mk(13, 2), mk(3, 1), mk(14, 2)];
check('B3-a 打6 的一对级牌6：不得当成"现成小牌先走"(natural)', () => {
  B.advise(ctx({ myHand: H_PAIR66, level: 6, counts: [8, 9, 8, 9], totalLeft: 34 }));
  const x = (B.__dbg.last.scored || []).find(y => y.p.t === 'pair' && (y.p.rank === 6 || C.rankOf(y.p.cards[0]) === 6));
  if (!x) throw new Error('scored 里没有对级牌6');
  if ((x.facts || []).some(f => f.k === 'natural'))
    throw new Error('对级牌6 仍带 natural（它压 A，不是小牌）');
});
check('B3-b 对照：打7 的一对2（自然2）应当算 natural 小牌', () => {
  const H = [mk(15, 0), mk(15, 2), mk(9, 0), mk(4, 1), mk(11, 3), mk(13, 2), mk(3, 1), mk(14, 2)];
  B.advise(ctx({ myHand: H, level: 7, counts: [8, 9, 8, 9], totalLeft: 34 }));
  const x = (B.__dbg.last.scored || []).find(y => y.p.t === 'pair' && C.rankOf(y.p.cards[0]) === 15);
  if (!x) throw new Error('scored 里没有对2');
  if (!(x.facts || []).some(f => f.k === 'natural'))
    throw new Error(`对2 没有 natural（facts=${JSON.stringify(x.facts)}）`);
});
check('B3-c 打6 的配合文案不得把对级牌6 列成"小对子接口"', () => {
  const r = B.advise(ctx({ myHand: H_PAIR66, level: 6, counts: [8, 9, 8, 9], totalLeft: 34 }));
  const story = (r.story || []).join(' ');
  if (/小对子（[^）]*6/.test(story)) throw new Error(`把小对子接口写成级牌6：${story.slice(0, 200)}`);
});

/* ── B4 牌力：小孤张按比较序（级牌封顶、自然2 最小） ── */
check('B4 孤张级牌不算"小孤张"、孤张自然2 才算（牌力 loose/bigs 口径）', () => {
  const base = [mk(3, 0), mk(4, 1), mk(9, 2), mk(10, 3), mk(11, 0), mk(12, 1), mk(13, 2)];
  for (const lv of [6, 7]) {
    const a = T.handPower([...base, mk(lv, 3)], lv);
    const b = T.handPower([...base, mk(15, 3)], lv);
    if (a.loose !== 6) throw new Error(`打${lv} 孤张级牌 loose=${a.loose}（应 6，级牌不该算小孤张）`);
    if (b.loose !== 7) throw new Error(`打${lv} 孤张2 loose=${b.loose}（应 7，2 是最小孤张）`);
    if (!(a.bigs > b.bigs)) throw new Error(`打${lv} 级牌大牌分未高于2（${a.bigs} vs ${b.bigs}）`);
  }
});

console.log(`\nprobe-v89：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
