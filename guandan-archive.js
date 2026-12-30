/**
 * guandan-archive.js —— 对局存档（fix98）
 *
 * 用户诉求（2026-12-15）："每一局牌都保存下来可以重新看重新复盘" +
 * "回放页把 AI 当时的建议完整显示出来，同时给出最新代码实现的建议对比，
 *   以便观察 AI 是否进步了"。
 *
 * 设计要点：
 * 1. **存档只存数据，不存行为**——每步记 {kind, seat, cards, combo, hands, rest}，
 *    外加"轮到我时"那一刻的判定快照 `advice.snap`（手牌/桌面/各家张数/已见牌）。
 *    用最新的引擎在旧局面上重算，才能看出"同一个局面，新代码给的建议变没变"。
 * 2. **重算不靠猜**：mem 由"存档里的历史出牌"重新喂一遍（createMemory 的 seen 与
 *    各家剩牌都是这么算出来的），log 由"我该出牌之前的所有出牌"造一个只读壳
 *    （引擎只用到 log.partnerPlays）。
 * 3. **存储可降级**：浏览器以 IndexedDB 为主库（fix107：localStorage 会被清缓存/隐私
 *    策略抹掉、且 5MB 配额易满，用户明确要求"历史对局存放在本地数据库而不是
 *    localStorage，否则会丢失"）；localStorage 保留为同步镜像，保证既有同步 API
 *    （saveGame/loadGame/listGames）与 Node 闸门探针零改动可用。Node/无 IDB 时落内存。
 */

import { comboText } from './guandan-core.js';
import { createMemory } from './guandan-partner.js';
import { makeEndgameHook } from './guandan-teach.js';
import { advise as brainAdvise } from './coach/brain.js';

const KEY = 'guandan.archive.v1';
const DB_NAME = 'guandan_archive_db';
const DB_STORE = 'games';
const DB_VER = 1;
const MAX_GAMES = 100;         // 主库保留局数（IndexedDB 主库 / 会话内存缓存）
const MAX_LS = 6;              // localStorage 只做同步镜像的最近 6 局，防 5MB 配额撑爆
const SCHEMA = 1;

/* ── 存储层（fix119，用户"刷新页面后看不到历史对局了"）──────────────────
 * 旧版三个坑一起导致刷新丢历史：
 *  ① 每局存档把每一步的四家手牌 + advice.snap.seen(196) 全塞进 localStorage，
 *     30 局很快撑爆 5MB；writeRaw 失败后 writeAll 直接 return false，
 *     idbMirror 也被一起跳过——新局从此一个都不落盘。
 *  ② 每次写入都 clear() 整个 IndexedDB 再重写全部；任一环节失败就是全丢。
 *  ③ 启动回填只在 localStorage 能写回时才生效，写不回去就仍然 listGames() 为空。
 * 改为：IndexedDB 主库 + 会话内存缓存为准；localStorage 只留最近几局做同步
 * 镜像（失败无所谓）；写入永远镜像到 IDB；启动回填后列表直接读内存缓存。 */
const memBox = { raw: null };
let memCache = null;           // 会话内主缓存：写操作 / hydrate 后都以它为准
let archiveHydrated = false;
function store() {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
  } catch { /* 隐私模式下访问即抛 */ }
  return null;
}
function parseGames(raw) {
  try {
    const d = JSON.parse(raw || 'null');
    if (!d || d.v !== SCHEMA || !Array.isArray(d.games)) return [];
    return d.games.filter(g => g && g.id);
  } catch { return []; }
}
function readLocal() {
  const s = store();
  try { return parseGames(s ? s.getItem(KEY) : memBox.raw); } catch { return []; }
}
function readAll() {
  if (memCache !== null) return memCache;
  return readLocal();
}
function mergeById(a, b) {
  const byId = new Map();
  for (const g of [...a, ...b]) {
    if (!g || !g.id) continue;
    const old = byId.get(g.id);
    if (!old || (g.ts || 0) >= (old.ts || 0)) byId.set(g.id, g);
  }
  return [...byId.values()].sort((x, y) => (y.ts || 0) - (x.ts || 0)).slice(0, MAX_GAMES);
}
/** 只写 localStorage 镜像：从最近几局开始试，写不进就算了（主库不依赖它） */
function persistLocal(games) {
  const s = store();
  const payload = (list) => JSON.stringify({ v: SCHEMA, games: list });
  if (!s) { memBox.raw = payload(games); return true; }
  for (const n of [MAX_LS, 3, 1]) {
    try { s.setItem(KEY, payload(games.slice(0, n))); return true; } catch { /* 换更小镜像再试 */ }
  }
  return false;
}
function writeAll(games) {
  const list = games.slice(0, MAX_GAMES);
  memCache = list;
  persistLocal(list);                 // 镜像：尽力而为
  idbMirror(list).catch(() => false); // 主库：无论 localStorage 成败都必须写
  return true;
}

/* ── IndexedDB 主库（fix107）：localStorage 只是同步镜像，真持久化靠这里 ── */
let dbPromise = null;
function idb() {
  if (typeof indexedDB === 'undefined' || !indexedDB) return Promise.resolve(null);
  if (!dbPromise) dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbPromise;
}
function idbMirror(games) {
  return idb().then(db => {
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const st = tx.objectStore(DB_STORE);
        st.clear();
        for (const g of games) st.put(g);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch { resolve(false); }
    });
  }).catch(() => false);
}
/** 启动回填：IndexedDB 磁盘 + localStorage 镜像按 id 合并，写回会话缓存与两边。
 *  回填完成后 listGames() 直接读缓存——即使 localStorage 被清空/配额满，
 *  刷新后历史列表也照样在。 */
export async function hydrateArchive() {
  let disk = [];
  try {
    const db = await idb();
    if (db) {
      disk = await new Promise(resolve => {
        try {
          const tx = db.transaction(DB_STORE, 'readonly');
          const req = tx.objectStore(DB_STORE).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        } catch { resolve([]); }
      });
    }
  } catch { disk = []; }
  const local = readLocal();
  const merged = mergeById(local, disk);
  memCache = merged;
  persistLocal(merged);                  // 镜像回填（写不进也不影响内存/主库）
  if (merged.length) idbMirror(merged).catch(() => false);
  archiveHydrated = true;
  return { restored: Math.max(0, merged.length - local.length), total: merged.length,
    fromIdb: disk.length, hydrated: true };
}
/** 启动回填是否已完成（UI 在未完成时显示"读取中"而不是"还没有存档"） */
export function isArchiveHydrated() { return archiveHydrated; }

/* ── 出牌/组合压平成纯数据（combo 里有数组，JSON 进出后要保持可读） ── */
function plainCombo(c) {
  if (!c) return null;
  const o = { ...c };
  if (Array.isArray(c.cards)) o.cards = [...c.cards];
  return o;
}

/** 把一局打完（或打到一半）的游戏压成存档记录 */
export function packGame(game, settle = null) {
  if (!game) return null;
  const tl = game.buildTimeline ? game.buildTimeline() : (game.replay || []);
  const steps = tl.map(s => {
    const o = {
      i: s.i, kind: s.kind, seat: s.seat,
      hands: (s.hands || []).map(h => [...h]),
      rest: Array.isArray(s.rest) ? [...s.rest] : (s.hands || []).map(h => h.length),
    };
    if (s.cards) o.cards = [...s.cards];
    if (s.combo) o.combo = plainCombo(s.combo);
    if (s.hint) o.hint = s.hint;
    if (s.hintCards) o.hintCards = [...s.hintCards];
    if (s.advice) o.advice = s.advice;
    if (s.reason) o.reason = s.reason;
    if (s.by != null) o.by = s.by;
    if (s.to != null) o.to = s.to;
    if (s.finish != null) o.finish = s.finish;
    /* voluntary：主动越牌上手（不是被迫跟）。引擎的搭档模型靠它判断"他惯用什么型"，
     * 存档时漏了它 → 重算时搭档读成 support、建议就变了（本探针 S3 抓到过）。 */
    if (s.kind === 'play') { o.voluntary = !!s.voluntary; o.auto = !!s.auto; }
    return o;
  });
  const finished = settle?.finished || [...(game.finished || [])];
  /* 名次：没进 finished 但我方已结束 = 末游（4）。旧写法给 0，列表里显示成"—" */
  const myIdx = finished.indexOf(0);
  const over = !!settle || game.isOver?.() === true;
  const myRank = myIdx >= 0 ? myIdx + 1 : (over ? 4 : 0);
  return {
    v: SCHEMA,
    id: game.archiveId || newId(),
    ts: Date.now(),
    level: game.level,
    levelIdx: game.levelIdx ?? null,
    roundNo: game.roundNo ?? 1,
    seed: game.seed ?? null,
    /* fix133：跨局状态 + 三家 AI 水平——中途恢复（切后台被杀后继续打）要用：
     * match 分数/级牌进度/进贡权决定下一副怎么开，skills 决定 AI 用什么水平 */
    match: {
      roundNo: game.roundNo ?? 1,
      teamScore: [...(game.teamScore || [0, 0])],
      rankProgress: [...(game.rankProgress || [0, 0])],
      lastRank: game.lastRank ? [...game.lastRank] : null,
      skills: { ...(game.skills || {}) },
    },
    deal: (game.initialHands || []).map(h => [...h]),
    steps,
    result: {
      finished: [...finished],
      myRank,
      up: settle?.up ?? null,
      doubleDown: !!settle?.doubleDown,
      matchOver: !!settle?.matchOver,
      done: over,
    },
  };
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** 存档（同一局重复调用会覆盖同一条） */
export function saveGame(game, settle = null) {
  const rec = packGame(game, settle);
  if (!rec) return null;
  game.archiveId = rec.id;
  const games = readAll().filter(g => g.id !== rec.id);
  games.unshift(rec);
  writeAll(games.slice(0, MAX_GAMES));
  return rec.id;
}

/** 对局中途存档（防刷新丢局）：同 id 覆盖，不额外占位 */
let lastTouch = 0;
export function touchGame(game) {
  if (!game || !game.replay || game.replay.length < 3) return null;
  /* 已结算的局不能被"中途存档"覆盖成未打完（结算那一条才带名次/升级）。
   * 另外每手都全量写 localStorage 太贵：1.2s 内只落一次。 */
  if (game.isOver?.()) return null;
  const now = Date.now();
  if (now - lastTouch < 1200) return null;
  lastTouch = now;
  return saveGame(game);
}

export function listGames() {
  return readAll().map(g => ({
    id: g.id, ts: g.ts, level: g.level, levelIdx: g.levelIdx, roundNo: g.roundNo,
    steps: g.steps?.length || 0,
    plays: (g.steps || []).filter(s => s.kind === 'play').length,
    deal: g.deal || [],
    myRank: g.result?.myRank || 0,
    up: g.result?.up ?? null,
    done: !!g.result?.done,
    doubleDown: !!g.result?.doubleDown,
    matchOver: !!g.result?.matchOver,
    finished: g.result?.finished || [],
  }));
}

export function loadGame(id) {
  return readAll().find(g => g.id === id) || null;
}

export function deleteGame(id) {
  writeAll(readAll().filter(g => g.id !== id));
}

export function clearGames() { writeAll([]); }

/* ══════════════ 用最新引擎重算"当时那一手该出什么" ══════════════ */

/** 只读 log 壳：引擎/搭档模型实际只用 partnerPlays */
function makeLog(steps) {
  const plays = steps.filter(s => s.kind === 'play').map(s => ({
    seat: s.seat, cards: s.cards || [], combo: s.combo || null,
    t: s.combo?.t || null, voluntary: !!s.voluntary,
  }));
  return {
    plays,
    partnerPlays: (seat) => plays.filter(p => p.seat === seat),
    myPlays: (seat) => plays.filter(p => p.seat === seat),
    lastPlayOf: (seat) => {
      for (let i = plays.length - 1; i >= 0; i--) if (plays[i].seat === seat) return plays[i];
      return null;
    },
    all: () => ({ plays, passes: steps.filter(s => s.kind === 'pass'), finished: [] }),
  };
}

/**
 * 用当前代码重算某个"我出牌"步的建议。
 * @returns {null | {error?:string, text:string, full:string, story:string[], pass:boolean,
 *                   comboText:string, combo:number[]|null, same:boolean}}
 */
export function recomputeAdvice(rec, idx) {
  const steps = rec?.steps || [];
  const st = steps[idx];
  const snap = st?.advice?.snap;
  /* v100 图6：pass 步也存了 advice.snap——"当时建议不要"同样要能在同一局面重算，
   * 否则复盘时玩家选"不要"的步恰恰看不到 AI 当时建议什么（用户点名的缺口）。 */
  if (!st || (st.kind !== 'play' && st.kind !== 'pass') || st.seat !== 0 || !snap) return null;
  const lv = rec.level;
  try {
    /* 1) 重建记牌器：createMemory 的 seen 就是"我的手牌 + 别人打出的牌"，
     *    所以按存档顺序把第 idx 步之前的每一手喂进去即可复原。 */
    const mem = createMemory(lv, 0, snap.hand);
    const done = steps.slice(0, idx);
    for (const s of done) {
      if (s.kind === 'play' && s.combo) mem.play({ seat: s.seat, cards: s.cards, combo: s.combo, level: lv });
    }
    /* 两家残局：当时 teach() 会走"精确穷举"分支，重算必须给同一套回调，
     * 否则同一局面在残局步会给出不同建议（假差异）。四家手牌取"我出牌前"那一步的快照。 */
    const alive = [0, 1, 2, 3].filter(s => (snap.counts[s] ?? 0) > 0);
    const handsBefore = steps[idx - 1]?.hands || rec.deal || [];
    /* fix117：快照的 snap.last 是原始桌面牌，我上一手拿牌权时它仍指向我自己——
     * 实时 teach() 会按 free 把 last 置 null，重算也必须同口径，否则残局精确
     * 穷举把"我自己的上一手"当成要压的桌面，实时与回放给出不同建议。 */
    const free0 = !snap.last || snap.lastPlayer === 0;
    const last0 = free0 ? null : snap.last;
    const endgame = (alive.length === 2 && (snap.totalLeft ?? 99) <= 20 && handsBefore.length === 4)
      ? makeEndgameHook({ hand: snap.hand, hands: handsBefore, seen: snap.seen || [],
        counts: snap.counts, last: last0, level: lv })
      : null;
    const r = brainAdvise({
      myHand: [...snap.hand], mySeat: 0,
      last: last0, lastPlayer: snap.lastPlayer,
      lastWon: snap.lastWon || null, tributeCount: snap.tributeCount || 0,
      tributeToPartner: snap.tributeToPartner || [],   // v100：贡牌明示，重算口径与实时一致
      partnerSeat: 2, counts: snap.counts, totalLeft: snap.totalLeft,
      log: makeLog(done), mem, seen: snap.seen || [],
      level: lv, passes: snap.passes || [], endgame,
    });
    const nowText = r.headline || r.text || '';
    const nowCombo = r.combo ? [...r.combo.cards] : null;
    const old = rec.steps[idx].advice;
    const sameCards = (a, b) => !!a && !!b && a.length === b.length && a.every(c => b.includes(c));
    const was = old?.cards || null;
    return {
      text: nowText,
      full: r.text || '',
      story: r.story || [],
      reasons: r.reasons || [],
      pass: !!r.pass,
      comboText: r.combo ? comboText(r.combo, lv) : '不要',
      combo: nowCombo,
      same: sameCards(was, nowCombo) || (!!old?.pass && !!r.pass),
    };
  } catch (e) {
    return { error: e?.message || String(e), text: '', full: '', story: [], pass: false, comboText: '算不出', combo: null, same: false };
  }
}

/** 存档里的"我当时建议"在 steps[i].advice 上（text/story/cards/label），
 *  recomputeAdvice 直接拿它做对比，不再单独导出一个同义函数。 */
