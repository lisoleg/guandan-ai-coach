/* probe-v68.mjs — fix68 探针锁（技术实现报告 §8.2/§8.3 的落地）
 * A unseenBeaterCount 缺 rank 不再静默算错
 * B 级牌/王编码审计：无级牌替代判定排王
 * C 反事实账本：同一套口径摆出两条路线的手数/控制张/分数差
 * D 长度护栏与固定种子：超 620 时撤增量行；tip-refs 不再靠随机撞运气
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const C = await import('../guandan-core.js');
const B = await import('../coach/brain.js');
const { mkCard, comboText } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 15;
const ctx = (o) => ({ mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: (s) => (o.counts || [])[s] ?? 27, level: LV },
  endgame: null, passes: [], level: LV, seen: [], ...o });

/* ── A 缺 rank 的裸 combo 不再静默算出 84 ── */
{
  check('A1 unseenBeaterCount 缺 rank 时按牌面补齐，与完整 combo 一致', () => {
    const c = mk(14, 0);
    const full = B.unseenBeaterCount({ t: 'single', rank: 14, cards: [c] }, [], [], LV);
    const bare = B.unseenBeaterCount({ t: 'single', cards: [c] }, [], [], LV);
    if (full !== bare) throw new Error(`补齐后 ${bare} ≠ 完整 combo ${full}`);
    if (!Number.isFinite(bare) || bare > 20) throw new Error(`仍算出荒唐值 ${bare}`);
  });
  check('A2 缺陷修复来自 brain.js 显式补齐（非测试侧绕过）', () => {
    const s = src('../coach/brain.js');
    if (!/rankOf\(combo\.cards\.find/.test(s))
      throw new Error('brain.js 缺 fix68 的 rank 补齐逻辑');
    if (!/rankVal\(fixed, lv\)/.test(s)) throw new Error('补齐值没进 rankVal');
  });
}

/* ── B 级牌/王同槽（rankOf(joker)=15）审计 ── */
{
  check('B1 levelInRun 的无级牌替代判定排除王', () => {
    const s = src('../coach/brain.js');
    const m = s.match(/const altNoLv = top\.some\(q => q !== p && q\.t === p\.t\s*\n\s*&& ([^\n]+)/);
    if (!m) throw new Error('找不到 altNoLv 判定');
    if (!/!isJoker\(c\)/.test(m[1])) throw new Error(`替代判定仍把王当级牌：${m[1]}`);
  });
  check('B2 核心牌型顺序未被改动（顺子仍压不过炸弹）', () => {
    const shunzi = { t: 'shunzi', high: 14, len: 5, cards: [mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(14,0)] };
    const bomb = { t: 'bomb', rank: 7, len: 4, cards: [mk(7,0),mk(7,1),mk(7,2),mk(7,3)] };
    if (C.canBeat(shunzi, bomb, LV)) throw new Error('顺子压过了炸弹');
    if (!C.canBeat(bomb, shunzi, LV)) throw new Error('炸弹压不过顺子');
  });
}

/* ── C 反事实账本：两条路线同一口径 ── */
{
  const H = [mk(3,0), mk(3,2), mk(4,1), mk(5,1), mk(6,1), mk(7,1), mk(9,0), mk(9,2),
             mk(11,0), mk(12,0), mk(13,0), mk(14,0), mk(15,1), mk(8,2), mk(10,2)];
  const r = B.advise(ctx({ myHand: H, last: null, lastPlayer: -1,
    counts: [15,14,14,15], totalLeft: 58 }));
  check('C1 多候选的普通出牌给出账本对照行', () => {
    const txt = (r.story || []).join('');
    if (!/账本：/.test(txt)) throw new Error('没有账本行：' + txt.slice(0, 120));
    if (!/差\s*\d+\s*分/.test(txt)) throw new Error('账本没给分数差');
    if (!/\d+手\/压\d+[张门]/.test(txt)) throw new Error('账本没给手数/外部压力账');
  });
  check('C2 账本数字与实际选中/备选一致', () => {
    const u = B.__dbg.last.usable;
    if (u.length < 2) throw new Error('场景没产生次优候选');
    const txt = (r.story || []).join('');
    /* fix73：顺子/连对这类没有"同型反压门数"的牌型，账本按 grace 省略 /压 段
     * （不再整行丢弃）——这里按"手数"校验，压门数只对单张/对子要求。 */
    if (!txt.includes(`${u[0].after}手`)) throw new Error(`账本首选手数 ${u[0].after} 没出现`);
    if (!txt.includes(`${u[1].after}手`)) throw new Error(`账本备选手数 ${u[1].after} 没出现`);
    const gap = Math.round(u[0].s - u[1].s);
    if (!txt.includes(`差 ${gap} 分`)) throw new Error(`账本分差应为 ${gap}`);
  });
  check('C3 过长的增量信息不会把提示顶破 620 字', () => {
    const txt = (r.story || []).join('');
    if (txt.length > 620) throw new Error(`提示 ${txt.length} 字超护栏`);
    const e = src('../coach/explain.js');
    if (!/while \(out\.length > 3 && out\.join\(''\)\.length > 620\) out\.pop\(\)/.test(e))
      throw new Error('explain 缺超长裁剪护栏');
  });
}

/* ── D 测试稳定性 ── */
{
  check('D1 tip-refs 三局牌运固定，不再靠随机撞运气', () => {
    const s = src('./test-tip-refs.mjs');
    if (!/const SEEDS = \[/.test(s)) throw new Error('没有固定种子表');
    if (!/seed: SEEDS\[g\]/.test(s)) throw new Error('GuandanGame 没用固定种子');
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
