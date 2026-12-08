/* test-v16.mjs —— v0.16 验收：本轮 9 条用户反馈的回归锁
 * ① 三个A压三个J（跟牌候选强制入池 + 天然牌优先枚举）
 * ② 同花顺反制 5张炸（炸弹纪律反制豁免）
 * ③ 跟单张不推小王（天然单张候选不再被癞子污染）
 * ④ 222+7 残局先出三个2（多张优先）
 * ⑤ 223344 打2 合法（级牌可进连对，只禁王）
 * ⑥ 23456 顺子合法与大小关系
 * ⑦ "外面压不住"不再用于炸弹；记牌推理链（王/级牌剩几张）
 * ⑧ 口诀引用进提示文案
 */
import { mkCard, rankOf, comboText, enumerateCombos, canBeat, legalPlays } from '../guandan-core.js';
import { advise } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';
import { groupIsLegal, arrangeHand as arrangeHandV16 } from '../coach/arrange.js';
import { explainDecision, headlineOf } from '../coach/explain.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r) console.log('✅', name, '→', r); else console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || '断言失败'); };
const mk = (r, s, d = 0) => mkCard(r, s, d);
const J = (big, d = 0) => mkCard(99, big ? 5 : 4, d);   // 王（rankOf 无关，suitOf 4/5 识别）

const ctxOf = (hand, last, lastPlayer, lv = 3) => ({
  myHand: hand, mySeat: 0, last, lastPlayer,
  partnerSeat: 2, counts: [hand.length, 12, 18, 13], totalLeft: 27,
  log: createMatchLog(0, lv), mem: createMemory(lv, 0, hand), seen: [], level: lv, passes: [],
});

/* ── ① 三个A压三个J ── */
t('① 桌上三个J、手握 AAA+QQ+四大王 → 建议出三个A（不是劝过）', () => {
  const hand = [J(0, 0), J(0, 1), J(1, 0), J(1, 1), mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(3, 1), mk(14, 0), mk(14, 1), mk(14, 2), mk(12, 0), mk(12, 1)];
  const r = advise(ctxOf(hand, { t: 'triple', rank: 11, cards: [mk(11, 0), mk(11, 1), mk(11, 2)] }, 1));
  assert(!r.pass, '又劝过了: ' + r.text);
  assert(r.combo && r.combo.t === 'triple' && r.combo.rank === 14, '建议是 ' + (r.combo ? comboText(r.combo, 3) : 'null'));
});
t('①b 枚举天然优先：手上有癞子时 triple A 不掺癞子', () => {
  const hand = [mk(3, 1), mk(14, 0), mk(14, 1), mk(14, 2), mk(5, 0)];
  const cs = enumerateCombos(hand, 'triple', 3).filter(c => c.rank === 14);
  assert(cs.length, '没有三个A候选');
  const natural = cs.find(c => c.cards.every(x => !isWildish(x, 3)));
  assert(natural, '三个A候选全是掺癞子的: ' + JSON.stringify(cs.map(c => c.cards.map(rankOf))));
  function isWildish(c, lv) { return mkCardRank(c) === lv && suitOf_(c) === 1; }
  function mkCardRank(c) { return rankOf(c); }
  function suitOf_(c) { return Math.floor((c % 108) / 15); }
});

/* ── ② 同花顺反制 5张炸 ── */
t('② 桌上 5张炸8、手握天然同花顺 ♠9-K → 建议出同花顺（不再"只有炸弹压得住"）', () => {
  const hand = [mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(3, 0, 1), mk(5, 0), mk(5, 1), mk(5, 2), mk(9, 1), mk(12, 1)];
  const r = advise(ctxOf(hand, { t: 'bomb', len: 5, rank: 8, cards: [mk(8, 0), mk(8, 1), mk(8, 2), mk(8, 3), mk(8, 0, 1)] }, 1));
  assert(!r.pass, '又劝过了: ' + r.text);
  assert(r.combo && r.combo.t === 'tonghua', '建议是 ' + (r.combo ? comboText(r.combo, 3) : 'null'));
});

/* ── ③ 跟单张不推小王 ── */
t('③ 桌上单张4、手握一堆单张+小王 → 建议小单张（绝不出小王）', () => {
  const hand = [mk(6, 0), mk(8, 0), mk(9, 0), mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0), J(0), mk(5, 0), mk(7, 0), mk(9, 2), mk(10, 1), mk(6, 2)];
  const r = advise(ctxOf(hand, { t: 'single', rank: 4, cards: [mk(4, 0)] }, 3));
  assert(!r.pass && r.combo, '劝过了: ' + r.text);
  assert(!(r.combo.t === 'single' && r.combo.rank >= 17), '居然建议出王: ' + comboText(r.combo, 3));
  assert(r.combo.t === 'single' && r.combo.rank <= 9, '单张太大: ' + comboText(r.combo, 3));
});

/* ── ④ 222+7 先出三个2 ── */
t('④ 自由领出 222+7（打8）→ 建议出三个2（不再先清单张7）', () => {
  const lv = 8;
  const hand = [mk(15, 0), mk(15, 1), mk(15, 2), mk(7, 0)];
  const r = advise(ctxOf(hand, null, null, lv));
  assert(r.combo && r.combo.t === 'triple' && r.combo.rank === 15, '建议是 ' + (r.combo ? comboText(r.combo, lv) : 'null'));
});

/* ── ⑤ 223344 打2 合法 ── */
t('⑤ 打2：223344 是合法连对（级牌可进连对，官方只禁王）', () => {
  const cards = [mk(15, 0), mk(15, 1), mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 2)];
  assert(groupIsLegal(cards, 'liandui', 2), 'groupIsLegal 拒绝了 223344');
  const cs = enumerateCombos(cards, 'liandui', 2);
  assert(cs.some(c => c.high === 4), '枚举里没有 223344');
});
t('⑤b 大小关系：223344 > AA2233，且 AA2233 仍是最小连对', () => {
  const aa = { t: 'liandui', high: 3, len: 3, lowAce: true };
  const two = { t: 'liandui', high: 4, len: 3 };
  const mid = { t: 'liandui', high: 5, len: 3 };   // 334455
  assert(canBeat(two, aa, 2), '223344 应压 AA2233');
  assert(!canBeat(aa, two, 2), 'AA2233 不应压 223344');
  assert(canBeat(mid, two, 2) && !canBeat(two, mid, 2), '334455 与 223344 的大小关系错');
});
t('⑤c comboText：顺子 2→6 / 连对 2→4 / 钢板 2-3 显示正确', () => {
  assert(comboText({ t: 'shunzi', high: 6 }, 9) === '顺子 2→6', comboText({ t: 'shunzi', high: 6 }, 9));
  assert(comboText({ t: 'liandui', high: 4, len: 3 }, 2) === '连对 2→4(3连)', comboText({ t: 'liandui', high: 4, len: 3 }, 2));
  assert(comboText({ t: 'gangban', high: 3, len: 2 }, 2) === '钢板 2-3', comboText({ t: 'gangban', high: 3, len: 2 }, 2));
});

/* ── ⑥ 23456 顺子 ── */
t('⑥ 打9：23456 是合法顺子，A2345 < 23456 < 34567', () => {
  const cards = [mk(15, 0), mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0)];
  assert(groupIsLegal(cards, 'shunzi', 9), 'groupIsLegal 拒绝了 23456');
  const low = { t: 'shunzi', high: 5, lowAce: true }, mid = { t: 'shunzi', high: 6 }, high = { t: 'shunzi', high: 7 };
  assert(canBeat(mid, low, 9) && !canBeat(low, mid, 9), '23456 vs A2345 大小错');
  assert(canBeat(high, mid, 9) && !canBeat(mid, high, 9), '34567 vs 23456 大小错');
});

/* ── ⑦ 解释层：外面压不住 + 记牌推理链 ── */
t('⑦ 炸弹建议的 headline 不再说"外面压不住"', () => {
  const h = headlineOf({ lv: 3, mode: 'play', chosen: { t: 'bomb', len: 4, rank: 5 }, facts: [{ k: 'down', before: 5, after: 4 }], beaterCount: 0 });
  assert(!h.includes('外面压不住'), h);
  assert(h.includes('先抢一手牌权'), h);
});
/* 2026-11-17 更新口径：只有打分时真的记了 safe 事实（跟牌单张/对子）才允许
 * 说"外面接不住"——自由出牌/没算过的断言是拍脑袋（用户实测抓到）。 */
t('⑦b beaterCount=0 但没有 safe 事实 → 不说"外面接不住"', () => {
  const h = headlineOf({ lv: 3, mode: 'play', chosen: { t: 'pair', rank: 8 }, facts: [], beaterCount: 0, free: false });
  assert(!h.includes('外面接不住'), h);
  const h2 = headlineOf({ lv: 3, mode: 'play', chosen: { t: 'pair', rank: 8 }, facts: [{ k: 'safe', n: 0 }], beaterCount: 0, free: false });
  assert(h2.includes('从已出的牌看'), h2);
});
t('⑦c 记牌推理链：提示里有"王外面还剩 N 张 / 王已经出完"和级牌说明', () => {
  const ex = explainDecision({
    lv: 3, mode: 'play', free: false, myLeft: 9, handsBefore: 4, handsAfter: 3,
    roleMine: 'lead', power: 70, opps: [{ seat: 1, left: 10 }, { seat: 2, left: 9 }, { seat: 3, left: 12 }],
    partnerLeft: 9, chosen: { t: 'pair', rank: 8 }, facts: [{ k: 'down', before: 4, after: 3 }],
    beaterCount: 0, deadText: '', bombsLeft: 1, jokersOut: 2, levelOut: 4,
  });
  const all = ex.lines.join(' ');
  assert(all.includes('王外面还剩 2 张'), all);
  /* 2026-11-17：删掉冗余的"（级牌比 A/K 都大，只有王压它）"括号——用户反馈太多余 */
  assert(all.includes('级牌外面还剩 4 张'), all);
  assert(!all.includes('只有王压它'), all);
});

/* ── ⑧ 口诀引用 ── */
t('⑧ 清散张文案引用口诀"两个小单张，不打不健康"', () => {
  const ex = explainDecision({
    lv: 3, mode: 'play', free: true, myLeft: 27, handsBefore: 10, handsAfter: 10,
    roleMine: 'lead', power: 50, opps: [{ seat: 1, left: 27 }, { seat: 2, left: 27 }, { seat: 3, left: 27 }],
    partnerLeft: 27, chosen: { t: 'single', rank: 6 }, facts: [{ k: 'clearLoose', n: 1, all: true }, { k: 'probe', rank: 6 }],
    beaterCount: 1, deadText: '', bombsLeft: 0,
  });
  const all = ex.lines.join(' ');
  assert(all.includes('两个小单张，不打不健康'), all);
});
t('⑧b 开炸文案引用口诀（fix57-N：bombNow 按剩牌数动态映射技巧页）', () => {
  const base = {
    lv: 3, mode: 'play', free: false, myLeft: 12, handsBefore: 5, handsAfter: 4,
    roleMine: 'lead', power: 80, partnerLeft: 12,
    chosen: { t: 'bomb', len: 4, rank: 9 }, beaterCount: 0, deadText: '', bombsLeft: 0,
  };
  /* 对手剩 3 张 → 《对手剩1/2/3张的死规矩》（TIP_REF.bombNow: n<=3） */
  const ex3 = explainDecision({ ...base,
    opps: [{ seat: 1, left: 3 }, { seat: 2, left: 12 }, { seat: 3, left: 14 }],
    facts: [{ k: 'bombNow', seat: 1, n: 3 }] });
  assert(ex3.lines.join(' ').includes('对手剩1/2/3张的死规矩'), ex3.lines.join(' '));
  /* 对手剩 5/6 张 → 《四不炸，五要管，六必治》 */
  const ex5 = explainDecision({ ...base,
    opps: [{ seat: 1, left: 5 }, { seat: 2, left: 12 }, { seat: 3, left: 14 }],
    facts: [{ k: 'bombNow', seat: 1, n: 5 }] });
  assert(ex5.lines.join(' ').includes('四不炸，五要管，六必治'), ex5.lines.join(' '));
});

t('⑨ 理牌摆放：2 不是级牌时按官方序排最后（不插在 A 前面）', () => {
  const mk = (r, s) => mkCard(r, s, 0);
  const LV = 13;                                          // 打K：2 不是级牌
  const hand = [mk(12, 0), mk(12, 1), mk(10, 0), mk(10, 1), mk(15, 1), mk(6, 0), mk(4, 1)];
  const g = arrangeHandV16(hand, LV).groups;
  const singles = g.filter(x => x.kind === 'single').map(x => rankOf(x.cards[0]));
  assert(singles[singles.length - 1] === 15, '单张 2 应排最后，实际: ' + singles.join(','));
  assert(singles.indexOf(15) > singles.indexOf(4), '2 不能排在 4 前面');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
