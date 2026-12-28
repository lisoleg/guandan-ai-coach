/* probe-v132.mjs — fix132（2026-12-29，用户「只剩0张这种说法不如说没有了」）
 *
 * 全链路零张文案治理：
 * ① 源头 cardsLeftText(n)：0 →「没有了」，n>0 →「N 张」；
 * ② 出口 polishZeroCards / polishZeroIn：任何模块拼出的「只剩/还剩/就剩/剩 0 张」
 *    统一改成「没有了」，不改打分与行为；
 * ③ 具体源头：explain.stateLine 的级牌/A 外面数、guandan-game._teachHook 对家出完、
 *    js/yield 搭档已走完、index.html 记牌器与复盘渲染。
 *
 * 用法：node test/probe-v132.mjs
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { cardsLeftText, polishZeroCards, polishZeroIn } from '../coach/zero-text.js';
import { explainDecision, headlineOf } from '../coach/explain.js';
import { shouldYield, judgeYieldResult, ROLE } from '../js/yield.js';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

check('ITEM-Z1 cardsLeftText：0 张说「没有了」，正数保留「N 张」', () => {
  assert.equal(cardsLeftText(0), '没有了');
  assert.equal(cardsLeftText(-1), '没有了');
  assert.equal(cardsLeftText(null), '没有了');
  assert.equal(cardsLeftText(3), '3 张');
  assert.equal(cardsLeftText(27), '27 张');
});

check('ITEM-Z2 polishZeroCards：只剩/还剩/就剩/剩 0 张一律「没有了」，正数不误伤', () => {
  assert.equal(polishZeroCards('对手只剩 0 张：必须顶住'), '对手没有了：必须顶住');
  assert.equal(polishZeroCards('对手只剩0张，这手能压就压'), '对手没有了，这手能压就压');
  assert.equal(polishZeroCards('级牌外面还剩 0 张'), '级牌外面没有了');
  assert.equal(polishZeroCards('搭档就剩 0 张了'), '搭档没有了');
  assert.equal(polishZeroCards('（0 张）'), '（没有了）');
  assert.equal(polishZeroCards('对手只剩 2 张，必须顶住'), '对手只剩 2 张，必须顶住');
  assert.equal(polishZeroCards(null), null);
});

check('ITEM-Z3 polishZeroIn：嵌套对象/数组的文案全部净化', () => {
  const r = polishZeroIn({
    text: '对家只剩 0 张',
    lines: [{ g: 'bad', t: '对手只剩0张' }, '正常 3 张'],
    nested: { plain: '搭档剩 0 张，该让' },
    score: 0,
  });
  assert.equal(r.text, '对家没有了');
  assert.equal(r.lines[0].t, '对手没有了');
  assert.equal(r.lines[1], '正常 3 张');
  assert.equal(r.nested.plain, '搭档没有了，该让');
  assert.equal(r.score, 0);
});

check('ITEM-Z4 explainDecision：级牌/A 外面出完说「没有了」，不说「还剩 0 张」', () => {
  const tr = {
    mode: 'play', lv: 2, myLeft: 5, handsBefore: 2,
    partnerLeft: 0, opps: [{ seat: 1, left: 8 }, { seat: 3, left: 9 }],
    levelOut: 0, acesOut: 0,
    chosen: { t: 'pair', rank: 7, cards: [1, 2], len: 2 },
    facts: [{ k: 'down', before: 3, after: 2 }],
  };
  const out = explainDecision(tr);
  const all = [out.headline, out.why, ...out.lines].join(' | ');
  assert(/级牌外面没有了/.test(all), `级牌 0 张未改口：${all.slice(0, 200)}`);
  assert(/A 外面没有了/.test(all), `A 0 张未改口：${all.slice(0, 200)}`);
  assert(!/0\s*张/.test(all), `解释仍出现 0 张：${all.slice(0, 200)}`);
});

check('ITEM-Z5 headlineOf：feedPartner / oppMust 的 0 张事实不漏「0 张」', () => {
  const h1 = headlineOf({ mode: 'play', lv: 2, chosen: { t: 'single', rank: 6, cards: [1], len: 1 },
    facts: [{ k: 'feedPartner', n: 0 }] });
  const h2 = headlineOf({ mode: 'play', lv: 2, chosen: { t: 'single', rank: 6, cards: [1], len: 1 },
    facts: [{ k: 'oppMust', seat: 1, n: 0 }] });
  assert(!/0\s*张/.test(h1 + h2), `标题漏出 0 张：${h1} / ${h2}`);
  assert(/没有了/.test(h1 + h2), '标题未改说「没有了」');
});

check('ITEM-Z6 js/yield：搭档已走完不判「搭档只剩0张」，plain 不含 0 张', () => {
  const ctx = { handNo: 3, table: { owner: 2 }, partnerSeat: 2, partnerLeft: 0,
    partnerRole: ROLE.UNKNOWN, oppMin: 9, myRest: 5, myPlay: null };
  const v = shouldYield(ctx);
  assert(!/0\s*张/.test(v.why), `yield 理由出现 0 张：${v.why}`);
  const j = judgeYieldResult({ ...ctx, partnerLeft: 0, oppMin: 0 }, 'pass');
  assert(!/0\s*张/.test(j.plain || ''), `yield 复盘出现 0 张：${j.plain}`);
});

check('ITEM-Z7 静态契约：源头 + 三处上屏出口全部接入零张治理', () => {
  const brain = src('../coach/brain.js');
  const explain = src('../coach/explain.js');
  const game = src('../guandan-game.js');
  const html = src('../index.html');
  assert(/const pack = \(o\) => \{/.test(brain) && /polishZeroCards/.test(brain),
    'brain.js pack 未接入 polishZeroCards');
  assert(/级牌外面\$\{cardsLeftText\(tr\.levelOut\)\}/.test(explain),
    'explain.stateLine 级牌 0 张源头未修');
  assert(/A 外面\$\{cardsLeftText\(tr\.acesOut\)\}/.test(explain),
    'explain.stateLine A 0 张源头未修');
  assert(/搭档已经走完了，接下来靠你自己抢牌权/.test(game),
    'guandan-game._teachHook 对家出完 0 张源头未修');
  assert(/function setTip\(s, coop, story\)/.test(html) && /s = polishZeroCards\(s\)/.test(html),
    'index.html setTip 未接入 polishZeroCards');
  assert(!/级牌外面还剩 \$\{tr\.levelOut\} 张/.test(explain), 'explain 仍残留裸 0 张模板');
});

console.log(`\nprobe-v132 结果：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
