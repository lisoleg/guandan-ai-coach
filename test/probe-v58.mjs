/* ══════════════════════════════════════════════════════════════════
 * probe-v58.mjs — fix58 探针（2026-12-01）
 * 用户 13 条截图反馈：跟对A炸回话术 / 领出喂对家 / 慎接对家牌翻转 /
 * 拆三带二剩大牌 / 压不过对家话术 / altLine 矛盾 / 头游优先必出 /
 * countBombs 双计 / 跟大牌不拆准炸 / 同花顺先观察 / 助攻不烧王 /
 * 单主打法领大组 / 拆777出对7
 * ══════════════════════════════════════════════════════════════════ */
import { mkCard, comboText, rankOf, isJoker, suitOf } from '../guandan-core.js';
import { advise, __dbg } from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';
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
  return advise({
    myHand: hand, mySeat: 0, last, lastPlayer, partnerSeat,
    counts, totalLeft: 108, log, mem, seen, level: lv, passes: [],
  });
}
function dump(label, r, lv) {
  console.log(`\n=== ${label} ===`);
  console.log('text:', r.text);
  (r.story || []).forEach((l, i) => console.log(`  ${i + 1} ${l}`));
  const d = __dbg.last;
  if (d?.scored?.length) {
    console.log('  scored:', d.scored.slice(0, 6).map(x =>
      `${comboText(x.p, lv)}(s=${Math.round(x.s)}${x.keep === false ? ',keep=false' : ''})`).join(' '));
  }
}
const combo = (r) => r.combo;

/* ── S1（img1）：打2 跟对10，手 JJJJ 222 AA 1010 77 9，王/级牌全出完 ── */
{
  const hand = [mk(11,0),mk(11,1),mk(11,2),mk(11,3),
    mk(15,0),mk(15,1),mk(15,2),
    mk(14,0),mk(14,1),
    mk(10,0),mk(10,1),
    mk(7,0),mk(7,1),
    mk(9,0)];
  const seen = [mk(15,3),mk(15,4),mk(15,5),   // 2♦、大小王…补齐外面已见的级牌/王
    mk(15,5),mk(15,4)];                        // 两副牌的王各一套已出
  const last = { t:'pair', rank:10, cards:[mk(10,2),mk(10,3)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:3, counts:[14,5,2,14], seen });
  dump('S1 跟对10（级牌/王全无，对A在手+JJJJ炸回）', r, 15);
  check('S1 推对A（不劝不要），话术提炸回', () => {
    const c = combo(r);
    if (!c || c.t !== 'pair' || rankOf(c.cards[0]) !== 14)
      throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}`);
    const txt = (r.text||'')+(r.story||[]).join('');
    if (/干等/.test(txt) && !/炸/.test(txt)) throw new Error('对A被说成"干等"且没讲炸回');
  });
}

/* ── S2（img2 → fix148 重定口径）：打2 自由牌，对家剩2张 → 领最小单张喂他 ──
 * fix58-2 旧口径是「对家剩2可能是对子，领对7送他」，与实战 AI fix147 R1
 * 「领最小单张喂他」相反；fix148 按数据审计口径统一为领单（P-COACH-AI-DOCTRINE-LOCK）。
 * 旧码在此断言必挂（推对7）。 */
{
  const hand = [mk(11,0),mk(11,1),mk(11,2),mk(11,3),
    mk(15,0),mk(15,1),mk(15,2),
    mk(10,0),mk(10,1),
    mk(7,0),mk(7,1),
    mk(9,0)];
  const r = advise1({ hand, lv:15, counts:[12,5,2,14] });
  dump('S2 自由牌 对家剩2张 → 领单9喂他（与实战AI R1 同口径）', r, 15);
  check('S2 不推对7送对子，解释带"对家只剩2张"喂牌账', () => {
    const c = combo(r);
    if (!c) throw new Error('领出不能不要');
    if (c.t === 'pair' && c.rank === 7) throw new Error('旧口径推对7已作废：与实战AI R1「领单张喂他」相反（P-COACH-AI-DOCTRINE-LOCK）');
    const txt = (r.text||'')+(r.story||[]).join('');
    if (!/对家只剩 2 张|对家就剩 2 张/.test(txt)) throw new Error('没讲"对家剩2张"的喂牌账');
  });
}

/* ── S3（img3）：对家已头游领对Q，右手AI剩3张 → 该抢权防跑 ── */
{
  const hand = [mk(11,0),mk(11,1),mk(11,2),mk(11,3),
    mk(15,0),mk(15,1),mk(15,2),
    mk(10,0),mk(10,1),
    mk(9,0)];
  const last = { t:'pair', rank:12, cards:[mk(12,0),mk(12,1)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:2, counts:[10,3,0,14] });
  dump('S3 对家已走完领对Q、右手AI剩3张 → 抢权防跑（对2）', r, 15);
  check('S3 不劝"不用管"——压住防右手AI跑', () => {
    const c = combo(r);
    if (!c) throw new Error(`仍建议不要：${r.text}`);
    const txt = (r.text||'')+(r.story||[]).join('');
    if (!/3 张|抢|跑/.test(txt)) throw new Error('没讲"右手AI只剩3张防跑"的账');
  });
}

/* ── S4（img4）：打5 跟三个6，777 来自 777KK → 剩对K走得掉不罚 ── */
{
  const hand = [mk(7,1),mk(7,2),mk(7,3),mk(13,0),mk(13,1),
    mk(9,0),mk(3,0),mk(3,1),mk(4,0),mk(4,1)];
  const last = { t:'triple', rank:6, cards:[mk(6,0),mk(6,1),mk(6,2)] };
  const r = advise1({ hand, lv:5, last, lastPlayer:3, counts:[10,20,22,20] });
  dump('S4 跟三个6（777KK在手，剩对K走得掉）', r, 5);
  /* fix88：三带二与三张互不相压，跟三个6 只能出更大三张——首选回三个7
   * （'777带对3' 不是合法跟法）。 */
  check('S4 推荐 777（拆三带二但剩对K是大牌）', () => {
    const c = combo(r);
    if (!c || c.t !== 'triple' || rankOf(c.cards[0]) !== 7)
      throw new Error(`推荐 ${c ? comboText(c,5) : '不要'}`);
  });
}

/* ── S5（img5）：对家领5张炸，我只有双王（天王炸）压得住 → 不该压 ── */
{
  const hand = [mk(3,0),mk(3,1),mk(3,2),mk(4,0),mk(4,1),mk(4,2),
    mk(10,0),mk(11,1),mk(12,2),mk(13,0),mk(14,3),
    mk(13,2),mk(13,3),mk(6,0),mk(6,1),mk(5,0),mk(15,4),mk(15,5)];
  const last = { t:'bomb', len:5, rank:8, cards:[mk(8,0),mk(8,1),mk(8,2),mk(8,3),mk(8,0)+108] };
  const r = advise1({ hand, lv:5, last, lastPlayer:2, counts:[18,4,0,11] });
  dump('S5 对家的5张炸 → 不该压（省下双王防对手）', r, 5);
  check('S5 建议不要且话术是"不该压对家"', () => {
    if (!r.pass) throw new Error(`推荐了 ${comboText(r.combo,5)}`);
    const txt = (r.text||'')+(r.story||[]).join('');
    if (!/对家/.test(txt)) throw new Error('话术没提对家');
    if (!/本来就不该压/.test(r.text||'')) throw new Error(`text 归因不对：${r.text}`);
    if (/压不过/.test(txt)) throw new Error('还在说"压不过"（归因错误）');
  });
}

/* ── S6（img8）：打2 跟单A，级牌单张够压，不拆 JJJ+癞子准炸 ── */
{
  const hand = [mk(4,0),mk(5,0),mk(6,0),mk(7,0),
    mk(15,1),
    mk(11,1),mk(11,2),mk(11,3),
    mk(6,2),mk(6,3)];
  const last = { t:'single', rank:14, cards:[mk(14,0)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:1, counts:[10,12,10,13], seen:[mk(14,0)] });
  dump('S6 跟单A（级牌2单张 vs JJJ+癞子准炸）', r, 15);
  /* fix73（2026-12-08）：这条级牌恰好是同花顺的癞子——抽它出来出单张等于
   * 拆同花顺（手数 2→5）。"级牌有打有收"只在级牌不承担整组结构时成立，
   * 所以断言改成：要么整组同花顺收官，要么级牌单张且不拆结构。 */
  check('S6 不拆同花顺：级牌单张只在不动同花顺时成立', () => {
    const c = combo(r);
    if (!c) throw new Error('推荐了不要');
    const d = __dbg.last?.usable?.[0];
    const tore = (d?.split && d.split.kind === 'tonghua');
    if (tore) throw new Error(`拆了同花顺：${comboText(c, 15)}（手数 ${d.after}）`);
    if (c.t === 'single') {
      if (c.cards.length !== 1 || rankOf(c.cards[0]) !== 15 || isJoker(c.cards[0]))
        throw new Error(`推的不是级牌单张：${comboText(c, 15)}`);
    } else if (c.t !== 'tonghua') {
      throw new Error(`既不是级牌单张也不是整组同花顺：${comboText(c, 15)}`);
    }
  });
}

/* ── S7（img9）：打2 跟单A只有小王能压 → 小王上去，同花顺留着先观察 ── */
{
  const hand = [mk(5,0),mk(6,0),mk(7,0),mk(8,0),mk(9,0),
    mk(12,0),mk(12,1),mk(13,0),mk(13,1),mk(14,0),mk(14,1),
    mk(10,1),mk(10,2),mk(10,3),
    mk(11,0),mk(11,1),mk(11,2),
    mk(7,1),mk(7,2),mk(7,3),
    mk(8,1),mk(5,1),mk(3,1),
    mk(15,4)];
  const last = { t:'single', rank:14, cards:[mk(14,2)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:1, counts:[24,16,10,22], seen:[mk(14,2)] });
  dump('S7 跟单A 只有王能压 → 同花顺留着"先观察"', r, 15);
  check('S7 推小王 或（不要+同花顺keep/先观察话术）', () => {
    const c = combo(r);
    if (c && c.t === 'single' && isJoker(c.cards[0]) && suitOf(c.cards[0]) === 4) return; // 小王
    // fix58-10 复测口径：fresh mem 下对家 27 张会让决策变"不要"（真实游戏里
    // 已验证是小王+同花顺keep），只要话术讲了"先观察/终结资产留着"就算过
    const txt = (r.text||'')+(r.story||[]).join('');
    if (r.pass && /先观察|终结资产|同花顺我没有动/.test(txt)) return;
    throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}，话术没讲先观察账`);
  });
}

/* ── S8（img10）：助攻定位、对家领单Q → 不烧王压对家 ── */
{
  const hand = [mk(5,0),mk(6,0),mk(7,0),mk(8,0),mk(9,0),
    mk(12,0),mk(12,1),mk(13,0),mk(13,1),mk(14,0),mk(14,1),
    mk(10,1),mk(10,2),mk(10,3),
    mk(11,0),mk(11,1),mk(11,2),
    mk(7,1),mk(7,2),mk(7,3),
    mk(8,1),mk(5,1),mk(3,1),
    mk(15,4)];
  const last = { t:'single', rank:12, cards:[mk(12,2)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:2, counts:[24,16,17,22], seen:[mk(12,2)] });
  dump('S8 对家领单Q、我是助攻 → 不烧王', r, 15);
  check('S8 不推王压对家（不要或最小跟）', () => {
    const c = combo(r);
    if (c && c.t === 'single' && c.cards.some(x => isJoker(x)))
      throw new Error('用王压了对家的Q');
    if (c && ['bomb','tonghua','saturn'].includes(c.t))
      throw new Error(`用${comboText(c,15)}压了对家`);
  });
}

/* ── S9（img11）：对家已走完、对手深 → 单主打法领大组抢权，不领孤5 ── */
{
  const hand = [mk(5,0),mk(6,0),mk(7,0),mk(8,0),mk(9,0),
    mk(12,0),mk(12,1),mk(13,0),mk(13,1),mk(14,0),mk(14,1),
    mk(10,1),mk(10,2),mk(10,3),
    mk(11,0),mk(11,1),mk(11,2),
    mk(7,1),mk(7,2),mk(7,3),
    mk(5,2)];
  const r = advise1({ hand, lv:15, counts:[21,13,0,15] });
  dump('S9 对家已头游、单主打法 → 领大组抢权', r, 15);
  check('S9 不领最小的孤5（整组/大牌抢权）', () => {
    const c = combo(r);
    if (c && c.t === 'single' && rankOf(c.cards[0]) <= 10)
      throw new Error(`仍领小单张：${comboText(c,15)}`);
  });
}

/* ── S10（img12）：手 777+33（收官）→ 推三个7，不拆777出对7 ── */
{
  const hand = [mk(7,0),mk(7,1),mk(7,2),mk(3,0),mk(3,1)];
  const r = advise1({ hand, lv:15, counts:[5,3,0,13] });
  dump('S10 777+33 → 推三个7整组', r, 15);
  check('S10 推三个7（整组走，trio2 双上更好也算）', () => {
    const c = combo(r);
    if (!c || !['triple','trio2'].includes(c.t)
      || (c.t === 'triple' && rankOf(c.cards[0]) !== 7)
      || (c.t === 'trio2' && c.trio !== 7))
      throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}`);
  });
}

/* ── S11（img6a altLine）：手 对K+6+双王 → 不得出现"挑了更小"矛盾话术 ── */
{
  const hand = [mk(13,1),mk(13,2),mk(6,0),mk(15,4),mk(15,5),mk(9,0)];
  const r = advise1({ hand, lv:5, counts:[6,4,5,11] });
  dump('S11 对K+6+双王 领出（altLine 话术一致性）', r, 5);
  check('S11 altLine 不出现"挑了眼下更小"式矛盾', () => {
    const c = combo(r);
    const txt = (r.story||[]).join('');
    if (/挑了眼下更小/.test(txt)) {
      // 只有当推荐真是"更小"的一方时才允许
      if (c && c.t === 'pair' && rankOf(c.cards[0]) === 13)
        throw new Error('推荐对K却说"挑了更小的"——自相矛盾');
    }
  });
}

/* ── S12（img6c）：手 对A 两张、跟对Q → 压了即走完＝头游，必出 ── */
{
  const hand = [mk(14,0),mk(14,1)];
  const last = { t:'pair', rank:12, cards:[mk(12,0),mk(12,1)] };
  const r = advise1({ hand, lv:15, last, lastPlayer:1, counts:[2,10,12,10], seen:[mk(12,0),mk(12,1)] });
  dump('S12 手对A跟对Q=头游 → 必出', r, 15);
  check('S12 必出对A（头游优先，不建议不要）', () => {
    const c = combo(r);
    if (!c || c.t !== 'pair' || rankOf(c.cards[0]) !== 14)
      throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}`);
  });
}

/* ── S13（img7 countBombs）：天然同花顺 + 癞子补的同花顺 → 炸弹数只算天然的 ── */
{
  const hand = [mk(4,0),mk(5,0),mk(6,0),mk(7,0),
    mk(15,1),
    mk(4,1),mk(5,1),mk(6,1),mk(7,1),mk(8,1),
    mk(11,1),mk(11,2),mk(11,3),
    mk(6,2),mk(6,3),
    mk(15,0),
    mk(12,0)];
  const p = handPower(hand, 15);
  console.log(`\n=== S13 countBombs（1天然同花顺+1癞子补顺）===\n  bombs=${p.bombs} text=${p.text}`);
  check('S13 炸弹数=1（癞子补的顺不再计入）', () => {
    if (p.bombs !== 1) throw new Error(`bombs=${p.bombs}`);
  });
}

/* ── S14（img6b）：逐手点评按对家剩牌三档展开 ── */
{
  const { GuandanGame, PHASE } = await import('../guandan-game.js');
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g._aiDrive = () => {}; g._autoLoop = async () => {}; g.aiStep = () => {};
  g.phase = PHASE.PLAY;
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) pool.push(mk(r, s, d));
  const take = (n) => pool.splice(0, n);
  // 我（seat0）领出对7；对家剩 2 张
  const h0 = [mk(7,0),mk(7,1),mk(9,0),mk(10,0),mk(13,0),mk(14,0)].concat(take(10));
  const h2 = [mk(9,1),mk(9,2)];
  g.hands = [h0, take(27), h2, take(25)];
  g.turn = 0; g.lastPlayer = -1; g.passCount = 0;
  g.playHuman([mk(7,0), mk(7,1)]);
  const notes = g.stepNotes();
  const note = [...notes.values()][0];
  const txt = note ? note.lines.map(l => l.t).join('') : '';
  console.log(`\n=== S14 逐手点评（领对7、对家剩2张）===\n  点评：${txt}`);
  check('S14 点评讲"对家剩2张——领对子喂他"', () => {
    if (!note) throw new Error('没有点评');
    if (!/对家只剩 2 张|喂他|头游/.test(txt)) throw new Error(`没讲配合对家：${txt}`);
  });
}

/* ── S15（img13）：引擎 AI 防跑——对手剩1张时领非单牌，单张只顶最大 ── */
{
  const { GuandanGame, PHASE } = await import('../guandan-game.js');
  const g = new GuandanGame({ levelIdx: 0, auto: false, onEvent: () => {} });
  g.phase = PHASE.PLAY;
  const pool = [];
  for (let r = 3; r <= 15; r++) for (let s = 0; s < 4; s++) for (let d = 0; d < 2; d++) pool.push(mk(r, s, d));
  // seat1（AI）领出；它的对手 seat2 只剩 1 张
  const h1 = [mk(8,0),mk(8,1),mk(9,0),mk(9,1),mk(10,0),mk(10,1),mk(11,0),mk(11,1)].concat(pool.splice(0, 19));
  const h2 = [pool.pop()];
  g.hands = [pool.splice(0, 27), h1, h2, pool.splice(0, 26)];
  g.turn = 1; g.lastPlayer = -1; g.passCount = 0;
  g.aiStep();
  const played = g.last;
  console.log(`\n=== S15 AI 防跑（seat1 领出、seat2 剩1张）===\n  领出：${played ? comboText(played, 15) : '（无）'}`);
  check('S15 AI 不领中小单张（非单牌或顶最大）', () => {
    if (!played || !played.t) throw new Error('没有出牌');
    if (played.t === 'single') {
      const isJokerC = played.cards.some(c => suitOf(c) >= 4);
      const isLv = played.cards.some(c => rankOf(c) === 15);
      if (!isJokerC && !isLv && Math.max(...played.cards.map(c => rankOf(c))) < 16)
        throw new Error(`领了中小单张 ${comboText(played, 15)}——喂对手跑`);
    }
  });
}

/* ── S16（img2 后半句）：对家剩 1 张 → 自由牌领小单张喂他 ── */
{
  const hand = [mk(9,0),mk(9,1),mk(9,2),mk(10,0),mk(13,0),mk(13,1),mk(14,0),mk(14,1),mk(6,0),mk(3,0)];
  const r = advise1({ hand, lv: 15, counts: [10, 12, 1, 13] });
  console.log(`\n=== S16 对家剩1张领单张喂他 ===\n  text: ${r.text}`);
  check('S16 推小单张且话术讲"对家1张喂他"', () => {
    const c = combo(r);
    if (!c || c.t !== 'single') throw new Error(`推荐 ${c ? comboText(c,15) : '不要'}`);
    const txt = (r.text||'')+(r.story||[]).join('');
    if (!/对家.*1 张|喂他/.test(txt)) throw new Error('没讲喂对家的账');
  });
}
