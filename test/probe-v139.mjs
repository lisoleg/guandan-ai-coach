/* probe-v139.mjs — fix139（2027-01-01 全面代码审查第二轮）
 * 审查发现的真实 bug：
 *  ① guandan-ai.js buildMemory.left 对越界 rank（0/1/2）返回 8（8-0-0），
 *     leftoverContestable 的炸弹分支 `[...Array(16).keys()].some(r => mem.left(r) >= c.len)`
 *     因 r=0 恒为 8 → 任何炸弹都判"外面接得住"，残局两手链的炸弹封顶判断失效；
 *     且该分支不比点数，外面 4 张 3 的小炸也被当成能压 4 张 5 的炸。
 *  ② guandan-ai.js controlOf 顺牌窗口低端扫到 r=2（23456/223344 的 2 编码是 rank 15），
 *     旧 mem.left(2) 返回 8 → 23456 窗口永远"外面凑得齐"；修后须映射回 15。
 *  ③ guandan-game.js 三处 oppMin 直接 Math.min(hands[1],hands[3])：已走完（0 张）的对手
 *     被当成"对手快走完了"→ 让牌判定 must、复盘 _betterPlay 鼓励开炸。
 *  ④ 文案错字「这一型都接过不」→「都接不住」（coach/brain.js 与 guandan-ai.js 两处）。
 *  ⑤ coach/tracker.js 同花顺威胁花色名 2/3 写反（core SUIT：2=方块 3=梅花）。
 *  ⑥ guandan-teach.js memoryTip 对子分支级牌对子重复计数（与 fix138 unseenBeaterCount 同源）。
 *
 * 用法：node test/probe-v139.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as C from '../guandan-core.js';
import { buildMemory, __test as AI } from '../guandan-ai.js';
import { __test as GAME } from '../guandan-game.js';
import { cardTracker, trackerLines } from '../coach/tracker.js';
import { memoryTip } from '../guandan-teach.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

console.log('probe-v139');

/* ── Z1 mem.left 越界 rank 一律 0 ── */
check('ITEM-Z1 mem.left(0/1/2)=0（旧版 8）；合法点数仍正确', () => {
  const mem = buildMemory([], 15);
  assert.equal(mem.left(0, []), 0, `left(0)=${mem.left(0, [])}`);
  assert.equal(mem.left(1, []), 0, `left(1)=${mem.left(1, [])}`);
  assert.equal(mem.left(2, []), 0, `left(2)=${mem.left(2, [])}`);
  assert.equal(mem.left(15, []), 8, '自然2 应 8 张');
  assert.equal(mem.left(3, []), 8, '3 应 8 张');
});

/* ── Z2 炸弹 leftoverContestable：外面全空 / 只有小炸 / 有更大炸 ── */
function bombMem(rest, keep) {
  const hand = [...rest, ...keep];
  const hist = [];
  for (const c of C.makeDeck()) if (!hand.includes(c)) hist.push({ cards: [c] });
  return buildMemory(hist, 15);
}
check('ITEM-Z2 炸弹封顶：外面全空→false；只有小炸3→false；有更大炸6→true', () => {
  const rest = [mk(5, 0), mk(5, 1), mk(5, 2), mk(5, 3)];
  const m1 = bombMem(rest, [mk(3, 0)]);
  assert.equal(AI.leftoverContestable(rest, 15, m1, [1, 3], [4, 1, 0, 1]), false, '外面全空，4张5炸应判接不住');
  const m2 = bombMem(rest, [mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3)]);
  assert.equal(AI.leftoverContestable(rest, 15, m2, [1, 3], [4, 4, 0, 0]), false, '外面只有小炸3，压不了5炸');
  const m3 = bombMem(rest, [mk(6, 0), mk(6, 1), mk(6, 2), mk(6, 3)]);
  assert.equal(AI.leftoverContestable(rest, 15, m3, [1, 3], [4, 4, 0, 0]), true, '外面有更大炸6，应判接得住');
});

/* ── Z3 controlOf A2345 顺子封顶（窗口 r=2 映射回 rank 15） ── */
check('ITEM-Z3 controlOf A2345：外面无牌→封顶 true（旧版 mem.left(2)=8 恒 false）', () => {
  const r4 = [mk(14, 0), mk(15, 1), mk(3, 2), mk(4, 3), mk(5, 0)];
  const h4 = [...r4, mk(7, 0)];
  const hist = [];
  for (const c of C.makeDeck()) if (!h4.includes(c)) hist.push({ cards: [c] });
  const mem = buildMemory(hist, 6);
  const play = { t: 'shunzi', high: 5, lowAce: true, cards: r4 };
  assert.equal(AI.controlOf(play, { hand: h4, mem, level: 6, opps: [1, 3], counts: [6, 0, 0, 0], pm: null }), true);
});

/* ── Z4 oppMinOf：已走完的对手不算威胁 ── */
check('ITEM-Z4 oppMinOf 排除 0 张对手：一家走完→看另一家；全走完→99', () => {
  const h = (n) => new Array(n).fill(0);
  assert.equal(GAME.oppMinOf([h(5), h(0), h(2), h(10)]), 10, '右手走完，左手10张→oppMin=10');
  assert.equal(GAME.oppMinOf([h(5), h(0), h(2), h(0)]), 99, '对手都走完→99');
  assert.equal(GAME.oppMinOf([h(5), h(3), h(2), h(10)]), 3, '正常取小');
});

/* ── Z5 文案错字不再出现 ── */
check('ITEM-Z5 源码不再含「接过不」错字（brain.js / guandan-ai.js）', () => {
  for (const f of ['coach/brain.js', 'guandan-ai.js']) {
    const s = readFileSync(join(ROOT, f), 'utf8');
    assert(!s.includes('接过不'), `${f} 仍有「接过不」`);
  }
});

/* ── Z6 tracker 同花顺威胁花色名与 core SUIT 一致 ── */
check('ITEM-Z6 方块同花顺威胁显示「方块」不是「梅花」', () => {
  const seen = new Array(196).fill(0);
  // 方块(suit=2) 3..7 两副各一张全现形 → 方块 3→7 五连现形，need=0
  for (let r = 3; r <= 7; r++) { seen[mk(r, 2, 0)] = 1; seen[mk(r, 2, 1)] = 1; }
  const t = cardTracker({ seen, myHand: [], level: 15, counts: [27, 27, 27, 27] });
  assert(t.tonghuaThreat && t.tonghuaThreat.suit === 2, '应识别方块 3→7 威胁');
  const lines = trackerLines(t, 15).join('\n');
  assert(lines.includes('方块'), `缺「方块」：${lines}`);
  assert(!lines.includes('梅花'), `误标「梅花」：${lines}`);
});

/* ── Z7 memoryTip 对子：级牌对子计入（不重复后仍正确） ── */
check('ITEM-Z7 memoryTip 对5：外面只剩 2 张级牌3 → 不误报"没有更大的对子"；级牌出光才报', () => {
  // 打3（level=3）；除 2 张级牌3（黑桃/梅花）外全部标已出
  const seen = new Array(196).fill(0);
  for (const c of C.makeDeck()) {
    if (C.isJoker(c)) { seen[c] = 1; continue; }
    if (C.rankOf(c) === 3) { if (c === mk(3, 0, 0) || c === mk(3, 2, 0)) continue; seen[c] = 1; continue; }
    seen[c] = 1;
  }
  const combo = { t: 'pair', rank: 5, cards: [mk(5, 0), mk(5, 1)] };
  const r1 = memoryTip(combo, seen, [], 3);
  assert.equal(r1, null, `外面还有对级牌3，不该下"没有更大对子"结论：${r1}`);
  // 再把两张级牌也出掉 → 外面一张不剩 → 应下结论
  seen[mk(3, 0, 0)] = 1; seen[mk(3, 2, 0)] = 1;
  const r2 = memoryTip(combo, seen, [], 3);
  assert(typeof r2 === 'string' && r2.includes('没有更大的对子'), `级牌出光后应下结论：${r2}`);
});

console.log(`probe-v139 结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
