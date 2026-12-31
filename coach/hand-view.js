/**
 * coach/hand-view.js —— 手牌"一眼看懂"分组 + 牌面渲染
 * ---------------------------------------------------------------
 * 设计原则：
 * 1. 分组只是视觉辅助，不追求最优分组。追求最优会让每次出牌后牌都重排，反而更晕。
 * 2. 配牌（红桃级牌）单独一组放最右，因为它能当任何牌用。
 * 3. 纯 DOM，不引框架；card id 直接用 core 的数字 id。
 */
import { rankOf, suitOf, isJoker, isWildCard, RANK_NAME, orderOfRank } from '../guandan-core.js';
import { arrangeHand } from './arrange.js';

const SUIT_GLYPH = { 0: '♠', 1: '♥', 2: '♦', 3: '♣' };

export function isRedSuit(c) {
  const s = suitOf(c);
  return s === 1 || s === 2 || s === 5;
}

export function cardText(c, level) {
  if (suitOf(c) === 5) return '大王';
  if (suitOf(c) === 4) return '小王';
  if (rankOf(c) === level) return '级';
  return RANK_NAME[rankOf(c)] ?? String(rankOf(c));
}

export function cardGlyph(c) {
  const s = suitOf(c);
  if (s === 5) return '🃏';
  if (s === 4) return '🂠';
  return SUIT_GLYPH[s] ?? '';
}

/** 同点数里是否还有别的牌（判断"孤张"用） */
function sameRankCount(hand, c) {
  return hand.filter(x => !isJoker(x) && rankOf(x) === rankOf(c)).length;
}

/**
 * 主入口：返回 [{ kind, cards, hint }]
 * kind: bomb | run | triplet | pair | single | wild
 */
export function groupHand(hand, level) {
  const wilds = hand.filter(c => isWildCard(c, level));
  const pool = hand.filter(c => !isWildCard(c, level));
  const groups = [];

  // ① 炸弹：同点 ≥4 张（含王 4 张）
  const byRank = new Map();
  for (const c of pool) {
    const r = isJoker(c) ? (suitOf(c) === 5 ? 'B' : 'S') : rankOf(c);
    if (!byRank.has(r)) byRank.set(r, []);
    byRank.get(r).push(c);
  }
  for (const [r, list] of [...byRank].sort((a, b) => cmpRank(b[0], a[0], level))) {
    if (list.length >= 4) {
      groups.push({ kind: 'bomb', cards: list, hint: `${list.length}张炸` });
      byRank.delete(r);
    }
  }

  // ② 顺子：连续 ≥5，每个点数只抽一张（官方序找连号，2026-11-16：2-6 顺子也能看见）
  const rest = [...byRank.values()].flat();
  for (const run of findRuns(rest, level)) {
    const cards = run;
    for (const c of cards) {
      const list = byRank.get(rankOf(c));
      list.splice(list.indexOf(c), 1);
      if (!list.length) byRank.delete(rankOf(c));
    }
    groups.push({ kind: 'run', cards, hint: `${cards.length}张顺` });
  }

  // ③ 三张 / ④ 对子
  for (const t of ['triplet', 'pair']) {
    const need = t === 'triplet' ? 3 : 2;
    for (const [r, list] of [...byRank].sort((a, b) => cmpRank(b[0], a[0], level))) {
      if (list.length === need) {
        groups.push({ kind: t, cards: list, hint: t === 'triplet' ? '三张' : '对' });
        byRank.delete(r);
      }
    }
  }

  // ⑤ 散牌（级牌排第一，其余点数升序——2026-11-16 用户反馈"级牌应放单牌第一位"）
  const isLv = (c) => !isJoker(c) && rankOf(c) === level;
  const singles = [...byRank.values()].flat()
    .sort((a, b) => (isLv(b) - isLv(a)) || rankOf(a) - rankOf(b) || suitOf(a) - suitOf(b));
  if (singles.length) groups.push({ kind: 'single', cards: singles, hint: '散牌' });

  // ⑥ 配牌永远最右
  if (wilds.length) groups.push({ kind: 'wild', cards: wilds, hint: '配' });

  return groups;
}

function cmpRank(a, b, level) {
  /* 2026-11-16（用户反馈"单张级牌 9 放的位置还是不对"）：分组迭代序改为
   * 官方比较序——级牌最大（orderOfRank=16）、2 最小。旧版按裸 rankOf 排，
   * 打 9 时级牌 9 被排进 8 和 10 中间，对子/三张/散张全都不在头一列。 */
  const order = (r) => (r === 'B' ? 18 : r === 'S' ? 17 : orderOfRank(Number(r), level));
  return order(a) - order(b);
}

function findRuns(cards, level) {
  /* 2026-11-16 修（用户实例"提示出8而不是出6"）：旧版按 rankOf 数值排序找连号，
   * 而"2"的 rankOf 是 15，被排到 A 后面——groupHand 看不见 2-3-4-5-6 顺子，
   * 把两张 6 看成"对6"，出单6 就被误标"拆对子"，6 全程出不了手。
   * → 改按官方比较序（orderOfRank：2 最小）找连号，2-6 顺子与 arrange.js 同口径。 */
  const ord = (c) => (isJoker(c) ? 99 : orderOfRank(rankOf(c), level));
  /* 每个点数只取一张（同点数的第二张会误断连号段——♠6♦6 并存时把顺子截断） */
  const seenOrd = new Set();
  const sorted = cards.filter(c => !isJoker(c))
    .filter(c => { const o = ord(c); if (seenOrd.has(o)) return false; seenOrd.add(o); return true; })
    .sort((a, b) => ord(a) - ord(b));
  const runs = [];
  let seg = [];
  for (const c of sorted) {
    if (!seg.length || ord(c) === ord(seg[seg.length - 1]) + 1) seg.push(c);
    else { if (seg.length >= 5) runs.push(seg); seg = [c]; }
  }
  if (seg.length >= 5) runs.push(seg);
  return runs;
}

/**
 * 界面上的"手数"：分组数 + 散牌里孤张各自成手。
 * 只用于顶部展示，真实手数由 minHands 算（见 teach）。
 */
export function quickHandCount(hand, level) {
  const gs = groupHand(hand, level);
  let n = 0;
  for (const g of gs) {
    if (g.kind === 'single') {
      // 散牌里同点的算一手，孤张各算一手
      const ranks = new Set(g.cards.map(c => rankOf(c)));
      n += ranks.size;
    } else if (g.kind !== 'wild') n += 1;
  }
  // 配牌能帮散牌凑手，粗略抵消
  const wildN = gs.find(g => g.kind === 'wild')?.cards.length || 0;
  return Math.max(1, n - Math.min(wildN, Math.max(0, n - 1)));
}

/**
 * 散张同点替换（2026-11-16，用户原则："应该出的牌可以有其他组合"）：
 * 结构里的某张牌被这一手拿走，但手上还有一张散着的同点牌能补进结构——
 * 那结构没坏，不算拆（例：顺子 2-6 用了 ♠6，散着一张 ♦6，出 ♠6 出 ♦6 都不拆）。
 * @returns {number|null} 可替换的散张 id，没有则 null
 */
function looseSpareOf(hand, busyCards, cards, card, level, sameSuit = false) {
  return hand.find(c => !cards.includes(c) && !busyCards.has(c)
    && !isJoker(c) && !isWildCard(c, level) && rankOf(c) === rankOf(card)
    && (!sameSuit || suitOf(c) === suitOf(card))) ?? null;
}

/** 这一手拆了什么（人话）。没拆返回 null
 *  2026-11-17 改（用户反馈"没选Q的解释说'拆对Q'，其实 Q 在同花顺和顺子里"）：
 *  旧版用 groupHand（视觉分组，"不追求最优"）——两张 Q 会被顺子各抽一张后
 *  剩一张凑成"对Q"，跟一键理牌（arrangeHand，两张 Q 各归各的顺子）口径冲突，
 *  解释全错。现在与 structuralHit 同口径：arrangeHand + 散张同点补位 + 癞子补位。 */
const BROKE_LABEL = {
  tonghua: '同花顺', saturn: '四大天王', bomb: '炸弹', shunzi: '顺子',
  liandui: '三连对', gangban: '钢板', triple: '三张', pair: '对子', trio2: '三带二',
};
export function brokeWhat(hand, cards, level) {
  let groups;
  try { groups = arrangeHand(hand, level).groups; } catch { groups = groupHand(hand, level); }
  const busy = new Set();
  for (const g of groups) {
    if (g.kind !== 'single' && g.kind !== 'wild') for (const c of g.cards) busy.add(c);
  }
  const usedSpare = new Set();   // 已被前面组"借走"的替换散张，不能重复算
  for (const g of groups) {
    if (!BROKE_LABEL[g.kind]) continue;
    const used = g.cards.filter(c => cards.includes(c));
    if (!used.length || used.length >= g.cards.length) continue;   // 整组拿走不算拆
    /* 三带二部位口径（与 structuralHit 相同）：整对拿走（三张还在）不算拆 */
    if (g.kind === 'trio2') {
      const cnt = new Map();
      for (const c of g.cards) cnt.set(rankOf(c), (cnt.get(rankOf(c)) || 0) + 1);
      const usesTrio = used.some(c => (cnt.get(rankOf(c)) || 0) >= 3);
      const usesPair2 = used.some(c => (cnt.get(rankOf(c)) || 0) === 2);
      if (!usesTrio && usesPair2 && used.length >= 2) continue;
      /* fix136：三张整拿、另配一对（三带二换了带牌）不算拆——三张骨架完好，
       * 剩下那一对还是对子，带牌只是凑数（与 structuralHit 同口径）。 */
      const trioRank = [...cnt].find(([, n]) => n >= 3)?.[0];
      const trioUsed = trioRank != null ? used.filter(c => rankOf(c) === trioRank).length : 0;
      if (usesTrio && trioUsed === 3 && cards.length === 5) continue;
    }
    /* fix52-B2（与 structuralHit 同口径）：三张组的"整对拿走"不算拆 */
    if (g.kind === 'triple' && used.length === 2) continue;
    /* 散张同点替换（2026-11-18 fix27：癞子补位不算豁免——把逢人配填进被拆的
     * 结构会吃掉配炸弹/同花顺的本钱，算真拆，与 structuralHit 同口径） */
    const spares = [];
    let substitutable = true;
    for (const c of used) {
      const sp = looseSpareOf(hand, busy, [...cards, ...usedSpare, ...spares], c, level, g.kind === 'tonghua');
      if (sp) { spares.push(sp); continue; }
      substitutable = false; break;
    }
    if (substitutable) { for (const sp of spares) usedSpare.add(sp); continue; }
    return `${BROKE_LABEL[g.kind]}${cardText(g.cards[0], level)}`;
  }
  return null;
}

/**
 * 结构命中（与"一键理牌"同一套分组口径，2026-11-11 新增）：
 * 用 arrangeHand 的结构分组检查这一手有没有拆掉天然结构（同花顺/炸弹/连对/钢板/顺子/三张/对子）。
 * 部分使用一个结构 → 重罚；整组拿走 → whole=true（加分）。
 * 这是"提示和一键理牌对不上、拆同花顺"问题的根修：提示打分直接看理牌的组。
 * @returns {{ penalty:number, whole:boolean, text:string }}
 */
const STRUCT_PENALTY = {
  tonghua: [-130, '这手会把天然同花顺拆了——同花顺比 5 张炸还大，拆了就再也组不回来'],
  saturn: [-110, '这手把四大天王拆了——压一切的牌千万别拆'],
  bomb: [-110, '这手把炸弹拆了——炸弹拆开就再也组不回来'],
  shunzi: [-55, '这手把顺子拆了——顺子一次走 5 张，拆成单张要多走好几手'],
  gangban: [-50, '这手拆了钢板——钢板 6 张一次走，拆开要多走好几手'],
  liandui: [-50, '这手拆了三连对——连对 6 张一次走，拆开要多走好几手'],
  triple: [-35, '这手把三张拆了——三张还能带对或凑钢板'],
  pair: [-30, '这手把对子拆成单张走——对子一次能走两张'],
};
export function structuralHit(hand, cards, level, guard = null) {
  let groups;
  if (guard && guard.groups) groups = guard.groups;
  else { try { groups = arrangeHand(hand, level).groups; } catch { return { penalty: 0, whole: false, text: '' }; } }
  /* 散张同点替换池（2026-11-16）：结构被抽走的牌若有散着同点的补位，结构没坏不算拆。
   * busy = 所有非散张组的牌——注意 trio2 的成员也算占用（2026-11-16 修：
   * 否则三带二里另外两张同点牌会被误当"散张补位"，拆三带二零代价）。 */
  const busy = new Set();
  for (const g of groups) {
    if (g.kind !== 'single') for (const c of g.cards) busy.add(c);
  }
  const usedSpare = new Set();
  let penalty = 0;
  let touched = 0;
  let wholeAll = true;
  let hard = false;                                    // 碰到炸弹/同花顺/天王（硬牌）
  let kind = null; let group = null;                   // 2026-11-14：带回被碰到的结构与组牌，供解释"值不值得拆"
  let wildRefillHit = false;                           // 2026-11-18：这一拆要靠把游离癞子填进结构才"组得回来"
  let wildAssistHit = false;                           // fix36：碰到的结构本身是癞子凑的（抽走后癞子解放，可重组）
  let pairWhole = false;                               // fix52-B2：三张组"整对拿走"＝按整组级别对待
  const texts = [];
  for (const g of groups) {
    const used = g.cards.filter(c => cards.includes(c));
    if (!used.length) continue;
    /* 三带二（2026-11-16，用户反馈"7在三带二里却建议单出"）：整组拿走=现成整组；
     * 部分抽走按部位定罚——抽了"三"的骨架=拆三张（-35），把带的"对"拆成单张=拆对子（-30），
     * 整对拿走（三张还在）不算拆。散张同点替换池同样生效。 */
    let effKind = g.kind;
    if (g.kind === 'trio2') {
      if (used.length === g.cards.length) { touched++; continue; }   // 整组三带二
      const cnt = new Map();
      for (const c of g.cards) cnt.set(rankOf(c), (cnt.get(rankOf(c)) || 0) + 1);
      const usesTrio = used.some(c => (cnt.get(rankOf(c)) || 0) >= 3);
      const usesPair = used.some(c => (cnt.get(rankOf(c)) || 0) === 2);
      /* fix136：三张整拿、另配一对（换了带牌）＝整组拿走，不算拆三张——
       * 剩下的那一对仍是完整对子，带牌只是凑数（用户图4 三个10带对3 留对Q）。 */
      const trioRank = [...cnt].find(([, n]) => n >= 3)?.[0];
      const trioUsed = trioRank != null ? used.filter(c => rankOf(c) === trioRank).length : 0;
      if (usesTrio && trioUsed === 3 && cards.length === 5) { touched++; continue; }
      if (usesTrio) effKind = 'triple';
      else if (usesPair && used.length >= 2) effKind = null;         // 整对拿走
      else if (usesPair) effKind = 'pair';
      else effKind = null;
    }
    /* fix52-B2（2026-11-29，v47 回归）：三张组的"整对拿走"不算拆——跟牌用
     * 三个X里的整对当奉献是正经跟法（888带33 压三个7带对4），与三带二
     * "整对拿走（三张还在）不算拆"同口径；pairWhole 标记让 brain 层照给
     * 整组加成。领出拆三张探路走的是单张（used=1），不受此豁免。 */
    else if (g.kind === 'triple' && used.length === 2) {
      touched++;
      if (!kind) { kind = g.kind; group = [...g.cards]; }
      wholeAll = false;
      pairWhole = true;
      continue;
    }
    if (!STRUCT_PENALTY[effKind]) continue;
    touched++;
    if (!kind) { kind = g.kind; group = [...g.cards]; }
    if (used.length === g.cards.length) continue;      // 整组拿走，不算拆
    wholeAll = false;
    /* 散张同点替换（手上有散着的同点牌 → 结构原样补回来，不算拆）。
     * 2026-11-18（fix27，用户实测"对10 拆三10带对5，手数反而 11→12"）：
     * 删掉"游离癞子顶上"的豁免——把逢人配填进被拆的结构里，癞子就失去了
     * 配炸弹/同花顺的本钱（core 里写得明明白白："能用普通牌解决就不用癞子"），
     * 这是实打实的灵活性损失，而且手数下降是靠癞子重新组牌算出来的假象。
     * → 用癞子补位 = 真拆（wildRefill=true，brain 层不许再用"手数没变/下降"
     *   来给这一手减罚）。抽走癞子本身永远是真拆。 */
    const spares = [];
    let substitutable = true;
    let wildRefill = false;
    for (const c of used) {
      /* 同花顺的补位必须同花色（♦A 补不进 ♠ 同花顺）；其余结构同点即可 */
      const sp = looseSpareOf(hand, busy, [...cards, ...usedSpare, ...spares], c, level, g.kind === 'tonghua');
      if (sp) { spares.push(sp); continue; }
      if (!isWildCard(c, level)) wildRefill = true;    // 只剩癞子能顶 = 动了配牌本钱
      substitutable = false; break;
    }
    if (substitutable) { for (const sp of spares) usedSpare.add(sp); continue; }
    if (effKind === 'bomb' || effKind === 'tonghua' || effKind === 'saturn') hard = true;
    if (wildRefill) wildRefillHit = true;
    /* fix36（2026-11-22，用户"开局该领单6——小牌而且有王可以收"）：
     * 癞子凑的同花顺（组里有癞子）不是"永拆"——抽走一张普通牌后癞子解放出来，
     * 还能配炸弹/别的顺子，结构弹性与天然同花顺完全不同。降级为顺子档罚分，
     * 并打 wildAssist 标记（brain 层据此放行"开局领最小单张"）。 */
    const wildAssist = (effKind === 'tonghua' || effKind === 'bomb')
      && g.cards.some(c => isWildCard(c, level));
    if (effKind === 'bomb' && used.length >= 4) {       // 5张炸里出4张：轻罚（剩下的确实变散）
      penalty -= 20;
      texts.push(`炸弹里还留了 ${g.cards.length - used.length} 张同点的，走完剩下的成散张`);
      continue;
    }
    const [p, t] = STRUCT_PENALTY[effKind];
    penalty += wildAssist ? Math.floor(p / 2.5) : p;
    texts.push(wildAssist && effKind === 'tonghua'
      ? '这手把癞子凑的同花顺抽了一张——癞子解放出来还能配炸弹/别的顺子，不算永拆'
      : g.kind === 'trio2'
        ? '这手把三带二拆了——三张的骨架被抽走，三带二就组不回来了'
        : t);
    if (wildAssist) wildAssistHit = true;
  }
  if (!touched) return { penalty: 0, whole: false, hard: false, text: '', kind: null, group: null, wildRefill: false, wildAssist: false, pairWhole: false };
  return { penalty, whole: wholeAll && penalty === 0, hard, text: texts[0] || '', kind, group, wildRefill: wildRefillHit, wildAssist: wildAssistHit, pairWhole };
}

/**
 * 渲染手牌到容器。
 * @param el 容器
 * @param hand 手牌 id 数组
 * @param selected Set<id>
 * @param onToggle (id) => void
 * @param playableIds Set<id>|null  null=不限；否则不可出的牌灰显
 */
export function renderHand(el, hand, level, selected, onToggle, playableIds = null) {
  el.innerHTML = '';
  const groups = groupHand(hand, level);
  for (const g of groups) {
    const wrap = document.createElement('div');
    wrap.className = `hg hg-${g.kind}`;
    wrap.dataset.hint = g.hint;
    for (const c of g.cards) {
      const b = document.createElement('button');
      const dim = playableIds && !playableIds.has(c);
      b.className = [
        'card',
        isRedSuit(c) ? 'red' : '',
        rankOf(c) === level && !isJoker(c) ? 'lv' : '',
        selected.has(c) ? 'sel' : '',
        dim ? 'dim' : '',
      ].filter(Boolean).join(' ');
      b.innerHTML = `<i>${cardGlyph(c)}</i><b>${cardText(c, level)}</b>`;
      b.disabled = !!dim;
      b.title = dim ? '这张现在出不了' : '';
      b.addEventListener('click', () => onToggle(c));
      wrap.appendChild(b);
    }
    el.appendChild(wrap);
  }
  return groups;
}
