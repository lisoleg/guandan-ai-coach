/* probe-v87.mjs — fix87：两处"假数据假绿/真牌型失效"缺陷
 * ① 牌型名 'trio'(手搓假名) vs 'triple'(真实枚举名) 混用：canBeat 的三带二压三张
 *    例外、legalPlays 的三带二候选补充、brain 跟三张解释分支，全部只认假名 →
 *    官方规则"三带二可压三张"在真实对局中从未生效，探针却因手搓假名一直全绿。
 * ② endgameAdvice.canBeatOpp 只枚举同型牌，漏掉炸弹/同花顺/天王跨型压：
 *    对手握 8888 炸弹、我出对A 时误报"对手合起来都接不住"，出牌次序也错。
 */
import { readFileSync } from 'node:fs';
import { canBeat, legalPlays, enumerateCombos, comboText, mkCard, LEVEL_SEQ } from '../guandan-core.js';
import { endgameAdvice } from '../guandan-teach.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

/* ── ① 三带二压三张：真实牌型全级 fuzz ── */
check('S1 真实牌型名是 triple，不是 trio', () => {
  const e = enumerateCombos([mk(8,0),mk(8,1),mk(8,2)], 'triple', 5);
  if (!e.length || e[0].t !== 'triple') throw new Error('真实三张牌型名异常');
});

check('S2 全级数 fuzz：真实 trio2 压真实 triple 的对称性与单调性', () => {
  let tested = 0;
  for (const lv of LEVEL_SEQ) {
    for (let a = 3; a <= 15; a++) for (let b = 3; b <= 15; b++) {
      if (a === b) continue;
      const ord = (r) => r === lv ? 16 : r === 15 ? 2 : r;
      const A = { t:'trio2', trio:a, pair:3, cards:[mk(a,0),mk(a,1),mk(a,2),mk(3,0),mk(3,1)] };
      const B = { t:'triple', rank:b, cards:[mk(b,0),mk(b,1),mk(b,2)] };
      const expect = ord(a) > ord(b);
      const got = canBeat(A, B, lv);
      tested++;
      if (got !== expect) throw new Error(`打${lv} trio2(${a}) vs triple(${b}): got=${got} expect=${expect}`);
      if (canBeat(B, A, lv)) throw new Error(`打${lv} 三张(${b})反压了三带二(${a})`);
    }
  }
  if (tested < 2000) throw new Error(`fuzz 覆盖不足: ${tested}`);
});

check('S3 legalPlays 跟真实三张时补三带二整组候选', () => {
  const H = [mk(9,0),mk(9,1),mk(9,2),mk(5,0),mk(5,1)];
  const triple = enumerateCombos([mk(8,0),mk(8,1),mk(8,2)], 'triple', 3)[0];
  const plays = legalPlays(H, triple, 3);
  const t2 = plays.filter(c => c.t === 'trio2');
  if (!t2.length) throw new Error('legalPlays 未补三带二候选');
  if (!t2.some(c => c.trio === 9 && c.pair === 5)) throw new Error('三带二候选不是 999带55');
});

check('S4 源码锁：canBeat/legalPlays/brain/explain 五处旧假名判断已修', () => {
  const core = readFileSync(new URL('../guandan-core.js', import.meta.url), 'utf8');
  const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  const explain = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  if (!/b\.t === 'trio' \|\| b\.t === 'triple'/.test(core))
    throw new Error('canBeat 三带二压三张仍未兼容真实牌型名');
  if (!/last\.t === 'trio' \|\| last\.t === 'triple'/.test(core))
    throw new Error('legalPlays 三带二候选仍未兼容真实牌型名');
  if (!/\['single', 'pair', 'trio', 'triple', 'trio2'\]/.test(brain))
    throw new Error('brain smallTable 仍未兼容真实牌型名');
  if (!/last\.t === 'pair' \|\| last\.t === 'trio' \|\| last\.t === 'triple'/.test(brain))
    throw new Error('brain 跟三张解释分支仍未兼容真实牌型名');
  if (!/tr\.runnerUp\.t === 'trio' \|\| tr\.runnerUp\.t === 'triple'/.test(explain))
    throw new Error('explain fix63-A 为什么不打三张仍未兼容真实牌型名');
});

/* ── ② 残局跨型反制 ── */
check('S5 对手握炸弹时 canBeatOpp 不可判"接不住"（经 endgameAdvice 文案）', () => {
  const mk0 = (r,s) => mk(r,s,0);
  const H = [mk0(14,0),mk0(14,1),mk0(13,0),mk0(13,1)];
  const O = [mk0(8,0),mk0(8,1),mk0(8,2),mk0(8,3)];
  const adv = endgameAdvice({ me:0, hands:[H,O,[],[]], turn:0, last:null }, 3, 12);
  if (!adv.combo) throw new Error('残局无推荐');
  if (adv.text.includes('接不住'))
    throw new Error(`对手握 8888 炸弹仍误报接不住：${adv.text.slice(0,60)}`);
  if (!adv.text.includes('可能压得住'))
    throw new Error('未如实提示对手可能压得住');
});

check('S6 对手无炸弹且同型也压不住时，仍正确判"接不住"', () => {
  const mk0 = (r,s) => mk(r,s,0);
  const H = [mk0(14,0),mk0(14,1),mk0(13,0),mk0(13,1)];
  const O = [mk0(4,0),mk0(4,1),mk0(5,0),mk0(5,1)];  // 对4对5，压不了对A/对K，无炸
  const adv = endgameAdvice({ me:0, hands:[H,O,[],[]], turn:0, last:null }, 3, 12);
  if (!adv.combo) throw new Error('残局无推荐');
  const c = adv.combo;
  const canPress = legalPlays(O, c, 3).length > 0;
  if (canPress) throw new Error('测试构造失误：对手其实能压');
  if (!adv.text.includes('接不住'))
    throw new Error(`对手确实压不住却没说接不住：${adv.text.slice(0,60)}`);
});

check('S7 源码锁：canBeatOpp 走 legalPlays 而非同型枚举', () => {
  const src = readFileSync(new URL('../guandan-teach.js', import.meta.url), 'utf8');
  if (/const canBeatOpp = \(combo\) => enumerateCombos\(oppCards,\s*combo\.t/.test(src))
    throw new Error('canBeatOpp 仍是同型枚举口径');
  if (!/const canBeatOpp = \(combo\) => legalPlays\(oppCards, combo, level\)\.length > 0/.test(src))
    throw new Error('canBeatOpp 未改用 legalPlays');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
