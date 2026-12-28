/* probe-v131.mjs — fix131（2026-12-29，用户"打J没必要啊，你自己也矛盾了，
 * 拆了钢板，让对家继续走单牌就好啊"）
 *
 * 三处真实缺陷：
 * ① fix128 回归：noNewOrphans 只验"残余成员有无孤张"，钢板抽一张 J 后
 *    残余 JJQQQ 重排成「对J+三张Q」各有归宿 → 被误判零拆损，keepLiandui
 *    −150 硬红线被短路；整组资产（钢板/三连对）必须整着保住。
 * ② ④ 压对家 soft 让牌被 best.s < 30 阈值顶掉：对家剩 ≤3 张正推进时，
 *    拆整组压他不能被软账放行。
 * ③ explain.js 文案自相矛盾：structHit gap===0 同时说"拆开结构组不回来"
 *    与"手数不变但清掉最难走的散牌"，bombBackup 叠加"还有同花顺兜底不亏"。
 *
 * 用法：node test/probe-v131.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as A from '../coach/arrange.js';
import { createMemory } from '../guandan-partner.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/* 截图还原手牌：同花顺 5♠-9♠ + 级牌2♥ + 钢板 JJJQQQ + 对9 + 散8♥/6♣ */
const seen0 = new Map();
const uq = (r, s) => {
  const d = seen0.get(`${r}-${s}`) || 0;
  seen0.set(`${r}-${s}`, d + 1);
  return mk(r, s, d);
};
const H = [
  uq(5,0), uq(6,0), uq(7,0), uq(8,0), uq(9,0), uq(2,2),
  uq(11,1), uq(11,0), uq(11,2), uq(12,0), uq(12,1), uq(12,2),
  uq(9,2), uq(9,3), uq(8,1), uq(6,1),
];

const adviseAt = (lastPlayer) => {
  const counts = [H.length, 10, 2, 23];
  const mem = createMemory(2, 0, H);
  const pool = C.makeDeck().filter(id => !H.includes(id));
  const seen = new Array(196).fill(0);
  let pi = 0;
  for (const s2 of [1, 2, 3]) {
    let need = 27 - counts[s2];
    const cs = [];
    if (s2 === lastPlayer) { cs.push(uq(10, 2)); need--; }
    if (need > 0) cs.push(...pool.slice(pi, pi += need));
    mem.play({ seat: s2, cards: cs });
    for (const c of cs) seen[c]++;
  }
  return B.advise({
    myHand: H, mySeat: 0, last: { t: 'single', rank: 10, cards: [uq(10, 2)] },
    lastPlayer, partnerSeat: 2, counts, totalLeft: counts.reduce((a, b) => a + b, 0),
    log: noLog, mem, seen, level: 2, passes: [],
  });
};

console.log('probe-v131');

check('ITEM-Z1 组牌确有钢板 J-Q 与同花顺→9（还原截图手牌）', () => {
  const g = A.arrangeHand(H, 2).groups;
  assert(g.some(x => x.kind === 'gangban'), `缺钢板：${g.map(x => x.kind + ':' + x.label).join(' | ')}`);
  assert(g.some(x => x.kind === 'tonghua'), '缺同花顺');
});

const r2 = adviseAt(2);
check('ITEM-Z2 对家剩2张出单10：不推荐拆钢板出J，让对家继续走', () => {
  assert(!r2.combo, `不应推荐出牌，实际 ${r2.combo ? C.comboText(r2.combo, 2) : '不要'}`);
  const sj = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 11);
  assert(sj, '精算池里没有单J候选');
  assert(!sj.keep && sj.s < -120, `单J 未被硬红线拦下：keep=${sj.keep} s=${sj.s}`);
  assert((sj.facts || []).some(f => f.k === 'keepLiandui'),
    `单J 未挂 keepLiandui（fix131 整组保全）：${JSON.stringify(sj.facts)}`);
});

check('ITEM-Z3 劝不要文案不自相矛盾（无"手数不变但清掉散牌"旧句）', () => {
  assert(/钢板|对家|搭档/.test(r2.text || ''), '文案未点出钢板或对家让牌');
  assert(!/手数不变，但它把最难走的散牌一次清掉/.test(r2.text || ''),
    '仍残留自相矛盾的"手数不变但清掉散牌"句');
});

const r1 = adviseAt(1);
check('ITEM-Z4 对手出单10 时同样不拆钢板出J', () => {
  assert(!r1.combo, `不应拆钢板出牌，实际 ${r1.combo ? C.comboText(r1.combo, 2) : '不要'}`);
  const sj = (B.__dbg.last?.scored || []).find(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 11);
  assert(sj && !sj.keep && (sj.facts || []).some(f => f.k === 'keepLiandui'),
    '对手出牌时钢板抽牌硬红线未生效');
});

check('ITEM-Z5 源码：noNewOrphans 整组保全 + ④ 对家快走完拆整组硬让', () => {
  const brain = src('../coach/brain.js');
  const body = brain.slice(brain.indexOf('const noNewOrphans'), brain.indexOf('const noNewOrphans') + 2200);
  assert(/if \(!orphans\.length\) return true;/.test(body), '整组出走/只碰散张的零拆损被误伤');
  assert(/const wholeKept = damaged\.filter\(g => g\.kind === 'liandui' \|\| g\.kind === 'gangban'\)/.test(body),
    '缺钢板/三连对整组保全');
  assert(/return wholeKept && orphans\.every/.test(body), '整组保全未并入零拆损判据');
  assert(/partnerRush && wholeBreak/.test(brain), '④ 硬让未接对家快走完 + 拆整组条件');
});

check('ITEM-Z6 explain.js 文案：拆组账与同花顺兜底账不再互相打架', () => {
  const ex = src('../coach/explain.js');
  assert(!/手数不变，但它把最难走的散牌一次清掉/.test(ex), 'structHit gap===0 旧矛盾句仍在');
  assert(/反制资产救不回已经拆掉的整组/.test(ex), 'bombBackup 缺带拆组事实的限定句');
});

/* fix128 正例不回退：同花顺占Q + 散Q，跟单9 仍敢出散Q */
const hQSet = new Set();
const hQ = [4,5,6,7,8,8,9,10,11,12,12].map(r => {
  let s = 0, d = 0;
  while (hQSet.has(mk(r, s, d))) { s = (s + 1) % 4; if (s === 0) { s = 1; d = d ? 0 : 1; } }
  const c = mk(r, s, d); hQSet.add(c); return c;
});
const hr = B.advise({
  myHand: hQ, mySeat: 0, last: { t: 'single', rank: 9, cards: [mk(9, 1)], len: 1 },
  lastPlayer: 3, partnerSeat: 2, counts: [11, 20, 17, 20], totalLeft: 52,
  log: noLog, mem: createMemory(2, 0, hQ), seen: new Array(216).fill(0), level: 2, passes: [],
});
check('ITEM-Z7 fix128 回归：散Q 零拆损仍敢出（不误伤普通零拆损）', () => {
  assert(hr.combo && hr.combo.t === 'single' && C.rankOf(hr.combo.cards[0]) === 12,
    `应出散Q，实际 ${hr.combo ? C.comboText(hr.combo, 2) : '不要'}`);
});

if (fail) { console.log(`\nprobe-v131: ${pass} pass / ${fail} fail`); process.exit(1); }
console.log(`\nprobe-v131: ${pass} pass / 0 fail`);
