/* ══════════════════════════════════════════════════════════════════
 * probe-v76.mjs — fix76 探针（2026-12-09）
 *
 * 用户两张截图：
 *   img1「拆三带二是可以的，剩下的对子非常大，级牌对，还有对子刚好可以拿这个收」
 *   img2「多花 5 手还推荐啊，拆了同花顺和顺子太不值得了，和手数思维严重冲突啊」
 *
 * 两条规则的根都在"手数账只做了一半"：
 *   ① gain 在**亏手方向也封顶**（Math.max(-1, ...)）——涨 5 手和涨 1 手同罚 12 分，
 *      炸的"炸完接着走"加分一顶就翻案，提示却能写出"多花 5 手…这手仍推荐它"；
 *   ② 拆结构涨手一律按"劝不要"处理——但整组走三带二、且剩下的硬对能自己
 *      拿回牌权时，这几手是赚得回来的（img1），不该一刀切。
 * 改动：handsDelta 真实增量 + G6 硬否决（≥3 手）+ paybackBigPair 正账与豁免。
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 4;                       // 打 4：级牌 = 4
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}
const advise1 = ({ hand, last = null, counts, free = false }) => advise({
  myHand: hand, mySeat: 0, last, lastPlayer: last ? 1 : null, partnerSeat: 2,
  counts, totalLeft: 108, log: createMatchLog(0, LV), mem: createMemory(LV, 0, hand),
  seen: [], level: LV, passes: [],
});
const chosen = () => __dbg.last?.usable?.[0] || null;
const factsOf = (x) => (x.facts || []).map(f => f.k);
const story = (r) => (r.story || []).join('');

/* ── img1：场上 三个K，只能拿级牌三张去压；拆结构凑三带二但剩下对K ──
 * 用户口径：拆三带二是可以的——出完还剩对K，它自己就是一手稳牌权。 */
const hand1 = [
  mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0),      // ♣4-♣8 同花顺
  mk(3, 3), mk(4, 3), mk(5, 1), mk(6, 3), mk(7, 1),      // 顺子3-7
  mk(7, 2), mk(8, 1), mk(9, 1), mk(10, 0), mk(11, 3),    // 顺子7-J
  mk(12, 0), mk(12, 1), mk(12, 2),                       // 三张Q
  mk(4, 1),                                              // 第 4 张级牌
  mk(13, 3), mk(13, 0),                                  // 对K
  mk(6, 1), mk(6, 2),                                    // 对6
  mk(3, 1), mk(9, 3),                                    // 散3 散9
];
const lastTrioK = { t: 'triple', rank: 13, trio: 13, cards: [mk(13, 0), mk(13, 1), mk(13, 2)] };
{
  const r = advise1({ hand: hand1, last: lastTrioK, counts: { 0: 25, 1: 20, 2: 22, 3: 25 } });
  /* fix88（2026-12-13 用户"三带二压三张不允许啊"）：本场景桌面三个K，
   * 手里没有更大的三张，三带二又不允许跟三张——旧断言"出三带二"作废。
   * 唯一能跟的是 ♣4-8 同花顺，用它跟小牌不划算，正确答案是劝不要。 */
  check('S1（img1）跟三个K：三带二不合法 → 劝不要（同花顺留着）', () => {
    const c = r.combo;
    if (c && c.t === 'trio2') throw new Error(`三带二不能跟三张，仍出 ${comboText(c, LV)}`);
    if (c) throw new Error(`同花顺跟小牌不划算，应劝不要（实际 ${comboText(c, LV)}）`);
  });
  check('S1b 提示要讲清"炸/同花顺留着"，且不许出现非法三带二跟法', () => {
    const t = story(r);
    if (/三个Q带对K|QQQ带对K|三个Q\s*带\s*对K/.test(t))
      throw new Error(`文案把非法三带二当跟法：${t.slice(-160)}`);
    if (!/炸|同花顺/.test(t)) throw new Error(`没讲清手里的硬牌为什么留着：${t.slice(-160)}`);
  });
}

/* ── img2：场上单A、对手 4 张；手牌四张4（级牌炸）+ 癞子同花顺 ──
 * 出四张4 会拆同花顺，手数实涨；用户口径：不值得。 */
const hand2 = [
  mk(4, 0), mk(4, 3), mk(4, 2), mk(4, 1),                // 四张4（♥4 是癞子）
  mk(5, 0), mk(6, 0), mk(7, 0), mk(8, 0),                // ♣5-♣8，癞子补 4 = 同花顺→8
  mk(3, 3), mk(5, 1), mk(6, 3), mk(7, 1),                // 顺子3-7 的 3 5 6 7
  mk(7, 2), mk(8, 1), mk(9, 1), mk(10, 0), mk(11, 3),    // 顺子7-J
  mk(13, 3), mk(13, 0),                                  // 对K
  mk(9, 3), mk(3, 1),                                    // 散9 散3
];
const lastA = { t: 'single', rank: 14, cards: [mk(14, 2)] };
{
  const r = advise1({ hand: hand2, last: lastA, counts: { 0: 22, 1: 4, 2: 13, 3: 20 } });
  check('S2（img2）拆同花顺、手数实涨 ≥3 手的候选不许被选中', () => {
    const c = chosen();
    if (!c) throw new Error('无可用候选');
    if (c.handsDelta >= 3) throw new Error(`首选 ${comboText(c.p, LV)} 手数 +${c.handsDelta}（${__dbg.last.before}→${c.after}）`);
    if (factsOf(c).includes('handsBlowup')) throw new Error(`首选带 handsBlowup：${comboText(c.p, LV)}`);
  });
  check('S2b 提示里不许出现"多花 N 手…仍推荐它"这种自相矛盾的账', () => {
    const t = story(r);
    if (/仍推荐它/.test(t)) throw new Error(`文案自相矛盾：${t.slice(-200)}`);
    const c = chosen();
    if (c && c.handsDelta >= 3 && !/实亏|不划算/.test(t))
      throw new Error(`真的亏手时要写明实亏：${t.slice(-200)}`);
  });
  check('S3（img2 同场景）拆同花顺出炸的候选必须被 G6 拦住', () => {
    const x = (__dbg.last.scored || []).find(q =>
      (q.p.t === 'bomb' || q.p.t === 'tonghua') && q.split && q.split.kind === 'tonghua'
      && q.handsDelta >= 3);
    if (!x) throw new Error('场景里没有"拆同花顺 + 手数涨≥3"的候选，探针失效');
    if (x.keep) throw new Error(`${comboText(x.p, LV)} 手数 +${x.handsDelta} 仍 keep=true`);
    if (!factsOf(x).includes('handsBlowup')) throw new Error('没挂 handsBlowup 理由');
  });
}

/* ── S4：手数真实增量必须能被解释层拿到（不止封顶后的 gain） ── */
{
  const r = advise1({ hand: hand2, last: lastA, counts: { 0: 22, 1: 4, 2: 13, 3: 20 } });
  check('S4 候选项暴露真实 handsDelta，且与 after-before 同口径', () => {
    const list = __dbg.last.scored || [];
    if (!list.length) throw new Error('无候选');
    for (const x of list.slice(0, 12)) {
      if (!Number.isFinite(x.handsDelta)) throw new Error('handsDelta 缺失');
      if (x.handsDelta !== x.after - __dbg.last.before) {
        throw new Error(`${comboText(x.p, LV)} handsDelta=${x.handsDelta} 与 ${__dbg.last.before}→${x.after} 不一致`);
      }
    }
    if (!r) throw new Error('无返回');
  });
}

console.log(`\nprobe-v76：${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
