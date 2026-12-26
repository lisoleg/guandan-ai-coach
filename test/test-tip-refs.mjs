/**
 * test/test-tip-refs.mjs —— fix42（2026-11-24，用户"提示的解释尽量用应用
 * 技巧页的技巧条目"）守门测试。
 *  ① TIP_REF 里每个 id 必须真实存在于 tips.js（挂错引用比不挂更糟）
 *  ② 合成 trace：关键理由句尾挂上正确的 📖《技巧名》
 *  ③ 残局口诀按对手剩几张动态选条目（剩1/2/3 → 死规矩；5/6 → 逢五出双）
 *  ④ 去重：同一技巧在一次提示里只挂一次；整条提示最多 8 个引用
 *     （fix119：旧上限 3 被前两条手数账占满，37 条技巧里 20 条在实战中
 *     从不露脸；扩到 8 后仍受 620 字护栏与去重约束）
 *  ⑤ 防御：tipTag 收到不认识的 id 原样返回，不挂错
 *  ⑥ 实战抽样：每手提示的引用格式完好（有《必有》）、无占位符
 */
import { explainDecision, __test } from '../coach/explain.js';
import { TIPS, tipTag, tipShortTitle } from '../coach/tips.js';
import { GuandanGame } from '../guandan-game.js';

let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { fn(); console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };
const BAD = /\bundefined\b|\bnull\b|NaN|\[object/i;

const { TIP_REF } = __test;

ok('技巧库自测：id 唯一、短名非空', () => {
  assert(TIPS.length >= 25, `技巧太少：${TIPS.length}`);
  const ids = TIPS.map(t => t.id);
  assert(new Set(ids).size === ids.length, '技巧 id 有重复');
  for (const t of TIPS) {
    assert(tipShortTitle(t.id), `短名为空：${t.id}`);
    assert(tipShortTitle(t.id).length <= 16, `短名过长（${tipShortTitle(t.id)}）：${t.id}`);
  }
});

ok('TIP_REF 里每个 id 都真实存在于技巧库（静态 + 动态采样）', () => {
  const ids = new Set(TIPS.map(t => t.id));
  for (const [k, ref] of Object.entries(TIP_REF)) {
    if (typeof ref === 'string') {
      assert(ids.has(ref), `fact "${k}" 引用了不存在的技巧 id：${ref}`);
    } else {
      assert(typeof ref === 'function', `fact "${k}" 的映射既不是 id 也不是函数`);
      // 动态映射采样：n=2/5/12 都必须落到真实条目
      for (const n of [1, 2, 3, 4, 5, 6, 9, 12]) {
        const id = ref({ k, n }, {});
        assert(ids.has(id), `fact "${k}"(n=${n}) 动态选到不存在的 id：${id}`);
      }
    }
  }
});

ok('合成：手数下降句挂《手数思维》，助攻定位挂《牌强做主打，牌弱做助攻》', () => {
  const tr = {
    lv: 2, mode: 'play', free: false, myLeft: 13, handsBefore: 5, handsAfter: 4,
    roleMine: 'support', power: 30,
    opps: [{ seat: 1, left: 8 }, { seat: 3, left: 11 }], partnerLeft: 8,
    chosen: { t: 'pair', rank: 10, cards: [1, 2], len: 2 },
    facts: [{ k: 'down', before: 5, after: 4 }],
    beaterCount: 0,
  };
  const txt = explainDecision(tr).lines.join('');
  assert(txt.includes('手数思维'), '手数账没挂《手数思维》引用');
  assert(txt.includes('牌强做主打，牌弱做助攻'), '攻守定位没挂技巧引用');
  assert(!BAD.test(txt), `占位符：${txt}`);
});

ok('合成：读牌"不要"情报挂《谁不要，谁知道》', () => {
  const tr = {
    lv: 2, mode: 'play', free: false, myLeft: 12, handsBefore: 4, handsAfter: 3,
    roleMine: 'lead', power: 60,
    opps: [{ seat: 1, left: 9 }, { seat: 3, left: 10 }], partnerLeft: 9,
    chosen: { t: 'single', rank: 7, cards: [3], len: 1 },
    facts: [{ k: 'readVoid', seats: '右手AI、左手AI', t: '单张' }, { k: 'down', before: 4, after: 3 }],
    beaterCount: 0,
  };
  const txt = explainDecision(tr).lines.join('');
  assert(txt.includes('谁不要，谁知道'), '读牌情报没挂技巧引用');
});

ok('合成：过牌不开炸挂《炸弹只花在三个地方》', () => {
  const tr = {
    lv: 2, mode: 'pass', free: false, myLeft: 12, handsBefore: 5, handsAfter: 0,
    roleMine: 'both', power: 40, opps: [{ seat: 1, left: 2 }, { seat: 3, left: 9 }],
    partnerLeft: 7, chosen: null, facts: [{ k: 'keepBomb' }],
  };
  const txt = explainDecision(tr).lines.join('');
  assert(txt.includes('炸弹只花在三个地方'), 'keepBomb 没挂《炸弹只花在三个地方》');
});

ok('动态口诀：对手剩 5 张挂《四不炸，五要管，六必治》，剩 2 张挂《对手剩 1/2/3 张的死规矩》', () => {
  const base = { lv: 2, mode: 'play', free: false, myLeft: 10, handsBefore: 4, handsAfter: 4, roleMine: 'lead', power: 55, partnerLeft: 8, chosen: { t: 'pair', rank: 12, cards: [1, 2], len: 2 }, beaterCount: 0 };
  const t5 = explainDecision({ ...base, opps: [{ seat: 1, left: 5 }, { seat: 3, left: 9 }], facts: [{ k: 'oppMust', seat: 1, n: 5 }] }).lines.join('');
  assert(t5.includes('四不炸，五要管，六必治'), `剩5张没挂口诀：${t5}`);
  const t2 = explainDecision({ ...base, opps: [{ seat: 1, left: 2 }, { seat: 3, left: 9 }], facts: [{ k: 'oppMust', seat: 1, n: 2 }] }).lines.join('');
  assert(t2.includes('对手剩1/2/3张的死规矩'), `剩2张没挂死规矩：${t2}`);
});

ok('动态口诀：领小牌喂剩 5 张对手挂《逢五出双，逢六出三》', () => {
  const tr = {
    lv: 2, mode: 'pass', free: false, myLeft: 10, handsBefore: 4, handsAfter: 0,
    roleMine: 'lead', power: 50, opps: [{ seat: 1, left: 5 }, { seat: 3, left: 9 }],
    partnerLeft: 8, chosen: null, facts: [{ k: 'leadSmallRisk', seat: 1, n: 5, t: 'single' }],
  };
  const txt = explainDecision(tr).lines.join('');
  assert(txt.includes('逢五出双，逢六出三'), 'leadSmallRisk(n=5) 没挂《逢五出双》');
});

ok('去重：同一技巧只挂一次；整条提示最多 8 个引用', () => {
  const tr = {
    lv: 2, mode: 'play', free: false, myLeft: 11, handsBefore: 4, handsAfter: 3,
    roleMine: 'lead', power: 60,
    opps: [{ seat: 1, left: 7 }, { seat: 3, left: 10 }], partnerLeft: 7,
    chosen: { t: 'single', rank: 7, cards: [3], len: 1 },
    facts: [{ k: 'down', before: 4, after: 3 }, { k: 'oneLeft' }, { k: 'safe', n: 0 }],
    bombsLeft: 2, beaterCount: 0,
  };
  const txt = explainDecision(tr).lines.join('');
  const tags = txt.match(/（📖《[^》]*》）/g) || [];
  assert(tags.length <= 8, `引用超上限：${tags.length} 个 → ${tags.join('')}`);
  const unique = new Set(tags);
  assert(unique.size === tags.length, `引用重复：${tags.join('')}`);
});

ok('防御：tipTag 收到不认识的 id 原样返回', () => {
  assert(tipTag('句子。', 'no-such-tip') === '句子。', '未知 id 不该挂引用');
  assert(tipTag('句子。', null) === '句子。', 'null 不该挂引用');
});

ok('实战抽样：引用格式完好、覆盖率达标、无占位符', () => {
  /* 2026-11-24：单局抽样牌运随机、覆盖率波动大（42%~60%），改为累计 3 局
   * 聚合后再判（格式/占位符仍逐局零容忍）。
   * fix68（报告 §8.3）：旧版 3 局全靠 Math.random，同一份代码连续复跑会出现
   * "一次 1 失败、四次全过"的伪回归。GuandanGame 支持 seed，这里固定 3 局
   * 牌运；种子选的是 fix67 交付时复跑稳定的一批，覆盖不同牌型。 */
  let turns = 0, withTag = 0, badFmt = 0, badChars = 0;
  const SEEDS = [20261206, 20261207, 20261208];
  for (let g = 0; g < SEEDS.length; g++) {
    const game = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0, seed: SEEDS[g] });
    let guard = 0;
    while (!game.isOver() && guard++ < 20000) {
      if (game.phase !== '出牌') break;
      if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
      const t = game.teach();
      turns++;
      if (t.story) {
        const txt = t.story.join('');
        if (BAD.test(txt)) badChars++;
        if (txt.length > 620) badChars++;   // fix48：新增"同花顺为什么没动"算牌叙事后放宽（420→480→560→620，用户要求提示尽可能详细）
        if (txt.includes('（📖《')) withTag++;
        const open = (txt.match(/（📖《/g) || []).length;
        const close = (txt.match(/》）/g) || []).length;
        if (open !== close) badFmt++;
        if (txt.includes('（📖《》）') || /（📖《[^》]{20,}》/.test(txt)) badFmt++;
      }
      const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
      const cs = legalPlays(game.hands[0], last, game.level);
      if (cs && cs.length) game.playHuman(cs[0].cards);
      else if (!game.passHuman().ok) break;
    }
  }
  console.log(`   抽样 ${turns} 手（3 局）：带📖引用 ${withTag} 手｜格式错 ${badFmt}｜占位符/超长 ${badChars}`);
  assert(turns > 30, `样本太少：${turns}`);
  assert(badFmt === 0, `有 ${badFmt} 手引用格式不完好`);
  assert(badChars === 0, `有 ${badChars} 手占位符/超长`);
  assert(withTag / turns >= 0.45, `引用覆盖率过低：${withTag}/${turns}`);
});

// legalPlays 延后引入（顶部少一行干扰）
import { legalPlays } from '../guandan-core.js';

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
