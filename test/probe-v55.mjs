/* ══════════════════════════════════════════════════════════════════
 * probe-v55.mjs — fix55 探针（2026-11-30）
 * 用户七条反馈：大亏手压牌 / 烧王 / 全硬牌开炸 / 牌力公式（19分、5分、28分）
 * 重点锁定 fix55-E 牌力公式四处修复与 wildLockedByTonghua 豁免。
 * ══════════════════════════════════════════════════════════════════ */
import assert from 'node:assert';
import { mkCard } from '../guandan-core.js';
import { handPower, countBombs, wildLockedByTonghua } from '../coach/tactics.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}

/* ── S1（fix55-E）：天牌手——♠9-K 同花顺 + 6♠×2+6♥癞子+6♦ 炸6 + 三个4带对8。
 * 修复前 28 分（同花顺里的牌被当小孤张扣、hands 折算压分），用户："这个牌力该是满分吧" */
const TIAN = [
  mk(6, 2), mk(6, 2, 1), mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2), mk(13, 2),
  mk(4, 1), mk(4, 3), mk(4, 0), mk(6, 1), mk(6, 3), mk(8, 1), mk(8, 3),
];
check('S1 天牌手（同花顺+炸弹+三带二）牌力 ≥85 且判主攻', () => {
  const p = handPower(TIAN, 6);
  assert(p.score >= 85, `得分 ${p.score}（应 ≥85）`);
  assert(p.role === 'lead', `角色 ${p.role}（应 lead）`);
  assert(p.singles === 0, `散张 ${p.singles}（同花顺/炸弹里的牌不该算散张）`);
});

/* ── S2（fix55-E）：癞子配同花顺+准炸手（修复前 19 分档） */
const HARD2 = [
  mk(6, 2), mk(6, 2, 1),                 // 红桃癞子×2
  mk(9, 2), mk(10, 2), mk(11, 2),        // ♥9-J（癞子补 8 或 K 成同花顺）
  mk(4, 1), mk(4, 3), mk(4, 0),          // 三个4（+癞子=准炸）
  mk(6, 1), mk(6, 3),                    // 级牌 ♣6 ♦6
  mk(13, 1),                             // ♣K
];
check('S2 癞子天牌手牌力 ≥50（旧版 19；arrange 癞子给炸不给顺是遗留取舍）', () => {
  const p = handPower(HARD2, 6);
  assert(p.score >= 50, `得分 ${p.score}（应 ≥50，旧版 19）`);
});

/* ── S3（fix55-E）：散小牌对照——不能被修复抬高 */
const WEAK = [mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 3), mk(7, 0),
  mk(9, 1), mk(10, 2), mk(11, 3), mk(12, 0), mk(13, 1)];
check('S3 散小牌对照牌力 ≤15（不许修过头）', () => {
  /* fix111：旧 WEAK 在现行顺牌口径下其实能排两条五连顺（2 手、0 散张），
   * 不是散小牌；换成真·零顺子零对子散小牌对照，防止弱牌被修过头。 */
  const SCATTER = [mk(3, 0), mk(4, 1), mk(6, 3), mk(7, 0), mk(9, 1), mk(10, 2), mk(12, 0), mk(13, 1), mk(14, 2)];
  const p = handPower(SCATTER, 6);
  assert(p.score <= 15, `得分 ${p.score}（应 ≤15）`);
  assert(p.role === 'support', `角色 ${p.role}（应 support）`);
});

/* ── S4（fix55-E）：wildLockedByTonghua——已有天然同花顺的花色不锁癞子 */
check('S4 天然同花顺在手时癞子不被锁（准炸可算）', () => {
  assert(wildLockedByTonghua(TIAN, 6) === false,
    '♠9-K 天然同花顺在手，癞子不该被锁去再造一条顺');
});
check('S5 恰缺一张且无天然顺时仍锁（防癞子两用）', () => {
  const H = [mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2), mk(6, 2), mk(6, 1), mk(3, 0)];
  assert(wildLockedByTonghua(H, 6) === true,
    '♥9-J-Q-K + ♥6癞子恰缺一张 → 癞子补同花顺（口径不变）');
});

/* ── S6（fix55-E）：中牌手（截图6，修复前 5 分） */
const MID = [
  mk(8, 2), mk(4, 1), mk(5, 1), mk(6, 2), mk(11, 1), mk(11, 3), mk(12, 2), mk(12, 3),
  mk(13, 1), mk(13, 2), mk(3, 1), mk(3, 2), mk(3, 3), mk(9, 2), mk(10, 2), mk(7, 2),
  mk(14, 0), mk(6, 1), mk(8, 1), mk(8, 3), mk(3, 0),
];
check('S6 中牌手（连对J-K+333+癞子）牌力 ≥45', () => {
  const p = handPower(MID, 8);
  assert(p.score >= 45, `得分 ${p.score}（应 ≥45，旧版 5）`);
});


/* ── fix56（2026-11-30，"我有两个同花顺啊，为什么说我只有一个炸弹"）：
 * countBombs 旧版只数 4 同点+准炸——同花顺从没进过炸弹数。 */
const H56 = [
  mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1),        // ♥7-10（+癞子成顺）
  mk(5, 3), mk(6, 3), mk(8, 3), mk(9, 3),         // ♠5,6,8,9（+癞子补7）
  mk(15, 1), mk(15, 1, 1),                         // 红桃癞子×2（打2）
  mk(8, 0), mk(8, 2), mk(8, 3, 1),                // 三个8
  mk(10, 0), mk(11, 0), mk(12, 0), mk(13, 0), mk(14, 0),  // ♦10-A 天然顺
  mk(5, 0), mk(5, 2), mk(15, 4),
];
check('S7 天然硬资产=2（天然顺+8888真炸），癞子补顺按 fix58-8 不计入', () => {
  const p = handPower(H56, 15);                    // 打2：级牌 rank=15
  assert(p.bombs === 2, `炸弹数 ${p.bombs}（fix58-8 只数天然：♣10-A 同花顺+8888 真炸=2）`);
  assert(p.text.includes('炸弹'), `文案未点明炸弹：${p.text}`);
});
check('S8 癞子顺与准炸互斥（癞子被顺用尽后不准炸，且癞子顺不再计入炸弹数）', () => {
  const H = [mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1),
    mk(4, 0), mk(4, 2), mk(4, 3), mk(15, 1)];
  assert(countBombs(H, 15) === 0, `fix58-8 口径应只数天然=0（实际 ${countBombs(H, 15)}）`);
  assert(countBombs(H, 15, { realOnly: true }) === 0, 'realOnly 全是潜力应为 0');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
