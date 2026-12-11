/* probe-v84.mjs — fix84：连对四连、钢板三组以上的合法拆法
 *
 * 官方规则（江苏2017/世界掼牌2025 同口径）：
 *   - 三连对必须且只能是 3 对，四连对不能整出；223344 / AA2233 是合法最小三连对。
 *   - 钢板（二连三）必须且只能是 2 组三张，三组以上不能整出；AAA222 / 222333 合法。
 * 因此 4 连对要拆成 3 连对 + 1 对；3 组钢板要拆成 2 组钢板 + 1 组三张；
 * 4 组钢板要拆成 2 副钢板（不是 1 副钢板 + 2 个散三张）。
 *
 * 实测缺陷：arrangeHand 旧版先抽连对且窗口只扫 3..A，
 *   333444555 → 连对 334455 + 3 张散牌（4 手），而 estimateHands 算 2 手；
 *   333444555666 → 1 连对 + 4 张散牌（5 手），而不是 2 副钢板（2 手）；
 *   AAA222 / AA2233 的跨牌序特例也被漏掉，前后台账目不一致。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { arrangeHand } from '../coach/arrange.js';
import { structuralHit } from '../coach/hand-view.js';
import { minHands } from '../guandan-teach.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15; // 打2；自然2(rank15)是级牌，♥2 是逢人配，一律不用 ♥ 避免干扰
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const kinds = (h) => arrangeHand(h, LV).groups.map(g => g.kind);
const shape = (h) => arrangeHand(h, LV).groups
  .map(g => `${g.kind}:${g.cards.map(c => C.rankOf(c)).join('')}`).join(' | ');

console.log('probe-v84');

/* 33445566：4 连对 —— 只能拆成三连对 + 一对 */
const H4 = [3, 4, 5, 6].flatMap(r => [mk(r, 0), mk(r, 2)]);
/* 333444555：3 组钢板 —— 只能拆成钢板 + 三张 */
const H3 = [3, 4, 5].flatMap(r => [mk(r, 0), mk(r, 2), mk(r, 3)]);
/* 333444555666：4 组钢板 —— 拆成两副钢板 */
const H4G = [3, 4, 5, 6].flatMap(r => [mk(r, 0), mk(r, 2), mk(r, 3)]);
/* 跨牌序特例：AAA222 钢板、AA2233 连对、222333 钢板 */
const H_A2 = [14, 15].flatMap(r => [mk(r, 0), mk(r, 2), mk(r, 3)]);
const H_AA2233 = [14, 15, 3].flatMap(r => [mk(r, 0), mk(r, 2)]);
const H_222333 = [15, 3].flatMap(r => [mk(r, 0), mk(r, 2), mk(r, 3)]);

check('S1 四连对/三组钢板不是合法一手（枚举只出三连对、两组钢板）', () => {
  const ld = C.enumerateCombos(H4, 'liandui', LV);
  if (ld.some(c => c.len !== 3)) throw new Error(`四连对被枚举：${ld.map(c => c.len)}`);
  const gb = C.enumerateCombos(H3, 'gangban', LV);
  if (gb.some(c => c.len !== 2)) throw new Error(`三组钢板被枚举：${gb.map(c => c.len)}`);
});

check('S2 四连对拆成三连对+一对，手数 2', () => {
  const ks = kinds(H4);
  if (ks.filter(k => k === 'liandui').length !== 1 || ks.filter(k => k === 'pair').length !== 1)
    throw new Error(`实际分组：${shape(H4)}`);
  if (C.estimateHands(H4, LV) !== 2) throw new Error(`estimateHands=${C.estimateHands(H4, LV)}`);
});

check('S3 三组钢板拆成钢板+三张，不再误记成三连对+散牌', () => {
  const ks = kinds(H3);
  if (ks.filter(k => k === 'gangban').length !== 1 || ks.filter(k => k === 'triple').length !== 1)
    throw new Error(`实际分组：${shape(H3)}`);
  if (ks.includes('liandui') || ks.includes('single'))
    throw new Error(`仍被拆成连对/散牌：${shape(H3)}`);
  if (C.estimateHands(H3, LV) !== 2) throw new Error(`estimateHands=${C.estimateHands(H3, LV)}`);
});

check('S4 四组钢板拆成两副钢板，不是一副钢板+两个散三张', () => {
  const ks = kinds(H4G);
  if (ks.filter(k => k === 'gangban').length !== 2 || ks.length !== 2)
    throw new Error(`实际分组：${shape(H4G)}`);
  if (C.estimateHands(H4G, LV) !== 2) throw new Error(`estimateHands=${C.estimateHands(H4G, LV)}`);
});

check('S5 整组钢板不算拆结构（structure 账不罚）', () => {
  const st = structuralHit(H3, [mk(3, 0), mk(3, 2), mk(3, 3), mk(4, 0), mk(4, 2), mk(4, 3)], LV);
  if (st.penalty !== 0 || st.hard || st.kind !== 'gangban')
    throw new Error(`整组钢板仍被判拆：${JSON.stringify(st)}`);
});

check('S6 AAA222 钢板 / AA2233 连对 / 222333 钢板都按一手算', () => {
  const a2 = arrangeHand(H_A2, LV).groups;
  if (a2.length !== 1 || a2[0].kind !== 'gangban') throw new Error(`AAA222：${shape(H_A2)}`);
  if (C.estimateHands(H_A2, LV) !== 1) throw new Error(`AAA222 estimate=${C.estimateHands(H_A2, LV)}`);
  const aa = arrangeHand(H_AA2233, LV).groups;
  if (aa.length !== 1 || aa[0].kind !== 'liandui') throw new Error(`AA2233：${shape(H_AA2233)}`);
  if (C.estimateHands(H_AA2233, LV) !== 1) throw new Error(`AA2233 estimate=${C.estimateHands(H_AA2233, LV)}`);
  const g23 = arrangeHand(H_222333, LV).groups;
  if (g23.length !== 1 || g23[0].kind !== 'gangban') throw new Error(`222333：${shape(H_222333)}`);
  if (C.estimateHands(H_222333, LV) !== 1) throw new Error(`222333 estimate=${C.estimateHands(H_222333, LV)}`);
});

check('S7 源码锁：钢板先于连对，且有多组前瞻拆法', () => {
  const src = readFileSync(new URL('../coach/arrange.js', import.meta.url), 'utf8');
  const gi = src.indexOf('// ⑤ 钢板'), li = src.indexOf('// ⑥ 连对');
  if (gi < 0 || li < 0 || gi > li) throw new Error('钢板循环没有位于连对之前');
  if (!/function bestGangPair\(m\)/.test(src)) throw new Error('缺三组以上钢板的前瞻拆法');
  const core = readFileSync(new URL('../guandan-core.js', import.meta.url), 'utf8');
  if (!/cnt\[14\] >= 3 && cnt\[15\] >= 3/.test(core)) throw new Error('手数估算漏掉 AAA222');
  if (!/cnt\[14\] >= 2 && cnt\[15\] >= 2 && cnt\[3\] >= 2/.test(core)) throw new Error('手数估算漏掉 AA2233');
});

check('S8 三组钢板的建议不再说「拆三连对」', () => {
  const r = B.advise({
    myHand:H3, mySeat:0, last:null, lastPlayer:null, partnerSeat:2, level:LV,
    counts:[9,10,10,10], totalLeft:39, log:createMatchLog(0,LV),
    mem:createMemory(LV,0,H3), seen:[], passes:[], endgame:null,
  });
  if (!r.combo || r.combo.t !== 'gangban') throw new Error(`首选不是钢板：${r.combo ? C.comboText(r.combo, LV) : '不要'}`);
  const brk = B.__dbg.last.brk;
  if (brk && /连对/.test(String(brk))) throw new Error(`仍把钢板标成拆连对：${brk}`);
});

check('S9 炸弹与顺子争牌时不整炸（8888+7 9 10 J 估 2 手不是 5 手）', () => {
  const lv = 12; // 打Q
  const h = [mk(7, 1), mk(8, 2), mk(8, 1), mk(8, 1), mk(8, 3), mk(10, 2), mk(11, 0), mk(9, 0)];
  const es = C.estimateHands(h, lv);
  const ex = minHands(h, lv, { budget: 60000 });
  if (es !== 2 || ex !== 2) throw new Error(`估 ${es} / 精 ${ex}，应为 2/2`);
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
