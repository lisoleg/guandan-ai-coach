import { makeDeck, mkCard, legalPlays, canBeat, enumerateCombos, comboText, estimateHands, isWildCard } from '../guandan-core.js';
import { GuandanGame } from '../guandan-game.js';

let pass = 0, fail = 0;
function ok(name, cond) { cond ? pass++ : fail++; console.log(`${cond ? '✅' : '❌'} ${name}`); }

// 全牌堆 108 张
const d = makeDeck();
ok('牌堆总数 108', d.length === 108);
ok('无重复牌', new Set(d).size === 108);

const L = 5; // 打5，红桃5是逢人配
const H5 = mkCard(5, 1, 0);      // 红桃5 = 癞子
const H5b= mkCard(5, 1, 1);      // 第二副红桃5
const C3 = mkCard(3, 3, 0), S3 = mkCard(3, 0, 0), D3 = mkCard(3, 2, 0);
const H3 = mkCard(3, 1, 0);
const C4 = mkCard(4, 3, 0), S4 = mkCard(4, 0, 0);
const C6 = mkCard(6, 3, 0), C7 = mkCard(7, 3, 0), C8 = mkCard(8, 3, 0);
const C9 = mkCard(9, 3, 0), C10= mkCard(10,3,0);
const CJ = mkCard(11,3,0), SQ = mkCard(12,0,0), CK = mkCard(13,3,0), CA = mkCard(14,3,0);
const C6b = mkCard(6,3,1), S6 = mkCard(6,0,0);
const C2 = mkCard(15,3,0), S2 = mkCard(15,0,0), D2= mkCard(15,2,0), H2 = mkCard(15,1,0);
const SJ = mkCard(15,4,0), BJ = mkCard(15,5,0), BJ2= mkCard(15,5,1), SJ2= mkCard(15,4,1);

ok('识别逢人配', isWildCard(H5, L) && !isWildCard(C3, L));

// --- 级牌大小：5 > A
ok('级牌单张 > A', canBeat({t:'single',rank:5}, {t:'single',rank:14}, L));
ok('A 不大于级牌', !canBeat({t:'single',rank:14}, {t:'single',rank:5}, L));
ok('级牌 > 自然2', canBeat({t:'single',rank:5},{t:'single',rank:15},L));
ok('同点数不能压自己', !canBeat({t:'single',rank:13},{t:'single',rank:13},L));

// --- 逢人配补全
let c;
c = enumerateCombos([C3, H5], null, L).filter(x=>x.t==='pair' && x.rank===3);
ok('3 + 癞子 = 对3', c.length >= 1);
c = enumerateCombos([C3, C3, H5], null, L).filter(x=>x.t==='triple' && x.rank===3);
ok('33 + 癞子 = 三个3', c.length >= 1);
c = enumerateCombos([C3,C3,C3,H5], null, L).filter(x=>x.t==='bomb' && x.len===4);
ok('333 + 癞子 = 4张炸', c.length >= 1);
c = enumerateCombos([C3,C4,C6,C7,H5,H5b], null, L).filter(x=>x.t==='shunzi' && x.high===7);
ok('3,4,6 + 2癞子 = 顺子34567(癞子补5和7)', enumerateCombos([C3,C4,C6,C7,H5,H5b], null, L).some(x=>x.t==='shunzi'&&x.high===7));
ok('A,3,4,6+2癞子 可成34567和A2345(癞子补缺)，绝无 JQKA2', (() => {
  const cs = enumerateCombos([CA,C3,C4,mkCard(6,3,0),H5,H5b], null, L).filter(x=>x.t==='shunzi');
  return cs.some(x=>x.high===7) && cs.some(x=>x.lowAce) && !cs.some(x=>!x.lowAce && x.high>=15);
})());
// --- 官方规则回归：2 最小、A2345/AA2233/AAA222 合法、连对只限三对、双王对子
ok('2 是最小的牌（官方序 …3>2）：单3压单2、单2压不了A', canBeat({t:'single',rank:3},{t:'single',rank:15},L) && !canBeat({t:'single',rank:15},{t:'single',rank:14},L));
ok('A2345 是合法顺子（A与2相连时A算最小）', (() => {
  const cs = enumerateCombos([CA, mkCard(15,0,0), C3, C4, mkCard(5,0,0)], null, L).filter(x=>x.t==='shunzi');
  return cs.length >= 1 && cs.every(x => x.lowAce || x.high >= 7);
})());
ok('A2345 压不过 34567', !canBeat({t:'shunzi',high:5,lowAce:true},{t:'shunzi',high:7},L));
ok('连对只限三对（不会生成超过6张的连对）', enumerateCombos([mkCard(7,0,0),mkCard(7,1,0),mkCard(8,0,0),mkCard(8,1,0),mkCard(9,0,0),mkCard(9,1,0),mkCard(10,0,0),mkCard(10,1,0),mkCard(11,0,0),mkCard(11,1,0)], null, L).every(x=>x.t!=='liandui'||x.cards.length===6));
ok('连对候选不含2（除非AA2233特型）', !enumerateCombos([mkCard(10,0,0),mkCard(10,2,0),mkCard(11,0,0),mkCard(11,1,0),mkCard(12,0,0),mkCard(12,1,0),mkCard(13,0,0),mkCard(13,1,0),mkCard(14,0,0),mkCard(14,1,0),mkCard(15,0,0),mkCard(15,2,0)], null, L).some(x=>x.t==='liandui'&&x.high===15));
ok('AA2233 是合法三连对', enumerateCombos([CA,mkCard(14,1,0),mkCard(15,0,0),mkCard(15,2,0),C3,S3], null, L).some(x=>x.t==='liandui'&&x.lowAce&&x.len===3));
ok('AAA222 是合法钢板', enumerateCombos([CA,mkCard(14,1,0),mkCard(14,2,0),mkCard(15,0,0),mkCard(15,1,0),mkCard(15,2,0)], null, L).some(x=>x.t==='gangban'&&x.lowAce));
ok('连对必须同连数互压（防 3 连压 5 连）', !canBeat({t:'liandui',high:13,len:3},{t:'liandui',high:11,len:5},L));
ok('双大王是合法对子且最大', (() => {
  const p = enumerateCombos([BJ,BJ], null, L).filter(x=>x.t==='pair');
  return p.length >= 1 && p[0].rank === 18 && !canBeat({t:'pair',rank:14},{t:'pair',rank:18},L);
})());
c = enumerateCombos([C3,S3,D3,H5], null, L).filter(x=>x.t==='bomb');
ok('三个3+癞子 可成炸', c.length >= 1);

// --- 同花顺 vs 炸弹层级
const th = { t:'tonghua', high:9, suit:3 };
const b4 = { t:'bomb', len:4, rank:13 };
const b5 = { t:'bomb', len:5, rank:3 };
const b6 = { t:'bomb', len:6, rank:3 };
ok('同花顺 > 4张炸', canBeat(th, b4, L));
ok('5张炸 < 同花顺', !canBeat(b5, th, L) && canBeat(th, b5, L));
ok('6张炸 > 5张炸', canBeat(b6, b5, L));
ok('四大天王 > 6张炸', canBeat({t:'saturn'}, b6, L));
ok('6张炸 不大于 天王', !canBeat(b6, {t:'saturn'}, L));

// --- 钢板 / 连对
ok('333444+癞子 = 钢板(限定模式)', enumerateCombos([C3,S3,D3,C4,S4,mkCard(4,2,0),H5], 'gangban', L).some(x=>x.t==='gangban'));
ok('纯33344(无癞子)不成钢板', enumerateCombos([C3,S3,D3,C4,S4], 'gangban', L).length === 0);
c = enumerateCombos([C3,S3,C4,S4,C6,S6], null, L).filter(x=>x.t==='liandui' && x.len===3);
ok('33 44 66 不成连对(缺5, 无癞子)', c.length === 0);

// --- 三带对只比三张
ok('三带对 比三张部分', canBeat({t:'trio2',trio:13,pair:3},{t:'trio2',trio:12,pair:14}, L));
ok('三带对 三张同则不能压', !canBeat({t:'trio2',trio:12,pair:14},{t:'trio2',trio:12,pair:3}, L));

// --- 自由出牌 / 跟牌合法性
const hand = [C3,S3,C4,H5,CA,C2,SJ,BJ];
const free = legalPlays(hand, null, L);
ok('自由出牌有候选', free.length > 0);
ok('自由出牌不含无法组成的牌型', free.every(x => x.cards.length <= hand.length));
const follow = legalPlays(hand, {t:'pair', rank:13}, L);
ok('跟对K 必须出对子或炸或同花顺', follow.every(x => x.t==='pair' || x.t==='bomb' || x.t==='saturn' || x.t==='tonghua'));
ok('跟对K 对A能压', follow.some(x => x.t==='pair' && x.rank===14));
ok('跟对K 对3不能压', !follow.some(x => x.t==='pair' && x.rank===3));

// --- 回归：炸弹必须能压普通牌型（用户截图 bug：有 KKKK 却压不了顺子）
const bombHand = [mkCard(13,0,0), mkCard(13,1,0), mkCard(13,2,0), mkCard(13,3,0), C3, S3];   // KKKK + 单3
const straight = { t:'shunzi', high:9, cards:[] };   // 上家顺子 5~9
const vsStraight = legalPlays(bombHand, straight, L);
ok('炸弹能压顺子', vsStraight.some(x => x.t==='bomb' && x.len===4 && x.rank===13));
const liandui = { t:'liandui', high:10, len:4, cards:[] };   // 上家 4连对
const vsLiandui = legalPlays(bombHand, liandui, L);
ok('炸弹能压连对', vsLiandui.some(x => x.t==='bomb' && x.len===4));
ok('顺子候选不含2(JQKA2非法)', !enumerateCombos([mkCard(11,0,0),mkCard(12,0,0),mkCard(13,0,0),mkCard(14,0,0),mkCard(15,0,0)], null, L).some(x=>x.t==='shunzi'));
ok('连对候选不含2(级牌2不进连对)', !enumerateCombos([mkCard(10,0,0),mkCard(10,2,0),mkCard(11,0,0),mkCard(11,1,0),mkCard(12,0,0),mkCard(12,1,0),mkCard(13,0,0),mkCard(13,1,0),mkCard(14,0,0),mkCard(14,1,0),mkCard(15,0,0),mkCard(15,2,0)], null, L).some(x=>x.t==='liandui'&&x.high===15));

// --- 手数估算
ok('手数: 一对 = 1手', estimateHands([C3,S3], L) === 1);
ok('手数: 4张同点 = 1手(炸)', estimateHands([C3,S3,D3,H3], L) === 1);

// --- 所有 combo 的 cards 都不超手牌且无重复
let bad = 0;
for (const combo of legalPlays([C3,S3,C4,C6,C7,C8,C9,CA,H5,SJ,BJ,BJ2,SJ2,H2], null, L)) {
  const set = new Set(combo.cards);
  if (set.size !== combo.cards.length) bad++;
}
ok('无重复用牌', bad === 0);

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);

// --- 对局冒烟：打5，跑20局，不卡死
for (let g=0; g<20; g++){ const G=new GuandanGame({level:5,skill:'normal',onEvent(){}}); let n=0; while(!G.isOver()&&n++<1200){ if(G.turn===0){ const p=legalPlays(G.hands[0], G.lastPlayer===0?null:G.last, 5); if(p.length&&Math.random()<0.8) G.playHuman(p[0].cards); else G.passHuman(); } else G.aiStep(); } ok('第'+g+'局正常结束', n<1200); }
