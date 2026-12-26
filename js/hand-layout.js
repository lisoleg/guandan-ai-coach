/**
 * fix120：手牌自适应几何（华为 Mate7 / 卓易通 高分辨率近方形视口）
 *
 * 旧 render() 把可用宽度写死 `Math.min(hand.clientWidth || 880, 900) - 16`、
 * 牌宽写死 CW=64、每张最多露出 40px：在 1743×1600 这类大视口下，27 张牌
 * 被挤在 900px 内，只露出约 30px，左上角点数+花色被下一张盖住，"牌看不清"。
 * 本模块把档位尺寸与动态重叠提成纯函数，按真实视口宽度与手牌张数计算，
 * 既保证整手牌不出屏，又保证每张露出的点数+花色始终可读；老 WebView 无
 * CSS 变量也能工作。
 */

/** 与 index.html 的 :root / @media 档位逐项一致 */
export function viewportCardTier(vw, vh) {
  if (vh <= 400) return { cw: 38, ch: 52, cornerR: 14, cornerS: 10, minReveal: 22, gapW: 8, pad: 8, corLeft: 3 };
  if (vh <= 460) return { cw: 46, ch: 63, cornerR: 15, cornerS: 10, minReveal: 22, gapW: 10, pad: 12, corLeft: 4 };
  if (vh <= 560 || vw <= 1100) return { cw: 54, ch: 74, cornerR: 18, cornerS: 12, minReveal: 30, gapW: 12, pad: 12, corLeft: 5 };
  if (vw >= 1400 && vh >= 760) return { cw: 84, ch: 116, cornerR: 22, cornerS: 15, minReveal: 46, gapW: 16, pad: 20, corLeft: 7 };
  return { cw: 64, ch: 88, cornerR: 18, cornerS: 12, minReveal: 34, gapW: 12, pad: 16, corLeft: 5 };
}

/** 左上角双行角标（点数 + 花色）需要的横向空间，含左边距 */
export function cornerWidth(tier) {
  const digitW = tier.cornerR * 1.15;   // "10" 按两个窄数字估
  const suitW = tier.cornerS * 0.95;
  return Math.ceil(Math.max(digitW, suitW) + tier.corLeft);
}

/**
 * @param {number} vw 视口宽
 * @param {number} vh 视口高
 * @param {number} n 手牌张数
 * @param {number} gapCount 一键理牌的组间空隙数
 */
export function handLayoutMetrics(vw, vh, n, gapCount = 0) {
  const t = viewportCardTier(vw, vh);
  const avail = Math.max(240, (vw || 1280) - t.pad);
  const cnt = Math.max(1, n || 1);
  const gaps = Math.max(0, gapCount || 0);
  const maxReveal = Math.round(t.cw * 0.68);
  const minReadable = cornerWidth(t);
  const revealFor = (g) => cnt > 1
    ? Math.floor((avail - t.cw - gaps * g) / (cnt - 1))
    : maxReveal;
  let gapW = t.gapW;
  let reveal = Math.min(maxReveal, revealFor(gapW));
  // 空间紧张：先压缩组间空隙，保住每张牌的"点数 + 花色"可读性
  if (reveal < minReadable && gaps > 0) {
    gapW = Math.max(0, Math.floor((avail - t.cw - (cnt - 1) * minReadable) / gaps));
    reveal = Math.min(maxReveal, revealFor(gapW));
  }
  if (reveal < minReadable) reveal = Math.max(18, Math.min(minReadable, revealFor(0)));
  reveal = Math.max(18, Math.min(maxReveal, reveal));
  const mlIn = +(reveal - t.cw).toFixed(1);
  const mlGap = +(reveal - t.cw + gapW).toFixed(1);
  const total = t.cw + (cnt - 1) * reveal + gaps * gapW;
  return { ...t, avail, reveal, gapW, mlIn, mlGap, total, minReadable, fits: total <= avail + 1 };
}
