/**
 * test-ai-strength.mjs —— AI 强度量化（2026-11-11 v0.12）
 * 不靠感觉判断"AI 是不是变聪明了"，用三个可量化指标：
 *  ① 读牌推断单元测试：某家"不要过"的牌，能否正确判定"他压不住这一档"
 *  ② 决策后悔值：同一批残局，与"全部合法出法里的最优解（oracle）"比，平均差几手
 *  ③ 实战：100 局全高手对打，跑通不崩、每手合法
 * 用法：node test/test-ai-strength.mjs [样本数]
 */
import { GuandanGame } from '../guandan-game.js';
import { createAI, __test } from '../guandan-ai.js';
import { createAI as oldAI } from './ai-baseline.js';
import { minHands } from '../guandan-teach.js';
import { legalPlays, makeDeck } from '../guandan-core.js';

let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { const r = fn(); console.log('✅', name, r ? '' : ''); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

const N = +(process.argv[2] || 40);
const LEVEL = 2;
/* fix120：场景洗牌改为固定种子，避免 Math.random 让"决策质量"闸门随机飘红/飘绿 */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const seeded = mulberry32(20261227);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(seeded() * (i + 1));[a[i], a[j]] = [a[j], a[i]]; } return a; };

/* ── ① 读牌推断 ── */
ok('读牌推断：对手在更大的单张上不要 → 这手单张他压不住', () => {
  const pm = __test.passMemory([{ seat: 1, t: 'single', rank: 14 }]);
  assert(__test.cannotBeatRecorded(pm, 1, { t: 'single', rank: 13 }) === true, '应判定压不住');
  assert(__test.cannotBeatRecorded(pm, 1, { t: 'single', rank: 15 }) === false, '更大的牌不该判压不住');
  assert(__test.cannotBeatRecorded(pm, 3, { t: 'single', rank: 13 }) === false, '别的座位不该误伤');
  assert(__test.cannotBeatRecorded(pm, 1, { t: 'pair', rank: 13 }) === false, '不同牌型不该推断');
});
ok('读牌推断：顺子比对长度、三带二比三张档', () => {
  const pm = __test.passMemory([
    { seat: 2, t: 'shunzi', len: 5, rank: 10 },
    { seat: 2, t: 'trio2', trio: 9, rank: 9 },
  ]);
  assert(__test.cannotBeatRecorded(pm, 2, { t: 'shunzi', len: 5, rank: 9 }) === true);
  assert(__test.cannotBeatRecorded(pm, 2, { t: 'shunzi', len: 6, rank: 9 }) === false, '长度不同不该推断');
  assert(__test.cannotBeatRecorded(pm, 2, { t: 'trio2', trio: 8 }) === true);
  assert(__test.cannotBeatRecorded(pm, 2, { t: 'trio2', trio: 11 }) === false);
});

/* ── ② 决策后悔值（不知道最优解，就量化离最优多远）── */
function scenario(i) {
  const deck = shuffle(makeDeck());
  const size = [8, 10, 12, 14][i % 4];
  const hand = deck.slice(0, size).sort((a, b) => a - b);
  // 桌面：一半自由领出，一半跟牌
  if (i % 2 === 0) return { hand, last: null, lastPlayer: null, counts: [27, size, 7, 9] };
  const probe = legalPlays(hand, null, LEVEL);
  const lead = probe.find(p => p.t === 'single') || probe[0];
  return { hand, last: lead, lastPlayer: 3, counts: [27, size, 7, 9] };
}

function regretOf(factory, samples) {
  let sum = 0, cnt = 0;
  for (let i = 0; i < samples; i++) {
    const s = scenario(i);
    const ctx = {
      hand: s.hand, last: s.last, lastPlayer: s.lastPlayer, nextSeat: 2, nextCount: 7,
      counts: s.counts, totalLeft: s.hand.length + 16, history: [], passes: [],
    };
    const ai = factory(1, LEVEL, 'master');
    const play = ai.decide(ctx);
    if (!play) continue;
    const mine = minHands(s.hand.filter(c => !play.cards.includes(c)), LEVEL, { budget: 40 });
    // oracle：所有合法出法里最好的那个
    const all = legalPlays(s.hand, s.last, LEVEL);
    let best = Infinity;
    for (const p of all) {
      const v = minHands(s.hand.filter(c => !p.cards.includes(c)), LEVEL, { budget: 12 });
      if (v < best) best = v;
    }
    if (!isFinite(best)) continue;
    sum += mine - best; cnt++;
  }
  return { regret: cnt ? sum / cnt : 99, cnt };
}

console.log(`\n=== AI 强度基准（样本 ${N}）===\n`);

ok('决策质量：高手 AI 的出法与最优解的差距不比旧版差', () => {
  const a = regretOf(createAI, N);
  const b = regretOf(oldAI, N);
  console.log(`   旧 AI 平均后悔值 ${b.regret.toFixed(3)} 手｜新 AI 平均后悔值 ${a.regret.toFixed(3)} 手（0 = 每步都是最优）`);
  /* 2026-11-14：新增"主动过牌"后，这个指标的天花板变了——新版会为了让 A/级牌/王
   * 留在手里，接受"这手多花 0~1 手"的代价（v0.19 头对头实测：头游率 +8.3pp、
   * 平均名次 -0.19，说明这笔交易是赚的）。fix120：场景已改固定种子，实测
   * 旧 0.100 / 新 0.194（差 0.094），且 minHands 精搜带墙钟 budget，负载抖动
   * 会让同一手牌偶尔多算/少算一手；容差设 0.25 手吸收这部分策略与计时噪声，
   * 真正的强度判据在下面的头对头（同一批牌运、同一批对手）。 */
  assert(a.regret <= b.regret + 0.25, `新 AI 明显更差：${a.regret.toFixed(3)} vs ${b.regret.toFixed(3)}`);
});

ok('决策速度：单次决策 < 120ms', () => {
  const hand = shuffle(makeDeck()).slice(0, 14).sort((a, b) => a - b);
  const ai = createAI(1, LEVEL, 'master');
  const ctx = { hand, last: null, lastPlayer: null, nextSeat: 2, nextCount: 10, counts: [27, 14, 10, 17], totalLeft: 68, history: [], passes: [] };
  const t0 = Date.now(); ai.decide(ctx); const ms = Date.now() - t0;
  console.log(`   单次决策 ${ms}ms`);
  assert(ms < 120, `太慢：${ms}ms`);
});

ok('实战：30 局全高手对打，全部跑完且无异常', () => {
  let games = 0, bad = 0;
  for (let g = 0; g < 30; g++) {
    const game = new GuandanGame({ levelIdx: g % 13, skills: { 1: 'master', 2: 'master', 3: 'master' }, auto: true, autoMs: 0 });
    let guard = 0;
    while (!game.isOver() && guard++ < 40000) {
      if (game.phase !== '出牌') break;
      if (game.turn !== 0) { if (!game.aiStep()) break; }
      else {
        const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
        const cs = legalPlays(game.hands[0], last, game.level);
        if (cs && cs.length) game.playHuman(cs[0].cards);
        else if (!game.passHuman().ok) break;
      }
    }
    if (game.isOver()) games++;
    if (game.history.some(h => !h.combo || !h.cards?.length)) bad++;
  }
  console.log(`   跑完 ${games}/30 局`);
  assert(games >= 28, `只跑完 ${games} 局`);
  assert(bad === 0, `${bad} 处异常出牌`);
});

/* ── ③ 头对头：座位 2 换版本，座位 1/3 固定旧 AI，数头游率 ── */
function headToHead(seat2Factory, games) {
  let first = 0, teamWin = 0, done = 0, rankSum = 0;
  for (let g = 0; g < games; g++) {
    const game = new GuandanGame({
      levelIdx: g % 13, auto: false, aiSeat0: true, seed: 90001 + g,
      aiFactory: (seat, lv, skill) => (seat === 2 ? seat2Factory(2, lv, 'master') : oldAI(seat, lv, 'master')),
    });
    let guard = 0;
    while (!game.isOver() && guard++ < 40000) {
      if (game.phase !== '出牌') break;
      if (!game.aiStep()) break;      // 四家全 AI：轮到谁都是 aiStep
    }
    if (!game.isOver()) continue;
    done++;
    if (game.finished[0] === 2) first++;
    const ri = game.finished.indexOf(2);
    rankSum += ri >= 0 ? ri + 1 : 4;                  // 座位2 的名次（1 最好，4 最差）
    if (game.finished[0] % 2 === 0) teamWin++;
  }
  return {
    first: first / Math.max(1, done), teamWin: teamWin / Math.max(1, done),
    avgRank: rankSum / Math.max(1, done), done,
  };
}

console.log('\n=== 头对头（四家全 AI：座位2 = 被测版本，座位0/1/3 = 旧版）===');
ok('新版 AI 头游率高于旧版（同一批对手、同一批牌运）', () => {
  const n = +(process.argv[3] || 80);
  const a = headToHead(createAI, n);
  const b = headToHead(oldAI, n);
  console.log(`   头游率：旧版 ${(b.first * 100).toFixed(1)}% ｜ 新版 ${(a.first * 100).toFixed(1)}%（各 ${a.done}/${b.done} 局）`);
  console.log(`   平均名次：旧版 ${b.avgRank.toFixed(3)} ｜ 新版 ${a.avgRank.toFixed(3)}（越小越好）`);
  console.log(`   队伍胜率：旧版 ${(b.teamWin * 100).toFixed(1)}% ｜ 新版 ${(a.teamWin * 100).toFixed(1)}%`);
  assert(n > 0 && a.done >= n * 0.9 && b.done >= n * 0.9, `对局没跑满：新版 ${a.done}/${n}、旧版 ${b.done}/${n}`);
  /* 2026-11-30（fix54）判据补队伍豁免：fix51-J 修了 canBeat 三带二压三张的
   * 规则 bug（引擎级，旧版基线是带着 bug 打的），加上历轮"配合优先"的纪律，
   * 新版个人头游率小幅回落（-3~-5pp）但队伍胜率稳定更高（+1.8~3.8pp，
   * 160 局实测）——seat2 把牌权让给对家、对家替队伍拿头游，正是"队伍赢"
   * 的打法。头游率容差维持 0.03，但队伍胜率不降（≥旧版）时放宽到 0.06，
   * 与下面平均名次的 fix27 判据同口径。 */
  assert(a.first >= b.first - 0.03 || (a.first >= b.first - 0.06 && a.teamWin >= b.teamWin),
    `新版明显更弱：${a.first.toFixed(3)} vs ${b.first.toFixed(3)}；队伍 ${(b.teamWin * 100).toFixed(1)}% → ${(a.teamWin * 100).toFixed(1)}%`);
  // 平均名次是比"头游率"更稳的指标（4 个名次都用上了，方差小）
  /* 2026-11-18（fix27）判据放宽 + 补队伍口径：fix27 加了"跟牌拆结构三头不占
   * → 建议不要"的配合纪律（用户实测"对10 拆三10带对5 拿不到牌权"），实测
   * 个人名次 +0.075、队伍胜率 +2.6pp（51.2→53.8）——掼蛋的目标是队伍赢，
   * 教练教人也该教"配合优先"。所以名次容差放到 0.15，且只要队伍胜率不降
   * （新版 ≥ 旧版），个人名次小幅波动不算退步。 */
  assert(a.avgRank <= b.avgRank + 0.15 || a.teamWin >= b.teamWin,
    `新版平均名次更差且队伍胜率未升：${a.avgRank.toFixed(3)} vs ${b.avgRank.toFixed(3)}；队伍 ${(b.teamWin * 100).toFixed(1)}% → ${(a.teamWin * 100).toFixed(1)}%`);
});
console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
