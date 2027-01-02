/** feed-breakdown.mjs —— 喂牌接住率拆解（教练方向 Phase 1）
 * 动机：竞技场基线显示对家剩≤6 张时 AI 领出 2510 次、对家只接住 8.4%。
 * 本脚本把每次这样的领出按维度分桶，区分两类病灶：
 *   A｜领的牌对家接不住（领牌侧选错：该领单领了对等）
 *   B｜对家能接但没接（对家侧决策问题）
 * 维度：牌型 / 领出大小（orderOfRank）/ 对家剩牌档 / 对家能否接住（上帝视角精确判定）
 * 用法：node test/feed-breakdown.mjs [局数=200]
 */
import { GuandanGame } from '../guandan-game.js';
import { legalPlays, orderOfRank, rankOf, isJoker, isWildCard } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';

const N = Number(process.argv[2]) || 200;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const sizeBucket = (ord) => ord <= 7 ? '小(3-7)' : ord <= 11 ? '中(8-Q)' : ord <= 13 ? '大(K-A)' : '级牌+';
const restBucket = (n) => n <= 2 ? '剩1-2' : n <= 4 ? '剩3-4' : '剩5-6';

function analyze(tl, lv) {
  const rows = [];                    // 每次符合条件的领出一行
  let lastPlay = null, passed = new Set(), trickPlays = [];
  const close = (outcome) => {
    if (!lastPlay) return;
    const winner = lastPlay.seat;
    for (const p of trickPlays) p.winTeam = winner % 2;
    for (const r of rows) {
      const t = trickPlays.find(p => p.refIdx === r.idx);
      if (t) {
        r.partnerTook = trickPlays.some(p => p.seat === (r.leadSeat + 2) % 4 && p.idx > r.idx);
        r.winTeam = t.winTeam;
      }
    }
    lastPlay = null; passed.clear(); trickPlays = [];
  };
  for (let i = 0; i < tl.length; i++) {
    const s = tl[i];
    if (s.kind === 'renew') { close(); continue; }
    if (s.kind === 'play') {
      const seat = s.seat;
      if (!lastPlay) {
        const partner = (seat + 2) % 4;
        const pRest = s.rest[partner];
        if (pRest > 0 && pRest <= 6 && s.hands[seat].length > s.cards.length) {
          const combo = s.combo;
          const ords = (combo.cards || s.cards).map(c => orderOfRank(rankOf(c), lv));
          const top = Math.max(...ords);
          const canBeat = legalPlays(s.hands[partner], combo, lv).length > 0;
          rows.push({
            idx: s.i, leadSeat: seat, t: combo.t, top, size: sizeBucket(top),
            pRest, pBucket: restBucket(pRest), canBeat,
          });
        }
        trickPlays.push({ seat, idx: s.i, refIdx: s.i });
      } else {
        trickPlays.push({ seat, idx: s.i });
      }
      lastPlay = s; passed.clear();
    } else if (s.kind === 'pass') {
      if (lastPlay) passed.add(s.seat);
    } else continue;
    if (lastPlay) {
      const alive = [0, 1, 2, 3].filter(x => s.rest[x] > 0);
      const others = alive.filter(x => x !== lastPlay.seat);
      if (others.length === 0 || others.every(x => passed.has(x))) close();
    }
  }
  close();
  return rows;
}

const rows = [];
const t0 = Date.now();
let games = 0, stuck = 0;
for (let n = 0; n < N; n++) {
  const g = new GuandanGame({
    levelIdx: n % 4, auto: true, autoMs: 0, aiSeat0: true, skill: 'master',
    aiFactory: (seat, lv, sk) => createAI(seat, lv, sk),
    seed: 700000 + n,
  });
  let i = 0;
  for (; i < 3000 && g.phase !== '本局结束'; i++) await wait(2);
  if (g.phase !== '本局结束') { stuck++; continue; }
  games++;
  rows.push(...analyze(g.replay, g.level));
  if (n % 40 === 39) console.log(`  ...${n + 1} 局，领出样本 ${rows.length}，${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

const cnt = (f) => rows.filter(f).length;
const pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '—';
const group = (keys) => {
  const m = new Map();
  for (const r of rows) {
    const k = keys(r).join('｜');
    const e = m.get(k) || { n: 0, canBeat: 0, took: 0, tookWin: 0 };
    e.n++;
    if (r.canBeat) e.canBeat++;
    if (r.partnerTook) e.took++;
    if (r.partnerTook && r.winTeam === r.leadSeat % 2) e.tookWin++;
    m.set(k, e);
  }
  return m;
};
const show = (title, m, sort) => {
  console.log(`\n── ${title} ──`);
  const entries = [...m.entries()].sort(sort);
  console.log('桶｜次数｜对家能接%｜对家接手%｜接手且赢墩%');
  for (const [k, e] of entries) {
    console.log(`${k}｜${e.n}｜${pct(e.canBeat, e.n)}｜${pct(e.took, e.n)}｜${pct(e.tookWin, e.n)}`);
  }
};

console.log(`\n喂牌拆解：${games} 局（卡死 ${stuck}），对家剩≤6 张时的领出 ${rows.length} 次`);
const totalCanBeat = cnt(r => r.canBeat), totalTook = cnt(r => r.partnerTook);
console.log(`对家能接住（上帝视角）：${pct(totalCanBeat, rows.length)}`);
console.log(`对家实际接手：${pct(totalTook, rows.length)}；接手中赢下该墩：${pct(cnt(r => r.partnerTook && r.winTeam === r.leadSeat % 2), totalTook)}`);
console.log(`能接但没接（对家侧病灶）：${pct(cnt(r => r.canBeat && !r.partnerTook), totalCanBeat || 1)}（占全部 ${pct(cnt(r => r.canBeat && !r.partnerTook), rows.length)}）`);
show('按牌型', group(r => [r.t]), (a, b) => b[1].n - a[1].n);
show('按大小', group(r => [r.size]), (a, b) => b[1].n - a[1].n);
show('按对家剩牌档', group(r => [r.pBucket]), (a, b) => b[1].n - a[1].n);
show('按 牌型×剩牌档（单张/对子细分）', group(r => [r.t, r.pBucket]), (a, b) => b[1].n - a[1].n);
