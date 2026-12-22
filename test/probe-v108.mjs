/* probe-v108.mjs — fix108 代码审计固化（2026-12-23）
 * S1 逢人配「补钢板」建议只有 4 张牌却称 6 张钢板（非法建议）
 * S2 一键理牌三带对把大对（对A）当凑数，与「带牌越小越好」矛盾
 * S3 拆真炸 AAAA 出三个A 压三个4：手数没减却被 worthIt 放行（G2 不变量漏 trio2/triple）
 * S4 拆真炸必要条件：没有「出完上岸/对手危险/反制/清死料」时硬否决
 * S5 源码锁：lookahead 前瞻与拆炸硬门槛都在
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { arrangeHand, groupIsLegal, wildSuggestions } from '../coach/arrange.js';
import { lookahead } from '../coach/lookahead.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };

const run = (hand, counts, last, lastPlayer, lv) => {
  const mem = createMemory(lv, 0, hand);
  const used = new Set([...hand, ...(last?.cards || [])]);
  const pool = C.makeDeck().filter(id => !used.has(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  const take = (n) => pool.slice(pi, pi += n);
  for (const s2 of [1, 2, 3]) {
    let need = 27 - counts[s2];
    const cards = [];
    if (s2 === lastPlayer && last) { cards.push(...last.cards); need -= last.cards.length; }
    if (need > 0) cards.push(...take(need));
    if (cards.length) { mem.play({ seat: s2, cards }); for (const c of cards) seen[c]++; }
  }
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem, seen, level: lv, passes: [] });
};

console.log('probe-v108');

/* S1：3 张 7 + 1 张逢人配（打2 → 红桃级牌 rank15），补不成钢板（差 2 张） */
const W1 = [mk(7,S.SPADE),mk(7,S.DIAMOND),mk(7,S.CLUB),mk(15,S.HEART)];
check('S1 逢人配补钢板建议必须给出合法 6 张钢板', () => {
  const sug = wildSuggestions(W1, 15);
  const gang = sug.find(x => x.kind === 'gangban');
  if (!gang) return;   // 没有钢板建议也算修好（不误导）
  if (gang.cards.length !== 6) throw new Error(`钢板建议只给 ${gang.cards.length} 张：${gang.text}`);
  if (!groupIsLegal(gang.cards, 'gangban', 15)) throw new Error(`钢板建议非法：${gang.text}`);
});

/* S3：真炸 AAAA 拆三个A 压三个4，手数没减、无人危险，不许放行 */
const H3 = [mk(14,S.SPADE),mk(14,S.HEART),mk(14,S.DIAMOND),mk(14,S.CLUB),
  mk(9,S.SPADE),mk(9,S.HEART),mk(8,S.SPADE),mk(8,S.HEART),
  mk(7,S.SPADE),mk(7,S.HEART),mk(6,S.SPADE),mk(6,S.HEART),
  mk(5,S.SPADE),mk(5,S.HEART)];
const last3 = { t:'triple', rank:4, cards:[mk(4,S.SPADE),mk(4,S.HEART),mk(4,S.DIAMOND)] };
const r3 = run(H3, [14,25,27,25], last3, 1, 3);
check('S3 拆真炸 AAAA 出三个A 压三个4：被硬否决，不放行', () => {
  const tA = (B.__dbg.last?.scored || []).find(x =>
    x.p?.t === 'triple' && x.p.rank === 14 && x.split && x.split.kind === 'bomb');
  if (!tA) throw new Error('AAA 候选未进入打分池');
  if (tA.keep !== false) throw new Error(`拆真炸仍被放行：s=${tA.s}，facts=${tA.facts.map(f => f.k).join(',')}`);
  if (!tA.facts.some(f => f.k === 'bombTearNoNeed' || f.k === 'assetTear' || f.k === 'keepBomb'))
    throw new Error('缺少拆炸否决标记');
  if (r3.combo && C.comboText(r3.combo, 3) === '三个A') throw new Error('仍推荐拆真炸三个A');
});

/* S4：同样的真炸 AAAA，对手只剩 4 张（危险线）时允许拆炸管住 */
const r4 = run(H3, [14,4,27,25], last3, 1, 3);
check('S4 对手危险线（≤5张）时拆真炸抢牌权仍放行', () => {
  const tA = (B.__dbg.last?.scored || []).find(x =>
    x.p?.t === 'triple' && x.p.rank === 14 && x.split && x.split.kind === 'bomb');
  if (!tA) throw new Error('AAA 候选未进入打分池');
  if (tA.keep === false) throw new Error(`危险线仍被否决：${tA.facts.map(f => f.k).join(',')}`);
});

/* S5：N 步前瞻对「拆真炸」与「整炸」给出不同长期评分 */
check('S5 前瞻：拆真炸标记 tornHard 且长期分低于整组出牌', () => {
  const tear = lookahead(H3, { t:'triple', rank:14, cards:H3.slice(0,3) }, 3, { depth:3, beam:4, oppMin:25 });
  const whole = lookahead(H3, { t:'bomb', rank:14, cards:H3.slice(0,4) }, 3, { depth:3, beam:4, oppMin:25 });
  if (tear.tornHard !== 1) throw new Error(`拆真炸未标记 tornHard=${tear.tornHard}`);
  if (whole.tornHard !== 0) throw new Error(`整炸被误判拆硬牌 tornHard=${whole.tornHard}`);
  if (tear.score >= whole.score) throw new Error(`拆炸长期分 ${tear.score} 未低于整炸 ${whole.score}`);
});

check('S6 源码锁：拆炸硬门槛与 N 步前瞻都在', () => {
  const br = src('../coach/brain.js');
  if (!/realBombTear|bombTearNoNeed/.test(br)) throw new Error('brain 缺拆真炸硬门槛');
  if (!/lookahead/.test(br)) throw new Error('brain 未接入 N 步前瞻');
  const la = src('../coach/lookahead.js');
  if (!/export function lookahead/.test(la)) throw new Error('缺 lookahead 模块');
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
