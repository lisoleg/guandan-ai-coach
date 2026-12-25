// fix110: mobile shell + cover ads wiring probe (no browser needed)
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
/* fix114：版本唯一口径取 package.json，避免 bump 版本后双端探针硬编码漂移 */
const VERSION = JSON.parse(read('package.json')).version;
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
};

const ads = await import('../js/ads.js');
let pass = 0;
let fail = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('PASS ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + ' :: ' + (e && e.message)); }
}

function fakeAdMob(reject) {
  const calls = [];
  const maybeReject = async (name) => { if (reject) throw new Error('ad fail: ' + name); };
  globalThis.Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    Plugins: {
      AdMob: {
        initialize: async (o) => { calls.push(['init', o]); },
        showBanner: async (o) => { calls.push(['showBanner', o]); await maybeReject('banner'); },
        hideBanner: async () => { calls.push(['hideBanner']); await maybeReject('hide'); },
        loadAppOpen: async (o) => { calls.push(['loadAppOpen', o]); await maybeReject('loadOpen'); },
        showAppOpen: async (o) => { calls.push(['showAppOpen', o]); },
        prepareInterstitial: async (o) => { calls.push(['prepareInterstitial', o]); await maybeReject('prepare'); },
        showInterstitial: async (o) => { calls.push(['showInterstitial', o]); },
      },
    },
  };
  return calls;
}

await check('S1 ad unit config and validation', () => {
  if (ads.AD_CONFIG.testMode !== true) throw new Error('testMode must default true');
  for (const p of ['android', 'ios']) {
    for (const k of ['banner', 'interstitial', 'appOpen']) {
      if (!ads.adIdValid(ads.TEST_ADS[p][k])) throw new Error('invalid test id ' + p + '/' + k);
    }
  }
  if (!ads.adIdValid('ca-app-pub-1234567890123456/1234567890')) throw new Error('valid id rejected');
  if (ads.adIdValid('ca-app-pub-0000000000000000/0000000001')) throw new Error('placeholder accepted');
  if (ads.adIdValid('bad')) throw new Error('bad id accepted');
});

await check('S2 prod placeholders skipped until filled', () => {
  const old = ads.AD_CONFIG.testMode;
  ads.AD_CONFIG.testMode = false;
  try {
    if (ads.resolveAdId('banner', 'android') !== null) throw new Error('android prod banner placeholder should be null');
    if (ads.resolveAdId('appOpen', 'ios') !== null) throw new Error('ios prod appOpen placeholder should be null');
  } finally { ads.AD_CONFIG.testMode = old; }
});

await check('S3 native flow: banner, app open, interstitial, caps', async () => {
  ads.__resetAdsForTest(); mem.clear();
  const calls = fakeAdMob(false);
  const ok = await ads.initAds();
  if (!ok) throw new Error('init returned false');
  if (!ads.getAdState().ready) throw new Error('not ready');
  await ads.showCoverAd();
  const b = calls.find((c) => c[0] === 'showBanner');
  if (!b) throw new Error('showBanner not called');
  if (b[1].adId !== ads.TEST_ADS.android.banner) throw new Error('wrong banner id');
  if (b[1].position !== 'BOTTOM_CENTER') throw new Error('banner not bottom');
  if (b[1].isTesting !== true) throw new Error('isTesting flag missing');
  await ads.showCoverAd();
  if (calls.filter((c) => c[0] === 'showBanner').length !== 1) throw new Error('banner requested twice');
  await ads.hideCoverAd();
  if (!calls.some((c) => c[0] === 'hideBanner')) throw new Error('hideBanner not called');
  const t0 = 1800000000000;
  if (!(await ads.maybeShowAppOpen(t0))) throw new Error('app open not shown');
  if (await ads.maybeShowAppOpen(t0 + 1000)) throw new Error('app open not capped');
  if (!calls.some((c) => c[0] === 'loadAppOpen')) throw new Error('loadAppOpen missing');
  if (!calls.some((c) => c[0] === 'showAppOpen')) throw new Error('showAppOpen missing');
  if (!(await ads.maybeShowInterstitial(t0))) throw new Error('interstitial not shown');
  if (await ads.maybeShowInterstitial(t0 + 1000)) throw new Error('interstitial not capped');
  if (!calls.some((c) => c[0] === 'prepareInterstitial')) throw new Error('prepareInterstitial missing');
  if (!calls.some((c) => c[0] === 'showInterstitial')) throw new Error('showInterstitial missing');
});

await check('S4 web fallback is silent no-op', async () => {
  delete globalThis.Capacitor;
  ads.__resetAdsForTest(); mem.clear();
  if (await ads.initAds() !== false) throw new Error('web init should be false');
  if (await ads.showCoverAd() !== false) throw new Error('web showCoverAd should be false');
  ads.hideCoverAd();
  if (await ads.maybeShowAppOpen() !== false) throw new Error('web appOpen should be false');
  if (await ads.maybeShowInterstitial() !== false) throw new Error('web interstitial should be false');
});

await check('S5 native reject never throws and resets flag', async () => {
  ads.__resetAdsForTest(); mem.clear();
  fakeAdMob(true);
  await ads.initAds();
  const r = await ads.showCoverAd();
  if (r !== false) throw new Error('rejected showBanner should resolve false');
  ads.hideCoverAd();
  const r2 = await ads.maybeShowAppOpen(1900000000000);
  if (r2 !== false) throw new Error('rejected appOpen should resolve false');
  if (ads.getAdState().bannerShown !== false) throw new Error('bannerShown flag not reset');
  delete globalThis.Capacitor;
});

await check('S6 index.html cover slot and ad hooks', () => {
  const s = read('index.html');
  if (!s.includes('id="adCover"')) throw new Error('missing adCover slot');
  if (!s.includes('ad-tag')) throw new Error('missing ad label');
  if (!s.includes("from './js/ads.js'")) throw new Error('missing ads import');
  if (!s.includes("from './js/native-shell.js'")) throw new Error('missing native-shell import');
  const a = s.indexOf('window.start = () => {');
  if (a < 0 || !s.slice(a, a + 220).includes('hideCoverAd()')) throw new Error('start must hide cover ad');
  const b = s.indexOf('window.backToSetup = () => {');
  if (b < 0 || !s.slice(b, b + 260).includes('showCoverAd()')) throw new Error('backToSetup must show cover ad');
  const c = s.indexOf('window.nextRound = () => {');
  if (c < 0 || !s.slice(c, c + 160).includes('maybeShowInterstitial()')) throw new Error('nextRound must show interstitial');
  const d = s.indexOf('initAds()');
  if (d < 0 || !s.slice(d, d + 260).includes('showCoverAd()') || !s.slice(d, d + 260).includes('maybeShowAppOpen()')) {
    throw new Error('boot must init ads, show cover ad and app open');
  }
});

await check('S7 capacitor config and npm scripts', () => {
  const cfg = JSON.parse(read('capacitor.config.json'));
  if (cfg.appId !== 'com.guandan.aicoach') throw new Error('appId');
  if (cfg.webDir !== 'mobile/www') throw new Error('webDir');
  const pkg = JSON.parse(read('package.json'));
  for (const k of ['mobile:build-www', 'mobile:sync', 'mobile:android', 'mobile:ios', 'mobile:assets', 'test:mobile']) {
    if (!pkg.scripts[k]) throw new Error('missing script ' + k);
  }
  const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
  for (const d of ['@capacitor/core', '@capacitor/android', '@capacitor/ios', '@capacitor/cli', '@capacitor-community/admob']) {
    if (!deps[d]) throw new Error('missing dep ' + d);
  }
});

await check('S8 android native config', () => {
  const m = read('android/app/src/main/AndroidManifest.xml');
  if (!m.includes('com.google.android.gms.ads.APPLICATION_ID')) throw new Error('missing AdMob app id meta-data');
  if (!/ca-app-pub-\d{16}~\d{10}/.test(m)) throw new Error('bad AdMob app id format');
  if (!m.includes('com.google.android.gms.permission.AD_ID')) throw new Error('missing AD_ID permission');
  if (!m.includes('ACCESS_NETWORK_STATE')) throw new Error('missing network state permission');
  /* fix115：改为缺省横屏（随重力在左右横屏间翻转） */
  if (!m.includes('android:screenOrientation="sensorLandscape"')) throw new Error('landscape lock missing');
  const g = read('android/app/build.gradle');
  if (!g.includes(`versionName "${VERSION}"`)) throw new Error('android versionName');
  if (!g.includes('keystore.properties')) throw new Error('release signing hook missing');
  const st = read('android/app/src/main/res/values/styles.xml');
  if (!st.includes('windowSplashScreenBackground')) throw new Error('splash theme');
  if (!existsSync(join(ROOT, 'android/app/src/main/res/drawable/splash.xml'))) throw new Error('splash layer-list missing');
});

await check('S9 ios native config', () => {
  const p = read('ios/App/App/Info.plist');
  for (const k of ['GADApplicationIdentifier', 'NSUserTrackingUsageDescription', 'SKAdNetworkItems', 'ITSAppUsesNonExemptEncryption']) {
    if (!p.includes(k)) throw new Error('plist missing ' + k);
  }
  if (!/ca-app-pub-\d{16}~\d{10}/.test(p)) throw new Error('bad GADApplicationIdentifier');
  if (!/SKAdNetworkIdentifier<\/key><string>[a-z0-9]+\.skadnetwork/.test(p)) throw new Error('SKAdNetwork items malformed');
  const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
  if (!pbx.includes(`MARKETING_VERSION = ${VERSION};`)) throw new Error('ios marketing version');
  if (!pbx.includes('com.guandan.aicoach')) throw new Error('bundle id');
  if (!existsSync(join(ROOT, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'))) throw new Error('ios icon missing');
});

function pngSize(file) {
  const b = readFileSync(file);
  if (b[0] !== 137 || b[1] !== 80 || b[2] !== 78 || b[3] !== 71) throw new Error('not png: ' + file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

await check('S10 generated icons and native asset sizes', () => {
  const pairs = [
    ['assets/icon-only.png', 1024], ['assets/icon-foreground.png', 1024], ['assets/splash.png', 2732],
    ['android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 192],
    ['android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png', 192],
    ['android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png', 432],
    ['ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1024],
    ['ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732.png', 2732],
  ];
  for (const [rel, sz] of pairs) {
    const [w, h] = pngSize(join(ROOT, rel));
    if (w !== sz || h !== sz) throw new Error(rel + ' size ' + w + 'x' + h);
  }
});

await check('S11 build-mobile-www output is complete and clean', () => {
  execFileSync(process.execPath, [join(ROOT, 'scripts/build-mobile-www.mjs')], { cwd: ROOT, stdio: 'pipe' });
  const need = ['index.html', 'js/ads.js', 'js/native-shell.js', 'coach/brain.js', 'coach/lookahead.js', 'guandan-game.js', 'build-info.json'];
  for (const f of need) {
    if (!existsSync(join(ROOT, 'mobile/www', f))) throw new Error('www missing ' + f);
  }
  for (const bad of ['test', 'node_modules', 'android', 'ios', 'store', 'scripts']) {
    if (existsSync(join(ROOT, 'mobile/www', bad))) throw new Error('www should not contain ' + bad);
  }
  const html = read('mobile/www/index.html');
  if (!html.includes("from './js/ads.js'")) throw new Error('www index missing ads import');
});

await check('S12 store docs and release guide exist', () => {
  for (const f of ['MOBILE.md', 'store/privacy-policy.html', 'store/listing-zh.md', 'store/data-safety.md', 'store/app-store-privacy.md', 'store/release-checklist.md']) {
    if (!existsSync(join(ROOT, f))) throw new Error('missing ' + f);
  }
  const p = read('store/privacy-policy.html');
  for (const k of ['AdMob', 'IDFA', 'App Tracking Transparency']) {
    if (!p.includes(k)) throw new Error('privacy missing ' + k);
  }
});

console.log('SUMMARY pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
