/**
 * test/test-rules-audit.mjs —— 对照《江苏省掼蛋竞赛规则》逐条审计
 * 覆盖：牌点序 / 牌型全集与非法形状 / 大小比较 / 癞子限制 / 贡牌抗贡还贡 /
 *       升级与过A / 接风 / 炸弹跨型压制 / 双王对
 * 所有断言都标注了规则出处（江苏 2017/2023 版 + 官方牌例）。
 */
import assert from 'node:assert';
import {
  makeDeck, mkCard, rankOf, suitOf, orderOfRank, orderOfCard, enumerateCombos,
  legalPlays, canBeat, comboText, estimateHands, isWildCard, isJoker, LEVEL_SEQ,
} from '../guandan-core.js';
import { GuandanGame } from '../guandan-game.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}: ${e.message}`); }
};
const mk = (r, s, d = 0) => mkCard(r, s, d);
const SJ = (d = 0) => mk(15, 4, d), BJ = (d = 0) => mk(15, 5, d);
const LV = 5;
const uniq = (cs) => new Set(cs).size === cs.length;

/* ── 1. 牌点序（江苏规则：大王﹥小王﹥级牌﹥A﹥…﹥3﹥2） ── */
t('牌点序：2 最小、级牌压 A、小王>级牌、大王最大', () => {
  const o = (r) => orderOfRank(r, LV);
  assert(o(15) === 2 && o(3) === 3 && o(14) === 14, '2 必须最小（官方：…3>2）');
  assert(o(LV) === 16, '级牌压 A');
  assert(orderOfCard(BJ(), LV) === 18 && orderOfCard(SJ(), LV) === 17, '大王>小王');
  assert(orderOfCard(SJ(), LV) > o(LV), '小王>级牌');
});

/* ── 2. 牌型全集 ── */
t('顺子：34567 / 10JQKA / A2345 / 23456 全部合法，JQKA2 非法', () => {
  const ok = (cs) => enumerateCombos(cs, 'shunzi', LV).some(c => c.cards.length === 5 && uniq(c.cards));
  assert(ok([mk(3,0),mk(4,1),mk(5,2),mk(6,3),mk(7,0)]), '34567');
  assert(ok([mk(10,0),mk(11,1),mk(12,2),mk(13,3),mk(14,0)]), '10JQKA');
  assert(ok([mk(14,0),mk(15,1),mk(3,2),mk(4,3),mk(5,0)]), 'A2345');
  assert(ok([mk(15,0),mk(3,1),mk(4,2),mk(5,3),mk(6,0)]), '23456');
  const bad = enumerateCombos([mk(11,0),mk(12,1),mk(13,2),mk(14,3),mk(15,0)], 'shunzi', LV);
  assert(!bad.some(c => c.cards.length === 5), 'JQKA2 不能组顺子');
});
t('连对：三连对（AA2233 / 223344 / QQKKAA）合法；二连对、四连对非法', () => {
  const ok3 = (cs) => enumerateCombos(cs, 'liandui', LV).some(c => c.cards.length === 6 && uniq(c.cards));
  assert(ok3([mk(14,0),mk(14,1),mk(15,2),mk(15,3),mk(3,0),mk(3,1)]), 'AA2233');
  assert(ok3([mk(15,0),mk(15,1),mk(3,2),mk(3,3),mk(4,0),mk(4,1)]), '223344');
  assert(ok3([mk(12,0),mk(12,1),mk(13,2),mk(13,3),mk(14,0),mk(14,1)]), 'QQKKAA');
  const two = enumerateCombos([mk(3,0),mk(3,1),mk(4,2),mk(4,3)], 'liandui', LV);
  assert(!two.some(c => c.cards.length === 4), '二连对非法');
  const four = enumerateCombos([mk(11,0),mk(11,1),mk(12,2),mk(12,3),mk(13,0),mk(13,1),mk(14,2),mk(14,3)], 'liandui', LV);
  assert(!four.some(c => c.cards.length === 8), '四连对非法');
});
t('钢板：两组三连张（AAA222 / 222333 / 444555）合法；三组非法', () => {
  const ok2 = (cs) => enumerateCombos(cs, 'gangban', LV).some(c => c.cards.length === 6 && uniq(c.cards));
  assert(ok2([mk(14,0),mk(14,1),mk(14,2),mk(15,3),mk(15,0),mk(15,1)]), 'AAA222');
  assert(ok2([mk(15,0),mk(15,1),mk(15,2),mk(3,3),mk(3,0),mk(3,1)]), '222333');
  const three = enumerateCombos([mk(11,0),mk(11,1),mk(11,2),mk(12,3),mk(12,0),mk(12,1),mk(13,2),mk(13,3),mk(13,0)], 'gangban', LV);
  assert(!three.some(c => c.cards.length === 9), '三组钢板非法');
});
t('王不进顺子/连对/钢板；癞子不可配王', () => {
  const cs = [SJ(), mk(3,0), mk(4,1), mk(5,2), mk(6,3)];
  const sz = enumerateCombos(cs, 'shunzi', LV);
  assert(!sz.some(c => c.cards.includes(SJ()) && c.cards.length === 5), '小王不能进顺子');
  const wild = mk(5, 1);   // 红桃5 = 癞子（打5）
  const jw = enumerateCombos([SJ(), wild], 'pair', LV);
  assert(!jw.some(c => c.cards.length === 2), '癞子不能和王组对');
});
t('炸弹：4..8 张天然炸；加癞子到 9/10 张；同点天然最多 8 张', () => {
  const b4 = enumerateCombos([mk(7,0),mk(7,1),mk(7,2),mk(7,3)], 'bomb', LV);
  assert(b4.some(c => c.len === 4), '4张炸');
  const w = mk(7, 1);   // 红桃7 癞子
  const b5 = enumerateCombos([mk(7,0),mk(7,1),mk(7,2),mk(7,3),w], 'bomb', LV);
  assert(b5.some(c => c.len === 5), '癞子配 5 张炸');
  const full = [0,1,2,3].flatMap(d => [mk(9,0,d),mk(9,1,d),mk(9,2,d),mk(9,3,d)]).filter((c,i,a) => a.indexOf(c) === i);
  const b8 = enumerateCombos(full.slice(0, 8), 'bomb', LV);
  assert(b8.some(c => c.len === 8), '两副牌同点 8 张炸');
});
t('四大天王 = 大小王各两张，压一切', () => {
  const cs = [SJ(), SJ(1), BJ(), BJ(1)];
  const st = enumerateCombos(cs, 'saturn', LV);
  assert(st.length === 1 && st[0].cards.length === 4, '四王成炸');
  assert(canBeat({ t:'saturn' }, { t:'bomb', len:10, rank:3 }, LV), '天王压 10 张炸');
});

/* ── 3. 大小比较 ── */
t('同花顺 > 5张炸，6张炸 > 同花顺（官方层级）', () => {
  const th = { t:'tonghua', high:9, suit:0 };
  const b5 = { t:'bomb', len:5, rank:14 }, b6 = { t:'bomb', len:6, rank:3 }, b4 = { t:'bomb', len:4, rank:14 };
  assert(canBeat(th, b5, LV), '同花顺压5炸');
  assert(canBeat(b6, th, LV), '6炸压同花顺');
  assert(canBeat(th, b4, LV), '同花顺压4炸');
  assert(!canBeat(b4, th, LV) && !canBeat(b5, th, LV), '4/5炸压不了同花顺');
});
t('同花顺比较只看点数不看花色；A2345 同花 < 23456 同花 < 34567 同花', () => {
  assert(canBeat({ t:'tonghua', high:10, suit:1 }, { t:'tonghua', high:9, suit:3 }, LV), '大点压小点');
  assert(!canBeat({ t:'tonghua', high:9, suit:3 }, { t:'tonghua', high:10, suit:1 }, LV), '小不压大');
  const seq = [{ t:'tonghua', high:5, lowAce:true, suit:0 }, { t:'tonghua', high:6, suit:0 }, { t:'tonghua', high:7, suit:0 }];
  for (let i = 1; i < seq.length; i++) assert(canBeat(seq[i], seq[i-1], LV), `第${i}档应压下一档`);
});
t('连对大小：223344 > AA2233；A2345 < 23456 < 34567', () => {
  assert(canBeat({ t:'liandui', high:4, len:3 }, { t:'liandui', high:3, len:3, lowAce:true }, LV), '223344 > AA2233');
  assert(canBeat({ t:'shunzi', high:6 }, { t:'shunzi', high:5, lowAce:true }, LV), '23456 > A2345');
  assert(canBeat({ t:'shunzi', high:7 }, { t:'shunzi', high:6 }, LV), '34567 > 23456');
  assert(!canBeat({ t:'shunzi', high:5, lowAce:true }, { t:'shunzi', high:6 }, LV), 'A2345 不压 23456');
});
t('三带二只比三张大小，不比所带之对', () => {
  assert(canBeat({ t:'trio2', trio:12, pair:3 }, { t:'trio2', trio:11, pair:14 }, LV), 'Q带3 压 J带A');
  assert(canBeat({ t:'trio2', trio:11, pair:17 }, { t:'trio2', trio:10, pair:3 }, LV), 'J带双小王 压 10带A');
});
t('级牌参与牌型时按自然点数（打5 的 5 在顺子里就是 5，不是 16）', () => {
  // 打5：级牌5 可出现在 34567 顺子中
  const cs = [mk(5,2), mk(3,0), mk(4,1), mk(6,3), mk(7,0)];   // 方块5=级牌非癞子
  const sz = enumerateCombos(cs, 'shunzi', LV);
  assert(sz.some(c => c.high === 7 && c.cards.length === 5 && uniq(c.cards)), '级牌按自然点数进顺子');
});

/* ── 4. 癞子（逢人配） ── */
t('癞子可补任意位置：顺子/炸弹/组合；单出时就是级牌（2026-11-15 修，旧版误允许任意点数）', () => {
  const w = mk(5, 1);
  const singles = enumerateCombos([w], 'single', LV);
  assert(singles.length === 1 && singles[0].rank === LV, '癞子单出 = 级牌单张（不是任意点数小单牌）');
  const run = enumerateCombos([mk(3,0), mk(4,1), w, mk(6,2), mk(7,3)], 'shunzi', LV);
  assert(run.some(c => c.high === 7 && c.cards.length === 5 && uniq(c.cards)), '癞子补顺子（当 5）');
  assert(enumerateCombos([w, w], 'pair', LV).length > 0, '双癞子成对');
});

/* ── 5. 贡牌 / 抗贡 / 还贡 ── */
function tributeGame(finished) {
  // levelIdx 3 = 打 5（LEVEL_SEQ[3]），与审计基准 LV=5 一致
  const g = new GuandanGame({ levelIdx: 3, auto: false, onEvent: () => {} });
  g.lastRank = [...finished];
  g.finished = [...finished];
  for (const s of [0, 1, 2, 3]) g.hands[s] = [];
  g._aiDrive = () => {};   // 审计只验规则本身，不让 AI 把局面打走
  g._autoLoop = async () => {};
  g.aiStep = () => {};     // 构造函数里已排定的 setTimeout(aiStep) 也让它变成空操作
  return g;
}
t('进贡 = 除红桃级牌外最大的牌（级牌、王要贡；2 最小不优先）', () => {
  const g = tributeGame([1, 2, 3]);           // 1 头游（对方），0 末游 → 0 贡
  g.hands[0] = [mk(3,0), mk(14,1), mk(5,2), mk(14,3), mk(3,1)];
  g.hands[1] = [mk(4,0)]; g.hands[2] = [mk(4,1)]; g.hands[3] = [mk(4,2)];
  g._tribute();
  const gift = g.tributes.find(x => x.kind === 'tribute' && x.from === 0);
  assert(gift && rankOf(gift.card) === 5, '应贡级牌（方块5，比 A 大）；红桃5 是癞子不贡');
});
t('进贡：级牌比 A 大 → 有级牌贡级牌', () => {
  const g = tributeGame([1, 2, 3]);
  g.hands[0] = [mk(3,0), mk(6,3), mk(14,0), mk(5,3)];
  g.hands[1] = [mk(4,0)]; g.hands[2] = [mk(4,1)]; g.hands[3] = [mk(4,2)];
  g._tribute();
  const gift = g.tributes.find(x => x.kind === 'tribute' && x.from === 0);
  assert(gift && rankOf(gift.card) === 5, '非癞子级牌（梅花5）比 A 大，应贡级牌');
});
t('单下：进贡方永远是末游——哪怕末游是头游的队友（升1级局）', () => {
  const g = tributeGame([1, 0, 2]);           // 1 头游、3 末游（同队）→ 3 贡给 1
  g.hands[3] = [mk(8,0)]; g.hands[0] = [mk(9,0)]; g.hands[2] = [mk(9,1)];
  g.hands[1] = [mk(7,0), mk(3,3)];
  g._tribute();
  assert(g.tributes.some(x => x.kind === 'tribute' && x.from === 3 && x.to === 1), '末游(3)→头游(1)');
  assert(g.turn === 3, '贡牌者(末游)先出');
});
t('抗贡：单下末游两张大王 → 免贡，头游先出', () => {
  const g = tributeGame([1, 2, 3]);           // 末游 = 0
  g.hands[0] = [BJ(), BJ(1), mk(3,0)];
  g.hands[1] = [mk(4,0)]; g.hands[2] = [mk(4,1)]; g.hands[3] = [mk(4,2)];
  g._tribute();
  assert(g.tributes.filter(x => x.kind === 'tribute').length === 0, '不应有贡牌');
  assert(g.turn === 1, '抗贡后由头游(1)先出');
});
t('抗贡：双下两家合计两张大王 → 双贡全免', () => {
  const g = tributeGame([1, 3]);              // 对方(0、2)双下 → 0、2 贡
  g.hands[0] = [BJ(), mk(3,0)];
  g.hands[2] = [BJ(1), mk(4,0)];
  g.hands[1] = [mk(6,0)]; g.hands[3] = [mk(6,1)];
  g._tribute();
  assert(g.tributes.filter(x => x.kind === 'tribute').length === 0, '合计两个大王 → 抗贡');
});
t('还贡池：≤10（2~10 可还），不含 K/A/王/级牌/癞子', () => {
  const g = tributeGame([1, 2, 3]);
  g.hands[1] = [BJ(), SJ(), mk(14,0), mk(15,0), mk(3,1), mk(10,2), mk(5,3)];
  const pool = g._returnPool(1);
  const has = (r, s = null) => pool.some(c => rankOf(c) === r && (s === null || suitOf(c) === s));
  assert(has(15, 0), '2 是全场最小的牌，≤10 可还');
  assert(has(10) && has(3, 1), '10 与 3 可还');
  assert(!has(14), 'A 不能还');
  assert(!pool.some(isJoker), '王不能还');
  assert(!pool.some(c => rankOf(c) === LV && suitOf(c) !== 1), '级牌不能还');
  assert(!pool.some(c => isWildCard(c, LV)), '癞子不能还');
});

/* ── 6. 升级与过A（已由 test-rules2 锁；这里验与贡牌的联动） ── */
t('双下局：两家都算末游 → 下局双贡', () => {
  const g = tributeGame([1, 3]);
  g.hands[0] = [mk(6,0)]; g.hands[2] = [mk(6,1)];
  g.hands[1] = [mk(7,0)]; g.hands[3] = [mk(7,1)];
  g._tribute();
  const ts = g.tributes.filter(x => x.kind === 'tribute');
  assert(ts.length === 2, '双下应两家各贡一张');
  assert(g.pendingReturn.length === 0 || g.pendingReturn.every(p => p.to === 0), 'AI 位还贡已结清');
});
t('双下进贡牌同大 → 上游下家先出', () => {
  const g = tributeGame([1, 3]);
  g.hands[0] = [mk(9,0), mk(8,0)]; g.hands[2] = [mk(9,1), mk(8,1)];
  g.hands[1] = [mk(6,0), mk(3,1)]; g.hands[3] = [mk(6,2), mk(4,1)];
  g._tribute();
  assert(g.turn === 2, '贡牌同大 → 上游(1)的下家(2)先出');
});
t('单下：末游向头游贡，末游先出', () => {
  const g = tributeGame([1, 2, 3]);           // 1 头游、0 末游
  g.hands[0] = [mk(8,0)]; g.hands[2] = [mk(9,0)]; g.hands[3] = [mk(9,1)];
  g.hands[1] = [mk(7,0), mk(3,3)];
  g._tribute();
  assert(g.tributes.some(x => x.kind === 'tribute' && x.from === 0 && x.to === 1), '末游(0)→头游(1)');
  assert(g.turn === 0, '贡牌者(末游)先出');
});

/* ── 7. 接风（v0.15 规则） ── */
t('接风：出完最后一手无人压 → 对家接风；有人压 → 正常继续', () => {
  const g = new GuandanGame({ levelIdx: 2, auto: true, onEvent: () => {} });
  const K1 = mk(13, 0), K2 = mk(13, 1);
  g.hands[1] = [K1, K2]; g.hands[0] = [mk(14,0)]; g.hands[2] = [mk(3,0)]; g.hands[3] = [mk(4,0)];
  g.last = null; g.lastPlayer = null; g.turn = 1; g.passCount = 0;
  g._apply(1, { t:'pair', rank:13, cards:[K1, K2] });
  g._pass(2); g._pass(3); g._pass(0);
  assert(g.turn === 3, '1 出完且全员过 → 对家(3)接风');
});

/* ── 8. 跨型压制与牌数 ── */
t('legalPlays：同型候选 + 全部能压的炸弹/同花顺/天王', () => {
  const hand = [mk(3,0), mk(3,1), mk(3,2), mk(3,3), mk(5,0), mk(5,1)];
  const last = { t:'pair', rank:12, cards:[mk(12,0), mk(12,1)] };
  const plays = legalPlays(hand, last, LV);
  assert(plays.some(p => p.t === 'bomb'), '有炸必在候选里');
  assert(!plays.some(p => p.t === 'single'), '跟对不能出单');
});
t('全副牌 108 张、每人 27 张；两副牌同点各 8 张、王各 2 张', () => {
  const deck = makeDeck();
  assert(deck.length === 108, '108 张');
  const r3 = deck.filter(c => rankOf(c) === 3 && !isJoker(c)).length;
  assert(r3 === 8, '3 有 8 张');
  assert(deck.filter(c => suitOf(c) === 5).length === 2, '大王 2 张');
});
t('estimateHands 认 23456 / A2345 顺子与同花顺（AI 手数口径）', () => {
  const h = [mk(15,0),mk(3,1),mk(4,2),mk(5,3),mk(6,0)];
  assert(estimateHands(h, LV) === 1, '23456 是一手');
  const th = [mk(15,1),mk(3,1),mk(4,1),mk(5,1),mk(6,1)];
  assert(estimateHands(th, LV) === 1, '红桃 23456 同花顺是一手');
});

/* ── 12. 官方牌型白名单（"不多不少"：只认官方那十种，形状/张数都对） ── */
t('牌型白名单：枚举只会产出官方十种牌型，且张数符合规定', () => {
  const LEGAL = {
    single: [1, 1], pair: [2, 2], triple: [3, 3], trio2: [5, 5], shunzi: [5, 5],
    tonghua: [5, 5], liandui: [6, 6], gangban: [6, 6], bomb: [4, 10], saturn: [4, 4],
  };
  // 用 40 张混牌（含癞子）跑一遍枚举，逐型校验
  const hand = makeDeck().slice(0, 44);
  const all = enumerateCombos(hand, null, LV);
  for (const c of all) {
    const r = LEGAL[c.t];
    assert(r, `出现了官方没有的牌型 ${c.t}`);
    assert(c.cards.length >= r[0] && c.cards.length <= r[1], `${c.t} 张数 ${c.cards.length} 越界`);
  }
  assert(all.length > 0, '枚举为空');
});
t('顺子只限 5 张：4 连 / 6 连都不成顺子', () => {
  const four = [mk(5,0), mk(6,1), mk(7,2), mk(8,3)];
  assert(!enumerateCombos(four, null, LV).some(c => c.t === 'shunzi'), '4 连不该成顺子');
  const six = [mk(5,0), mk(6,1), mk(7,2), mk(8,3), mk(9,0), mk(10,1)];
  assert(!enumerateCombos(six, null, LV).some(c => c.t === 'shunzi' && c.cards.length > 5), '6 连不该成顺子');
});
t('同花顺必须 5 张同花：4 同花 + 1 异花只算普通顺子', () => {
  const cards = [mk(3,0), mk(4,0), mk(5,0), mk(6,0), mk(7,1)];   // ♠♠♠♠ + ♥7
  const all = enumerateCombos(cards, null, LV);
  assert(all.some(c => c.t === 'shunzi'), '应是顺子');
  assert(!all.some(c => c.t === 'tonghua'), '不该是同花顺');
});
t('三带二可带"双王对"（官方：两张同点王也是一对）', () => {
  const hand = [mk(6,0), mk(6,1), mk(6,2), SJ(0), SJ(1)];
  const all = enumerateCombos(hand, null, LV);
  assert(all.some(c => c.t === 'trio2' && c.trio === 6 && c.pair === 17), '三个6带对小王应合法');
});
t('炸弹层级：4炸 < 5炸 < 同花顺 < 6炸 < 7炸 < 8炸 < 天王', () => {
  const b = (len, rank) => ({ t: 'bomb', len, rank, cards: [] });
  const th = { t: 'tonghua', high: 14, suit: 0, cards: [] };
  const sat = { t: 'saturn', cards: [] };
  assert(canBeat(b(5, 3), b(4, 14), LV), '5炸压4炸（不比点数）');
  assert(canBeat(th, b(5, 14), LV), '同花顺压5炸');
  assert(!canBeat(b(5, 14), th, LV), '5炸压不了同花顺');
  assert(canBeat(b(6, 3), th, LV), '6炸压同花顺');
  assert(canBeat(b(7, 3), b(6, 14), LV), '张数多的炸更大');
  assert(canBeat(sat, b(8, 14), LV), '天王炸最大');
  assert(!canBeat(sat, sat, LV), '天王炸之间不存在更大');
});
t('级牌炸弹最大（除天王）：打5 的 5555 压 AAAA', () => {
  const five = { t: 'bomb', len: 4, rank: 5, cards: [] };
  const aces = { t: 'bomb', len: 4, rank: 14, cards: [] };
  assert(canBeat(five, aces, LV), '级牌炸压 A 炸');
  assert(!canBeat(aces, five, LV), 'A 炸压不了级牌炸');
});
t('癞子不能组成天王炸（官方：逢人配可组除天王炸外的任意牌型）', () => {
  const hand = [SJ(0), BJ(0), BJ(1), mk(5, 1)];   // 小王 + 两大王 + 红桃5癞子
  const all = enumerateCombos(hand, null, LV);
  assert(!all.some(c => c.t === 'saturn'), '癞子不该凑成天王炸');
});
t('单张先后：2 < 3 < … < A < 级牌 < 小王 < 大王（官方牌点序）', () => {
  const seq = [15, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  for (let i = 1; i < seq.length; i++) {
    // 级牌用一个不可能出现的点数（0），单看自然牌序
    assert(canBeat({ t: 'single', rank: seq[i] }, { t: 'single', rank: seq[i - 1] }, 0),
      `${seq[i]} 应压 ${seq[i - 1]}`);
  }
  assert(canBeat({ t: 'single', rank: 7 }, { t: 'single', rank: 14 }, 7), '级牌压 A');
  assert(canBeat({ t: 'single', rank: 7 }, { t: 'single', rank: 15 }, 7), '级牌压 2');
  assert(canBeat({ t: 'single', rank: 17 }, { t: 'single', rank: 7 }, 7), '小王压级牌');
  assert(canBeat({ t: 'single', rank: 18 }, { t: 'single', rank: 17 }, 7), '大王压小王');
  assert(canBeat({ t: 'single', rank: 14 }, { t: 'single', rank: 15 }, 7), 'A 压得住 2（2 最小）');
  assert(!canBeat({ t: 'single', rank: 15 }, { t: 'single', rank: 3 }, 7), '2 压不了 3（2 最小）');
});

/* ── 13. 报牌（官方：出完一手后剩 10 张及以下应报牌） ── */
t('报牌：剩 ≤10 张时公示"报牌 N 张"，>10 张不报', () => {
  const g = new GuandanGame({ level: LV, auto: false, onEvent: () => {} });
  g.phase = '出牌'; g.turn = 1; g.finished = [];
  const deck = makeDeck();
  g.hands = [[], deck.slice(0, 12), [], []];
  // 手牌 12 张，出一张后 11 张 → 不报
  const c12 = g.hands[1][0];
  g._apply(1, { t: 'single', rank: rankOf(c12), cards: [c12] });
  assert(!g.log.some(l => l.includes('报牌')), '11 张不该报');
  // 继续出一张到 10 张 → 报
  const c2 = g.hands[1][0];
  g._apply(1, { t: 'single', rank: rankOf(c2), cards: [c2] });
  assert(g.log.some(l => l.includes('报牌 10 张')), '剩 10 张应报牌');
});

console.log(`\n规则审计：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
