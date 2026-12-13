/* probe-v93（2026-12-14，fix93："把各种掼蛋技巧实现彻底到位"逐条核对）
 *
 *  S1 炸完领小单要被算账（技巧页《炸完不送小单——白炸》原先只写没做）
 *  S2 对照：炸完领成型的整组不受这条管
 *  S3 收官（手里只剩这一手）不罚——领出去就是走完的路线
 *  S4 技巧页引擎落地等级：rule 必须被提示引用，advice/doc 显式标注
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { TIP_REF } from '../coach/explain.js';
import { TIPS, tipEngine } from '../coach/tips.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const mk = (r, s, d = 0) => C.mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, seen: [], passes: [],
    log: { partnerPlays: () => [], partnerPassed: () => false }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    counts: cnt, totalLeft: cnt[1] + cnt[2] + cnt[3], ...o };
};
/* 我上一手是炸弹（4 张 9），这一轮该我领出 */
const BOMB_WON = { t: 'bomb', len: 4, rank: 9, cards: [mk(9, 0), mk(9, 0, 1), mk(9, 1), mk(9, 1, 1)] };
/* 12 张：成型整组（34567 顺子、对9、对10）+ 小单 8 / J */
const HAND = [mk(3, 0), mk(4, 0), mk(5, 0), mk(6, 0), mk(7, 0),
  mk(9, 2), mk(9, 2, 1), mk(10, 2), mk(10, 2, 1), mk(8, 1), mk(11, 3), mk(3, 1)];

const run = (extra) => B.advise(ctx({ myHand: HAND, last: null, lastPlayer: 0, level: 5,
  counts: [HAND.length, 20, 18, 16], ...extra }));
const hasFact = (sc, pred, k) => sc.filter(x => pred(x.p) && (x.facts || []).some(f => f.k === k));
/* 同一候选在不同局面下的分数（用于做"罚了多少"的差分对照） */
const scoreOf = (sc, pred) => {
  const hit = sc.filter(x => pred(x.p));
  if (!hit.length) throw new Error('找不到候选');
  return hit[0].score ?? hit[0].total ?? hit[0].s;
};

check('S1 上一手炸弹拿的牌权、领小单 8 → 候选带 bombThenFeed（−50 分）', () => {
  const r = run({ lastWon: BOMB_WON });
  const sc = B.__dbg.last.scored || [];
  const s8 = sc.filter(x => x.p.t === 'single' && C.rankOf(x.p.cards[0]) === 8);
  if (!s8.length) throw new Error('没产出"单8"候选');
  if (!s8.every(x => (x.facts || []).some(f => f.k === 'bombThenFeed')))
    throw new Error('单8 缺 bombThenFeed 事实');
  if (r.combo && r.combo.t === 'single' && C.rankOf(r.combo.cards[0]) === 8)
    throw new Error('首选仍是单8——炸完送小单没被拦住');
});

check('S2 差分对照：牌权不是炸来的局面，单8 分数正好高 50', () => {
  const pred = p => p.t === 'single' && C.rankOf(p.cards[0]) === 8;
  const withBomb = run({ lastWon: BOMB_WON });
  const a = scoreOf(B.__dbg.last.scored || [], pred);
  const plain = run({ lastWon: null });
  const b = scoreOf(B.__dbg.last.scored || [], pred);
  if (b - a !== 50) throw new Error(`差分 ${b - a}，期望 50（${a} vs ${b}）`);
  if (hasFact(B.__dbg.last.scored || [], p => p.t === 'single' || p.t === 'pair', 'bombThenFeed').length)
    throw new Error('不该管的局面也罚了');
});

check('S3 炸完领成型的整组（34567 顺子）→ 不算白炸', () => {
  run({ lastWon: BOMB_WON });
  const sc = B.__dbg.last.scored || [];
  if (hasFact(sc, p => p.t === 'shunzi' || p.t === 'liandui' || p.t === 'gangban' || p.t === 'trio2', 'bombThenFeed').length)
    throw new Error('走整组也被当成"送小单"罚了');
});

check('S4 收官（只剩 8、J、3 三张小牌）→ 炸完也得走，分数与平时一致', () => {
  const few = [mk(8, 1), mk(11, 3), mk(3, 1)];
  const pred = p => p.t === 'single' && C.rankOf(p.cards[0]) === 8;
  const go = (lw) => B.advise(ctx({ myHand: few, last: null, lastPlayer: 0, level: 5, lastWon: lw,
    counts: [3, 20, 18, 16] }));
  go(BOMB_WON);
  const a = scoreOf(B.__dbg.last.scored || [], pred);
  if (hasFact(B.__dbg.last.scored || [], p => true, 'bombThenFeed').length) throw new Error('收官手也罚了');
  const r = go(null);
  const b = scoreOf(B.__dbg.last.scored || [], pred);
  if (a !== b) throw new Error(`收官手分数被改了：${a} vs ${b}`);
  if (!r.combo) throw new Error('收官手没给建议');
});

check('S3b 下家是对家（座位 1 已走完）→ 炸完递小单是喂牌，不罚', () => {
  B.advise(ctx({ myHand: HAND, last: null, lastPlayer: 0, level: 5, lastWon: BOMB_WON,
    counts: [HAND.length, 0, 14, 16] }));   // 座位 1 空 → 下家轮到 2（对家）
  const sc = B.__dbg.last.scored || [];
  if (hasFact(sc, p => p.t === 'single' || p.t === 'pair', 'bombThenFeed').length)
    throw new Error('喂对家也被罚了——配合与白炸没分开');
});

check('S5 技巧页 36 条：engine 合法、rule 被提示引用、advice/doc 显式标注', () => {
  const ex = readFileSync(join(ROOT, 'coach', 'explain.js'), 'utf8');
  const bad = [];
  for (const t of TIPS) {
    const e = tipEngine(t.id);
    if (!['rule', 'advice', 'doc'].includes(e)) { bad.push(`${t.id}:engine=${e}`); continue; }
    const cited = ex.includes(`'${t.id}'`);
    if (e === 'rule' && !cited) bad.push(`${t.id}:rule 但提示从不引用`);
    if (e !== 'rule' && cited) bad.push(`${t.id}:标 ${e} 却被提示引用（应改回 rule）`);
  }
  if (bad.length) throw new Error(bad.join('；'));
});

check('S6 bombThenFeed 已挂上技巧页引用（TIP_REF）', () => {
  if (TIP_REF.bombThenFeed !== 'bomb-then-feed')
    throw new Error(`TIP_REF.bombThenFeed=${TIP_REF.bombThenFeed}`);
});

console.log(`\nprobe-v93：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
