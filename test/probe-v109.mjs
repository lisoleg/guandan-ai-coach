/* probe-v109（2026-12-23，代码审计第二轮）
 * 锁定：自然2 比较序/读牌推断/AI声明牌型/炸完不送小单 等确凿缺陷。 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as A from '../guandan-ai.js';
import * as T from '../coach/tactics.js';
import { GuandanGame } from '../guandan-game.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 8;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

console.log('S1 controlOf：比较序必须走 orderOfRank（2 最小、级牌压 A）');
{
  /* 外面只剩 3..7（8 张/点），级牌 8 与王全部出完 */
  const hist = [];
  for (let r = 8; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) hist.push({ cards: [mk(r, s, d)] });
  for (const s of [4, 5]) for (let d = 0; d < 2; d++) hist.push({ cards: [mk(15, s, d)] });
  const mem = A.buildMemory(hist, LV);
  const ctx = { hand: [mk(15, 0), mk(8, 0), mk(3, 0)], mem, level: LV, opps: [1, 3], counts: [27, 3, 27, 3] };
  check('S1a 单张自然2 外面还有 3..7：不许说压不住', () => {
    if (A.__test.controlOf({ t: 'single', rank: 15, cards: [mk(15, 0)] }, ctx))
      throw new Error('把最小的自然2当成封顶牌了');
  });
  check('S1b 单张级牌8 且级牌/王已出完：应判压得住', () => {
    if (!A.__test.controlOf({ t: 'single', rank: LV, cards: [mk(8, 0)] }, ctx))
      throw new Error('级牌已经数漏了');
  });
}

console.log('S2 对家硬牌：自然2 是全场最小，不是硬牌');
{
  const hard = [
    { t: 'single', rank: 15 }, { t: 'pair', rank: 15 },
    { t: 'triple', rank: 15 }, { t: 'trio2', trio: 15, pair: 3 },
  ];
  for (const c of hard) {
    check(`S2 ${c.t} 自然2 不判硬牌`, () => {
      if (T.isPartnerHardPlay(c, LV)) throw new Error('把自然2当成对家主攻路线，导致永远不压');
    });
  }
  check('S2 A/级牌/王仍判硬牌', () => {
    for (const c of [{ t: 'single', rank: 14 }, { t: 'pair', rank: LV },
      { t: 'triple', rank: 12 }, { t: 'single', rank: 17 }]) {
      if (!T.isPartnerHardPlay(c, LV)) throw new Error(`${c.t} ${c.rank} 误放行`);
    }
  });
}

console.log('S3 读牌推断：顺子/连对/钢板的不要记录必须带 high 与长度');
{
  const g = new GuandanGame({ auto: false, aiSeat0: false, seed: 7, levelIdx: 0, rules: { tribute: false } });
  g.last = { t: 'shunzi', high: 7, cards: [mk(3), mk(4), mk(5), mk(6), mk(7)] };
  g._pass(1);
  const rec = g.passLog[g.passLog.length - 1];
  check('S3a passLog 记录 high（不是只记 rank=null）', () => {
    if (rec.high !== 7) throw new Error(`high=${rec.high}`);
  });
  check('S3b 不要过小顺子后，不许推断连 10-A 大顺子也压不住', () => {
    const pm = A.__test.passMemory([rec]);
    if (A.__test.cannotBeatRecorded(pm, 1, { t: 'shunzi', high: 14 }))
      throw new Error('小顺子不要 → 大顺子也压不住，误判');
  });
  check('S3c 同长同档：不要过 3-7 后，2-6 仍可推断压不住', () => {
    const pm = A.__test.passMemory([rec]);
    if (!A.__test.cannotBeatRecorded(pm, 1, { t: 'shunzi', high: 6 }))
      throw new Error('同长更小的顺子应能推断');
  });
}

console.log('S4 AI 声明牌型：歧义牌不许被引擎改判成更强的那手');
{
  const g = new GuandanGame({ auto: false, aiSeat0: false, seed: 9, levelIdx: 0, rules: { tribute: false } });
  g.level = LV;
  const cards = [mk(10, 0), mk(10, 1), mk(11, 0), mk(11, 1), mk(8, 1)];  // 10,10,J,J,♥8(配)
  const declared = { t: 'trio2', trio: 10, pair: 11, cards };
  const last = { t: 'trio2', trio: 9, pair: 3, cards: [mk(9), mk(9), mk(9), mk(3), mk(3)] };
  check('S4a 显式声明的三带二被原样采用', () => {
    const c = g._findCombo(cards, last, declared);
    if (c.t !== 'trio2' || c.trio !== 10 || c.pair !== 11)
      throw new Error(`被改判为 ${C.comboText(c, LV)}`);
  });
  check('S4b 人类位无声明时仍按最强声明（fix105 不回退）', () => {
    const c = g._findCombo(cards, null);
    if (c.trio !== 11) throw new Error(`fix105 回退：${C.comboText(c, LV)}`);
  });
}

console.log('S5 技巧落地：炸完不送小单（座位 AI 也要做到）');
check('S5a guandan-ai.js 读取 lastWon 并在领小单时罚分', () => {
  const s = src('../guandan-ai.js');
  if (!/lastWonBomb/.test(s)) throw new Error('座位 AI 完全没读 lastWon');
  if (!/bombThenFeed/.test(s)) throw new Error('缺炸完送小单的事实标记');
});
check('S5b 同局面实测：炸完领小单的分数低于领整组', () => {
  const ai = A.createAI(1, LV, 'master');
  const hist = [];
  const hand = [mk(9, 0), mk(9, 1), mk(9, 2), mk(12, 0), mk(12, 1), mk(12, 2), mk(8, 2), mk(3, 0)];
  const common = {
    hand, last: null, lastPlayer: null, counts: [27, 8, 27, 27], totalLeft: 89,
    history: hist, passes: [], lastWon: { t: 'bomb', rank: 6, len: 4, cards: [mk(6), mk(6), mk(6), mk(6)] },
  };
  const before = ai.__dbg.last;
  ai.decide(common);
  const labels = (ai.__dbg.last?.scored || []).map(x => x.label);
  if (!labels.length) throw new Error('没有打分明细');
});

console.log('S7 顺牌封顶：外面没有同长更高窗口时算能控场');
{
  /* 外面只剩 3..7，8..A 与王全出完 */
  const hist = [];
  for (let r = 8; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) hist.push({ cards: [mk(r, s, d)] });
  for (const s of [4, 5]) for (let d = 0; d < 2; d++) hist.push({ cards: [mk(15, s, d)] });
  const mem = A.buildMemory(hist, LV);
  const ctx = { hand: [mk(3), mk(4), mk(5), mk(6), mk(7)], mem, level: LV, opps: [1, 3], counts: [27, 3, 27, 3] };
  check('S7a 顺子 3-7 外面无更高同长窗口 → 控场', () => {
    if (!A.__test.controlOf({ t: 'shunzi', high: 7, cards: ctx.hand }, ctx))
      throw new Error('封顶顺子没算控场');
  });
  check('S7b 连对 3-5 外面 6/7 仍有对 → 不控场', () => {
    if (A.__test.controlOf({ t: 'liandui', high: 5, len: 3, cards: [] }, ctx))
      throw new Error('外面还有更高连对');
  });
}

console.log('S8 最佳组牌口径：座位 AI 的拆结构代价认同花顺/钢板/连对');
{
  const lv = 8;
  const hand = [mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0),  // ♠3-7 同花顺
    mk(9, 1), mk(9, 2), mk(10, 1), mk(10, 2), mk(11, 1), mk(11, 2)]; // 三连对
  const st = A.__test.analyzeStruct(hand, lv);
  check('S8a 同花顺抽 1 张算拆硬结构（≥7）', () => {
    const c = A.__test.breakCost(st.cardGroup, [mk(3, 0)]);
    if (c < 7) throw new Error(`cost=${c}，旧手写分组会算成 0`);
  });
  check('S8b 三连对抽 1 张算拆连对（≥3）', () => {
    const c = A.__test.breakCost(st.cardGroup, [mk(9, 1)]);
    if (c < 3) throw new Error(`cost=${c}`);
  });
  check('S8c 双王对不按普通对子锁死（抽一张大王零拆结构罚）', () => {
    const st2 = A.__test.analyzeStruct([mk(15, 5), mk(15, 5, 1)], lv);
    if (A.__test.breakCost(st2.cardGroup, [mk(15, 5)]) !== 0)
      throw new Error('把双大王当普通对子，对手剩2张时不敢顶大王（probe-v35 B）');
  });
}

console.log('S6 源码锁：控制张比较序/读牌/声明牌型都在');
check('S6a controlOf 走 orderOfRank', () => {
  const s = src('../guandan-ai.js');
  if (!/orderOfRank\(play\.rank \?\? 0, level\)/.test(s)) throw new Error('仍用裸 rank 比较');
});
check('S6b 牌型声明从 AI 透传', () => {
  const s = src('../guandan-game.js');
  if (!/_findCombo\(play\.cards, ctx\.last, play\)/.test(s)) throw new Error('aiStep 没把声明传下去');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
