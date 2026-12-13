/**
 * guandan-core.js —— 掼蛋规则引擎（纯函数，零依赖）
 * ---------------------------------------------------------------
 * 设计要点：
 * 1. 牌用 id 表示（两副牌共 108 张）：
 *      id = deck*108 + suit*15 + (rank-3)
 *      rank = 3..15   (3..10, 11=J,12=Q,13=K,14=A,15=2 自然点数)
 *      suit = 0黑桃 1红桃 2方块 3梅花 4小王 5大王
 *      deck = Math.floor(id / 108)   0=第一副 1=第二副
 *    第一副：普通牌 0..57，小王 72，大王 87
 *    第二副：普通牌 108..165，小王 180，大王 195
 *    【关键】编码与解码必须同源：mkCard 是唯一编码入口，
 *    rankOf/suitOf/isJoker 全部由 id 反解，禁止再写死 108/110 等魔法数。
 * 2. 【关键】级牌绝不改写 rank。顺子/木板/钢板里级牌仍用自然点数，
 *    只有在"比较大小"时才通过 orderOf() 提到 A 之上。
 * 3. 逢人配（红桃级牌）用"骨架 + 需要几张癞子"的反向补全法，
 *    不做枚举替换，避免组合爆炸。
 * 4. 所有牌型统一用 Combo descriptor 表示，比较大小只有 canBeat 一个入口。
 * 5. 王不是点数牌：不进单/对/三/炸的点数组合（两张同种王才算一对，
 *    王与 2、王与癞子都不能混组——江苏省规则"逢人配不可配大、小王"）。
 */

export const SUIT = { SPADE: 0, HEART: 1, DIAMOND: 2, CLUB: 3, SMALL_JOKER: 4, BIG_JOKER: 5 };
export const RANK_NAME = { 3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A',15:'2' };
export const RANK_LOW = 3, RANK_HIGH = 15;

/** 级牌序列：打2 → 打3 → … → 打10 → 打J → 打Q → 打K → 打A（共 13 级）
 *  注意"2"的 rank 是 15（编码里没有 rank=2 的牌），必须走序列映射 */
export const LEVEL_SEQ = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
export const levelRank   = (idx) => LEVEL_SEQ[Math.max(0, Math.min(LEVEL_SEQ.length - 1, idx))];
export const levelIndexOf = (rank) => rank === 15 ? 0 : (rank - 3 + 1);   // rank 3..14 → 1..12
export const levelName   = (idx) => RANK_NAME[levelRank(idx)];

export const mkCard = (rank, suit, deck) => deck * 108 + suit * 15 + (rank - 3);
export const JOKER_ID = { 4: [72, 180], 5: [87, 195] };   // 小王×2 / 大王×2 的实际 id
export const deckOf   = (c) => Math.floor(c / 108);
export const suitOf   = (c) => Math.floor((c % 108) / 15);
export const rankOf   = (c) => (((c % 108) % 15) + 3);   // 先取副内偏移再解 rank，否则第二副牌整体错位
export const isJoker  = (c) => Math.floor((c % 108) / 15) >= 4;
export const cardKey  = (c) => String(c);

export function makeDeck() {
  const out = [];
  for (let d = 0; d < 2; d++) {
    for (let s = 0; s <= 3; s++) for (let r = RANK_LOW; r <= RANK_HIGH; r++) out.push(mkCard(r, s, d));
    out.push(mkCard(15, SUIT.SMALL_JOKER, d));
    out.push(mkCard(15, SUIT.BIG_JOKER,   d));
  }
  return out; // 108 张
}

/** 比较用的次序：2<3<...<A<级牌<小王<大王
 * 【2026-11-14 二次核对·回滚】上一版把自然 2 改成"比 A 大"是错的。
 * 腾讯 QQ 掼蛋官方规则原文："点数大小，从大到小依次为：大王、小王、主牌、
 * A、K、Q、J、10、9、8、7、6、5、4、3、2"——2 是全场最小的牌（掼蛋脱胎于
 * 升级，2 永远垫底）；维基/赛事规程同口径（"牌点由小到大排列为 2 至 10、
 * J、Q、K、A、级牌、小王、大王"）。唯一特殊的是级牌（不管它是几点）。 */
export function orderOfRank(rank, level) {
  if (rank === level) return 16;   // 级牌压 A（级牌特殊只看"是不是级牌"，不管点数是几）
  return rank === 15 ? 2 : rank;   // 3..14 原序；自然 2（rank 15）最小
}
export function orderOfCard(c, level) {
  const s = suitOf(c);
  if (s === SUIT.BIG_JOKER)   return 18;
  if (s === SUIT.SMALL_JOKER) return 17;
  return orderOfRank(rankOf(c), level);
}
export const isWildCard = (c, level) => suitOf(c) === SUIT.HEART && rankOf(c) === level;

// ---------------------------------------------------------------- Combo 定义
// { t:'single', rank }
// { t:'pair', rank }
// { t:'triple', rank }
// { t:'trio2', trio, pair }
// { t:'shunzi', high }      固定 5 张
// { t:'liandui', high, len } len>=3 组连对
// { t:'gangban', high }     固定 2 组钢板(6张)
// { t:'tonghua', high, suit } 同花顺 5 张
// { t:'bomb', len, rank }   len 4..10
// { t:'saturn' }            四大天王
// 每个 combo 实例还附带 { cards:[...] } 说明用了哪些实体牌

export const COMBO_LABEL = {
  single:'单张', pair:'对子', triple:'三张', trio2:'三带对', shunzi:'顺子',
  liandui:'钢板连对', gangban:'钢板', tonghua:'同花顺', bomb:'炸弹', saturn:'四大天王',
};

/** 普通牌型层级：用于炸弹压普通牌 */
function tierOf(c) {
  if (c.t === 'saturn')  return 5;
  if (c.t === 'bomb')    return c.len >= 6 ? 4 : c.len === 5 ? 2 : 1;
  if (c.t === 'tonghua') return 3;   // 同花顺：介于 5 炸与 6 炸之间
  return 0;
}

/**
 * a 能否压过 b（b 为 null 表示自由出牌）
 */
export function canBeat(a, b, level) {
  if (!b) return true;
  if (!a) return false;
  if (tierOf(a) !== tierOf(b)) return tierOf(a) > tierOf(b);
  /* fix79（2026-12-10）：普通牌型（tier=0）必须同型才能互压。旧版进入 switch 后
   * 只比 high/len，于是"顺子 10→A(high=14)"能把"三连对 456(high=6)"压掉，
   * 反向却因为 liandui 的 len 检查返回 false——同一对牌型两个方向结论矛盾。
   * canBeat 不只在出牌校验里用，unseenBeaterCount / AI 评估也用它算"外面能压几张"，
   * 这个不对称会把压制门数算错。唯一例外是三带二压纯三张（fix51-J，官方规则），
   * 由 case 'trio2' 单独放行；炸/同花顺/天王是跨型牌，tier 比较已处理。 */
  /* fix87（2026-12-13）：三张的真实牌型名是 'triple'（enumerateCombos/comboText
   * 全用这个）。旧代码例外只写 b.t === 'trio'——那是手搓测试对象的假名字，
   * 真实牌局里永远不匹配 → 三带二压三张这条官方规则从 fix51-J 起就从未生效。
   * 两种名字都放行：兼容历史手搓探针，真实牌型走 'triple'。 */
  if (tierOf(a) === 0 && a.t !== b.t && !(a.t === 'trio2' && (b.t === 'trio' || b.t === 'triple'))) return false;
  switch (a.t) {
    case 'saturn': return false;              // 同级天王不存在
    case 'bomb':
      if (a.len !== b.len) return a.len > b.len;
      return orderOfRank(a.rank, level) > orderOfRank(b.rank, level);
    case 'tonghua':
      return a.high > b.high;                  // 同花顺不比花色，只比点
    case 'trio2': {
      /* fix51-J（2026-11-28，用户截图"可以考虑出KKK啊"——三带二从未能压纯三张）：
       * 旧写法 orderOfRank(b.trio) 在桌面是纯三张（t==='trio'，无 .trio 字段）
       * 时拿到 undefined → NaN 比较 → false——三带二永远压不了三张，
       * "KKK带对3 跟三个10"这类整组跟法从枚举起就被过滤掉了。
       * 规则（官方掼蛋）：三带二可以压三张；纯三张压不了三带二。 */
      const bTrio = b.t === 'trio2' ? b.trio : b.rank;
      return orderOfRank(a.trio, level) > orderOfRank(bTrio, level);
    }
    case 'shunzi': case 'liandui': case 'gangban':
      // 连对/钢板必须连数相同才能互压（规则：牌型相同、总张数相同才可比大小）
      if ((a.t === 'liandui' || a.t === 'gangban') && a.len !== b.len) return false;
      return a.high > b.high;
    default:
      return orderOfRank(a.rank, level) > orderOfRank(b.rank, level);
  }
}

export function comboRankValue(c, level) {
  if (c.t === 'trio2') return orderOfRank(c.trio, level);
  if (c.t === 'saturn') return 999;
  /* fix85（2026-12-13）：四类顺牌（顺子/连对/钢板/同花顺）的级牌要"下放"——
   * 官方规则：级牌在顺牌中下放按原始点数——打8时 45678(high=8，级牌8当8用)
   * 仍小于 910JQK(high=13)，A 与 2 相连时 A 当 1。
   * canBeat 对这四类用裸 `a.high > b.high`，comboRankValue 若走 orderOfRank
   * 会把恰好等于级牌的 high 提到 16 档：打8 的 45678 虚高成 16，反压 10JQKA。
   * → 顺牌直接返回裸 high，与 canBeat 严格同口径（partner 记忆 / 刚够压罚分共用）。
   * 普通牌型（单/对/三/炸/三带二的三头）级牌不被下放，仍走 orderOfRank。 */
  if (c.t === 'shunzi' || c.t === 'liandui' || c.t === 'gangban' || c.t === 'tonghua')
    return c.high;
  return orderOfRank(c.high ?? c.rank ?? 0, level);
}

// ---------------------------------------------------------------- 牌型识别
function groupByRank(cards) {
  const m = new Map();
  for (const c of cards) { const r = rankOf(c); if (!m.has(r)) m.set(r, []); m.get(r).push(c); }
  return m;
}

/**
 * 核心：把所有牌（含癞子）拆成"某一牌型"的所有合法组合。
 * @param {number[]} cards 实体牌（已含癞子）
 * @param {number} level
 * @param {string|null} type 限定牌型；null = 全部
 * @returns {Array} Combo[]
 */
export function enumerateCombos(cards, type, level) {
  const wilds = cards.filter(c => isWildCard(c, level));
  const natural = cards.filter(c => !isWildCard(c, level) && !isJoker(c));   // 王不进点数组合
  const jokers = cards.filter(c => isJoker(c) && !isWildCard(c, level));
  const w = wilds.length;
  const out = [];
  const push = (c, used) => { out.push({ ...c, cards: used }); };
  const byRank = new Map();
  for (const c of natural) { const r = rankOf(c); if (!byRank.has(r)) byRank.set(r, []); byRank.get(r).push(c); }
  const take = (pool, r, n) => { const arr = pool.get(r) || []; const got = arr.splice(0, n); pool.set(r, arr); return got; };
  const W = (n) => wilds.slice(0, n);
  const want = (t) => !type || type === t;

  // 王：单出（小王17>级牌16，大王18>小王）；同种双王算对子（QQ官方规则）
  if (want('single')) {
    for (const j of jokers) push({ t: 'single', rank: suitOf(j) === 5 ? 18 : 17 }, [j]);
  }
  if (want('pair')) {
    const sm = jokers.filter(c => suitOf(c) === 4), bg = jokers.filter(c => suitOf(c) === 5);
    if (sm.length >= 2) push({ t: 'pair', rank: 17 }, sm.slice(0, 2));
    if (bg.length >= 2) push({ t: 'pair', rank: 18 }, bg.slice(0, 2));
  }

  // 单/对/三/炸：同一逻辑，k 张同点
  if (want('single') || want('pair') || want('triple') || want('bomb')) {
    for (let r = RANK_LOW; r <= RANK_HIGH; r++) {
      const have = (byRank.get(r) || []).length;
      const max = Math.min(have + w, 10);
      for (let k = 1; k <= max; k++) {
        if (k > have + w) break;
        /* 优先用纯天然牌（v0.16 修）：旧版 useN = max(0, k-w) 永远先掺癞子，
         * 手上有癞子时"三个A"根本不会被枚举（枚出来的是 2A+癞）——被
         * "逢人配不能当普通牌打掉"整组挡掉后，提示只剩王/炸弹（用户实例：
         * 桌上三个J、手握三个A，提示却说"只有炸弹压得住"）。
         * 癞子是配炸弹/同花顺的本钱，能用天然牌就不用癞子。 */
        const useN = Math.min(k, have);
        const useW = k - useN;
        /* 2026-11-15 修（用户实例：左手AI出癞子单张，牌面是级牌♥却被记成
         * "单张3"，对手的自然级牌再压上去——看起来像"级牌压级牌"）：
         * 逢人配（红桃级牌）单独出时它就是一张级牌（orderOfRank=16），
         * 不能自由声明成任意点数的小单牌。→ 癞子单出只允许 r === level；
         * 配对/三张/炸弹/顺子等组合中癞子仍可当任意牌补位（不受此限）。 */
        if (k === 1 && useN === 0 && r !== level) continue;
        const cs = [...(byRank.get(r) || []).slice(0, useN), ...W(useW)];
        if (k >= 4 && want('bomb')) push({ t:'bomb', len:k, rank:r }, cs);
        else if (k === 3 && want('triple')) push({ t:'triple', rank:r }, cs);
        else if (k === 2 && want('pair')) push({ t:'pair', rank:r }, cs);
        else if (k === 1 && want('single')) push({ t:'single', rank:r }, cs);
      }
    }
  }

  // 三带对（所带之"对"必须是两张同点：天然对 / 癞子补的对 / 两张同种王对）
  if (want('trio2')) {
    const sm2 = jokers.filter(c => suitOf(c) === 4).slice(0, 2);
    const bg2 = jokers.filter(c => suitOf(c) === 5).slice(0, 2);
    for (let t = RANK_LOW; t <= RANK_HIGH; t++) {
      const haveT = (byRank.get(t) || []).length;
      if (haveT + w < 3) continue;
      for (const useW3 of [0, 1, 2, 3]) {
        const useNT = 3 - useW3;
        if (useNT < 0 || useNT > haveT || useW3 > w) continue;
        const restW = w - useW3;
        for (let pr = RANK_LOW; pr <= RANK_HIGH; pr++) {
          if (pr === t) continue;
          const haveP = (byRank.get(pr) || []).length;
          for (const useW2 of [0, 1, 2]) {
            const useNP = 2 - useW2;
            if (useNP < 0 || useNP > haveP || useW2 > restW) continue;
            push({ t:'trio2', trio:t, pair:pr }, [
              ...(byRank.get(t) || []).slice(0, useNT), ...W(useW3),
              ...(byRank.get(pr) || []).slice(0, useNP), ...wilds.slice(useW3, useW3 + useW2),
            ]);
          }
        }
        /* 两张同种王是合法的"一对"（江苏省规则：对子=两张牌点相同的牌；小王/大王各两张），
         * 可以作三带二所带之对。王对不能与癞子混（癞子不可配王）。 */
        const wp = sm2.length >= 2 ? { pair: 17, cards: sm2 } : bg2.length >= 2 ? { pair: 18, cards: bg2 } : null;
        if (wp && t !== 17 && t !== 18) {
          push({ t:'trio2', trio:t, pair:wp.pair }, [
            ...(byRank.get(t) || []).slice(0, useNT), ...W(useW3), ...wp.cards,
          ]);
        }
      }
    }
  }

  // 顺子/同花顺：固定 5 张。普通 34567..10JQKA；特殊 A2345（A 与 2 相连时 A 算最小）。
  // 2 只参与 A2345；王不参与（QQ淮安官方规则）。
  /* 2026-11-14 修（用户实例：右手AI 打出 ♣9♣10♣J♣Q♣K 全梅花，牌面却写"顺子 9→K"）：
   * 普通顺子枚举按点数各抓一张，抓到的 5 张恰好同花时，这手其实是同花顺
   * （比 5 张炸还大）。按"顺子"计分/出牌会被对手一枚炸弹轻易压掉，牌力全浪费。
   * → 没掺癞子且天然同花：直接升级为同花顺（去重保证不与同花枚举重复）。 */
  const runCombos = (pool, totalWild, kind) => {
    const res = [];
    const mk = (high, used, need, extra) => {
      if (kind === 'shunzi' && need === 0 && used.length === 5
          && used.every(c => suitOf(c) === suitOf(used[0]))) {
        return { combo: { t:'tonghua', high, suit: suitOf(used[0]), ...(extra || {}) }, cards: [...used] };
      }
      return { combo: { t:kind, high, ...(extra || {}) }, cards: [...used, ...wilds.slice(0, need)] };
    };
    for (let high = 7; high <= 14; high++) {
      const ranks = [high-4, high-3, high-2, high-1, high];
      let need = 0; const used = [];
      for (const r of ranks) {
        const arr = pool.get(r);
        if (arr && arr.length) used.push(arr[0]); else need++;
      }
      if (need <= totalWild) res.push(mk(high, used, need));
    }
    // A2345：A14, 2, 3, 4, 5
    let need = 0; const used = [];
    for (const r of [14, 15, 3, 4, 5]) {
      const arr = pool.get(r);
      if (arr && arr.length) used.push(arr[0]); else need++;
    }
    if (need <= totalWild) res.push(mk(5, used, need, { lowAce:true }));
    /* 23456（v0.16 补）：自然 2 是最小的点，2→3→4→5→6 相连——
     * 腾讯官方规则顺子只禁王不禁级牌，"223344 不让出"就是漏了这一段。
     * 23456 的大小在 A2345（high=5）和 34567（high=7）之间。 */
    let need2 = 0; const used2 = [];
    for (const r of [15, 3, 4, 5, 6]) {
      const arr = pool.get(r);
      if (arr && arr.length) used2.push(arr[0]); else need2++;
    }
    if (need2 <= totalWild) res.push(mk(6, used2, need2));
    return res;
  };
  if (want('shunzi')) for (const x of runCombos(byRank, w, 'shunzi')) push(x.combo, x.cards);
  if (want('tonghua')) {
    for (let s = 0; s <= 3; s++) {
      const pool = new Map();
      for (const c of natural) if (suitOf(c) === s) { const r = rankOf(c); if (!pool.has(r)) pool.set(r, []); pool.get(r).push(c); }
      for (const x of runCombos(pool, w, 'tonghua')) push({ ...x.combo, suit:s }, x.cards);
    }
  }

  // 连对 / 钢板（不改写 byRank，避免浅拷贝 + splice 互相污染）
  // 规则：连对只限三连对（AA2233 最小 ~ QQKKAA 最大）；钢板限定两组三张（AAA222 ~ KKKAAA）。
  // 2 只参与 A 开头的特殊型；王不参与。
  const groups = (n, minLen, maxLen, kind) => {
    for (let len = minLen; len <= maxLen; len++) {
      for (let high = n - 1 + len; high <= 14; high++) {
        const low = high - len + 1; if (low < 3) continue;
        let need = 0; const used = [];
        for (let r = low; r <= high; r++) {
          const arr = byRank.get(r) || [];
          const k = Math.min(n, arr.length);
          for (let i = 0; i < k; i++) used.push(arr[i]);
          need += n - k;
        }
        if (need <= w) push({ t:kind, high, len }, [...used, ...W(need)]);
      }
    }
  };
  if (want('liandui')) {
    groups(2, 3, 3, 'liandui');
    // 特殊 AA2233：A14, 2, 3 各一对
    let need = 0; const used = [];
    for (const r of [14, 15, 3]) {
      const arr = (byRank.get(r) || []).slice(0, 2);
      used.push(...arr); need += 2 - arr.length;
    }
    if (need <= w) push({ t:'liandui', high:3, len:3, lowAce:true }, [...used, ...W(need)]);
    // 特殊 223344（v0.16 补）：2 在最低端，2→3→4 相连
    let need2 = 0; const used2 = [];
    for (const r of [15, 3, 4]) {
      const arr = (byRank.get(r) || []).slice(0, 2);
      used2.push(...arr); need2 += 2 - arr.length;
    }
    if (need2 <= w) push({ t:'liandui', high:4, len:3 }, [...used2, ...W(need2)]);
  }
  if (want('gangban')) {
    groups(3, 2, 2, 'gangban');
    // 特殊 AAA222：A14, 2 各三张
    let need = 0; const used = [];
    for (const r of [14, 15]) {
      const arr = (byRank.get(r) || []).slice(0, 3);
      used.push(...arr); need += 3 - arr.length;
    }
    if (need <= w) push({ t:'gangban', high:2, len:2, lowAce:true }, [...used, ...W(need)]);
    // 特殊 222333（v0.16 补）：2 在最低端
    let need2 = 0; const used2 = [];
    for (const r of [15, 3]) {
      const arr = (byRank.get(r) || []).slice(0, 3);
      used2.push(...arr); need2 += 3 - arr.length;
    }
    if (need2 <= w) push({ t:'gangban', high:3, len:2 }, [...used2, ...W(need2)]);
  }

  // 四大天王
  if (want('saturn')) {
    const sj = cards.filter(c => suitOf(c) === SUIT.SMALL_JOKER), bj = cards.filter(c => suitOf(c) === SUIT.BIG_JOKER);
    if (sj.length >= 2 && bj.length >= 2) push({ t:'saturn' }, [...sj.slice(0,2), ...bj.slice(0,2)]);
  }
  return dedupeCombos(out);
}

/** 去重：同型同点同花、同一组牌只留一个（2026-11-14 加：
 * 顺子枚举升级同花后，会与同花枚举产出同一手，不去重会重复计分）。 */
export function dedupeCombos(list) {
  const seen = new Set();
  const out = [];
  for (const c of list) {
    const k = `${c.t}|${c.rank ?? ''}|${c.len ?? ''}|${c.trio ?? ''}|${c.pair ?? ''}|${c.high ?? ''}|${c.lowAce ? 1 : 0}|${c.suit ?? ''}|${[...c.cards].sort((a, b) => a - b).join(',')}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/**
 * 生成某手牌的所有"合法出牌"
 * @param last 桌面上要压的牌（null = 自由出牌）
 */
export function legalPlays(hand, last, level) {
  if (!last) return enumerateCombos(hand, null, level);
  // 同型候选 + 上一层级候选（炸弹/同花顺/天王可跨型压普通牌型）
  const res = enumerateCombos(hand, last.t, level);
  /* fix51-J（2026-11-28）：三带二可以压三张（官方规则）——桌面是纯三张时
   * 也要枚举三带二候选（旧代码只枚举同型，KKK带对3 跟三个10 这类整组
   * 跟法从未进过候选池）。反向（三张压三带二）不合法，canBeat 已挡。 */
  /* fix87：真实三张牌型名是 'triple'，旧写 'trio' 从不匹配——三带二整组跟三张
   * 的候选从未进过合法跟牌池。两名兼容，真实牌局靠 'triple' 生效。 */
  if (last.t === 'trio' || last.t === 'triple') res.push(...enumerateCombos(hand, 'trio2', level));
  const lt = tierOf(last);
  if (lt < 3) res.push(...enumerateCombos(hand, 'tonghua', level));  // 同花顺压 4/5 炸以下
  if (lt < 4) res.push(...enumerateCombos(hand, 'bomb', level));     // 炸弹压一切普通牌型与同花顺
  if (lt < 5) res.push(...enumerateCombos(hand, 'saturn', level));   // 四大天王压一切
  // 2026-11-14：顺子枚举会升级出同花顺，与跨型的同花枚举可能重复——统一去重
  return dedupeCombos(res.filter(c => canBeat(c, last, level)));
}

/** 牌型展示名 */
export function comboText(c, level) {
  const rn = (r) => r === level ? '级牌' : r === 17 ? '小王' : r === 18 ? '大王' : RANK_NAME[r];
  switch (c.t) {
    case 'single': return rn(c.rank);
    case 'pair':   return `对${rn(c.rank)}`;
    case 'triple': return `三个${rn(c.rank)}`;
    case 'trio2':  return `三个${rn(c.trio)}带对${rn(c.pair)}`;
    case 'shunzi': return `顺子 ${c.lowAce ? 'A' : c.high === 6 ? rn(15) : rn(c.high-4)}→${rn(c.high)}`;
    case 'liandui':return c.lowAce ? `连对 A→3(3连)` : `连对 ${rn(c.high === 4 ? 15 : c.high-c.len+1)}→${rn(c.high)}(${c.len}连)`;
    case 'gangban':return c.lowAce ? `钢板 A-2` : `钢板 ${rn(c.high === 3 ? 15 : c.high-1)}-${rn(c.high)}`;
    case 'tonghua':return `同花顺→${rn(c.high)}`;
    case 'bomb':   return `${c.len}张炸·${rn(c.rank)}`;
    case 'saturn': return '四大天王';
    default: return c.t;
  }
}

/**
 * 贪心估算"手数"：把一手牌拆成最少几手出完（启发式，非精确）
 * 2026-11-11 重写：旧版只认炸弹/三张/对子，把顺子、连对、钢板、三带二全当散牌，
 * 12 张手牌的平均误差 2.6 手（AI 因此判断不出"这手出完手数降了没有"）。
 * 新版按"钢板 → 连对 → 顺子（含 A2345）→ 三带二 → 三张/对子/单张"贪心分解，
 * 同一批样本平均误差降到 1.0 手，耗时仍在微秒级。
 */
export function estimateHands(hand, level) {
  if (!hand || !hand.length) return 0;
  const cnt = new Array(16).fill(0);
  /* 花色表：同花顺是"一手 5 张"，不认它就会把一手好牌估成 5 张散牌。
   * 旧版只留点数计数，同花顺永远被算成顺子甚至散牌——手数虚高 1~2 手，
   * 于是"有同花顺的强牌"在牌力评估里被判成中牌（v0.14 修）。 */
  const suitCnt = [0, 1, 2, 3].map(() => new Array(16).fill(0));
  let wild = 0, sj = 0, bj = 0;
  for (const c of hand) {
    if (isWildCard(c, level)) { wild++; continue; }
    if (isJoker(c)) { if (suitOf(c) === 5) bj++; else sj++; continue; }
    cnt[rankOf(c)]++;
    const su = suitOf(c);
    if (su >= 0 && su <= 3) suitCnt[su][rankOf(c)]++;
  }
  let n = 0;
  // 王：四大天王一手、同种双王一手，其余各一手
  if (sj >= 2 && bj >= 2) { n++; sj = 0; bj = 0; }
  else if (sj >= 2) { n++; sj -= 2; }
  else if (bj >= 2) { n++; bj -= 2; }
  n += sj + bj;
  /* 炸弹与顺子争同一门牌：8888 + 7 9 10 J 若先把 8888 整炸拿走，
   * 剩四张散牌估成 5 手；精确解是 7-8-9-10-J 顺子 + 三个8，只有 2 手。
   * 所以某门第 4 张正卡在现成 5 连里时先不整炸，留给下面的 findRun 抽一张，
   * 剩下三张照样按三张记一手——仍是合法分解，不会把估算压到精确解以下。 */
  const runUsesRank = (r) => {
    const ok = (rs) => rs.includes(r) && rs.every(x => cnt[x] >= (x === r ? 4 : 1));
    for (let hi = 7; hi <= 14; hi++) if (ok([hi-4, hi-3, hi-2, hi-1, hi])) return true;
    return ok([15, 3, 4, 5, 6]) || ok([14, 15, 3, 4, 5]);
  };
  // 炸弹
  for (let r = RANK_LOW; r <= RANK_HIGH; r++) {
    while (cnt[r] >= 4 && !runUsesRank(r)) { cnt[r] -= 4; n++; }
  }

  /* fix76（2026-12-09，I4 随机基准抓到的低估）：2 的编码是 rank 15，但**牌序上
   * 它比 3 还小**——旧版拿数值 r、r+1、r+2 当"连续"，于是 K-A-2 被判成三连对、
   * 2-3 被判成钢板，一手 8 张（KK AA 22 J Q）被算成 3 手（精确 5 手）。
   * 现在按真实牌序窗口取相邻点数：2→3→4…→A（顺子另有 A2345/23456 两条专例）。 */
  const ORD_RANKS = [15, ...Array.from({ length: 12 }, (_, i) => 3 + i)];   // 15(即2),3,4,...,14
  // 钢板：连续两个点数各有三张
  const takeGangban = () => {
    /* 官方最小钢板 AAA222（A 作 1）：A=14、2=15 在牌序两端，线性窗口扫不到。
     * 枚举层有这条特例，手数估算漏掉就会把一手钢板算成两手（A-2 是合法一手）。 */
    if (cnt[14] >= 3 && cnt[15] >= 3) { cnt[14] -= 3; cnt[15] -= 3; n++; return true; }
    for (let i = 0; i + 1 < ORD_RANKS.length; i++) {
      const a = ORD_RANKS[i], b = ORD_RANKS[i + 1];
      if (cnt[a] >= 3 && cnt[b] >= 3) { cnt[a] -= 3; cnt[b] -= 3; n++; return true; }
    }
    return false;
  };
  // 连对：连续三个点数各有对子
  const takeLiandui = () => {
    /* 最小连对 AA2233（A 作 1）同样跨牌序两端；223344 已由下面的 ORD_RANKS 覆盖。 */
    if (cnt[14] >= 2 && cnt[15] >= 2 && cnt[3] >= 2) {
      cnt[14] -= 2; cnt[15] -= 2; cnt[3] -= 2; n++; return true;
    }
    for (let i = 0; i + 2 < ORD_RANKS.length; i++) {
      const a = ORD_RANKS[i], b = ORD_RANKS[i + 1], c = ORD_RANKS[i + 2];
      if (cnt[a] >= 2 && cnt[b] >= 2 && cnt[c] >= 2) {
        cnt[a] -= 2; cnt[b] -= 2; cnt[c] -= 2; n++; return true;
      }
    }
    return false;
  };
  // 顺子：5 连（优先用只有单张的点数，别拆对子/三张；癞子可补缺位）
  const findRun = () => {
    let best = null;
    const score5 = (rs) => {
      let miss = 0, score = 0;
      for (const r of rs) {
        if (cnt[r] > 0) score += cnt[r] === 1 ? 2 : 1;
        else { miss++; score += 1; }            // 缺位由癞子补，略降优先级
      }
      return miss <= wild ? score : -1;
    };
    for (let hi = RANK_LOW + 4; hi <= 14; hi++) {
      const rs = [hi - 4, hi - 3, hi - 2, hi - 1, hi];
      const score = score5(rs);
      if (score >= 0 && (!best || score > best.score)) best = { rs, score };
    }
    /* 特殊低端顺子（官方例子同款）：23456——2 是最小的牌，2→6 相连；
     * A2345——A 当 1。旧版漏了 23456，带 2 的手牌手数虚高 1 手。 */
    for (const rs of [[15, 3, 4, 5, 6], [14, 15, 3, 4, 5]]) {
      const score = score5(rs);
      if (score >= 0 && (!best || score > best.score)) best = { rs, score };
    }
    return best;
  };
  // 同花顺：同花色 5 连（一手 5 张，癞子可补缺位——红桃级牌就是现成的同花本钱）
  const takeTonghua = () => {
    for (let s = 0; s <= 3; s++) {
      const tryRun = (rs) => {
        let miss = 0;
        for (const r of rs) if (suitCnt[s][r] <= 0) miss++;
        if (miss > wild) return false;
        for (const r of rs) {
          if (suitCnt[s][r] > 0) { suitCnt[s][r]--; cnt[r]--; }
        }
        if (miss > 0) wild -= miss;
        n++; return true;
      };
      for (let hi = RANK_LOW + 4; hi <= 14; hi++) {
        if (tryRun([hi - 4, hi - 3, hi - 2, hi - 1, hi])) return true;
      }
      // 特殊低端同花顺：23456 / A2345（官方例子：最小的同花顺就是 A-2-3-4-5）
      if (tryRun([15, 3, 4, 5, 6])) return true;
      if (tryRun([14, 15, 3, 4, 5])) return true;
    }
    return false;
  };

  let changed = true;
  while (changed) {
    changed = false;
    if (takeGangban()) { changed = true; continue; }
    if (takeLiandui()) { changed = true; continue; }
    if (takeTonghua()) { changed = true; continue; }
    const run = findRun();
    if (run) {
      let miss = 0;
      for (const r of run.rs) {
        if (cnt[r] > 0) {
          cnt[r]--;
          if (suitCnt[0][r] + suitCnt[1][r] + suitCnt[2][r] + suitCnt[3][r] > 0) {
            for (let s = 0; s <= 3; s++) if (suitCnt[s][r] > 0) { suitCnt[s][r]--; break; }
          }
        } else miss++;                          // 缺位由癞子补
      }
      if (miss) wild -= miss;
      n++; changed = true; continue;
    }
  }
  // 三带二
  for (let t = RANK_LOW; t <= RANK_HIGH; t++) {
    if (cnt[t] < 3) continue;
    for (let p = RANK_LOW; p <= RANK_HIGH; p++) {
      if (p !== t && cnt[p] >= 2) { cnt[t] -= 3; cnt[p] -= 2; n++; break; }
    }
  }
  // 剩下的三张 / 对子 / 单张
  let singles = 0, absorbCap = 0;
  for (let r = RANK_LOW; r <= RANK_HIGH; r++) {
    while (cnt[r] >= 3) { cnt[r] -= 3; n++; absorbCap += 1; }   // 三张 + 1 癞子 = 炸，仍是 1 手
    while (cnt[r] >= 2) { cnt[r] -= 2; n++; absorbCap += 1; }   // 对子 + 1 癞子 = 三张，仍是 1 手
    if (cnt[r] > 0) singles++;
  }
  /* 癞子（逢人配）三种用法分开记账（2026-12-08 修）：手数账的基础函数，算错了
   * 上面所有"手数降没降 / 单牌变没变多"的账全跟着错。
   *   ① 补顺子/同花顺缺位——已在 findRun/takeTonghua 里按 miss 扣掉；
   *   ② 和单张配成对子——2 手变 1 手，每张省 1 手，上限是单张数；
   *   ③ 塞进现成的对子/三张——对→三、三→炸，手数不变，零成本吸收。
   * 旧版一律 `n -= Math.min(wild, n)`（默认每张癞子无条件省一手）：9 张带 2 张
   * 癞子的牌被算成 1 手（精确 3 手），"打完还能剩几手"因此系统性偏乐观。
   * 吸收容量只按对子/三张算（每组最多吃 1 张），顺子/连对/钢板吃不了癞子
   * ——按 2 张/组宽算会算出比精确解还少的手数（幻账）。 */
  const pairUp = Math.min(wild, singles);
  const absorb = Math.min(wild - pairUp, absorbCap + pairUp);
  n = n + singles + wild - pairUp - absorb;
  return Math.max(0, n);
}
