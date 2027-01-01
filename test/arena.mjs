/** arena.mjs —— 强度竞技场（Phase 0）：两版 AI 对打，量头游率/队伍胜率/95%CI
 * 用法：
 *   node test/arena.mjs --games 1000 --jobs 4                       # 同码自检（默认 champ=cand=当前 AI）
 *   node test/arena.mjs --games 1000 --cand ./ai-cand.js            # 候选 vs 现役（候选文件放项目根，内部相对导入不受影响）
 *   node test/arena.mjs --games 200 --skill normal --out _a.json    # 指定水平/输出
 * 输出：头游率（候选队）、队伍胜率、双下率、每局手数/耗时、座位朝向分表、95% 置信区间。
 * 公平性：奇偶局对调候选队的座位朝向（0/2 vs 1/3），级牌轮转 n*7+seedbase)%4 同稳定性口径。
 * 并行：--jobs K 个子进程各跑 N/K 局，主进程汇总；产物 JSON 留档，退出码 0/1。
 */
import { GuandanGame } from '../guandan-game.js';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const arg = (k, d) => {
  const i = process.argv.indexOf('--' + k);
  return i >= 0 ? process.argv[i + 1] : d;
};
const NUM = (k, d) => Number(arg(k, d) ?? d);
const GAMES = NUM('games', 200);
const JOBS = Math.max(1, NUM('jobs', 1));
const SKILL = arg('skill', 'master');
const SEEDBASE = NUM('seedbase', 20270102);
const CHAMP = arg('champ', './guandan-ai.js');
const CAND = arg('cand', CHAMP);
const OUT = arg('out', null);
const ROLE = arg('role', 'master');
const WIDX = NUM('widx', 0);

const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function loadAI(rel) {
  const url = pathToFileURL(resolve(ROOT, rel));
  return (await import(url.href)).default ?? (await import(url.href));
}

/** 打一局。candParity=0 → 候选坐 0/2；=1 → 候选坐 1/3。返回记录。 */
/** 配合质量度量：从回放时间线离线重算（不依赖引擎内 seat0 专属判据）。
 * 逐墩重建：play 换桌面归属、pass 不换；一圈内其余活人全过 → 该墩归最后出牌者。
 * 每家计数：压对家（桌上是对家的牌还出）、压对家后该墩丢权/拿权、
 * 对家剩≤2张还压（抢对家快走完）、对家领牌时让牌（过）次数、
 * 对家剩≤6张时领小牌且对家接手（喂牌成功）。
 */
function coopStats(tl) {
  const seatAgg = { 0: null, 1: null, 2: null, 3: null };
  const blank = () => ({ plays: 0, leads: 0, overbeat: 0, overbeatWin: 0, overbeatLose: 0,
    stealLow: 0, passOnPartner: 0, feedLead: 0, feedTaken: 0 });
  for (const k of [0, 1, 2, 3]) seatAgg[k] = blank();
  let lastPlay = null;                 // 该墩最近一次出牌步
  let passed = new Set();              // 自上次出牌后已过牌的座位
  let trickPlays = [];                 // 本墩全部出牌步
  const closeTrick = () => {
    if (!lastPlay) return;
    const w = lastPlay.seat;
    for (const p of trickPlays) {
      if (p.overbeat) {
        if (w % 2 === p.seat % 2) seatAgg[p.seat].overbeatWin++;
        else seatAgg[p.seat].overbeatLose++;
      }
    }
    const first = trickPlays[0];
    if (first) {
      const partner = (first.seat + 2) % 4;
      if (first.partnerLow && trickPlays.some(p => p.seat === partner)) seatAgg[first.seat].feedTaken++;
    }
    lastPlay = null; passed.clear(); trickPlays = [];
  };
  for (const s of tl) {
    if (s.kind === 'renew') { closeTrick(); continue; }
    if (s.kind === 'play') {
      const seat = s.seat, a = seatAgg[seat];
      a.plays++;
      if (lastPlay) {
        const leaderSeat = lastPlay.seat;
        if (leaderSeat % 2 === seat % 2) {
          a.overbeat++;
          if (lastPlay.rest?.[leaderSeat] !== undefined && lastPlay.rest[leaderSeat] <= 2) a.stealLow++;
          trickPlays.push({ seat, overbeat: true });
        } else {
          trickPlays.push({ seat, overbeat: false });
        }
      } else {
        a.leads++;
        const partner = (seat + 2) % 4;
        const pLow = (s.rest?.[partner] ?? 27) <= 6;
        if (pLow) a.feedLead++;
        trickPlays.push({ seat, overbeat: false, partnerLow: pLow });
      }
      lastPlay = s; passed.clear();
    } else if (s.kind === 'pass') {
      if (lastPlay) {
        if (lastPlay.seat % 2 === s.seat % 2) seatAgg[s.seat].passOnPartner++;
        passed.add(s.seat);
      }
    } else continue;
    if (lastPlay) {
      const alive = [0, 1, 2, 3].filter(x => (s.rest?.[x] ?? 0) > 0);
      const others = alive.filter(x => x !== lastPlay.seat);
      if (others.length === 0 || others.every(x => passed.has(x))) closeTrick();
    }
  }
  closeTrick();
  return seatAgg;
}

const COOP_KEYS = ['plays', 'leads', 'overbeat', 'overbeatWin', 'overbeatLose', 'stealLow', 'passOnPartner', 'feedLead', 'feedTaken'];

async function playOne({ candMod, champMod, levelIdx, candParity, seed, skill }) {
  const t0 = Date.now();
  const factory = (seat, lv, sk) => {
    const mod = seat % 2 === candParity ? candMod : champMod;
    return mod.createAI(seat, lv, sk);
  };
  const g = new GuandanGame({
    levelIdx, auto: true, autoMs: 0, aiSeat0: true, skill,
    aiFactory: factory, seed,
  });
  let i = 0;
  for (; i < 3000 && g.phase !== '本局结束'; i++) await wait(2);
  const stuck = g.phase !== '本局结束';
  const finished = g.finished;
  const firstTeam = stuck ? -1 : finished[0] % 2;
  const winTeam = stuck ? -1 : firstTeam;
  const doubleDown = !stuck && finished.length >= 2 && finished[0] % 2 === finished[1] % 2;
  const plays = g.replay.filter(s => s.kind === 'play').length;
  const coop = coopStats(g.replay);
  const team = { plays: 0, leads: 0, overbeat: 0, overbeatWin: 0, overbeatLose: 0,
    stealLow: 0, passOnPartner: 0, feedLead: 0, feedTaken: 0 };
  for (const seat of [0, 1, 2, 3]) {
    if (seat % 2 !== candParity) continue;
    for (const k of COOP_KEYS) team[k] += coop[seat][k];
  }
  return {
    stuck, candParity, levelIdx,
    candFirst: !stuck && firstTeam === candParity,
    candWin: !stuck && winTeam === candParity,
    candDouble: !stuck && doubleDown && firstTeam === candParity,
    plays, ms: Date.now() - t0,
    coop: team,
  };
}

function ci95(p, n) {
  if (!n) return 0;
  return 1.96 * Math.sqrt((p * (1 - p)) / n);
}

function summarize(recs, label) {
  const n = recs.length;
  const ok = recs.filter(r => !r.stuck);
  const rate = (f) => ok.length ? ok.filter(f).length / ok.length : 0;
  const pFirst = rate(r => r.candFirst), pWin = rate(r => r.candWin), pDbl = rate(r => r.candDouble);
  const even = ok.filter(r => r.candParity === 0), odd = ok.filter(r => r.candParity === 1);
  const coop = {};
  for (const k of COOP_KEYS) coop[k] = ok.reduce((a, r) => a + (r.coop?.[k] || 0), 0);
  return {
    label, n, stuck: n - ok.length,
    firstRate: pFirst, firstCI: ci95(pFirst, ok.length),
    winRate: pWin, winCI: ci95(pWin, ok.length),
    doubleRate: pDbl,
    avgPlays: ok.length ? ok.reduce((a, r) => a + r.plays, 0) / ok.length : 0,
    avgMs: ok.length ? ok.reduce((a, r) => a + r.ms, 0) / ok.length : 0,
    evenFirst: even.length ? even.filter(r => r.candFirst).length / even.length : 0,
    oddFirst: odd.length ? odd.filter(r => r.candFirst).length / odd.length : 0,
    coop,
  };
}

function report(s) {
  console.log(`\n══ 竞技场结果：${s.label} ══`);
  console.log(`有效局数 ${s.n - s.stuck}/${s.n}（卡死 ${s.stuck}）`);
  console.log(`候选队头游率  ${(s.firstRate * 100).toFixed(1)}% ± ${(s.firstCI * 100).toFixed(1)}pp (95%CI)`);
  console.log(`候选队胜率    ${(s.winRate * 100).toFixed(1)}% ± ${(s.winCI * 100).toFixed(1)}pp (95%CI)`);
  console.log(`候选队双下率  ${(s.doubleRate * 100).toFixed(1)}%`);
  console.log(`平均 ${s.avgPlays.toFixed(0)} 手/局，${(s.avgMs / 1000).toFixed(1)}s/局`);
  console.log(`朝向公平性：坐0/2 ${(s.evenFirst * 100).toFixed(1)}% ｜ 坐1/3 ${(s.oddFirst * 100).toFixed(1)}%`);
  const bias = Math.abs(s.evenFirst - s.oddFirst);
  console.log(bias < 0.08 ? '座位偏差 <8pp，朝向公平' : `⚠ 座位偏差 ${(bias * 100).toFixed(1)}pp，建议加大局数或查引擎座位效应`);
  const c = s.coop;
  const pct = (a, b) => b > 0 ? (a / b * 100).toFixed(1) + '%' : '—';
  console.log(`── 候选队配合质量（${c.plays} 手）──`);
  console.log(`压对家率        ${pct(c.overbeat, c.plays)}（${c.overbeat} 次）`);
  console.log(`  压后拿权/丢权 ${pct(c.overbeatWin, c.overbeat)} / ${pct(c.overbeatLose, c.overbeat)}`);
  console.log(`对家剩≤2还压    ${c.stealLow} 次（抢对家快走完）`);
  console.log(`对家领牌让牌率  ${pct(c.passOnPartner, c.passOnPartner + c.overbeat)}`);
  console.log(`喂牌接住率      ${pct(c.feedTaken, c.feedLead)}（对家剩≤6 张时领出 ${c.feedLead} 次）`);
}

if (ROLE === 'worker') {
  const candMod = await loadAI(CAND);
  const champMod = await loadAI(CHAMP);
  const recs = [];
  for (let i = 0; i < GAMES; i++) {
    const rec = await playOne({
      candMod, champMod,
      levelIdx: (i * 7 + SEEDBASE + WIDX * 3) % 4,
      candParity: i % 2,
      seed: SEEDBASE + WIDX * 100003 + i,
      skill: SKILL,
    });
    recs.push(rec);
    if (rec.stuck) console.log(`  [w${WIDX}] #${i} 卡死`);
    if (i % 20 === 19) console.log(`  [w${WIDX}] ${i + 1}/${GAMES} 局完成`);
  }
  writeFileSync(resolve(ROOT, `_arena_w${WIDX}.json`), JSON.stringify({ recs, meta: { GAMES, SKILL, SEEDBASE, WIDX, CHAMP, CAND } }));
  process.exit(0);
}

// ── master：派发 K 个 worker，汇总 ──
console.log(`竞技场启动：${GAMES} 局 × ${JOBS} 进程 ｜ 水平 ${SKILL} ｜ 现役=${CHAMP} 候选=${CAND}`);
const per = Math.ceil(GAMES / JOBS);
const procs = [];
const t0 = Date.now();
for (let w = 0; w < JOBS; w++) {
  const args = [
    'test/arena.mjs', '--role', 'worker', '--widx', String(w),
    '--games', String(w === JOBS - 1 ? GAMES - per * (JOBS - 1) : per),
    '--skill', SKILL, '--seedbase', String(SEEDBASE),
    '--champ', CHAMP, '--cand', CAND,
  ];
  procs.push(new Promise((res, rej) => {
    const p = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { process.stderr.write(d); });
    p.on('exit', code => code === 0 ? res(out) : rej(new Error(`worker ${w} 退出码 ${code}`)));
  }));
}
await Promise.all(procs);
const recs = [];
for (let w = 0; w < JOBS; w++) {
  const f = resolve(ROOT, `_arena_w${w}.json`);
  if (existsSync(f)) {
    recs.push(...JSON.parse(readFileSync(f, 'utf8')).recs);
    unlinkSync(f);
  }
}
const s = summarize(recs, `现役=${CHAMP} vs 候选=${CAND}（skill=${SKILL}，${GAMES} 局）`);
report(s);
console.log(`用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
if (OUT) {
  writeFileSync(resolve(ROOT, OUT), JSON.stringify({
    meta: { games: GAMES, jobs: JOBS, skill: SKILL, seedbase: SEEDBASE, champ: CHAMP, cand: CAND, date: new Date().toISOString() },
    summary: s,
  }, null, 2));
  console.log(`明细已写 ${OUT}`);
}
process.exit(s.stuck ? 1 : 0);
