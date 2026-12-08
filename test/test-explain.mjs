/**
 * test/test-explain.mjs —— 提示文案质量（v0.13）
 * 目标：提示处的"推理过程"必须是完整的人话，不能出现占位符、术语电报体、矛盾句。
 *  ① 合成 trace：句子结构、数字、结论彼此自洽
 *  ② 实战抽样：每手提示都有 2~4 句推理，且第一行结论与真正建议一致
 *  ③ 反例守卫：手数上涨（被迫拆牌）时必须写成"亏但不得不"，不能吹成优点
 */
import { explainDecision, headlineOf } from '../coach/explain.js';
import { GuandanGame } from '../guandan-game.js';
import { legalPlays, comboText } from '../guandan-core.js';

let pass = 0, fail = 0;
const ok = (name, fn) => {
  try { fn(); console.log('✅', name); pass++; }
  catch (e) { console.log('❌', name, '→', e.message); fail++; }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };
const BAD = /\bundefined\b|\bnull\b|NaN|\[object/i;

const play = { t: 'pair', rank: 10, cards: [1, 2], len: 2 };

ok('合成：出牌建议包含局面、目标、理由、备选四句人话', () => {
  const tr = {
    lv: 2, mode: 'play', free: false, myLeft: 13, handsBefore: 5, handsAfter: 4,
    roleMine: 'lead', power: 62,
    opps: [{ seat: 1, left: 5 }, { seat: 2, left: 8 }, { seat: 3, left: 11 }],
    partnerLeft: 8, chosen: play,
    facts: [{ k: 'down', before: 5, after: 4 }, { k: 'safe', n: 0 }],
    beaterCount: 0,
    runnerUp: { t: 'bomb', rank: 9, len: 4, cards: [3, 4, 5, 6] }, altAfter: 5, altBrk: '对子9', altBig: 0,
  };
  const r = explainDecision(tr);
  assert(r.lines.length >= 4, `句子太少：${r.lines.length}`);
  const txt = r.lines.join('');
  assert(txt.includes('最省 5 手'), '局面没说清手数');
  assert(txt.includes('主攻'), '没说攻守定位');
  assert(txt.includes('5 手压到 4 手'), '没说手数变化');
  assert(txt.includes('对10'), '没点出具体牌型');
  assert(txt.includes('4张炸'), '没解释为什么不用备选');
  assert(!BAD.test(txt), `文案里有占位符：${txt}`);
});

ok('被迫拆牌：必须写成"亏，但不得不"，不能吹成优点', () => {
  const tr = {
    lv: 2, mode: 'play', free: false, myLeft: 9, handsBefore: 4, handsAfter: 6,
    roleMine: 'support', power: 30, opps: [{ seat: 1, left: 6 }], partnerLeft: 9,
    chosen: play, facts: [{ k: 'up', before: 4, after: 6 }], beaterCount: 3,
  };
  const r = explainDecision(tr);
  const txt = r.lines.join('');
  assert(txt.includes('亏'), '没承认亏');
  assert(/两害相权|没有更省/.test(txt), '没解释为什么还这么打');
  assert(!txt.includes('少一手就少一道坎'), '不该出现收益口吻');
  assert(headlineOf(tr).includes('只能这么压'), '结论行不该吹');
});

ok('过牌：要讲清为什么过、以及过完盯谁', () => {
  const tr = {
    lv: 2, mode: 'pass', free: false, myLeft: 12, handsBefore: 5, handsAfter: 0,
    roleMine: 'both', power: 40, opps: [{ seat: 1, left: 2 }, { seat: 3, left: 9 }],
    partnerLeft: 7, chosen: null, facts: [{ k: 'keepBomb' }],
  };
  const r = explainDecision(tr);
  const txt = r.lines.join('');
  assert(txt.includes('建议不要'), '没说不要');
  assert(txt.includes('炸弹'), '没说炸弹理由');
  assert(txt.includes('盯住 右手AI') && txt.includes('只剩 2 张'), '没提醒盯住快走完的对手');
  assert(!BAD.test(txt), '占位符');
});

ok('实战抽样：每手都有推理，且结论与建议的牌型一致', () => {
  const game = new GuandanGame({ levelIdx: 3, auto: true, autoMs: 0 });
  let turns = 0, withStory = 0, mismatch = 0, badChars = 0, guard = 0;
  while (!game.isOver() && guard++ < 20000) {
    if (game.phase !== '出牌') break;
    if (game.turn !== 0) { if (!game.aiStep()) break; continue; }
    const t = game.teach();
    turns++;
    if (t.story && t.story.length >= 2) withStory++;
    if (t.story) {
      const txt = t.story.join('');
      if (BAD.test(txt)) badChars++;
      if (txt.length > 620) badChars++;   // fix48：新增"同花顺为什么没动"算牌叙事后放宽（420→480→560→620，用户要求提示尽可能详细）
    }
    if (t.combo && t.headline) {
      const name = comboText(t.combo, game.level);
      if (!t.headline.includes(name)) mismatch++;
    }
    const last = (game.last && game.lastPlayer !== 0) ? game.last : null;
    const cs = legalPlays(game.hands[0], last, game.level);
    if (cs && cs.length) game.playHuman(cs[0].cards);
    else if (!game.passHuman().ok) break;
  }
  console.log(`   抽样 ${turns} 手：有推理 ${withStory} 手｜结论对不上 ${mismatch} 手｜含占位符/超长 ${badChars} 手`);
  assert(turns > 10, `样本太少：${turns}`);
  assert(withStory / turns >= 0.9, `推理覆盖率不足：${withStory}/${turns}`);
  assert(badChars === 0, `有 ${badChars} 手文案含占位符或过长`);
  assert(mismatch === 0, `有 ${mismatch} 手结论与建议的牌型不一致`);
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
