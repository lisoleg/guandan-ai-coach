/**
 * probe-v21.mjs —— v0.21 五项修复的回归锁
 * 用户实例（2026-11-15 截图）：
 *  ① 手里 ♦A♦2♦3♦4♦5 天然同花顺，自由出牌却建议"出3"（拆同花顺出单张）
 *  ② 7 张 = 同花顺+对A，旧版推荐先出同花顺——应先出对A（可被压），同花顺收官
 *  ③ 按 AI 建议出牌，复盘却判"不合理"（hintCards 一致性）
 *  ④ 打 J 时级牌 J 在散张区被按自然点数排位（应排单张第一）
 *  ⑤ 跟"三个5带对4"，有"三个A带对10"同样收官，旧版却推荐 5 张炸
 */
import { mkCard, rankOf, legalPlays } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMatchLog } from '../guandan-log.js';
import { createMemory } from '../guandan-partner.js';
import { arrangeHand } from '../coach/arrange.js';
import { GuandanGame } from '../guandan-game.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { fail++; console.log('✗', name, '\n   ', e.message); }
};
const mk = (r, s, d = 0) => mkCard(r, s, d);
const best = () => __dbg.last.usable[0];

/* ── ① 拆同花顺出单张 ── */
const LV2 = 15;   // 打 2：级牌 = 2
const hand1 = [
  mk(14, 2), mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2),          // ♦A ♦2 ♦3 ♦4 ♦5 同花顺
  mk(14, 0), mk(14, 1), mk(12, 0), mk(9, 0), mk(9, 3),          // A A Q 9 9 …
  mk(6, 0), mk(6, 3), mk(5, 0), mk(4, 3), mk(13, 3),
  mk(10, 0), mk(11, 0), mk(7, 3), mk(8, 3),
];
const mem1 = createMemory(LV2, 0, hand1);
const log1 = createMatchLog(0, LV2);
t('① 自由出牌不再建议拆同花顺里的单张（♦3）', () => {
  advise({ myHand: hand1, mySeat: 0, last: null, lastPlayer: 0, partnerSeat: 2, counts: [19, 16, 14, 15], totalLeft: 108, log: log1, mem: mem1, seen: [], level: LV2, passes: [] });
  const b = best();
  if (b.p.cards.includes(mk(3, 2))) throw new Error('仍建议出 ♦3（同花顺组件）: ' + b.p.t + ' why=' + b.why.join('/'));
});
t('① 拆同花顺的候选带重罚理由', () => {
  advise({ myHand: hand1, mySeat: 0, last: null, lastPlayer: 0, partnerSeat: 2, counts: [19, 16, 14, 15], totalLeft: 108, log: log1, mem: mem1, seen: [], level: LV2, passes: [] });
  const hit = __dbg.last.scored.filter(x => x.p.cards.includes(mk(3, 2)));
  if (!hit.length) throw new Error('候选池里没有 ♦3 的候选');
  if (!hit.some(x => x.s < 0 && (x.why || []).join().includes('同花顺'))) {
    throw new Error('♦3 候选没有吃"拆同花顺"罚分: s=' + hit[0].s);
  }
});

/* ── ② 残局先出对A、同花顺收官 ── */
const hand2 = [
  mk(14, 2), mk(15, 2), mk(3, 2), mk(4, 2), mk(5, 2),          // ♦ 同花顺
  mk(14, 1), mk(14, 3),                                        // ♥A ♣A 对A
];
t('② 7 张=同花顺+对A：先出对A（硬牌收官）', () => {
  advise({ myHand: hand2, mySeat: 0, last: null, lastPlayer: 0, partnerSeat: 2, counts: [7, 8, 0, 10], totalLeft: 108, log: log1, mem: mem1, seen: [], level: LV2, passes: [] });
  const b = best();
  if (b.p.t !== 'pair' || b.p.rank !== 14) {
    throw new Error('推荐了 ' + b.p.t + ' ' + (b.p.rank ?? b.p.high) + '，应为对A。why=' + b.why.join('/'));
  }
});

/* ── ⑤ 不浪费炸弹收官 ── */
const LV5 = 11;   // 打 J
const hand5 = [
  mk(6, 2), mk(6, 2, 1), mk(6, 1), mk(6, 0, 1), mk(6, 3),      // 5 张 6
  mk(14, 1), mk(14, 1, 1), mk(14, 0), mk(10, 1), mk(10, 0),    // AAA 带对10
];
const last5 = { t: 'trio2', trio: 5, pair: 4, cards: [mk(5, 0), mk(5, 1), mk(5, 2), mk(4, 0), mk(4, 1)] };
t('⑤ 跟三个5带对4：推荐三个A带对10，不开炸', () => {
  advise({ myHand: hand5, mySeat: 0, last: last5, lastPlayer: 3, partnerSeat: 2, counts: [10, 8, 9, 0], totalLeft: 108, log: createMatchLog(0, LV5), mem: createMemory(LV5, 0, hand5), seen: [], level: LV5, passes: [] });
  const b = best();
  const isTrio2A = b.p.t === 'trio2' && b.p.trio === 14;
  if (!isTrio2A) throw new Error('推荐了 ' + b.p.t + '（' + (b.p.rank ?? b.p.trio ?? b.p.high ?? '') + '），应为三个A带对10。why=' + b.why.join('/'));
});

/* ── ④ 摆放：级牌排单张第一 ── */
t('④ 打 J：散张区级牌 J 排在 A 前面', () => {
  const hand4 = [mk(11, 0), mk(12, 0), mk(10, 2), mk(9, 3), mk(5, 2), mk(15, 0), mk(4, 3)];
  const res = arrangeHand(hand4, 11);
  const singles = res.groups.filter(g => g.kind === 'single').map(g => rankOf(g.cards[0]));
  if (singles[0] !== 11) throw new Error('散张首张是 ' + singles[0] + '（应为级牌 11）: ' + singles.join(','));
  if (singles.includes(11) && singles.indexOf(11) !== 0) throw new Error('级牌没排第一');
});

/* ── ③ 复盘与建议一致性（自动对局抽查） ── */
t('③ 自动对局 3 局：凡按建议出的牌不再判"不合理"', () => {
  for (let g = 0; g < 3; g++) {
    const game = new GuandanGame({ levelIdx: g, auto: true, autoMs: 0 });
    let guard = 0;
    while (!game.isOver() && guard++ < 30000) {
      if (game.phase === '出牌' && game.turn !== 0) game.aiStep();
      else if (game.phase === '出牌' && game.turn === 0) {
        const mustLead = !(game.last && game.lastPlayer !== 0);
        if (!mustLead && game.passHuman().ok) continue;
        const tip = game.teach();
        if (tip.combo) game.playHuman(tip.combo.cards);
        else {
          const c = legalPlays(game.hands[0], mustLead ? null : game.last, game.level);
          if (c.length) game.playHuman(c[0].cards);
          else if (!game.passHuman().ok) break;
        }
      } else break;
    }
    const notes = game.stepNotes();
    for (const [i, n] of notes) {
      const stp = game.replay.find(x => x.i === i);
      if (!stp || !stp.hintCards) continue;
      const same = stp.cards.length === stp.hintCards.length && stp.cards.every(c => stp.hintCards.includes(c));
      if (same && n.grade === 'bad') throw new Error(`局${g} 步${i}: 按 AI 建议出牌仍被判"不合理"（${n.lines.map(l => l.t).join(' | ')}）`);
    }
  }
});
console.log(`\nv0.21 探针：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
