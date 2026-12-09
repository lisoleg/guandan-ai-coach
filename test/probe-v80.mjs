/* probe-v80（2026-12-10，fix80 用户截图"这里还是要把非常小的三带二333QQ抛掉"）
 * 局面：打2，手牌 ♠9♥9♦9 ♣Q♥Q ♠3♥3♦3 ♠2 小王（10 张），自由出牌。
 * 原版首选 999QQ（5 门被压）而非 333QQ（11 门被压）——fix71-I"三头越大越难被压"
 * 在中高档成立（QQQ vs 999），但极小三头留着是死牌：先抛小的，大的等牌权收回来整组走。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 2;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, level: LV, seen: [], passes: [],
    log: { partnerPlays: () => [] }, endgame: null,
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: LV }, ...o };
};
const nameOf = (r) => r.pass ? '不要' : C.comboText(r.combo, LV);

/* 截图局面 */
const H80 = [mk(9,0),mk(9,1),mk(9,2),mk(12,0),mk(12,1),
             mk(3,0),mk(3,1),mk(3,3),mk(15,0),mk(17,0)];
const r80 = B.advise(ctx({ myHand: H80, counts: [10,18,12,11], totalLeft: 51 }));
const story80 = (r80.story || []).join(' ');

check('S1 首选是三个3带对Q（不是 999QQ）', () => {
  if (r80.pass) throw new Error('自由出牌不该 pass');
  if (!(r80.combo.t === 'trio2' && r80.combo.trio === 3))
    throw new Error(`出的是 ${nameOf(r80)}`);
});

check('S2 文案讲清"11门能压还先抛、大的留着收牌权"', () => {
  if (!/三个3这么小/.test(story80)) throw new Error(`没点名 333：${story80.slice(0,180)}`);
  if (!/11 门能压/.test(story80)) throw new Error('没写被压门数真值 11');
  if (!/先抛掉/.test(story80)) throw new Error('没讲"先抛掉"');
  if (!/留着/.test(story80) || !/收回来/.test(story80))
    throw new Error('没讲"大的留着等收牌权"');
});

check('S3 新事实进账本 parts（不再藏在残差里）', () => {
  const x = B.__dbg.last.scored.find(y => C.comboText(y.p, LV) === '三个3带对Q');
  if (!x) throw new Error('scored 里没有 333QQ');
  if (!(x.facts || []).some(f => f.k === 'dumpTinyTrio2'))
    throw new Error('没有 dumpTinyTrio2 fact');
  const sum = (x.parts || []).reduce((a, b) => a + b.d, 0) + (x.restScore || 0);
  if (Math.abs(sum - x.s) > 1e-6) throw new Error(`证书不平：Σ=${sum} s=${x.s}`);
});

check('S4 旧口径不回归：QQQ vs 999 仍选 QQQ（fix71-I S5）', () => {
  const H = [mk(14,1),mk(13,1),mk(12,1),mk(11,1),mk(10,1),
    mk(14,0),mk(12,2),mk(12,3),mk(12,0),
    mk(9,0),mk(9,2),mk(9,3),mk(10,0),mk(10,2)];
  const r = B.advise(ctx({ myHand: H, level: 15, counts: [14,14,10,13], totalLeft: 100 }));
  const trio = r.combo.t === 'trio2' ? r.combo.trio
    : r.combo.t === 'triple' ? C.rankOf(r.combo.cards[0]) : null;
  if (trio !== 12) throw new Error(`fix71-I 回归：出的是 ${nameOf(r)}`);
});

check('S5 被压门数口径未变：333 的 11 门 > 999 的 5 门', () => {
  const q = { t:'trio2', trio:3, pair:12, cards:[mk(3,0),mk(3,1),mk(3,3),mk(12,0),mk(12,1)] };
  const n = { t:'trio2', trio:9, pair:12, cards:[mk(9,0),mk(9,1),mk(9,2),mk(12,0),mk(12,1)] };
  const a = B.unseenBeaterCount(q, H80, [], LV), b = B.unseenBeaterCount(n, H80, [], LV);
  if (!(a > b)) throw new Error(`333=${a}、999=${b}——口径被意外改了`);
});

check('S6 没有回收牌权的大牌时不硬抛 333（窄条件）', () => {
  /* 同样的 333QQ + 999QQ，但手上没有王/级牌/大单——这时"留大等收"不成立，
   * 极小三头的加分必须关掉，回落到 fix71-I 的"大三头难被压"。 */
  const H = [mk(9,0),mk(9,1),mk(9,2),mk(12,0),mk(12,1),
             mk(3,0),mk(3,1),mk(3,3),mk(7,0),mk(8,0)];
  B.advise(ctx({ myHand: H, counts: [10,18,12,11], totalLeft: 51 }));
  const x = (B.__dbg.last.scored || []).find(y => C.comboText(y.p, LV) === '三个3带对Q');
  if (x && (x.facts || []).some(f => f.k === 'dumpTinyTrio2'))
    throw new Error('没有回收牌权的大牌却仍触发 dumpTinyTrio2');
});

check('S7 提示长度 ≤620 字', () => {
  const n = story80.length;
  if (n > 620) throw new Error(`${n} 字超护栏`);
});

check('S8 源码闸门：fix71-I 扣分走 add()', () => {
  const b = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  if (!/if \(nbT > 0\) add\('misc', -Math\.min\(nbT, 8\) \* 5\)/.test(b))
    throw new Error('fix71-I 仍是裸 s -=，残差吞账');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exitCode = 1;
