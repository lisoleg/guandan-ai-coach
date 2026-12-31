/**
 * coach/tracker.js —— 记牌训练核心
 * ---------------------------------------------------------------
 * 从公开信息（我的手牌 + 桌面上亮过的牌）算出普通人能记的账：
 *   1. 王：大王/小王还剩几张
 *   2. 级牌：还剩几张（其中逢人配红桃级牌几张在外）
 *   3. 大牌：A / K / Q 还剩几张
 *   4. 断张：哪个点数已经一张不剩（对子/三张被锁死，顺子过不去）
 *   5. 炸弹估算：哪些点数 ≥4 张在外（可能有人攥着炸弹）；
 *      3 张在外 + 逢人配在外（★可补炸）；四大天王是否可能仍在场上；
 *      按各家剩牌量比例折算"每人大概攥几个炸弹"
 * 口径：seen 由 guandan-game._teachHook() 只累加"所有人已打出的牌"（不含手牌），
 *       所以"外面还剩" = 总数 − 已出 − 我手里这几张。
 */
import { rankOf, suitOf, isJoker, isWildCard } from '../guandan-core.js';

const RN = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2' };
export const rankName = (r, level) => (r === level ? '级牌' : (RN[r] ?? String(r)));

/** 某点数在外面还剩几张（王 rank 传 17 小王 / 18 大王，各 2 张）；mine = 我手里的张数 */
export function outsideCount(seen, rank, level, mine = 0) {
  const total = rank >= 16 ? 2 : 8;
  let played = 0;
  for (let c = 0; c < 196; c++) {
    const r = rankOf(c);
    if (rank <= 15 && (isJoker(c) || r !== rank)) continue;
    if (rank >= 16 && (!isJoker(c) || (rank === 18 ? suitOf(c) !== 5 : suitOf(c) !== 4))) continue;
    played += seen[c] || 0;
  }
  return Math.max(0, total - played - mine);
}

/** 逢人配（红桃级牌）在外面还剩几张：0 / 1 / 2（两副牌各一张） */
export function wildOutside(seen, myHand, level) {
  const ids = [0, 1].map(d => d * 108 + 15 + (level - 3));
  const played = ids.reduce((n, c) => n + (seen[c] || 0), 0);
  const mine = myHand.filter(c => isWildCard(c, level)).length;
  return Math.max(0, 2 - played - mine);
}

/**
 * 记牌统计主入口。
 * @param {object} p
 * @param {number[]} p.seen   长度 196 的已见牌计数（含我的手牌）
 * @param {number[]} p.myHand 我当前手牌
 * @param {number}   p.level  级牌点数
 * @param {number[]} p.counts 四家剩牌数 [你,右手,对家,左手]
 * @returns {object} 详见文件头注释
 */
export function cardTracker({ seen, myHand, level, counts }) {
  const mineRank = (r) => myHand.filter(c => !isJoker(c) && rankOf(c) === r).length;
  const bigLeft = outsideCount(seen, 18, level, myHand.filter(c => isJoker(c) && suitOf(c) === 5).length);
  const smallLeft = outsideCount(seen, 17, level, myHand.filter(c => isJoker(c) && suitOf(c) === 4).length);
  const jokers = { big: bigLeft, small: smallLeft, total: bigLeft + smallLeft };

  const wildOut = wildOutside(seen, myHand, level);
  const levelLeft = outsideCount(seen, level, level, mineRank(level));

  const bigs = [14, 13, 12].map(r => ({ rank: r, left: outsideCount(seen, r, level, mineRank(r)), total: 8 }));
  const dead = [];
  const threats = [];
  for (let r = 3; r <= 15; r++) {
    const left = outsideCount(seen, r, level, mineRank(r));
    if (left === 0) { dead.push(r); continue; }
    if (left >= 4) threats.push({ rank: r, left, wildAssist: false });
    else if (left === 3 && wildOut > 0) threats.push({ rank: r, left, wildAssist: true });  // ★可补炸
  }

  // 四大天王：4 张王全部在外面才可能成天王炸
  const saturnThreat = jokers.total >= 4;

  /* 同花顺威胁（2026-11-12 用户反馈：记牌器要估同花顺，不能只估炸弹）：
   * 逐花色数"在外面"的牌（seen+我手 之外的），任一 5 连窗口在外张数 ≥5
   * 就可能整出同花顺（级牌/癞子还能补位，所以窗口里少 1 张也算半个威胁）。
   * 报最有威胁的一个花色窗口。 */
  const SUIT_CN = ['♠', '♥', '♣', '♦'];
  let tonghuaThreat = null;
  {
    const outsideSuit = [];
    for (let s = 0; s <= 3; s++) {
      const cnt = new Array(16).fill(0);          // 该花色"已现形"的牌数（含我手）
      for (let c = 0; c < 196; c++) {
        const n = seen[c] || 0;
        if (!n) continue;
        const cc = c % 108;
        if (Math.floor(cc / 15) === s) cnt[(cc % 15) + 3] += n;
      }
      for (const c of myHand) { if (!isJoker(c) && suitOf(c) === s) cnt[rankOf(c)]++; }
      outsideSuit.push(cnt);
    }
    const windows = [];
    for (let hi = 7; hi <= 14; hi++) windows.push([hi - 4, hi - 3, hi - 2, hi - 1, hi]);   // 3..7 → 10..A
    windows.push([14, 15, 3, 4, 5]);   // A-2-3-4-5
    windows.push([15, 3, 4, 5, 6]);    // 2-3-4-5-6
    for (let s = 0; s <= 3; s++) {
      for (const w of windows) {
        const need = w.reduce((n, r) => n + Math.max(0, 2 - outsideSuit[s][r]), 0);   // 还缺几张（每点 2 张）
        if (need <= 1 && (!tonghuaThreat || need < tonghuaThreat.need)) {
          tonghuaThreat = { suit: s, low: w[0], high: w[w.length - 1], need };
        }
      }
    }
  }

  // 各家持炸估算：威胁点数按"剩牌量占比"折算（牌越多，攥炸概率越大）
  const outsideCards = counts.reduce((n, x, s) => n + (s === 0 ? 0 : x), 0);
  const bombTotal = threats.length + (saturnThreat ? 1 : 0);
  const seatEst = [1, 2, 3].map(s => ({
    seat: s,
    cards: counts[s],
    est: outsideCards > 0 ? +(bombTotal * counts[s] / outsideCards).toFixed(1) : 0,
  }));

  return { jokers, levelLeft, wildOut, bigs, dead, threats, saturnThreat, tonghuaThreat, bombTotal, seatEst, outsideCards };
}

/**
 * 面板行文本（UI 直接渲染）。
 * @returns {string[]} 每项一行
 */
export function trackerLines(t, level) {
  const rn = (r) => rankName(r, level);
  const lines = [];
  lines.push(`王：大王 ${t.jokers.big}/2 · 小王 ${t.jokers.small}/2${t.saturnThreat ? '　⚠ 四大天王可能仍在场' : ''}`);
  if (t.tonghuaThreat) {
    const w = t.tonghuaThreat;
    /* fix139：与 core SUIT 常量对齐（2=方块、3=梅花）——旧版写反，同花顺威胁花色显示错。 */
    const suitName = { 0: '黑桃', 1: '红桃', 2: '方块', 3: '梅花' }[w.suit] ?? '';
    const seg = w.need === 0 ? '一张不缺' : `只缺 ${w.need} 张（★/级牌可补）`;
    /* fix89：同花顺是顺牌语境，级牌在这里按自然点数下放（打7 的 56789 就是"5→9"，
     * 不能显示成"级牌"）——rankName 的"级牌"只用于单/对/三/炸这类真级牌。 */
    const nr = (r) => (RN[r] ?? String(r));
    lines.push(`同花顺威胁：${suitName} ${nr(w.low)}→${nr(w.high)} 一线${seg}`);
  } else lines.push('同花顺威胁：无（各花色凑不齐五连）');
  lines.push(`级牌：${t.levelLeft}/8${t.wildOut ? `（★逢人配 ${t.wildOut} 张在外）` : '（★逢人配不在外）'}`);
  lines.push(`大牌：${t.bigs.map(b => `${rn(b.rank)} ${b.left}/8`).join(' · ')}`);
  lines.push(`断张：${t.dead.length ? t.dead.map(rn).join('、') : '无'}`);
  if (t.threats.length) {
    const seg = t.threats.map(x => `${rn(x.rank)}(${x.left}张${x.wildAssist ? '+★可补' : ''})`).join('、');
    lines.push(`炸弹威胁：${seg}`);
  } else lines.push('炸弹威胁：无（各点数都凑不齐 4 张）');
  lines.push(`持炸估算（按剩牌量）：${t.seatEst.map(e => `${['', '右手', '对家', '左手'][e.seat]} ~${e.est}`).join(' · ')}`);
  return lines;
}

/** 复盘自测题的"标准答案"一行 */
export function trackerAnswer(t, level) {
  const rn = (r) => rankName(r, level);
  return `王剩 ${t.jokers.total}（大${t.jokers.big} 小${t.jokers.small}）· 级牌剩 ${t.levelLeft}（★外 ${t.wildOut}）· A/K/Q 剩 ${t.bigs.map(b => `${rn(b.rank)}${b.left}`).join('/')} · 断张 ${t.dead.length ? t.dead.map(rn).join('、') : '无'} · 炸弹威胁 ${t.bombTotal} 个`;
}

/* ────────────────────────── 自检 ────────────────────────── */
export function __self_test() {
  const L = 15;   // 打 2
  const seen = new Array(196).fill(0);
  const myHand = [];
  const t = cardTracker({ seen, myHand, level: L, counts: [27, 27, 27, 27] });
  const assert = (cond, msg) => { if (!cond) throw new Error('self_test: ' + msg); };
  assert(t.jokers.big === 2 && t.jokers.small === 2 && t.jokers.total === 4, '开局王应 2/2');
  assert(t.levelLeft === 8, '开局级牌应 8');
  assert(t.bigs.every(b => b.left === 8), '开局 A/K/Q 各 8');
  assert(t.dead.length === 0, '开局无断张');
  assert(t.threats.length === 13, '开局 3..2 共 13 个点数都 ≥4 张');
  assert(t.saturnThreat, '4 张王都在外 → 天王威胁成立');
  // 模拟：我手里 2 张级牌（seen 不含手牌，mine 由 myHand 扣）
  const myL = [12, 120];   // 打 2：rank15 两张
  const t2 = cardTracker({ seen: new Array(196).fill(0), myHand: myL, level: L, counts: [27, 27, 27, 27] });
  assert(t2.levelLeft === 6, `手里 2 张级牌时外面应 6，得 ${t2.levelLeft}`);
  assert(t2.jokers.total === 4, '王仍在 4');
  // 模拟：某点数出光 → 断张
  const seen3 = new Array(196).fill(0);
  for (let d = 0; d < 2; d++) for (let s = 0; s < 4; s++) seen3[d * 108 + s * 15 + (7 - 3)] = 1;
  const t3 = cardTracker({ seen: seen3, myHand: [], level: L, counts: [27, 27, 27, 27] });
  assert(t3.dead.includes(7), '7 出光应成断张');
  assert(!t3.threats.some(x => x.rank === 7), '断张不应再有炸弹威胁');
  // 逢人配补炸：某点数剩 3 + ★在外
  const seen4 = new Array(196).fill(0);
  for (let d = 0; d < 2; d++) for (let s = 0; s < 4; s++) {
    if ((d === 0 && s === 3) || (d === 1 && s === 0) || (d === 1 && s === 1)) continue;   // 缺 3 张
    seen4[d * 108 + s * 15 + (9 - 3)] = 1;
  }
  const t4 = cardTracker({ seen: seen4, myHand: [], level: L, counts: [27, 27, 27, 27] });
  const th = t4.threats.find(x => x.rank === 9);
  assert(th && th.wildAssist, '9 剩 3 张 + ★在外应标记 wildAssist');
  // 持炸估算和为威胁总数
  const t5 = cardTracker({ seen, myHand: [], level: L, counts: [27, 26, 27, 27] });
  const sum = t5.seatEst.reduce((n, e) => n + e.est, 0);
  assert(Math.abs(sum - t5.bombTotal) < 0.15, '各家估算之和应 ≈ 威胁总数');
  return true;
}
if (typeof process !== 'undefined' && import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) __self_test();
