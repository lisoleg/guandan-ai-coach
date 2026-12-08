import assert from 'node:assert';
import { shouldYield, judgeYieldResult, ROLE } from '../js/yield.js';
import { ScoreTracker, gradeOf, W } from '../js/partner-score.js';
import { createMatchLog } from '../js/match-log.js';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ✓', name); } catch (e) { fail++; console.log('  ✗', name, e.message); } };

console.log('让牌判定');
const base = { handNo: 5, partnerSeat: 2, partnerLeft: 10, partnerRole: ROLE.SUPPORT, oppMin: 8, myRest: 5, myPlay: { breaks: null }, myHandCount: 4 };

t('不是搭档的牌 → 不让', () => {
  const r = shouldYield({ ...base, table: { owner: 1 } });
  assert.equal(r.shouldYield, false);
  assert.match(r.why, /不是搭档/);
});
t('桌上没牌 → 不让', () => assert.equal(shouldYield({ ...base, table: null }).shouldYield, false));
t('对手只剩1张 → 必须压', () => {
  const r = shouldYield({ ...base, table: { owner: 2 }, oppMin: 1 });
  assert.equal(r.shouldYield, false); assert.equal(r.level, 'must');
});
t('压搭档要拆对子 → 硬让', () => {
  const r = shouldYield({ ...base, table: { owner: 2 }, myPlay: { breaks: '对子K' } });
  assert.equal(r.shouldYield, true); assert.equal(r.level, 'hard');
  assert.match(r.why, /对子K/);
});
t('搭档是主攻 → 让', () => assert.equal(shouldYield({ ...base, table: { owner: 2 }, partnerRole: ROLE.LEAD }).shouldYield, true));
t('搭档剩2张 → 让', () => assert.equal(shouldYield({ ...base, table: { owner: 2 }, partnerLeft: 2 }).shouldYield, true));

console.log('判定结果');
t('该让却压了 → 扣分 + 人话', () => {
  const r = judgeYieldResult({ ...base, table: { owner: 2 }, partnerLeft: 2 }, 'play');
  assert.equal(r.ok, false); assert.equal(r.weight, -18);
  assert.match(r.plain, /第5手/); assert.match(r.plain, /只剩2张/);
});
t('该让也让了 → 加分', () => {
  const r = judgeYieldResult({ ...base, table: { owner: 2 }, partnerLeft: 2 }, 'pass');
  assert.equal(r.ok, true); assert.equal(r.weight, 8);
});
t('对手快走完却过了 → 该压没压', () => {
  const r = judgeYieldResult({ ...base, table: { owner: 2 }, oppMin: 1 }, 'pass');
  assert.equal(r.ok, false); assert.equal(r.weight, -10);
});
t('普通压对手 → 不打扰（plain 为 null）', () => {
  const r = judgeYieldResult({ ...base, table: { owner: 1 } }, 'play');
  assert.equal(r.plain, null);
});

console.log('体感分');
t('空局 → 中性 70，不假装在打分', () => {
  const s = new ScoreTracker().finish();
  assert.equal(s.total, 70); assert.equal(s.empty, true); assert.equal(s.grade.key, 'ok');
});
t('只喂过1次且失败 → 平滑后不归零', () => {
  const sc = new ScoreTracker(); sc.record({ kind: 'feed', ok: false, plain: 'x' });
  const p = sc.finish().parts.feed;
  assert.equal(p, 33); // (0+1)/(1+2)
});
t('抢头游 2 次 → 40', () => {
  const sc = new ScoreTracker(); sc.record({ kind: 'steal' }); sc.record({ kind: 'steal' });
  assert.equal(sc.finish().parts.steal, 50);
});
t('非搭档的牌不进统计', () => {
  const sc = new ScoreTracker(); sc.record({ kind: 'yield', ok: false, plain: null });
  assert.equal(sc.finish().counts.yieldBad, 0);
});
t('全对 → great', () => {
  const sc = new ScoreTracker();
  for (let i = 0; i < 4; i++) sc.record({ kind: 'yield', ok: true, plain: 'x' });
  for (let i = 0; i < 3; i++) sc.record({ kind: 'assist' });
  assert.equal(sc.finish().grade.key, 'great');
});
t('评级边界', () => {
  assert.equal(gradeOf(88).key, 'great'); assert.equal(gradeOf(87).key, 'good');
  assert.equal(gradeOf(0).key, 'bad');
});
t('权重归一：只有让牌发生 → 总分=让牌分', () => {
  const sc = new ScoreTracker(); sc.record({ kind: 'yield', ok: true, plain: 'x' });
  const s = sc.finish();
  assert.equal(s.total, s.parts.yield); // 75
});

console.log('matchLog → ScoreTracker');
t('事件流水灌入', () => {
  const log = createMatchLog(0, 2);
  log.yield({ ok: false, plain: '抢了搭档牌权' });
  log.feed(true, '搭档接住了');
  log.steal();
  const sc = new ScoreTracker(); log.feedTo(sc);
  const s = sc.finish();
  assert.equal(s.counts.yieldBad, 1); assert.equal(s.counts.feedOk, 1); assert.equal(s.counts.steal, 1);
});
t('旧字段兼容', () => {
  const log = createMatchLog(0, 2);
  log.play({ cards: [], combo: null, stolePartnerWin: true });
  const sc = new ScoreTracker(); log.feedTo(sc);
  assert.equal(sc.finish().counts.steal, 1);
});

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
