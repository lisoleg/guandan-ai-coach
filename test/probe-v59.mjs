/* ══════════════════════════════════════════════════════════════════
 * probe-v59.mjs — fix59 探针（2026-12-01/02）
 * 用户 12 条截图反馈：拆炸长期账 / 对A可收小对 / 对手领炸不硬压 /
 * 拆6个2 vs 拆2222 / 同花顺计数0个炸弹 / 同花顺先观察 /
 * 中盘跑小牌 / 尾盘领大组 / 剩全单张领最大 / 10已组顺+连对不出对10
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText, rankOf, isJoker, suitOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { countBombs, handPower, tonghuaAssets } from '../coach/tactics.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => mkCard(r, s, d);
let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log(`✅ ${name}`); }
  catch (e) { fail++; console.log(`❌ ${name}\n   ${e.message}`); }
}
function advise1({ hand, lv, last = null, lastPlayer = null, counts, seen = [], partnerSeat = 2 }) {
  const mem = createMemory(lv, 0, hand);
  const log = createMatchLog(0, lv);
  return advise({ myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat,
    counts, totalLeft: 108, log, mem, seen, level: lv, passes: [] });
}
const combo = (r) => r.combo;

/* ── S1（img11）：9连红桃同花顺，story 不能再显示"0个炸弹" ── */
{
  const hand = [mk(5,1),mk(6,1),mk(7,1),mk(8,1),mk(9,1),mk(10,1),mk(11,1),mk(12,1),mk(13,1),mk(15,1),
    mk(10,0),mk(10,3),mk(11,0),mk(11,3),mk(12,0),mk(12,3),
    mk(3,0),mk(3,3),mk(4,0),mk(4,2),mk(5,0),mk(14,2)];
  const last = { t:'single', rank:14, cards:[mk(14,2,1)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[22,15,16,15], seen:[mk(14,2,1)] });
  const txt = (r.text||'') + (r.story||[]).join('');
  check('S1 同花顺是终结资产（不再说0个炸弹/自相矛盾）', () => {
    if (/0 个炸弹|0个炸弹/.test(txt)) throw new Error('还在说"0个炸弹"');
    if (!/同花顺/.test(txt)) throw new Error('没讲同花顺资产');
    if (r.combo && r.combo.t === 'single' && rankOf(r.combo.cards[0]) === 15)
      throw new Error('仍推拆结构的级牌单张');
    // bombLeft 计数口径单独用 S2 断言（脱离场景也能测）
  });
  check('S1b 中盘级牌拆成品顺 → 不要（不说"出级牌"却讲拆顺）', () => {
    const c = combo(r);
    if (c && r.text && /出级牌/.test(r.text) && /拆.*同花顺|同花顺里抽/.test((r.why||[]).join('') + r.text))
      throw new Error(`标题与拆顺账矛盾：${r.text}`);
    if (c && c.t === 'single' && rankOf(c.cards[0]) === 15) throw new Error('仍在推拆结构的级牌单张');
  });
}

/* ── S2（fix58-8 口径保护）：癞子补顺不算炸弹，countBombs=1 ── */
{
  const hand = [mk(4,0),mk(5,0),mk(6,0),mk(7,0),mk(15,1),
    mk(4,1),mk(5,1),mk(6,1),mk(7,1),mk(8,1),mk(11,1),mk(11,2),mk(11,3),mk(6,2),mk(6,3),mk(15,0),mk(12,0)];
  const p = handPower(hand, 15);
  check('S2 癞子补顺仍不算炸弹（fix58-8 口径未推翻）', () => {
    if (p.bombs !== 1) throw new Error(`bombs=${p.bombs}`);
  });
  check('S2b tonghuaAssets 默认口径含癞子补顺（story 可用）', () => {
    const t = tonghuaAssets(hand, 15);
    if (t.count < 2) throw new Error(`count=${t.count}，应含天然顺+癞子补顺`);
  });
}

/* ── S3（fix58-9 口径保护）：残局级牌单张刚够压=有打有收 ── */
{
  const hand = [mk(4,0),mk(5,0),mk(6,0),mk(7,0),mk(15,1),mk(11,1),mk(11,2),mk(11,3),mk(6,2),mk(6,3)];
  const last = { t:'single', rank:14, cards:[mk(14,0)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:1, counts:[10,12,10,13], seen:[mk(14,0)] });
  /* fix73（2026-12-08）：同 probe-v58 S6——这张级牌是同花顺的癞子，
   * 抽出来出单张就是拆同花顺（手数 2→5），"有打有收"在这里不成立。
   * 断言改成：不许拆同花顺；整组同花顺或不动结构的级牌单张都算对。 */
  check('S3 残局不拆同花顺（级牌单张必须不动结构）', () => {
    const c = combo(r);
    if (!c) throw new Error('推荐了不要');
    const d = __dbg.last?.usable?.[0];
    if (d?.split && d.split.kind === 'tonghua') throw new Error(`拆了同花顺：${comboText(c, 15)}（手数 ${d.after}）`);
    if (c.t === 'single' && (rankOf(c.cards[0]) !== 15 || isJoker(c.cards[0])))
      throw new Error(`推的不是级牌单张：${comboText(c, 15)}`);
    if (c.t !== 'single' && c.t !== 'tonghua') throw new Error(`第三种牌型：${comboText(c, 15)}`);
  });
}

/* ── S4（img1）：开局拆真炸凑三带二 → 不要 + 长期账话术 ── */
{
  const hand = [
    mk(12,1),mk(12,0),mk(12,3),mk(12,2),mk(3,0),mk(3,1),mk(3,2),mk(3,3),
    mk(6,0),mk(6,1),mk(7,0),mk(7,1),mk(8,0),mk(8,1),mk(9,0),mk(9,1),mk(9,2),mk(9,3),
    mk(14,0),mk(14,1),mk(4,0),mk(4,1),mk(13,0),mk(11,0),mk(8,2),mk(5,0),mk(17,5),mk(16,4)];
  const last = { t:'trio2', rank:10, trio:10, pair:8, cards:[mk(10,0),mk(10,1),mk(10,2),mk(8,0),mk(8,1)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[27,27,27,27] });
  check('S4 开局拆QQQQ凑三带二 → 不推该候选', () => {
    const c = combo(r);
    if (c && c.t === 'trio2' && rankOf(c.cards[0]) === 12) throw new Error('仍推拆QQQQ三带二');
  });
}

/* ── S5（img2/img6）：领小对有对A收 → recapturePair fact ── */
{
  /* fix96：原 ♠A 与 ♠5-K 组成同花顺被锁死，'对A能收'本就是假账——改用 ♣A 让对A真散着 */
  const hand = [mk(4,0),mk(4,1),mk(14,2),mk(14,1),mk(5,0),mk(6,0),mk(7,0),mk(8,0),
    mk(9,0),mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(3,0),mk(3,1),mk(5,1),mk(6,1),mk(7,1),mk(8,1)];
  const r = advise1({ hand, lv:15, counts:[18,18,18,18] });
  const txt = (r.text||'') + (r.story||[]).join('') + (r.why||[]).join('');
  check('S5 领小对有对A收 → recapturePair fact 入账', () => {
    const c = combo(r);
    if (!c || c.t !== 'pair') throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}`);
    // 对3/对4都是小对探路，只要手上有对A兜底就该记 recapturePair
    const all = __dbg.last?.scored || [];
    const target = all.find(x => x.p === c) || all.find(x => x.p.t === 'pair' && rankOf(x.p.cards[0]) <= 4);
    const facts = target?.facts || [];
    if (!facts.some(f => f.k === 'recapturePair')) throw new Error('领小对没记 recapturePair');
  });
}

/* ── S6（img10）：对手剩2张，全单张领最大 ── */
{
  const hand = [mk(8,0),mk(8,1),mk(9,0),mk(10,0),mk(11,0),mk(12,0),mk(13,0),mk(14,0)];
  const r = advise1({ hand, lv:15, counts:[8,2,8,8] });
  check('S6 对手剩2张时不领最小单（feedRisk 或领最大）', () => {
    const c = combo(r);
    if (!c || c.t !== 'single') return;  // 领对子/整组更好，允许
    const ord = orderOfRankSafe(rankOf(c.cards[0]), 15);
    const mx = Math.max(...hand.map(x => orderOfRankSafe(rankOf(x), 15)));
    if (ord < mx) {
      const facts = __dbg.last?.scored?.find(x => x.p === c)?.facts || [];
      if (!facts.some(f => f.k === 'feedRisk')) throw new Error('领小单却没标 feedRisk');
    }
  });
}

/* ── S7（img12 追加）：10 已组在同花顺+三连对，只剩单张10 → 不推对10 ── */
{
  const hand = [mk(9,1),mk(10,1),mk(11,1),mk(12,1),mk(13,1),      // 红桃同花顺 9-K
    mk(9,0),mk(9,2),mk(10,0),mk(10,2),mk(11,0),mk(11,2),         // 三连对 9-10-J
    mk(10,1,1),mk(4,0),mk(5,0),mk(6,0),mk(7,0),mk(3,3),mk(14,3)];
  const last = { t:'pair', rank:8, cards:[mk(8,1),mk(8,0)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:1, counts:[18,18,18,18], seen:[mk(8,1),mk(8,0)] });
  check('S7 10已组分属顺+连对 → 不推对10（拆结构重罚）', () => {
    const c = combo(r);
    if (c && c.t === 'pair' && rankOf(c.cards[0]) === 10)
      throw new Error(`推荐了拆结构的对10：${comboText(c,15)}`);
  });
  check('S7b 对10候选分数被压到极低（不会被推荐）', () => {
    const x = (__dbg.last?.scored||[]).find(x => x.p.t === 'pair' && rankOf(x.p.cards[0]) === 10);
    if (x && x.s > -200) throw new Error(`对10才 ${Math.round(x.s)} 分，重罚不足`);
  });
}

function orderOfRankSafe(r, lv) { return r === lv ? 16 : r === 15 ? 2 : r; }

console.log(`\nprobe-v59：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
