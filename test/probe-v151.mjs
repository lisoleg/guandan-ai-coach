/* probe-v151.mjs —— fix151 双逢人配不许凑普通对子（对级牌），双配手里有配炸时必走配炸
 * 场景来自用户截图（2027-01-02 14:17，打4）：左手AI 18张含两张 ♥4 逢人配、
 * ♥J♦J♦J♠J、♥5♦5♦5♠K♠K、♦9♠9、♦7♠7、♠Q♠10♦6；对手领对K/对A，
 * 手里 JJJJ 炸弹触发 passScore=-999，旧码把两张逢人配凑「对级牌」甩出。
 * 另锁三条保护：fix133 单张逢人配红线、probe-v104 S3 天然炸红线、收官出完豁免。
 * 用法：node test/probe-v151.mjs
 */
import * as C from '../guandan-core.js';
import * as A from '../guandan-ai.js';

const LV = 4; // 打 4 → 红桃4 为逢人配
const c = (r, s, d = 0) => C.mkCard(r, s, d);
const H = 1, S = 0, D = 2, K = 3;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function aiDecide(seat, hand, counts, last, lastPlayer, lv = LV) {
  const ai = A.createAI(seat, lv, 'hard');
  return ai.decide({
    hand, last, lastPlayer, nextSeat: (seat + 1) % 4,
    nextCount: counts[(seat + 1) % 4], counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), history: [], passes: [],
  });
}

/* 截图左手AI 18 张精确手牌 */
const handShot = [
  c(4,H,0), c(4,H,1),
  c(11,H,0), c(11,D,0), c(11,D,1), c(11,S,0),
  c(5,H,0), c(5,D,0), c(5,D,1), c(13,S,0), c(13,S,1),
  c(9,D,0), c(9,S,0),
  c(7,D,0), c(7,S,0),
  c(12,S,0), c(10,S,0), c(6,D,0),
];
const cntShot = [11, 10, 25, 18];

/* ── ITEM-1：对手领对K、我握双配+JJJJ → 必须配成 4 张炸，绝不出双配对级牌 ── */
check('ITEM-1 双配+JJJJ 跟对K → 配成 4 张炸（旧码出「对级牌」双配挥霍）', () => {
  const last = { t: 'pair', rank: 13, cards: [c(13, H, 0), c(13, D, 0)] };
  const p = aiDecide(3, handShot, cntShot, last, 2);
  assert(p && p.t === 'bomb' && p.len === 4 && p.cards.some(x => C.isWildCard(x, LV)),
    `应出含逢人配的 4 张炸，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
  const txt = (p.why || []).join('|');
  assert(/4 张炸|配成/.test(txt) && !/别一次就交出去/.test(txt),
    `解释应给正当配炸账、不许自相矛盾，实际：${txt}`);
});

/* ── ITEM-2：对手领对A 同样必须配炸，不许双配对级牌 ── */
check('ITEM-2 跟对A 同样配炸压制，不烧双配凑对级牌', () => {
  const last = { t: 'pair', rank: 14, cards: [c(14, H, 0), c(14, D, 0)] };
  const p = aiDecide(3, handShot, cntShot, last, 2);
  assert(p && p.t === 'bomb' && p.len === 4 && p.cards.some(x => C.isWildCard(x, LV)),
    `应出含逢人配的 4 张炸，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

/* ── ITEM-3：fix133 回归——单张逢人配当单级牌仍被硬封 ── */
check('ITEM-3 单张逢人配当单级牌仍硬封（fix133 不回退）', () => {
  const hand = [c(4,H,0), c(5,0), c(7,0), c(10,0), c(12,0), c(3,0)];
  const last = { t: 'single', rank: 13, cards: [c(13, 0)] };
  const p = aiDecide(0, hand, [6, 20, 20, 20], last, 1);
  assert(!(p && p.cards.some(x => C.isWildCard(x, LV))),
    `单张逢人配不该出，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

/* ── ITEM-4：probe-v104 S3 回归——天然 8888 + 单配，对手剩7领三张必须过 ── */
check('ITEM-4 天然炸+单配不许乱开（probe-v104 S3 红线）', () => {
  const hand = [c(8,0), c(8,1), c(8,2), c(8,3), c(4,1), c(6,2), c(10,1), c(12,2), c(14,3)];
  const last = { t: 'triple', rank: 3, cards: [c(3,0), c(3,1), c(3,2)] };
  const p = aiDecide(0, hand, [20, 7, 0, 20], last, 1);
  assert(p === null, `应过牌不拆/乱开天然炸，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

/* ── ITEM-5：双配豁免——这手出完就走完时允许双配凑对子 ── */
check('ITEM-5 双配对子直接出完就走完 → 放行', () => {
  const hand = [c(4,H,0), c(4,H,1), c(9,0), c(9,1)];
  const last = { t: 'pair', rank: 3, cards: [c(3,0), c(3,2)] };
  const p = aiDecide(0, hand, [4, 20, 20, 20], last, 1);
  assert(p && p.cards.length === 4, `一手走完应放行，实际 ${p ? C.comboText(p, LV) : '(pass)'}`);
});

console.log(`\nprobe-v151: ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
