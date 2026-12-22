/**
 * fix110：封面计费广告（Google AdMob，经 Capacitor 原生桥接）
 *
 * 1. 零裸模块导入：只通过 window.Capacitor.Plugins.AdMob 调原生插件，
 *    网页端（无 Capacitor）自动降级为「无广告」，不影响现有网页版与测试。
 * 2. 广告位集中配置：testMode=true 用 Google 官方测试广告位（不产生收入、不违规）；
 *    上架前把 testMode 改 false，并填入自己的生产广告位 ID。
 * 3. 频控：开屏（App Open）与插屏都有冷却时间；封面 Banner 只在封面显示，开局立即隐藏。
 * 4. 原生调用全部吞异常（广告失败绝不影响对局），并导出测试辅助函数供探针单测。
 */

export const AD_CONFIG = {
  enabled: true,
  testMode: true,
  prod: {
    android: {
      banner: 'ca-app-pub-0000000000000000/0000000001',
      interstitial: 'ca-app-pub-0000000000000000/0000000002',
      appOpen: 'ca-app-pub-0000000000000000/0000000003',
    },
    ios: {
      banner: 'ca-app-pub-0000000000000000/0000000011',
      interstitial: 'ca-app-pub-0000000000000000/0000000012',
      appOpen: 'ca-app-pub-0000000000000000/0000000013',
    },
  },
  placements: { coverBanner: true, appOpen: true, interstitial: true },
  frequency: { appOpenGapMs: 14400000, interstitialGapMs: 180000 },
};

export const TEST_ADS = {
  android: {
    banner: 'ca-app-pub-3940256099942544/6300978111',
    interstitial: 'ca-app-pub-3940256099942544/1033173712',
    appOpen: 'ca-app-pub-3940256099942544/9257395921',
  },
  ios: {
    banner: 'ca-app-pub-3940256099942544/2934735716',
    interstitial: 'ca-app-pub-3940256099942544/4411468910',
    appOpen: 'ca-app-pub-3940256099942544/5575463023',
  },
};

const LS_OPEN = 'gdAdLastOpen';
const LS_INTER = 'gdAdLastInter';

const store = {
  get(k) { try { return typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null; } catch { return null; } },
  set(k, v) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(k, String(v)); } catch { /* 隐私模式忽略 */ } },
};

/** 广告位 ID 格式校验；占位 0 串视为未配置 */
export function adIdValid(id) {
  return typeof id === 'string' && /^ca-app-pub-\d{16}\/\d{10}$/.test(id) && !/^ca-app-pub-0{16}\//.test(id);
}

/** 当前平台与原生插件（网页端返回 null） */
export function getNative() {
  const Cap = typeof globalThis !== 'undefined' ? globalThis.Capacitor : undefined;
  if (!Cap) return null;
  try {
    if (typeof Cap.isNativePlatform === 'function' && !Cap.isNativePlatform()) return null;
    if (typeof Cap.getPlatform === 'function' && Cap.getPlatform() === 'web') return null;
  } catch { return null; }
  let AdMob = null;
  try { AdMob = Cap.Plugins ? Cap.Plugins.AdMob : null; } catch { AdMob = null; }
  let platform = 'unknown';
  try { platform = typeof Cap.getPlatform === 'function' ? Cap.getPlatform() : 'unknown'; } catch {}
  return { Cap, AdMob, platform };
}

/** 取对应平台、对应广告位的 ID；未配置或无效返回 null */
export function resolveAdId(kind, platformOverride) {
  const platform = platformOverride || (getNative() ? getNative().platform : 'android');
  const key = platform === 'ios' ? 'ios' : 'android';
  const id = AD_CONFIG.testMode ? TEST_ADS[key][kind] : AD_CONFIG.prod[key][kind];
  return adIdValid(id) ? id : null;
}

function doc() {
  return typeof document !== 'undefined' ? document : null;
}

const state = {
  initPromise: null,
  ready: false,
  mock: false,
  bannerShown: false,
  appOpenShown: false,
  lastError: null,
};

export function getAdState() {
  const n = getNative();
  return { ...state, native: !!n, platform: n ? n.platform : 'web', config: AD_CONFIG };
}

/** 网页端占位预览开关：URL 带 ?adtest=1 或 localStorage.gdAdMock=1 */
export function wantsMock() {
  try {
    if (typeof location !== 'undefined' && /[?&]adtest=1(?:&|$)/.test(String(location.search || ''))) return true;
  } catch {}
  try { return store.get('gdAdMock') === '1'; } catch {}
  return false;
}

function applyCover(on, showSlot) {
  const d = doc();
  if (!d) return;
  const setup = d.getElementById('setup');
  const slot = d.getElementById('adCover');
  if (setup) setup.classList.toggle('has-cover-ad', !!on);
  if (slot) slot.classList.toggle('on', !!on && !!showSlot);
}

/** 初始化（幂等）。返回是否原生广告可用；网页端返回 false */
export function initAds() {
  if (state.initPromise) return state.initPromise;
  if (!AD_CONFIG.enabled) {
    state.mock = false;
    state.initPromise = Promise.resolve(false);
    return state.initPromise;
  }
  const native = getNative();
  if (!native || !native.AdMob || typeof native.AdMob.initialize !== 'function') {
    state.mock = wantsMock();
    state.initPromise = Promise.resolve(false);
    return state.initPromise;
  }
  state.initPromise = (async () => {
    try {
      await native.AdMob.initialize({
        initializeForTesting: !!AD_CONFIG.testMode,
        testingDevices: [],
      });
      state.ready = true;
      return true;
    } catch (e) {
      state.lastError = String((e && e.message) || e);
      return false;
    }
  })();
  return state.initPromise;
}

/** 在封面显示 Banner 广告（原生端走 AdMob；网页端 ?adtest=1 显示占位条） */
export function showCoverAd() {
  if (!AD_CONFIG.enabled || !AD_CONFIG.placements.coverBanner) return Promise.resolve(false);
  if (state.mock) {
    applyCover(true, true);
    return Promise.resolve(false);
  }
  const native = getNative();
  const adId = resolveAdId('banner');
  if (!native || !native.AdMob || !adId) {
    applyCover(false, false);
    return Promise.resolve(false);
  }
  applyCover(true, false);
  if (state.bannerShown) return Promise.resolve(true);
  state.bannerShown = true;
  try {
    return Promise.resolve(native.AdMob.showBanner({
      adId,
      isTesting: !!AD_CONFIG.testMode,
      position: 'BOTTOM_CENTER',
      adSize: 'ADAPTIVE_BANNER',
      margin: 0,
    })).then(() => true).catch(e => {
      state.lastError = String((e && e.message) || e);
      state.bannerShown = false;
      return false;
    });
  } catch (e) {
    state.bannerShown = false;
    state.lastError = String((e && e.message) || e);
    return Promise.resolve(false);
  }
}

/** 离开封面（开局）时隐藏 Banner，避免遮挡牌桌 */
export function hideCoverAd() {
  applyCover(false, false);
  const native = getNative();
  if (native && native.AdMob && state.bannerShown) {
    state.bannerShown = false;
    try { Promise.resolve(native.AdMob.hideBanner()).catch(() => {}); } catch {}
  }
  return true;
}

/** 开屏广告（App Open）：冷启动封面展示，带频控；网页端直接跳过 */
export async function maybeShowAppOpen(now = Date.now()) {
  if (!AD_CONFIG.enabled || !AD_CONFIG.placements.appOpen) return false;
  const native = getNative();
  if (!native || !native.AdMob) return false;
  if (state.appOpenShown) return false;
  const last = Number(store.get(LS_OPEN) || 0);
  if (last && now - last < AD_CONFIG.frequency.appOpenGapMs) return false;
  const adId = resolveAdId('appOpen');
  if (!adId || typeof native.AdMob.loadAppOpen !== 'function') return false;
  state.appOpenShown = true;
  store.set(LS_OPEN, now);
  try {
    await native.AdMob.loadAppOpen({ adId });
    await native.AdMob.showAppOpen({ adId });
    return true;
  } catch (e) {
    state.lastError = String((e && e.message) || e);
    return false;
  }
}

/** 局间插屏（增益位）：对局结束点「下一局」时调用，带频控；网页端跳过 */
export async function maybeShowInterstitial(now = Date.now()) {
  if (!AD_CONFIG.enabled || !AD_CONFIG.placements.interstitial) return false;
  const native = getNative();
  if (!native || !native.AdMob) return false;
  const last = Number(store.get(LS_INTER) || 0);
  if (last && now - last < AD_CONFIG.frequency.interstitialGapMs) return false;
  const adId = resolveAdId('interstitial');
  if (!adId || typeof native.AdMob.prepareInterstitial !== 'function') return false;
  store.set(LS_INTER, now);
  try {
    await native.AdMob.prepareInterstitial({ adId, isTesting: !!AD_CONFIG.testMode });
    await native.AdMob.showInterstitial({ adId });
    return true;
  } catch (e) {
    state.lastError = String((e && e.message) || e);
    return false;
  }
}

/** 测试辅助：清空模块内状态与频控记录（仅探针使用） */
export function __resetAdsForTest() {
  state.initPromise = null;
  state.ready = false;
  state.mock = false;
  state.bannerShown = false;
  state.appOpenShown = false;
  state.lastError = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LS_OPEN);
      localStorage.removeItem(LS_INTER);
    }
  } catch {}
}

export const __test = { adIdValid, resolveAdId, applyCover, state };
