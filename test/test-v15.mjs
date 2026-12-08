/**
 * test/test-v15.mjs —— v0.15「贡牌/接风/拆炸压牌」验收
 * ============================================================================
 * 对应三条用户反馈（2026-11-11 截图局）：
 *   ① "打的不是2却不能还贡2不对啊" —— 官方规则：还贡牌点是"任意一张不超过10的牌"，
 *      官方牌点序 大王>小王>级牌>A>…>3>2，2 是最小的牌，当然能还。
 *      旧代码 rankOf(2)=15 > 10 被误杀；顺带修了进贡 _ord 把 2 当 15 级（贡2不贡A）。
 *   ② "某家头游后如果没人要他的牌才是他的对家接风" —— 旧代码一出完就立刻把牌权
 *      给对家，别人连压最后一手的机会都没有。官方规则（腾讯掼蛋）：
 *      "任意玩家出完手牌后，若没有其他玩家跟牌则他的队友得到优先出牌权"。
 *   ③ "这里对五可以压得住啊，为什么老是锁只有炸弹压得住" —— 打5，桌上对K，
 *      手握 5555：拆出对5=级牌对正好压住，v0.14 的"拆炸弹=禁手"太绝对。
 *      新口诀：能压住才拆炸——跟牌时拆出来的牌够大（A/级牌/王）或对手快走完
 *      必须顶住，拆炸夺牌权是对的；压了也不划算的小牌仍然禁。
 * 用法：node test/test-v15.mjs
 */
import { GuandanGame } from '../guandan-game.js';
import { makeDeck, mkCard, rankOf, suitOf, isJoker, isWildCard } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createAI } from '../guandan-ai.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r) console.log('✅', name, '→', r); else console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };
const LV = 5;   // 打 5（用户截图局：级牌 5，红桃 5 = 逢人配）

const mk = (r, s, d = 0) => mkCard(r, s, d);

/* ── ① 还贡 / 进贡（官方牌点序） ─────────────────────────────────── */
{
  const g = new GuandanGame({ level: LV, skill: 'normal', onEvent: () => {} });
  g.hands = [[], [], [], []];
  g.finished = [0, 1, 2]; g.lastRank = [0, 1, 2];     // 单下：末游 3 进贡给头游 0
  // 末游手牌：一张 A + 两张 2 + 凑数小牌（无王，避免抗贡）
  g.hands[3] = [mk(14, 0), mk(15, 0), mk(15, 2), mk(3, 0), mk(4, 0)];
  g._tribute();
  const gift = g.tributes.find(x => x.kind === 'tribute');
  t('进贡：手里最大的是 A，不会贡 2（官方序 2 最小）', () => {
    assert(gift, '没有进贡记录');
    if (rankOf(gift.card) !== 14) throw new Error(`贡了 ${gift.name}，应该贡 A`);
  });
  t('进贡：贡出后由贡牌者先出', () => { if (g.turn !== 3) throw new Error('turn=' + g.turn); });
}

{
  // 人类收贡 → 还贡池 ≤10（2~10 都可还）；K/A/王/级牌/癞子不可选（官方：还贡不大于 10）
  const g = new GuandanGame({ level: LV, skill: 'normal', onEvent: () => {} });
  g.hands = [[], [], [], []];
  g.finished = [0, 1, 2]; g.lastRank = [0, 1, 2];
  g.hands[3] = [mk(14, 0), mk(15, 0), mk(15, 2), mk(3, 0), mk(4, 0)];   // 进贡 A（2 最小，不是最大牌）
  g.hands[0] = [mk(15, 0, 1), mk(15, 1, 1), mk(13, 0), mk(14, 2), mk(5, 0), mk(5, 1), mk(6, 2), mk(15, 4)]; // 2×2 K A 级牌5 红桃5(癞子) 6 小王
  g._tribute();
  const pool = g._returnPool(0);
  const two = g.hands[0].filter(c => rankOf(c) === 15 && !isJoker(c));
  t('还贡：2 在可选池（官方序 2 至 10 都能还）', () => {
    for (const c of two) if (!pool.includes(c)) throw new Error('2 被误杀：pool=' + pool.length);
  });
  t('还贡：K/A/王/级牌/癞子不在可选池', () => {
    const bad = g.hands[0].filter(c => !pool.includes(c));
    if (bad.length < 4) throw new Error('非法牌混进了池: ' + bad.length);
  });
  const r = g.chooseReturn(pool[0]);
  t('还贡：chooseReturn(≤10 的牌) 成功并回到出牌阶段', () => {
    if (!r.ok) throw new Error(r.reason);
    if (g.phase !== '出牌') throw new Error('phase=' + g.phase);
  });
  const rBad = g.chooseReturn(g.hands[0].find(c => rankOf(c) === 14) ?? g.hands[0][0]);
  t('还贡：chooseReturn(A) 被拒绝（超过 10）', () => {
    if (rBad.ok) throw new Error('A 竟然还能还');
  });
}

{
  // AI 还贡：还贡池 ≤10，AI 回池中最小的一张（2 是全场最小，优先还 2）
  const g = new GuandanGame({ level: LV, skill: 'normal', onEvent: () => {} });
  g.hands = [[], [], [], []];
  g.finished = [1, 2, 3]; g.lastRank = [1, 2, 3];     // 单下：末游 0 进贡给头游 1（AI 收贡、AI 还贡）
  g.hands[0] = [mk(14, 0), mk(3, 0), mk(4, 0)];        // 末游贡 A（无王，不抗贡）
  g.hands[1] = [mk(15, 0, 1), mk(13, 0), mk(14, 2), mk(3, 1)];  // AI 手里有 2/K/A/3
  g._tribute();
  const ret = g.tributes.find(x => x.kind === 'return');
  t('还贡：AI 自动还贡选池中最小的 2', () => {
    assert(ret, '没有还贡记录');
    if (rankOf(ret.card) !== 15 || isJoker(ret.card)) throw new Error(`还了 ${ret.name}，应该还 2`);
  });
}

/* ── ② 接风（出完的最后一手先给别人压，全员过才对家接风） ─────────── */
const freshGame = () => {
  const g = new GuandanGame({ level: LV, skill: 'master', onEvent: () => {} });
  const deck = makeDeck();
  g.hands = [deck.slice(0, 27), deck.slice(27, 54), deck.slice(54, 81), deck.slice(81, 108)];
  g.finished = []; g.lastRank = null; g.pendingReturn = []; g.log = [];
  g.phase = '出牌'; g.turn = 0; g.last = null; g.lastPlayer = null; g.passCount = 0;
  return g;
};
const K1 = mk(13, 0), K2 = mk(13, 1), A1 = mk(14, 0), A2 = mk(14, 1);
const pairK = { t: 'pair', rank: 13, cards: [K1, K2] };
const pairA = { t: 'pair', rank: 14, cards: [A1, A2] };

{
  const g = freshGame();
  g.hands[1] = [K1, K2];                        // 左手AI 只剩对K这一手
  g.last = null; g.lastPlayer = null; g.turn = 1; g.passCount = 0;
  g._apply(1, pairK);                           // 出完 → 第1名
  t('接风：出完的最后一手先留在桌上（别人可以压），不立刻接风', () => {
    if (g.lastPlayer !== 1 || !g.last) throw new Error('last 被清了，别人没机会压');
    if (g.turn !== 2) throw new Error('turn=' + g.turn + '，下家(2)没拿到压牌机会');
  });
  g._pass(2); g._pass(3);                       // 对手两家都过
  t('接风：对手都过之后，还轮到我（0）表态', () => {
    if (g.turn !== 0) throw new Error('turn=' + g.turn);
  });
  g._pass(0);                                    // 全员过 → 对家(3)接风
  t('接风：没人要头游的牌 → 对家(3)接风', () => {
    if (g.turn !== 3) throw new Error('turn=' + g.turn);
    if (!g.log.some(l => l.includes('接风') && l.includes('没人要'))) throw new Error(g.log.slice(-3).join('|'));
    if (g.last) throw new Error('接风后应该可以自由领出');
  });
}

{
  const g = freshGame();
  g.hands[1] = [K1, K2];
  g.last = null; g.lastPlayer = null; g.turn = 1; g.passCount = 0;
  g._apply(1, pairK);                            // 出完
  g._apply(2, pairA);                            // 对手压住了
  t('接风：有人压住最后一手就正常继续，没有接风', () => {
    if (g.lastPlayer !== 2) throw new Error('lastPlayer=' + g.lastPlayer);
    if (g.log.some(l => l.includes('接风'))) throw new Error('不该出现接风日志');
    if (g.turn !== 3) throw new Error('turn=' + g.turn);
  });
}

/* ── ③ 拆炸压牌（能压住才拆炸） ─────────────────────────────────── */
const followAdvise = (hand, last, counts, lv = LV) => {
  const mem = createMemory(lv, 0, hand);
  const log = createMatchLog(0, lv);
  return advise({
    myHand: hand, mySeat: 0, last, lastPlayer: 1, partnerSeat: 2,
    counts, totalLeft: 108, log, mem, seen: [], level: lv, passes: [],
  });
};
const seenOf = (last) => {   // 简单 seen：桌上那两张已露面
  const s = new Array(108).fill(0);
  for (const c of last.cards) s[c] = 1;
  return s;
};

{
  // 用户截图局：打5，桌上对K，我握 5555（四张非红桃5）+ 一堆小结构
  // （手牌要够大：余牌 ≤4 会触发"炸完剩一手/残局"规则，开整炸本来就是对的最优解）
  const hand = [mk(5, 0), mk(5, 2), mk(5, 3), mk(5, 0, 1), mk(3, 0), mk(3, 2), mk(3, 3), mk(4, 0), mk(4, 2), mk(11, 0), mk(12, 0)];
  const last = { t: 'pair', rank: 13, cards: [mk(13, 2), mk(13, 3)] };
  const r = followAdvise(hand, last, [24, 20, 24, 20]);
  const press = __dbg.last.scored.find(x => x.p.t === 'pair' && x.p.rank === 5);
  t('拆炸压牌：对K 在桌、手握 5555 → 建议拆出对5（级牌对）压住，不再说"只有炸弹压得住"', () => {
    if (r.pass) throw new Error('劝过牌了: ' + r.text);
    if (!(r.combo && r.combo.t === 'pair' && r.combo.rank === 5)) {
      throw new Error('建议是 ' + (r.combo ? r.combo.t + rankOf(r.combo.cards[0]) : 'null'));
    }
  });
  t('拆炸压牌：拆炸候选 keep=true（有 bombPress 事实）', () => {
    assert(press, '对5候选不在精算池');
    if (!press.keep) throw new Error('keep=false，仍被硬禁');
    if (!press.facts.some(f => f.k === 'bombPress')) throw new Error('facts=' + JSON.stringify(press.facts));
  });
}

{
  // 反例守卫：拆出来的小对压了也不划算 → 仍然禁（v0.14 行为不回退）
  const hand = [mk(10, 0), mk(10, 2), mk(10, 3), mk(10, 0, 1), mk(3, 0), mk(4, 0), mk(6, 0), mk(7, 0), mk(8, 0)];
  const last = { t: 'pair', rank: 9, cards: [mk(9, 2), mk(9, 3)] };
  const r = followAdvise(hand, last, [24, 20, 24, 20]);
  t('拆炸压牌：对9 在桌、手握 10101010 → 拆出对10太小，仍劝过（炸弹留着）', () => {
    if (!r.pass) throw new Error('不该建议拆小炸: ' + r.text);
  });
}

{
  // 对手快走完（≤2张）必须顶住：拆炸顶住也值得
  const hand = [mk(10, 0), mk(10, 2), mk(10, 3), mk(10, 0, 1), mk(3, 0), mk(4, 0), mk(6, 0), mk(7, 0), mk(8, 0)];
  const last = { t: 'pair', rank: 9, cards: [mk(9, 2), mk(9, 3)] };
  const r = followAdvise(hand, last, [24, 2, 24, 20]);
  t('拆炸压牌：对手只剩 2 张必须顶住 → 拆炸出对10顶住（不再劝过）', () => {
    if (r.pass) throw new Error('劝过牌了: ' + r.text);
    if (!r.combo) throw new Error('没有建议');
  });
}

{
  // 生产 AI 引擎同口径：同样局面不再"锁死只有炸弹"
  const hand = [mk(5, 0), mk(5, 2), mk(5, 3), mk(5, 0, 1), mk(3, 0), mk(3, 2), mk(3, 3), mk(4, 0), mk(4, 2), mk(11, 0), mk(12, 0)];
  const last = { t: 'pair', rank: 13, cards: [mk(13, 2), mk(13, 3)] };
  const out = createAI(1, LV, 'master').decide({
    hand, last, lastPlayer: 1, counts: [24, 20, 24, 20], totalLeft: 108,
    history: [], passes: [],
  });
  t('AI 引擎：对K 在桌、手握 5555 → 给出可压的牌（对5 或整炸），不锁死', () => {
    if (!out) throw new Error('AI 劝过');
    const ok = (out.t === 'pair' && out.rank === 5) || out.t === 'bomb';
    if (!ok) throw new Error('AI 建议了 ' + out.t);
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
