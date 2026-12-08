/**
 * test/probe-open.mjs —— 开局行为走查（三个反馈的量化取证）
 * 1) 开局领出：多少个牌局里"手里有小单张"却不领出小单？领出的型分布是什么？
 * 2) 牌力：小单张多（散）的手，handPower 会不会仍然算"强牌"？
 * 3) 拆结构：既有炸弹/同花顺的手，建议里有没有把它们拆掉换手数？
 */
import { makeDeck, rankOf, isJoker, isWildCard, estimateHands, comboText } from '../guandan-core.js';
import { createAI } from '../guandan-ai.js';
import { advise } from '../coach/brain.js';
import { handPower } from '../coach/tactics.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const N = +(process.argv[2] || 200);
const LV = +(process.argv[3] || 5);

function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function deal(rnd) {
  const d = makeDeck();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return [d.slice(0, 27), d.slice(27, 54), d.slice(54, 81), d.slice(81)];
}

const loneSingles = (hand) => {
  const m = new Map();
  for (const c of hand) {
    if (isJoker(c) || isWildCard(c, LV)) continue;
    const r = rankOf(c);
    m.set(r, (m.get(r) || 0) + 1);
  }
  return [...m.entries()].filter(([r, n]) => n === 1 && r <= 10).map(([r]) => r).sort((a, b) => a - b);
};

const stat = { brainSingle: 0, brainSmallSingle: 0, aiSingle: 0, aiSmallSingle: 0, n: 0 };
const brainTypes = {}, aiTypes = {};
const bad = { brain: [], ai: [] };
const powerRows = [];

for (let k = 0; k < N; k++) {
  const rnd = mulberry32(90001 + k);
  const [h0] = deal(rnd);
  const counts = [27, 27, 27, 27];
  const lone = loneSingles(h0);
  const hp = handPower(h0, LV);
  powerRows.push({ hands: hp.hands, loose: hp.loose, score: hp.score, role: hp.role, bombs: hp.bombs, bigs: hp.bigs });

  const mem = createMemory(LV, 0, h0);
  const log = createMatchLog(0, LV);
  let b = null;
  try {
    b = advise({
      myHand: h0, mySeat: 0, last: null, lastPlayer: null, partnerSeat: 2,
      counts, totalLeft: 108, log, mem, seen: [], level: LV, passes: [],
    });
  } catch (e) { console.log('BRAIN ERR', e.message); }
  if (b && b.combo) {
    brainTypes[b.combo.t] = (brainTypes[b.combo.t] || 0) + 1;
    if (b.combo.t === 'single') {
      stat.brainSingle++;
      if (rankOf(b.combo.cards[0]) <= 10) stat.brainSmallSingle++;
    }
    if (lone.length && !(b.combo.t === 'single' && rankOf(b.combo.cards[0]) <= 10) && bad.brain.length < 6) {
      bad.brain.push({ hand: h0.map(c => comboText({ t: 'single', rank: rankOf(c) }, LV)).join(' '), lone, combo: comboText(b.combo, LV), text: b.text, why: (b.reasons || []).slice(0, 3) });
    }
  }

  const ai = createAI(1, LV, 'master');
  const ap = ai.decide({ hand: h0, last: null, lastPlayer: null, counts, totalLeft: 108, history: [], passes: [] });
  if (ap) {
    aiTypes[ap.t] = (aiTypes[ap.t] || 0) + 1;
    if (ap.t === 'single') {
      stat.aiSingle++;
      if (rankOf(ap.cards[0]) <= 10) stat.aiSmallSingle++;
    }
    if (lone.length && !(ap.t === 'single' && rankOf(ap.cards[0]) <= 10) && bad.ai.length < 6) {
      bad.ai.push({ lone, combo: comboText(ap, LV), why: ap.why });
    }
  }
  stat.n++;
}

console.log(`\n=== 开局领出：${N} 副牌（lv=${LV}）===`);
console.log('brain 型分布', brainTypes);
console.log('ai    型分布', aiTypes);
console.log(`brain 领单 ${stat.brainSingle}/${N}，其中小单(≤10) ${stat.brainSmallSingle}`);
console.log(`ai    领单 ${stat.aiSingle}/${N}，其中小单(≤10) ${stat.aiSmallSingle}`);

console.log('\n--- 手里有小单张却没领小单（brain 前 6 例）---');
for (const x of bad.brain) console.log(JSON.stringify(x, null, 0));
console.log('\n--- 手里有小单张却没领小单（ai 前 6 例）---');
for (const x of bad.ai) console.log(JSON.stringify(x, null, 0));

console.log('\n=== 牌力评估：散张多是不是还被算强牌 ===');
const byLoose = new Map();
for (const r of powerRows) {
  if (!byLoose.has(r.loose)) byLoose.set(r.loose, []);
  byLoose.get(r.loose).push(r);
}
for (const loose of [...byLoose.keys()].sort((a, b) => a - b)) {
  const rows = byLoose.get(loose);
  const avg = rows.reduce((a, r) => a + r.score, 0) / rows.length;
  const avgH = rows.reduce((a, r) => a + r.hands, 0) / rows.length;
  const leads = rows.filter(r => r.role === 'lead').length;
  console.log(`散张 ${String(loose).padStart(2)} → ${String(rows.length).padStart(3)} 副，平均分 ${avg.toFixed(1)}，平均手数 ${avgH.toFixed(1)}，判主攻 ${leads} 副(${(100 * leads / rows.length).toFixed(0)}%)`);
}
const scatteredLead = powerRows.filter(r => r.loose >= 5 && r.role === 'lead');
console.log(`散张≥5 却被判主攻：${scatteredLead.length}/${powerRows.length}`);
console.log('样例', scatteredLead.slice(0, 5).map(r => `散${r.loose}/手${r.hands}/炸${r.bombs}/分${r.score.toFixed(0)}`).join('  '));
