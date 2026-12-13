/* probe-v63.mjs — fix63 探针锁（两批共 9 条截图反馈）
 * 前批：
 *   img1 为什么不打555没解释 → altLine 三张同手数落选者给"整组留着"账
 *   img2 跟牌不要时别铺"同花顺/炸弹没动"账（核心原因是不该压对家）
 *   img3 跟对6拆三个10多出孤10 → 劝不要
 * 后批：
 *   img1/3/4/5 拆癞子凑同花顺10 → 开局/中盘禁拆（wildThEarly）
 *   img2 标题要拆同花顺10 同款 + 级牌2>J 牌序正确
 *   img6 拆三连对不值 → keepLiandui 红线
 *   逐手点评/提示补配合对家具体账
 */
import { readFileSync } from 'node:fs';
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); console.log(`✅ ${name}`); pass++; }
  catch (e) { console.log(`❌ ${name}\n   ${e.message}`); fail++; }
};
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const B = await import('../coach/brain.js');
const C = await import('../guandan-core.js');
const { mkCard, comboText, orderOfRank } = C;
const mk = (r, s, d = 0) => mkCard(r, s, d);
const ctx = (o) => ({ mySeat: 0, partnerSeat: 2, log: { partnerPlays: () => [] },
  mem: { countOf: () => 3, level: o.level }, endgame: null, passes: [], ...o });
const dbgScored = () => (B.__dbg && B.__dbg.last && B.__dbg.last.scored) || [];

/* ── S1（前批 img1）：同手数的三张落选者要讲"整组留着" ── */
{
  const ex = src('../coach/explain.js');
  check('S1 altLine 三张/三带二同手数落选者给整组账', () => {
    /* fix87：真实三张牌型名是 'triple'，旧锁只认手搓假名 'trio'——补三名兼容
     * 后应锁 'trio' || 'triple' || 'trio2'，杜绝测试喂假数据。 */
    if (!ex.includes('tr.runnerUp.t === \'trio\' || tr.runnerUp.t === \'triple\' || tr.runnerUp.t === \'trio2\''))
      throw new Error('缺三张/三带二落选判定（应兼容真实牌型名 triple）');
    if (!ex.includes('整组留着')) throw new Error('缺"整组留着"文案');
  });
}

/* ── S2（前批 img2）：对家领牌 pass 不铺同花顺账 ── */
{
  const HAND = [mk(4,0),mk(5,0),mk(7,0),mk(8,3),mk(15,1),
    mk(4,1),mk(4,2),mk(4,3),mk(13,0),mk(13,2),mk(3,0),mk(3,2),
    mk(10,1),mk(10,2),mk(10,3),mk(5,1),mk(5,2),mk(5,3),
    mk(14,0),mk(11,0),mk(9,0),mk(7,1),mk(6,1),mk(18,5),mk(17,4)];
  const lead = [mk(17,4,1)];
  const r = B.advise(ctx({ myHand: HAND, last: { t:'single', rank:17, cards:lead },
    lastPlayer:2, counts:[25,25,25,25], totalLeft:108, seen:[], level:15 }));
  check('S2 对家领牌不要时 story 不铺同花顺/炸弹没动', () => {
    if (!r.pass) throw new Error(`实际出 ${comboText(r.combo,15)}`);
    const s = (r.story || []).join(' ');
    if (/同花顺我没有动|炸弹我没有动/.test(s)) throw new Error('story 仍铺同花顺/炸弹账');
  });
}

/* ── S3（前批 img3）：跟对6拆三个10多出孤10 → 不要 ── */
{
  const HAND = [mk(4,0),mk(5,0),mk(7,0),mk(8,3),mk(15,1),
    mk(4,1),mk(4,2),mk(4,3),mk(13,0),mk(13,2),mk(13,3),mk(3,0),mk(3,2),
    mk(10,1),mk(10,2),mk(10,3),mk(5,1),mk(5,2),mk(5,3),
    mk(14,0),mk(11,0),mk(9,0),mk(7,1),mk(6,1),
    mk(4,0,1),mk(5,0,1),mk(7,0,1),mk(8,3,1),mk(15,1,1),mk(4,1,1)];
  const r = B.advise(ctx({ myHand: HAND, last: { t:'pair', rank:6, cards:[mk(6,0,1),mk(6,1,1)] },
    lastPlayer:3, counts:[21,22,14,22], totalLeft:108, seen:[], level:15 }));
  check('S3 跟对6拆三10 → 不要（不出孤10）', () => {
    if (!r.pass && r.combo && r.combo.t === 'pair' && r.combo.rank === 10)
      throw new Error('仍推荐拆三10出对10');
  });
}

/* ── S4（后批 img1/3/4/5）：癞子同花顺抽普通牌开局禁拆 ── */
{
  const b = src('../coach/brain.js');
  check('S4 soft 分支 wildThEarly 判据就位', () => {
    if (!/const wildThEarly = splitWildAssist && !winsNow && liveOppMin\(\) > 8/.test(b))
      throw new Error('soft 缺时机闸门');
    if (!/\|\| wildThEarly\)/.test(b)) throw new Error('soft 红线未包含 wildThEarly');
    if (!b.includes('癞子就得留在组里顶替')) throw new Error('缺新账话术');
  });
  check('S4b hard 分支 wildThHardEarly 判据就位', () => {
    if (!/const wildThHardEarly = split && split\.kind === 'tonghua' && splitWildAssist/.test(b))
      throw new Error('hard 缺时机闸门');
    if (!/\(!splitWildAssist \|\| wildThHardEarly\)/.test(b)) throw new Error('hard 红线未包含');
  });
  check('S4c 抽癞子本身（duty）豁免保住 —— probe-v59 S3', () => {
    if (!b.includes('!p.cards.some(c => isWildCard(c, lv))'))
      throw new Error('缺抽癞子本身豁免');
  });
}

/* ── S5（后批牌序）：级牌2 必须 > J ── */
check('S5 牌序：级牌2(16) > J(11)', () => {
  if (!(orderOfRank(15, 15) > orderOfRank(11, 15)))
    throw new Error(`级牌=${orderOfRank(15,15)} J=${orderOfRank(11,15)}`);
});

/* ── S6（后批 img6）：拆三连对红线 + 话术 ── */
{
  const b = src('../coach/brain.js');
  const ex = src('../coach/explain.js');
  check('S6 keepLiandui 红线就位（含三连对/钢板）', () => {
    if (!/st\.kind === 'liandui' \|\| st\.kind === 'gangban'/.test(b))
      throw new Error('缺连对/钢板判据');
    if (!b.includes("k: 'keepLiandui'")) throw new Error('缺 keepLiandui fact');
  });
  check('S6b keepLiandui 有技巧引用与文案', () => {
    if (!ex.includes("keepLiandui: 'break-never-three'")) throw new Error('缺 TIP_REF');
    if (!ex.includes("case 'keepLiandui'")) throw new Error('缺 sent 文案');
  });
  check('S6c 全否/早退通道仍点名最省跟法', () => {
    if (!b.includes("k: 'cheapFollow',\n        text: `最省的跟法是")) throw new Error('早退通道丢叙事');
  });
}

/* ── S7（后批配合对家）：提示与逐手点评都有具体账 ── */
{
  const ex = src('../coach/explain.js');
  const g = src('../guandan-game.js');
  check('S7 goalLine 对家还深时给留接口账', () => {
    if (!ex.includes('没到喂牌线')) throw new Error('提示缺对家账');
    if (!/给他留个?接口/.test(ex)) throw new Error('提示缺接口账');
  });
  check('S7b 逐手点评三档配合账仍在', () => {
    if (!g.includes('对家只剩 ${pLeft} 张') || !g.includes('对家还有 ${pHand.length} 张'))
      throw new Error('逐手点评配合账缺失');
  });
}

console.log(`\nprobe-v63：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
