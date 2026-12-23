/* probe-v112（2026-12-24，四张截图：牌账不重配 / 不压对家大王 / 级牌逼王 / 先清小单 / 拆同花顺组钢板）
 * 锁定：炸弹账本与最佳组牌同口径、一张逢人配不许用两次、对家大王不压、级牌单张顶小单逼王、先清小单再收、拆同花顺换钢板+炸。 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { handPower, bombLedger, whyNotBeatPartner } from '../coach/tactics.js';
import { arrangeHand } from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
const hand = [
  mk(11,1), mk(12,1), mk(13,1), mk(14,1), mk(15,1), // J♥ Q♥ K♥ A♥ 2♥(逢人配)
  mk(7,1), mk(7,3), mk(8,0), mk(8,2), mk(9,0), mk(9,2),
  mk(14,0), mk(14,1,1), mk(14,2),                      // A♠ A♥ A♦
  mk(12,1,1), mk(12,2),                                // Q♥ Q♦
  mk(3,1), mk(3,2), mk(3,2,1),                         // 3♥ 3♦ 3♦
  mk(11,0), mk(11,0,1),                                // J♠ J♠
  mk(6,0), mk(6,2),                                    // 6♠ 6♦
  mk(15,3), mk(10,3), mk(8,2,1), mk(4,2),              // 2♣ 10♣ 8♦ 4♦
];
const hand4 = hand.filter(c => ![mk(15,3), mk(8,2,1), mk(4,2)].includes(c));

const advise = (h, last, lastPlayer, counts) => {
  const mem = createMemory(LV, 0, h);
  const used = new Set([...h, ...(last?.cards || [])]);
  const pool = C.makeDeck().filter(id => !used.has(id));
  let pi = 0;
  for (const s of [1, 2, 3]) {
    let need = 27 - counts[s];
    const cards = [];
    if (s === lastPlayer && last) { cards.push(...last.cards); need -= last.cards.length; }
    if (need > 0) cards.push(...pool.slice(pi, pi += need));
    if (cards.length) mem.play({ seat: s, cards });
  }
  return B.advise({ myHand: h, mySeat: 0, last, lastPlayer, partnerSeat: 2,
    counts, totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem,
    seen: new Array(196).fill(0), level: LV, passes: [] });
};

console.log('S1 炸弹账本：一张逢人配只能用一次，账本与最佳组牌同口径');
{
  const led = bombLedger(hand, LV);
  const p = handPower(hand, LV);
  check('S1a 配补同花顺占掉 ♥A 后不再把 3 张 A 冒充天然炸（playable=2 且 items 不含 3张A）', () => {
    if (led.items.some(it => /^3张A/.test(it.label))) throw new Error(`账本仍列 3张A：${led.text}`);
    if (led.playable !== 2) throw new Error(`playable=${led.playable}（${led.text}）`);
  });
  check('S1b 牌力炸弹数与最佳组牌里的硬组一致（不再报"同花顺配"而理牌是 AAAA炸）', () => {
    const groups = arrangeHand(hand, LV).groups;
    const hard = groups.filter(g => ['bomb', 'tonghua', 'saturn'].includes(g.kind)).length;
    if (p.playableBombs !== hard) throw new Error(`牌力 ${p.playableBombs} vs 理牌 ${hard}`);
    if (groups.some(g => g.kind === 'tonghua' && g.wildUsed) && /同花顺\(配\)/.test(led.text))
      throw new Error('两处打架');
  });
  check('S1c 账本列出的每一门炸都真的耗得起逢人配（配补 ≤ 手里的配数）', () => {
    const wilds = hand.filter(c => C.isWildCard(c, LV)).length;
    const used = led.items.filter(it => /\(配\)|三张.*\+配/.test(it.label)).length;
    if (used > wilds) throw new Error(`配补 ${used} > 手里 ${wilds}`);
  });
}

console.log('S2 不压对家：对家出大王这种最大的单牌，压它只能烧炸');
{
  const bigJ = mk(15, 5, 0);
  const r = advise(hand, { t: 'single', rank: 18, cards: [bigJ] }, 2, [27,27,26,26]);
  check('S2a 对家大王直接 PASS', () => {
    if (r.combo) throw new Error(`出了 ${C.comboText(r.combo, LV)}`);
  });
  check('S2b 文案点明"大王/最大的单牌/烧炸弹"而不是笼统"拆炸弹"', () => {
    if (!/大王/.test(r.text) || !/烧炸弹/.test(r.text)) throw new Error(r.text);
  });
  check('S2c whyNotBeatPartner 对大王有专门话术', () => {
    const t = whyNotBeatPartner({ t: 'single', rank: 18 }, LV);
    if (!/最大的单牌/.test(t)) throw new Error(t);
  });
}

console.log('S3 级牌逼王：级牌单张顶小单是赚的交换，不再一律劝"不要"');
{
  const scored = (() => {
    const mem = createMemory(LV, 0, hand);
    const last = { t: 'single', rank: 5, cards: [mk(5,1)] };
    B.advise({ myHand: hand, mySeat: 0, last, lastPlayer: 1, partnerSeat: 2,
      counts: [27,26,25,26], totalLeft: 104, log: noLog, mem,
      seen: new Array(196).fill(0), level: LV, passes: [] });
    return B.__dbg.last.scored;
  })();
  const lvCand = scored.find(x => x.p.t === 'single' && x.p.cards.some(c => C.rankOf(c) === LV));
  check('S3a 级牌单张候选有 forceJoker 账，不带 bigRisky', () => {
    if (!lvCand) throw new Error('没有级牌单张候选');
    const ks = (lvCand.facts || []).map(f => f.k);
    if (!ks.includes('forceJoker') || ks.includes('bigRisky')) throw new Error(`facts=${ks}`);
  });
  check('S3b 跟小单不急着拿牌权：优先自然小单（点数 ≤10、不拆结构）', () => {
    const r = advise(hand, { t: 'single', rank: 5, cards: [mk(5,1)] }, 1, [27,26,25,26]);
    if (!r.combo || r.combo.t !== 'single') throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    const rk = C.orderOfRank(r.combo.rank, LV);
    if (rk < 3 || rk > 12) throw new Error(`跟了 ${C.comboText(r.combo, LV)}，不是小单`);
  });
}

console.log('S4 拆同花顺换钢板+炸：最佳组牌不再无条件把逢人配锁进同花顺');
{
  const g = arrangeHand(hand4, LV).groups;
  const kinds = g.map(x => x.kind);
  check('S4a 拆出 A 炸 + J-Q 钢板 + 配补炸', () => {
    if (!kinds.includes('bomb') || !kinds.includes('gangban')) throw new Error(`组牌 ${kinds}`);
    const gb = g.find(x => x.kind === 'gangban');
    const bb = g.find(x => x.kind === 'bomb' && !x.wildUsed);
    if (!gb || !bb || bb.cards.length < 4) throw new Error(`钢板/真炸不齐：${g.map(x => x.label).join('、')}`);
  });
  check('S4b 配补同花顺不再是唯一硬组（同花顺不与 AAAA 炸共牌）', () => {
    const th = g.find(x => x.kind === 'tonghua');
    if (th && th.cards.some(c => C.rankOf(c) === 14 && C.suitOf(c) === 1)) {
      const bomb = g.find(x => x.kind === 'bomb' && x.cards.some(c => C.rankOf(c) === 14));
      if (bomb) throw new Error('♥A 同时进了同花顺和 A 炸');
    }
  });
  const r = advise(hand4, { t: 'triple', rank: 5, cards: [mk(5,3), mk(5,0), mk(5,1)] }, 1, [24,18,22,24]);
  check('S4c 跟三个5 不再劝不要（出普通三张压、不烧 A 炸）', () => {
    if (!r.combo || r.combo.t === 'bomb' || r.combo.t === 'tonghua') {
      throw new Error(`出了 ${r.combo ? C.comboText(r.combo, LV) : 'PASS'}`);
    }
  });
}

console.log(`probe-v112：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
