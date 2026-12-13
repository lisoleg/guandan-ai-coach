/* probe-v83.mjs — fix83：跟牌「刚够压」penalty 拿 max(牌面) 当牌力，违反三带二规则
 *
 * 掼蛋规则：三带二只比三头，带的对子不参与压牌比较。
 * 旧版 `Math.max(...p.cards.map(ordOf))` 把带的对子也算进去：
 *   "三个9带对10" max=10、"三个9带对3" max=9 —— 同为三头9 却扣了不同的
 *   "刚够压"分（-3 vs 0），带什么对子影响了牌力判断，是明确的技巧实现错误。
 * 修：改用 comboRankValue（三带二取 trio、顺/连对取 high、其余取 rank），
 *   与 canBeat 的口径一致。
 *
 * 本探针另含规则语义审计：牌型识别张数、压牌对称性、进贡排除逢人配。
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { GuandanGame } from '../guandan-game.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15; // 打2
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

console.log('probe-v83');

/* ── 场景：桌面 888带对5（同型三带二），手里 999 可配不同对子 ──
 * fix88 后三带二不能跟三张，只能用同型三带二验证"带牌不参与比较"的罚分口径。 */
const H = [
  mk(9,0),mk(9,1),mk(9,2),          // 999
  mk(13,0),mk(13,1),                // 对K
  mk(10,0),mk(10,1),mk(10,2),       // 101010
  mk(3,0),mk(3,1),                  // 对3
  mk(4,0),mk(5,0),mk(6,0),mk(7,0),
];
const last = { t:'trio2', trio:8, pair:5, cards:[mk(8,0),mk(8,1),mk(8,2),mk(5,1),mk(5,2)] };
B.advise({
  myHand:H, mySeat:0, last, lastPlayer:1, partnerSeat:2, level:LV,
  counts:[14,10,11,11], totalLeft:46, log:createMatchLog(0,LV),
  mem:createMemory(LV,0,H), seen:[], passes:[], endgame:null,
});
const scored = B.__dbg.last.scored.filter(x => x.p.t === 'trio2' && x.keep);
const byName = (n) => scored.find(x => C.comboText(x.p, LV) === n);

check('S1 同为三头9、带牌不同的候选，「刚够压」扣分之一致', () => {
  /* 旧版：三个9带对10 penalty -3、三个9带对3 penalty 0，差 3 分来自带牌，
   * 违反"三带二只比三头"。新版两者 penalty 都是 0，分数差只来自带牌本身
   * 的消耗（headsDelta/clearLoose），不再有牌力误判。 */
  const a = byName('三个9带对10'), b = byName('三个9带对3');
  if (!a || !b) throw new Error(`候选缺失：${scored.map(x=>C.comboText(x.p,LV)).join(',')}`);
  const pa = a.parts?.misc ?? 0, pb = b.parts?.misc ?? 0;
  if (pa !== pb) throw new Error(`带对10 misc=${pa}、带对3 misc=${pb}——刚够压仍按带牌扣分`);
});

check('S2 三带二跟同型三带二不做「刚够压」扣分（交给被压门数/三头优先规则）', () => {
  const n9 = byName('三个9带对K'), n10 = byName('三个10带对K');
  if (!n9 || !n10) throw new Error('缺 999KK / 101010KK 候选');
  /* 三带二不做刚够压 penalty：两者分数只由其他合法项决定，不该因 999 更接近
   * 桌面888 就直接加分——压制力看三头/被压门数，fix78/fix71-I 已处理。 */
  if ((n9.parts?.misc ?? 0) !== (n10.parts?.misc ?? 0))
    throw new Error(`三带二 misc 仍受刚够压影响：999=${n9.parts?.misc} 101010=${n10.parts?.misc}`);
});

check('S3 源码改用 comboRankValue，不再 max(cards)/二次 orderOfRank', () => {
  const src = readFileSync(new URL('../coach/brain.js', import.meta.url), 'utf8');
  if (!/const pOrd = comboRankValue\(p, lv\)/.test(src))
    throw new Error('penalty 的 pOrd 没直接用 comboRankValue');
  if (!/const lOrd = comboRankValue\(last, lv\)/.test(src))
    throw new Error('penalty 的 lOrd 没直接用 comboRankValue');
  if (/orderOfRank\(comboRankValue/.test(src))
    throw new Error('comboRankValue 仍被二次 orderOfRank（fix85 已移除）');
  if (/const mx2 = Math\.max\(\.\.\.p\.cards\.map/.test(src))
    throw new Error('旧的 max(牌面) 算法仍残留');
});

/* ── 规则语义回归（不依赖本次改动） ── */
check('S4 三带二只比三头：999KK 压不过 10101033', () => {
  const a = { t:'trio2', trio:9, pair:13, cards:[] };
  const b = { t:'trio2', trio:10, pair:3, cards:[] };
  if (C.canBeat(a, b, LV)) throw new Error('带大对的三带二压过了三头更大的');
  if (!C.canBeat(b, a, LV)) throw new Error('三头大的压不过三头小的');
});

check('S5 牌型层级：天王>6炸>同花顺>5炸>4炸>普通', () => {
  const sat = { t:'saturn', cards:[] };
  const b6 = { t:'bomb', len:6, rank:5, cards:[] };
  const th = { t:'tonghua', high:14, cards:[] };
  const b5 = { t:'bomb', len:5, rank:6, cards:[] };
  const b4 = { t:'bomb', len:4, rank:6, cards:[] };
  const tr = { t:'triple', rank:14, cards:[] };
  const pairs = [[sat,b6],[b6,th],[th,b5],[b5,b4],[b4,tr]];
  for (const [hi, lo] of pairs)
    if (!C.canBeat(hi, lo, LV)) throw new Error(`${hi.t} 压不过 ${lo.t}`);
  if (C.canBeat(tr, b4, LV)) throw new Error('三张压过了炸弹');
});

check('S6 顺子/连对/钢板含级牌按原点数比（不按16）', () => {
  const lv3 = 3;
  // 打3：顺子 34567 里的 3 是级牌，high=7，不该被当成 16 档
  const sh = C.enumerateCombos([mk(3,0),mk(4,0),mk(5,0),mk(6,0),mk(7,0)], 'shunzi', lv3);
  if (!sh.length) throw new Error('顺子枚举失败');
  if (C.comboRankValue(sh[0], lv3) !== 7) throw new Error(`顺子牌力=${C.comboRankValue(sh[0],lv3)}，应为7`);
  // fix85：high 恰好等于级牌时易触发误判。打8 的 45678(high=8) 仍应=8，不是16
  if (C.comboRankValue({t:'shunzi',high:8}, 8) !== 8) throw new Error('打8顺子high=8被误提到16');
  if (C.comboRankValue({t:'liandui',high:8,len:3}, 8) !== 8) throw new Error('连对级牌下放失败');
  if (C.comboRankValue({t:'gangban',high:8,len:2}, 8) !== 8) throw new Error('钢板级牌下放失败');
  if (C.comboRankValue({t:'tonghua',high:8,suit:0}, 8) !== 8) throw new Error('同花顺级牌下放失败');
});

check('S7 进贡排除逢人配（红桃级牌）', () => {
  const g = new GuandanGame({ rules:{ tribute:true } });
  g.level = 3;
  const wild = mk(3,1); // 红桃3 = 打3时的逢人配
  const hand = [mk(14,0), mk(14,1), mk(15,0), wild];
  if (g._biggest(hand) === wild) throw new Error('进贡把逢人配贡出去了');
});

check('S8 三带二枚举张数=5、牌都在手', () => {
  const hand = [mk(9,0),mk(9,1),mk(9,2),mk(13,0),mk(13,1),mk(15,1)];
  for (const c of C.enumerateCombos(hand, 'trio2', LV)) {
    if (c.cards.length !== 5) throw new Error(`${C.comboText(c,LV)} 张数=${c.cards.length}`);
    if (!c.cards.every(x => hand.includes(x))) throw new Error('枚举出不在手里的牌');
  }
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
