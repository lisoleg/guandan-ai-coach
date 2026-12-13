/* probe-v86.mjs — fix86：memoryTip 三条"结论化提示"只凭单点事实下强结论
 *
 * memoryTip 在对手出牌时经 _teachHook → teach 事件直接展示给玩家，结论必须正确。
 * 旧版三条错误：
 *   ① 对子：外面 X 剩≤1张 → "这对X是最大对子"（更大点数完全可能成对）；
 *   ② 自然2单张：大小王出尽 → "无人能接"（3..A/级牌任何单张都压自然2）；
 *   ③ 炸弹：同点数出尽 → "几乎无人能压"（更大点数炸/同花顺/天王仍能压，且措辞含糊）。
 * 修：逐门遍历"能压它的牌"算未见面张数，全灭才下结论并带门数；单张一律不下强结论。
 */
import { readFileSync } from 'node:fs';
import { memoryTip, leftOutside, deduceOppHand, solveEndgameExact } from '../guandan-teach.js';
import { mkCard, orderOfRank, makeDeck } from '../guandan-core.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const emptySeen = () => new Array(196).fill(0);

console.log('probe-v86');

/* ── S1：自然2单张——王出尽也不说"无人能接" ── */
check('S1 自然2王出尽不再误报无人能接', () => {
  const seen = emptySeen();
  for (const c of [mk(15,4),mk(15,5),mk(15,4,1),mk(15,5,1)]) seen[c]++;
  const tip = memoryTip({ t:'single', rank:15, cards:[mk(15,0)] }, seen, [mk(3,0)], 3);
  if (tip && /无人能接|没人压得住/.test(tip))
    throw new Error(`自然2错误结论：${tip}`);
  if (orderOfRank(15, 3) !== 2) throw new Error('自然2比较序应全场最小=2');
});

/* ── S2：任意单张都不下"无人能压"强结论（炸弹本就能压单张） ── */
check('S2 单张一律不宣称无人能压（含大王）', () => {
  const seen = emptySeen();
  for (const rank of [15, 3, 14, 18]) {
    const tip = memoryTip({ t:'single', rank, cards:[mk(Math.min(rank,15),0)] }, seen, [], 3);
    if (tip && /无人能接|没人压得住|无人能压/.test(tip))
      throw new Error(`rank=${rank} 单张错误结论：${tip}`);
  }
});

/* ── S3：对子——自身点数剩≤1张但更大点数能成对时，不再误报"最大对子" ── */
check('S3 对8自身见尽但外面有更大对时不误报最大对子', () => {
  const seen = emptySeen();
  const myHand = [mk(8,0), mk(8,1)];
  // 外面 8 见到 5 张（剩 1），但 K/A/级牌 都没出 → 能成对
  for (const [r,s,d] of [[8,2,0],[8,3,0],[8,0,1],[8,1,1],[8,2,1]]) seen[mk(r,s,d)]++;
  if (leftOutside(seen, myHand, 8) > 1) throw new Error('测试前提不成立：外面8应≤1张');
  const tip = memoryTip({ t:'pair', rank:8, cards:myHand }, seen, myHand, 3);
  if (tip && /最大对子/.test(tip)) throw new Error(`对8错误结论：${tip}`);
});

/* ── S4：对子——所有更大点数都凑不出对时才下结论，且文案带依据 ── */
check('S4 真·最大对子：更大点数全灭才下结论并带门数', () => {
  const seen = emptySeen();
  const myHand = [mk(14,0), mk(14,1)];  // 对A（rank14），打3 时级牌3更大
  // 把比 A 大的都打光：级牌3 见 7 张（我 0 张3）、大小王各 2 张全见
  for (let d = 0; d < 2; d++) for (let s = 0; s <= 3; s++) seen[mk(3,s,d)]++;
  for (const c of [mk(15,4),mk(15,5),mk(15,4,1),mk(15,5,1)]) seen[c]++;
  const tip = memoryTip({ t:'pair', rank:14, cards:myHand }, seen, myHand, 3);
  if (!tip || !/没有更大的对子能压/.test(tip))
    throw new Error(`真最大对子未下正确结论：${tip}`);
});

/* ── S5：炸弹——同点数出尽但更大点数能成炸时不误报 ── */
check('S5 炸8见尽但外面有成炸点数时不误报无人能压', () => {
  const seen = emptySeen();
  const myHand = [mk(8,0),mk(8,1),mk(8,2),mk(8,3)];
  // 8 全见（我手里的4张也在 seen 里模拟"已出"——只需 leftOutside=0）
  for (let d = 0; d < 2; d++) for (let s = 0; s <= 3; s++) seen[mk(8,s,d)]++;
  if (leftOutside(seen, myHand, 8) !== 0) throw new Error('测试前提不成立：外面8应=0');
  // 9/K 没出过 → 能凑4张炸
  const tip = memoryTip({ t:'bomb', rank:8, len:4, cards:myHand }, seen, myHand, 3);
  if (tip && /放心打/.test(tip)) throw new Error(`炸8错误结论：${tip}`);
});

/* ── S6：源码锁——单张分支不再有旧的 rank===15 结论 ── */
check('S6 源码锁：新逐门判据而非单点事实', () => {
  const src = readFileSync(new URL('../guandan-teach.js', import.meta.url), 'utf8');
  // 剥掉注释行再匹配可执行代码
  const code = src.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join('\n');
  if (/combo\.rank === 15/.test(code)) throw new Error('自然2错误判据仍残留');
  if (/currently最大对子|目前是最大对子/.test(code)) throw new Error('旧的最大对子结论残留');
  if (/目前无人能接|单张无人能接/.test(code)) throw new Error('旧的无人能接结论残留');
  // 新判据：对子逐门遍历更大点数 + 炸弹逐门遍历更大炸
  if (!/for \(let r = 3; r <= 15; r\+\+\)[\s\S]*outsideOf\(r\) >= 2/.test(code))
    throw new Error('对子未逐门判断更大点数能否成对');
  if (!/biggerBombDoors/.test(code)) throw new Error('炸弹未检查更大点数成炸');
});

/* ── S7：deduceOppHand 不再生成无效牌 id（旧版恒返回 null，废掉残局精确求解） ── */
check('S7 推对手手牌：只含真牌、张数吻合时能推出', () => {
  const deck = new Set(makeDeck());
  const myHand = [mk(3,0),mk(4,0),mk(5,0),mk(6,0),mk(7,0)];
  const played = [mk(9,0),mk(10,0),mk(11,0)];
  const seen = emptySeen(); for (const c of played) seen[c]++;
  const oppCount = makeDeck().length - myHand.length - played.length;  // 100
  const opp = deduceOppHand(myHand, seen, oppCount);
  if (!opp) throw new Error('张数吻合时仍返回 null（旧版恒 null 的 bug）');
  if (opp.length !== oppCount) throw new Error(`推出 ${opp.length} 张，应 ${oppCount}`);
  if (!opp.every(c => deck.has(c))) throw new Error('推出不存在的牌 id（王位被套 r=3..15）');
  if (!opp.every(c => !myHand.includes(c) && !played.includes(c)))
    throw new Error('推出的牌混入我手或已出牌');
  // 张数不吻合仍返回 null
  if (deduceOppHand(myHand, seen, oppCount - 1) !== null)
    throw new Error('张数不吻合时应返回 null');
});

/* ── S8：solveEndgameExact 真能基于推牌跑出必胜判断 ── */
check('S8 残局精确求解：推牌后 minimax 可判定一手必胜', () => {
  // 我：单张大王（一手走完）；对手：一张小3。自由领出 → 必胜
  const A = [mk(15,5)];   // 大王
  const O = [mk(3,1)];
  const r = solveEndgameExact({ A, O, last: null }, 3, { budget: 2000, nodeCap: 20000 });
  if (!r) throw new Error('求解无返回');
  if (r.canWin !== true) throw new Error(`单张大王一手走完应必胜，实际 canWin=${r.canWin}`);
  if (!r.bestMove || r.bestMove.cards.length !== 1) throw new Error('未给出正确 bestMove');
});

console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
