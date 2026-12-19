/* probe-v102（2026-12-18，fix102 · 技巧落地审计固化）
 * 背景：用户要求"把互联网上和书里的掼蛋技巧都落实到位"。先证伪再动手——
 *   联网查了 5 本权威书（《中国掼蛋十大技巧》周文斌等/河海大学、《掼蛋传习》
 *   李旦生/中国掼蛋研究院、《叱咤江湖立鳌头》石巅/人民体育、《掼蛋入门到精通》
 *   兰国伟、《超简单掼蛋自学一本通》）+ 民间口诀，逐条核对引擎落地情况。
 *
 * 本探针锁住"已证明确实落实到位"的技巧，防止后续改动把它们改坏：
 *   S1 枪不打四：对手剩 4 张、我领出有炸+有整组 → 不开炸（3000 局实测 0 次违例）
 *   S2 逢五必管：对手剩 5 张我领出 → 不 pass（3000 局实测 0 次违例）
 *   S3 读牌避实击虚：两个对手都不要过该型 → readVoid fact +26 且 TIP_REF 引用
 *   S4 慎接对家硬牌：对家出炸弹/同花顺 → 不压（fix101 已锁，这里锁技巧页引用）
 *   S5 技巧页覆盖锁：书里十大技巧方向（定位/组牌/记牌/传牌/变牌/炸牌/套牌/
 *      让牌/拆牌/心理）在技巧页都有对应条目，且 rule 条目全被提示引用
 *   S6 断张叙述口径：story 说"已出完"的门与 seen 一致（记牌结论不假）
 * 用法：node test/probe-v102.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { TIPS, tipEngine } from '../coach/tips.js';
import { TIP_REF } from '../coach/explain.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m); };
const tierOf = c => c.t === 'saturn' ? 5 : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1) : c.t === 'tonghua' ? 3 : 0;
const seenOf = cards => { const s = new Array(196).fill(0); for (const c of cards || []) s[c] = 1; return s; };
function ctx(hand, lv, counts, seen = []) {
  return {
    mySeat: 0, partnerSeat: 2, seen, passes: [], log: noLog, endgame: null,
    mem: { countOf: s => (s === undefined ? 6 : (counts[s] ?? 0)), level: lv, seen },
    counts, totalLeft: counts.reduce((a, b) => a + b, 0), myHand: hand, level: lv,
  };
}

check('S1 枪不打四：对手剩4张领出，有炸+有整组 → 不开炸', () => {
  let tot = 0, bomb = 0;
  for (let it = 0; it < 240; it++) {
    const lv = [3, 5, 7, 9, 11, 13][it % 6];
    const br = [4, 6, 8, 10, 12][it % 5];
    const tr = [5, 7, 9, 11, 13].filter(x => x !== br)[it % 4];
    const hand = [mk(br,0),mk(br,1),mk(br,2),mk(br,3),mk(tr,0),mk(tr,1),mk(tr,2),
      mk(3,0),mk(4,1),mk(6,2),mk(13,3),mk(14,0)].filter(c => !C.isWildCard(c, lv));
    if (hand.length < 11) continue;
    const r = B.advise(ctx(hand, lv, [0, 4, 9, 9]));
    tot++;
    if (r.combo && tierOf(r.combo) > 0) bomb++;
  }
  assert(tot > 200, `样本不足 ${tot}`);
  assert(bomb === 0, `枪打四 ${bomb}/${tot} 局仍开炸`);
});

check('S2 逢五必管：对手剩5张领出 → 不 pass', () => {
  let tot = 0, passN = 0;
  for (let it = 0; it < 240; it++) {
    const lv = [3, 5, 7, 9, 11, 13][it % 6];
    const hand = [mk(4,0),mk(4,1),mk(4,2),mk(4,3),mk(9,0),mk(9,1),mk(13,0),mk(13,1),
      mk(6,0),mk(7,1),mk(14,0),mk(8,2)].filter(c => !C.isWildCard(c, lv));
    if (hand.length < 11) continue;
    const r = B.advise(ctx(hand, lv, [0, 5, 9, 9]));
    tot++;
    if (r.pass) passN++;
  }
  assert(tot > 200 && passN === 0, `逢五失控 ${passN}/${tot} 局 pass`);
});

check('S3 读牌避实击虚：对手都不要过该型 → readVoid + TIP_REF 引用', () => {
  const lv = 7;
  const hand = [mk(5,0),mk(5,1),mk(6,0),mk(6,1),mk(9,0),mk(9,1),mk(11,0),mk(11,1),
    mk(3,0),mk(4,0),mk(8,0),mk(12,0),mk(13,0),mk(14,0)];
  const passes = [
    { seat: 1, t: 'pair', rank: 5, cards: [mk(5,2), mk(5,3)] },
    { seat: 3, t: 'pair', rank: 9, cards: [mk(9,2), mk(9,3)] },
  ];
  const r = B.advise({ ...ctx(hand, lv, [0, 9, 9, 9]), passes });
  assert(r.combo && r.combo.t === 'pair', `未领对子：${r.combo ? C.comboText(r.combo, lv) : 'pass'}`);
  const facts = (B.__dbg.last?.scored || []).find(x => x.p === r.combo)?.facts || [];
  assert(facts.some(f => f.k === 'readVoid'), '未挂 readVoid fact');
  assert(TIP_REF.readVoid === 'pass-is-intel', 'readVoid 未挂技巧页引用');
});

check('S4 慎接对家硬牌：对家出炸弹 → 不压 + 技巧页引用存在', () => {
  const lv = 7;
  const hand = [mk(8,0),mk(8,1),mk(8,2),mk(8,3),mk(9,0),mk(9,1),mk(9,2),mk(9,3),
    mk(13,0),mk(13,1),mk(4,0),mk(6,1)];
  const last = { t: 'bomb', len: 4, rank: 5, cards: [mk(5,0),mk(5,1),mk(5,2),mk(5,3)] };
  const r = B.advise({ ...ctx(hand, lv, [0, 9, 9, 9], seenOf(last.cards)), last, lastPlayer: 2, lastSeat: 2 });
  assert(r.pass || !tierOf(r.combo), `压了对家炸弹：${r.combo ? C.comboText(r.combo, lv) : 'pass'}`);
  for (const id of ['dont-block-partner', 'bomb-three-places', 'bomb-small-early-big-late']) {
    assert(TIPS.some(t => t.id === id), `技巧页缺 ${id}`);
  }
});

check('S5 技巧页覆盖：书里十大技巧方向均有条目，rule 条目全被提示引用', () => {
  const ids = new Set(TIPS.map(t => t.id));
  /* 十大技巧方向 → 技巧页至少一条对应（id 或同义） */
  const directions = {
    '定位': 'role-lead-or-support', '组牌': 'order-clear-junk', '记牌': 'count-four-things',
    '传牌': 'endgame-feed-table', '变牌': 'wild-is-booster', '炸牌': 'bomb-three-places',
    '套牌': 'order-min-beat-pair', '让牌': 'dont-block-partner', '拆牌': 'break-for-effect',
    '心理': 'pass-is-intel',
  };
  for (const [d, id] of Object.entries(directions)) assert(ids.has(id), `技巧页缺「${d}」方向条目 ${id}`);
  /* 每条 rule 必须被 explain 引用（与 audit-tips-v93 同口径：源码字符串包含） */
  const exSrc = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  for (const t of TIPS) {
    if (tipEngine(t.id) === 'rule') {
      assert(exSrc.includes(`'${t.id}'`), `rule 条目 ${t.id}（${t.title}）未被引擎引用`);
    }
  }
});

check('S6 断张叙述口径：story 说「已出完」的门，seen 里确实全出完', () => {
  const lv = 7;
  const hand = [mk(4,0),mk(4,1),mk(9,0),mk(9,1),mk(13,0),mk(13,1),mk(6,0),mk(7,1),
    mk(11,0),mk(12,0),mk(14,0),mk(8,2)];
  const seen = [];
  for (let k = 0; k < 4; k++) seen.push(mk(3, 0, k)); // 3 只出 4 张（两副牌同点数 8 张，不算断）
  for (let s = 0; s < 2; s++) for (let k = 0; k < 4; k++) seen.push(mk(5, s, k)); // 5 全出完
  const r = B.advise(ctx(hand, lv, [0, 9, 9, 9], seen));
  const story = (r.story || []).join(' ');
  assert(story.includes('5') && story.includes('出完'), `story 未报 5 断张：${story.slice(0, 120)}`);
  assert(!story.includes('3 已经出完'), 'story 把未出完的 3 报成断张');
});

console.log(`\nprobe-v102：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
