/**
 * coach/arrange.js —— 一键理牌（结构化分组）+ 逢人配配牌建议
 * ---------------------------------------------------------------
 * 设计要点：
 * 1. 只做"能真的打出去"的分组：每个非散牌组都能被 enumerateCombos 复现成合法牌型。
 * 2. 抽取顺序即牌力顺序：天王 → 天然同花顺 → 天然炸弹 → 逢人配补强（炸/同花顺）
 *    → 顺子 → 钢板 → 连对 → 三带对 → 三张 → 对子 → 散牌 → 逢人配。
 *    钢板必须先于连对：三组及以上三连张不是一手钢板，要拆成尽量多的两组钢板，
 *    先抽连对会把 333444555 拆成连对+散牌（4 手）而不是钢板+三张（2 手）。
 * 3. 顺子/连对/钢板只在"不拆对子三张"最优的位置抽，避免理完比不理还乱。
 * 4. 逢人配（红桃级牌）单独给建议：能补炸、补同花顺、补顺子、补连对、补钢板，
 *    每条建议都带可点选的实体牌，UI 直接选中即可出。
 */
import {
  rankOf, suitOf, isJoker, isWildCard, enumerateCombos, comboText, RANK_NAME, estimateHands,
} from '../guandan-core.js';

const SUIT_GLYPH = ['♠', '♥', '♦', '♣'];
const rn = (r, level) => (r === level ? '级牌' : r === 15 ? '2' : (RANK_NAME[r] ?? String(r)));

/** 一张牌的人话：♠A / 小王 / ★红桃3（逢人配） */
export function cardName(c, level) {
  const s = suitOf(c);
  if (s === 5) return '大王';
  if (s === 4) return '小王';
  if (isWildCard(c, level)) return `★红桃${rn(rankOf(c), level)}`;
  return `${SUIT_GLYPH[s] ?? ''}${rn(rankOf(c), level)}`;
}

export function cardsName(cards, level) {
  return cards.map(c => cardName(c, level)).join(' ');
}

/* ────────────────────────── 内部工具 ────────────────────────── */
const cntMap = (cards) => {
  const m = new Map();
  for (const c of cards) {
    if (isJoker(c)) continue;
    const r = rankOf(c);
    if (!m.has(r)) m.set(r, []);
    m.get(r).push(c);
  }
  return m;
};
const nAt = (m, r) => (m.get(r) || []).length;
const takeOne = (m, r) => (m.get(r) || []).shift();
const takeN = (m, r, n) => (m.get(r) || []).splice(0, n);
/* 官方牌序（大→小）的迭代序：级牌>A,K,…,3，2 最小排最后。
 * 2026-11-15 修（用户实例：打 J 时级牌 J 被按自然点数排进 10 和 K 中间）：
 * 旧序对"级牌"不感知——级牌的 orderOfRank 是 16（比 A 大），摆放也应排最前。
 * → 改成函数 ranksBigFirst(level)：级牌点数提到第一位（打 2 时 15 本就在列）。 */
const BASE_BIG_FIRST = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 15];
const ranksBigFirst = (level) => {
  const rest = BASE_BIG_FIRST.filter(r => r !== level);
  return [level, ...rest];
};

/** 连号窗口评分：整窗都有牌才算；单张越多越优先（不拆对子/三张）
 *  strict=true 时要求整窗每个点数都只有 1 张（绝对不拆对子） */
function bestWindow(m, len, need, minLow = 3, maxHigh = 14, strict = false) {
  let best = null;
  for (let high = minLow + len - 1; high <= maxHigh; high++) {
    const low = high - len + 1;
    let ok = true, singles = 0, pairs = 0;
    for (let r = low; r <= high; r++) {
      const n = nAt(m, r);
      if (n < need) { ok = false; break; }
      if (strict && n !== need) { ok = false; break; }
      if (n === 1) singles++;
      if (n === 2) pairs++;
    }
    if (!ok) continue;
    const score = singles * 12 + pairs * 4 + high;
    if (!best || score > best.score) best = { low, high, score };
  }
  return best;
}

/* 钢板合法牌序：A(作1) → 2 → 3 → … → K → A(作14)；A 在首尾各出现一次，
 * 所以 AAA222 与 KKKAAA 都是合法两组钢板，222333 也是（2 最小）。 */
const GANG_ORDER = [14, 15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const GANG_PAIRS = GANG_ORDER.slice(0, -1).map((r, i) => [r, GANG_ORDER[i + 1]]);
const cloneCntMap = (m) => new Map([...m].map(([r, arr]) => [r, [...arr]]));
const canGangPair = (m, [a, b]) => nAt(m, a) >= 3 && nAt(m, b) >= 3;

/* 三组及以上三连张必须拆：贪心地从高往低抽会得到 444555 + 333 + 666（3 手），
 * 正确拆法是 333444 + 555666（2 手）。这里对每对候选做一次余量前瞻，
 * 选「抽完后还能再组最多钢板」的那一对；同分取牌序靠前的低套，和 estimateHands 同口径。 */
function bestGangPair(m) {
  let best = null, bestCount = -1;
  for (const pr of GANG_PAIRS) {
    if (!canGangPair(m, pr)) continue;
    const mm = cloneCntMap(m);
    takeN(mm, pr[0], 3); takeN(mm, pr[1], 3);
    let count = 1;
    for (;;) {
      const nx = GANG_PAIRS.find(q => canGangPair(mm, q));
      if (!nx) break;
      takeN(mm, nx[0], 3); takeN(mm, nx[1], 3);
      count++;
    }
    if (count > bestCount) { best = pr; bestCount = count; }
  }
  return best;
}

/* ────────────────────────── 主入口 ────────────────────────── */
/**
 * 把这手牌理成"最像能打的结构"。
 * @returns {{groups:Array<{kind:string,cards:number[],wildUsed:number,label:string}>, tips:string[], wilds:number[]}}
 */
export function arrangeHand(hand, level, opts = {}) {
  const main = arrangeHandCore(hand, level, opts);
  /* fix112（用户截图"这里拆了AAAQQ我觉得也不是不行啊，拆了同花顺还可以有
   * JJJ QQQ 配逢人配还有炸弹而且 JJJQQQ 还是钢板"）：旧版把逢人配无条件
   * 优先补同花顺，从不比较"不补同花顺、把 ♥A/♥J/♥Q 放回 AAA/JJJ/QQQ，
   * 逢人配改补 888 成炸"的全局收益。现在两路都理一遍，按"手数 + 硬资产 +
   * 钢板 + 散张"统一打分择优，只有拆解确实更优时才改组。 */
  if (opts.noWildCompare || !hand.some(c => isWildCard(c, level))) return main;
  /* 只在「配补同花顺拆掉后能同时换出天然四张炸 + 钢板，且手数不增超过 2」
   * 时才启用替代方案（用户图4：♥A 回 AAAA 炸、JJJ+QQQ 成钢板、配补 888）。
   * 收窄触发面，避免把原本就已最优的普通配补同花顺手牌改坏。 */
  const mainWildTh = main.groups.some(g => g.kind === 'tonghua' && g.wildUsed);
  const natBomb = (r) => r.groups.filter(g => g.kind === 'bomb' && !g.wildUsed).length;
  if (!mainWildTh) return main;
  const alt = arrangeHandCore(hand, level, { ...opts, noWildTonghua: true });
  const altGB = arrangeHandCore(hand, level, { ...opts, noWildTonghua: true, gangbanFirst: true });
  let best = main, bestS = groupScore(main);
  for (const cand of [alt, altGB]) {
    const okOld = cand.groups.some(g => g.kind === 'gangban')
      && natBomb(cand) >= natBomb(main) + 1
      && cand.groups.length <= main.groups.length + 2;
    /* fix113（2026-12-24，用户图4"这里该出对9，一共三张9但不是拆了——
     * 另一张9在同花顺里了，你还是没考虑最佳组牌啊"）：不补同花顺时，
     * 逢人配改去补一门【级牌】炸、把手数真正降下来（10→9 手）并保留
     * 现成的对9/连对，这类替代理牌同样该胜出，不必非得凑出钢板。
     * 只认级牌炸：补普通点数炸（如 K/J 炸）会推翻原本更合理的天然炸/顺子
     * 组牌（probe-v54 S6、probe-v64 S2），不在此列。 */
    const okFewer = cand.groups.length < main.groups.length
      && cand.groups.some(g => g.kind === 'bomb' && g.wildUsed
        && g.cards.some(c => rankOf(c) === level && !isWildCard(c, level)))
      && groupScore(cand) > bestS;
    if (!okOld && !okFewer) continue;
    const s = groupScore(cand);
    if (s > bestS) { best = cand; bestS = s; }
  }
  return best;
}

/** 组牌综合分：手数第一，硬资产（炸/同花顺/天王）与钢板次之，散张/剩配扣分 */
function groupScore(r) {
  const kinds = r.groups.map(g => g.kind);
  const hands = r.groups.length;
  const hard = kinds.filter(k => k === 'bomb' || k === 'tonghua' || k === 'saturn').length;
  const gangban = kinds.filter(k => k === 'gangban').length;
  const singles = kinds.filter(k => k === 'single' || k === 'wild').length;
  const wildLeft = kinds.filter(k => k === 'wild').length;
  /* 真炸（不耗配）比配补同花顺更耐打，配补同花顺再比配补炸略强 */
  const naturalBomb = r.groups.filter(g => g.kind === 'bomb' && !g.wildUsed).length;
  const wildBomb = r.groups.filter(g => g.kind === 'bomb' && g.wildUsed).length;
  const wildTh = r.groups.filter(g => g.kind === 'tonghua' && g.wildUsed).length;
  return -hands * 10 + hard * 18 + gangban * 7 + naturalBomb * 4 + wildBomb * 2 + wildTh * 2
    - singles * 4 - wildLeft * 15;
}

function arrangeHandCore(hand, level, opts = {}) {
  const RBF = ranksBigFirst(level);   // 级牌感知的官方大→小序（2026-11-15）
  const wilds = hand.filter(c => isWildCard(c, level));
  const pool = hand.filter(c => !isWildCard(c, level));
  const m = cntMap(pool);
  const jokers = pool.filter(isJoker);
  const groups = [];
  const tips = [];
  let wildUsedTotal = 0;

  const takeWilds = (n) => {
    const got = wilds.splice(0, n);
    wildUsedTotal += got.length;
    return got;
  };
  const push = (kind, cards, label, wildUsed = 0) => {
    if (!cards.length) return;
    groups.push({ kind, cards, label, wildUsed });
  };

  // ① 四大天王
  const sj = jokers.filter(c => suitOf(c) === 4), bj = jokers.filter(c => suitOf(c) === 5);
  if (sj.length >= 2 && bj.length >= 2) {
    const cards = [...sj.splice(0, 2), ...bj.splice(0, 2)];
    push('saturn', cards, '四大天王');
    tips.push(`可出：四大天王（${cardsName(cards, level)}）——压一切`);
  }

  // ② 天然同花顺（同花色 5 连；含 A2345）
  for (let s = 0; s <= 3; s++) {
    for (;;) {
      const suitCards = [...m.values()].flat().filter(c => suitOf(c) === s);
      if (suitCards.length < 5) break;
      const sm = cntMap(suitCards);
      const w = bestWindow(sm, 5, 1, 3, 14);
      let picked = null, high = 0, lowAce = false;
      if (w) {
        picked = [];
        for (let r = w.low; r <= w.high; r++) picked.push(takeOne(sm, r));
        high = w.high;
      } else if ([14, 15, 3, 4, 5].every(r => nAt(sm, r) >= 1)) {
        picked = [14, 15, 3, 4, 5].map(r => takeOne(sm, r)); high = 5; lowAce = true;
      }
      if (!picked) break;
      for (const c of picked) {
        const arr = m.get(rankOf(c)); const i = arr ? arr.indexOf(c) : -1;
        if (i >= 0) arr.splice(i, 1);
      }
      const combo = { t: 'tonghua', high, suit: s, ...(lowAce ? { lowAce: true } : {}) };
      push('tonghua', picked, comboText(combo, level));
      tips.push(`可出：${comboText(combo, level)}（${cardsName(picked, level)}）——比 5 张炸还大`);
    }
  }

  // ③ 逢人配补同花顺（4 张同花连号 + 1 配）——优先于"补炸弹"：
  //    同花顺压得过 5 张炸，用同一张逢人配去补炸是浪费
  while (wilds.length && !opts.noWildTonghua) {
    let madeRun = null;
    for (let s = 0; s <= 3 && !madeRun; s++) {
      const suitCards = [...m.values()].flat().filter(c => suitOf(c) === s);
      if (suitCards.length < 4) continue;
      const sm = cntMap(suitCards);
      for (let high = 14; high >= 7; high--) {
        const low = high - 4;
        const have = [], miss = [];
        for (let r = low; r <= high; r++) (nAt(sm, r) ? have.push(r) : miss.push(r));
        if (miss.length !== 1 || have.length !== 4) continue;
        const picked = have.map(r => takeOne(sm, r));
        for (const c of picked) {
          const arr = m.get(rankOf(c)); const i = arr ? arr.indexOf(c) : -1;
          if (i >= 0) arr.splice(i, 1);
        }
        madeRun = { cards: [...picked, ...takeWilds(1)], high, suit: s };
        break;
      }
    }
    if (madeRun) {
      /* fix89：同花顺范围按自然点数显示（打7 的 5-6-7-8-9 是"→9"不是"→级牌"） */
      push('tonghua', madeRun.cards, `同花顺→${RANK_NAME[madeRun.high] ?? madeRun.high}（配）`, 1);
      tips.push(`★逢人配补成同花顺：${cardsName(madeRun.cards, level)}——比 5 张炸还大`);
      continue;
    }
    break;
  }

  // ④ 天然炸弹（4 张以上同点，一次全拿走）
  for (const r of RBF) {
    while (nAt(m, r) >= 4) {
      const cards = takeN(m, r, nAt(m, r));
      push('bomb', cards, `${cards.length}张炸·${rn(r, level)}`);
      tips.push(`可出：${cards.length}张炸（${cardsName(cards, level)}）——别乱开，留着收尾或挡人`);
    }
  }

  const fillWildBomb = () => {
    while (wilds.length) {
      let done = false;
      for (const r of RBF) {
        if (nAt(m, r) === 3 && wilds.length >= 1) {
          const cards = [...takeN(m, r, 3), ...takeWilds(1)];
          push('bomb', cards, `4张炸·${rn(r, level)}（配）`, 1);
          tips.push(`★逢人配补成 4 张炸：${cardsName(cards, level)}`);
          done = true; break;
        }
      }
      if (!done) break;
    }
  };
  // ⑤ 钢板（两组三张）——必须先于连对：333444555 是钢板+三张（2 手），
  //    不是三连对+三张散牌（4 手）。三组以上钢板一律拆成尽量多的两组钢板。
  const fillGangban = () => {
    for (;;) {
      const pr = bestGangPair(m);
      if (!pr) break;
      const cards = [...takeN(m, pr[0], 3), ...takeN(m, pr[1], 3)];
      const lowAce = pr[0] === 14 && pr[1] === 15;   // AAA222 用 high=2 的最小钢板口径
      const combo = { t: 'gangban', high: lowAce ? 2 : pr[1], len: 2, ...(lowAce ? { lowAce: true } : {}) };
      push('gangban', cards, comboText(combo, level));
      tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——钢板一次 6 张`);
    }
  };
  /* fix112：钢板先于配补炸时，JJJ+QQQ 能先成钢板，配留给 888 成炸，
   * 比配给 QQQ 成炸多省一手（用户图4"JJJQQQ 还是钢板"）。 */
  if (opts.gangbanFirst) { fillGangban(); fillWildBomb(); }
  else { fillWildBomb(); fillGangban(); }

  // ⑥ 连对（三连对）——先于顺子：连对一次 6 张，比拆成顺子 + 散牌划算
  /* fix105（2026-12-21，用户截图"这不是最佳组牌，应该是同花顺23456和
   * 顺子45678才对"）：连对窗口 445566 两侧还有 2/3 与 7/8 时，旧版贪心
   * 抽 445566（6 张 1 手）把 2/3/7/8 留成 4 张散牌（共 5 手）；拆成
   * 23456 + 45678（10 张 2 手）才省手数。这里在抽连对前做一次前瞻：
   * 同一窗口的 6 张牌能凑两手顺子就先抽顺子，不能才退回连对。 */
  const RUN_ORDER = [14, 15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const runAt = (r, d) => RUN_ORDER[RUN_ORDER.indexOf(r) + d] ?? null;
  const twoStraightRanks = () => {
    for (let a = 3; a <= 10; a++) {
      if ([a, a + 1, a + 2].some(r => nAt(m, r) < 2)) continue;
      const low = [runAt(a, -2), runAt(a, -1), a, a + 1, a + 2];
      const high = [a, a + 1, a + 2, a + 3, a + 4];
      if (low.some(r => r == null || nAt(m, r) < 1)) continue;
      if (high.some(r => r == null || nAt(m, r) < 1)) continue;
      /* 只有当"两条顺子(2 手)+余牌"总手数真少于"三连对(1 手)+余牌"才换——
       * 否则像 99 1010 JJ QQ KK AA 这种，拆两条顺子会把原本能组连对的
       * QQ/KK 拆散，理完反而多手（probe-v66 S2 的回归坑）。 */
      const totalHands = (rr, ns) => {
        try {
          const mm = cloneCntMap(m);
          rr.forEach((r, i) => { for (let k = 0; k < ns[i]; k++) takeOne(mm, r); });
          const rest = [...mm.values()].flat().concat(wilds, jokers);
          return Math.max(0, estimateHands(rest, level));
        } catch { return 99; }
      };
      const hLd = totalHands([a, a + 1, a + 2], [2, 2, 2]);
      const hTwo = totalHands([...low, ...high], [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
      if (2 + hTwo >= 1 + hLd) continue;
      return [low, high];
    }
    return null;
  };
  for (;;) {
    const twoStraights = twoStraightRanks();
    if (twoStraights) {
      for (const ranks of twoStraights) {
        const cards = ranks.map(r => takeOne(m, r));
        const combo = { t: 'shunzi', high: ranks[ranks.length - 1],
          ...(ranks[0] === 14 ? { lowAce: true } : {}) };
        push('shunzi', cards, comboText(combo, level));
        tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——一次走 5 张，手数直接少一手`);
      }
      continue;
    }
    const w = bestWindow(m, 3, 2, 3, 14);
    if (!w) break;
    const cards = [];
    for (let r = w.low; r <= w.high; r++) cards.push(...takeN(m, r, 2));
    const combo = { t: 'liandui', high: w.high, len: 3 };
    push('liandui', cards, comboText(combo, level));
    tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——连对一次 6 张，别拆开`);
  }
  /* 含 2 的连对：枚举层认 223344（2 最小）与 AA2233（A 作 1），
   * 理牌层旧版 maxHigh=14 把这两种整组漏掉，会拆成三对散对。先抽 223344
   * 留下大 A 对，再抽 AA2233。四连对只取其中三连、剩一对，规则不支持四连对整出。 */
  if ([15, 3, 4].every(r => nAt(m, r) >= 2)) {
    const cards = [15, 3, 4].flatMap(r => takeN(m, r, 2));
    const combo = { t: 'liandui', high: 4, len: 3 };
    push('liandui', cards, comboText(combo, level));
    tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——连对一次 6 张，别拆开`);
  }
  if ([14, 15, 3].every(r => nAt(m, r) >= 2)) {
    const cards = [14, 15, 3].flatMap(r => takeN(m, r, 2));
    const combo = { t: 'liandui', high: 3, len: 3, lowAce: true };
    push('liandui', cards, comboText(combo, level));
    tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——最小连对，别拆开`);
  }

  // ⑦ 顺子：先找"全散张"的窗口（不拆对子/三张），找不到再退一步
  for (const strict of [true, false]) {
    for (;;) {
      const w = bestWindow(m, 5, 1, 3, 14, strict);
      if (!w) break;
      const cards = [];
      for (let r = w.low; r <= w.high; r++) cards.push(takeOne(m, r));
      const combo = { t: 'shunzi', high: w.high };
      push('shunzi', cards, comboText(combo, level));
      tips.push(`可出：${comboText(combo, level)}（${cardsName(cards, level)}）——一次走 5 张，手数直接少一手`);
    }
  }
  // 特殊 A2345 顺子（最小顺子）
  if ([14, 15, 3, 4, 5].every(r => nAt(m, r) === 1)) {
    const cards = [14, 15, 3, 4, 5].map(r => takeOne(m, r));
    push('shunzi', cards, '顺子 A-2-3-4-5');
    tips.push(`可出：顺子 A→5（${cardsName(cards, level)}）——最小顺子，先把最小的牌走掉`);
  }
  // 特殊 23456 顺子（v0.16 补：自然 2 是最小的点，2→3→4→5→6 相连）
  if ([15, 3, 4, 5, 6].every(r => nAt(m, r) >= 1)) {
    const cards = [15, 3, 4, 5, 6].map(r => takeOne(m, r));
    push('shunzi', cards, '顺子 2-3-4-5-6');
    tips.push(`可出：顺子 2→6（${cardsName(cards, level)}）——把最小的散牌一次带走`);
  }

  // ⑧ 三带对 / 三张
  for (const r of RBF) {
    while (nAt(m, r) >= 3) {
      const trio = takeN(m, r, 3);
      /* fix52-A（2026-11-29，用户截图"这里3留给333好像更合适"）：
       * 奉献对不能拆"三张"——手上有三个3时，把其中两张带给三张7，
       * 剩一张 3 变孤儿散牌；"三张7带对3 + 单3"与"三张7 + 三张3"手数
       * 一样，但后者两个三张都是整组（各自还能带对/凑钢板/凑炸），
       * 明显更好。→ 奉献对只在"整对"（该点正好 2 张）里挑；
       * 整对挑不出就三张单走，三张的一部分留在手上成 333。 */
      let paired = null, skippedTrioPair = null;
      for (const pr of RBF) {
        if (pr === r) continue;
        const n = nAt(m, pr);
        if (n === 2) { paired = takeN(m, pr, 2); break; }
        if (n >= 3 && skippedTrioPair == null) skippedTrioPair = pr;
      }
      if (paired) {
        const combo = { t: 'trio2', trio: r, pair: 0 };
        push('trio2', [...trio, ...paired], `三带对：${rn(r, level)}+${rn(rankOf(paired[0]), level)}`);
        tips.push(`可出：三带对 ${rn(r, level)} 带 ${rn(rankOf(paired[0]), level)}（${cardsName([...trio, ...paired], level)}）`);
      } else {
        push('triple', trio, `三个${rn(r, level)}`);
        if (skippedTrioPair != null) {
          tips.push(`可出：三个${rn(r, level)}——对${rn(skippedTrioPair, level)}是手上三个${rn(skippedTrioPair, level)}的一部分，拆两张去带就组不成 333 了；三张单独是一手，${rn(skippedTrioPair, level)} 留成整组`);
        }
      }
    }
  }

  // ⑨ 对子 / 散牌
  for (const r of RBF) while (nAt(m, r) >= 2) push('pair', takeN(m, r, 2), `对${rn(r, level)}`);
  const loose = [];
  for (const r of RBF) while (nAt(m, r) >= 1) loose.push(takeOne(m, r));
  // 散牌：每张各自成组——点一张单张只选它自己，绝不能把所有单张一起带出列
  for (const c of loose) push('single', [c], '散牌');
  // 零散的王：同种两张算"对王"，其余一张一张各自成组（绝不能把几张王捆成一列出）
  for (const list of [bj, sj]) {
    while (list.length >= 2) push('pair', [list.shift(), list.shift()], '对王');
    for (const c of list) push('single', [c], suitOf(c) === 5 ? '大王' : '小王');
  }
  // 逢人配：每张各自成组（两张红桃级牌凑不成一个牌型，不该点一张带两张）
  for (const c of wilds) push('wild', [c], '逢人配');

  // 提示排序：强的在前，散牌除外
  tips.sort((a, b) => rankOfTip(b) - rankOfTip(a));
  return { groups, tips: tips.slice(0, 6), wildUsed: wildUsedTotal };
}
function rankOfTip(t) {
  if (t.includes('四大天王')) return 9;
  if (t.includes('同花顺')) return 8;
  if (t.includes('炸')) return 7;
  if (t.includes('钢板')) return 5;
  if (t.includes('连对')) return 5;
  if (t.includes('顺子')) return 4;
  if (t.includes('三带对')) return 3;
  return 1;
}

/* ────────────────────────── 逢人配建议 ────────────────────────── */
/**
 * 针对每一张逢人配（红桃级牌），给出它现在最值得配什么。
 * @returns {Array<{kind:string, text:string, cards:number[]}>}
 */
export function wildSuggestions(hand, level) {
  const RBF = ranksBigFirst(level);   // 级牌感知的官方大→小序（2026-11-15）
  const wilds = hand.filter(c => isWildCard(c, level));
  if (!wilds.length) return [];
  const pool = hand.filter(c => !isWildCard(c, level));
  const m = cntMap(pool);
  const out = [];
  const wName = cardName(wilds[0], level);

  // ① 补同花顺：4 张同花连号缺 1（同花顺压得过 5 张炸，优先于补炸）
  for (let s = 0; s <= 3 && out.filter(x => x.kind === 'tonghua').length < 1; s++) {
    const suitCards = [...m.values()].flat().filter(c => suitOf(c) === s);
    if (suitCards.length < 4) continue;
    const sm = cntMap(suitCards);
    for (let high = 14; high >= 7; high--) {
      const low = high - 4, have = [], miss = [];
      for (let r = low; r <= high; r++) (nAt(sm, r) ? have.push(r) : miss.push(r));
      if (miss.length !== 1) continue;
      const picked = have.map(r => sm.get(r)[0]);
      out.push({
        kind: 'tonghua', cards: [...picked, wilds[0]],
        text: `${wName} 配 ${cardsName(picked, level)} → 同花顺（比 5 张炸还大）`,
      });
      break;
    }
  }

  // ② 补炸弹：手上正好 3 张同点
  for (const r of RBF) {
    if (nAt(m, r) === 3) out.push({
      kind: 'bomb', cards: [...m.get(r).slice(0, 3), wilds[0]],
      text: `${wName} 配三个${rn(r, level)} → 4 张炸（${cardsName([...m.get(r).slice(0, 3), wilds[0]], level)}）`,
    });
  }

  // ③ 补顺子：4 张连续点数
  for (let high = 14; high >= 7; high--) {
    const low = high - 4, have = [], miss = [];
    for (let r = low; r <= high; r++) (nAt(m, r) ? have.push(r) : miss.push(r));
    if (miss.length !== 1) continue;
    const picked = have.map(r => m.get(r)[0]);
    out.push({ kind: 'shunzi', cards: [...picked, wilds[0]], text: `${wName} 配 ${cardsName(picked, level)} → 顺子` });
    break;
  }

  // ④ 补连对：手上两连对，缺第三对
  for (let low = 3; low <= 12; low++) {
    const a = nAt(m, low) >= 2, b = nAt(m, low + 1) >= 2, c = nAt(m, low + 2) >= 2;
    if (a && b && !c && !nAt(m, low + 2)) {
      const picked = [...m.get(low).slice(0, 2), ...m.get(low + 1).slice(0, 2)];
      out.push({ kind: 'liandui', cards: [...picked, wilds[0]], text: `${wName} 配 ${cardsName(picked, level)} → 连对（6 张一起走）` });
      break;
    }
  }

  /* ⑤ 补钢板：钢板是相邻两门各 3 张（共 6 张），1 张逢人配只能补其中
   * 缺的 1 张（3+2+配）。旧版把"三门 3 张 + 邻门 0 张"当成能补钢板，
   * 只给出 4 张牌却写"6 张一起走"——是玩家点选后必被规则拒收的非法建议。
   * 牌序按 GANG_ORDER（含 AAA222 / 222333 两种含 2 的特例）。 */
  const GANG_ORDER = [14, 15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  for (let i = 0; i + 1 < GANG_ORDER.length; i++) {
    const a = GANG_ORDER[i], b = GANG_ORDER[i + 1];
    const full = nAt(m, a) === 3 && nAt(m, b) === 2 ? a
      : nAt(m, b) === 3 && nAt(m, a) === 2 ? b : null;
    if (full === null) continue;
    const part = full === a ? b : a;
    const picked = [...m.get(full).slice(0, 3), ...m.get(part).slice(0, 2), wilds[0]];
    out.push({
      kind: 'gangban', cards: picked,
      text: `${wName} 配 ${cardsName(picked.slice(0, 5), level)} → 钢板（6 张一起走）`,
    });
    break;
  }

  // ⑥ 什么都不成：建议留着当级牌单出或等后面变化
  if (!out.length) out.push({
    kind: 'hold', cards: [wilds[0]],
    text: `${wName} 现在没有特别好的配法，先留着——等拿到第 4 张同点牌再补炸，或补同花顺`,
  });
  return out.slice(0, 4);
}

/* ────────────────────────── 点牌带组 ────────────────────────── */
/**
 * 点一张牌要连带选中的整组（对子/三张/炸弹/顺子/连对/钢板/三带二/同花顺）。
 * 优先用当前理牌分组（用户眼前看到的那一组），否则用规则引擎枚举最有价值的组合。
 * @param {number[]} hand 手牌
 * @param {number} card 被点的那张
 * @param {number} level 级牌
 * @param {Array<{cards:number[]}>|null} groups 当前理牌分组（sortMode=struct 时传）
 */
export function groupAt(hand, card, level, groups = null) {
  if (groups) {
    const g = groups.find(g => g.cards.includes(card));
    // 散牌组（kind='single'）永远不整组带出：点一张就是一张
    if (g && g.kind !== 'single' && g.cards.length > 1) return [...g.cards];
  }
  const all = enumerateCombos(hand, null, level)
    .filter(c => c.cards.includes(card) && c.cards.length > 1);
  if (!all.length) return [card];
  // 牌型优先级按"点的那张牌自己的身份"来定：
  //  · 同点有 2 张 → 先给对子；有 3 张 → 先给三带二（有点可带）/ 三张
  //  · 单张 → 才去凑顺子/连对/钢板
  //  · 炸弹、同花顺、天王永远最优先（它们是硬牌，拆开就废了）
  const nSame = isJoker(card) ? 0
    : hand.filter(c => !isJoker(c) && !isWildCard(c, level) && rankOf(c) === rankOf(card)).length;
  const pri = (c) => {
    if (c.t === 'saturn') return 9;
    if (c.t === 'tonghua') return 8;
    if (c.t === 'bomb') return 7;
    if (c.t === 'trio2') return nSame >= 3 ? 6 : 3;
    if (c.t === 'triple') return nSame >= 3 ? 5 : 1;
    if (c.t === 'pair') return nSame === 2 ? 5 : 2;
    if (c.t === 'gangban' || c.t === 'liandui') return 4;
    if (c.t === 'shunzi') return 2;
    return 1;
  };
  all.sort((a, b) => pri(b) - pri(a)
    || b.cards.length - a.cards.length
    || ((b.rank ?? b.high ?? b.trio ?? 0) - (a.rank ?? a.high ?? a.trio ?? 0)));
  return [...all[0].cards];
}

/* ────────────────────────── 校验（测试用） ────────────────────────── */
/** 校验一组牌能否构成 kind 牌型（用规则引擎复算，防止理牌理出非法组合） */
export function groupIsLegal(cards, kind, level) {
  if (kind === 'single' || kind === 'joker' || kind === 'wild') return true;
  if (kind === 'pair') {
    if (cards.length !== 2) return false;
    const a = cards[0], b = cards[1];
    if (isJoker(a) || isJoker(b)) return suitOf(a) === suitOf(b) && isJoker(a) && isJoker(b);
    return rankOf(a) === rankOf(b);
  }
  if (kind === 'triple') return cards.length === 3 && !isJoker(cards[0]) && cards.every(c => rankOf(c) === rankOf(cards[0]));
  const all = enumerateCombos(cards, null, level);
  const map = { bomb: 'bomb', tonghua: 'tonghua', shunzi: 'shunzi', liandui: 'liandui', gangban: 'gangban', trio2: 'trio2', saturn: 'saturn' };
  const want = map[kind] || kind;
  /* 2026-11-14：顺子枚举会把手牌天然同花的 5 连张升级成同花顺（同花顺 ⊃ 顺子），
   * 所以查"是不是合法顺子"时同花顺也算通过。 */
  return all.some(c => (c.t === want || (want === 'shunzi' && c.t === 'tonghua')) && c.cards.length === cards.length);
}
