/**
 * fix132（2026-12-29，用户「只剩0张这种说法不如说没有了」）：
 * 剩牌数归零时，用户看到的人话是「没有了」，不是「只剩0张 / 还剩0张 / 0张」。
 * 两道防线：① 源头用 cardsLeftText(n) 生成文案；② 出口用 polishZeroCards(s)
 * 兜底净化，保证任何模块拼接出的「只剩 0 张」都不会漏到界面上。
 */

/** 剩牌数说法：n>0 →「3 张」；否则 →「没有了」 */
export function cardsLeftText(n) {
  return Number.isFinite(n) && n > 0 ? `${n} 张` : '没有了';
}

/** 把已拼好的文案里任何「只剩/还剩/就剩/剩 0 张」「（0 张）」归一成「没有了」 */
export function polishZeroCards(s) {
  if (typeof s !== 'string') return s;
  return s
    .replace(/(只剩|还剩|就剩|剩)[ \t]*0[ \t]*张(?:了)?/g, '没有了')
    .replace(/[（(][ \t]*0[ \t]*张[ \t]*[）)]/g, '（没有了）');
}

/** 递归净化一个文案对象里所有字符串（text/why/story/plain/deductions 等） */
export function polishZeroIn(obj, depth = 0) {
  if (depth > 4 || obj == null) return obj;
  if (typeof obj === 'string') return polishZeroCards(obj);
  if (Array.isArray(obj)) return obj.map(x => polishZeroIn(x, depth + 1));
  if (typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = polishZeroIn(v, depth + 1);
    return out;
  }
  return obj;
}
