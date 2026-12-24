/* probe-v113（2026-12-24，九张截图反馈 + 防复发机制）
 * 图1：不把 2222 级牌炸拆成三带二（bigTrio2Clear 收紧 + levelTrio2Waste）
 * 图2：跟小单不急着烧王（jokerTooEarly）
 * 图3：整手全炸先开炸拿头游（allHardHand 放行 must / hardLeadEarly / bigBombEarly）
 * 图4：最佳组牌保留现成对9（arrangeHand 三路优选放宽 + 逢人配不偷现成对）
 * 图5：不拆同花顺去跟三带二
 * 图6：座位AI对家出小单顺手走小散单（guandan-ai.js bestFollow）
 * 图7：按底部组牌实体牌出顺子用 ♥7（freeVariant/isWholeGroup + G9）
 * 图8：不把配补炸铸成三带二（wildRepurpose）
 * 图9：刷新后可回放（index.html openReplay 存档兜底）+ 花色映射 + 出牌区透明
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import { createAI } from '../guandan-ai.js';
import { createMemory } from '../guandan-partner.js';
import { readFileSync } from 'fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log('  ✅', name); }
  catch (e) { fail++; console.log('  ❌', name, '——', e.message); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const advise = (o) => {
  const { hand, counts, last = null, lastPlayer = -1, mySeat = 0, partnerSeat = 2, passes = [] } = o;
  const mem = createMemory(LV, mySeat, hand);
  return B.advise({ myHand: hand, mySeat, last, lastPlayer, partnerSeat,
    counts, totalLeft: counts.reduce((a, b) => a + b, 0),
    log: noLog, mem, seen: new Array(216).fill(0), level: LV, passes });
};
const J4 = [mk(11, 1), mk(11, 2), mk(11, 0), mk(11, 3)];
const E4 = [mk(8, 0), mk(8, 2), mk(8, 1), mk(8, 3)];
const S4 = [mk(6, 0), mk(6, 2), mk(6, 1), mk(6, 3)];
const T4 = [mk(15, 0), mk(15, 2), mk(15, 3), mk(15, 1)];

console.log('图1：2222 级牌炸不许拆成三带二');
const hand1 = [...J4, ...E4, ...S4, ...T4, mk(9, 0), mk(9, 2), mk(12, 0), mk(15, 4)];
{
  const r = advise({ hand: hand1, counts: [20, 21, 21, 21] });
  const sc = B.__dbg.last?.scored || [];
  const lvTrio2Pair9 = sc.filter(x => x.p.t === 'trio2' && x.p.trio === LV && x.p.pair === 9);
  check('ITEM-I1a 拆 2222 凑三个级牌带对9 被剪枝', () => {
    if (!lvTrio2Pair9.length) throw new Error('未生成级牌三带对9候选');
    if (lvTrio2Pair9.some(x => x.keep)) throw new Error('仍有可出的三个级牌带对9');
  });
  check('ITEM-I1b 不把 2222 当三带二推荐，且 6666 炸完整保留', () => {
    if (r.combo?.t === 'trio2' && r.combo.trio === LV) throw new Error(`推荐了 ${C.comboText(r.combo, LV)}`);
    const g = A.arrangeHand(hand1, LV).groups;
    if (!g.some(x => x.kind === 'bomb' && x.cards.length === 4 && x.cards.every(c => C.rankOf(c) === 6))) {
      throw new Error('6666 炸不在最佳组牌里');
    }
  });
}

console.log('图2：跟小单该出 K 再用王收，不急着拿牌权');
const hand2 = [...J4, ...E4, ...T4, mk(13, 0), mk(15, 4)];
{
  const r = advise({ hand: hand2, counts: [14, 16, 5, 7],
    last: { t: 'single', rank: 7, cards: [mk(7, 2)] }, lastPlayer: 3 });
  check('ITEM-I2 跟单7 出 K、不烧小王', () => {
    if (!r.combo || r.combo.t !== 'single' || C.rankOf(r.combo.cards[0]) !== 13) {
      throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    }
  });
  const joker = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && x.p.cards.some(C.isJoker));
  check('ITEM-I2b 小王候选有 jokerTooEarly 账', () => {
    if (!joker || !(joker.facts || []).some(f => f.k === 'jokerTooEarly')) throw new Error('缺 jokerTooEarly 事实');
  });
}

console.log('图3：整手都是炸弹先出炸拿头游');
const hand3 = [...J4, ...E4, ...T4];
{
  const r = advise({ hand: hand3, counts: [12, 15, 5, 7] });
  check('ITEM-I3 全炸手牌领出整炸而非拆成三带二', () => {
    if (!r.combo || r.combo.t !== 'bomb') throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    const us = (B.__dbg.last?.usable || []).length;
    if (!us) throw new Error('usable 为空（靠兜底乱选）');
  });
}

console.log('图4：最佳组牌保留三张 9 中两张现成对9（另一张在同花顺里）');
const hand4 = [
  mk(8,1), mk(9,1), mk(10,1), mk(11,1), mk(12,1), mk(13,1),
  mk(13,3), mk(13,3,1), mk(12,3), mk(12,3,1), mk(11,2), mk(11,2,1),
  mk(9,3), mk(9,2), mk(10,3), mk(15,0), mk(15,2), mk(15,3), mk(15,1),
  mk(3,0), mk(4,2), mk(5,1), mk(6,0), mk(7,1), mk(7,2), mk(3,3), mk(15,4),
];
{
  const g = A.arrangeHand(hand4, LV).groups;
  const pair9 = g.find(x => x.kind === 'pair' && x.cards.every(c => C.rankOf(c) === 9));
  check('ITEM-I4a 最佳组牌保留对9，且 9♥ 仍在同花顺', () => {
    if (!pair9) throw new Error(`组牌里没有对9：${g.map(x => x.label).join('、')}`);
    if (!g.some(x => x.kind === 'tonghua' && x.cards.some(c => c === mk(9, 1)))) throw new Error('9♥ 不在同花顺里');
  });
  const r = advise({ hand: hand4, counts: [27, 27, 25, 25],
    last: { t: 'pair', rank: 3, cards: [mk(3, 1), mk(3, 2)] }, lastPlayer: 3 });
  check('ITEM-I4b 跟对3 出对9（不拆对9/同花顺）', () => {
    if (!r.combo || r.combo.t !== 'pair' || C.rankOf(r.combo.cards[0]) !== 9) {
      throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    }
  });
}

console.log('图5：三带二不拆同花顺');
const hand5 = [
  mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1),
  mk(13, 3), mk(13, 3, 1), mk(15, 1), mk(3, 0), mk(4, 2), mk(5, 1), mk(6, 0), mk(7, 1),
  mk(12, 3), mk(12, 3, 1), mk(11, 1, 1), mk(11, 2),
  mk(10, 3), mk(7, 2), mk(5, 3), mk(15, 4),
];
{
  const r = advise({ hand: hand5, counts: [22, 19, 11, 17], lastPlayer: 1,
    last: { t: 'trio2', trio: 10, rank: 10, pair: 7, cards: [mk(10, 0), mk(10, 0, 1), mk(10, 2), mk(7, 0), mk(7, 3)] },
    passes: [{ seat: 2, t: 'trio2', trio: 10, rank: 10 }, { seat: 3, t: 'trio2', trio: 10, rank: 10 }] });
  check('ITEM-I5 过牌而不是拆同花顺', () => {
    if (r.combo) throw new Error(`出了 ${C.comboText(r.combo, LV)}`);
  });
}

console.log('图6：座位AI 对家出小单顺手走小散单 8');
{
  const handL = [
    mk(4,0), mk(4,3), mk(4,1), mk(4,2), mk(14,0), mk(14,1), mk(15,0), mk(15,3),
    mk(3,1), mk(3,2), mk(3,3), mk(6,0), mk(6,3), mk(6,2), mk(10,0), mk(10,1), mk(8,0),
  ];
  const ai = createAI(3, LV, 'master');
  const r = ai.decide({ hand: handL, last: { t: 'single', rank: 4, cards: [mk(4, 3, 1)] }, lastPlayer: 1,
    counts: [22, 18, 11, 17], totalLeft: 68, history: [], passes: [], lastWon: null });
  check('ITEM-I6 左手AI 跟对家单4 出 8（不拆结构的小散单）', () => {
    if (!r || r.t !== 'single' || C.rankOf(r.cards[0]) !== 8) {
      throw new Error(`出了 ${r ? C.comboText(r, LV) : 'PASS'}`);
    }
  });
}

console.log('图7：按底部组牌实体牌走顺子（♥7 而非 ♦7 / 逢人配偷换）');
const hand7 = [
  mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(13, 1),
  mk(13, 3), mk(13, 3, 1), mk(15, 1), mk(3, 0), mk(4, 2), mk(5, 1), mk(6, 0), mk(7, 1),
  mk(10, 3), mk(7, 2),
];
{
  const r = advise({ hand: hand7, counts: [16, 8, 11, 17] });
  check('ITEM-I7 顺子 4→8 且用 ♥7（与底部组牌实体牌一致）', () => {
    if (!r.combo || r.combo.t !== 'shunzi' || r.combo.high !== 8) throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    if (!r.combo.cards.includes(mk(7, 1)) || r.combo.cards.some(c => c === mk(7, 2))) throw new Error('没用 ♥7 或用了 ♦7');
    if (!r.combo.cards.every(c => c !== mk(15, 1))) throw new Error('用了逢人配偷换');
  });
}

console.log('图8：不把配补 K 炸铸成三个K带对7');
const hand8 = [
  mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1),
  mk(13, 0), mk(13, 3), mk(13, 3, 1), mk(15, 1), mk(12, 3), mk(7, 2),
];
{
  const r = advise({ hand: hand8, counts: [11, 8, 11, 17] });
  const sc = B.__dbg.last?.scored || [];
  const trio2 = sc.find(x => x.p.t === 'trio2' && x.p.trio === 13 && x.p.cards.includes(mk(15, 1)));
  check('ITEM-I8a 三个K带对7 被剪枝（wildRepurpose）', () => {
    if (!trio2 || trio2.keep) throw new Error('三个K带对7 仍可出');
  });
  check('ITEM-I8b 先出散张、把配补 K 炸留着收', () => {
    if (!r.combo || r.combo.t === 'trio2' || r.combo.t === 'gangban') throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    const g = A.arrangeHand(hand8, LV).groups;
    if (!g.some(x => x.kind === 'bomb' && x.cards.some(c => c === mk(15, 1)))) throw new Error('配补 K 炸不在最佳组牌里');
  });
}

console.log('图9 + 界面：刷新回放 / 花色映射 / 出牌区透明');
{
  const html = readFileSync('index.html', 'utf8');
  check('ITEM-I9a 刷新后 openReplay 从自动存档兜底', () => {
    if (!html.includes('if (!game) {') || !html.includes('window.openArchive(rec.id)')) throw new Error('缺存档兜底');
    if (!html.includes('gdLastArchive')) throw new Error('缺最近回放持久化');
  });
  check('ITEM-I9b 作弊面板与花色按钮使用 0♠1♥2♦3♣ 同口径', () => {
    if (!html.includes("const CHEAT_SUIT = ['♠', '♥', '♦', '♣']")) throw new Error('CHEAT_SUIT 错位');
    if (!html.includes('data-suit="2" onclick="sortBySuit(2)">♦') || !html.includes('data-suit="3" onclick="sortBySuit(3)">♣')) {
      throw new Error('花色按钮错位');
    }
  });
  check('ITEM-I9c 出牌区与选中牌半透明，不遮挡下方手牌', () => {
    if (!html.includes('.played{') || !html.includes('background:transparent')) throw new Error('出牌区未透明');
    if (!html.includes('opacity:.86')) throw new Error('选中牌未做半透明');
  });
}

console.log(`probe-v113：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
