/**
 * fix117：老 Android WebView（华为 Mate7 / Chromium ≤83）布局兼容垫片。
 *
 * 华为 Mate7 的系统 WebView 通常停在 Chromium 51~80：
 *   - 不支持 inset（Chromium 87+） → 全屏覆盖层塌陷
 *   - 不支持 flex gap（Chromium 84+） → 所有弹性容器子项贴死，
 *     且老内核 CSSOM 会直接丢弃 gap 声明，运行时读不到间距
 *   - 不支持 env()（Chromium 69+） → 安全区 padding 声明被整条丢弃
 *   - 不支持 CSS 变量（Chromium 49 以下） → 牌面/按钮尺寸失效
 * 前两项与后两项的静态字面量兜底已写进 index.html；本模块用显式间距表
 * 把 flex gap 翻译成 `> * + *` 的 margin，保证老内核间距不丢。
 * 现代浏览器直接返回 false，不注入任何补丁。
 */

const VAR_RE = /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/g;

/** 当前档位变量值（与 index.html 的 :root / 媒体查询逐项一致） */
export function viewportVars(h, w = 9999) {
  if (h <= 400) return {
    '--cw': '38px', '--ch': '52px', '--cov': '-15px', '--crk': '15px', '--cstl': '19px',
    '--cst': '10px', '--cmid': '16px', '--handmin': '58px', '--hwpad': '36px 4px 2px',
    '--barfw': '12px', '--barpw': '5px 12px', '--barmw': '78px', '--bargap': '8px',
  };
  if (h <= 460) return {
    '--cw': '46px', '--ch': '63px', '--cov': '-17px', '--crk': '18px', '--cstl': '24px',
    '--cst': '12px', '--cmid': '20px', '--handmin': '82px', '--hwpad': '48px 6px 4px',
    '--barfw': '14px', '--barpw': '7px 16px', '--barmw': '96px', '--bargap': '10px',
  };
  if (h <= 560 || w <= 1100) return {
    '--cw': '54px', '--ch': '74px', '--cov': '-20px', '--crk': '21px', '--cstl': '28px',
    '--cst': '14px', '--cmid': '23px', '--handmin': '96px', '--hwpad': '58px 6px 4px',
    '--barfw': '16px', '--barpw': '9px 20px', '--barmw': '110px', '--bargap': '14px',
  };
  return { '--bargap': '22px' };
}

/**
 * 与 index.html 所有 `display:flex` + `gap` 规则一一对应。
 * 格式：[selector, gap值（支持 var(--name)），方向 column|row]
 * test/probe-v118.mjs 会逐条交叉校验 CSS 源码，防止漂移。
 */
export const LEGACY_GAP_MAP = [
  ['header', '8px', 'row'],
  ['.badge', '5px', 'row'],
  ['.zone', '5px', 'column'],
  ['.player', '8px', 'row'],
  ['#tip .think', '3px', 'column'],
  ['#tip .think .step', '7px', 'row'],
  ['#arrTips', '6px', 'row'],
  ['#suitL', '8px', 'row'],
  ['#setup', '14px', 'column'],
  ['#adCover', '4px', 'column'],
  ['#adCover .ad-mock', '8px', 'row'],
  ['#history .hsrow', '10px', 'row'],
  ['#history .hsbtns', '6px', 'row'],
  ['#overPanel', '8px', 'column'],
  ['#overBtns', '10px', 'row'],
  ['.rp-part', '6px', 'row'],
  ['.rv-tags', '5px', 'row'],
  ['.rv-mistake', '8px', 'row'],
  ['#rpHead', '10px', 'row'],
  ['#rpBoard', '5px', 'column'],
  ['.rp-seat', '6px', 'row'],
  ['.rp-seat .who', '2px', 'column'],
  ['#rpMid', '5px', 'column'],
  ['#rpBar', '5px', 'column'],
  ['#rpBtns', '8px', 'row'],
  ['.rv-left', '4px', 'column'],
  ['.rv-left .row', '6px', 'row'],
  ['.skillrow', '8px', 'row'],
  ['.skillrow label', '6px', 'column'],
  ['#bar', 'var(--bargap)', 'row'],
];

/** 超矮档（max-height:400px）对间距表的覆写，须与 index.html 该档规则逐条一致 */
export const LEGACY_GAP_OVERRIDES = {
  'max-height:400px': { '#setup': '8px', '.player': '5px' },
};

export function effectiveGapEntries(h, w = 9999) {
  const ov = h <= 400 ? LEGACY_GAP_OVERRIDES['max-height:400px'] : {};
  return LEGACY_GAP_MAP.map(([sel, gap, dir]) => [sel, ov[sel] || gap, dir]);
}

function resolveGap(raw, vars) {
  const resolved = String(raw || '').replace(VAR_RE, (m, name, fallback) => vars[name] || fallback || '0px');
  return resolved === '0px' || resolved === '0' ? '' : resolved;
}

/**
 * 把间距表翻译成老内核 gap → margin 规则。纯函数，便于静态探针验证。
 * @param {Array<[string,string,string]>} entries
 * @param {Record<string,string>} vars 当前档位变量值
 * @returns {string}
 */
export function buildLegacyGapCss(entries = LEGACY_GAP_MAP, vars = {}) {
  const out = [];
  for (const [sel, raw, dir] of entries) {
    const gap = resolveGap(raw, vars);
    if (!gap) continue;
    out.push(`${sel} > * + *{margin-${dir === 'column' ? 'top' : 'left'}:${gap}!important}`);
  }
  return out.join('\n');
}

export function detectLegacyCss(win) {
  const sup = win && win.CSS && typeof win.CSS.supports === 'function'
    ? (p, v) => win.CSS.supports(p, v)
    : () => false;
  return {
    gap: !sup('gap', '1px'),
    inset: !sup('inset', '0px'),
    env: !sup('padding', 'env(safe-area-inset-bottom)'),
    vars: !sup('width', 'var(--cw)'),
  };
}

/**
 * 在老内核上注入 gap 垫片；现代内核直接返回 false。
 * @returns {boolean} 是否应用了兼容补丁
 */
export function applyLegacyCompat(doc = typeof document !== 'undefined' ? document : null,
                                  win = typeof window !== 'undefined' ? window : null) {
  if (!doc || !win) return false;
  const legacy = detectLegacyCss(win);
  if (!legacy.gap && !legacy.inset && !legacy.env && !legacy.vars) return false;

  doc.documentElement.className += ' legacy-css';
  let patch = doc.getElementById('legacyGapPatch');
  if (!patch) {
    patch = doc.createElement('style');
    patch.id = 'legacyGapPatch';
    doc.head.appendChild(patch);
  }
  const sync = () => {
    const h = win.innerHeight || 480;
    const w = win.innerWidth || 640;
    if (legacy.gap) {
      patch.textContent = buildLegacyGapCss(effectiveGapEntries(h, w), viewportVars(h, w));
    }
    // 老 WebView 的 100vh 在虚拟导航栏下可能溢出，按实际可视高兜底。
    // fix121：不能把 height 写死——矮横屏下内容高于视口时会被裁掉、既看不到牌桌
    // 也没有滚动条；改为 min-height 保底 + height:auto，内容放不下时整页可滚。
    if (legacy.env || legacy.inset) {
      doc.body.style.height = 'auto';
      doc.body.style.minHeight = h + 'px';
    }
  };
  sync();
  win.addEventListener('resize', sync);
  win.addEventListener('orientationchange', () => setTimeout(sync, 120));
  return true;
}
