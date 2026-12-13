/* probe-v87.mjs — fix87 发现的"假数据假绿"缺陷（规则结论已由 fix88 纠正）
 * ① 牌型名 'trio'(手搓假名) vs 'triple'(真实枚举名) 混用：多处活跃代码只认假名，
 *    真实牌局从不匹配——探针因手搓假名长期假绿。fix88 进一步确认：
 *    官方规则里"三带二压三张"根本不存在（同牌型才能比），已整体撤回。
 * ② endgameAdvice.canBeatOpp 只枚举同型牌，漏掉炸弹/同花顺/天王跨型压：
 *    对手握 8888 炸弹、我出对A 时误报"对手合起来都接不住"，出牌次序也错。
 * 本探针保留 ② 的锁，① 的断言按 fix88 正确口径（互不相压）重写。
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

/* ── ① 牌型名与三带二/三张互不相压（fix88 口径） ── */
check('S1 真实牌型名是 triple，不是 trio', () => {
  const e = enumerateCombos([mk(8,0),mk(8,1),mk(8,2)], 'triple', 5);
  if (!e.length || e[0].t !== 'triple') throw new Error('真实三张牌型名异常');
});

check('S2 全级 fuzz：三带二与三张两个方向都不能互压', () => {
  let tested = 0;
  for (const lv of LEVEL_SEQ) {
    for (let a = 3; a <= 15; a++) for (let b = 3; b <= 15; b++) {
      const A = { t:'trio2', trio:a, pair:3, cards:[mk(a,0),mk(a,1),mk(a,2),mk(3,0),mk(3,1)] };
      const B = { t:'triple', rank:b, cards:[mk(b,0),mk(b,1),mk(b,2)] };
      tested++;
      if (canBeat(A, B, lv)) throw new Error(`打${lv} 三带二(${a})竟压了三张(${b})`);
      if (canBeat(B, A, lv)) throw new Error(`打${lv} 三张(${b})竟压了三带二(${a})`);
    }
  }
  if (tested !== LEVEL_SEQ.length * 13 * 13) throw new Error(`fuzz 覆盖不足: ${tested}`);
});

check('S3 legalPlays 跟真实三张时不补三带二候选', () => {
  const H = [mk(9,0),mk(9,1),mk(9,2),mk(5,0),mk(5,1)];
  const triple = enumerateCombos([mk(8,0),mk(8,1),mk(8,2)], 'triple', 3)[0];
  const plays = legalPlays(H, triple, 3);
  if (plays.some(c => c.t === 'trio2')) throw new Error('legalPlays 仍给三带二跟三张候选');
  if (!plays.some(c => c.t === 'triple' && c.rank === 9)) throw new Error('漏了合法的大三张');
});

check('S4 源码锁：三带二压三张例外已彻底移除', () => {
  const core = readFileSync(new URL('../guandan-core.js', import.meta.url), 'utf8');
  const brain = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  const explain = readFileSync(new URL('../coach/explain.js', import.meta.url), 'utf8');
  if (/a\.t === 'trio2' && \(b\.t === 'trio'/.test(core))
    throw new Error('canBeat 仍保留三带二压三张例外');
  if (/last\.t === 'trio' \|\| last\.t === 'triple'/.test(core))
    throw new Error('legalPlays 仍在补三带二候选');
  if (/\['single', 'pair', 'trio', 'triple', 'trio2'\]/.test(brain))
    throw new Error('brain smallTable 仍放行三张桌面');
  if (/last\.t === 'pair' \|\| last\.t === 'trio'/.test(brain))
    throw new Error('brain 解释分支仍留假名 trio');
  if (/tr\.runnerUp\.t === 'trio' \|\|/.test(explain))
    throw new Error('explain 仍留假名 trio');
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
