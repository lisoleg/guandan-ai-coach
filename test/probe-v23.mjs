/**
 * probe-v23 —— 锁定 v0.23 五项原则（2026-11-16 用户 15 图反馈）
 * ① 打9：散张区级牌排第一（groupHand）
 * ② 拆软结构但最佳组牌手数不变 → 不再全额罚（regroupable）
 * ③ 三带二带牌：带现成散对，不拆三张（999 带对K 而非带对7）
 * ④ 对手牌多时领出同花顺 → hardLeadEarly 重罚，推荐改为清散张
 * ⑤ 炸完剩单张王/级牌 = 硬牌收官（restIsHard 扩展）
 */
import { mkCard, rankOf, suitOf, comboText } from '../guandan-core.js';
import { groupHand } from '../coach/hand-view.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s) => mkCard(r, s, 0);
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function freeAdvise(hand, lv, counts) {
  const mem = createMemory(lv, 0, hand);
  const log = createMatchLog(0, lv);
  return advise({
    myHand: hand, mySeat: 0, last: null, lastPlayer: null, partnerSeat: 2,
    counts: counts ?? [hand.length, 27, 27, 27], totalLeft: 108, log, mem,
    seen: [], level: lv, passes: [],
  });
}

/* ① 打9：散张区级牌 9 排第一 */
t('① 打9：groupHand 散张区级牌第一', () => {
  const hand = [mk(4, 0), mk(9, 2), mk(6, 0), mk(9, 1), mk(13, 0), mk(5, 3)];
  const gs = groupHand(hand, 9);
  const singles = gs.find(g => g.kind === 'single');
  assert(singles, '应有散张组');
  assert(rankOf(singles.cards[0]) === 9, `散张首张应为级牌9，实际 ${rankOf(singles.cards[0])}`);
});

/* ② 拆软结构但手数不变 → 轻罚（leadBreak/regroup），不出现全额 structHit */
t('② 拆软结构、最佳组牌手数不变 → 不再全额罚', () => {
  // 小手牌：顺子 56789（♠）+ 散 4♦ 10♦ —— 顺子成员单张不吃全额结构罚
  const hand = [mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0), mk(4, 2), mk(10, 2)];
  freeAdvise(hand, 2);
  const scored = __dbg.last.scored.filter(x => x.p.t === 'single');
  const members = scored.filter(x => [5, 6, 7, 8, 9].includes(rankOf(x.p.cards[0])) && suitOf(x.p.cards[0]) === 0);
  assert(members.length, `顺子成员单张应进精算池（单张候选 ${scored.length} 个）`);
  for (const m of members) {
    const kinds = (m.facts || []).map(f => f.k);
    assert(!kinds.includes('structHit'), `出${rankOf(m.p.cards[0])} 不应吃全额结构罚（facts=${kinds}）`);
  }
});

/* ③ 三带二带牌：999 带现成对K，而不是带对7（拆 777） */
t('③ 三带二：带现成散对（对K），不拆三张 777', () => {
  const hand = [
    mk(9, 0), mk(9, 1), mk(9, 2),           // 999
    mk(7, 0), mk(7, 1), mk(7, 2),           // 777（三张）
    mk(13, 0), mk(13, 1),                   // 对K（散对）
    mk(4, 0), mk(5, 0), mk(6, 0),           // 小散张
  ];
  const r = freeAdvise(hand, 2);
  assert(r.combo && r.combo.t === 'trio2', `应推荐三带二，实际 ${r.combo ? comboText(r.combo, 2) : 'pass'}`);
  assert(r.combo.pair === 13, `应带对K，实际带 ${r.combo.pair}`);
});

/* ④ 对手牌多时领出同花顺 → hardLeadEarly 重罚 */
t('④ 对手牌多、领同花顺剩散牌 → 重罚并推荐清散张', () => {
  const hand = [
    mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0),   // ♠5-9 同花顺
    mk(3, 2), mk(4, 2), mk(11, 2),                       // 散张
    mk(13, 1), mk(13, 3),                                // 对K
  ];
  const r = freeAdvise(hand, 2, [10, 22, 27, 22]);
  assert(r.combo && r.combo.t !== 'tonghua', `不应推荐同花顺，实际 ${r.combo ? comboText(r.combo, 2) : 'pass'}`);
  const th = __dbg.last.scored.find(x => x.p.t === 'tonghua');
  assert(th, '同花顺候选应存在');
  assert((th.facts || []).some(f => f.k === 'hardLeadEarly'), '应有 hardLeadEarly 罚分理由');
});

/* ⑤ fix111 更新：炸+大王+小单张3，先清小单3、留大王+炸收官
 * 旧断言"炸完剩单张王就先开炸"忽略了手里还有一张 3：先烧炸留 3 在最后会被
 * 对手压住走不掉；先出 3，大王抢回牌权，炸弹殿后一锤定音（同用户图4/图5原则）。 */
t('⑤ 有小单张时先清小单，留大王+炸收官', () => {
  const hand = [
    mk(10, 0), mk(10, 1), mk(10, 2), mk(10, 3),   // 炸
    mk(15, 5),                                     // 大王
    mk(3, 2),
  ];
  const r = freeAdvise(hand, 2);
  assert(r.combo && r.combo.t === 'single' && r.combo.rank === 3,
    `应先出单3，实际 ${r.combo ? comboText(r.combo, 2) : 'pass'}`);
});

/* ⑥ 跟单张6：三带二(777+44)的7不该单出——出散K（2026-11-16 用户截图）
 * 根因两处：trio2 不在结构罚分表 + trio2 成员没进 busy 池（同点牌被误当散张补位） */
t('⑥ 跟单6：三带二里的7不单出，出散K', () => {
  const hand = [
    mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3),
    mk(12, 0), mk(12, 1), mk(12, 2), mk(12, 3),
    mk(11, 0), mk(11, 1), mk(11, 2), mk(11, 3),
    mk(9, 0), mk(9, 1), mk(9, 2),
    mk(10, 0), mk(10, 1), mk(10, 3),
    mk(7, 0), mk(7, 1), mk(7, 2),
    mk(4, 0), mk(4, 1),
    mk(13, 2), mk(5, 3), mk(4, 2),
  ];
  const mem = createMemory(2, 0, hand);
  const log = createMatchLog(0, 2);
  const r = advise({
    myHand: hand, mySeat: 0, last: { t: 'single', rank: 6, cards: [mk(6, 1)] }, lastPlayer: 3,
    partnerSeat: 2, counts: [27, 24, 24, 26], totalLeft: 108, log, mem,
    seen: [mk(6, 1)], level: 2, passes: [],
  });
  assert(r.combo && r.combo.t === 'single' && rankOf(r.combo.cards[0]) === 13,
    `应出散K，实际 ${r.combo ? comboText(r.combo, 2) : 'pass'}`);
  const s7 = __dbg.last.scored.find(x => x.p.t === 'single' && rankOf(x.p.cards[0]) === 7 && suitOf(x.p.cards[0]) === 0);
  assert(s7, '单张7候选应存在');
  const kinds = (s7.facts || []).map(f => f.k);
  assert(kinds.includes('worthBreak') || kinds.includes('structHit') || kinds.includes('softSplit'),
    `出7应有拆三带二的罚分理由（facts=${kinds}）`);
});

/* ⑦ 跟牌大牌红线（2026-11-17 用户截图"王都没出，拆2炸弹夺狗屁牌权"）：
 * 打2、跟单张A、手握 222+癞子、4 张王全在外面 → 建议【不要】；
 * 手握小王+大王 → fix54-C/fix55-C 口径（用户"跟单K手握对王当然可以出
 * 大王"、"跟大牌刚够压会被反压"）：桌面是 A（≥Q）的大牌，小王出去多半
 * 被外面的王反压——必胜的大王直接上去稳拿牌权（旧期望"出小王留大王"
 * 已被 fix54-C 推翻，探针随口径更新）。 */
t('⑦ 跟单A王全在外 → 不要；握双王 → 出大王（必胜单张拿牌权）', () => {
  const LV2 = 15;   // 打2：level = 级牌 rank（本代码库约定）
  const SJ = () => mkCard(15, 4, 0), BJ = () => mkCard(15, 5, 0);
  const base = [mk(15,0), mk(15,2), mk(15,3), mk(15,1),   // 222+癞子
    mk(13,0), mk(13,1), mk(13,2), mk(13,3), mk(9,0), mk(9,1), mk(9,2),
    mk(10,0), mk(10,1), mk(7,0), mk(7,1), mk(5,0), mk(5,1),
    mk(3,0), mk(4,2), mk(6,2), mk(8,2), mk(11,2), mk(12,2), mk(14,2)];
  const follow = (hand) => {
    const mem = createMemory(LV2, 0, hand);
    const log = createMatchLog(0, LV2);
    return advise({ myHand: hand, mySeat: 0, last: { t:'single', rank:14, cards:[mk(14,1)] },
      lastPlayer: 3, partnerSeat: 2, counts: [hand.length,26,26,27], totalLeft: 108,
      log, mem, seen: [mk(14,1)], level: LV2, passes: [] });
  };
  const r1 = follow(base);
  assert(!r1.combo && r1.pass, `王全在外应【不要】，实际 ${r1.combo ? comboText(r1.combo, LV2) : ''}`);
  const r2 = follow([SJ(), BJ(), ...base]);
  assert(r2.combo && r2.combo.t === 'single' && suitOf(r2.combo.cards[0]) === 5,
    `握双王跟大牌应出必胜的大王，实际 ${r2.combo ? comboText(r2.combo, LV2) : 'pass'}`);
});

console.log(`\nv0.23 探针：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
