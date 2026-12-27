/* probe-v120（2026-12-27，fix120 · Mate7 卓易通大屏"牌看不清/顶栏裁切"防复发）
 *
 * 根因：render() 把可用宽度写死 ≤900px、牌宽写死 CW=64、露出上限 40px，
 * 在 1743×1600 这类大视口下 27 张牌被挤在 900px 内、点数花色被压住；
 * header 无 flex-wrap 且 #cheatBtn 缺 white-space:nowrap，被 flex 挤成竖排并裁掉右侧按钮。
 *
 * 用法：node test/probe-v120.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { viewportCardTier, cornerWidth, handLayoutMetrics } from '../js/hand-layout.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const css = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
let pass = 0, fail = 0;
const check = (name, fn) => {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name} —— ${e.message}`); }
};
const assert = (c, m) => { if (!c) throw new Error(m || 'assert'); };

check('ITEM-U1 大屏档 + 各档牌面尺寸/角标字号与 JS 几何表一致', () => {
  const big = css.match(/@media\s*\(min-width:1400px\)\s*and\s*\(min-height:760px\)\s*\{([\s\S]*?)\n\}/);
  assert(big, '缺大屏高分辨率档');
  const body = big[1];
  const card = body.match(/\.card\{width:(\d+)px;height:(\d+)px/);
  assert(card, '大屏档缺 .card 尺寸');
  const t = viewportCardTier(1743, 1600);
  assert(+card[1] === t.cw && +card[2] === t.ch, `大屏档 CSS ${card[1]}×${card[2]} 与 JS ${t.cw}×${t.ch} 不一致`);
  for (const [sel, prop, key] of [
    ['.card .cor .r', 'font-size', 'cornerR'],
    ['.card .cor .s', 'font-size', 'cornerS'],
  ]) {
    const m = body.match(new RegExp(sel.replace('.', '\\.') + '\\{[^}]*' + prop + ':(\\d+)px'));
    assert(m && +m[1] === t[key], `${sel} ${prop} 与 JS ${key} 不一致`);
  }
  // 其余四档 CSS card 宽高与 JS 表逐项一致
  for (const [vw, vh, media] of [
    [640, 360, /@media\s*\(max-height:400px\)\s*\{([\s\S]*?)\n\}/],
    [640, 420, /@media\s*\(max-height:460px\)\s*\{([\s\S]*?)\n\}/],
    [900, 600, /@media\s*\(max-width:1100px\),\(max-height:560px\)\s*\{([\s\S]*?)\n\}/],
    [1280, 720, null],
  ]) {
    const exp = viewportCardTier(vw, vh);
    const m = media ? css.match(media)[1].match(/\.card\{width:(\d+)px;height:(\d+)px/)
      : css.match(/\.card\{width:(\d+)px;width:var\(--cw\);height:(\d+)px/);
    assert(m && +m[1] === exp.cw && +m[2] === exp.ch, `${vw}×${vh} 档 CSS 与 JS 不一致`);
  }
  assert(+big[1].match(/\.card \.cor \.r\{font-size:(\d+)px/)[1] >= 20, '大屏角标数字不够大');
  assert(+big[1].match(/#tip\{font-size:(\d+)px/)[1] >= 14, '大屏提示字号不够大');
  assert(+big[1].match(/#bar button\{min-width:150px;padding:13px 30px;font-size:(\d+)px/)[1] >= 20, '大屏操作按钮字号不够大');
  /* fix124：理牌建议条已移除，大屏档不得残留 #arrTips / .sug chip 规则 */
  assert(!/#arrTips/.test(big[1]) && !/^\s*\.sug\{/m.test(big[1]), '大屏档仍残留已移除的理牌建议条样式');
});

check('ITEM-U2 全视口 27 张手牌不出屏且点数+花色可读', () => {
  for (const [vw, vh] of [[1743, 1600], [1920, 1080], [1280, 720], [1000, 900], [900, 600], [640, 420], [640, 360]]) {
    for (const gaps of [0, 6, 10]) {
      const m = handLayoutMetrics(vw, vh, 27, gaps);
      assert(m.fits, `${vw}×${vh} gaps=${gaps} 手牌总宽 ${m.total} > 可用 ${m.avail}`);
      assert(m.reveal >= m.minReadable && m.reveal >= cornerWidth(m),
        `${vw}×${vh} 露出 ${m.reveal}px < 角标宽度 ${cornerWidth(m)}px（花色会被压住）`);
      assert(m.mlIn < 0 && m.mlGap >= m.mlIn, '负边距/组间留隙异常');
    }
  }
  const big = handLayoutMetrics(1743, 1600, 27, 10);
  assert(big.cw >= 80 && big.reveal >= 50, `大屏牌面/露出仍偏小：${big.cw}×${big.ch} reveal=${big.reveal}`);
});

check('ITEM-U3 render() 使用视口自适应几何，取消 900px 上限并响应窗口变化', () => {
  assert(/import \{ handLayoutMetrics \} from '\.\/js\/hand-layout\.js'/.test(html), '未引入手牌几何模块');
  assert(/handLayoutMetrics\(window\.innerWidth, window\.innerHeight, n, gapCount\)/.test(html),
    'render() 未按真实视口计算手牌重叠');
  assert(!/Math\.min\(hand\.clientWidth \|\| 880, 900\)/.test(html), '仍残留 900px 可用宽度上限');
  assert(!/const CW = 64/.test(html), '仍残留牌宽写死 64');
  assert(/window\.addEventListener\('resize', __relayout\)/.test(html), '缺 resize 重排');
  assert(/window\.addEventListener\('orientationchange'/.test(html), '缺横竖屏切换重排');
});

check('ITEM-U4 顶栏可换行、按钮不竖排不裁切，小屏紧凑', () => {
  const header = css.match(/header\{([^}]*)\}/);
  assert(header && /flex-wrap:wrap/.test(header[1]), '顶栏缺 flex-wrap:wrap');
  const baseCss = css.slice(0, css.indexOf('@media'));
  const nowrapRule = baseCss.match(/(#btnTips,#trkBtn,#cheatBtn,#aiBtn,#sfxBtn)\{([^}]*)\}/);
  assert(nowrapRule && /white-space:nowrap/.test(nowrapRule[2]), '顶栏按钮缺 nowrap 兜底');
  for (const id of ['#btnTips', '#trkBtn', '#cheatBtn', '#aiBtn', '#sfxBtn']) {
    assert(nowrapRule[1].includes(id), `${id} 未加 nowrap（会被挤成竖排）`);
  }
  assert(/#memline\{[^}]*min-width:48px/.test(css), '#memline 缺 min-width');
  assert((css.match(/header\{padding:|header\{font-size:/g) || []).length >= 3, '矮屏档缺顶栏紧凑规则');
});

check('ITEM-U5 手牌几何模块已接入 WebView 构建清单', () => {
  assert(existsSync(join(ROOT, 'js/hand-layout.js')), '缺 js/hand-layout.js');
  const build = readFileSync(join(ROOT, 'scripts/build-mobile-www.mjs'), 'utf8');
  assert(build.includes("'js/hand-layout.js'"), 'build-mobile-www 清单漏手牌几何模块');
});

console.log(`\nprobe-v120：${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
