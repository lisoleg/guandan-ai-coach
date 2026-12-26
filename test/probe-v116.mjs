/* probe-v116（2026-12-26，fix115/116 · 用户三图反馈「先打2留下两个炸弹，用同花顺收」
 *   + 「Android 缺省横屏并适配不同分辨率」+「零网络 SDK 直连构建」）
 *
 * 场景 H：打2（lv=15），9 张 = ♦同花顺8-Q + 对级牌2（黑桃/梅花，非逢人配）
 *   + 对J；外面王与级牌2全见（unseenBeaterCount===0）；对手最少 3 张。
 *   同花顺 / 对级牌2 / 对J 都是 after=2（同样 3 手走完），残局豁免 hardLeadEarly
 *   且 endTonghuaLead +70 会把同花顺顶成首选——把终极资产当开场炮。
 * 修复：自由领出存在必赢级牌单/对（外面无王无更大级牌）且领它手数不吃亏时，
 *   炸弹级资产（同花顺/炸/天王）不得当开场炮，assetNotOpener 硬否决并抬级牌。
 *   若领炸严格省手数（after 更少）或炸完即走（after=0），不拦。
 *
 * 用法：node test/probe-v116.mjs
 */
import { readFileSync } from 'node:fs';
import * as C from '../guandan-core.js';
import * as B from '../coach/brain.js';
import { createMemory } from '../guandan-partner.js';
import { createMatchLog } from '../guandan-log.js';

const mk = (r, s, d = 0) => C.mkCard(r, s, d);
const LV = 15;
const tier = (c) => c.t === 'saturn' ? 5 : c.t === 'bomb' ? (c.len >= 6 ? 4 : c.len === 5 ? 2 : 1) : c.t === 'tonghua' ? 3 : 0;
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const build = (hand, counts) => {
  const seen = new Array(196).fill(0);
  for (const c of hand) seen[c]++;
  for (let d = 0; d < 2; d++) for (let s = 0; s < 6; s++) seen[mk(16, s, d)] = 1;
  for (let d = 0; d < 2; d++) for (let s = 0; s < 4; s++) seen[mk(15, s, d)] = 1;
  return {
    myHand: hand, mySeat: 0, partnerSeat: 2, last: null, lastPlayer: null,
    counts, totalLeft: hand.length + counts[1] + counts[2] + counts[3],
    seen, level: LV, passes: [],
    log: createMatchLog(0, LV), mem: createMemory(LV, 0, hand),
  };
};
const HD = [mk(8, 2), mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2),
  mk(15, 0), mk(15, 3), mk(11, 0), mk(11, 1)];
const HI = [mk(8, 2), mk(9, 2), mk(10, 2), mk(11, 2), mk(12, 2),
  mk(6, 0), mk(6, 1), mk(6, 2), mk(15, 1), mk(15, 0)];
const item = (f) => (B.__dbg.last?.scored || []).find(x => (x.facts || []).some(f));

check('ITEM-K1 同花顺不当开场炮：必赢级牌对在手且手数持平时被 assetNotOpener 硬否决', () => {
  const r = B.advise(build(HD, [9, 3, 4, 3]));
  const th = item(x => x.k === 'assetNotOpener');
  if (!th) throw new Error('同花顺未带 assetNotOpener 剪枝');
  if (th.keep !== false) throw new Error('assetNotOpener 未设 keep=false');
  if (tier(th.p) <= 0) throw new Error('assetNotOpener 误剪非炸弹级资产');
  if (r.pass) throw new Error('不该劝不要');
  const txt = C.comboText(r.combo, LV);
  if (txt.includes('同花顺')) throw new Error(`仍把同花顺当开场炮：${txt}`);
});

check('ITEM-K2 必赢级牌对抬分只入账一次（不变量须在 for 循环外）', () => {
  B.advise(build(HD, [9, 3, 4, 3]));
  const lv = item(x => x.k === 'lvSingleOpensCollect');
  if (!lv) throw new Error('必赢级牌对未抬分');
  const n = (lv.why || []).filter(w => w.includes('先打必赢的级牌')).length;
  if (n !== 1) throw new Error(`必赢级牌抬分理由出现 ${n} 次，不变量误放进 scored 循环内`);
});

check('ITEM-K3 手数严格更省时不误伤：领炸 after 更少仍可做首选', () => {
  const r = B.advise(build(HI, [9, 4, 4, 4]));
  const th = (B.__dbg.last?.scored || []).find(x => x.p.t === 'tonghua');
  if (!th) throw new Error('缺同花顺候选');
  if (th.after > 1) throw new Error('场景构造失效');
  if (th.keep === false) throw new Error('领同花顺严格省手数时仍被剪枝');
  if (C.comboText(r.combo, LV) !== '同花顺→Q') throw new Error('省手数时首选应仍为同花顺');
});

check('ITEM-K4 不同对手牌数下都不拿同花顺开场（必赢级牌在手、手数不省）', () => {
  for (const counts of [[9, 3, 4, 3], [9, 7, 10, 9]]) {
    const r = B.advise(build(HD, counts));
    if (r.pass) throw new Error('不该劝不要');
    const txt = C.comboText(r.combo, LV);
    if (txt.includes('同花顺')) throw new Error(`counts=${counts} 仍先领同花顺：${txt}`);
    if (tier(r.combo) > 0) throw new Error(`counts=${counts} 仍把炸弹级资产当开场炮：${txt}`);
  }
});

check('ITEM-K5 Android 缺省横屏 + 三档分辨率适配 CSS 落地', () => {
  const mf = readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8');
  if (!mf.includes('android:screenOrientation="sensorLandscape"')) throw new Error('未设 sensorLandscape');
  const html = readFileSync('index.html', 'utf8');
  if (!html.includes('viewport-fit=cover')) throw new Error('未加 viewport-fit=cover');
  if (!html.includes('safe-area-inset-left') || !html.includes('safe-area-inset-bottom')) throw new Error('未适配刘海/底部安全区');
  if (!html.includes('--cw:') || !html.includes('@media (max-height:460px)')) throw new Error('牌面参数化/矮屏档缺失');
});

check('ITEM-K6 零网络 SDK 直连构建脚本与三端版本一致（读 package.json）', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const gradle = readFileSync('android/app/build.gradle', 'utf8');
  const pbx = readFileSync('ios/App/App.xcodeproj/project.pbxproj', 'utf8');
  const mob = readFileSync('test/test-mobile.mjs', 'utf8');
  /* fix120：版本唯一口径在 package.json，探针不可写死具体版本号（每次 bump 都会误报） */
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('package.json 版本格式非法');
  if (!/versionCode \d+/.test(gradle) || !gradle.includes(`versionName "${pkg.version}"`)) throw new Error('Android 版本不一致');
  if (!pbx.includes(`MARKETING_VERSION = ${pkg.version};`)) throw new Error('iOS 版本不一致');
  if (!mob.includes('VERSION = JSON.parse(read(\'package.json\'))')) throw new Error('test-mobile 版本唯一口径丢失');
  const script = readFileSync('build_apk_direct.py', 'utf8');
  for (const k of ['aapt.exe', 'zipalign.exe', 'apksigner.bat', 'JBR_HOME', 'patch_axml', 'screenOrientation']) {
    if (!script.includes(k)) throw new Error(`直连构建脚本缺 ${k}`);
  }
});

console.log(`\nprobe-v116：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
