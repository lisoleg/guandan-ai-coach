/* probe-v100（2026-12-16，fix100 · 六张实战截图/回放反馈）
 * 图1 残局两组三带二 88833 / JJJ44：先出小的、留大的收官（v99 只管封顶硬牌）。
 * 图2 跟对10不出对K：altPairKeep 要点名"最大的对K为什么不出"，不是随便一门对J。
 * 图3 自由出牌顺子10-A vs 444555钢板：另一个同手数整组为何不出要出账。
 * 图4 出单10：贡牌明示（对家收到A）要进账——"对家有大牌能收"。
 * 图5 牌力100分：满分档要摊开手数/炸/强牌/散张，不只是一个数字。
 * 图6 回放"我不要"：①当前引擎不该建议拆AAAA炸出AAA（锁行为）；②pass 步要存
 *     当时 advice.snap 且能在同一局面重算（旧版只有出牌步存）。
 * 用法：node test/probe-v100.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { GuandanGame } from '../guandan-game.js';
import { packGame, recomputeAdvice } from '../guandan-archive.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
function run(hand, counts, seen, last = null, lastPlayer = 0, lv = 6, extra = {}) {
  const mem = createMemory(lv, 0, hand);
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem, seen, level: lv, passes: [], ...extra });
}
function seenDead(hand, dead, lv = 6) {
  const seen = new Array(196).fill(0), inH = new Set(hand);
  for (let id = 0; id <= 195; id++) {
    if (C.isJoker(id)) { seen[id] = 1; continue; }
    if (inH.has(id)) continue;
    if (dead.has(C.rankOf(id))) seen[id] = 1;
  }
  return seen;
}
const nm = (r) => r.combo ? `${r.combo.t} ${r.combo.rank ?? r.combo.trio ?? ''}` : 'pass';
const story = (r) => (r.story || []).join(' ');

/* ── 图1：88833 vs JJJ44 ── */
const FIG1 = [mk(8, S.SPADE), mk(8, S.HEART), mk(8, S.DIAMOND), mk(3, S.SPADE), mk(3, S.HEART),
  mk(11, S.SPADE), mk(11, S.HEART), mk(11, S.DIAMOND), mk(4, S.SPADE), mk(4, S.HEART)];
check('S1 图1：两组三带二，先出小的 88833、留 JJJ44 收官', () => {
  const seen = seenDead(FIG1, new Set([1, 2, 4, 5, 7, 12, 13, 14, 15]));
  const r = run(FIG1, [10, 26, 26, 26], seen);
  assert(r.combo && r.combo.t === 'trio2' && r.combo.trio === 8, `实际出：${nm(r)}`);
  assert(/留更大的一手在最后/.test(story(r)), 'story 没讲"留大收官"的账');
  assert((B.__dbg.last.scored || []).find(x => x.p.t === 'trio2' && x.p.trio === 8)
    ?.facts.some(f => f.k === 'reserveBigger'), '88833 候选没有 reserveBigger 事实');
});
check('S2 图1 对照：拆三张借对凑的三带二 / A级控场牌不该吃"留大收官"奖励', () => {
  const H = [mk(13, S.CLUB), mk(13, S.CLUB, 1), mk(13, S.HEART), mk(7, S.SPADE), mk(7, S.HEART), mk(7, S.DIAMOND)];
  const seen = seenDead(H, new Set([15, 6, 8, 12, 13, 3, 4, 5, 11]), 15);
  const r = run(H, [6, 13, 8, 0], seen, null, 0, 15);
  assert(nm(r) === 'trio2 13', `A 未断时应仍先出 KKK77，实际：${nm(r)}`);
  // A/级牌是控场牌：fix95 的"三个A锁死出它拿牌权"不能被留大收官盖掉
  const aOrd = C.orderOfRank ? C.orderOfRank(14, 15) : 14;
  const rb = (B.__dbg.last.scored || []).some(x => (x.facts || []).some(f => f.k === 'reserveBigger' && f.restOrd >= aOrd));
  assert(!rb, 'A/级牌三头被误判为普通留大收官');
});

/* ── 图2：对K解释 ── */
const FIG2 = [mk(8, S.DIAMOND), mk(10, S.DIAMOND), mk(11, S.DIAMOND), mk(11, S.HEART),
  mk(4, S.SPADE), mk(4, S.SPADE, 1), mk(5, S.HEART), mk(5, S.CLUB),
  mk(10, S.CLUB), mk(11, S.CLUB), mk(12, S.CLUB), mk(13, S.CLUB), mk(14, S.CLUB),
  mk(9, S.CLUB), mk(9, S.CLUB, 1), mk(12, S.DIAMOND), mk(12, S.CLUB, 1),
  mk(13, S.HEART), mk(13, S.HEART, 1), mk(2, S.HEART), mk(13, S.DIAMOND)];
check('S3 图2：跟对10不要时点名"最大的对K"为什么不出', () => {
  const seen = seenDead(FIG2, new Set([3, 4, 5, 6, 7, 12, 13, 14, 15]), 8);
  const last = { t: 'pair', rank: 10, cards: [mk(10, S.HEART), mk(10, S.SPADE)] };
  const r = run(FIG2, [21, 14, 18, 11], seen, last, 1, 8);
  assert(r.pass || !r.combo, `应保持不要，实际：${nm(r)}`);
  assert(/对K.*拆/.test(story(r)), `没讲对K的资产代价：${story(r).slice(-120)}`);
});

/* ── 图3：钢板444555 ── */
const FIG3 = [mk(4, S.SPADE), mk(4, S.CLUB), mk(4, S.DIAMOND), mk(5, S.SPADE), mk(5, S.CLUB), mk(5, S.DIAMOND),
  mk(10, S.DIAMOND), mk(11, S.HEART), mk(12, S.HEART), mk(13, S.HEART), mk(14, S.HEART), mk(9, S.SPADE)];
check('S4 图3：出顺子10-A时讲清"另一个整组钢板4-5手数一样为什么不出"', () => {
  const seen = seenDead(FIG3, new Set([3, 6, 7, 8, 12, 13, 14, 15]));
  const r = run(FIG3, [12, 2, 2, 9], seen);
  assert(r.combo && r.combo.t === 'shunzi', `实际出：${nm(r)}`);
  assert(/另一个整组.*钢板/.test(story(r)), `没讲钢板整组的账：${story(r).slice(-160)}`);
});

/* ── 图4：贡牌明示 ── */
const FIG4 = [mk(10, S.CLUB), mk(3, S.SPADE), mk(4, S.HEART), mk(6, S.DIAMOND), mk(9, S.CLUB), mk(9, S.DIAMOND),
  mk(12, S.HEART), mk(12, S.CLUB), mk(13, S.DIAMOND), mk(14, S.HEART), mk(7, S.SPADE), mk(8, S.CLUB)];
check('S5 图4：贡牌明示对家收到A → story 讲"被压了能靠他收牌权"', () => {
  const seen = new Array(196).fill(0);
  const r = run(FIG4, [12, 26, 26, 26], seen, null, 0, 8, { tributeToPartner: [mk(14, S.CLUB)] });
  assert(/贡牌明示对家手里有A.*收牌权/.test(story(r)), `没讲对家A能收：${story(r).slice(0, 200)}`);
  const r0 = run(FIG4, [12, 26, 26, 26], seen);
  assert(/没出过大王/.test(story(r0)), '无贡牌时应保留原"没出过大王"推断');
});

/* ── 图5：满分账 ── */
const FIG5 = [];
for (const r of [3, 4, 5, 11, 12, 13]) for (const s of [0, 1, 2, 3]) FIG5.push(mk(r, s));
for (const s of [0, 1, 2, 3]) FIG5.push(mk(14, s));
check('S6 图5：牌力满分档摊开手数/炸/强牌/散张账', () => {
  const seen = new Array(196).fill(0);
  const r = run(FIG5, [28, 26, 26, 26], seen);
  assert(Number(r.myPower?.score) >= 95, `牌力没到满分档：${r.myPower?.score}`);
  assert(/盘一下：.*手能走完.*个炸.*张强牌.*小孤张只扣/.test(story(r)), `满分账缺失：${story(r).slice(-240)}`);
});

/* ── 图6a：不拆AAAA炸 ── */
const FIG6 = [mk(14, S.SPADE), mk(14, S.HEART), mk(14, S.DIAMOND), mk(14, S.CLUB),
  mk(3, S.SPADE), mk(4, S.HEART), mk(5, S.DIAMOND), mk(6, S.CLUB), mk(7, S.SPADE), mk(8, S.HEART),
  mk(9, S.DIAMOND), mk(10, S.CLUB), mk(11, S.SPADE), mk(12, S.HEART), mk(13, S.DIAMOND),
  mk(2, S.CLUB), mk(3, S.HEART, 1), mk(4, S.DIAMOND, 1), mk(6, S.SPADE, 1), mk(8, S.CLUB, 1), mk(10, S.DIAMOND, 1), mk(12, S.CLUB, 1)];
check('S7 图6a：手握AAAA炸不会建议拆成AAA三张（当前引擎已修正）', () => {
  const seen = new Array(196).fill(0);
  const r = run(FIG6, [22, 19, 19, 19], seen, null, 0, 8);
  assert(!(r.combo && r.combo.t === 'triple' && r.combo.rank === 14), `仍在建议拆AAA：${nm(r)}`);
});

/* ── 图6b：pass 步 advice + 重算 ── */
function playOne() {
  const g = new GuandanGame({ level: 8, seed: 7, rules: { tribute: false }, aiSeat0: false, autoMs: 0 });
  let guard = 0;
  while (g.phase === '出牌' && !g.isOver() && guard++ < 900) {
    if (g.turn === 0) {
      const t = g.teach();
      if (t.combo && g.playHuman(t.combo.cards).ok) continue;
      if (g.passHuman()) continue;
      const lp = C.legalPlays(g.hands[0], (!g.last || g.lastPlayer === 0) ? null : g.last, g.level);
      if (!lp.length) break;
      g.playHuman(lp[0].cards);
    } else g.aiStep();
  }
  return g;
}
check('S8 图6b：玩家"不要"的步也存当时 advice.snap，且同局面重算一致', () => {
  const g = playOne();
  const tl = g.buildTimeline();
  const passes = tl.filter(s => s.kind === 'pass' && s.seat === 0);
  assert(passes.length >= 1, '这局没有玩家 pass 步');
  for (const s of passes) {
    assert(s.advice, `第 ${s.i} 步 pass 没有 advice`);
    assert(s.advice.snap && Array.isArray(s.advice.snap.hand), `第 ${s.i} 步 pass 没有判定快照`);
  }
  const rec = packGame(g, { finished: g.finished });
  const r = recomputeAdvice(rec, passes[0].i);
  assert(r && !r.error, `pass 步重算失败：${r?.error}`);
  assert(r.same, `同版代码在 pass 步重算不一致：当时「${passes[0].advice.label}」→ 现在「${r.comboText}」`);
});
check('S9 源码锁：pass 步 advice / 整组备选 / 贡牌明示三处都在', () => {
  const game = readFileSync(new URL('../guandan-game.js', import.meta.url), 'utf8');
  const arc = readFileSync(new URL('../guandan-archive.js', import.meta.url), 'utf8');
  const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  const exp = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  assert(/_captureAdvice/.test(game) && /kind: 'pass', seat, advice:/.test(game), 'pass 步没接 advice');
  assert(/st\.kind !== 'play' && st\.kind !== 'pass'/.test(arc), 'pass 步不能重算');
  assert(/altWholeKeep/.test(brain) && /tr\.altWholeKeep/.test(exp), '整组备选缺失');
  assert(/tributeToPartner/.test(game) && /partnerTributeBig/.test(exp), '贡牌明示没进解释层');
});

console.log(`\nprobe-v100：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
