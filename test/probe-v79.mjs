/* probe-v79.mjs — fix79：canBeat 普通牌型缺"同型才可压"约束
 * 旧版进入 switch 后只比 high/len：顺子 10→A(high=14) 能压三连对 456(high=6)，
 * 反向却因 liandui 的 len 检查返回 false。canBeat 同时被"外面能压几张"调用，
 * 不对称会把压制门数算错。普通牌型之间一律不能跨型压（fix88 后三带二与三张互不相压）。
 */
import { canBeat, legalPlays, enumerateCombos, mkCard, comboText } from '../guandan-core.js';
import { solveEndgame } from '../guandan-teach.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
const LV = 5;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};

const shunziA = { t: 'shunzi', high: 14, cards: [8, 9, 10, 11, 12] };           // 10JQKA
const liandui6 = { t: 'liandui', high: 6, len: 3, cards: [20, 21, 22, 23, 24, 25] }; // 456
const gangban5 = { t: 'gangban', high: 5, len: 2, cards: [30, 31, 32, 33, 34, 35] }; // 444555
const shunzi7 = { t: 'shunzi', high: 7, cards: [40, 41, 42, 43, 44] };          // 34567
const trio10  = { t: 'trio', rank: 10, cards: [50, 51, 52] };
const trio2K  = { t: 'trio2', trio: 13, pair: 6, cards: [60, 61, 62, 63, 64] };
const bomb4   = { t: 'bomb', len: 4, rank: 6, cards: [70, 71, 72, 73] };
const tonghua = { t: 'tonghua', high: 12, suit: 0, cards: [80, 81, 82, 83, 84] };

check('S1 顺子A→ 压不了三连对（旧版误判 true）', () => {
  if (canBeat(shunziA, liandui6, LV)) throw new Error('顺子仍能压三连对');
});
check('S2 顺子A→ 压不了钢板（旧版误判 true）', () => {
  if (canBeat(shunziA, gangban5, LV)) throw new Error('顺子仍能压钢板');
});
check('S3 普通牌型比较对称：任意方向都不能互压', () => {
  const pairs = [[shunziA, liandui6], [shunziA, gangban5], [liandui6, gangban5],
    [trio10, shunziA], [trio10, liandui6], [trio2K, shunziA]];
  for (const [a, b] of pairs) {
    if (canBeat(a, b, LV) && canBeat(b, a, LV))
      throw new Error(`${comboText(a, LV)} 与 ${comboText(b, LV)} 互压`);
  }
});
check('S4 同型顺子仍按大小压（10JQKA > 34567）', () => {
  if (!canBeat(shunziA, shunzi7, LV)) throw new Error('同型顺子比较被破坏');
  if (canBeat(shunzi7, shunziA, LV)) throw new Error('小顺子压了大顺子');
});
check('S5 三带二与三张互不相压（fix88 撤回 fix51-J/fix87 的错误例外）', () => {
  if (canBeat(trio2K, trio10, LV)) throw new Error('三带二竟压了三张（fix88 后不允许）');
  if (canBeat(trio10, trio2K, LV)) throw new Error('三张竟压了三带二');
  /* fix88：真实牌型名是 'triple'。三带二/三张是两种独立牌型，
   * 江苏省竞赛规则"牌型之间不能压牌"，两个方向都必须 false。 */
  const H = [mk(9,0),mk(9,1),mk(9,2),mk(5,0),mk(5,1)];
  const realTrio2 = enumerateCombos(H, 'trio2', LV)[0];
  const realTriple = enumerateCombos([mk(8,0),mk(8,1),mk(8,2)], 'triple', LV)[0];
  if (!realTrio2 || !realTriple) throw new Error('真实牌型枚举失败');
  if (realTriple.t !== 'triple') throw new Error(`真实三张牌型名=${realTriple.t}，预期 triple`);
  if (canBeat(realTrio2, realTriple, LV)) throw new Error('真实牌型：三带二压了三张');
  if (canBeat(realTriple, realTrio2, LV)) throw new Error('真实牌型：三张压了三带二');
  const plays = legalPlays(H, realTriple, LV);
  if (plays.some(c => c.t === 'trio2')) throw new Error('legalPlays 仍补三带二整组候选');
});
check('S6 炸/同花顺跨型压制不受影响', () => {
  if (!canBeat(bomb4, shunziA, LV)) throw new Error('4张炸压不了顺子');
  if (!canBeat(tonghua, bomb4, LV)) throw new Error('同花顺压不了4张炸');
  if (canBeat(shunziA, bomb4, LV)) throw new Error('顺子压了炸弹');
});
check('S7 跟三连对时 legalPlays 不混入顺子', () => {
  const hand = [mk(3,0),mk(4,0),mk(5,0),mk(3,1),mk(4,1),mk(5,1),
    mk(10,2),mk(11,2),mk(12,2),mk(13,2),mk(14,2),mk(6,3),mk(7,3),mk(8,3)];
  const last = { t:'liandui', high:5, len:3,
    cards:[mk(3,0),mk(3,1),mk(4,0),mk(4,1),mk(5,0),mk(5,1)] };
  // 这里 last 的牌也在自己手里，只验证"候选里不会出现单张顺子压连对"
  const legal = legalPlays(hand, last, LV);
  if (legal.some(c => c.t === 'shunzi')) throw new Error('三连对的合法跟牌里混进了顺子');
});

check('S8 残局搜索不把压不过同花顺的 4 张炸当跟牌', () => {
  // 旧版 solveEndgame 手工拼候选，bomb/tonghua/saturn 没过 canBeat：
  // 面对同花顺时 4 张炸也进候选，depth 错算成 2（实际必须过牌再走，为 3）。
  const th = [mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(14,0)];
  const bomb = [mk(6,0),mk(6,1),mk(6,2),mk(6,3)];
  const pos = { me:0, hands:[[...bomb,mk(3,0)], th, [], []],
    last:{ t:'tonghua', high:14, suit:0, cards:th }, turn:0, lastPlayer:1 };
  const r = solveEndgame(pos, LV);
  if (r.depth !== 3) throw new Error(`depth=${r.depth}，4张炸仍被当成能压同花顺`);
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
