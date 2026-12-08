/**
 * js/sfx.js —— 纯 WebAudio 合成音效（零素材、零网络请求）
 * ---------------------------------------------------------------
 * 设计：短包络 + 少量噪声，不追求好听，只追求"手感和反馈"。
 * 浏览器自动播放策略：第一次用户点击后才创建 AudioContext（resume）。
 */
let ctx = null;
let enabled = true;

function ac() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

export function setSfx(on) {
  enabled = !!on;
  if (!enabled) return;
  const c = ac();
  if (c && c.state === 'suspended') c.resume();
}
export function sfxOn() { return enabled; }

export function initSfx() {
  const c = ac();
  if (c && c.state === 'suspended') c.resume();
}

function tone({ freq = 440, dur = 0.12, type = 'sine', gain = 0.16, slide = 0, delay = 0 }) {
  const c = ac(); if (!c || !enabled) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}

function noise({ dur = 0.28, gain = 0.22, delay = 0, filter = 900 }) {
  const c = ac(); if (!c || !enabled) return;
  const t0 = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = filter;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t0);
}

/** 音效表：kind 由 UI 按事件语义调用 */
export const SFX = {
  click:   () => tone({ freq: 1150, dur: 0.04, type: 'square', gain: 0.06 }),
  select:  () => tone({ freq: 720, dur: 0.05, type: 'triangle', gain: 0.08, slide: 160 }),
  deal:    () => { for (let i = 0; i < 5; i++) noise({ dur: 0.05, gain: 0.06, delay: i * 0.045, filter: 2600 }); },
  play:    () => { noise({ dur: 0.07, gain: 0.16, filter: 1800 }); tone({ freq: 520, dur: 0.06, type: 'triangle', gain: 0.1, slide: -180 }); },
  pass:    () => tone({ freq: 300, dur: 0.13, type: 'sine', gain: 0.09, slide: -70 }),
  bomb:    () => { noise({ dur: 0.45, gain: 0.34, filter: 700 }); tone({ freq: 140, dur: 0.42, type: 'sawtooth', gain: 0.18, slide: -90 }); tone({ freq: 60, dur: 0.3, type: 'sine', gain: 0.22, delay: 0.02, slide: -30 }); },
  // 同花顺：五连音上行 + 高频闪亮，和炸弹的"闷雷"区分开
  tonghua: () => {
    [392, 523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.16, type: 'triangle', gain: 0.13, delay: i * 0.07 }));
    tone({ freq: 1568, dur: 0.3, type: 'sine', gain: 0.07, delay: 0.38, slide: 240 });
    noise({ dur: 0.2, gain: 0.05, delay: 0.38, filter: 5200 });
  },
  saturn:  () => { SFX.bomb(); [523, 659, 784, 1046, 1318].forEach((f, i) => tone({ freq: f, dur: 0.2, type: 'square', gain: 0.1, delay: 0.15 + i * 0.08 })); },
  turn:    () => tone({ freq: 980, dur: 0.1, type: 'sine', gain: 0.12, slide: 120 }),
  win:     () => { [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.22, type: 'triangle', gain: 0.15, delay: i * 0.11 })); },
  lose:    () => { [440, 392, 330].forEach((f, i) => tone({ freq: f, dur: 0.24, type: 'sine', gain: 0.13, delay: i * 0.13 })); },
  up:      () => { [660, 990].forEach((f, i) => tone({ freq: f, dur: 0.18, type: 'square', gain: 0.1, delay: i * 0.1 })); },
  hint:    () => tone({ freq: 1320, dur: 0.08, type: 'sine', gain: 0.09 }),
  error:   () => tone({ freq: 220, dur: 0.18, type: 'square', gain: 0.1, slide: -60 }),
  tribute: () => tone({ freq: 420, dur: 0.16, type: 'triangle', gain: 0.11, slide: 220 }),
};

export function playSfx(kind) {
  const f = SFX[kind];
  if (f) { try { f(); } catch { /* 音频不可用不影响对局 */ } }
}
