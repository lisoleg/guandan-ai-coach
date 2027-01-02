/* probe-v119（2026-12-27，fix119 · 四项用户反馈防复发）
 *  ① 刷新后看不到历史对局：localStorage 配额撑爆时 IDB 主库仍写入，
 *     启动 hydrateArchive() 从磁盘回填并按 id 合并，listGames() 可见；
 *  ② 📖 技巧页引用可点击跳转并高亮对应条目；
 *  ③ 接管模式拟人节奏（按牌型 + 抖动，不再固定 1s 拍子）；
 *  ④ 技巧页 34 条 rule 全部在实战提示/双贡首攻里出现（不再"写着没做"）。
 * 用法：node test/probe-v119.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GuandanGame } from '../guandan-game.js';
import { TIPS, tipShortTitle, tipEngine } from '../coach/tips.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

/* ── ① 存档：伪造配额很小的 localStorage + 不会因配额失败而停写的 IndexedDB ── */
function makeStorageEnv(quota = 1200) {
  const disk = new Map(), ls = new Map();
  const localStorage = {
    getItem: k => ls.has(k) ? ls.get(k) : null,
    setItem: (k, v) => {
      if (String(v).length > quota) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
      ls.set(k, String(v));
    },
    removeItem: k => ls.delete(k),
    clear: () => ls.clear(),
  };
  const req = (fn) => {
    const r = {};
    Promise.resolve().then(() => {
      try { r.result = fn(); if (r.onsuccess) r.onsuccess(); }
      catch (e) { r.error = e; if (r.onerror) r.onerror(); }
    });
    return r;
  };
  const indexedDB = {
    open() {
      return req(() => ({
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        transaction(_name, mode) {
          const tx = {
            objectStore: () => ({
              clear: () => req(() => { if (mode === 'readwrite') disk.clear(); }),
              put: (g) => req(() => disk.set(g.id, JSON.parse(JSON.stringify(g)))),
              getAll: () => req(() => [...disk.values()].map(g => JSON.parse(JSON.stringify(g)))),
            }),
          };
          Promise.resolve().then(() => setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 0));
          return tx;
        },
      }));
    },
  };
  return { localStorage, indexedDB, disk, ls };
}
const pad = 'X'.repeat(2200);   // 单条存档就超过 localStorage 配额
function fakeGame(id) {
  return {
    archiveId: id, level: 'K', levelIdx: 3, roundNo: 1, seed: 1,
    initialHands: [[1], [2], [3], [4]],
    isOver: () => true, finished: [0],
    replay: [
      { i: 0, kind: 'play', seat: 0, cards: [1], combo: { t: 'single', cards: [1] },
        hands: [[1], [2], [3], [4]], rest: [1, 1, 1, 1], advice: { hint: pad } },
      { i: 1, kind: 'play', seat: 1, cards: [2], combo: { t: 'single', cards: [2] },
        hands: [[1], [2], [3], [4]], rest: [1, 1, 1, 1] },
      { i: 2, kind: 'pass', seat: 2, hands: [[1], [2], [3], [4]], rest: [1, 1, 1, 1] },
    ],
  };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('\n[1] 存档持久化 / 启动回填（fix119）');
await check('ITEM-A1 localStorage 配额爆满时 saveGame 仍写入 IndexedDB 主库', async () => {
  const env = makeStorageEnv();
  globalThis.localStorage = env.localStorage;
  globalThis.indexedDB = env.indexedDB;
  try {
    const arc = await import('../guandan-archive.js?probe119a=' + Date.now());
    for (const id of ['g1', 'g2', 'g3']) arc.saveGame(fakeGame(id));
    await sleep(30);
    assert(env.disk.size === 3, `IDB 未落全：${env.disk.size}/3`);
    assert(env.localStorage.getItem('guandan.archive.v1') === null, '镜像应因配额失败而不阻塞主库');
    assert(arc.listGames().length === 3, `会话内存缓存应可见 3 局，实际 ${arc.listGames().length}`);
  } finally { delete globalThis.localStorage; delete globalThis.indexedDB; }
});
await check('ITEM-A2 刷新页面（清 localStorage + 新模块实例）后 hydrateArchive 回填历史对局', async () => {
  const env = makeStorageEnv();
  globalThis.localStorage = env.localStorage;
  globalThis.indexedDB = env.indexedDB;
  try {
    const arc0 = await import('../guandan-archive.js?probe119b=' + Date.now());
    arc0.saveGame(fakeGame('gA'));
    arc0.saveGame(fakeGame('gB'));
    await sleep(30);
    // 模拟刷新：镜像丢失、模块重载（内存缓存清空），只剩 IndexedDB 磁盘
    env.ls.clear();
    const arc1 = await import('../guandan-archive.js?probe119c=' + Date.now());
    assert(arc1.listGames().length === 0, '回填前应为空');
    assert(!arc1.isArchiveHydrated(), '回填前 hydrated 应为 false');
    const r = await arc1.hydrateArchive();
    assert(r.hydrated && r.total === 2 && r.fromIdb === 2, `回填结果异常：${JSON.stringify(r)}`);
    assert(arc1.isArchiveHydrated(), '回填后 hydrated 应为 true');
    assert(arc1.listGames().length === 2, `刷新后看不到历史：${arc1.listGames().length}`);
    assert(!!arc1.loadGame('gA') && !!arc1.loadGame('gB'), '按 id 读不回存档');
    // 回填后 localStorage 镜像不可写也不影响列表
    assert(env.ls.size === 0, '镜像写不进时不应影响内存列表');
  } finally { delete globalThis.localStorage; delete globalThis.indexedDB; }
});
await check('ITEM-A3 IDB 与本机镜像按 id 合并、去重且不丢两边独有局', async () => {
  const env = makeStorageEnv(20000);
  globalThis.localStorage = env.localStorage;
  globalThis.indexedDB = env.indexedDB;
  try {
    const arc0 = await import('../guandan-archive.js?probe119d=' + Date.now());
    arc0.saveGame(fakeGame('common'));
    await sleep(30);
    env.ls.set('guandan.archive.v1', JSON.stringify({ v: 1, games: [
      { ...arc0.loadGame('common'), ts: 1 },
      { v: 1, id: 'localOnly', ts: 9999999999999, level: 'K', steps: [], deal: [], result: { myRank: 1 } },
    ] }));
    const arc1 = await import('../guandan-archive.js?probe119e=' + Date.now());
    const r = await arc1.hydrateArchive();
    assert(r.total === 2, `合并后应 2 局，实际 ${r.total}`);
    assert(arc1.listGames().some(g => g.id === 'common') && arc1.listGames().some(g => g.id === 'localOnly'),
      '合并丢了某一边独有的局');
  } finally { delete globalThis.localStorage; delete globalThis.indexedDB; }
});

console.log('\n[2] 📖 技巧引用可点击跳转（fix119）');
await check('ITEM-A4 引用渲染成可点 .tipref，并转义文本防 XSS', () => {
  assert(/\.tipref\{[^}]*cursor:pointer/.test(html), '缺少 .tipref 可点击样式');
  assert(/function htmlEsc\(s\)[\s\S]*?replace\(\/\[&<>"'\]\/g/.test(html), '缺少 HTML 转义');
  assert(html.includes('const re = /（📖《([^》]+)》）/g;'), '缺少引用正则');
  assert(/onclick="openTip\('\$\{id\}'\)"/.test(html), '引用未绑定 openTip 点击');
  assert(html.includes('onkeydown='), '引用缺少键盘可达性');
  assert(/tipIdOfShort[\s\S]*?TIPS\.map\(t => \[tipShortTitle\(t\.id\), t\.id\]\)/.test(html),
    '短名→id 映射没有来自 tips.js');
});
await check('ITEM-A5 openTip 打开技巧页、滚动到条目并高亮', () => {
  assert(/window\.openTip = \(id\) =>/.test(html), '缺少 window.openTip');
  assert(/openTips\(\)/.test(html) && /getElementById\('tip-' \+ id\)/.test(html), '未打开技巧页或未定位条目');
  assert(/scrollIntoView/.test(html) && /classList\.add\('hl'\)/.test(html), '未滚动/未高亮');
  assert(/\.tip-item\.hl/.test(html), '缺少高亮样式');
  assert(/id="tip-\$\{t\.id\}"/.test(html), '技巧条目 id 与 openTip 不一致');
  assert((html.match(/tipifyHtml\(/g) || []).length >= 6, 'tipifyHtml 渲染点不足（提示/点评/回放/对比）');
});

console.log('\n[3] 接管模式拟人节奏（fix119）');
await check('ITEM-A6 setAuto(true) 开启 humanPace，按牌型给区间与抖动', () => {
  const g = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0, seed: 20261206 });
  assert(g._paceDelay({ t: 'bomb', cards: new Array(4) }) === 0, '测试 autoMs:0 应 0 停顿');
  g.setAuto(true);
  assert(g.humanPace === true, 'setAuto(true) 未启用 humanPace');
  assert(g.takeoverMs === null, '接管模式应清掉固定 takeoverMs');
  for (let i = 0; i < 20; i++) {
    const d0 = g._paceDelay(null), d1 = g._paceDelay({ t: 'single' }),
      d2 = g._paceDelay({ t: 'pair' }), d3 = g._paceDelay({ t: 'trio2', cards: new Array(5) }),
      d4 = g._paceDelay({ t: 'bomb', cards: new Array(4) }), d5 = g._paceDelay({ t: 'saturn' });
    assert(d0 >= 520 && d0 <= 920, `过牌停顿越界：${d0}`);
    assert(d1 >= 650 && d1 <= 1150, `单张停顿越界：${d1}`);
    assert(d2 >= 750 && d2 <= 1250, `对子停顿越界：${d2}`);
    assert(d3 >= 900 && d3 <= 1500, `整组停顿越界：${d3}`);
    assert(d4 >= 1300 && d4 <= 2500, `炸弹停顿越界：${d4}`);
    assert(d5 >= 1800 && d5 <= 2600, `天王停顿越界：${d5}`);
  }
  const vals = new Set(Array.from({ length: 20 }, () => g._paceDelay({ t: 'single' })));
  assert(vals.size > 5, '停顿没有抖动，像节拍器');
  g.setAuto(false);
  assert(g.humanPace === false && g._paceDelay({ t: 'bomb' }) === 0, 'setAuto(false) 应关闭拟人节奏');
});
await check('ITEM-A7 _autoLoop 优先级：takeoverMs → autoMs → 拟人停顿', () => {
  const src = readFileSync(join(ROOT, 'guandan-game.js'), 'utf8');
  assert(/this\.takeoverMs \?\? this\.autoMs \?\? this\._paceDelay/.test(src), '自动出牌未走拟人节奏');
  assert(/const tip = this\.teach\(\);\s*const pause =/.test(src), '应先算建议再按牌型停顿');
});

console.log('\n[4] 技巧覆盖：rule 条目全部在实战提示中出现（fix119）');
await check('ITEM-A8 24 局实战提示覆盖 34 条 rule 技巧（含双贡首攻）', () => {
  const short2id = new Map(TIPS.map(t => [tipShortTitle(t.id), t.id]));
  const hit = new Map();
  let turns = 0, maxLen = 0;
  const SEEDS = [20261206, 20261207, 20261208, 20261209, 20261210, 20261211, 20261212, 20261213];
  for (const seed of SEEDS) for (let rep = 0; rep < 3; rep++) {
    const game = new GuandanGame({ levelIdx: (seed + rep) % 13, auto: true, autoMs: 0, seed: seed + rep * 1000 });
    let guard = 0;
    while (!game.isOver() && guard++ < 20000) {
      if (game.phase !== '出牌') break;
      if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
      const t = game.teach();
      turns++;
      const txt = (t.story || []).join('');
      maxLen = Math.max(maxLen, txt.length);
      for (const m of txt.matchAll(/（📖《([^》]+)》）/g)) {
        const id = short2id.get(m[1]);
        if (id) hit.set(id, (hit.get(id) || 0) + 1);
      }
      if (t.combo) game.playHuman(t.combo.cards);
      else if (!game.passHuman().ok) break;
    }
  }
  // 双贡局首攻首出单张必须挂引用（首轮无进贡，需单独构造）
  for (let seed = 20261206; seed < 20261230; seed++) {
    const game = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0, seed });
    game.tributes.push({ kind: 'tribute', from: 1, to: 0, card: 100, name: '大王' },
      { kind: 'tribute', from: 3, to: 2, card: 101, name: 'A' });
    game.turn = 0;
    const txt = (game.teach().story || []).join('');
    if (txt.includes(`《${tipShortTitle('double-tribute-single')}》`)) {
      hit.set('double-tribute-single', (hit.get('double-tribute-single') || 0) + 1);
    }
  }
  /* fix147：残局逢五出双/逢六出三——24 局自然流里 fix147 打法变化（喂牌/便宜必治）
   * 使「对手剩 5/6 时我领对/三张」的窗口变少，单独构造：截断对手手牌到 5/6 张，
   * 扫 seed 找 AI 领出选中该牌型的局，teach() 必须挂《逢五出双 逢六出三》。 */
  for (const [oppN, wantT] of [[5, 'pair'], [6, 'triple']]) {
    for (let seed = 20261206; seed < 20261270 && !hit.get('endgame-5double-6triple'); seed++) {
      const game = new GuandanGame({ levelIdx: seed % 13, auto: true, autoMs: 0, seed });
      game.hands[1] = game.hands[1].slice(0, oppN);
      game.hands[2] = game.hands[2].slice(0, 15);
      game.hands[3] = game.hands[3].slice(0, 14);
      game.turn = 0;
      const t = game.teach();
      if (!t.combo || t.combo.t !== wantT) continue;
      const txt = (t.story || []).join('');
      if (txt.includes(`《${tipShortTitle('endgame-5double-6triple')}》`)) {
        hit.set('endgame-5double-6triple', (hit.get('endgame-5double-6triple') || 0) + 1);
      }
    }
    assert(hit.get('endgame-5double-6triple'),
      `构造残局（对手剩${oppN}领${wantT}）也未挂 endgame-5double-6triple——提示引擎引用断了`);
  }
  const missing = TIPS.filter(t => tipEngine(t.id) === 'rule' && !hit.get(t.id)).map(t => t.id);
  assert(turns > 300, `决策点太少：${turns}`);
  assert(maxLen <= 620, `提示超 620 字护栏：${maxLen}`);
  assert(missing.length === 0, `技巧页规则未出现在提示中：${missing.join(', ')}`);
  console.log(`   决策点 ${turns}，最长提示 ${maxLen} 字，规则技巧 ${TIPS.filter(t => tipEngine(t.id) === 'rule').length} 条全覆盖`);
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
