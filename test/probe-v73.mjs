/* ══════════════════════════════════════════════════════════════════
 * probe-v73.mjs — fix73 探针（2026-12-08）
 *
 * 用户这一轮的核心不是"又一条规则"，而是一句方法论质疑：
 *   "感觉这些不断测试发现 bug 来修复规则的做法无穷无尽，没法收敛AI啊"
 * 所以本轮交付两种东西：
 *   ① 三条**结构不变量**（不烧最大炸 / 不为小牌拆真炸同花顺 / 残局不空炸）
 *      ——命中即 keep=false，任何加分都翻不了案（test-invariants.mjs 做全局守卫）；
 *   ② 一个**真根因 bug**：卡牌 id 里"第一副牌的♣3"是 0，minHands 用 `!anchor`
 *      判断，把这张合法牌当成"没有锚牌"，整手退回 ceil(n/4) 粗估——手数账全假。
 *
 * 四张截图：
 *   img4（本轮）：26 张、9 手，刚开局就烧 6 张炸 4（手上最大）  → 不许烧
 *   img1（上轮）：拆 5 张炸出单 A、又在拆同花顺                → 不许拆
 *   img2（上轮）：抽同花顺里的癞子出单张，手数 2→5             → 不许拆
 *   img3（上轮）：残局空放同花顺、剩两张小单                  → 不许空放；剩 1 手时讲清"最后一手不用牌权"
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText, rankOf, isJoker } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { minHands } from '../guandan-teach.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}
function advise1({ hand, lv, last = null, lastPlayer = null, counts, seen = [], free = false }) {
  return advise({
    myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2,
    counts, totalLeft: 108, log: createMatchLog(0, lv), mem: createMemory(lv, 0, hand),
    seen, level: lv, passes: [],
  });
}
const chosen = () => __dbg.last?.usable?.[0] || null;
const hasF = (k) => (chosen()?.facts || []).some(f => f.k === k);

/* ── S0（根因）：手数函数对含♣3 的牌算错 ── */
check('S0 minHands：♣3 的 id 是 0，不能被当成"没有锚牌"退回粗估', () => {
  const two = minHands([mk(3, 0), mk(9, 1)], 15);
  if (two !== 2) throw new Error(`3+9 应 2 手，实得 ${two}`);
  const straight = minHands([mk(3, 0), mk(4, 1), mk(5, 2), mk(6, 3), mk(7, 0)], 15);
  if (straight !== 1) throw new Error(`34567 应 1 手，实得 ${straight}`);
  const pairPlusOne = minHands([mk(3, 0), mk(9, 0), mk(9, 1)], 15);
  if (pairPlusOne !== 2) throw new Error(`99+3 应 2 手，实得 ${pairPlusOne}`);
});

/* ── S1（img4）：刚开局就烧手上最大的炸 ── */
{
  const hand = [
    mk(11, 0), mk(11, 1), mk(11, 2), mk(11, 3),
    mk(8, 1), mk(8, 1, 1), mk(8, 2), mk(8, 2, 1),
    mk(4, 1), mk(4, 3), mk(4, 0), mk(4, 0, 1), mk(4, 2), mk(4, 2, 1),
    mk(7, 0), mk(7, 1),
    mk(13, 3), mk(13, 3, 1),
    mk(10, 3), mk(10, 0), mk(10, 0, 1),
    mk(5, 0), mk(5, 3), mk(5, 2),
    mk(15, 1), mk(12, 3),
  ];
  const r = advise1({ hand, lv: 15, counts: [26, 25, 26, 26],
    last: { t: 'single', rank: 6, cards: [mk(6, 3)] }, lastPlayer: 1 });
  check('S1 img4 开局不许烧手上最大的 6 张炸', () => {
    if (r.combo && r.combo.t === 'bomb' && r.combo.cards.length >= 5)
      throw new Error(`烧了 ${comboText(r.combo, 15)}`);
    if (hasF('bigBombEarly')) throw new Error('选中项带了 bigBombEarly 否决标记');
  });
  check('S1b img4 要讲清"小炸开路、大炸留收官"的账', () => {
    const txt = (r.text || '') + (r.story || []).join('');
    if (!/大炸留收官|最大的一门|留到收官|收官/.test(txt)) throw new Error('没交代大炸为什么留着');
  });
}

/* ── S2（img1）：拆 5 张炸（AAAA+配）出单 A，手上还有同花顺 ── */
{
  const hand = [
    mk(14, 0), mk(14, 1), mk(14, 2), mk(14, 3),
    mk(6, 3), mk(7, 3), mk(8, 3), mk(10, 3), mk(15, 1),
    mk(3, 3), mk(4, 0), mk(5, 2), mk(6, 0), mk(7, 0),
    mk(15, 2), mk(15, 0), mk(13, 0), mk(13, 1), mk(11, 0), mk(11, 1),
    mk(10, 0), mk(10, 1), mk(9, 3), mk(7, 1), mk(6, 1), mk(4, 2), mk(8, 2),
  ];
  const r = advise1({ hand, lv: 15, counts: [27, 25, 25, 27], free: true });
  check('S2 img1 不拆 5 张炸去出单 A', () => {
    if (r.combo && r.combo.t === 'single' && rankOf(r.combo.cards[0]) === 14)
      throw new Error('拆炸出了单 A');
    if (hasF('assetTear')) throw new Error('选中项带了 assetTear 否决标记');
  });
}

/* ── S3（img2）：同花顺靠癞子补，抽癞子出单张 → 手数 2→5 ── */
{
  const hand = [mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0), mk(15, 1),
    mk(11, 1), mk(11, 2), mk(11, 3), mk(6, 2), mk(6, 3)];
  const r = advise1({ hand, lv: 15, counts: [10, 12, 10, 13], seen: [mk(14, 0)],
    last: { t: 'single', rank: 14, cards: [mk(14, 0)] }, lastPlayer: 1 });
  check('S3 img2 不抽同花顺里的癞子出单张（手数会 2→5）', () => {
    const d = chosen();
    if (d?.split && d.split.kind === 'tonghua')
      throw new Error(`拆了同花顺：${comboText(d.p, 15)}（after=${d.after}）`);
    if (hasF('assetTear')) throw new Error('选中项带了 assetTear 否决标记');
    if (d && d.after > 2) throw new Error(`出完还要 ${d.after} 手，比现在多得多`);
  });
}

/* ── S4（img3）：残局空放同花顺，剩两张小单没法跑 ── */
{
  const hand = [mk(6, 2), mk(7, 2), mk(8, 2), mk(10, 2), mk(15, 1), mk(3, 0), mk(9, 3)];
  const r = advise1({ hand, lv: 15, counts: [7, 12, 14, 12], free: true });
  check('S4 img3 残局不空放同花顺（剩下两张小单各要一次牌权）', () => {
    const c = r.combo;
    if (c && c.t === 'tonghua') throw new Error(`空放了 ${comboText(c, 15)}`);
    const d = chosen();
    if (d && d.after >= 2 && (c?.t === 'bomb'))
      throw new Error(`空炸：${comboText(c, 15)}`);
  });
  check('S4b 改走小单时把"剩下的怎么跑"讲清楚', () => {
    const txt = (r.text || '') + (r.story || []).join('');
    if (!/先走小的|小牌先走|留作最后一手|压回来/.test(txt))
      throw new Error(`没讲收尾次序：${txt.slice(0, 120)}`);
  });
}

/* ── S5（img3 对照）：同花顺 + 对7，打完就剩一手 → 出它，并讲"最后一手不用牌权" ── */
{
  const hand = [mk(6, 2), mk(7, 2), mk(8, 2), mk(10, 2), mk(15, 1), mk(7, 0), mk(7, 3)];
  const r = advise1({ hand, lv: 15, counts: [7, 12, 14, 12], free: true });
  check('S5 剩一手能走完时整组先出（手数 2→1）', () => {
    const d = chosen();
    if (!d) throw new Error('没有任何候选');
    if (d.after !== 1) throw new Error(`选中的出完还要 ${d.after} 手`);
  });
  check('S5b 讲清"牌权在手、最后一手直接走完"', () => {
    const txt = (r.text || '') + (r.story || []).join('');
    if (!/最后一手|直接走完/.test(txt)) throw new Error(`没讲收官：${txt.slice(0, 120)}`);
  });
}

/* ── S6：不变量不许被"别的加分"顶翻——唯一合法跟牌照出，但拆炸仍不许 ── */
{
  const hand = [mk(7, 1), mk(7, 2), mk(7, 3), mk(13, 0), mk(13, 1),
    mk(9, 0), mk(3, 0), mk(3, 1), mk(4, 0), mk(4, 1)];
  const r = advise1({ hand, lv: 5, counts: [10, 20, 22, 20],
    last: { t: 'triple', rank: 6, cards: [mk(6, 0), mk(6, 1), mk(6, 2)] }, lastPlayer: 3 });
  /* fix87：旧断言锁死"必须出三个7"，但三带二压三张的官方规则修复后，
   * '777带对3' 走 5 张、after=3（比'三个7'after=4 少一手），得分 36 vs -9，
   * 是更优解。断言改为锁定"三头7的合法跟法 + 不空过 + 不亏手数"。 */
  check('S6 唯一能压且不亏手数 → 出它（空过等于白送牌权）', () => {
    if (r.pass) throw new Error('劝了不要');
    const t = r.combo?.t;
    if (t !== 'triple' && t !== 'trio2')
      throw new Error(`推荐 ${r.combo ? comboText(r.combo, 5) : '不要'}`);
    const head = t === 'trio2' ? r.combo.trio : rankOf(r.combo.cards[0]);
    if (head !== 7) throw new Error(`三头不是7：${comboText(r.combo, 5)}`);
  });
}

console.log(`\nprobe-v73：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
