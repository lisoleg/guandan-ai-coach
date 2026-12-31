/**
 * test-certificate.mjs —— 决策证书一致性（2026-12-08）
 *
 * 可解释性的根问题：解释曾经是"事后另写一套理由"，和真正的打分各写一遍，
 * 于是出现"提示说的和算出来的不一样"（fix73 的 altBomb 取错 fact、
 * ledgerLine 整行消失都是这个病）。
 * 现在打分过程本身记账（brain.js 的 parts），解释层读同一份账。
 * 本测试守三件事：
 *   C1 账目自洽：Σparts + 残差 == 总分（逐条相等）
 *   C2 覆盖度：账目能解释掉 ≥55% 的分值绝对值（否则证书等于摆设）
 *   C3 键名受控：只允许登记过的类目，防止随手写个 k 让解释层看不懂
 * 用法：node test/test-certificate.mjs [局数]
 */
import { makeDeck, mkCard, comboText } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';

const N = +(process.argv[2] || 200);
const LEVELS = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
/* 允许的类目（与 explain 的中文名一一对应） */
const KNOWN = new Set([
  'finish', 'hands', 'flat', 'handsUp', 'multiBombSplit', 'keepTonghua', 'softSplit',
  'assetTear', 'keepLiandui', 'leadSmall', 'partnerFeedPair', 'partnerFeedSingle',
  'probe', 'beatPartnerHard', 'tinyPair', 'tinyPairTear', 'saturnSplit',
  'hardChainLead', 'bigLead', 'keepLevelBomb',
  'bigBombEarly', 'emptyBombEnd', 'onlyFollow', 'misc', 'bombWinNext',
  'paybackBigPair', 'handsBlowup', 'bombOverPartner',
  'bombTearNoNeed', 'lookahead', 'partnerWindowBlock', 'forecast',
]);
const rnd = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

let checks = 0, bad = [];
let coverSum = 0, coverLow = 0;
for (let g = 0; g < N; g++) {
  const lv = LEVELS[rnd(LEVELS.length)];
  const deck = shuffle(makeDeck());
  const myHand = deck.slice(0, 13 + rnd(15));
  const counts = [myHand.length, 27 - rnd(20), 27 - rnd(20), 27 - rnd(20)];
  const free = Math.random() < 0.5;
  let last = null;
  if (!free) {
    const shapes = [
      { t: 'single', rank: 3 + rnd(12) },
      { t: 'pair', rank: 3 + rnd(12) },
      { t: 'triple', rank: 3 + rnd(10) },
      { t: 'trio2', trio: 3 + rnd(9), pair: 3 + rnd(9) },
      { t: 'shunzi', len: 5, rank: 3 + rnd(8) },
    ];
    const sh = shapes[rnd(shapes.length)];
    last = { ...sh, cards: myHand.slice(0, sh.t === 'pair' ? 2 : sh.t === 'triple' ? 3 : 1) };
  }
  const ctx = {
    myHand, mySeat: 0, partnerSeat: 2, level: lv, counts, totalLeft: 108,
    last, lastPlayer: last ? 1 : null, seen: [], passes: [],
    log: { partnerPlays: () => [] },
    mem: { countOf: (s) => (s === undefined ? counts[2] : counts[s] || 0), level: lv },
    endgame: null,
  };
  try { advise(ctx); } catch { continue; }
  const best = __dbg.last?.usable?.[0];
  if (!best || !best.p) continue;
  checks++;
  const parts = best.parts || [];
  const sum = parts.reduce((t, x) => t + x.d, 0);
  /* C1 账目自洽 */
  if (Math.abs(sum + best.restScore - best.s) > 1e-6) {
    bad.push(`C1 ${comboText(best.p, lv)}：Σ=${sum.toFixed(2)} 残差=${best.restScore} 总分=${best.s.toFixed(2)}`);
  }
  /* C3 键名受控 */
  for (const x of parts) if (!KNOWN.has(x.k)) bad.push(`C3 未知类目 ${x.k}（${comboText(best.p, lv)}）`);
  /* C2 覆盖度 */
  if (Math.abs(best.s) > 30) {
    const abs = parts.reduce((t, x) => t + Math.abs(x.d), 0);
    const cov = abs / Math.abs(best.s);
    coverSum += cov;
    if (cov < 0.55) coverLow++;
  }
}

const avg = checks ? coverSum / checks : 0;
console.log(`随机 ${N} 局，实际检查 ${checks} 个决策｜平均覆盖度 ${(avg * 100).toFixed(0)}%｜覆盖不足 ${coverLow} 个`);
if (bad.length) {
  bad.slice(0, 10).forEach(x => console.log('❌', x));
  console.log(`结果：${checks - bad.length} 通过 / ${bad.length} 失败`);
  process.exit(1);
}
if (checks && coverLow / checks > 0.1) {
  console.log(`结果：0 通过 / 1 失败（覆盖不足占比 ${(coverLow / checks * 100).toFixed(0)}% > 10%）`);
  process.exit(1);
}
console.log('✅ 证书自洽：账目 + 残差 = 总分｜覆盖度 ≥55%｜类目受控');
console.log(`结果：${checks} 通过 / 0 失败`);
