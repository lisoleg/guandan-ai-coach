/** 试验：新的手数估算（贪心结构分解，认顺子/连对/钢板/三带二），与原版对比 */
import { makeDeck, rankOf, suitOf, isJoker, isWildCard, estimateHands } from '../guandan-core.js';
import { minHands } from '../guandan-teach.js';

const RANK_LOW = 3, RANK_HIGH = 15;

export function estimateHands2(hand, level) {
  const cnt = new Array(16).fill(0);
  let wild = 0, sj = 0, bj = 0;
  for (const c of hand) {
    if (isWildCard(c, level)) { wild++; continue; }
    if (isJoker(c)) { suitOf(c) === 5 ? bj++ : sj++; continue; }
    cnt[rankOf(c)]++;
  }
  let n = 0;
  // 王：四王一手、同种双王一手，其余各一手
  if (sj >= 2 && bj >= 2) { n++; sj = 0; bj = 0; }
  else if (sj >= 2) { n++; sj -= 2; }
  else if (bj >= 2) { n++; bj -= 2; }
  n += sj + bj;
  // 炸弹
  for (let r = RANK_LOW; r <= RANK_HIGH; r++) while (cnt[r] >= 4) { cnt[r] -= 4; n++; }

  const total = () => cnt.slice(RANK_LOW, RANK_HIGH + 1).reduce((a, b) => a + b, 0);
  // 钢板：连续两个三张
  const takeGangban = () => {
    for (let r = RANK_LOW; r <= RANK_HIGH - 1; r++) if (cnt[r] >= 3 && cnt[r + 1] >= 3) { cnt[r] -= 3; cnt[r + 1] -= 3; n++; return true; }
    return false;
  };
  // 连对：连续三个对子
  const takeLiandui = () => {
    for (let r = RANK_LOW; r <= RANK_HIGH - 2; r++) {
      if (cnt[r] >= 2 && cnt[r + 1] >= 2 && cnt[r + 2] >= 2) { cnt[r] -= 2; cnt[r + 1] -= 2; cnt[r + 2] -= 2; n++; return true; }
    }
    return false;
  };
  // 顺子：5 连（优先只用单张的档，避免拆对子/三张）
  const takeRun = () => {
    let best = null;
    for (let hi = RANK_LOW + 4; hi <= 14; hi++) {
      let ok = true, score = 0;
      for (let r = hi - 4; r <= hi; r++) {
        if (cnt[r] <= 0) { ok = false; break; }
        score += cnt[r] === 1 ? 2 : 1;          // 单张档更值得连
      }
      if (ok && (!best || score > best.score)) best = { hi, score };
    }
    // A2345（A 当 1、2 当 2）：本工程 rankOf(A)=14、2=15
    let okA = true;
    for (const r of [14, 15, 3, 4, 5]) if (cnt[r] <= 0) { okA = false; break; }
    if (okA) { const sc = [14,15,3,4,5].reduce((a,r)=>a+(cnt[r]===1?2:1),0); if (!best || sc > best.score) best = { aces: true, score: sc }; }
    return best;
  };

  let changed = true;
  while (changed) {
    changed = false;
    if (takeGangban()) { changed = true; continue; }
    if (takeLiandui()) { changed = true; continue; }
    const run = takeRun();
    if (run) { const rs = run.aces ? [14,15,3,4,5] : [run.hi-4,run.hi-3,run.hi-2,run.hi-1,run.hi]; for (const r of rs) cnt[r]--; n++; changed = true; continue; }
  }
  // 三带二
  for (let t = RANK_LOW; t <= RANK_HIGH; t++) {
    if (cnt[t] < 3) continue;
    for (let p = RANK_LOW; p <= RANK_HIGH; p++) {
      if (p !== t && cnt[p] >= 2) { cnt[t] -= 3; cnt[p] -= 2; n++; break; }
    }
  }
  // 三张 / 对子 / 单张
  for (let r = RANK_LOW; r <= RANK_HIGH; r++) {
    while (cnt[r] >= 3) { cnt[r] -= 3; n++; }
    while (cnt[r] >= 2) { cnt[r] -= 2; n++; }
    if (cnt[r] > 0) n++;
  }
  // 癞子：每个癞子并进现成一组可省一手（并成对/三/炸）
  let m = n;
  for (let k = 0; k < wild && m > 0; k++) m--;     // 每个癞子并进现成组，省一手
  n = m;
  return Math.max(1, n);
}

/* ── 评测 ── */
const LEVEL = 2;
let e1 = 0, e2 = 0, n = 0, big1 = 0, big2 = 0, s1 = 0, s2 = 0;
const t0 = Date.now();
for (let i = 0; i < 60; i++) {
  const deck = makeDeck().sort(() => Math.random() - 0.5);
  const hand = deck.slice(0, 12);
  const truth = minHands(hand, LEVEL, { budget: 200 });
  const a = estimateHands(hand, LEVEL), b = estimateHands2(hand, LEVEL);
  e1 += Math.abs(a - truth); e2 += Math.abs(b - truth); s1 += a-truth; s2 += b-truth;
  if (Math.abs(a - truth) >= 2) big1++;
  if (Math.abs(b - truth) >= 2) big2++;
  n++;
}
console.log(`样本 ${n} 手（12 张），耗时 ${Date.now() - t0}ms`);
console.log(`原版   平均误差 ${(e1 / n).toFixed(2)}｜误差≥2 的 ${big1}/${n}`);
console.log(`新版   平均误差 ${(e2 / n).toFixed(2)}｜误差≥2 的 ${big2}/${n}`);
console.log(`偏差（正=高估）：原版 ${(s1/n).toFixed(2)}｜新版 ${(s2/n).toFixed(2)}`);
