/* probe-v99（2026-12-15，fix99 · 两张新截图）
 *
 * 图1（A 层）：手牌 KKK+777（剩 6 张、2 手），自由出牌。AI 让出"三个K带对7"
 *   只留单7；用户："这里还是走777保险，可以用KKK收，走KKK77剩下一张小7不好走"。
 *   根因：残局"剩一手"硬牌判据 restIsHard 只认炸/同花顺/天王与 1~2 张王/级牌
 *   ——封顶的普通同型（外面已凑不出更大的三张/对子/单张）不算硬牌，
 *   trio2 靠 endgameBig(+26)+pairFromTrio(+56) 压过了留 KKK 的三张7。
 *   补丁：rest 与所出这手同型 + unseenBeaterCount===0（封顶）+ 同点同型外面也
 *   凑不出（对手用同点三张/对子平压，我压不回去）→ restIsHard=true → hardFinisher +90。
 *
 * 图2（A 层，三个缺口）：回放页第 81/142 步——左手AI 剩 9 张、刚出钢板5-6，
 *   我 24 张（5 手）手里两个炸（4张7、三张J+配）。AI 建议"不要"，用户：
 *   "AI没有建议我开炸，其实我可以考虑炸，我有两个炸弹，应该考虑拿炸弹换牌权"。
 *   a) 候选覆盖：炸弹候选被 est 粗排挤出精算池——bombLedger 点名的"三张J+配"
 *      和"4张2"连分都没打（scored 只有 12 个候选，没有它们）。
 *   b) 早退文案自相矛盾：best.why 末句取了加分句（"钢板是全场最罕见的型……
 *      整组走大概率直接拿牌权"）→ "这手不能出——因为出它很好"。
 *   c) pass 路径从不交代炸弹的账：altBomb 只在出了普通牌时才有，劝"不要"时
 *      一个字的炸弹账都没有。现在 story 按 bombLedger 点名两门炸，并给出
 *      炸了会怎样（拆同花顺、手数 5→7、对手最少 9 张还没到必须管的线）。
 *   决策本身保留"不要"：对手 9 张 > 六必治线（📖《四不炸，五要管，六必治》），
 *   炸只换一次牌权、收不回本（📖《炸弹只花在三个地方》）——但账必须算过、
 *   亮出来（本探针 S7/S8 锁住）。
 *
 * 用法：node test/probe-v99.mjs
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import * as T from '../coach/tactics.js';
import { createMemory } from '../guandan-partner.js';
import { readFileSync } from 'node:fs';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const S = C.SUIT;
const LV = 15;                       // 打 2（rank 15）
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};

const noLog = { partnerPlays: () => [], myPlays: () => [], plays: [], partnerPassed: () => false };
function run(hand, counts, seen, last = null, lastPlayer = 0) {
  const mem = createMemory(LV, 0, hand);
  return B.advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat: 2, counts,
    totalLeft: counts.reduce((a, b) => a + b, 0), log: noLog, mem, seen, level: LV, passes: [] });
}
const pickName = (r) => (r.combo ? `${r.combo.t} ${r.combo.cards.map(c => C.RANK_NAME[C.rankOf(c)]).join('')}` : '不要');

function seenFill(hand, dead) {
  const seen = new Array(196).fill(0);
  const inH = new Set(hand);
  for (let id = 0; id <= 195; id++) {
    if (C.isJoker(id)) { seen[id] = 1; continue; }
    if (inH.has(id)) continue;
    if (dead.has(C.rankOf(id))) seen[id] = 1;
  }
  return seen;
}

/* ── 图1：残局封顶同型 → hardFinisher ── */
const H_KKK777 = [mk(13, S.CLUB), mk(13, S.CLUB, 1), mk(13, S.HEART),
  mk(7, S.SPADE), mk(7, S.HEART), mk(7, S.DIAMOND)];
const DEAD_NO_BIG = new Set([14, 15, 6, 8, 12, 13, 3, 4, 5, 11]);   // A/级牌/王/10/6/3/4/5 断

check('S1 图1：KKK+777 自由出牌 → 出三个7（留 KKK 收），不出 KKK77', () => {
  const r = run(H_KKK777, [6, 13, 8, 0], seenFill(H_KKK777, DEAD_NO_BIG));
  if (pickName(r) !== 'triple 777') throw new Error(`实际出：${pickName(r)}`);
  const sc = B.__dbg.last.scored;
  const t7 = sc.find(x => x.p.t === 'triple' && x.p.rank === 7);
  const kk77 = sc.find(x => x.p.t === 'trio2' && x.p.trio === 13);
  if (!(t7 && kk77)) throw new Error('候选缺 triple7 或 trio2-K');
  if (!(t7.s > kk77.s)) throw new Error(`三7(${t7.s}) 没压过 KKK77(${kk77.s})`);
  if (!(t7.facts || []).some(f => f.k === 'hardFinisher')) throw new Error('三7 没有 hardFinisher 加分');
  if (kk77.restIsHard) throw new Error('KKK77 不该被当成硬牌收官');
});

check('S1b 图1 文案：讲清"先走7、KKK 留最后收"（hardFinisher 叙事）', () => {
  const r = run(H_KKK777, [6, 13, 8, 0], seenFill(H_KKK777, DEAD_NO_BIG));
  const txt = [r.text || '', ...(r.story || [])].join(' ');
  if (!/留|收/.test(txt)) throw new Error(`文案没讲"留 KKK 收"：${txt.slice(0, 120)}`);
});

check('S2 图1 对照：A 未断（外面还能组 AAA 压 777）→ 退回 KKK77', () => {
  const dead = new Set([15, 6, 8, 12, 13, 3, 4, 5, 11]);
  const r = run(H_KKK777, [6, 13, 8, 0], seenFill(H_KKK777, dead));
  if (pickName(r) !== 'trio2 KKK77') throw new Error(`实际出：${pickName(r)}`);
});

check('S3 图1 对子版：对7+对K、A/级/王断 → 先出对7留对K', () => {
  const H = [mk(13, S.CLUB), mk(13, S.HEART), mk(7, S.SPADE), mk(7, S.HEART)];
  const r = run(H, [4, 13, 8, 0], seenFill(H, DEAD_NO_BIG));
  if (pickName(r) !== 'pair 77') throw new Error(`实际出：${pickName(r)}`);
});

check('S4 图1 单张版：7+K、A/级/王断 → 先出单7留 K', () => {
  const H = [mk(13, S.CLUB), mk(7, S.SPADE)];
  const r = run(H, [2, 13, 8, 0], seenFill(H, DEAD_NO_BIG));
  if (pickName(r) !== 'single 7') throw new Error(`实际出：${pickName(r)}`);
});

check('S5 图1 边界：外面 K 只剩 2 张（同点也凑不出三张）→ 777 仍是封顶硬牌', () => {
  const seen = new Array(196).fill(0);
  const inH = new Set(H_KKK777);
  for (let id = 0; id <= 195; id++) {
    if (C.isJoker(id)) { seen[id] = 1; continue; }
    if (inH.has(id)) continue;
    const rr = C.rankOf(id);
    if ([14, 15, 6, 8, 12, 3, 4, 5, 11].includes(rr)) seen[id] = 1;
  }
  let un = 0;
  for (let id = 0; id <= 195; id++) {
    if (!C.isJoker(id) && C.rankOf(id) === 13 && !inH.has(id)) {
      if (un < 2) { seen[id] = 0; un++; } else seen[id] = 1;
    }
  }
  const r = run(H_KKK777, [6, 13, 8, 0], seen);
  if (pickName(r) !== 'triple 777') throw new Error(`实际出：${pickName(r)}`);
});

check('S6 同点守卫：外面还有 ≥3 张同点牌可平压 → 不把 777 当封顶硬牌', () => {
  /* 777+555，外面 7 还剩 5 张：对手可以用 777 压我的 555，我的 777 压不回去（同点不能反压） */
  const H = [mk(7, S.SPADE), mk(7, S.HEART), mk(7, S.DIAMOND),
    mk(5, S.SPADE), mk(5, S.HEART), mk(5, S.DIAMOND)];
  const dead = new Set([3, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15]);
  const r = run(H, [6, 13, 8, 0], seenFill(H, dead));
  const sc = B.__dbg.last.scored;
  const t5 = sc.find(x => x.p.t === 'triple' && x.p.rank === 5);
  if (t5 && t5.restIsHard) throw new Error('外面还有 5 张 7，555 却被判成封顶硬牌');
  if (r.facts && /hardFinisher/.test(JSON.stringify(r.facts))) throw new Error('不应出现 hardFinisher');
});

/* ── 图2：回放第 81 步（左手AI 9 张、钢板5-6）── */
const H24 = [
  mk(3, S.HEART, 0), mk(4, S.HEART, 0), mk(6, S.HEART, 0), mk(7, S.HEART, 0), mk(15, S.HEART, 0),
  mk(14, S.HEART, 0), mk(14, S.HEART, 1), mk(14, S.CLUB, 0), mk(15, S.HEART, 1), mk(8, S.DIAMOND, 0),
  mk(9, S.CLUB, 0), mk(10, S.SPADE, 0), mk(11, S.DIAMOND, 0), mk(12, S.DIAMOND, 0), mk(13, S.SPADE, 0),
  mk(13, S.SPADE, 1), mk(13, S.HEART, 0), mk(15, S.DIAMOND, 0), mk(15, S.CLUB, 0), mk(7, S.CLUB, 0),
  mk(7, S.HEART, 1), mk(7, S.DIAMOND, 0), mk(11, S.CLUB, 0), mk(11, S.CLUB, 1),
];
const LEFT9 = [
  mk(8, S.SPADE, 0), mk(8, S.SPADE, 1), mk(8, S.HEART, 0), mk(8, S.HEART, 1), mk(8, S.DIAMOND, 1),
  mk(14, S.CLUB, 1), mk(14, S.DIAMOND, 1), mk(11, S.SPADE, 0), mk(11, S.SPADE, 1),
];
const STEEL = [mk(5, S.SPADE), mk(5, S.CLUB), mk(5, S.DIAMOND), mk(6, S.SPADE), mk(6, S.CLUB), mk(6, S.DIAMOND)];
const IMG2 = (() => {
  const used = new Set([...H24, ...LEFT9, ...STEEL]);
  const lv6 = C.legalPlays(STEEL, null, LV).find(x => x.t === 'gangban');
  const rest = [];
  for (let d = 0; d < 2; d++) for (let s = 0; s < 4; s++) for (let r = 3; r <= 15; r++) {
    const c = mk(r, s, d); if (!used.has(c)) rest.push(c);
  }
  for (let d = 0; d < 2; d++) for (const s of [4, 5]) { const c = mk(15, s, d); if (!used.has(c)) rest.push(c); }
  const seen = new Array(196).fill(0);
  for (const c of [...rest.slice(39), ...STEEL]) seen[c]++;
  return { last: lv6, seen };
})();

check('S7 图2 候选覆盖：bombLedger 点名的两门炸（4张7、三张J+配）都进了精算池', () => {
  const led = T.bombLedger(H24, LV);
  if (led.playable !== 2) throw new Error(`bombLedger.playable=${led.playable}`);
  const r = run(H24, [24, 23, 16, 9], IMG2.seen, IMG2.last, 3);
  const sc = B.__dbg.last.scored;
  const hasQuasiJ = sc.some(x => x.p.t === 'bomb' && x.p.rank === 11 && x.p.cards.length === 4);
  const hasB2 = sc.some(x => x.p.t === 'bomb' && x.p.rank === 15 && x.p.cards.length === 4);
  const has7 = sc.some(x => x.p.t === 'bomb' && x.p.rank === 7 && x.p.cards.length === 4);
  if (!hasQuasiJ) throw new Error('三张J+配（4张准炸）没进 scored——又被打分池漏了');
  if (!hasB2) throw new Error('4张2 炸弹没进 scored');
  if (!has7) throw new Error('4张7 炸弹没进 scored');
  if (!r.pass) throw new Error(`应保持"不要"（9 张未到六必治线），实际出：${pickName(r)}`);
});

check('S8 图2 文案：劝不要的理由不得是加分句（不出现"整组走大概率直接拿牌权"）', () => {
  const r = run(H24, [24, 23, 16, 9], IMG2.seen, IMG2.last, 3);
  const all = [r.text || '', ...(r.reasons || []), ...(r.story || [])].join(' ');
  if (/这手不能出[^。]*大概率直接拿牌权/.test(all)) throw new Error(`理由自相矛盾：${r.text}`);
  if (!/要同时动 2 个炸弹/.test(r.text || '')) throw new Error(`理由没讲清为什么不能出：${r.text}`);
});

check('S9 图2 故事线：点名两门炸 + 炸了会怎样（拆同花顺、手数 5→7、对手 9 张）', () => {
  const r = run(H24, [24, 23, 16, 9], IMG2.seen, IMG2.last, 3);
  const st = (r.story || []).join(' ');
  if (!/2 个炸/.test(st)) throw new Error('没点名手上有 2 个炸');
  if (!/4张7/.test(st) || !/三张J\+配/.test(st)) throw new Error('没点名是哪两门炸');
  if (!/同花顺/.test(st)) throw new Error('没说拆同花顺的代价');
  if (!/5 涨到 7/.test(st)) throw new Error('没给手数账 5→7');
  if (!/9 张/.test(st)) throw new Error('没给对手最少剩 9 张的账');
  if (!/炸弹只花在三个地方/.test(st)) throw new Error('没挂 📖《炸弹只花在三个地方》');
});

check('S10 通用护栏（随机 160 局，桌面对A）：早退文案的理由段不得是加分语气；有炸可压的 pass 必须交代炸账', () => {
  const rnd = (() => { let a = 99099; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const deck = C.makeDeck ? C.makeDeck() : (() => {
    const a = [];
    for (let d = 0; d < 2; d++) for (let s = 0; s < 4; s++) for (let r = 3; r <= 15; r++) a.push(mk(r, s, d));
    for (let d = 0; d < 2; d++) { a.push(mk(15, 4, d)); a.push(mk(15, 5, d)); }
    return a;
  })();
  const lv = 8;
  const GAIN = /大概率直接拿牌权|账划算|赚得回来|能自己拿回牌权|一手牌走得掉|好棋/;
  let checkedPass = 0, bombPass = 0;
  for (let g = 0; g < 160; g++) {
    const d = deck.slice();
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    const myHand = d.slice(0, 25);
    const counts = [25, 27, 27, 27];
    const last = { t: 'pair', rank: 14, len: 2, cards: [mk(14, S.SPADE, 0), mk(14, S.HEART, 0)] };
    if (myHand.some(c => last.cards.includes(c))) continue;
    const seen = new Array(196).fill(0);
    for (const c of last.cards) seen[c]++;
    const mem = createMemory(lv, 0, myHand);
    const r = B.advise({ myHand, mySeat: 0, last, lastPlayer: 3, partnerSeat: 2, counts,
      totalLeft: 106, log: noLog, mem, seen, level: lv, passes: [] });
    if (r.pass) {
      checkedPass++;
      const txt = r.text || '';
      if (/^这手不能出——/.test(txt)) {
        const reason = txt.replace(/^这手不能出——/, '').split('。')[0];
        if (GAIN.test(reason)) throw new Error(`局${g} 加分句当"不能出"理由：${txt}`);
      }
      const canBomb = C.legalPlays(myHand, last, lv).some(p => ['bomb', 'tonghua', 'saturn'].includes(p.t));
      if (canBomb) {
        bombPass++;
        const st = [txt, ...(r.story || [])].join(' ');
        if (!/炸/.test(st) || !/(我没有动|先忍)/.test(st)) throw new Error(`局${g} pass 且能炸，却一字未提炸：${st.slice(0, 160)}`);
      }
    }
  }
  if (checkedPass < 10) throw new Error(`样本太少：pass=${checkedPass}`);
  if (bombPass < 3) throw new Error(`有炸可压的 pass 样本太少：${bombPass}`);
});

/* ── 源码卫生锁（防静默删改）── */
check('S11 源码锁：炸弹候选强制进池 / 早退理由滤加分句 / pass 炸弹账三处都在', () => {
  const br = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  const ex = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  if (!/for \(const p of cands\) if \(isBoom\(p\) && !top\.includes\(p\)\) top\.push\(p\)/.test(br))
    throw new Error('brain.js 少了"炸弹候选强制进精算池"');
  if (!/GAIN_WHY/.test(br)) throw new Error('brain.js 少了早退理由的加分句过滤');
  if (!/altBombPass/.test(ex)) throw new Error('explain.js 少了 pass 炸弹账渲染');
});

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
