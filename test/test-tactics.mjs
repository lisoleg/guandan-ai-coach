/**
 * test-tactics.mjs —— 战术库（coach/tactics.js）
 * 残局表 / 牌力判定 / 攻守角色 / 搭档硬牌
 */
import { handPower, OPP_TABLE, PARTNER_TABLE, endgameRule, endgameAdjust, decideRoles, isPartnerHardPlay, whyNotBeatPartner } from '../coach/tactics.js';
import { mkCard, rankOf, suitOf, makeDeck } from '../guandan-core.js';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { fail++; console.log('  ✗', name, '→', e.message); }
};
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg || ''} 期望 ${b} 实得 ${a}`); };

/* ── 手牌工具 ── */
const hand = (spec) => spec.map(([r, s, d]) => mkCard(r, s, d ?? 0));
// 强牌：2 炸 + 双王 + 级牌对 + A
const STRONG = hand([[5,0],[5,1],[5,2],[5,3], [10,0],[10,1],[10,2],[10,3],
  [15,4],[15,5],[14,0],[14,1],[14,2],[14,3], [12,0],[12,1], [7,0],[7,1], [4,0],[4,1],[6,0],[6,1],[8,0],[9,0],[3,0],[3,1],[13,0]]);
// 弱牌：全散小单
const WEAK = hand([[3,0],[4,1],[5,2],[6,3],[7,0],[8,1],[9,2],[10,3],[11,0],[12,1],[13,2],[14,3],[15,0],[4,0],[5,1],[6,2],[7,3],[8,0],[9,1],[10,2],[11,3],[12,0],[13,1],[3,2],[4,3],[5,3],[6,0]]);

console.log('== 战术库 ==');

t('残局表覆盖 1~10 张', () => {
  for (let n = 1; n <= 10; n++) {
    const r = endgameRule(n);
    if (!r || !Array.isArray(r.avoid) || !r.why) throw new Error(`缺 ${n}`);
  }
  if (endgameRule(11) || endgameRule(0)) throw new Error('范围外应返回 null');
});
t('对手剩 1 张：单张封杀', () => {
  const r = endgameAdjust({ t: 'single', cards: [] }, { oppLeft: 1 });
  if (!r.hard || r.delta > -50) throw new Error(JSON.stringify(r));
});
t('对手剩 1 张：对子不罚反加', () => {
  const r = endgameAdjust({ t: 'pair', cards: [] }, { oppLeft: 1 });
  if (r.hard || r.delta <= 0) throw new Error(JSON.stringify(r));
});
t('对手剩 2 张：对子封杀（大概率是一对）', () => {
  const r = endgameAdjust({ t: 'pair', cards: [] }, { oppLeft: 2 });
  if (!r.hard) throw new Error(JSON.stringify(r));
});
t('对手剩 2 张：单张推荐', () => {
  const r = endgameAdjust({ t: 'single', cards: [] }, { oppLeft: 2 });
  if (r.delta <= 0) throw new Error(JSON.stringify(r));
});
t('对手剩 5 张：出对子加成（逢五出双）', () => {
  const r = endgameAdjust({ t: 'pair', cards: [] }, { oppLeft: 5 });
  if (r.delta < 10) throw new Error(JSON.stringify(r));
});
t('对手剩 6 张：出对子要罚（逢六出三）', () => {
  const r = endgameAdjust({ t: 'pair', cards: [] }, { oppLeft: 6 });
  if (!r.hard && r.delta >= 0) throw new Error(JSON.stringify(r));
});
t('队友剩 1 张：出单张送他（队友剩牌表）', () => {
  const r = endgameAdjust({ t: 'single', cards: [] }, { oppLeft: 20, partnerLeft: 1 });
  if (!r.why.some(w => w.includes('对家只剩 1'))) throw new Error(JSON.stringify(r));
});
t('队友剩 2 张：领小单喂他（fix148 R1，PARTNER_TABLE[2] 同口径）', () => {
  const r = endgameAdjust({ t: 'single', cards: [] }, { oppLeft: 20, partnerLeft: 2 });
  if (!r.why.some(w => w.includes('对家只剩 2'))) throw new Error(JSON.stringify(r));
});
t('牌力：强牌 = lead', () => {
  const p = handPower(STRONG, 2);
  if (p.role !== 'lead') throw new Error(`role=${p.role} score=${p.score}`);
  if (p.bombs < 2) throw new Error(`bombs=${p.bombs}`);
});
t('牌力：散小牌 = support', () => {
  const p = handPower(WEAK, 2);
  if (p.role !== 'support') throw new Error(`role=${p.role} score=${p.score}`);
});
t('角色：强牌应主攻', () => {
  const r = decideRoles({ myPower: handPower(STRONG, 2), myLeft: 27, partnerLeft: 27 });
  if (r.mine !== 'lead') throw new Error(r.mine + ' ' + r.text);
});
t('角色：弱牌应助攻', () => {
  const r = decideRoles({ myPower: handPower(WEAK, 2), myLeft: 27, partnerLeft: 27 });
  if (r.mine !== 'support') throw new Error(r.mine + ' ' + r.text);
});
t('角色：对家只剩 2 张，再强也让位', () => {
  const r = decideRoles({ myPower: handPower(STRONG, 2), myLeft: 10, partnerLeft: 2 });
  if (r.mine !== 'support') throw new Error(r.mine);
});
t('角色：牌力接近、我牌更少 → 我打主', () => {
  const r = decideRoles({ myPower: { score: 50, hands: 10, bombs: 1 }, myLeft: 8, partnerLeft: 18 });
  if (r.mine !== 'lead') throw new Error(r.mine + ' ' + r.text);
});
t('角色：牌力接近、对家牌更少 → 他打主', () => {
  const r = decideRoles({ myPower: { score: 50, hands: 10, bombs: 1 }, myLeft: 18, partnerLeft: 8 });
  if (r.mine !== 'support') throw new Error(r.mine + ' ' + r.text);
});
t('搭档硬牌：炸弹/同花顺/天王不可压', () => {
  for (const c of [{ t: 'bomb', cards: [] }, { t: 'tonghua', cards: [] }, { t: 'saturn', cards: [] }]) {
    if (!isPartnerHardPlay(c, 2)) throw new Error(c.t);
  }
});
t('搭档硬牌：A/级牌/王单张不可压，自然2 是最小牌可压', () => {
  if (!isPartnerHardPlay({ t: 'single', rank: 14, cards: [] }, 2)) throw new Error('A');
  /* fix109：自然2(rank15)在比较序里最小，旧版当成硬牌导致 AI 永远不压对家的 2。 */
  if (isPartnerHardPlay({ t: 'single', rank: 15, cards: [] }, 2)) throw new Error('自然2 应该可压');
  if (!isPartnerHardPlay({ t: 'single', rank: 15, cards: [] }, 15)) throw new Error('打2 时它是级牌，不可压');
  if (!isPartnerHardPlay({ t: 'single', rank: 5, cards: [] }, 5)) throw new Error('级牌');
  if (!isPartnerHardPlay({ t: 'single', rank: 17, cards: [] }, 5)) throw new Error('小王');
  if (isPartnerHardPlay({ t: 'single', rank: 7, cards: [] }, 5)) throw new Error('7 应该可压');
});
t('搭档硬牌：K 以上对子不可压', () => {
  if (!isPartnerHardPlay({ t: 'pair', rank: 13, cards: [] }, 2)) throw new Error('KK');
  if (isPartnerHardPlay({ t: 'pair', rank: 8, cards: [] }, 2)) throw new Error('88 应该可压');
});
t('解释文案非空且非术语', () => {
  const w = whyNotBeatPartner({ t: 'bomb', cards: [] }, 2);
  if (!w || w.length < 8) throw new Error(w);
  if (/combo|rank|high/.test(w)) throw new Error('出现内部术语: ' + w);
});
t('牌力：手牌规模合理（27 张 → 3~16 手）', () => {
  const deck = makeDeck();
  for (let i = 0; i < 30; i++) {
    // 洗牌取一手
    for (let k = deck.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1));[deck[k], deck[j]] = [deck[j], deck[k]]; }
    const p = handPower(deck.slice(0, 27), 2);
    if (p.hands < 3 || p.hands > 17) throw new Error(`hands=${p.hands}`);
    if (p.score < 0 || p.score > 200) throw new Error(`score=${p.score}`);
  }
});

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
