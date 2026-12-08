/* probe-v71（2026-12-07，fix71 八条截图）
 * A 开炸闸门：炸弹充裕该炸（img1）、唯一炸开局不烧（img4）、对手 6 张必炸（img6）
 * B 拆组纪律：小对不拆三张（img5）、领三带二选三头大的（img2）
 * C 领牌次序：开局先跑孤张小单（img3）、尾盘小单钓封顶压回（img8）
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const L2 = 15, L4 = 4;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    endgame: null, passes: [], seen: [], totalLeft: 100, ...o };
};
const nameOf = (r, lv) => r.pass ? '不要' : C.comboText(r.combo, lv);

/* 打4 的 25 张底牌（花色打乱，避免意外凑出同花顺） */
const H25 = [
  mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3), mk(3, 0, 1),
  mk(6, 0), mk(6, 1), mk(6, 2), mk(7, 1), mk(7, 2), mk(8, 2), mk(8, 3),
  mk(9, 0), mk(9, 3), mk(9, 2), mk(10, 1), mk(10, 3),
  mk(11, 0), mk(11, 1), mk(11, 2), mk(12, 0), mk(12, 1),
  mk(13, 0), mk(13, 1), mk(14, 0), mk(14, 1),
].slice(0, 25);

console.log('S1（img1）炸弹充裕（同花顺+5555+3333）、非炸只剩两手、跟对K → 该炸，且先出小炸');
{
  const H = [mk(14, 1), mk(13, 1), mk(12, 1), mk(11, 1), mk(10, 1),
    mk(5, 0), mk(5, 1), mk(5, 2), mk(5, 3),
    mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3),
    mk(9, 0), mk(9, 2), mk(9, 3), mk(8, 0), mk(8, 2)];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [18, 14, 10, 13],
    last: { t: 'pair', rank: 13, cards: [mk(13, 0), mk(13, 2)] }, lastPlayer: 1 }));
  check('S1a 不再是"不要"', () => {
    if (r.pass) throw new Error('炸弹充裕、非炸只剩两手，仍劝不要');
  });
  check('S1b 出的是炸，且不是把同花顺烧掉', () => {
    if (!['bomb'].includes(r.combo.t)) throw new Error(`出的是 ${nameOf(r, L2)}——该用普通炸弹，别烧同花顺`);
  });
}

console.log('S2（img4）25 张、唯一炸 33333、跟单张大王 → 不烧');
{
  const r = B.advise(ctx({ myHand: H25, level: L4, counts: [25, 23, 22, 21],
    last: { t: 'single', rank: 18, cards: [mk(18, 5)] }, lastPlayer: 1 }));
  check('S2a 开局没几轮不烧唯一炸', () => {
    if (!r.pass) throw new Error(`实际出 ${nameOf(r, L4)}`);
  });
  check('S2b 文案讲清"炸完还剩几手"的账', () => {
    const s = (r.story || []).join(' ');
    if (!/还剩 \d+ 手|炸完还剩|手压到/.test(s)) throw new Error(`没算手数账：${s.slice(0, 160)}`);
  });
}

console.log('S3（img6）跟对Q、左手只剩 6 张 → 必须炸');
{
  const r = B.advise(ctx({ myHand: H25, level: L4, counts: [25, 18, 22, 6],
    last: { t: 'pair', rank: 12, cards: [mk(12, 2), mk(12, 3)] }, lastPlayer: 1 }));
  check('S3 对手 6 张（一手能走完）时开炸', () => {
    if (r.pass) throw new Error('对手剩 6 张仍劝不要');
    if (!['bomb', 'tonghua', 'saturn'].includes(r.combo.t)) throw new Error(`出的是 ${nameOf(r, L4)}`);
  });
}

console.log('S4（img5）跟对2（最小对子）、手上有三个9 → 别拆三张');
{
  const r = B.advise(ctx({ myHand: H25, level: L4, counts: [25, 23, 22, 19],
    last: { t: 'pair', rank: 15, cards: [mk(15, 0), mk(15, 1)] }, lastPlayer: 1 }));
  check('S4a 不拆三个9出对9', () => {
    if (!r.pass && r.combo.t === 'pair' && C.rankOf(r.combo.cards[0]) === 9)
      throw new Error('仍拆三个9出对9');
  });
  check('S4b 也不拆炸弹出对3', () => {
    if (!r.pass && r.combo.t === 'pair' && C.rankOf(r.combo.cards[0]) === 3)
      throw new Error('改拆 33333 出对3，一样是拆资产');
  });
  check('S4c 若跟对子，必须是现成对子（不拆三张/不拆炸）', () => {
    if (r.pass) return;
    if (r.combo.t !== 'pair') return;
    const rk = C.rankOf(r.combo.cards[0]);
    if ([3, 9].includes(rk)) throw new Error(`出对${rk}——要么拆炸要么拆三张`);
  });
}

console.log('S5（img2）14 张、三带二同手数 → 选三头大的（QQQ 而不是 999）');
{
  const H = [mk(14, 1), mk(13, 1), mk(12, 1), mk(11, 1), mk(10, 1),
    mk(14, 0), mk(12, 2), mk(12, 3), mk(12, 0),
    mk(9, 0), mk(9, 2), mk(9, 3), mk(10, 0), mk(10, 2)];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [14, 14, 10, 13] }));
  check('S5a 出三头 Q', () => {
    if (r.pass) throw new Error('自由出牌不该 pass');
    const trio = r.combo.t === 'trio2' ? r.combo.trio : (r.combo.t === 'triple' ? C.rankOf(r.combo.cards[0]) : null);
    if (trio !== 12) throw new Error(`出的是 ${nameOf(r, L2)}，三头不是 Q`);
  });
}

console.log('S6（img3）27 张开局、有孤张小单 5 → 先跑它');
{
  const H = [mk(3, 0), mk(3, 1), mk(3, 2), mk(3, 3), mk(3, 0, 1), mk(5, 2),
    mk(6, 0), mk(6, 1), mk(7, 0), mk(7, 1), mk(8, 0), mk(8, 1),
    mk(9, 0), mk(9, 1), mk(10, 0), mk(10, 1),
    mk(11, 0), mk(11, 1), mk(11, 2), mk(12, 0), mk(12, 1),
    mk(13, 0), mk(13, 1), mk(14, 0), mk(14, 1),
    mk(15, 0), mk(15, 1)];
  const r = B.advise(ctx({ myHand: H, level: L4, counts: [27, 27, 27, 27] }));
  check('S6 开局领出孤张单5', () => {
    if (r.pass) throw new Error('自由出牌不该 pass');
    if (r.combo.t !== 'single' || C.rankOf(r.combo.cards[0]) !== 5)
      throw new Error(`出的是 ${nameOf(r, L4)}`);
  });
}

console.log('S7（img8）剩 3 张 5/Q/2、左手 2 张 → 先出小单 5，2 留压回');
{
  const H = [mk(5, 0), mk(12, 2), mk(15, 0)];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [3, 7, 5, 2] }));
  check('S7 先出 5 而不是级牌 2', () => {
    if (r.pass) throw new Error('自由出牌不该 pass');
    if (r.combo.t !== 'single' || C.rankOf(r.combo.cards[0]) !== 5)
      throw new Error(`出的是 ${nameOf(r, L2)}`);
  });
  check('S7b 文案讲"钓一手、封顶压回"', () => {
    const s = (r.story || []).join(' ');
    if (!/钓一手|压回来|压回/.test(s)) throw new Error(`没讲清钓牌逻辑：${s.slice(0, 160)}`);
  });
}

console.log('S8 三带二被压门数口径（QQQ 必须比 999 少）');
{
  const H = [mk(14, 1), mk(13, 1), mk(12, 1), mk(11, 1), mk(10, 1),
    mk(14, 0), mk(12, 2), mk(12, 3), mk(12, 0),
    mk(9, 0), mk(9, 2), mk(9, 3), mk(10, 0), mk(10, 2)];
  const q = { t: 'trio2', trio: 12, pair: 10, cards: [mk(12, 2), mk(12, 3), mk(12, 0), mk(10, 0), mk(10, 2)] };
  const n = { t: 'trio2', trio: 9, pair: 10, cards: [mk(9, 0), mk(9, 2), mk(9, 3), mk(10, 0), mk(10, 2)] };
  const nq = B.unseenBeaterCount(q, H, [], L2), nn = B.unseenBeaterCount(n, H, [], L2);
  check('S8 QQQ 被压门数 < 999', () => {
    if (!(nq < nn)) throw new Error(`QQQ=${nq}、999=${nn}——口径还是反的`);
  });
}

console.log('S9 源码闸门');
{
  const b = src('../coach/brain.js');
  check('S9a ownRush 兼容同花顺（p.high）', () => {
    if (!/orderOfRank\(p\.rank \?\? p\.high \?\? 0, lv\) >= 10/.test(b))
      throw new Error('ownRush 仍只看 p.rank，同花顺永远不算开路炸');
  });
  check('S9b 危险线提到 6 张（fix72：同花顺要有普通牌可压时让位）', () => {
    if (!/const dangerLine = oppMin3 <= 6/.test(b))
      throw new Error('危险线丢了');
    if (!/p\.t !== 'tonghua' \|\| noNormalBeater/.test(b))
      throw new Error('同花顺没设"有普通牌可压就让位"的闸门');
  });
  check('S9c bigLeadStop 带"烧不烧得起"约束', () => {
    if (!/bombsInHand0 >= 2 \|\| after <= 2/.test(b)) throw new Error('bigLeadStop 缺炸弹预算约束');
  });
  check('S9d lastBombPower 有"每个炸够买一手"放行', () => {
    if (!/after - restB <= restB/.test(b)) throw new Error('缺 softAfter 放行');
  });
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
