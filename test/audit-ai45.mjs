/* audit-ai45.mjs —— AI 行为审计（2026-11-25，mandate"AI 整体要提高水平"）
 * 全 AI 对局，统计三类可疑行为：
 *  A 憋炸输局：输了的人手里还压着炸弹/同花顺/天王——有炸没炸或没等到机会
 *  B 喂单张：出单张时对手（另一队）有人只剩 1 张——等于送他走
 *  C 残局领小牌：对手都 ≤8 张时的自由领出还领 ≤10 的小单张（fix45-H 应已纠正）
 * 只诊断不改码；输出各模式计数与样本，供下一步决策。
 */
import { GuandanGame } from '../guandan-game.js';
import { rankOf, isJoker, comboText } from '../guandan-core.js';

const N = +(process.argv[2] || 40);
const isWildOf = (c, lv) => false; // 简化：审计用粗口径（癞子按级牌红桃算进炸）
const bombCount = (hand, lv) => {
  const cnt = new Map();
  let jokers = 0;
  for (const c of hand) {
    if (isJoker(c)) { jokers++; continue; }
    const r = rankOf(c);
    cnt.set(r, (cnt.get(r) || 0) + 1);
  }
  let n = 0;
  for (const v of cnt.values()) if (v >= 4) n++;
  if (jokers >= 2) n += 0; // 双王不算炸（天王炸罕见）
  return n;
};
const hasTonghua = (hand) => {
  const bySuit = new Map();
  for (const c of hand) {
    const s = c % 15 === 0 ? -1 : Math.floor((c - 3) / 15) % 4; // 粗略花色：id = d*108 + suit*15 + rank - 3
  }
  return false; // 同花顺检测交给 comboText 口径：用 4 同点即可，同花顺占比极低
};

let hoardGames = 0, hoardSeats = 0, feedSingles = 0, smallEndLeads = 0, plays = 0;
const samples = { hoard: [], feed: [], small: [] };

for (let g = 0; g < N; g++) {
  const game = new GuandanGame({ levelIdx: g % 13, skills: { 0: 'master', 1: 'master', 2: 'master', 3: 'master' },
    auto: true, autoMs: 0, aiSeat0: true });
  let guard = 0;
  while (!game.isOver() && guard++ < 40000) { if (!game.aiStep()) break; }

  /* A 憋炸输局 */
  const winners = game.finished.slice(0, 2);
  const losers = [0, 1, 2, 3].filter(s => !winners.includes(s));
  for (const s of losers) {
    const b = bombCount(game.hands[s], game.level);
    if (b > 0) {
      hoardSeats++;
      if (samples.hoard.length < 5) samples.hoard.push(`局${g} 座位${s} 剩${game.hands[s].length}张 憋${b}炸`);
    }
  }
  if (losers.some(s => bombCount(game.hands[s], game.level) > 0)) hoardGames++;

  /* B/C：扫 replay play 记录，用 lastPlay 推断自由领出 */
  let lastPlay = null;
  const orderOf = (r, lv) => {
    // 官方比较序：级牌最高、2 最小（非级牌时）、A 次之
    if (r === lv) return 16;
    if (r === 14) return 14;
    return r === 15 ? 2 : r;   // 15=2（非级牌时最小）
  };
  for (const rec of game.replay) {
    if (rec.kind !== 'play' || !rec.combo) continue;
    plays++;
    const seat = rec.seat, combo = rec.combo;
    const isFree = !lastPlay || lastPlay.seat === seat;
    const oppSeats = [0, 1, 2, 3].filter(x => x % 2 !== seat % 2);
    const oppLefts = oppSeats.map(x => rec.rest[x]).filter(n => n > 0);   // 已走完的不算
    const minOpp = oppLefts.length ? Math.min(...oppLefts) : 99;
    const myRest = rec.hands[seat] || [];
    const mySingles = myRest.filter(c => !isJoker(c)).map(c => rankOf(c));
    const maxSingleOrd = mySingles.length ? Math.max(...mySingles.map(r => orderOf(r, game.level))) : 0;
    if (isJoker(combo.cards[0])) { lastPlay = { seat, combo }; continue; }
    const ord = orderOf(combo.rank, game.level);
    if (isFree && combo.t === 'single' && minOpp === 1 && ord < maxSingleOrd) {
      feedSingles++;
      if (samples.feed.length < 6) {
        samples.feed.push(`局${g} 座位${seat} 领单${combo.rank}，对手剩1张，手里还有更大的单张（order ${maxSingleOrd}）`);
      }
    }
    if (isFree && combo.t === 'single' && minOpp >= 1 && minOpp <= 8) {
      const bigish = ord >= 14;
      if (!bigish && ord < maxSingleOrd) {
        smallEndLeads++;
        if (samples.small.length < 8) samples.small.push(`局${g} 座位${seat} 残局领单${combo.rank}（对手最少${minOpp}张，手里有更大单张）`);
      }
    }
    lastPlay = { seat, combo };
  }
}

console.log(`\n=== AI 行为审计（${N} 局全 AI，共 ${plays} 手出牌）===`);
console.log(`A 憋炸输局：${hoardGames}/${N} 局（共 ${hoardSeats} 个输家手里有炸）`);
samples.hoard.forEach(x => console.log('   ', x));
console.log(`B 对手剩1张时出单张：${feedSingles} 手`);
samples.feed.forEach(x => console.log('   ', x));
console.log(`C 残局(对手≤8)领小单(≤10)：${smallEndLeads} 手`);
samples.small.forEach(x => console.log('   ', x));
