/**
 * probe-v27 —— 复现 2026-11-18 用户 5 图反馈（fix27 探针，非回归锁）
 * ① 打2 自由出牌：出对4 正确，但不选单6 的解释太绝对（文案层）
 * ② 打2 跟对5：推荐对10 拆了三10带对5（手数反增、拿不到牌权）→ 应出不拆的跟法
 * ③ 打A 自由出牌：推荐单张（拆同花顺/结构）而非 三个2带对4
 * ④ 打A 自由出牌 10 张残局：推荐拆同花顺出单7 → 应出大王
 * ⑤ 打7 残局：左手AI 剩3 张出对8，我握炸弹却建议不要 → 应开炸
 */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);

function run(name, ctx, watch = []) {
  const r = advise(ctx);
  console.log(`\n======== ${name} ========`);
  console.log('建议:', r.combo ? comboText(r.combo, ctx.level) : '【不要】', '| headline:', r.headline);
  (r.story || []).forEach((l, i) => console.log(`  story${i + 1}:`, l));
  if (r.altText) console.log('  alt:', r.altText);
  const scored = __dbg.last.scored;
  console.log('--- top8 scored ---');
  for (const x of scored.slice(0, 8)) {
    console.log(`  ${comboText(x.p, ctx.level)} s=${x.s} gain=${x.gain} brk=${x.brk || '-'} facts=[${(x.facts || []).map(f => f.k + (f.n != null ? ':' + f.n : '')).join(',')}]`);
  }
  return r;
}

/* ② 打2 跟对5：三10+对5 组三带二、另有对4 → 对10 拆三带二不该赢 */
{
  const hand = [
    mk(5, 0), mk(5, 2),                    // ♠5 ♦5（三带二的带对）
    mk(10, 2), mk(10, 3), mk(10, 0),       // 三个10
    mk(4, 2), mk(4, 3),                    // 对4
    mk(6, 0), mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 1),  // ♠6-10 顺子
    mk(11, 0), mk(12, 0),                  // ♠J ♠Q
    mk(13, 0), mk(14, 1),                  // ♠K ♥A
    mk(9, 3), mk(7, 2),                    // 散9 散7
    mk(15, 1),                             // ♥2 癞子（打2）
    mk(15, 4), mk(15, 5),                  // 双王
    mk(3, 0), mk(6, 2), mk(8, 1),          // 散张
  ];
  run('② 打2 跟对5（三10带对5 在手）', {
    myHand: hand, mySeat: 0, last: { t: 'pair', rank: 5, cards: [mk(5, 1), mk(5, 3)] }, lastPlayer: 3,
    partnerSeat: 2, counts: [hand.length, 23, 23, 24], totalLeft: 94,
    log: createMatchLog(0, 15), mem: createMemory(15, 0, hand),
    seen: [mk(5, 1), mk(5, 3)], level: 15, passes: [],
  }, [['对10', false], ['对4', true]]);
}

/* ③ 打A 自由出牌：222+44 三带二、QQKKAA22 连对、同花顺♣7-10+癞子A */
{
  const hand = [
    mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 0),   // ♣7-10
    mk(14, 1),                                  // ♥A 癞子（打A）
    mk(9, 1), mk(9, 3), mk(9, 2),              // 三个9
    mk(12, 0), mk(12, 3), mk(13, 0), mk(13, 3), mk(14, 0), mk(14, 3),  // QQ KK AA
    mk(15, 0), mk(15, 2), mk(15, 3),           // 三个2
    mk(4, 2), mk(4, 3),                        // 对4
    mk(6, 2),                                  // 散6
    mk(15, 4), mk(15, 5),                      // 双王
  ];
  run('③ 打A 自由出牌（三个2带对4）', {
    myHand: hand, mySeat: 0, last: null, lastPlayer: null,
    partnerSeat: 2, counts: [hand.length, 23, 23, 23], totalLeft: 92,
    log: createMatchLog(0, 14), mem: createMemory(14, 0, hand),
    seen: [], level: 14, passes: [],
  });
}

/* ④ 打A 自由出牌 10 张残局：同花顺♣7-10+癞子A + 三个9 + ♦A + 大王 → 应出大王 */
{
  const hand = [
    mk(7, 0), mk(8, 0), mk(9, 0), mk(10, 0),   // ♣7-10
    mk(14, 1),                                  // ♥A 癞子
    mk(9, 1), mk(9, 3), mk(9, 2),              // 三个9
    mk(14, 2),                                  // ♦A
    mk(15, 5),                                  // 大王
  ];
  run('④ 打A 自由出牌 10 张（同花顺+999+大王）', {
    myHand: hand, mySeat: 0, last: null, lastPlayer: null,
    partnerSeat: 2, counts: [hand.length, 18, 12, 11], totalLeft: 51,
    log: createMatchLog(0, 14), mem: createMemory(14, 0, hand),
    seen: [], level: 14, passes: [],
  });
}

/* ⑤ 打7 残局：我 5 张 = 4张7炸(含级牌) + 单Q；左手AI 剩3 张出对8 → 必须开炸 */
{
  const hand = [
    mk(7, 0), mk(7, 2), mk(7, 3),   // 三张天然7
    mk(7, 1),                        // ♥7 级牌（打7 时也是7，凑4张炸）
    mk(12, 0),                       // ♠Q
  ];
  run('⑤ 打7 残局：左手AI剩3张出对8（我握7炸+Q）', {
    myHand: hand, mySeat: 0, last: { t: 'pair', rank: 8, cards: [mk(8, 1), mk(8, 2)] }, lastPlayer: 1,
    partnerSeat: 2, counts: [hand.length, 3, 0, 0], totalLeft: 8,
    log: createMatchLog(0, 7), mem: createMemory(7, 0, hand),
    seen: [mk(8, 1), mk(8, 2)], level: 7, passes: [],
  });
}
