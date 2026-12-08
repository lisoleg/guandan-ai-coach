// 探针：级牌 vs 级牌 各场景合法性
import { legalPlays, canBeat, comboText, mkCard, rankOf, suitOf } from '../guandan-core.js';

const LV = 5;   // 打5，级牌 = 5
const mk = (r, s, d) => mkCard(r, s, d);

const scenarios = [
  {
    name: 'AI单张级牌，我手里有单张级牌',
    last: (() => { const c = mk(LV, 0, 0); return { t: 'single', rank: LV, cards: [c] }; })(),
    hand: [mk(LV, 3, 1), mk(10, 0, 0), mk(11, 1, 0)],   // 我有梅花5(级牌)
  },
  {
    name: 'AI单张级牌，我有级牌+红桃级牌(癞子)',
    last: { t: 'single', rank: LV, cards: [mk(LV, 0, 0)] },
    hand: [mk(LV, 3, 1), mk(LV, 1, 0), mk(10, 0, 0)],   // 梅花5 + 红桃5(癞子)
  },
  {
    name: 'AI单张级牌，我只有红桃级牌(癞子)',
    last: { t: 'single', rank: LV, cards: [mk(LV, 0, 0)] },
    hand: [mk(LV, 1, 0), mk(10, 0, 0)],
  },
  {
    name: 'AI对级牌，我有对级牌',
    last: { t: 'pair', rank: LV, cards: [mk(LV, 0, 0), mk(LV, 2, 0)] },
    hand: [mk(LV, 3, 1), mk(LV, 1, 1), mk(10, 0, 0)],
  },
  {
    name: 'AI单张级牌，我有小王/大王',
    last: { t: 'single', rank: LV, cards: [mk(LV, 0, 0)] },
    hand: [mk(LV, 3, 1), mk(15, 4, 0), mk(15, 5, 0)],
  },
  {
    name: 'AI单张级牌，我有4张级牌(炸弹)',
    last: { t: 'single', rank: LV, cards: [mk(LV, 0, 0)] },
    hand: [mk(LV, 3, 1), mk(LV, 2, 1), mk(LV, 0, 1), mk(LV, 1, 1), mk(10, 0, 0)],
  },
  {
    name: '打2：AI单张2(级牌)，我有单张2',
    lv: 15,
    last: { t: 'single', rank: 15, cards: [mk(15, 0, 0)] },
    hand: [mk(15, 3, 1), mk(10, 0, 0)],
  },
];

for (const sc of scenarios) {
  const lv = sc.lv ?? LV;
  const plays = legalPlays(sc.hand, sc.last, lv);
  console.log(`\n=== ${sc.name}（打${lv === 15 ? '2' : lv}）===`);
  if (!plays.length) { console.log('  合法出牌：无（只能过）✔'); continue; }
  for (const p of plays) {
    console.log(`  · ${comboText(p, lv)}  cards=${p.cards.map(c => `${'♠♥♦♣'[suitOf(c)] ?? (suitOf(c)===4?'小王':suitOf(c)===5?'大王':'?')}${rankOf(c) === 15 && suitOf(c) < 4 ? '(2)' : rankOf(c) === 15 ? '' : rankOf(c)}`).join(' ')}`);
  }
  // 额外自查：返回的每一手都能 canBeat last？
  const bad = plays.filter(p => !canBeat(p, sc.last, lv));
  if (bad.length) console.log('  ❌ 有候选过不了 canBeat 却被放行！');
}
