/* probe-v62.mjs — fix62 探针锁（7 条截图反馈）
 * S1 img3  拆天然同花顺组普通顺子 = 资产降级，坚决劝不要（tearTonghuaNoGain 扩展）
 * S2 img7  中盘领同花顺没托底（打完就没炸、各家牌还多、对家没发力）→ tonghuaHoldMid 劝留
 * S3 img1  跟单牌优先散张（散张9 在场时不出拆组的Q）
 * S4 img4  效率分按牌力校准（index.html effWeak）
 * S5 img5  逐手点评补配合对家三处（guandan-game.js）
 * S6 img6  recapturePair 认"对级牌含逢人配" + story 炸弹完整盘点（explain.js）
 * S7 img2  领出级牌对节制（levelPairLead）
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const B = await import('../coach/brain.js');
const C = await import('../guandan-core.js');
const { mkCard, comboText, legalPlays } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const ctx = (o) => ({ mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: () => 3, level: o.level }, endgame: null, passes: [], ...o });
const dbgScored = () => (B.__dbg && B.__dbg.last && B.__dbg.last.scored) || [];

/* S1 拆同花顺组普通顺子 → 劝不要 + keepTonghua
 * 说明：候选去重会保留"最不碰硬组"的同键候选，纯牌面构造难以生成
 * "拆同花顺的顺子"变体；这里做源码锁（降级判据在 tearTonghuaNoGain 里），
 * 运行时防线同 fix61 的 trio2 行为锁（probe-v61）。 */
check('S1 拆同花顺组普通顺子/连对=资产降级（源码锁）', () => {
  const b = src('../coach/brain.js');
  /* fix63-B：判据里加了癞子同花顺开局禁拆的 wildThHardEarly 分支，正则放宽
   * 到"仍保留 !splitWildAssist 与 shunzi/liandui 降级判据"即可（原意不变）。 */
  if (!/tearTonghuaNoGain = split && split\.kind === 'tonghua' && \(!splitWildAssist \|\| wildThHardEarly\)/.test(b)
      || !/after >= before \|\| p\.t === 'shunzi' \|\| p\.t === 'liandui' \|\| wildThHardEarly/.test(b)) {
    throw new Error('tearTonghuaNoGain 缺降级判据（shunzi/liandui）');
  }
  if (!b.includes('拆成普通${p.t === \'shunzi\' ? \'顺子\' : \'连对\'}')) throw new Error('降级话术缺失');
  if (!b.includes('这手坚决不拆')) throw new Error('降级话术尾巴缺失');
});

/* S2 中盘领同花顺没托底 → tonghuaHoldMid */
check('S2 中盘领同花顺没炸托底+各家牌多 → 劝再观察', () => {
  const LV = 15;
  // 12 张：♥78910J 天然同花顺，其余无炸
  const HAND = [mk(7, 1), mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1),
    mk(14, 0), mk(14, 3), mk(12, 3), mk(10, 0), mk(9, 0), mk(15, 2), mk(17, 4)];
  const r = B.advise(ctx({ myHand: HAND, last: null, lastPlayer: 2,
    counts: [12, 17, 21, 14], totalLeft: 64, seen: [], level: LV }));
  const th = dbgScored().find(x => x.p.t === 'tonghua');
  if (!th) throw new Error('同花顺候选不存在');
  if (!(th.facts || []).some(f => f.k === 'tonghuaHoldMid')) {
    throw new Error(`同花顺候选应带 tonghuaHoldMid（实际 facts=${(th.facts || []).map(f => f.k)}）`);
  }
});

/* S3 跟单牌优先散张 */
check('S3 跟单8散张9在场 → 出9不出拆组的Q', () => {
  const LV = 15;
  const HAND = [mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(9, 2),
    mk(14, 0), mk(13, 3), mk(13, 2), mk(15, 1), mk(14, 3), mk(16, 0)];
  const last = { t: 'single', rank: 8, cards: [mk(8, 0, 1)] };
  const seen = new Array(196).fill(0); seen[mk(8, 0, 1)]++;
  const r = B.advise(ctx({ myHand: HAND, last, lastPlayer: 1,
    counts: [15, 20, 22, 20], totalLeft: 78, seen, level: LV }));
  if (!r.combo || r.combo.t !== 'single' || r.combo.rank !== 9) {
    throw new Error(`跟单8应出散张9（实际：${r.combo ? comboText(r.combo, LV) : '不要'}）`);
  }
});

/* S4 效率分按牌力校准 */
check('S4 效率分按牌力校准（effWeak）', () => {
  const s = src('../index.html');
  if (!/effWeak = pw && pw\.score < 45/.test(s)) throw new Error('effWeak 公式缺失');
  if (!s.includes('效率分已按牌力校准')) throw new Error('效率话术缺牌力校准说明');
});

/* S5 逐手点评配合对家三处 */
check('S5 逐手点评补配合对家评价', () => {
  const s = src('../guandan-game.js');
  if (!s.includes('对家还有 ${pHand.length} 张、牌局还在中盘')) throw new Error('我领出·对家还深 的配合账缺失');
  if (!s.includes('压住对手后牌权在你手')) throw new Error('压对手后·对家接口账缺失');
  if (!s.includes('自家中盘抢权更要掂量')) throw new Error('压对家·深度账缺失');
});

/* S6 recapturePair 认对级牌含逢人配 + 炸弹完整盘点 */
check('S6 对级牌含逢人配可收 + story 炸弹盘点', () => {
  const b = src('../coach/brain.js');
  /* fix77：这门“能收牌权的大对”改成先找具体那门牌（bigPairCard），好在文案里
   * 点名“对2”而不是笼统的“对A/对级牌”——语义不变，断言跟着改成新写法。 */
  const m = b.match(/const bigPairCard = rest[\s\S]{0,400}?\[0\];/)
    || b.match(/const bigPair = rest\.some\(c => \{[\s\S]{0,300}?\}\);/);
  if (!m || /isWildCard\(x, lv\)/.test(m[0])) throw new Error('recapturePair 仍排除逢人配');
  const e = src('../coach/explain.js');
  if (!e.includes('盘点一下，你手上有')) throw new Error('story 炸弹完整盘点缺失');
  if (!e.includes('另有 ${qz} 门')) throw new Error('准炸单列缺失');
});

/* S7 领出级牌对节制 */
check('S7 领出级牌对节制（levelPairLead）', () => {
  const b = src('../coach/brain.js');
  if (!b.includes("k: 'levelPairLead'")) throw new Error('levelPairLead fact 缺失');
  if (!b.includes('级牌对留着收牌权用')) throw new Error('级牌对节制话术缺失');
  // 行为：领出级牌对且有散张小单 → fact 记上
  const LV = 15;
  const HAND = [mk(8, 1), mk(9, 1), mk(10, 1), mk(11, 1), mk(12, 1), mk(3, 0),
    mk(4, 0), mk(5, 0), mk(7, 2), mk(4, 3), mk(15, 2), mk(15, 3), mk(6, 3)];
  B.advise(ctx({ myHand: HAND, last: null, lastPlayer: 2,
    counts: [13, 17, 21, 17], totalLeft: 68, seen: [], level: LV }));
  const prs = dbgScored().filter(x => x.p.t === 'pair' && (x.p.rank ?? 0) === 15);
  if (!prs.length) throw new Error('对级牌候选不存在');
  if (!prs.some(x => (x.facts || []).some(f => f.k === 'levelPairLead'))) {
    throw new Error(`对级牌领出应带 levelPairLead（实际 facts=${prs.map(x => (x.facts || []).map(f => f.k).join('|')).join(' /// ')}）`);
  }
});

/* S8 explain 文案与技巧引用就位 */
check('S8 tonghuaHoldMid 文案与 TIP_REF 就位', () => {
  const e = src('../coach/explain.js');
  if (!e.includes("case 'tonghuaHoldMid'")) throw new Error('factsText 缺 tonghuaHoldMid');
  if (!/tonghuaHoldMid: 'bomb-small-early-big-late'/.test(e)) throw new Error('TIP_REF 缺 tonghuaHoldMid');
});

console.log(`\nprobe-v62：${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
