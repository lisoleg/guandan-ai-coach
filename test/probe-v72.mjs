/* probe-v72：fix72 探针（2026-12-07）
 * img1：0 炸还说"被压了也炸得回来"（自相矛盾）+ "为什么不出单牌9"没解释
 * img2："不理解为什么不出K"——第二张单牌没有账
 */
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const L2 = 15;
const ctx = (o) => {
  const cnt = o.counts || [27, 27, 27, 27];
  return { mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
    mem: { countOf: (s) => (s === undefined ? cnt[2] : (cnt[s] ?? 0)), level: o.level },
    endgame: null, passes: [], seen: [], totalLeft: 100, ...o };
};

let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} -> ${e.message}`); }
};
const txt = (r) => (r.story || []).join(' ');

console.log('probe-v72');

/* ── S1：打2、25 张、0 炸，领出（img1 同型局面） ── */
{
  const H = [
    mk(4, 0), mk(4, 0, 1), mk(5, 2), mk(5, 2, 1), mk(6, 3), mk(6, 2),
    mk(7, 1), mk(8, 2),
    mk(9, 0), mk(9, 1), mk(9, 3),
    mk(10, 2), mk(10, 1),
    mk(11, 1), mk(11, 1, 1), mk(12, 2), mk(12, 2, 1),
    mk(13, 1), mk(13, 1, 1),
    mk(14, 0), mk(14, 2), mk(14, 3),
    mk(3, 3), mk(3, 3, 1), mk(3, 0),
  ];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [25, 23, 21, 26] }));
  const s = txt(r);

  check('S1a 手里 0 炸时不许说"被压了也炸得回来"', () => {
    if (/(0 个真炸|0 个炸弹)/.test(s) && /炸得回来/.test(s)) {
      throw new Error('0 炸还说炸得回来');
    }
  });

  check('S1b 0 炸要直说"一门炸都没有，只能靠大牌硬抢"', () => {
    if (!/一门炸都没有/.test(s)) throw new Error(`没交代零炸：${s.slice(-120)}`);
  });

  check('S1c 必须回答"为什么不拆一张9"（手数没省 + 外面几张压得住）', () => {
    if (!/还一个选择是拆一张9/.test(s)) throw new Error('没回答单9');
    if (!/拆完还是 \d+ 手/.test(s)) throw new Error('没给拆三张的手数账');
    if (!/张比它大/.test(s)) throw new Error('没给被压张数');
  });
}

/* ── S2：打2、6 张（999 + 级牌 + K + A），领出 ── */
{
  const H = [mk(15, 2), mk(13, 2), mk(14, 3), mk(9, 0), mk(9, 1), mk(9, 2)];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [6, 18, 20, 22] }));
  const s = txt(r);
  check('S2a 第二张单牌（A）要有账，且讲"用级牌收回来还得再出一手"', () => {
    if (!/还一个选择是单A/.test(s)) throw new Error('没回答单A');
    if (!/收回来还得再出一手/.test(s)) throw new Error('没讲清"有打有收但账没省"');
  });
}

/* ── S3：打2、9 张，领出连对；备选已讲单K，第二备选不许重复 ── */
{
  const H = [
    mk(15, 2), mk(13, 2), mk(14, 3),
    mk(4, 0), mk(4, 2), mk(5, 0), mk(5, 2), mk(6, 0), mk(6, 2),
  ];
  const r = B.advise(ctx({ myHand: H, level: L2, counts: [9, 18, 20, 22] }));
  const s = txt(r);
  check('S3a 备选已是单K时，第二条备选不许再说一遍单K', () => {
    if (/还一个选择是单K/.test(s)) throw new Error('把备选又说了一遍');
    const n = (s.match(/还一个选择是/g) || []).length;
    if (n > 1) throw new Error(`第二条备选出现 ${n} 次`);
  });
  check('S3b 提示总长不超 620 字（硬护栏）', () => {
    const len = (r.story || []).join('').length;
    if (len > 620) throw new Error(`${len} 字`);
  });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
