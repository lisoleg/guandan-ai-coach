/**
 * fix110：原生外壳行为（Android 实体返回键、防误触退出）
 * 只在 Capacitor 原生环境生效；网页端直接跳过。
 */

function toast(msg) {
  const d = typeof document !== 'undefined' ? document : null;
  if (!d || !d.body) return;
  let el = d.getElementById('nativeToast');
  if (!el) {
    el = d.createElement('div');
    el.id = 'nativeToast';
    el.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);'
      + 'background:rgba(5,12,24,.92);color:#ffe082;border:1px solid rgba(212,175,55,.5);'
      + 'border-radius:16px;padding:6px 16px;font-size:12px;z-index:99;pointer-events:none;'
      + 'transition:opacity .25s;white-space:nowrap';
    d.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = '1';
  clearTimeout(el.__t);
  el.__t = setTimeout(() => { el.style.opacity = '0'; }, 1500);
}

export function initNativeShell() {
  const Cap = typeof globalThis !== 'undefined' ? globalThis.Capacitor : undefined;
  if (!Cap) return false;
  let native = false;
  try {
    native = typeof Cap.isNativePlatform === 'function'
      ? Cap.isNativePlatform()
      : (typeof Cap.getPlatform === 'function' && Cap.getPlatform() !== 'web');
  } catch { native = false; }
  if (!native) return false;
  const d = typeof document !== 'undefined' ? document : null;
  if (!d) return false;

  let App = null;
  try { App = Cap.Plugins ? Cap.Plugins.App : null; } catch { App = null; }
  if (!App || typeof App.addListener !== 'function') return false;

  let lastBack = 0;
  const shown = (id) => {
    const el = d.getElementById(id);
    if (!el) return false;
    try { return getComputedStyle(el).display !== 'none'; } catch { return el.style.display !== 'none'; }
  };

  const onBack = () => {
    try {
      if (shown('replay') && typeof window.closeReplay === 'function') { window.closeReplay(); return; }
      if (shown('tipsBox') && typeof window.closeTips === 'function') { window.closeTips(); return; }
      if (shown('history') && typeof window.closeHistory === 'function') { window.closeHistory(); return; }
      const review = d.getElementById('review');
      if (review && review.style.display && review.style.display !== 'none') { review.style.display = 'none'; return; }
      const setup = d.getElementById('setup');
      if (setup && setup.style.display === 'none' && typeof window.backToSetup === 'function') {
        window.backToSetup();
        return;
      }
      const now = Date.now();
      if (now - lastBack < 2000) {
        if (typeof App.exitApp === 'function') Promise.resolve(App.exitApp()).catch(() => {});
      } else {
        lastBack = now;
        toast('再按一次返回键退出');
      }
    } catch { /* 返回键异常绝不打断对局 */ }
  };

  try { Promise.resolve(App.addListener('backButton', onBack)).catch(() => {}); } catch {}
  window.__nativeShell = true;
  return true;
}
