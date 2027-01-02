/**
 * coach/tactics.js —— 掼蛋战术库（牌力判定 + 残局出牌表）
 * ============================================================================
 * 依据（多方交叉核对，非个人臆断）：
 *  · 腾讯掼蛋研究院《牌力判断与策略》：牌力 = 炸弹数 + 强牌数 + 手数少 + 封顶牌
 *  · 腾讯掼蛋研究院《配合原则(第五期)》：分工协作 / 谁打谁收 / 顶上家吊下家 / 慎接对家牌
 *  · 民间残局口诀（头条、易有料等多篇一致部分）：
 *      对手剩 1 张只出大单，剩 2 张不打对，剩 3 张不打对单，
 *      逢五出双、逢六出三、七张八张顺夯上场、九张出一、十张出双，
 *      炸五不炸四、炸七慎炸八；
 *      队友剩 1 送小单、剩 2 送小单（fix148 R1：领单喂他接牌权）、剩 3 送三张、剩 5 送三带二、6~10 送他打过的型。
 *
 * 设计原则：
 *  1) 纯函数，无副作用，可单测（不依赖对局状态，只吃参数）。
 *  2) 只回答"这一手该不该出/罚多少分/为什么"，不做最终决策——决策仍在 brain.js。
 *  3) 所有文案都是给玩家看的普通话，不出现内部字段名。
 *
 * §1 牌力判定  §2 残局表  §3 打分修正  §4 话术
 */

import { rankOf, suitOf, isJoker, isWildCard, estimateHands, orderOfRank, RANK_NAME } from '../guandan-core.js';
import { analyzeGuard } from './protect.js';
import { arrangeHand } from './arrange.js';
import { structuralHit } from './hand-view.js';

const TIER = (c) => c.t === 'saturn' ? 5 : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1)
  : c.t === 'tonghua' ? 3 : 0;

/* ══════════════════════════════════════════════════════════════════
 * §1  牌力判定：强牌主攻、弱牌助攻（腾讯掼蛋研究院口径）
 *     牌力 = 炸弹×3 + 强牌(王/级牌/逢人配/A)×1 + 手数越少加分 + 封顶牌加分
 * ══════════════════════════════════════════════════════════════════ */

/**
 * @param {number[]} hand 我的完整手牌
 * @param {number} level 级牌点数
 * @returns {{score:number, role:'lead'|'mid'|'support', bombs:number, bigs:number,
 *            wilds:number, hands:number, caps:number, text:string}}
 *   role: lead=主攻 / mid=中牌可攻可守 / support=助攻
 */
export function handPower(hand, level) {
  const bombs = countBombs(hand, level);
  /* fix91：报给玩家的炸弹数走**账本**（含配补、可打口径 + 点名哪几门）；
   * bombs（天然）只用于牌力打分——分数口径不因"配可能补"而虚高。 */
  const ledger = bombLedger(hand, level);
  // 大牌分级权重：王/级牌是真正的控场牌，A 单张只是中等牌力（一大堆 A 单张救不了散牌）
  let bigScore = 0, bigs = 0;
  for (const c of hand) {
    if (isJoker(c)) { bigScore += 4; bigs++; continue; }
    /* fix55-E（2026-11-30，用户截图"全是炸弹/同花顺的牌牌力才19分/5分？
    * 太低了"）：级牌癞子就是控场牌——它能把三张变炸、缺一张的同花顺
    * 补齐、和另一张癞子组成几乎压不住的级牌对。旧版直接 continue 跳过，
    * 一手 4 张癞子 + 双炸 + 同花顺的牌 bigs=0、bigScore=0，被三重负项
    * 扣成 19 分。癞子按王/级牌同档计入大牌分。 */
    if (isWildCard(c, level)) { bigScore += 4; bigs++; continue; }
    const r = rankOf(c);
    if (r === level) { bigScore += 4; bigs++; }
    else if (r === 14) { bigScore += 2; bigs++; }
    /* 自然 2（rank 15、非级牌）是全场最小的牌（官方序 …3>2），2026-11-17
     * 用户反馈"把不是级牌的2看成大牌"——不再计入大牌分。 */
  }
  const wilds = hand.filter(c => isWildCard(c, level)).length;
  /* fix55-E（2026-11-30）：手数取"快速估计"与"一键理牌实际排组"的较小者——
   * estimateHands 对癞子准炸/三带二合组不敏感（♠9-K 同花顺 + 6666 炸 +
   * 三个4带对8 的天牌排成 3 手，estimate 给 5），导致牌力被手数项压低。
   * 玩家看到的"一键理牌"就是 arrange 的分法，以它为准（失败时退回估计）。 */
  let hands = estimateHands(hand, level);
  try {
    const arranged = analyzeGuard(hand, level).groups.length;
    if (arranged > 0) hands = Math.min(hands, arranged);
  } catch { /* arrange 失败沿用估计 */ }
  /* 散张口径（v0.14 重写）：与"一键理牌"同一套分组——玩家看到手上散着 7 张，
   * 这里就数 7 张。旧版只数"同点 1 张且 ≤12"的孤张，一堆 A/2 单张不算散，
   * 于是"小单张一大把、牌力还 85 分"（用户反馈）。 */
  const guard = analyzeGuard(hand, level);
  /* 硬牌组数（炸弹 + 同花顺 + 天王）：这才是"牌里有多少个能强拿牌权的东西"，
   * 比 countBombs 更准（后者不认同花顺）。随机 27 张手牌均值 1.77 组。 */
  const hard = guard.hard.length;
  /* fix55-E：天然同花顺占牌统计提前——singles/loose 都要剔掉这些牌 */
  const runUsed = natRunUsage(hand, level);
  /* fix55-E：singles 口径——arrange 排组成功时直接用它的散张数（与玩家
   * 看到的"一键理牌"一致）；排组失败才退回旧口径。旧版用 Math.max 把
   * "没剔同花顺占牌的 fallback 值"盖过 guard 的正确值，天牌被扣成
   * 28 分的另一半原因就在这。 */
  const singles = guard.groups.length ? guard.singles : (() => {   // arrange 失败时退回旧口径
    const m = new Map();
    for (const c of hand) {
      if (isJoker(c) || isWildCard(c, level)) continue;
      const r = rankOf(c);
      if ((runUsed.get(r) || 0) > 0) continue;
      m.set(r, (m.get(r) || 0) + 1);
    }
    return [...m.values()].filter(n => n === 1).length;
  })();
  const byRank = new Map();
  /* fix55-E（2026-11-30）：散张盘点先剔除"天然同花顺占掉的牌"——同花顺里的
   * 9/10/J/Q 在 byRank 里各只有 1 张，全被当成"小孤张"扣 loose −4.5/张、
   * single −1.5/张，一手同花顺+炸弹+三带二的天牌被扣成 28 分（截图
   * "这个牌力该是满分吧，而且根本不该拆牌出单牌了"）。 */
  const runUsed2 = new Map(runUsed);
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, level)) continue;
    const r = rankOf(c);
    if ((runUsed2.get(r) || 0) > 0) { runUsed2.set(r, runUsed2.get(r) - 1); continue; }
    if (!byRank.has(r)) byRank.set(r, 0);
    byRank.set(r, byRank.get(r) + 1);
  }
  let loose = 0;                                     // 小孤张（3~12 各只有一张）：最碍事的那种
  /* fix89（2026-12-13）：孤张要不要紧看"它有多小"，必须按比较序。
   * 旧版裸 r<=12 两头都错：打6 时孤张级牌6 被算"小孤张"每张扣 4.5 分（它是封顶牌，
   * 单出只有王压得住）；自然 2（rank=15）反被排除，可它才是全场最小、最该先清的孤张。
   * orderOfRank：级牌=16 排除、自然 2=2 纳入，与 bigScore/散张口径统一。 */
  for (const [r, n] of byRank) if (n === 1 && orderOfRank(r, level) <= 12) loose++;
  // 封顶牌：手里有没有"这个型别人压不住"的牌——双王对 / 大王 / 王炸 / 6张以上炸
  const caps = countCaps(hand, level, guard);

  /* fix111（2026-12-23，用户六张截图"牌力99分没那么高吧""5张炸+级牌只有38分
   * 怎么可能""每一轮牌力波动非常大"）：旧版三处口径分裂——
   *  ① 手数项 (9.4-hands*27/n)*9.5 把 27 张均值硬套到任意张数，5 张 2 手
   *     折成 10.8 手倒扣 13 分；24 张 5 手却顶到 99 分；
   *  ② 硬组/封顶/强牌拿 27 张均值 1.77/3.0/20.6 比，再叠固定 -15 封底，
   *     小牌手被系统性压成 38 分甚至 6 分；
   *  ③ 负项按"比随机均值少"、正项按"比随机均值多"非对称，导致同一个炸弹
   *     从 27 张打到 5 张时贡献从 -14 翻到 +26，每轮分数剧烈跳动。
   * 现在统一为"同张数均值中心化"：手数 E(n)=12.7n/(n+9.8)（27 张≈9.24 手、
   * 5 张≈4.29 手），硬组参考 1.53(n/27)^1.5、封顶参考 1.14(n/27)、强牌参考
   * 0.6n，正负项同一把尺子；散张按绝对张数扣（各 n 的随机散张均值本就稳定
   * 在 3~4 张）。实测 10 局 101 次我出牌：平均逐轮 |Δ| 11.4→7.3 分、
   * 最大跳变 90→27 分；截图 24 张 5 手 99→79、5 张 AAAA+级牌 38→91。 */
  let score = 60;
  const len = hand.length;
  const x = len / 27;
  const expHands = 12.7 * len / (len + 9.8);
  const refHard = 1.53 * Math.pow(x, 1.5);
  const refCaps = 1.14 * x;
  const realBombs = countBombs(hand, level, { realOnly: true });
  /* fix55-E：癞子凑的硬组（准炸/癞子同花顺/钢板）按半权重计入——拆了组不
   * 回来是真，但"手上有能强拿牌权的组"也是真；旧版只数天然硬组，
   * 癞子大户的牌力被系统性低估（19 分/5 分截图）。 */
  const wildHard = guard.hard.length - guard.hard.filter(g => !g.cards.some(c => isWildCard(c, level))).length;
  const hardEff = (guard.hard.length - wildHard) + wildHard * 0.5;
  /* 手数：比同张数随机均值每少一手 +5.5；无资产也能靠跑得快加分，但幅度有限 */
  score += (expHands - hands) * 5.5;
  /* 硬组（炸弹/同花顺/天王）、封顶、强牌：三项均按同张数随机均值中心化 */
  score += (hardEff - refHard) * 16;
  score += (caps - refCaps) * 4;
  score += (bigScore - 0.6 * len) * 0.55;
  /* 零控场折扣：连一个炸弹/同花顺/封顶对/王/级牌/A 都没有的牌，手数再少也
   * 抢不到牌权（跑得快不等于能主攻）——只扣这种极端无资产手，不动常规分布。 */
  if (hardEff === 0 && caps === 0 && bigScore <= 4) score -= 10;
  score += wilds * 3;
  /* 成组加成：有真炸/逢人配且成组时清牌顺、炸开路能连着走 */
  if ((realBombs >= 1 || wilds >= 1) && hands - singles >= 2) score += 8;
  score -= loose * 4.5;
  score -= Math.max(0, singles - loose) * 1.5;
  score += Math.max(0, 8 - len) * 1.5;         // 牌少到个位数，本身就更接近走完

  /* 硬上限（这条直接回答"小单张很多还说牌力高"）：
   * 散张 ≥8 张、或小孤张 ≥5 张的牌，无论炸弹多好都不给"主攻"——
   * 手上七张八张散牌，炸弹只够抢一两次牌权，剩下还是一张张送。
   * 炸弹能部分解除封顶（炸多的人确实打得凶），但解不到主攻线。 */
  /* fix57-M（2026-12-01）：fix56 把同花顺计入 bombs 后，44+bombs*4 在
   * bombs≥5 时（双同花顺+多炸的手）会突破 62 主攻线，"散张≥8 一律不判
   * 主攻"的不变量被打破（test-open 抽样实测 1/21）。封顶再与 60 取 min，
   * 无论炸弹多少这条红线都成立。 */
  if (singles >= 8) score = Math.min(score, Math.min(44 + bombs * 4, 60));   // fix48-E：上限保证 <62，"散张≥8 一律不判主攻"才真成立
  else if (singles >= 6) score = Math.min(score, 56 + bombs * 3);
  if (loose >= 5) score = Math.min(score, 58 + bombs * 3);
  score = Math.max(5, Math.min(100, Math.round(score)));   // 下限 5：0 分看着像 bug，弱的程度不差这 5 分

  const role = score >= 62 ? 'lead' : score >= 38 ? 'mid' : 'support';
  /* fix59-1b：thN 与 countBombs 同口径（naturalOnly 天然不共牌顺段）——
   * 避免"1 个炸弹（其中 2 条同花顺）"这种自相矛盾的文案。 */
  /* 牌力/定位只报数 + 分解；具体哪几门留给提示条（620 字护栏下不能让
   * 牌力文案吃掉玩家最想问的那条） */
  const bombTxt = ledger.playable ? `${ledger.playable} 个炸弹${ledger.split}` : '手上暂无炸弹';
  return {
    score, role, bombs, bigs, wilds, hands, caps, loose, singles,
    playableBombs: ledger.playable, bombLedger: ledger,
    text: role === 'lead'
      ? `牌力 ${score} 分，属于强牌：${bombTxt}、${bigs} 张强牌，${hands} 手能走完——这局你该主攻争头游`
      : role === 'support'
        ? `牌力 ${score} 分，属于弱牌：${hands} 手才能走完、散张有 ${singles} 张${ledger.playable ? `（只有 ${ledger.playable} 个炸弹兜底）` : ''}——这局你该助攻，把牌权喂给对家`
        : `牌力 ${score} 分，中牌：${bombTxt}、${bigs} 张强牌，${hands} 手${singles ? `、散张 ${singles} 张` : ''}，先看牌局怎么走再定攻守`,
  };
}

/** 手牌里的炸弹数（4 张同点 / 同花顺 / 天王）
 *  fix41（2026-11-23，用户"我有逢人配-至少有两个炸弹-炸弹量计算的也不对"）：
 *  三张自然牌 + 癞子 = 准炸弹，也算一个——癞子在手里就是"差一张的炸"，
 *  炸弹量是玩家判断攻守的核心数字，漏记会误导主攻/助攻判定。 */
/** 手牌里天然同花顺（≥5 连张同花色）占掉的牌数，按点数统计 {rank: 占用张数}。
 *  fix45-B2（2026-11-25，用户"准炸弹JJJJ不可能组的，因为要拆同花顺非常不值"）：
 *  同花顺里的牌抽出来组炸=拆同花顺，这些牌不能算进炸弹量。 */
function natRunUsage(hand, level) {
  const used = new Map();
  const bySuit = new Map();
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, level)) continue;
    const s = suitOf(c);
    if (!bySuit.has(s)) bySuit.set(s, []);
    bySuit.get(s).push(orderOfRank(rankOf(c), level));
  }
  for (const list of bySuit.values()) {
    list.sort((a, b) => a - b);
    let run = [];
    /* fix48-F（2026-11-26，test-tactics 回归"强牌 bombs=1"）：同花顺只有 5 张，
     * 极大段 ≥6 时不能把整段都算"被占"——8 连张 ♠3-10 里挑 6789-10 当同花顺，
     * 3/4/5 就解放了（5555 照样是炸弹）。只把"所有 5 张窗口都盖住的牌位"
     * （段内第 max(1,L-4)..5 位）计入占用；段长 =5 时全占（fix45-B2 的
     * JJJJ 拆同花顺案例不受影响）。 */
    const flush = () => {                      // 整段极大 run 按窗口交集计入
      const L = run.length;
      if (L >= 5) {
        const from = Math.max(1, L - 4);       // 1 起始位
        for (let i = from; i <= 5 && i <= L; i++) {
          const x = run[i - 1];
          const r = ORDER_TO_RANK(x, level);
          used.set(r, (used.get(r) || 0) + 1);
        }
      }
      run = [];
    };
    for (const o of list) {
      if (run.length && o !== run[run.length - 1] + 1) flush();
      run.push(o);
    }
    flush();
  }
  return used;
}
const ORDER_TO_RANK = (o, level) => {
  // orderOfRank 的逆映射：2→15 最大，其余 rank = o；级牌特判
  for (let r = 3; r <= 15; r++) if (orderOfRank(r, level) === o) return r;
  return o;
};

/* fix50-A（2026-11-27，用户截图"哪里有4个炸弹啊"）：natRunUsage 只认天然
 * 同花顺（癞子被跳过）——级牌癞子补位的同花顺（♥4★5♥6♥7♥8）不产生任何
 * 占位记录，癞子于是被当成"三张+癞子=准炸"的料重复计费。此函数判定：
 * 手上的癞子是否是某个 5 连同花顺的唯一缺位——是则癞子已被同花顺占用，
 * 不能再算准炸。保守口径：只要有任一花色的 5 连窗口恰好缺 1 张就算占用。 */
export function wildLockedByTonghua(hand, level) {
  if (!hand.some(c => isWildCard(c, level))) return false;
  const bySuit = new Map();
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, level)) continue;
    const s = suitOf(c);
    if (!bySuit.has(s)) bySuit.set(s, { ranks: [], ords: [] });
    bySuit.get(s).ranks.push(rankOf(c));
    bySuit.get(s).ords.push(orderOfRank(rankOf(c), level));
  }
  const natRunSuit = new Set();                        // fix55-E：已有天然 ≥5 连段的花色
  for (const [s, { ords }] of bySuit) {
    ords.sort((a, b) => a - b);
    let len = 1, best = 1;
    for (let i = 1; i < ords.length; i++) {
      len = ords[i] === ords[i - 1] + 1 ? len + 1 : 1;
      best = Math.max(best, len);
    }
    /* fix55-E（2026-11-30，用户"全是炸弹或同花顺牌力才19/28分"）：该花色
     * 已有天然 5 连时，癞子不必补同花顺——同花顺已经在手，癞子该去当
     * 准炸/级牌对（例如 ♠9-K 天然在手 + 三个4，癞子补炸比再造一条
     * 8-Q 同花顺值钱，旧口径把唯一的癞子锁死，准炸数被算成 0）。 */
    if (best >= 5) natRunSuit.add(s);
  }
  for (const [s, { ranks }] of bySuit) {
    if (natRunSuit.has(s)) continue;                   // fix55-E：已有天然顺的花色跳过
    const set = new Set(ranks);
    for (let hi = 7; hi <= 14; hi++) {                 // 顺子 3..A（2 不参与顺子）
      let have = 0;
      for (let r = hi - 4; r <= hi; r++) if (set.has(r)) have++;
      if (have === 4) return true;                     // 恰缺一张 → 癞子补位成同花顺
    }
  }
  return false;
}

export function countBombs(hand, level, opts = {}) {
  /* fix59-1（2026-12-01，img11"手上是2个同花顺啊——怎么是0个炸弹"）：
   * 同花顺按"不共牌的成品"计数——9 连张 ♥5-K 只算 1 条天然顺（不再逐
   * 5 窗口重复计 5 条），但 ♥5-9 + ♥10JQK+级牌癞子 是两把不共牌的成品
   * 同花顺，算 2 条。4 张同点/天王照旧。 */
  /* fix59-1b：炸弹数口径对齐 fix58-8"癞子补顺不算炸弹"——countBombs 用
   * naturalOnly（只数天然不共牌顺段）。脑内 bombsLeft（img11 story）另用
   * 含癞子补顺口径，把"你有 2 条同花顺"讲出来，两边各司其职不矛盾。 */
  const th = tonghuaAssets(hand, level, { naturalOnly: true });
  /* fix112：配补同花顺（♥J-Q-K-A + 逢人配补 10）占用的天然牌也要从"四张炸"
   * 的料里扣掉。旧版只用天然同花顺的 usedCnt 扣减，于是同一张 ♥A 既算进
   * 配补同花顺、又凑成"4 张 A"炸，玩家手上一张配被算了两门炸。 */
  const thAll = tonghuaAssets(hand, level);
  const used = new Map(thAll.usedCnt);
  let n = th.count;
  const cnt = new Map();
  let jokers = 0;
  for (const c of hand) {
    if (isJoker(c)) { jokers++; continue; }
    if (isWildCard(c, level)) continue;
    const r = rankOf(c);
    if ((used.get(r) || 0) > 0) { used.set(r, used.get(r) - 1); continue; }
    cnt.set(r, (cnt.get(r) || 0) + 1);
  }
  for (const v of cnt.values()) if (v >= 4) n++;
  if (jokers >= 4) n += 1;                         // 四大天王（实际极少）
  return n;
}

/* ══════════════════════════════════════════════════════════════════
 * fix91（2026-12-13，用户六张截图）：**炸弹账本 = 全项目唯一口径**
 *
 * 起因：同一手牌，牌力、定位、提示三处各算一次炸弹数，各用一套"算不算"的
 * 规矩——玩家看到"3 个炸弹"实际只数得出 1 条同花顺，看到"1 个炸弹"手上
 * 却摆着两条。根因不是某个函数算错，是**没有一个能报出"具体是哪几门"的账**：
 * 只报总数时，任何一处口径漂移玩家都无法核对，我们也无法证伪。
 *
 * 口径（承 fix45-B2 / fix58-8 / fix59-1 / fix70，只补"配补"这一段）：
 *   natural   天然成品：4 张同点、天然同花顺、四大天王
 *   wildBuilt 逢人配补成的成品：配 + 4 连同花 → 同花顺（能打，算炸）
 *   quasi     三张 + 空闲配，立刻能打的炸
 *   draft     三张但配已被同花顺/别的准炸占住（只交代，不进手数账）
 *   playable  = natural + wildBuilt + quasi —— 玩家手上真能打的炸门数
 *
 * 三条硬约束：
 *   ① 同花顺占住的牌不得再算 4 张炸 / 三张坯子（fix45-B2、fix59-1）；
 *   ② 三连对/钢板占住的牌不得再算"三张+配"坯子——对 7 在三连对 556677 里
 *      时，7 不是准炸料；
 *   ③ 配只有一张：先补同花顺，再补三张，剩下的才是 draft，同一张配不许
 *      在两条账里各算一次。
 * ══════════════════════════════════════════════════════════════════ */

/** 三连对/钢板在手里占掉的牌（只用于扣减"三张坯子"料，不改手数账） */
function pairRunUsage(cnt, level) {
  const used = new Map();
  const ords = [...cnt.keys()].sort((a, b) => orderOfRank(a, level) - orderOfRank(b, level));
  const avail = (r) => (cnt.get(r) || 0) - (used.get(r) || 0);
  for (let i = 0; i + 1 < ords.length; i++) {           // 钢板：连续两门各 3 张
    const a = ords[i], b = ords[i + 1];
    if (orderOfRank(b, level) !== orderOfRank(a, level) + 1) continue;
    if (avail(a) >= 3 && avail(b) >= 3) {
      used.set(a, (used.get(a) || 0) + 3);
      used.set(b, (used.get(b) || 0) + 3);
    }
  }
  for (let i = 0; i + 2 < ords.length; i++) {           // 三连对：连续三门各 2 张
    const a = ords[i], b = ords[i + 1], c = ords[i + 2];
    if (orderOfRank(b, level) !== orderOfRank(a, level) + 1
      || orderOfRank(c, level) !== orderOfRank(b, level) + 1) continue;
    if (avail(a) >= 2 && avail(b) >= 2 && avail(c) >= 2) {
      for (const r of [a, b, c]) used.set(r, (used.get(r) || 0) + 2);
    }
  }
  return used;
}

const SUIT_CN = ['♠', '♥', '♦', '♣'];
const rankCn = (r) => RANK_NAME[r] ?? String(r);

/**
 * 炸弹账本：一次算清"能打几门炸、分别是哪几门"。
 * @param {number[]} hand 我的手牌
 * @param {number} level 级牌点数
 * @returns {{playable:number, natural:number, wildBuilt:number, quasi:number,
 *            draft:number, draftRanks:number[], items:Array, text:string, brief:string}}
 */
export function bombLedger(hand, level) {
  /* fix112：账本与最佳组牌必须同口径——逢人配在 arrangeHand 的三路优选里
   * 若没被用于补同花顺（而是补 888 成炸、让 ♥A 回 AAAA 天然炸），账本就不许
   * 再按"配补同花顺"扣那 4 张天然牌，否则玩家看到理牌是 AAAA 炸+钢板+8炸、
   * 牌力却报"♥10-A同花顺(配)"，一张配被两边各用一次。 */
  const wildThChosen = arrangeHand(hand, level).groups
    .some(g => g.kind === 'tonghua' && g.wildUsed > 0);
  const thNat = tonghuaAssets(hand, level, { naturalOnly: true }); // 只数天然
  const thAll = wildThChosen ? tonghuaAssets(hand, level) : thNat;  // 含配补（能打）
  const wildsAll = hand.filter(c => isWildCard(c, level)).length;

  let jokers = 0;
  for (const c of hand) if (isJoker(c)) jokers++;
  const saturn = jokers >= 4 ? 1 : 0;

  /* 配补/坯子的料要按"含配 packing"扣，才不会被天然顺的牌重复计入 */
  const used = new Map(thAll.usedCnt);
  const cnt = new Map();
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, level)) continue;
    const r = rankOf(c);
    if ((used.get(r) || 0) > 0) { used.set(r, used.get(r) - 1); continue; }
    cnt.set(r, (cnt.get(r) || 0) + 1);
  }
  /* fix112（用户截图"我只有一个炸吧，逢人配不能用两次"）：quadRanks 必须按
   * 含配补同花顺占位后的 cnt 判定（与下面 items 的 len: cnt.get(r) 同口径）。
   * 旧版拿 cntNat 判 >=4、拿 cnt 报 len，结果 ♥J-Q-K-A+配 补 10 成了同花顺后，
   * 第 4 张 A 又被封成"3张A"炸，同一张配被算了两门炸。 */
  const quadRanks = [...cnt.entries()].filter(([, k]) => k >= 4)
    .map(([r]) => r).sort((a, b) => orderOfRank(b, level) - orderOfRank(a, level));

  /* ② 三连对/钢板占住的牌不算坯子料；③ 配先补同花顺，剩下才轮到三张 */
  const grp = pairRunUsage(cnt, level);
  let wildFree = Math.max(0, wildsAll - thAll.wildsUsed);
  const quasiRanks = [];
  const draftRanks = [];
  const triples = [...cnt.entries()].filter(([, k]) => k === 3)
    .map(([r]) => r).sort((a, b) => orderOfRank(b, level) - orderOfRank(a, level));
  for (const r of triples) {
    if ((grp.get(r) || 0) > 0) continue;
    if (wildFree > 0) { quasiRanks.push(r); wildFree -= 1; }
    /* fix108：手里一张逢人配都没有时，"三张+配"的坯子根本不存在，
     * 不能把普通三张也列成准炸坯子（否则无配手牌照样报"配只一张"）。 */
    else if (wildsAll > 0) draftRanks.push(r);
  }

  const items = [];
  /* 天然同花顺按天然 packing 列名；配补的只取 thAll 里 wild>0 的那几条 */
  for (const it of (thNat.items || [])) {
    items.push({ kind: 'tonghua', suit: it.suit, low: it.low, high: it.high, wild: 0 });
  }
  /* 配补同花顺的花色：取该点数段里天然牌最多的那门（同花顺必须同一门） */
  const suitOfRange = (low, high) => {
    const tally = [0, 0, 0, 0];
    for (const c of hand) {
      if (isJoker(c) || isWildCard(c, level)) continue;
      const r = rankOf(c);
      if (r >= low && r <= high) tally[suitOf(c)] += 1;
    }
    let best = -1, bestN = 0;
    for (let i = 0; i < 4; i++) if (tally[i] > bestN) { bestN = tally[i]; best = i; }
    return best;
  };
  for (const it of (thAll.items || [])) {
    if (!it.wild) continue;                               // 天然那几条已经列过
    items.push({
      kind: 'tonghua',
      suit: it.suit >= 0 ? it.suit : suitOfRange(it.low, it.high),
      low: it.low, high: it.high, wild: 1,
    });
  }
  for (const r of quadRanks) items.push({ kind: 'bomb', rank: r, len: cnt.get(r) });
  if (saturn) items.push({ kind: 'saturn' });
  for (const r of quasiRanks) items.push({ kind: 'quasi', rank: r });

  const naturalTonghua = (thNat.items || []).length || thNat.count;
  const natural = naturalTonghua + quadRanks.length + saturn;
  const wildBuilt = (thAll.items || []).filter(it => it.wild).length;
  const quasi = quasiRanks.length;
  const playable = natural + wildBuilt + quasi;

  const label = (it) => (it.kind === 'saturn' ? '四大天王'
    : it.kind === 'quasi' ? `三张${rankCn(it.rank)}+配`
      : it.kind === 'bomb' ? `${it.len ?? 4}张${rankCn(it.rank)}`
        : `${SUIT_CN[it.suit] ?? ''}${rankCn(it.low)}-${rankCn(it.high)}同花顺${it.wild ? '(配)' : ''}`);
  const list = items.map(it => ({ ...it, label: label(it) }));

  /* 只报总数正是这一轮错图的根源——必须点名具体哪几门（最多列 3 条） */
  const named = list.slice(0, 3).map(it => it.label).join('、');
  const more = list.length > 3 ? ` 等 ${list.length} 门` : '';
  const parts = [`天然${natural}`];
  if (wildBuilt) parts.push(`配补${wildBuilt}`);
  if (quasi) parts.push(`准炸${quasi}`);
  const split = parts.length > 1 ? `（${parts.join('/')}）` : '';
  const text = playable ? `可打炸弹 ${playable} 个${split}：${named}${more}` : '';
  const brief = playable
    ? `${playable} 个炸弹${split}：${list.slice(0, 2).map(it => it.label).join('、')}${list.length > 2 ? '…' : ''}`
    : '';
  return {
    playable, natural, wildBuilt, quasi,
    draft: draftRanks.length, draftRanks, quadRanks, saturn, naturalTonghua,
    split, items: list, text, brief,
  };
}

/* fix59-1：不共牌的同花顺资产盘点。返回 { count, usedCnt, wildsUsed }——
 * count = 成品同花顺条数（天然长顺 floor(L/5) 条 + 余张配癞子补成的条数）；
 * usedCnt = 被同花顺占住的"点数→张数"（这些牌不能再拿去组炸/准炸）；
 * wildsUsed = 被补顺消耗的癞子数。 */
export function tonghuaAssets(hand, level, opts = {}) {
  /* fix59-1b：naturalOnly=true 时只数"天然不共牌顺段"（癞子补顺不计）——
   * countBombs/thN（fix58-8 口径"癞子补顺不算炸弹"）用这个；
   * brain.js bombsLeft（img11"别再显示0个炸弹"）用默认口径（含癞子补顺）。 */
  const bySuit = new Map();
  let wilds = 0;
  for (const c of hand) {
    if (isJoker(c)) continue;
    if (isWildCard(c, level)) { wilds++; continue; }
    const s = suitOf(c);
    if (s >= 4) continue;                          // 王不进顺子
    if (!bySuit.has(s)) bySuit.set(s, new Set());
    bySuit.get(s).add(rankOf(c));
  }
  const usedCnt = new Map();                       // 点数→占了几张（低段优先）
  const markUsed = (r, k = 1) => usedCnt.set(r, (usedCnt.get(r) || 0) + k);
  let count = 0;
  const items = [];                                // fix91：每条同花顺的段（供炸弹账本列名）
  const rems = [];                                 // 各极大顺段的余张（可配癞子补顺）
  /* fix97（A 层，用户图1"同花顺+5个Q应是2个炸弹"）：旧实现把 rank 数值直接
   * 排序找连续段，A(14)、2(15) 与 3/4/5 断成 [3,4,5]+[14,15]，认不出
   * A2345 / 23456 同花顺——而枚举器 enumerateCombos.runCombos 早就认这两段
   * （fix85 顺牌口径），于是候选标签写"同花顺-5"、炸弹账本却少报一门。
   * 改为与枚举器同口径：逐点数窗口（普通 high=7..14 + A2345 + 23456），
   * 贪心取不重叠的整段，占住的牌记入 usedCnt。 */
  const WINDOWS = [];
  for (let high = 7; high <= 14; high++) {
    WINDOWS.push({ ranks: [high - 4, high - 3, high - 2, high - 1, high], low: high - 4, high });
  }
  WINDOWS.push({ ranks: [14, 15, 3, 4, 5], low: 14, high: 5, lowAce: true });  // A2345（A 作最小）
  WINDOWS.push({ ranks: [15, 3, 4, 5, 6], low: 15, high: 6, high2: true });    // 23456（2 作最小）
  // 段序：特殊段（A2345/23456）排前占位，普通段从大到小
  const ordered = [WINDOWS[8], WINDOWS[9], ...WINDOWS.slice(0, 8).reverse()];
  for (const [suitKey, set] of bySuit.entries()) {
    const availCount = new Map();                // 本花色每点数剩几张可用（同名牌两副）
    for (const r of set) availCount.set(r, 1);
    const take = (r) => {
      if ((availCount.get(r) || 0) <= 0) return false;
      availCount.set(r, availCount.get(r) - 1);
      markUsed(r);
      return true;
    };
    for (const w of ordered) {
      if (!w.ranks.every(r => (availCount.get(r) || 0) > 0)) continue;
      w.ranks.forEach(take);
      count++;
      items.push({ suit: suitKey, low: w.low, high: w.high, wild: 0,
        ...(w.lowAce ? { lowAce: true } : {}), ...(w.high2 ? { high2: true } : {}) });
    }
    /* 剩余的同花连续段（长度≥3）仍可记余张，交给下面的癞子补顺逻辑。
     * 这里按顺子序（2 当最小）排，把 A2345/23456 的余张也纳入。 */
    const seqOrd = (r) => r === 15 ? 2 : r === 14 ? 14 : r; // 2→2, A→14, 其余原值
    const left = [...availCount.entries()].filter(([, k]) => k > 0).map(([r]) => r);
    left.sort((a, b) => seqOrd(a) - seqOrd(b));
    let i = 0;
    while (i < left.length) {
      let j = i;
      while (j + 1 < left.length && seqOrd(left[j + 1]) === seqOrd(left[j]) + 1) j++;
      const L = j - i + 1;
      if (L >= 3) rems.push({ rem: L, hi: left[j] });
      i = j + 1;
    }
  }
  /* 余张 + 癞子补成整顺：余张越多越省癞子，先大后小分配。
   * fix59-1b：naturalOnly=true 时跳过补顺——fix58-8 口径"癞子补顺不算炸弹"。 */
  let wildsUsed = 0;
  if (!opts.naturalOnly) {
    rems.sort((a, b) => b.rem - a.rem);
    for (const { rem, hi } of rems) {
      const need = 5 - rem;
      if (wilds - wildsUsed >= need) {
        count++;
        wildsUsed += need;
        for (let k = 0; k < rem; k++) markUsed(hi - k);   // 高段余张全部占用
        items.push({ suit: -1, low: hi - 4, high: hi, wild: need });
      }
    }
  }
  return { count, usedCnt, wildsUsed, items };
}

/** 封顶牌：大王、双王、A、级牌对子这类"同型最大"的牌
 *  fix111：只数"还能单独打出去"的封顶牌——锁在钢板/连对/顺子/同花顺/炸弹里的
 *  牌（如 AAA222 钢板里的三个A）不是对子/三张，不能当两个封顶计分。 */
function countCaps(hand, level, guard) {
  let n = 0;
  const big = hand.filter(c => isJoker(c) && suitOf(c) === 5).length;
  const small = hand.filter(c => isJoker(c) && suitOf(c) === 4).length;
  if (big >= 2) n += 2;
  else if (big + small >= 2) n += 1;               // 双王 = 对子里封顶
  const locked = new Set();
  for (const g of (guard && guard.groups) || []) {
    if (['tonghua', 'bomb', 'saturn', 'shunzi', 'liandui', 'gangban'].includes(g.kind)) {
      for (const c of g.cards) locked.add(c);
    }
  }
  const byRank = new Map();
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, level) || locked.has(c)) continue;
    const r = rankOf(c);
    byRank.set(r, (byRank.get(r) || 0) + 1);
  }
  for (const [r, v] of byRank) {
    /* 2026-11-17：自然 2（非级牌）是全场最小的牌，"对2"不构成封顶——
     * 用户反馈"把不是级牌的2看成大牌"。级牌对/A 对才封顶。 */
    if (v >= 2 && (r === level || r === 14)) n += 1;   // 级牌/A 的对子
    if (v >= 3 && r >= 13 && r !== 15) n += 1;
  }
  return n;
}

/* ══════════════════════════════════════════════════════════════════
 * §2  残局表：对手剩几张，我该出什么型
 *     avoid = 绝对不能出的型（等于送他走）；prefer = 该出的型
 * ══════════════════════════════════════════════════════════════════ */

/** 对手剩余张数 → 出牌禁令/推荐（1~10 张，>10 张不干预） */
export const OPP_TABLE = {
  1: { avoid: ['single'], prefer: ['pair', 'triple', 'trio2', 'shunzi', 'liandui', 'gangban'],
       why: '对手只剩 1 张：出单张等于直接送他走完，必须出对子/三张这种他一个人接不了的' },
  2: { avoid: ['pair', 'liandui', 'gangban'],
       prefer: ['single', 'triple', 'trio2', 'shunzi'],
       why: '对手剩 2 张大概率是一对：别出对子，出单张逼他拆成两张单牌' },
  3: { avoid: ['triple', 'single'],
       prefer: ['pair', 'shunzi', 'liandui', 'trio2'],
       why: '对手剩 3 张：可能是一把三张，别出三张也别出单张，出对子卡住他' },
  4: { avoid: [],
       prefer: ['triple', 'shunzi', 'gangban'],
       why: '对手剩 4 张可能是炸弹：不急着开炸（炸五不炸四），用三张/顺子逼他把炸拆开' },
  5: { avoid: ['trio2'],
       prefer: ['pair'],
       why: '逢五出双：对手剩 5 张，出对子最克他的三带二' },
  6: { avoid: ['pair'],
       prefer: ['triple'],
       why: '逢六出三：对手剩 6 张别出对子（他一手对子就能冲），出三张打乱他的组合' },
  7: { avoid: [],
       prefer: ['shunzi', 'trio2'],
       why: '七张八张顺夯上场：对手剩 7 张，顺子和三带二概率最高，用同型压他' },
  8: { avoid: [],
       prefer: ['pair', 'triple', 'shunzi'],
       why: '对手剩 8 张：出对子/三张，慎开炸（炸七慎炸八，他可能藏着炸弹）' },
  9: { avoid: [],
       prefer: ['single'],
       why: '九张出一：对手剩 9 张，出单张试探，别给他成组走牌' },
  10: { avoid: [],
       prefer: ['pair'],
       why: '十张出双：对手剩 10 张，出对子最能打乱他的节奏' },
};

/** 队友剩余张数 → 我该送什么型（送牌法） */
export const PARTNER_TABLE = {
  1: { send: ['single'], why: '对家只剩 1 张：出他接得住的小单张，让他一张走完' },
  2: { send: ['single'], why: '对家只剩 2 张：领最小单张喂他接牌权冲游（领小单能接率 66.7%，领级牌+仅 6.3%；两副牌剩2张以散单为主，领对子他多半接不住）' },
  3: { send: ['triple'], why: '对家剩 3 张：出三张给他接' },
  4: { send: ['shunzi', 'single'], why: '对家剩 4 张：出顺子或小单张帮他过渡' },
  5: { send: ['trio2'], why: '对家剩 5 张：出三带二，他一手接完' },
};

/** 查残局表：oppLeft 张 → 该型是否被禁 / 被推荐 */
export function endgameRule(oppLeft) {
  if (!oppLeft || oppLeft > 10) return null;
  return OPP_TABLE[oppLeft] || null;
}

/**
 * 残局打分修正：这一手在"对手剩 oppLeft 张"的局势下，是该出还是送人头
 * @param {object} play 候选牌型 { t, cards, ... }
 * @param {object} ctx  { oppLeft, partnerLeft, isFree, myLeft, partnerStrongShape,
 *                        seen?, myHand?, level?  —— 传入后可精确判断"封顶大单" }
 * @returns {{ delta:number, why:string[], hard:boolean }}
 *   hard=true 表示"这一手直接封杀"（比如对手剩 1 张还出单张）
 *
 * 口径（2026-11-11 修正）：残局表讲的是"领出出什么型"——只有领出（isFree）才适用硬封杀。
 * 压牌是抢牌权：对手快走完时恰恰"能压必须压"，硬封杀压牌等于劝人把牌权拱手送人。
 */
export function endgameAdjust(play, ctx = {}) {
  const { oppLeft = 99, partnerLeft = 99, partnerStrongShape = null,
          isFree = true, seen = null, myHand = null, level = null } = ctx;
  const why = [];
  let delta = 0, hard = false;

  // ① 对手剩 ≤10 张：按残局表罚/奖（领出全量；压牌只做轻提示，不封杀）
  //    例外：对手剩 1 张的领出单张交给 ② 精判（封顶大单该出，小单才封杀）
  const rule = endgameRule(oppLeft);
  const deferToCap = oppLeft === 1 && play.t === 'single' && isFree;
  if (rule && !deferToCap) {
    if (rule.avoid.includes(play.t)) {
      if (isFree) { delta -= 70; hard = true; why.push(rule.why); }
      else { delta -= 10; why.push(`压完之后领出要小心——${rule.why}`); }
    } else if (rule.prefer.includes(play.t) && isFree) {
      delta += 14;
      why.push(rule.why);
    }
  }

  // ② 对手只剩 1 张：
  //    领出 → 口诀"只出大单"：这张单外面已经没人压得住（如最后一张大王）就该出；
  //            否则小单等于直接送他走完，硬封杀。
  //    压牌 → 出大单顶住是对的，不罚（压完牌权在我，下一手再按领出口诀选型）。
  if (oppLeft === 1 && play.t === 'single') {
    if (isFree) {
      const capped = (seen && myHand && level != null)
        ? unseenBiggerCount(play.cards[0], myHand, seen, level) === 0
        : singleOrd(play, level) >= 17;          // 没给 seen 时保守：只有王算封顶
      if (capped) { delta += 20; why.push('对手只剩 1 张：这张封顶大单他接不走，就出它'); }
      else { delta -= 70; hard = true; }
    }
  }

  // ③ 对家快走完：优先送他的型（"送"是领出行为，压牌时型跟着牌走，不算送）
  if (isFree && partnerLeft > 0 && partnerLeft <= 5) {
    const pt = PARTNER_TABLE[partnerLeft];
    if (pt && pt.send.includes(play.t)) {
      delta += 18;
      why.push(pt.why);
      /* fix133（2026-12-29，用户截图"对家就剩两张，应该出小对10，争取让
       * 对家头游啊，左手ai虽然也剩两张,但是对家想走啊"）：对手剩牌口诀与
       * 送牌法正面冲突时（对家2张送对子 vs 对手2张禁对子；3张送三张 vs
       * 禁三张；5张送三带二 vs 禁三带二），送搭档头游优先——对家一手接走
       * 就是头游，全队锁定第一；逼对手拆对的收益是次级的。抵消 avoid 罚分、
       * 解除硬封杀；对家 ≤2 张（马上就能走）时再加一笔明确送行加分。 */
      if (rule && rule.avoid.includes(play.t)) {
        delta += 70;
        hard = false;
        why.unshift(partnerLeft <= 2
          ? '对家正想走：领最小单张喂他接牌权冲游，比逼对手拆对更要紧——他接住就能走完'
          : '对家想走：送他的型优先于对手剩牌口诀——他接走就少一手');
        if (partnerLeft <= 2) delta += 24;
      }
    }
  } else if (isFree && partnerLeft > 5 && partnerLeft <= 10 && partnerStrongShape && play.t === partnerStrongShape) {
    delta += 8;
  }

  // ④ 我自己剩 9/10 张时的领出口诀（十张出双、九张出一）
  if (ctx.isFree && ctx.myLeft === 10 && play.t === 'pair') { delta += 8; why.push('十张出双：你剩 10 张，先出对子试水'); }
  if (ctx.isFree && ctx.myLeft === 9 && play.t === 'single') { delta += 6; why.push('九张出一：你剩 9 张，出单张摸对手底'); }

  return { delta, why, hard };
}

/** 单张的比较序（王 17/18 > 级牌 16 > 自然2 15 > A 14 > … > 3）；无牌 id 信息时一律保守视为非封顶 */
function singleOrd(play, level) {
  if (!level || !play.cards || !play.cards.length) return 0;
  const c = play.cards[0];
  return isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), level);
}

/** 外面（不含我手牌）还有几张能压住这张牌——0 说明这是封顶牌 */
function unseenBiggerCount(card, myHand, seen, level) {
  const ord = isJoker(card) ? (suitOf(card) === 5 ? 18 : 17) : orderOfRank(rankOf(card), level);
  const ordOf = (c) => isJoker(c) ? (suitOf(c) === 5 ? 18 : 17) : orderOfRank(rankOf(c), level);
  let n = 0;
  for (let o = ord + 1; o <= 18; o++) {
    const total = o >= 17 ? 2 : 8;   // 17/18 是王各 2 张；级牌(16)与自然点(3~15)各 8 张
    const mine = myHand.filter(c => ordOf(c) === o).length;
    let played = 0;
    for (let c = 0; c < seen.length; c++) if (seen[c] && ordOf(c) === o) played += seen[c];
    n += Math.max(0, total - mine - played);
  }
  return n;
}

/* ══════════════════════════════════════════════════════════════════
 * §3  攻守分工：我到底该主攻还是助攻
 *     不是"对家想当主攻我就必须让"，而是两边牌力对比后定角色
 * ══════════════════════════════════════════════════════════════════ */

/**
 * 合议攻守角色。核心原则（腾讯掼蛋研究院）：牌力强的一方主攻，弱的一方助攻；
 * 切忌双方争头游、或双方都不压牌。
 *
 * @param {object} a { myPower, partnerPower, myLeft, partnerLeft, partnerRole }
 * @returns {{mine:'lead'|'support'|'both'|'none', text:string, iShouldLead:boolean}}
 *   mine='lead'   我主攻（对家辅助）
 *   mine='support'我助攻
 *   mine='both'   双方牌力接近，轮流上手（谁上手谁打）
 *   mine='none'   双方都弱，只能守
 */
export function decideRoles({ myPower, partnerPower = null, myLeft = 27, partnerLeft = 27, partnerRole = 'unknown' }) {
  if (!myPower) return { mine: 'both', iShouldLead: false, text: '' };

  // 对家已经走完 / 只剩 1~2 张：无条件让位，这时候"让"就是赢
  if (partnerLeft > 0 && partnerLeft <= 2) {
    return { mine: 'support', iShouldLead: false,
      text: `对家只剩 ${partnerLeft} 张，这局无论如何先送他走完——你少出一手就是帮他一手` };
  }

  const myScore = myPower.score;
  /* fix49-E/fix91：牌力文本要把炸弹数说满——0 个也明说，且与账本同口径
   * （用户："一个炸弹都没有，牌力100分？不可理喻！"/"这里有两个炸弹啊"）。
   * fix111：中牌分支也要报同一口径，保证牌力/定位/提示三处一致。 */
  const bombStr = myPower.playableBombs
    ? `${myPower.playableBombs} 个炸弹${myPower.bombLedger?.split ?? ''}` : '手上暂无炸弹';
  /* 门槛按 v0.14 的新牌力刻度标定（test/probe-open.mjs 实测：62 分以上约 24%，
   * 38 分以下约 24%）。旧门槛 70/34 配旧刻度=「人人都是主攻」。 */
  const leadBar = partnerPower == null ? 62 : 56;
  const supBar = partnerPower == null ? 38 : 34;

  if (myScore >= leadBar) {
    return { mine: 'lead', iShouldLead: true,
      text: `你牌力 ${myScore} 分、${myPower.hands} 手能走完、${bombStr}——这局你该主攻争头游，别为了给对家让牌把自己拖慢` };
  }
  if (myScore <= supBar) {
    return { mine: 'support', iShouldLead: false,
      text: `你牌力 ${myScore} 分、${bombStr}、要 ${myPower.hands} 手才能走完——这局硬争头游是拿短板拼人家长板，改做助攻：压对手、给对家送牌` };
  }
  // 中牌：谁更快谁打主
  if (partnerLeft > 0 && partnerLeft < myLeft - 3) {
    return { mine: 'support', iShouldLead: false,
      text: `你的牌力中等（${bombStr}），但对家只剩 ${partnerLeft} 张、你还有 ${myLeft} 张——这局让对家打主，你负责压对手` };
  }
  if (partnerLeft > myLeft + 3) {
    return { mine: 'lead', iShouldLead: true,
      text: `你的牌力中等（${bombStr}），但你只剩 ${myLeft} 张、对家还有 ${partnerLeft} 张——这局你打主，别等他` };
  }
  return { mine: 'both', iShouldLead: false,
    text: `你的牌力中等（${myScore} 分、${bombStr}）：谁上手谁打，不用刻意让，也别抢着一个人打光` };
}

/* ══════════════════════════════════════════════════════════════════
 * §4  搭档的牌该不该压（人类玩家提示 + AI 共用的判定）
 *     原则："慎接对家牌，不挡自家路"——对家出大牌/炸弹，一律不压
 * ══════════════════════════════════════════════════════════════════ */

/** 这手牌对搭档来说是不是"他的硬牌"（他不希望被压的牌） */
export function isPartnerHardPlay(combo, level) {
  if (!combo) return false;
  if (TIER(combo) > 0) return true;                          // 炸弹/同花顺/天王：绝对不能压
  const r = combo.rank ?? combo.high ?? combo.trio ?? 0;
  /* fix109：自然2 的 rank 是 15，但在掼蛋比较序里它最小（orderOfRank=2）。
   * 旧版 `r >= 15` 把对家的单2/对2/三个2/三个2带对误判成"主攻硬牌"，
   * 于是 AI 与教练都永远不压——尤其残局对家出三个2就是在清死料，放行等于送走。
   * 统一走 orderOfRank（级牌16、大小王17/18仍按原数值），阈值按原口径保留。 */
  const ord = (x) => (x === 17 || x === 18 ? x : orderOfRank(x, level));
  if (combo.t === 'single') return ord(r) >= 14;   // A / 级牌 / 王
  if (combo.t === 'pair') return ord(r) >= 13;     // K 以上对子 / 级牌对 / 双王对
  if (combo.t === 'triple') return ord(r) >= 12;   // Q 以上三张 / 级牌三张
  /* 2026-11-12（用户反馈"不能压对家太绝对了"）：三带二/顺子/连对/钢板不再一律算
   * "他的路线"——对家出三个7带对2这种小牌，本来就是在清小牌，我出得起完全可压；
   * 只有 Q 以上的三带二 / K 以上的顺子连对才算他真正的主攻路线。 */
  if (combo.t === 'trio2') return ord(combo.trio ?? 0) >= 12;
  /* fix90（2026-12-13，与 fix85/fix89 同一口径）：顺牌（顺子/连对/钢板）里的
   * 级牌按**自然点数下放**，不存在"级牌顺牌"这种东西——`combo.high === level`
   * 这一支把"最大牌恰好落在级牌点数"的最小顺子判成硬牌：打7 的 34567、打8 的
   * 45678、打7 的 334455 全被当成"对家的主攻路线"，压不压都由它说了算。
   * 本函数自己的注释写的是"K 以上的顺子连对才算他真正的主攻路线"，按 high
   * 单调即可：high 越大越硬，不许在某一个点数上突然变硬。 */
  return ['shunzi', 'liandui', 'gangban'].includes(combo.t) && (combo.high ?? 0) >= 13;
}

/** 一句话解释为什么不能压搭档这手 */
export function whyNotBeatPartner(combo, level) {
  if (!combo) return '';
  if (TIER(combo) > 0) return '对家出的是炸弹——压自家人的炸弹，等于把自己最硬的牌打在自己人身上';
  /* fix112（用户截图"这里主要原因是不应该是压对家吧-特别是对已经是大王这种
   * 最大的单牌了"）：对家打出王时，唯一能压的是炸弹/更大的王——牌权本来就在
   * 自己人手里，烧掉一门终结资产去压对家，既抢不到更大的牌又自断后路。 */
  if (combo.t === 'single' && (combo.rank === 18 || combo.rank === 17)) {
    return combo.rank === 18
      ? '对家出的是大王，全场最大的单牌——压它只能烧炸弹，既抢不到更大的牌，还把终结资产打在自己人身上，这手让给他'
      : '对家出的是小王，压它只能烧大王或炸弹——牌权本来就在自己人手里，把最大的牌花在对家身上不值，这手让给他';
  }
  return '对家主动领出这手，说明这是他的路线（谁打谁收）；你压了，牌权从他手里被抢走，他还得重新找机会上手';
}

/* ══════════════════════════════════════════════════════════════════
 * §5  自检
 * ══════════════════════════════════════════════════════════════════ */
export function __selfTest() {
  const out = [];
  const ok = (name, fn) => { try { fn(); out.push(`PASS ${name}`); } catch (e) { out.push(`FAIL ${name}: ${e.message}`); } };
  ok('牌力：空手牌不崩', () => { const p = handPower([], 2); if (!p.role) throw new Error('no role'); });
  ok('残局表：对手 2 张禁对子', () => { if (!OPP_TABLE[2].avoid.includes('pair')) throw new Error('miss'); });
  ok('残局表：对手 1 张禁单张', () => { if (!OPP_TABLE[1].avoid.includes('single')) throw new Error('miss'); });
  ok('残局修正：对手 1 张出单张必罚', () => {
    const r = endgameAdjust({ t: 'single' }, { oppLeft: 1 });
    if (!r.hard || r.delta >= 0) throw new Error(JSON.stringify(r));
  });
  ok('残局修正：压牌时对手 1 张不封杀单张', () => {
    const r = endgameAdjust({ t: 'single', rank: 14 }, { oppLeft: 1, isFree: false });
    if (r.hard || r.delta <= -30) throw new Error(JSON.stringify(r));
  });
  ok('残局修正：领出大王（外面无更大的）对手 1 张应加分', () => {
    const myHand = [87];                    // 大王 id
    const r = endgameAdjust({ t: 'single', rank: 15, cards: [87] },
      { oppLeft: 1, isFree: true, seen: new Array(196).fill(0), myHand, level: 3 });
    if (r.hard || r.delta <= 0) throw new Error(JSON.stringify(r));
  });
  ok('残局修正：领出小单对手 1 张仍封杀', () => {
    const myHand = [0];                     // ♠3
    const r = endgameAdjust({ t: 'single', rank: 3, cards: [0] },
      { oppLeft: 1, isFree: true, seen: new Array(196).fill(0), myHand, level: 3 });
    if (!r.hard) throw new Error(JSON.stringify(r));
  });
  ok('角色：对家剩 2 张一律让位', () => {
    const r = decideRoles({ myPower: { score: 99, hands: 4, bombs: 3 }, partnerLeft: 2, myLeft: 20 });
    if (r.mine !== 'support') throw new Error(r.mine);
  });
  ok('角色：强牌应主攻', () => {
    const r = decideRoles({ myPower: { score: 80, hands: 7, bombs: 2 }, partnerLeft: 20, myLeft: 20 });
    if (r.mine !== 'lead') throw new Error(r.mine);
  });
  ok('硬牌：炸弹算对家硬牌', () => { if (!isPartnerHardPlay({ t: 'bomb', cards: [] }, 2)) throw new Error('miss'); });
  return out;
}

export default { handPower, OPP_TABLE, PARTNER_TABLE, endgameRule, endgameAdjust, decideRoles, isPartnerHardPlay, whyNotBeatPartner, returnAdvice };
export { natRunUsage };   // fix45-B2：同花顺占牌口径，brain.js bombsLeft 同步用

/* ══════════════════════════════════════════════════════════════════
 * §5  还赊建议（2026-11-17 用户需求"还赊也应该给建议"）
 *     规则：还赊只能还"牌点 ≤10"的牌（级牌/王不能还，红桃级牌=逢人配不能还）。
 *     建议口径：① 不拆结构（拆结构罚分越少越好）② 优先还散张/孤张
 *     ③ 同等条件下还更小的牌（把稍大的本钱留在手上）。
 * ══════════════════════════════════════════════════════════════════ */
/**
 * @param {number[]} hand 我的完整手牌
 * @param {number} level 级牌点数
 * @param {number[]} pool 可还的牌（guandan-game._returnPool 的结果）
 * @returns {{ card:number, text:string }|null} 推荐还的牌与理由
 */
export function returnAdvice(hand, level, pool) {
  if (!pool || !pool.length) return null;
  let looseSet = null;
  try {
    looseSet = new Set(arrangeHand(hand, level).groups
      .filter(g => g.kind === 'single' || g.kind === 'wild')
      .flatMap(g => g.cards));
  } catch { /* 分组失败就按"非散张"处理 */ }
  let best = null;
  for (const c of pool) {
    const st = structuralHit(hand, [c], level);
    const score = st.penalty + (looseSet && looseSet.has(c) ? 14 : 0)
      - orderOfRank(rankOf(c), level) * 0.5;
    if (!best || score > best.score) best = { card: c, score, broken: st.text, loose: looseSet && looseSet.has(c) };
  }
  if (!best) return null;
  const rn = RANK_NAME[rankOf(best.card)] ?? String(rankOf(best.card));
  const text = best.broken
    ? `建议还 ${rn}——它是唯一不怎么伤结构的可还牌里最合适的一张（还别的要拆${best.broken.replace(/^这手把?/, '')}）`
    : best.loose
      ? `建议还 ${rn}——它是散张/孤张，还出去最不伤手上的牌型`
      : `建议还 ${rn}——它对整副牌的用处最小，把稍大的本钱留在手上`;
  return { card: best.card, text };
}
