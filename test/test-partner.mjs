import assert from 'node:assert';
import { createMemory, readPartner, buildWindow, shouldYield, partnerFeelScore, explainPartnerMove } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';
import { mkCard, SUIT, legalPlays, comboText } from '../guandan-core.js';

const C = (r, s) => mkCard(r, s, 0);
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('  ✓', name); };

console.log('记忆体');
t('算出外面还剩几张 A', () => {
  const mem = createMemory(5, 0, [C(14, 0), C(14, 1)]);
  assert.equal(mem.leftOf(14), 6);
  mem.play({ seat: 1, cards: [C(14, 2)] });
  assert.equal(mem.leftOf(14), 5);
});
t('断门识别', () => {
  const mem = createMemory(5, 0, []);
  for (const c of [1, 2, 3, 4, 5, 6, 7, 8].flatMap(d => []).length ? [] : Array.from({ length: 8 }, (_, i) => C(3, i % 4))) mem.play({ seat: 1, cards: [c] });
  assert.ok(mem.isDeadRank(3));
  assert.ok(mem.deadRanks().includes(3));
});

console.log('搭档画像');
t('主动接牌多 → 主攻', () => {
  const mem = createMemory(5, 0, []); mem.countOf = () => 10;
  const log = { partnerPlays: () => [
    { combo: { t: 'pair', cards: [] }, voluntary: true },
    { combo: { t: 'pair', cards: [] }, voluntary: true },
    { combo: { t: 'shunzi', cards: [] }, voluntary: false },
  ] };
  const p = readPartner(mem, log, 2);
  assert.equal(p.role, 'lead');
  assert.equal(p.strongShape, 'pair');
});

console.log('构造可接窗口');
t('优先出搭档惯用的对子', () => {
  const level = 5, mySeat = 0;
  const hand = [C(7, 0), C(7, 1), C(9, 0), C(11, 0), C(12, 0)];
  const mem = createMemory(level, mySeat, hand);
  const partner = { seat: 2, role: 'lead', strongShape: 'pair', biggest: { t: 'pair', lenRank: 13, cards: [C(13, 0), C(13, 1)] }, biggestValue: 13, left: 8, aboutToWin: false, confidence: 'high' };
  const r = buildWindow(hand, partner, mem, null, hand);
  assert.ok(r, '应该找到窗口');
  assert.equal(r.play.t, 'pair');
  console.log('    推荐:', r.play.t, r.play.cards.length, '张 | 理由:', r.reason[0]);
});
t('搭档快走完时不递炸弹', () => {
  const level = 5;
  const hand = [C(7, 0), C(7, 1), C(7, 2), C(7, 3), C(9, 0)];
  const mem = createMemory(level, 0, hand);
  const partner = { seat: 2, role: 'lead', strongShape: 'bomb', biggest: null, biggestValue: -1, left: 2, aboutToWin: true, confidence: 'high' };
  const r = buildWindow(hand, partner, mem, null, hand);
  assert.ok(!r || r.play.t !== 'bomb');
});

console.log('让牌');
t('搭档领出小对4，我对6压过去 → 不让（2026-11-12：不能压对家太绝对）', () => {
  const level = 5;
  const myHand = [C(6, 0), C(6, 1)];
  const mem = createMemory(level, 0, myHand);
  const last = { t: 'pair', lenRank: 4, cards: [C(4, 0), C(4, 1)] };
  const mine = { t: 'pair', cards: [C(6, 0), C(6, 1)], breaks: null };
  const y = shouldYield({ myHand, myPlay: mine, partner: { seat: 2, finished: false, aboutToWin: false, role: 'lead' }, mem, lastCombo: last, seatOfLast: 2, partnerSeat: 2 });
  assert.ok(!y.yield, '对家出小牌，压过去自己也推进——不该强制让');
  console.log('    ', y.text || '（不让，正常评分）');
});
t('搭档领出，压他还要拆自己的结构 → 该让', () => {
  const level = 5;
  const myHand = [C(6, 0), C(6, 1), C(5, 0), C(7, 0), C(8, 0), C(9, 0)];
  const mem = createMemory(level, 0, myHand);
  const last = { t: 'pair', lenRank: 4, cards: [C(4, 0), C(4, 1)] };
  const mine = { t: 'pair', cards: [C(6, 0), C(6, 1)], breaks: '顺子 5-9' };
  const y = shouldYield({ myHand, myPlay: mine, partner: { seat: 2, finished: false, aboutToWin: false, role: 'lead' }, mem, lastCombo: last, seatOfLast: 2, partnerSeat: 2 });
  assert.ok(y.yield, '拆结构抢对家小牌不值');
  console.log('    ', y.text);
});

console.log('搭档体感分');
t('抢搭档头游 → 重扣', () => {
  const log = createMatchLog(0, 5);
  log.play({ seat: 2, cards: [C(9, 0)], combo: { t: 'single', cards: [C(9, 0)] }, voluntary: true });
  log.play({ seat: 0, cards: [C(13, 0)], combo: { t: 'single', cards: [C(13, 0)] }, flags: { stolePartnerWin: true } });
  log.setFinished([1, 0, 2, 3]);
  const mem = createMemory(5, 0, []);
  const s = partnerFeelScore(log, 0, 2, mem);
  assert.ok(s.deductions.some(d => d.text.includes('头游')));
  assert.ok(s.total < 60);
  console.log('    评级', s.grade, s.total, '|', s.headline);
});
t('让牌+递窗口 → 高分', () => {
  const log = createMatchLog(0, 5);
  log.play({ seat: 0, cards: [C(6, 0)], combo: { t: 'single', cards: [C(6, 0)] }, flags: { fedPartner: true, yielded: true } });
  log.play({ seat: 2, cards: [C(13, 0)], combo: { t: 'single', cards: [C(13, 0)] }, voluntary: true });
  log.play({ seat: 0, cards: [C(8, 0)], combo: { t: 'single', cards: [C(8, 0)] }, flags: { yielded: true } });
  log.play({ seat: 2, cards: [C(14, 0)], combo: { t: 'single', cards: [C(14, 0)] }, voluntary: true });
    log.setFinished([2, 1, 0, 3]);
  const s = partnerFeelScore(log, 0, 2, createMemory(5, 0, []));
  assert.ok(s.total >= 50 && s.stats.yieldCount === 2 && !s.deductions.some(d => d.text.includes('头游')), '实际 ' + s.total + JSON.stringify(s.deductions));
  console.log('    评级', s.grade, s.total, '|', s.headline, '| 高光:', s.highlights);
});

console.log('人话解释');
t('说出搭档和牌名，不说术语', () => {
  const mem = createMemory(5, 0, []);
  const e = explainPartnerMove({
    best: { play: { t: 'pair', cards: [C(7, 0), C(7, 1)] }, reason: ['出的是对子，搭档惯用这个型，他接得最顺'], cost: 0 },
    mine: { cards: [C(13, 0)], breaks: null, cost: 1 },
    partner: { seat: 2, left: 5 }, mem, myHand: [], lastCombo: { t: 'pair', lenRank: 4, cards: [C(4, 0), C(4, 1)] },
    seatOfLast: 2, mySeat: 0, level: 5,
  });
  console.log('    推荐:', e.bestText);
  console.log('    为什么:', e.why.join('；'));
  console.log('    你的那手:', e.mine.text);
  console.log('    一行:', e.oneliner);
  assert.ok(e.mine.text.includes('搭档'));
});

console.log(`\n${pass} 项全部通过`);
