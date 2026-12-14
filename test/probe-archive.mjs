/* probe-archive —— fix98：每局存档 + 回放里"当时建议 vs 最新引擎"对比
 *
 * 断言目标：
 *  S1 我出牌的那一步必须记下 advice.snap（判定快照）与完整理由 story
 *  S2 packGame 存档结构完整（发牌/步数/结果），且 JSON 往返不丢字段
 *  S3 recomputeAdvice 用最新引擎在同一局面重算 —— 同一版代码必须复现当时的建议（same=true）
 *  S4 无 localStorage 的 Node 环境：save/list/load/delete 走内存兜底，不抛异常
 *  S5 对比用的是"最新引擎"，不是存档里的标签：篡改存档标签不影响 now 的建议
 */
import * as C from '../guandan-core.js';
import { readFileSync } from 'node:fs';
import { GuandanGame } from '../guandan-game.js';
import { packGame, saveGame, listGames, loadGame, deleteGame, clearGames, recomputeAdvice } from '../guandan-archive.js';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log('✅', name); }
  catch (e) { fail++; console.log('❌', name, '—', e.message); }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

/* ── 打一局"人跟着 AI 建议走"的牌（这样每一步都有人类决策点） ── */
function playOne({ level = 2, seed = 7 } = {}) {
  const g = new GuandanGame({ level, seed, rules: { tribute: false }, aiSeat0: false, autoMs: 0 });
  let guard = 0;
  while (g.phase === '出牌' && !g.isOver() && guard++ < 900) {
    if (g.turn === 0) {
      const t = g.teach();
      if (t.combo && g.playHuman(t.combo.cards).ok) continue;
      if (g.passHuman()) continue;
      // 兜底：AI 建议不可执行时，出最小合法手
      const lp = C.legalPlays(g.hands[0], (!g.last || g.lastPlayer === 0) ? null : g.last, g.level);
      if (!lp.length) break;
      g.playHuman(lp[0].cards);
    } else {
      g.aiStep();
    }
  }
  return g;
}

const g = playOne();
const tl = g.buildTimeline();
const mySteps = tl.filter(s => s.kind === 'play' && s.seat === 0);
const rec = packGame(g, { finished: g.finished });

check('S1 我每一手都存了判定快照与完整理由', () => {
  assert(mySteps.length >= 5, `人类决策点太少（${mySteps.length}）`);
  for (const s of mySteps) {
    assert(s.advice, `第 ${s.i} 步没有 advice`);
    assert(s.advice.snap && Array.isArray(s.advice.snap.hand), `第 ${s.i} 步没有 snap.hand`);
    assert(s.advice.snap.seen && s.advice.snap.seen.length === 196, `第 ${s.i} 步 seen 长度不对`);
    assert(typeof s.advice.text === 'string' && s.advice.text.length > 0, `第 ${s.i} 步 advice.text 空`);
    assert(Array.isArray(s.advice.story), `第 ${s.i} 步 story 不是数组`);
  }
});

check('S2 存档结构完整且 JSON 往返不丢字段', () => {
  assert(rec.deal.length === 4 && rec.deal.every(h => h.length === 27), '发牌快照不完整');
  assert(rec.steps.length === tl.length, `步数不一致 ${rec.steps.length} vs ${tl.length}`);
  assert(rec.steps.some(s => s.kind === 'play'), '没有出牌步');
  const round = JSON.parse(JSON.stringify(rec));
  const a = round.steps.find(s => s.seat === 0 && s.advice?.snap);
  assert(a && a.advice.snap.hand.length > 0, 'JSON 往返后 snap 丢了');
  assert(typeof a.advice.text === 'string', 'JSON 往返后 text 丢了');
});

check('S3 同一版代码重算必须复现当时的建议', () => {
  let tested = 0, mism = [];
  for (const s of mySteps) {
    const r = recomputeAdvice(rec, s.i);
    if (!r) continue;
    tested++;
    if (!r.same) mism.push(`第 ${s.i} 步：当时「${s.advice.label}」→ 重算「${r.comboText}」`);
  }
  assert(tested >= 5, `可重算的步太少（${tested}）`);
  assert(mism.length === 0, `重算与当时不一致 ${mism.length}/${tested}：${mism.slice(0, 3).join('；')}`);
});

check('S4 Node 无 localStorage：存/列/读/删都走内存兜底', () => {
  clearGames();
  const id = saveGame(g, { finished: g.finished });
  assert(!!id, 'saveGame 返回空 id');
  const list = listGames();
  assert(list.length === 1 && list[0].id === id, `列表不对：${JSON.stringify(list.map(x => x.id))}`);
  const one = loadGame(id);
  assert(one && one.steps.length === tl.length, 'loadGame 读回不完整');
  // 同一局再存一次 = 覆盖，不新增
  saveGame(g, { finished: g.finished });
  assert(listGames().length === 1, '同一局重复保存应覆盖而非新增');
  deleteGame(id);
  assert(listGames().length === 0, 'deleteGame 没删掉');
  clearGames();
});

check('S5 对比用的是最新引擎而不是存档标签（篡改标签不影响 now）', () => {
  const idx = mySteps[1].i;
  const copy = JSON.parse(JSON.stringify(rec));
  copy.steps[idx].advice.cards = [1, 2, 3];       // 伪造一个"当时建议"
  copy.steps[idx].advice.label = '三带二';
  const r = recomputeAdvice(copy, idx);
  assert(r && !r.error, '重算失败：' + (r && r.error));
  assert(r.comboText !== '三带二', '重算结果被存档标签污染了');
  assert(r.same === false, '篡改标签后应判为"不同"，否则对比是假的');
});

check('S6 带进贡的多局：交换过的牌不破坏重算一致性', () => {
  let tested = 0; const bad = [];
  for (const seed of [3, 11, 29]) {
    const gg = new GuandanGame({ level: 2, seed, rules: { tribute: true }, aiSeat0: false, autoMs: 0 });
    let guard = 0;
    while (gg.phase === '出牌' && !gg.isOver() && guard++ < 900) {
      if (gg.turn === 0) {
        const t = gg.teach();
        if (t.combo && gg.playHuman(t.combo.cards).ok) continue;
        if (gg.passHuman()) continue;
        const lp = C.legalPlays(gg.hands[0], (!gg.last || gg.lastPlayer === 0) ? null : gg.last, gg.level);
        if (!lp.length) break;
        gg.playHuman(lp[0].cards);
      } else gg.aiStep();
    }
    const r0 = packGame(gg, { finished: gg.finished });
    for (const s of r0.steps) {
      if (!(s.kind === 'play' && s.seat === 0 && s.advice?.snap)) continue;
      const r = recomputeAdvice(r0, s.i);
      if (!r) continue;
      tested++;
      if (!r.same) bad.push(`seed${seed} 第 ${s.i} 步：当时「${s.advice.label}」→ 重算「${r.comboText}」`);
    }
  }
  assert(tested >= 8, `样本太少（${tested}）`);
  assert(bad.length === 0, `不一致 ${bad.length}/${tested}：${bad.slice(0, 3).join('；')}`);
});

check('S7 页面接线（防 UI 被静默删掉）', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const key of ['openHistory', 'openArchive', 'rpDiffAll', 'adviceCompareHtml',
    'recomputeAdvice', 'touchGame', 'saveGame', 'id="history"', 'id="rpDiff"']) {
    assert(html.includes(key), `index.html 里找不到 ${key}`);
  }
  assert(/case 'settle':[\s\S]{0,400}saveGame\(game/.test(html), '结算处没有存档调用');
  assert(/if \(e\.seat === 0\) \{ try \{ touchGame\(game\)/.test(html), '我出牌后没有中途存档');
});

console.log(`\nprobe-archive: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);