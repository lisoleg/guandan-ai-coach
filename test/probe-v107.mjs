/* probe-v107.mjs — fix107 功能诉求固化（2026-12-22/23）
 * 用户图4："逐手点评应该对我的不要也进行点评，不要的是不是合理；
 *          历史对局应该存放在本地数据库而不是 localStorage，否则会丢失；
 *          另外就是 AI 建议应该在回放时进行重算"。
 * S1-S4 逐手点评覆盖 pass 步并按同一把尺评级；S5-S6 IndexedDB 主库 + 启动回填；
 * S7 回放页自动重算接线（防被静默删掉）。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import { GuandanGame, PHASE } from '../guandan-game.js';
import { hydrateArchive, saveGame, listGames, clearGames } from '../guandan-archive.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** 造一个只含"我出牌/我不要"的最小回放骨架，直接测评级逻辑 */
function makeGame(hands) {
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  g.hands = hands;
  g.replay = [];
  return g;
}
function addPlay(g, i, seat, cards, advice = null) {
  const combo = C.legalPlays([...cards], null, 15)[0] || { cards: [...cards], t: 'single', rank: C.rankOf(cards[0]) };
  g.replay.push({
    i, kind: 'play', seat, cards: [...cards], combo,
    hands: g.hands.map(h => [...h]),          // 出牌前快照
    rest: g.hands.map(h => h.length),
    hintCards: advice?.cards || [],
    advice,
  });
  g.hands[seat] = g.hands[seat].filter(c => !cards.includes(c));
}
function addPass(g, i, seat, advice = null) {
  g.replay.push({ i, kind: 'pass', seat, hands: g.hands.map(h => [...h]),
    rest: g.hands.map(h => h.length), advice });
}

console.log('probe-v107');

/* ── S1：逐手点评同时收录"出牌"与"不要"步，不要步显示"不要" ── */
check('S1 myPlayNotes 收录不要步并标注 kind=pass / combo=null', () => {
  const g = makeGame([[mk(7,0),mk(8,0),mk(9,0)], [mk(6,0)], [mk(10,0)], [mk(11,0)]]);
  addPlay(g, 0, 1, [mk(6,0)]);
  addPass(g, 1, 0, { pass: true, text: '这手不值', cards: null, label: '不要' });
  addPlay(g, 2, 0, [mk(7,0)]);
  const notes = g.myPlayNotes();
  if (notes.length !== 2) throw new Error(`应有 2 条（不要+出牌），实得 ${notes.length}`);
  if (notes[0].kind !== 'pass' || notes[0].combo !== null) throw new Error('首条不是不要步');
  if (notes[1].kind !== 'play' || !notes[1].combo) throw new Error('次条不是出牌步');
  if (notes[0].handNo !== 1 || notes[1].handNo !== 2) throw new Error('手号未按我行动次数编号');
});

/* ── S2：当时也建议不要 → 判"合理"，与实时提示同尺、不事后翻案 ── */
check('S2 当时建议不要、玩家也不要 → good', () => {
  const g = makeGame([[mk(7,0),mk(8,0),mk(9,0)], [mk(6,0)], [mk(10,0)], [mk(11,0)]]);
  addPlay(g, 0, 1, [mk(6,0)]);
  addPass(g, 1, 0, { pass: true, text: '拆结构不值', cards: null, label: '不要' });
  const n = g.stepNotes().get(1);
  if (!n || n.grade !== 'good') throw new Error(`应判 good，实得 ${n?.grade}`);
  if (!/也建议不要/.test(n.lines.map(l => l.t).join(''))) throw new Error('没讲清当时也建议不要');
});

/* ── S3：对手只剩 4 张、当时建议出牌却不要 → bad，并给出当时建议 ── */
check('S3 对手只剩 4 张仍不要 → bad + 当时建议', () => {
  const g = makeGame([[mk(13,0),mk(14,0),mk(9,0)], [mk(6,0),mk(6,1),mk(6,2),mk(6,3),mk(6,0,1)], [mk(10,0)], [mk(11,0),mk(11,1),mk(11,2),mk(11,3),mk(11,0,1)]]);
  addPlay(g, 0, 1, [mk(6,0)]);
  addPass(g, 1, 0, { pass: false, text: '出对K压住', cards: [mk(13,0),mk(13,1)], label: '对K' });
  const n = g.stepNotes().get(1);
  if (!n || n.grade !== 'bad') throw new Error(`应判 bad，实得 ${n?.grade}`);
  const t = n.lines.map(l => l.t).join('');
  if (!/只剩 4 张/.test(t) || !/对K/.test(t)) throw new Error(`没报对手剩牌/当时建议：${t}`);
});

/* ── S4：对家领牌且只剩 3 张、玩家不要 → good（不抢自家头游） ── */
check('S4 对家剩 3 张领牌、不要 → good（不抢头游）', () => {
  const g = makeGame([[mk(13,0),mk(14,0),mk(9,0)], [mk(6,0)], [mk(10,0),mk(10,1),mk(10,2),mk(10,3),mk(10,0,1),mk(10,1,1)], [mk(11,0)]]);
  addPlay(g, 0, 2, [mk(10,0),mk(10,1),mk(10,2)]);
  addPass(g, 1, 0, { pass: false, text: '三个K能压', cards: [mk(13,0)], label: '三个K' });
  const n = g.stepNotes().get(1);
  if (!n || n.grade !== 'good') throw new Error(`应判 good，实得 ${n?.grade}`);
  if (!/对家只剩 3 张/.test(n.lines.map(l => l.t).join(''))) throw new Error('没讲清对家快走完');
});

/* ── S5：IndexedDB 主库与启动回填接线 ── */
check('S5 存档以 IndexedDB 为主库且启动回填', () => {
  const a = src('../guandan-archive.js');
  for (const k of ['indexedDB.open', 'DB_NAME', 'DB_STORE', 'idbMirror', 'export async function hydrateArchive'])
    if (!a.includes(k)) throw new Error(`guandan-archive.js 缺 ${k}`);
  const h = src('../index.html');
  if (!h.includes('hydrateArchive().then')) throw new Error('index.html 启动未回填');
});

/* ── S6：同步 API 与 Node 降级不破坏 ── */
check('S6 Node 无 IDB：save/list/clear/hydrate 全可用', () => {
  clearGames();
  const g = makeGame([[mk(7,0)], [mk(6,0)], [mk(10,0)], [mk(11,0)]]);
  const id = saveGame(g, { finished: [0] });
  if (!id || listGames().length !== 1) throw new Error('存档失败');
  const r = hydrateArchive();
  if (!r || typeof r.then !== 'function') throw new Error('hydrateArchive 非异步');
  clearGames();
  if (listGames().length !== 0) throw new Error('清空失败');
});

/* ── S7：回放页自动重算建议（防被静默删掉） ── */
check('S7 回放每步自动调用 recomputeAdvice', () => {
  const h = src('../index.html');
  if (!/adviceCompareHtml\(step, LV\)/.test(h)) throw new Error('回放步未挂对照块');
  if (!/recomputeAdvice\(src, rp\.i\)/.test(h)) throw new Error('对照块未自动重算');
  if (!/第\$\{x\.handNo\}手/.test(h)) throw new Error('逐手点评行未渲染');
  if (!/x\.kind === 'pass' \? '不要'/.test(h)) throw new Error('逐手点评未显示不要标签');
});

console.log(`\nprobe-v107: ${pass} pass / ${fail} fail`);
if (fail) process.exit(1);
