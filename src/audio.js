// ===== サウンド =====
// 音声ファイルは使わず、起動時に OfflineAudioContext(別スレッド)で「楽器」と「効果音」を録音し、
// 実行時はその録音を鳴らすだけにする。1音=BufferSource+Gain の2ノードなので Chromebook でも軽い。
// 構成: 1)合成キット 2)楽器 3)効果音 4)作曲言語 5)楽曲 6)Audio本体
import { G, clamp, smooth, rng } from './core.js';
import { SPEAKERS, WMAP } from './data.js';

const hz = m => 440 * Math.pow(2, (m - 69) / 12);
const isLow = () => !!(G.q && G.q.name === 'LOW');
const isHigh = () => !!(G.q && G.q.name === 'HIGH');

// ==================================================================
// 1) 合成キット — オフライン描画用の小さな部品
// ==================================================================
const noiseCache = new Map(), irCache = new Map(), curveCache = new Map();
function noiseBuf(sr, kind) {
  const key = kind + sr; let b = noiseCache.get(key); if (b) return b;
  const n = sr * 3 | 0, r = rng(kind === 'w' ? 11 : 29); b = new AudioBuffer({ length: n, sampleRate: sr, numberOfChannels: 1 }); const d = b.getChannelData(0);
  if (kind === 'w') for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  else { let y = 0; for (let i = 0; i < n; i++) { y = y * .985 + (r() * 2 - 1) * .13; d[i] = y; } } // 'b' = 低域に偏ったノイズ
  noiseCache.set(key, b); return b;
}
function drive(k) { let c = curveCache.get(k); if (c) return c; c = new Float32Array(1025); const n = Math.tanh(k); for (let i = 0; i < 1025; i++) c[i] = Math.tanh((i / 512 - 1) * k) / n; curveCache.set(k, c); return c; }
// 手続き生成インパルス応答。t=残響時間, pre=初期遅延, dark=高域の減り, taps=初期反射
const IRS = {
  hall: { t: 2.7, pre: .022, dark: .90, taps: [.013, .021, .034, .047, .063, .081], tg: .5 },
  hallS: { t: 1.05, pre: .012, dark: .88, taps: [.011, .023, .041], tg: .6 },
  field: { t: 2.1, pre: .05, dark: .955, taps: [.09, .17, .29, .43, .61], tg: 1.5 },
  room: { t: .42, pre: .004, dark: .8, taps: [.005, .011, .017, .026], tg: 1 },
  metal: { t: .55, pre: .003, dark: .55, taps: [.0031, .0053, .0087, .0121, .0171, .0223, .0301], tg: 1.6 },
  out: { t: 1.3, pre: .03, dark: .95, taps: [.06, .11, .19, .31], tg: 1.7 },
};
function irBuf(sr, name, ch = 2) {
  const key = name + sr + ch; let b = irCache.get(key); if (b) return b;
  const o = IRS[name], n = (o.t + o.pre) * sr | 0, p = o.pre * sr | 0; b = new AudioBuffer({ length: n, sampleRate: sr, numberOfChannels: ch });
  for (let c = 0; c < ch; c++) {
    const d = b.getChannelData(c), r = rng(101 + c * 77); let y = 0, a = .15;
    for (let i = p; i < n; i++) { const t = (i - p) / sr, k = t / o.t; a = .15 + (o.dark - .15) * Math.min(1, k * 2.2 + .25); y = y * a + (r() * 2 - 1) * (1 - a); d[i] = y * Math.exp(-6.5 * k) * Math.min(1, t * 90) * (1 + a * 1.6); }
    for (const q of o.taps) { const i = (q * (1 + c * .07 + r() * .04)) * sr | 0; for (let j = 0; j < 24 && i + j < n; j++) d[i + j] += (r() * 2 - 1) * .12 * o.tg * (1 - j / 24) * (1 - q * .8); }
  }
  irCache.set(key, b); return b;
}
// 1つのサンプルを描くための作業台
class Kit {
  constructor(dur, sr, ch, seed) { const c = this.c = new OfflineAudioContext(ch, Math.ceil(dur * sr), sr); this.dur = dur; this.sr = sr; this.ch = ch; this.r = rng(seed); this.low = sr < 36000; this.out = this.o = this.G(c.destination, 1); }
  rr(a, b) { return a + this.r() * (b - a); }
  G(dst, v = 1) { const g = this.c.createGain(); g.gain.value = v; g.connect(dst || this.o); return g; }
  F(dst, type, f, q = .7, gain = 0) { const n = this.c.createBiquadFilter(); n.type = type; n.frequency.value = Math.min(f, this.sr * .47); n.Q.value = q; n.gain.value = gain; n.connect(dst || this.o); return n; }
  D(dst, k, pre = 1) { const w = this.c.createWaveShaper(); w.curve = drive(k); w.connect(dst || this.o); return pre === 1 ? w : this.G(w, pre); }
  P(dst, x) { if (this.ch < 2) return dst || this.o; const p = this.c.createStereoPanner(); p.pan.value = clamp(x, -1, 1); p.connect(dst || this.o); return p; }
  // 部屋鳴り: 返り値へ入力すると 原音+残響 が出る
  room(name, wet, dst) { const g = this.G(dst || this.o, 1), v = this.c.createConvolver(); v.buffer = irBuf(this.sr, name, this.ch); v.connect(this.G(dst || this.o, wet)); g.connect(v); return g; }
  // 折れ線エンベロープ [時刻,値,...] 指数補間
  E(p, a, at = 0) { p.setValueAtTime(Math.max(1e-4, a[1]), at + a[0]); for (let i = 2; i < a.length; i += 2) p.exponentialRampToValueAtTime(Math.max(1e-4, a[i + 1]), Math.max(at + a[i], at + a[i - 2] + .0004)); }
  osc(dst, type, f, at = 0, end = this.dur, det = 0) { const o = this.c.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; o.connect(dst); o.start(at); o.stop(end); return o; }
  lfo(param, f, depth, at = 0, ramp = 0) { const g = this.c.createGain(); if (ramp) { g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(depth, at + ramp); } else g.gain.value = depth; g.connect(param); const o = this.c.createOscillator(); o.frequency.value = f; o.connect(g); o.start(this.r() * .08); return g; }
  noise(dst, at = 0, end = this.dur, kind = 'w', rate = 1) { const s = this.c.createBufferSource(); s.buffer = noiseBuf(this.sr, kind); s.loop = true; s.playbackRate.value = rate; s.connect(dst); s.start(at, this.r() * 2); s.stop(end); return s; }
  _amp(o, t, v) { const at = o.at || 0, a = o.a || .0015, g = this.G(o.d, 0); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + a); if (o.h) g.gain.setValueAtTime(v, at + a + o.h); g.gain.exponentialRampToValueAtTime(v * .001, at + Math.max(a + .003, t)); return g; }
  // 音程のある層  f=数値 or [始,終]
  T(f, t, v, o = {}) { const at = o.at || 0, g = this._amp(o, t, v), s = this.osc(g, o.y || 'sine', f[0] || f, at, at + t + .01, o.det || 0); if (f[0]) { s.frequency.setValueAtTime(f[0], at); s.frequency.exponentialRampToValueAtTime(f[1], at + (o.ft || t)); } return s; }
  // ノイズの層  f=[始,終] フィルター
  N(f, t, v, o = {}) { const at = o.at || 0, g = this._amp(o, t, v), l = this.F(g, o.y || 'bandpass', f[0] || f, o.q || .8); if (f[0]) { l.frequency.setValueAtTime(Math.min(f[0], this.sr * .47), at); l.frequency.exponentialRampToValueAtTime(Math.min(f[1], this.sr * .47), at + (o.ft || t)); } this.noise(l, at, at + t + .01, o.k || 'w'); return l; }
  // 金属の固有振動(非整数倍音)
  M(fs, t, v, o = {}) { const at = o.at || 0; fs.forEach((f, i) => { const f1 = f * (1 + (this.r() - .5) * .012); if (f1 < this.sr * .46) this.T(f1, t * (1 - i / fs.length * .62) * this.rr(.85, 1.15), v * Math.pow(.8, i) * this.rr(.75, 1.1), { ...o, at }); }); }
  // サーボモーター: 立ち上がり→保持→減速 + 歯車のうなり
  S(f0, f1, at, t, v, o = {}) {
    const g = this.G(o.d, 0), bp = this.F(g, 'bandpass', f1 * 3.2, .9), am = this.G(bp, .72), e = at + t; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + t * .14); g.gain.setValueAtTime(v * .9, e - t * .16); g.gain.linearRampToValueAtTime(0, e);
    const curve = p => { p.setValueAtTime(f0 * .55, at); p.exponentialRampToValueAtTime(f1, at + t * .3); p.linearRampToValueAtTime(f1 * 1.05, e - t * .22); p.exponentialRampToValueAtTime(f0 * .6, e); };
    const a = this.osc(am, 'sawtooth', f0, at, e), b = this.osc(this.G(am, .5), 'square', f0, at, e, 1207), m = this.osc(this.G(am.gain, .3), 'square', f0 / 7, at, e); curve(a.frequency); curve(b.frequency); m.frequency.setValueAtTime(f0 / 9, at); m.frequency.exponentialRampToValueAtTime(f1 / 7, at + t * .3);
    this.N([f1 * 5, f1 * 7], t, v * .35, { at, a: t * .2, q: 2.5, d: o.d });
  }
  // ラッチ(小さな爪が噛む)
  L(at, v, p = 1, d) { this.N(3800 * p, .008, v * .9, { at, y: 'highpass', a: .0004, d }); this.N(1500 * p, .03, v * .8, { at, q: 1.6, d }); this.M([1830 * p, 2740 * p, 4120 * p, 5530 * p], .1, v * .2, { at, d }); this.T([260 * p, 130 * p], .045, v * .55, { at, d }); }
  // ロック(大質量が噛み合う)
  C(at, v, p = 1, d) { this.N([5200, 700], .05, v, { at, y: 'lowpass', a: .0004, d }); this.M([212 * p, 341 * p, 553 * p, 871 * p, 1290 * p, 1873 * p, 2610 * p], .42, v * .26, { at, d }); this.T([118 * p, 41], .26, v * 1.1, { at, d }); this.L(at + .012, v * .55, p * .8, d); }
  // 重低音の落下
  U(f0, f1, t, v, o = {}) { this.T([f0, f1], t, v, { ft: t * .55, ...o }); }
  // 破片: ランダムな粒
  R(n, t0, t1, f0, f1, v, d) { for (let i = 0; i < n; i++) { const at = this.rr(t0, t1), k = 1 - (at - t0) / (t1 - t0); this.N(f0 * Math.pow(f1 / f0, this.r()), this.rr(.02, .09), v * (.25 + k * .75) * this.rr(.4, 1), { at, q: 2.2, d }); } }
}
// 描画結果の音量をそろえ、必要ならループの継ぎ目を等パワーで溶かす
function finish(b, target, loop) {
  const sr = b.sampleRate, n = b.length, w = sr * .06 | 0; let pk = 0, mr = 0;
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); let e = 0; for (let i = 0; i < n; i++) { const x = d[i], a = x < 0 ? -x : x; if (a > pk) pk = a; e += x * x; if (i % w === w - 1) { if (e > mr) mr = e; e = 0; } } if (n < w && e > mr) mr = e; }
  const k = pk > 0 ? Math.min(.97 / pk, target / Math.max(1e-6, Math.sqrt(mr / w))) : 0, ls = loop ? loop[0] * sr | 0 : 0, le = loop ? loop[1] * sr | 0 : 0, xf = loop ? Math.min(ls, (le - ls) * .6 | 0, sr * .5 | 0) : 0, fo = Math.min(n >> 2, sr * .02 | 0);
  for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] *= k; if (loop) for (let i = 0; i < xf; i++) { const t = i / xf * Math.PI / 2; d[le - xf + i] = d[le - xf + i] * Math.cos(t) + d[ls - xf + i] * Math.sin(t); } else for (let i = 0; i < fo; i++) d[n - 1 - i] *= i / fo; }
  return { b, ls: ls / sr, le: le / sr, d: b.duration };
}

// ==================================================================
// 2) 楽器  r=録音する音程(MIDI) d=長さ l=ループ範囲 ch=ステレオ n=種類数 g=基準音量 bus=出力先 rel=余韻
// ==================================================================
const roots = (a, b, s) => { const o = []; for (let i = a; i <= b; i += s) o.push(i); return o; };
const seat = m => clamp((64 - m) / 46, -.55, .55); // 高い弦は左、低い弦は右(オーケストラの席順)
function ensemble(k, dst, m, n, det, type, vib, spread, at0 = .03) {
  const f = hz(m); for (let i = 0; i < n; i++) {
    const p = n > 1 ? (i / (n - 1) - .5) * 2 * spread : 0, g = k.G(k.P(dst, p + (k.seat || 0)), 0), t = k.r() * at0; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1 / Math.sqrt(n), t + .012);
    const o = k.osc(g, type, f, t, k.dur, (k.r() - .5) * 2 * det); if (vib) k.lfo(o.detune, k.rr(4.5, 6.1), vib * k.rr(.6, 1.2), .08, .55); k.lfo(g.gain, k.rr(.3, .9), .16 / Math.sqrt(n));
  }
}
const FORM_A = { m: [[620, 0], [1080, -5], [2500, -13], [2900, -14], [3600, -20]], f: [[850, 0], [1220, -4], [2850, -14], [3600, -17], [4700, -24]] };
function formants(k, dst, set, shift = 1) { const inp = k.G(k.G(null, 0), 1); for (const [f, db] of set) { const b = k.F(k.G(dst, Math.pow(10, db / 20) * 2.2), 'bandpass', f * shift, f < 900 ? 5 : 9); inp.connect(b); } return inp; }
const INST = {
  // 弦アンサンブル(持続)
  str: { r: roots(36, 85, 7), d: 3.1, l: [1.1, 2.95], ch: 2, g: .8, bus: 0, rel: .38, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.seat = seat(m); k.E(e.gain, [0, .02, .13, .8, .4, 1]); const a = k.F(e, 'peaking', 290, .9, 3), b = k.F(a, 'peaking', 1250, 1, -3), c = k.F(b, 'peaking', 2900, .8, 3.5), h = k.F(c, 'highpass', Math.min(170, f * .7), .5), l = k.F(h, 'lowpass', Math.min(8500, 1500 + f * 5.5), .4);
    ensemble(k, l, m, k.low ? 7 : 11, 13, 'sawtooth', 7, .75); const n = k.F(k.G(e, .045), 'bandpass', Math.min(6500, 2600 + f * 2), .7); k.noise(n); } },
  // 弦トレモロ
  trm: { r: roots(43, 78, 7), d: 3.1, l: [1.1, 2.95], ch: 2, g: .8, bus: 0, rel: .3, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.seat = seat(m); k.E(e.gain, [0, .02, .1, 1]); const c = k.F(e, 'peaking', 2600, .8, 5), h = k.F(c, 'highpass', Math.min(200, f * .8), .5), l = k.F(h, 'lowpass', Math.min(9000, 1900 + f * 6), .4);
    for (let i = 0; i < (k.low ? 4 : 7); i++) { const g = k.G(k.P(l, k.rr(-.8, .8) + k.seat), .3), o = k.osc(g, 'sawtooth', f, 0, k.dur, k.rr(-14, 14)); k.lfo(o.detune, 5.2, 6); k.lfo(g.gain, k.rr(9.5, 13), .26); } const ng = k.G(e, .07); k.lfo(ng.gain, 11, .05); k.noise(k.F(ng, 'bandpass', 4200, .7)); } },
  // 弦スピッカート(刻み)
  spc: { r: roots(36, 78, 6), d: .5, ch: 2, n: 2, g: .72, bus: 0, rel: .12, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.seat = seat(m) * 1.1; k.E(e.gain, [0, .01, .009, 1, .06, .62, .2, .16, .46, .0012]); const a = k.F(e, 'peaking', 310, 1, 4), c = k.F(a, 'peaking', 2700, .8, 4), h = k.F(c, 'highpass', Math.min(150, f * .7), .5), l = k.F(h, 'lowpass', 6000, .5); k.E(l.frequency, [0, Math.min(9000, 3500 + f * 6), .06, 2200 + f * 3, .4, 700 + f]);
    ensemble(k, l, m, k.low ? 5 : 8, 11, 'sawtooth', 0, .6, .008); k.N([5200, 2600], .05, .5, { d: k.P(null, k.seat), q: .8, a: .001 }); k.N(900, .025, .5, { d: k.P(null, k.seat), q: 1.2, a: .001 }); } },
  // ソロ弦
  sol: { r: roots(55, 90, 7), d: 3, l: [1.2, 2.8], ch: 1, g: .62, bus: 0, rel: .22, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .07, .7, .35, .85, .8, 1]); let x = e; for (const [q, w, d] of [[300, 1.4, 4], [560, 2, 3], [1050, 1.5, -4], [2400, 1.6, 5], [3400, 2, 4]]) x = k.F(x, 'peaking', q, w, d); x = k.F(x, 'lowpass', Math.min(7500, 2600 + f * 4), .5); x = k.F(x, 'highpass', f * .6, .6);
    for (const [d, v] of [[0, .8], [5, .3]]) { const o = k.osc(k.G(x, v), 'sawtooth', f, 0, k.dur, d); k.lfo(o.detune, 5.7, 21, .16, .5); } const am = k.G(x, .12); k.osc(am, 'triangle', f * 2, 0); k.noise(k.F(k.G(e, .03), 'bandpass', 4300, .8)); } },
  // ホルン(柔らかい金管)
  hrn: { r: roots(41, 76, 7), d: 2.6, l: [.9, 2.45], ch: 1, g: .8, bus: 1, rel: .26, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .07, .85, .2, 1, .5, .9]); const p = k.F(e, 'peaking', 480, 1.1, 4), l = k.F(p, 'lowpass', 900, .8); k.E(l.frequency, [0, f * 1.2 + 80, .09, Math.min(2600, f * 4 + 500), .4, Math.min(2000, f * 3 + 380), 2.6, Math.min(1900, f * 2.8 + 360)]);
    const w = k.D(l, 1.6, .8); for (let i = 0; i < (k.low ? 4 : 6); i++) { const o = k.osc(k.G(w, .3), 'sawtooth', f, k.r() * .015, k.dur, k.rr(-7, 7)); const d = o.detune.value; o.detune.setValueAtTime(d - 55, 0); o.detune.linearRampToValueAtTime(d, .07); k.lfo(o.detune, k.rr(4.6, 5.4), 4, .3, .5); } k.N([700, 500], .09, .16, { d: e, a: .01 }); } },
  // ブラス強奏(トロンボーン+トランペット)
  brs: { r: roots(36, 78, 7), d: 2.3, l: [.8, 2.15], ch: 2, g: .8, bus: 1, rel: .2, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .035, 1, .16, .82, .5, .9]); const h = k.F(e, 'highpass', Math.min(130, f * .8), .6), p = k.F(h, 'peaking', 1350, .9, 4), q = k.F(p, 'peaking', 2600, 1.2, 3), l = k.F(q, 'lowpass', 3000, 1.1); k.E(l.frequency, [0, f * 1.5 + 150, .05, Math.min(9000, f * 9 + 2600), .22, Math.min(5200, f * 6 + 1500), 2.3, Math.min(4400, f * 5 + 1300)]);
    const w = k.D(l, 2.4, .8); k.seat = .12; for (let i = 0, n = k.low ? 5 : 8; i < n; i++) { const o = k.osc(k.G(k.P(w, (i / (n - 1) - .5) * 1.1 + .12), .3), 'sawtooth', f, k.r() * .012, k.dur, k.rr(-10, 10)), d = o.detune.value; o.detune.setValueAtTime(d - 70, 0); o.detune.linearRampToValueAtTime(d + 6, .05); o.detune.linearRampToValueAtTime(d, .12); k.lfo(o.detune, k.rr(4.8, 5.8), 5, .3, .4); } } },
  // ブラーム(予告編の轟き)
  brm: { r: [26, 32, 38], d: 3.8, ch: 2, g: 1, bus: 1, rel: .6, f(k, m) {
    const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .05, 1, .5, .7, 1.6, .4, 3.7, .002]); const w = k.D(e, 3, .7), l = k.F(w, 'lowpass', 300, 1.6); k.E(l.frequency, [0, 120, .12, 2600, .7, 1100, 3.6, 140]); for (const [o, v] of [[0, .4], [12, .34], [19, .16], [24, .22]]) for (let i = 0; i < (k.low ? 2 : 4); i++) k.osc(k.G(k.P(l, k.rr(-.9, .9)), v), 'sawtooth', f * Math.pow(2, o / 12), 0, k.dur, k.rr(-16, 16)); k.T([f * 1.5, f], 3, .8, { ft: .12 }); k.N([2400, 200], .4, .35, { y: 'lowpass' }); } },
  // 混声合唱「アー」
  cho: { r: roots(43, 80, 7), d: 3.2, l: [1.2, 3.05], ch: 2, g: .78, bus: 2, rel: .5, f(k, m) {
    const male = m < 58, e = k.G(null, 0); k.E(e.gain, [0, .01, .22, .7, .6, 1]); const fr = formants(k, e, FORM_A[male ? 'm' : 'f'], 1), l = k.F(fr, 'lowpass', 2400, .4), d = k.F(k.G(e, .16), 'lowpass', hz(m) * 1.6, .7); l.connect(d); ensemble(k, l, m, k.low ? 6 : 10, 15, 'sawtooth', 17, .85, .09); k.noise(k.G(fr, .05)); } },
  // 合唱スタッカート「ドォ!」
  chs: { r: roots(43, 78, 7), d: .75, ch: 2, n: 2, g: .8, bus: 2, rel: .2, f(k, m) {
    const male = m < 58, e = k.G(null, 0); k.E(e.gain, [0, .01, .03, 1, .2, .75, .42, .3, .7, .002]); const inp = k.G(k.G(null, 0), 1); for (const [a, b, db, q] of male ? [[380, 640, 0, 5], [780, 1080, -4, 7], [2400, 2550, -12, 9]] : [[430, 860, 0, 5], [880, 1260, -4, 7], [2700, 2900, -13, 9]]) { const n = k.F(k.G(e, Math.pow(10, db / 20) * 2.2), 'bandpass', a, q); k.E(n.frequency, [0, a, .1, b, .7, a]); inp.connect(n); } const l = k.F(inp, 'lowpass', 2600, .4); ensemble(k, l, m, k.low ? 6 : 10, 18, 'sawtooth', 9, .85, .02); k.N([2600, 900], .05, .7, { d: e, q: .7 }); k.N(300, .05, .5, { d: e }); } },
  // フェルトピアノ
  pno: { r: roots(38, 86, 6), d: 3.4, ch: 1, g: .72, bus: 3, rel: .35, f(k, m) {
    const f = hz(m), l = k.F(null, 'lowpass', 2400 + f * 2.2, .3), T = Math.min(3.3, 3.6 - m * .018); for (let i = 1; i <= (k.low ? 8 : 12); i++) { const q = f * i * Math.sqrt(1 + .00042 * i * i); if (q > 9000) break; const v = .5 * Math.pow(i, -1.25) * (i % 7 ? 1 : .3), t = Math.max(.12, T / (1 + (i - 1) * .32)); k.T(q, t, v, { d: l, a: .003 }); if (i < 5) k.T(q * 1.0011, t * .8, v * .55, { d: l, a: .003 }); } k.N([520, 240], .07, .2, { y: 'lowpass', d: l }); k.T([150, 90], .06, .15, { d: l }); } },
  // 鐘
  bel: { r: [57, 66, 75], d: 3.6, ch: 1, g: .5, bus: 3, rel: 1, f(k, m) { const f = hz(m); [[.5, .5, 1], [1, .8, .9], [1.19, .4, .6], [1.5, .3, .5], [2, .5, .6], [2.74, .28, .35], [3.76, .16, .22], [5.1, .1, .14]].forEach(([r, v, t]) => { k.T(f * r, 3.5 * t, v * .4, { a: .002 }); k.T(f * r * 1.003, 3.2 * t, v * .2, { a: .002 }); }); k.N(4200, .02, .4); } },
  // シンセ・プラック(電子アルペジオ)
  plk: { r: roots(45, 81, 9), d: .7, ch: 1, g: .5, bus: 4, rel: .15, f(k, m) { const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .004, 1, .16, .4, .65, .001]); const l = k.F(e, 'lowpass', 4000, 3.2); k.E(l.frequency, [0, Math.min(9000, f * 9 + 1200), .11, f * 2.2 + 350, .6, f + 200]); k.osc(k.G(l, .4), 'sawtooth', f, 0, k.dur, -7); k.osc(k.G(l, .4), 'sawtooth', f, 0, k.dur, 7); k.osc(k.G(l, .3), 'square', f / 2, 0); } },
  // アナログ風パッド
  pad: { r: roots(43, 79, 9), d: 3.4, l: [1.3, 3.2], ch: 2, g: .62, bus: 4, rel: .7, f(k, m) { const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .01, .5, 1]); const l = k.F(e, 'lowpass', 700 + f * 1.6, .9); k.lfo(l.frequency, .35, 260); ensemble(k, l, m, k.low ? 4 : 7, 16, 'sawtooth', 0, .95); ensemble(k, k.G(l, .5), m - 12, 2, 6, 'triangle', 0, .3); } },
  // 低音シンセ
  bas: { r: [26, 33, 40, 47], d: 1.1, ch: 1, g: .58, bus: 4, rel: .08, f(k, m) { const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .005, 1, .3, .7, 1.05, .01]); const w = k.D(e, 2.6, .8), l = k.F(w, 'lowpass', 900, 2.4); k.E(l.frequency, [0, 2400, .09, 720, .5, 330, 1, 200]); k.osc(k.G(l, .45), 'sawtooth', f, 0, k.dur, -8); k.osc(k.G(l, .45), 'sawtooth', f, 0, k.dur, 8); k.osc(k.G(e, .55), 'sine', f, 0); } },
  // 歪んだ刻み(5度+オクターブ、キャビネット模擬)
  chg: { r: [28, 34, 40], d: .8, ch: 2, n: 2, g: .74, bus: 4, rel: .05, f(k, m) { const f = hz(m); for (const s of [-1, 1]) { const e = k.G(k.P(null, s * .75), 0); k.E(e.gain, [0, .02, .004, 1, .1, .7, .32, .22, .76, .002]); const lp = k.F(e, 'lowpass', 4300, .8), pk = k.F(lp, 'peaking', 1900, .9, 6), mu = k.F(pk, 'peaking', 520, 1, -5), hp = k.F(mu, 'highpass', 85, .7), w = k.D(hp, 14, .9), pre = k.F(w, 'lowpass', 1600, .6); k.E(pre.frequency, [0, 3600, .12, 1100, .7, 600]); for (const [r, v] of [[1, .5], [1.5, .35], [2, .3]]) k.osc(k.G(pre, v), 'sawtooth', f * r, 0, k.dur, k.rr(-7, 7)); k.N(1700, .012, .7, { d: pre }); } } },
  // 暗いドローン
  drn: { r: [26, 33], d: 3.8, l: [1.5, 3.6], ch: 2, g: .62, bus: 4, rel: 1.1, f(k, m) { const f = hz(m), e = k.G(null, 0); k.E(e.gain, [0, .02, .7, 1]); const l = k.F(e, 'lowpass', 260, 1.5); k.lfo(l.frequency, .53, 130); ensemble(k, l, m, k.low ? 3 : 5, 14, 'sawtooth', 0, .8); ensemble(k, l, m + 12, 2, 9, 'sawtooth', 0, .9); k.osc(k.G(e, .5), 'sine', f, 0); k.noise(k.F(k.G(e, .3), 'bandpass', 210, 3), 0, k.dur, 'b'); } },
  // ---- 打楽器 ----
  tkL: { d: 1.7, ch: 2, n: 2, g: .84, bus: 5, f(k) { const o = k.room('room', .5), w = k.D(o, 1.8, .8); k.U(104, 52, 1.15, .95, { d: w }); k.T([167, 92], .5, .4, { d: w, ft: .1 }); k.T([248, 160], .26, .2, { d: w }); k.N([900, 160], .13, .8, { y: 'lowpass', d: w, a: .001 }); k.N(1900, .022, .45, { d: w }); k.N([260, 90], .8, .3, { y: 'lowpass', k: 'b', d: o }); } },
  tkH: { d: 1, ch: 2, n: 2, g: .8, bus: 5, f(k) { const o = k.room('room', .45, k.P(null, -.25)), w = k.D(o, 1.8, .8); k.U(196, 112, .55, .8, { d: w }); k.T([312, 190], .24, .35, { d: w }); k.N([2200, 400], .07, .7, { y: 'lowpass', d: w }); k.N(3100, .016, .5, { d: w }); } },
  tkE: { d: 2.4, ch: 2, n: 2, g: .88, bus: 5, f(k) { const o = k.room('out', .5), w = k.D(o, 2.2, .7); for (let i = 0; i < (k.low ? 4 : 7); i++) { const at = i ? k.rr(.003, .034) : 0, p = k.P(w, k.rr(-.8, .8)), q = k.rr(.85, 1.2); k.U(98 * q, 47 * q, 1.2, .55, { at, d: p }); k.N([1300 * q, 180], .12, .55, { at, y: 'lowpass', d: p }); k.N(2300 * q, .02, .3, { at, d: p }); } k.U(70, 33, 1.5, .7, { d: o }); } },
  kik: { d: .55, ch: 1, g: .74, bus: 5, f(k) { const w = k.D(null, 2.6, .8); k.U(210, 47, .42, 1, { d: w, ft: .055 }); k.N([4200, 1800], .012, .6, { d: w }); k.N([420, 90], .1, .5, { y: 'lowpass', d: w }); } },
  snr: { d: .75, ch: 2, n: 2, g: .74, bus: 5, f(k) { const o = k.room('room', .5), w = k.D(o, 1.7, .8); k.T([262, 186], .15, .6, { d: w }); k.T([410, 330], .08, .3, { d: w }); k.N([6400, 3600], .2, .75, { y: 'highpass', d: w }); k.N([2300, 1500], .13, .7, { d: w, q: .6 }); k.N(900, .03, .5, { d: w }); } },
  snG: { d: 1.05, ch: 2, n: 2, g: .84, bus: 5, f(k) { const o = k.room('metal', .55), w = k.D(o, 4, .9); k.T([232, 158], .22, .7, { d: w }); for (const [at, v] of [[0, 1], [.011, .6], [.023, .7]]) k.N([3300, 1300], .2, v * .7, { at, d: w, q: .5 }); k.N([7000, 5000], .28, .3, { y: 'highpass', d: w }); k.M([540, 870, 1420], .2, .16, { d: o }); } },
  mtl: { d: 1.6, ch: 2, n: 3, g: .55, bus: 5, f(k, m, i) { const o = k.room('metal', .4, k.P(null, [-.45, .5, .1][i])), p = [1, 1.19, .84][i]; k.M([611 * p, 1037 * p, 1598 * p, 2291 * p, 3170 * p, 4310 * p, 5720 * p], 1.3, .3, { d: o }); k.N([5200, 2400], .03, .9, { d: o }); k.T([310 * p, 190], .06, .5, { d: o }); } },
  pip: { d: .9, ch: 2, n: 3, g: .62, bus: 5, f(k, m, i) { const o = k.room('metal', .5, k.P(null, [.55, -.5, -.1][i])), p = [1, .8, 1.31][i]; k.M([238 * p, 402 * p, 655 * p, 1080 * p, 1630 * p, 2480 * p], .5, .34, { d: o }); k.N([2600, 600], .04, .9, { d: o, y: 'lowpass' }); k.T([140 * p, 70], .12, .5, { d: o }); } },
  hat: { d: .13, ch: 1, n: 3, g: .4, bus: 5, f(k) { k.N([9800, 8600], .07, .8, { y: 'highpass' }); k.N(6900, .03, .4, { q: 2 }); } },
  hto: { d: .5, ch: 1, g: .38, bus: 5, f(k) { k.N([8800, 7600], .42, .8, { y: 'highpass' }); k.M([5230, 6870, 8110], .3, .06); } },
  shk: { d: .16, ch: 1, n: 3, g: .34, bus: 5, f(k) { k.N([6200, 7400], .11, .8, { a: .028, q: 1.1 }); } },
  tic: { d: .2, ch: 1, n: 2, g: .4, bus: 5, f(k, m, i) { const p = i ? .82 : 1; k.M([2140 * p, 3480 * p, 5210 * p], .07, .3); k.N(3800, .006, .6); k.T(820 * p, .03, .3); } },
  crs: { d: 3.4, ch: 2, n: 2, g: .55, bus: 5, f(k) { for (const s of [-1, 1]) { const p = k.P(null, s * .7); k.N([9000, 4800], 3.2, .55, { y: 'highpass', d: p, a: .003 }); k.N([5200, 2600], 1.7, .5, { d: p, q: .4, a: .003 }); } k.M([1870, 2630, 3390, 4520, 6110], 1.6, .05); k.N([1100, 300], .25, .4, { y: 'lowpass' }); } },
  // 逆再生風の盛り上がり(最後が頂点)
  swl: { d: 2, ch: 2, g: .6, bus: 5, f(k) { for (const s of [-1, 1]) { const g = k.G(k.P(null, s * .6), 0), l = k.F(g, 'bandpass', 900, .5); g.gain.setValueAtTime(.001, 0); g.gain.exponentialRampToValueAtTime(1, 1.93); g.gain.linearRampToValueAtTime(0, 1.99); k.E(l.frequency, [0, 1500, 1.95, 7800]); k.noise(l); } } },
  ris: { d: 3.6, ch: 2, g: .5, bus: 5, f(k) { const g = k.G(null, 0); g.gain.setValueAtTime(.004, 0); g.gain.exponentialRampToValueAtTime(1, 3.5); g.gain.linearRampToValueAtTime(0, 3.58); for (const s of [-1, 1]) { const l = k.F(k.P(g, s * .7), 'bandpass', 400, 1.5); k.E(l.frequency, [0, 300, 3.5, 6500]); k.noise(l); for (const d of [0, 7]) { const o = k.osc(k.G(k.F(k.P(g, s * .5), 'lowpass', 3000, 1), .12), 'sawtooth', 110, 0, k.dur, d * s * 2); o.frequency.exponentialRampToValueAtTime(440, 3.5); } } } },
  // インパクト(低音の落下+合奏打撃+金属)
  imp: { d: 3.8, ch: 2, g: 1.1, bus: 5, f(k) { const o = k.room('out', .6), w = k.D(o, 2.6, .7); k.U(112, 27, 3, 1, { d: w, ft: .8 }); for (let i = 0; i < 4; i++) k.U(k.rr(80, 125), 45, 1, .4, { at: k.r() * .02, d: k.P(w, k.rr(-.8, .8)) }); k.N([5200, 160], .7, .8, { y: 'lowpass', d: w }); k.N([8000, 3000], 1.6, .14, { y: 'highpass', d: o }); k.M([147, 233, 391, 622, 987], 1.8, .13, { d: o }); } },
};
const BUS_REV = [.34, .3, .46, .36, .16, .2]; // 弦・金管・合唱・鍵盤・電子・打楽器
const INST_ID = Object.keys(INST);

// ==================================================================
// 3) 効果音  d=長さ n=種類数 g=音量 gap=最短間隔 p=優先度(大ほど残る) rj=音程の揺れ rv=残響量 far=遠くで差し替える音 dl=音速の遅れ
// ==================================================================
const SFX = {
  // --- 射撃 ---
  bolt: { d: .42, n: 4, g: 0.62, gap: .05, p: 4, rj: .035, rv: .12, f(k, i) { // ビームライフル: 帯電の「ピシュッ」+胴鳴り
    const w = k.D(null, 1.8, .9), q = 1 + (i - 1.5) * .03; k.N([7200, 2400], .035, .8, { y: 'highpass', d: w }); k.T([2900 * q, 310], .15, .42, { y: 'sawtooth', ft: .1, d: k.F(w, 'lowpass', 5200, 1.2) }); k.T([4350 * q, 520], .1, .16, { d: w }); k.N([3600, 700], .17, .5, { d: w, q: 1.4 }); k.T([190, 58], .13, .7, { d: w }); k.N([1500, 380], .34, .12, { at: .04, q: .7 }); } },
  ebolt: { d: .42, n: 3, g: 0.5, gap: .05, p: 3, rj: .05, rv: .16, f(k) { // 敵ビーム: 低く濁る
    const w = k.D(null, 3, .9); k.T([1250, 170], .19, .45, { y: 'square', d: k.F(w, 'lowpass', 2700, 2) }); k.T([1310, 178], .19, .35, { y: 'sawtooth', d: k.F(w, 'lowpass', 2400, 1) }); k.N([2600, 500], .15, .5, { d: w }); k.T([130, 48], .15, .6, { d: w }); } },
  gun: { d: .24, n: 5, g: 0.52, gap: .046, p: 3, rj: .05, rv: .1, f(k) { // ガトリング: 乾いた破裂+機関部
    const w = k.D(null, 3.5, 1); k.N([6800, 1500], .02, 1, { y: 'lowpass', d: w, a: .0004 }); k.N([1900, 420], .07, .8, { d: w, q: .7 }); k.T([185, 62], .07, .9, { d: w }); k.M([1420, 2350, 3890], .045, .13); k.N([900, 260], .2, .14, { y: 'lowpass', at: .02 }); } },
  beam: { d: 1.25, n: 2, g: .62, gap: .06, p: 6, rj: .02, rv: .3, f(k) { // レーザーキャノン: 収束→照射
    const o = k.room('metal', .22), w = k.D(o, 2.6, .8); k.N([900, 9000], .06, .5, { d: w, q: 2, a: .03 }); for (const d of [-9, 0, 11]) k.T([1180, 196], .55, .3, { at: .03, y: 'sawtooth', det: d, d: k.F(w, 'lowpass', 4600, 1.5) }); k.T([3500, 880], .36, .16, { at: .03, d: w }); k.N([7400, 1200], .42, .5, { at: .03, d: w, q: .9 }); k.T([140, 40], .5, 1, { at: .03, d: w }); k.N([2400, 5200], .7, .08, { at: .25, q: 5 }); } },
  laser: { alias: 'beam' },
  snipe: { d: 1.5, n: 2, g: .66, gap: .06, p: 6, rj: .02, rv: .5, f(k) { // 狙撃: 鋭い一閃+長い反響
    const o = k.room('out', .7), w = k.D(o, 3, 1); k.N([12000, 4000], .012, 1, { y: 'highpass', d: w, a: .0003 }); k.T([5200, 420], .09, .5, { y: 'sawtooth', d: w }); k.N([5200, 800], .1, .9, { d: w, q: .6 }); k.T([210, 45], .22, 1, { d: w }); k.M([2210, 3340, 5020], .5, .05, { at: .02, d: o }); k.L(.52, .22, .9); k.L(.64, .26, .75); } },
  rail: { d: 2.1, n: 2, g: .84, gap: .06, p: 8, rj: .02, rv: .5, big: 1, f(k) { // レールガン: 電磁の裂け目+衝撃波+放電
    const o = k.room('out', .5), w = k.D(o, 3.4, .9); k.T([240, 3600], .06, .3, { y: 'sawtooth', d: w, a: .02 }); k.N([14000, 2500], .03, 1, { at: .055, y: 'highpass', d: w, a: .0003 }); k.T([6800, 70], .26, .5, { at: .055, y: 'sawtooth', d: w }); k.N([7000, 260], .5, .9, { at: .055, y: 'lowpass', d: w }); k.U(150, 29, 1.1, 1.1, { at: .055, d: w }); for (let i = 0; i < 16; i++) k.N(k.rr(2600, 9000), k.rr(.008, .03), k.rr(.1, .3), { at: .16 + i * i * .0052 + k.r() * .02, q: 3 }); k.T([98, 96], 1.3, .13, { at: .2, y: 'sawtooth', d: k.F(o, 'bandpass', 900, 2) }); } },
  missile: { d: 1.15, n: 3, g: 0.34, gap: .06, p: 4, rj: .06, rv: .25, f(k) { // ミサイル: 射出→点火→遠ざかる噴射
    const w = k.D(null, 1.8, .9); k.L(0, .4, .8); k.N([1400, 300], .09, .6, { d: w, y: 'lowpass' }); k.N([700, 4200], .22, .7, { at: .06, a: .05, d: w, q: .9 }); k.N([3800, 900], .8, .5, { at: .2, a: .04, d: w, q: .8 }); k.N([520, 140], .8, .7, { at: .08, a: .04, y: 'lowpass', d: w }); k.T([900, 1650], .5, .05, { at: .1, y: 'sawtooth', d: k.F(null, 'bandpass', 2400, 3) }); } },
  rocket: { d: 1.2, n: 2, g: 0.46, gap: .06, p: 5, rj: .04, rv: .28, f(k) { // ロケット: 筒の「ボンッ」+荒い噴射
    const w = k.D(null, 3, 1); k.T([210, 46], .24, 1, { d: w }); k.N([2200, 260], .12, .9, { y: 'lowpass', d: w }); k.M([330, 520, 870], .16, .18, { d: w }); k.N([420, 2400], .3, .6, { at: .04, a: .05, d: w, q: .7 }); k.N([2100, 420], .8, .55, { at: .16, a: .05, d: w, q: .6 }); k.N([200, 80], .7, .6, { at: .05, y: 'lowpass', k: 'b', d: w }); } },
  shell: { d: 2.2, n: 2, g: .86, gap: .06, p: 8, rj: .03, rv: .45, big: 1, f(k) { // 大型キャノン: 砲口衝撃+駐退機
    const o = k.room('out', .5), w = k.D(o, 4, 1); k.N([9000, 1600], .02, 1, { y: 'lowpass', d: w, a: .0003 }); k.N([2600, 110], .5, 1, { y: 'lowpass', d: w }); k.U(128, 26, 1.2, 1.2, { d: w }); k.N([420, 70], 1.3, .5, { y: 'lowpass', k: 'b', at: .05, d: o }); k.S(120, 230, .42, .3, .1); k.C(.78, .2, .8); } },
  saber: { d: .8, n: 3, g: .5, gap: .08, p: 5, rj: .04, rv: .2, f(k) { // サーベル: 起動音+空気を裂く弧
    const o = k.room('metal', .2), w = k.D(o, 2.2, .8); for (const [f, v] of [[92, .5], [138, .3], [277, .14]]) k.T([f * .7, f * 1.35], .5, v, { y: 'sawtooth', a: .02, ft: .16, d: k.F(w, 'lowpass', 2300, 2.5) }); k.N([700, 5200], .16, .8, { a: .09, d: w, q: 1.6 }); k.N([5200, 900], .26, .6, { at: .15, a: .01, d: w, q: 1.4 }); k.T([420, 1500], .13, .12, { a: .08, d: w }); } },
  slash: { d: 1.05, n: 3, g: .62, gap: .06, p: 7, rj: .05, rv: .25, f(k) { // 斬撃命中: 溶断+金属の悲鳴
    const o = k.room('metal', .35), w = k.D(o, 3.4, .9); k.N([9000, 2600], .03, 1, { y: 'highpass', d: w, a: .0004 }); k.N([5200, 700], .26, .9, { d: w, q: .7 }); k.M([743, 1187, 1931, 2873, 4210], .55, .2, { d: o }); k.T([170, 44], .24, 1, { d: w }); k.T([1900, 360], .2, .25, { y: 'sawtooth', d: w }); k.R(k.low ? 6 : 12, .1, .7, 2200, 7000, .2, o); } },
  // --- 爆発 ---
  boom: { d: 2, n: 3, g: .66, gap: .055, p: 6, rj: .08, rv: .4, far: 'explodeFar', dl: 1, f(k, i) {
    const o = k.room('out', .4), w = k.D(o, 3.2, 1), q = [1, .86, 1.15][i]; k.N([9000, 3000], .016, 1, { y: 'lowpass', d: w, a: .0004 }); k.N([2700 * q, 95], .75, 1, { y: 'lowpass', d: w, ft: .5 }); k.U(120 * q, 30, .9, 1.1, { d: w }); k.N([850 * q, 240], .36, .5, { at: .03, d: w, q: .8 }); k.N([360, 80], 1.5, .4, { at: .06, y: 'lowpass', k: 'b', d: o }); k.R(k.low ? 5 : 12, .12, 1.2, 900, 4800, .16, o); } },
  boomL: { d: 3.9, n: 2, g: .95, gap: .1, p: 9, rj: .05, rv: .55, far: 'explodeFar', dl: 1, big: 1, ch: 2, f(k, i) {
    const o = k.room('out', .6), w = k.D(o, 3.6, 1), q = i ? .85 : 1; k.N([12000, 2200], .025, 1, { y: 'lowpass', d: w, a: .0004 }); for (const [at, v] of [[0, 1], [.085, .7], [.21, .5]]) { k.N([2300 * q, 70], 1.3, v, { at, y: 'lowpass', d: k.P(w, k.rr(-.6, .6)), ft: .9 }); k.U(92 * q, 24, 2, v, { at, d: w }); } k.N([240, 48], 3.4, .8, { at: .1, y: 'lowpass', k: 'b', d: o }); k.M([96, 143, 229, 377], 1.4, .1, { at: .05, d: w }); for (const s of [-1, 1]) k.R(k.low ? 6 : 14, .3, 2.7, 500, 4200, .15, k.P(o, s * .7)); } },
  explodeFar: { d: 2.8, n: 2, g: .55, gap: .12, p: 3, rj: .12, rv: .5, f(k) { const o = k.room('out', 1); k.N([520, 60], 1.5, 1, { y: 'lowpass', a: .02, d: o }); k.U(74, 27, 1.7, .9, { a: .015, d: o }); k.N([190, 50], 2.6, .9, { at: .12, a: .1, y: 'lowpass', k: 'b', d: o }); } },
  thunder: { d: 4.4, n: 2, g: .6, gap: .5, p: 5, rj: .1, rv: .3, dl: 1, ch: 2, f(k) { const o = k.room('out', .8), w = k.D(o, 2); for (let i = 0; i < 7; i++) k.N([k.rr(2600, 6000), 420], k.rr(.05, .16), k.rr(.25, .8), { at: i * .045 + k.r() * .04, d: k.P(w, k.rr(-.7, .7)), q: .6 }); k.N([700, 60], 2.6, 1, { at: .1, y: 'lowpass', d: w }); for (let i = 0; i < 5; i++) k.N([220, 60], 1.3, k.rr(.4, .9), { at: .4 + i * .5 + k.r() * .2, a: .16, y: 'lowpass', k: 'b', d: k.P(o, k.rr(-.8, .8)) }); } },
  // --- 被弾・命中 ---
  hit: { d: .5, n: 4, g: 0.68, gap: .06, p: 6, rj: .07, rv: .1, f(k) { const w = k.D(null, 3, 1); k.N([6200, 900], .035, 1, { y: 'lowpass', d: w, a: .0004 }); k.T([176, 44], .19, 1.1, { d: w }); k.N([1300, 300], .15, .7, { d: w }); k.M([327, 541, 893, 1470], .3, .18, { d: w }); } },
  armor: { d: .5, n: 4, g: .34, gap: .05, p: 4, rj: .08, rv: .12, f(k) { const p = k.rr(.85, 1.2); k.N([8000, 4200], .012, .8, { y: 'highpass', a: .0003 }); k.M([934 * p, 1567 * p, 2391 * p, 3512 * p, 4870 * p], .36, .3); k.T([260, 95], .07, .6); k.N([2400, 1200], .06, .4); } },
  shieldhit: { d: .75, n: 3, g: .42, gap: .06, p: 5, rj: .05, rv: .2, f(k) { const o = k.room('metal', .3); for (const [f, v] of [[587, .3], [659, .22], [880, .26], [1762, .1]]) k.T([f * 1.5, f], .5, v, { ft: .05, d: o }); k.N([5600, 1500], .22, .5, { q: 3, d: o }); k.N([900, 3600], .4, .12, { at: .03, q: 6, d: o }); k.T([150, 60], .15, .7); } },
  mark: { d: .11, n: 3, g: 0.42, gap: .05, p: 5, rj: .02, ui: 1, f(k) { k.T(2350, .05, .5, { a: .001 }); k.T(3520, .03, .2); k.N([4200, 3000], .012, .6); k.T([420, 220], .03, .4); } },
  crit: { d: .7, n: 2, g: .46, gap: .08, p: 7, rj: .01, ui: 1, f(k) { const o = k.room('metal', .25); k.C(0, .5, 1.5, o); k.T(1175, .3, .22, { at: .02, d: o }); k.T(1760, .42, .24, { at: .06, d: o }); k.T(3520, .2, .06, { at: .06, d: o }); } },
  break: { d: 1.7, n: 3, g: .72, gap: .1, p: 8, rj: .05, rv: .3, f(k) { // 部位破壊: 断裂→火花→脱落
    const o = k.room('metal', .4), w = k.D(o, 3.4, 1); k.N([7600, 400], .22, 1, { y: 'lowpass', d: w, a: .0004 }); k.U(145, 34, .6, 1.1, { d: w }); k.M([181, 293, 467, 743, 1187, 1931], .7, .28, { d: w }); k.T([780, 95], .42, .3, { y: 'sawtooth', at: .03, d: k.F(w, 'bandpass', 1500, 2) }); k.R(k.low ? 8 : 18, .1, 1.2, 1500, 8000, .24, o); k.C(.62, .3, .7, o); k.C(.86, .18, 1.1, o); } },
  // --- 機体 ---
  toMech: { d: 1.75, n: 2, g: 0.8, gap: .15, p: 9, rj: .015, rv: .22, ch: 2, f(k) { morph(k, 1); } },
  toJet: { d: 1.75, n: 2, g: .52, gap: .15, p: 9, rj: .015, rv: .22, ch: 2, f(k) { morph(k, 0); } },
  toQuad: { d: 1.75, n: 2, g: 0.84, gap: .15, p: 9, rj: .015, rv: .22, ch: 2, f(k) { morph(k, 2); } },
  transform: { alias: 'toMech' },
  servo: { d: .55, n: 4, g: .22, gap: .12, p: 2, rj: .08, rv: .05, f(k, i) { const p = [1, 1.25, .8, 1.5][i]; k.S(190 * p, 420 * p, 0, .42, .8); k.L(.41, .3, 1.1); } },
  lockdone: { d: .7, n: 1, g: .4, gap: .1, p: 7, ui: 1, f(k) { const o = k.room('metal', .2); k.L(0, .5, 1.2, o); for (const [f, at] of [[1175, 0], [1319, .055], [1760, .11]]) { k.T(f, at === .11 ? .36 : .07, .4, { at, d: o, a: .003 }); k.T(f * 2, .06, .1, { at, d: o }); } } },
  step: { d: .6, n: 4, g: 0.55, gap: .11, p: 3, rj: .07, rv: .14, f(k, i) { const w = k.D(null, 2.2, 1), p = .92 + i * .05; k.U(92 * p, 32, .3, 1.1, { d: w }); k.N([1100, 130], .1, .8, { y: 'lowpass', d: w }); k.M([263 * p, 431 * p, 702 * p], .14, .12, { d: w }); k.N([2600, 900], .16, .13, { at: .03, q: .7 }); k.S(150 * p, 240 * p, .1, .2, .1); } },
  stomp: { d: 1.7, n: 3, g: .95, gap: .16, p: 7, rj: .05, rv: .4, big: 1, f(k) { const o = k.room('out', .4), w = k.D(o, 3, 1); k.U(72, 23, 1, 1.2, { d: w }); k.N([900, 60], .5, 1, { y: 'lowpass', d: w }); k.M([88, 139, 217, 353, 571], .8, .2, { d: w }); k.R(k.low ? 5 : 10, .1, .9, 400, 2200, .2, o); k.S(60, 95, .25, .5, .16, { d: o }); } },
  jump: { d: .75, n: 2, g: 0.32, gap: .1, p: 4, rj: .06, rv: .15, f(k) { const w = k.D(null, 1.8, 1); k.L(0, .4, .7); k.T([75, 190], .16, .7, { d: w, a: .01 }); k.N([500, 3400], .24, .8, { a: .03, d: w, q: .8 }); k.N([2600, 600], .48, .5, { at: .16, a: .03, d: w, q: .7 }); } },
  land: { d: 1.15, n: 3, g: .72, gap: .1, p: 6, rj: .05, rv: .25, f(k) { const o = k.room('room', .3), w = k.D(o, 2.8, 1); k.U(104, 29, .6, 1.2, { d: w }); k.N([1800, 120], .22, 1, { y: 'lowpass', d: w }); k.M([197, 331, 523, 859], .3, .22, { d: w }); k.C(.05, .4, .75, o); k.N([1500, 500], .6, .16, { at: .06, a: .04, q: .6 }); k.N([3400, 5200], .3, .16, { at: .3, a: .03, q: 1 }); } },
  boost: { d: 1.3, n: 2, g: 0.36, gap: .12, p: 5, rj: .05, rv: .2, ch: 2, f(k) { const w = k.D(null, 2.4, 1); k.T([62, 150], .3, .9, { d: w, a: .015 }); k.N([420, 5200], .22, 1, { a: .05, d: w, q: .7 }); for (const s of [-1, 1]) k.N([4200, 900], 1, .5, { at: .12, a: .04, d: k.P(w, s * .7), q: .7 }); k.N([260, 90], 1, .8, { at: .05, y: 'lowpass', k: 'b', d: w }); } },
  dash: { d: .75, n: 3, g: .48, gap: .1, p: 5, rj: .06, rv: .18, ch: 2, f(k, i) { const w = k.D(null, 2.2, 1), s = i % 2 ? 1 : -1; k.L(0, .3, 1); k.T([90, 210], .12, .7, { d: w, a: .006 }); k.N([900, 6800], .1, 1, { a: .02, d: k.P(w, -s * .5), q: .8 }); k.N([5600, 700], .48, .7, { at: .08, a: .01, d: k.P(w, s * .5), q: .8 }); } },
  dodge: { alias: 'dash' },
  whoosh: { d: .9, n: 3, g: .4, gap: .08, p: 3, rj: .1, rv: .2, ch: 2, f(k, i) { for (const s of [-1, 1]) { k.N([380, 2600], .36, .9, { a: .28, ft: .32, d: k.P(null, s * (i - 1) * .5), q: 1.1 }); k.N([2600, 320], .46, .8, { at: .32, a: .02, d: k.P(null, -s * (i - 1) * .5), q: 1 }); } k.T([60, 130], .5, .3, { a: .2 }); } },
  reload: { d: .95, n: 2, g: .4, gap: .1, p: 5, rj: .03, rv: .08, ui: 1, f(k) { k.L(0, .7, .8); k.S(210, 330, .05, .26, .22); k.N([900, 2600], .16, .25, { at: .2, a: .06, q: 1.4 }); k.C(.42, .6, 1.25); k.L(.56, .5, 1.3); k.T([587, 880], .12, .07, { at: .58 }); } },
  empty: { d: .22, n: 2, g: .4, gap: .1, p: 5, rj: .03, ui: 1, f(k) { k.L(0, .8, .7); k.L(.055, .5, .55); } },
  charge: { d: 1.6, n: 2, g: 0.38, gap: .15, p: 6, rj: .02, rv: .3, ch: 2, f(k) { const g = k.G(null, 0); g.gain.setValueAtTime(.03, 0); g.gain.exponentialRampToValueAtTime(1, 1.25); g.gain.exponentialRampToValueAtTime(.002, 1.58); const w = k.D(g, 2, 1); for (const [f, d] of [[73, -8], [73, 9], [110, 0], [147, 5]]) { const o = k.osc(k.G(k.P(k.F(w, 'lowpass', 3600, 2), d / 12), .3), 'sawtooth', f, 0, k.dur, d); o.frequency.exponentialRampToValueAtTime(f * 5.4, 1.3); } const l = k.F(w, 'bandpass', 600, 3); k.E(l.frequency, [0, 500, 1.3, 7200]); k.noise(l); const am = k.G(w, .25), t = k.osc(am, 'sine', 440, 0); t.frequency.exponentialRampToValueAtTime(2350, 1.3); const m = k.lfo(am.gain, 9, .24); m.gain.value = .24; } },
  // --- 警告 ---
  lock: { d: .3, n: 1, g: .28, gap: .07, p: 6, ui: 1, f(k) { for (const [f, at] of [[1319, 0], [1760, .07]]) { k.T(f, .075, .5, { at, h: .02, a: .003 }); k.T(f * 2, .05, .12, { at }); k.N(5200, .004, .3, { at }); } } },
  warn: { d: .55, n: 1, g: .4, gap: .25, p: 8, ui: 1, f(k) { const l = k.F(null, 'lowpass', 3000, .7); for (const [f, at] of [[932, 0], [698, .13], [932, .26]]) { k.T(f, .12, .5, { at, y: 'triangle', h: .05, a: .003, d: l }); k.T(f * 1.5, .1, .16, { at, y: 'sawtooth', h: .04, a: .003, d: l }); } } },
  alarm: { d: 1.95, n: 1, g: .42, gap: .8, p: 8, rv: .5, ch: 2, f(k) { const o = k.room('hallS', .4), l = k.F(k.D(o, 1.6, 1), 'bandpass', 1050, .7); for (let i = 0; i < 3; i++) { const at = i * .6; for (const [r, v] of [[1, .5], [1.5, .3], [2.01, .2]]) { const s = k.T(392 * r, .5, v, { at, y: 'sawtooth', h: .34, a: .02, d: l }); s.frequency.setValueAtTime(370 * r, at); s.frequency.linearRampToValueAtTime(587 * r, at + .4); } } } },
  crowdsignal: { d: 3.2, n: 1, g: .42, gap: 1, p: 6, rv: .6, ch: 2, f(k) { const o = k.room('hallS', .7); for (const [f, at, t] of [[294, 0, .5], [330, .26, .4], [440, .52, 2.4]]) for (const d of [-8, 0, 8]) k.T(f, t, .24, { at, a: .03, h: t * .5, y: 'sawtooth', det: d, d: k.F(k.P(o, d / 12), 'lowpass', 1500, .8) }); for (let i = 0; i < 26; i++) { const at = .5 + k.r() * 1.2; k.N([k.rr(500, 900), k.rr(700, 1300)], k.rr(.5, 1.2), .09, { at, a: .3, q: 4, d: k.P(o, k.rr(-.9, .9)) }); } } },
  // --- 無線 ---
  radio: { d: .34, n: 3, g: .3, gap: .08, p: 7, ui: 1, f(k) { const l = k.F(k.F(k.D(null, 2.5, 1), 'lowpass', 3600, .7), 'highpass', 420, .7); k.N(1800, .008, 1, { d: l }); k.N([2500, 1900], .1, .7, { d: l, q: .6, h: .03 }); k.T(1175, .055, .3, { at: .12, h: .03, d: l }); k.T(1760, .07, .28, { at: .18, h: .035, d: l }); k.N(2200, .3, .06, { d: l, q: .4 }); } },
  radioEnd: { d: .32, n: 3, g: .26, gap: .08, p: 6, ui: 1, f(k) { const l = k.F(k.F(k.D(null, 2.5, 1), 'lowpass', 3400, .7), 'highpass', 420, .7); k.T(1319, .05, .22, { h: .02, d: l }); k.N([2600, 1500], .19, .9, { at: .06, h: .06, d: l, q: .5 }); k.N(1500, .01, .8, { at: .25, d: l }); } },
  vox: { d: .2, n: 6, g: .3, gap: 0, p: 5, ui: 1, f(k, i) { const V = [[730, 1150], [300, 2200], [340, 1000], [480, 1900], [460, 830], [600, 1500]][i], l = k.F(k.F(k.D(null, 3, 1), 'lowpass', 2900, .8), 'highpass', 500, .8), e = k.G(l, 0); k.E(e.gain, [0, .02, .025, 1, .1, .8, .19, .002]); for (const [f, v] of [[V[0], 1], [V[1], .6], [2700, .2]]) { const b = k.F(k.G(e, v * 2), 'bandpass', f, 7), o = k.osc(b, 'sawtooth', 128, 0); o.frequency.linearRampToValueAtTime(116, .2); } k.N([3200, 2400], .03, .3, { d: l }); } },
  // --- UI(上品に。ガラスと精密機械) ---
  ui: { d: .16, n: 3, g: .2, gap: .03, p: 5, rj: .008, ui: 1, f(k) { k.T(1760, .07, .4, { a: .002 }); k.T(3520, .04, .1); k.N([5200, 4200], .008, .4, { q: 1.5 }); k.T([330, 240], .03, .2); } },
  ok: { d: .75, n: 1, g: .3, gap: .05, p: 6, ui: 1, f(k) { const o = k.room('metal', .16); k.L(0, .28, 1.3, o); for (const [f, at, v] of [[1175, 0, .3], [1760, .05, .38], [2637, .1, .1]]) k.T(f, .52 - at, v, { at, a: .003, d: o }); k.T([180, 90], .09, .5); } },
  back: { d: .36, n: 1, g: .25, gap: .05, p: 6, ui: 1, f(k) { k.T(1175, .1, .34, { a: .002 }); k.T(784, .24, .36, { at: .05, a: .003 }); k.N(3800, .008, .3); k.T([240, 120], .06, .3); } },
  ng: { d: .4, n: 1, g: .32, gap: .08, p: 6, ui: 1, f(k) { const l = k.F(null, 'lowpass', 900, .8); for (const at of [0, .11]) { k.T([196, 185], .13, .5, { at, y: 'sawtooth', h: .03, d: l }); k.T([208, 196], .13, .4, { at, y: 'sawtooth', h: .03, d: l }); k.T([98, 80], .12, .6, { at }); } } },
  coin: { d: .85, n: 1, g: .3, gap: .05, p: 6, ui: 1, f(k) { const o = k.room('metal', .2); [[1175, 0], [1319, .05], [1760, .1], [2349, .16]].forEach(([f, at]) => { k.T(f, .5, .26, { at, a: .002, d: o }); k.T(f * 2.76, .12, .06, { at, d: o }); }); k.L(.0, .2, 1.6); } },
  ping: { d: 1.2, n: 1, g: .26, gap: .1, p: 4, ui: 1, f(k) { const o = k.room('hallS', .4); k.T([1190, 1175], .7, .5, { a: .004, d: o }); k.T(2350, .3, .08, { d: o }); k.T(1175, .4, .12, { at: .3, a: .01, d: o }); } },
  // --- 巨大兵器・演出 ---
  roar: { d: 3, n: 2, g: .92, gap: .3, p: 9, rj: .05, rv: .6, big: 1, ch: 2, f(k, i) { // 金属の咆哮
    const o = k.room('out', .6), w = k.D(o, 5, .9), q = i ? .88 : 1, g = k.G(w, 0); k.E(g.gain, [0, .02, .16, 1, 1.1, .8, 2.6, .002]); const a = k.F(k.G(g, .9), 'bandpass', 500, 3), b = k.F(k.G(g, .6), 'bandpass', 1300, 5), l = k.F(k.G(g, .5), 'lowpass', 260, 1); k.E(a.frequency, [0, 280, .5, 760, 2.5, 240]); k.E(b.frequency, [0, 900, .5, 1900, 2.5, 700]);
    for (const [f, d] of [[58, 0], [58, 23], [87, -9], [123, 11]]) { const s = k.osc(k.G(null, 0), 'sawtooth', f * q, 0, 2.7, d); s.frequency.setValueAtTime(f * q * .7, 0); s.frequency.exponentialRampToValueAtTime(f * q * 1.35, .5); s.frequency.exponentialRampToValueAtTime(f * q * .6, 2.6); k.lfo(s.detune, 27 + d * .1, 160); for (const x of [a, b, l]) s.connect(x); } const n = k.G(null, 0); k.noise(n, 0, 2.7); n.connect(a); k.noise(k.G(a, .5), 0, 2.7); k.U(64, 25, 2.4, .9, { d: o }); } },
  quake: { d: 2.6, n: 2, g: .95, gap: .2, p: 8, rj: .05, rv: .4, big: 1, ch: 2, f(k) { const o = k.room('out', .4), w = k.D(o, 3, 1); k.U(84, 21, 1.8, 1.2, { d: w }); k.N([1600, 50], .9, 1, { y: 'lowpass', d: w }); k.N([170, 46], 2.4, .9, { at: .08, a: .06, y: 'lowpass', k: 'b', d: w }); for (const s of [-1, 1]) k.R(k.low ? 6 : 14, .1, 1.8, 250, 1700, .28, k.P(o, s * .7)); } },
  ignite: { d: 2.6, n: 1, g: 0.5, gap: .4, p: 8, rv: .4, ch: 2, f(k) { const w = k.D(null, 2.6, 1); k.L(0, .4, .8); for (let i = 0; i < 5; i++) k.N(3600, .012, .4, { at: .08 + i * .06, d: w }); k.N([160, 1500], 1.4, .8, { at: .3, a: .7, d: w, q: .6 }); for (const s of [-1, 1]) k.N([500, 3600], 1.9, .6, { at: .55, a: .6, d: k.P(w, s * .7), q: .7 }); k.T([38, 92], 2, .9, { at: .3, a: .5, y: 'triangle', d: w }); k.T([420, 2350], 2.1, .1, { at: .35, a: .8, d: w }); k.U(95, 34, 1, .9, { at: .52, d: w }); } },
  clamp: { d: 1.2, n: 3, g: 0.85, gap: .06, p: 8, rj: .04, rv: .4, ch: 2, f(k, i) { const o = k.room('metal', .4); k.C(0, .95, [.8, .95, .7][i], o); k.N([3800, 1700], .4, .22, { at: .06, a: .02, q: .7, d: o }); k.L(.13, .4, .8, o); } },
  launch: { d: 3.4, n: 1, g: 0.6, gap: .5, p: 10, rv: .5, big: 1, ch: 2, f(k) { const o = k.room('hallS', .3), w = k.D(o, 3, 1); k.C(0, .8, .7, o); k.S(90, 540, .04, 1.1, .3, { d: w }); k.U(120, 28, 1.6, 1.1, { at: .05, d: w }); k.T([44, 210], 1.3, .8, { at: .05, a: .1, y: 'sawtooth', d: k.F(w, 'lowpass', 800, 1) }); for (const s of [-1, 1]) { k.N([260, 6800], 1.1, .9, { at: .05, a: .5, ft: .9, d: k.P(w, s * .6), q: .7 }); k.N([6200, 300], 2.2, .8, { at: 1.05, a: .02, d: k.P(w, -s * .6), q: .6 }); } k.N([240, 60], 2.6, .8, { at: .7, a: .2, y: 'lowpass', k: 'b', d: w }); } },
};
// 変形音: 開錠 → サーボ群と装甲スライド → 加速する噛み合わせ → 最終ロック(約0.93秒)。ロックの響きは主題の D-E-A
function morph(k, f) {
  const o = k.room('metal', .28, k.D(null, 2.6, 2.2)), P = x => k.P(o, x), lo = f === 2 ? .8 : f === 0 ? 1.18 : 1, hits = f === 2 ? [.5, .62, .73, .82] : f === 0 ? [.44, .57, .68, .77, .84] : [.34, .52, .66, .78, .86];
  k.C(0, .5, 1.25 * lo, P(-.2)); k.N([5200, 2200], .2, .3, { at: .02, a: .01, q: .7, d: P(.3) });
  const sv = f === 0 ? [[170, 520, .05, .34, -.6], [210, 700, .2, .36, .6], [260, 980, .42, .42, 0]] : f === 1 ? [[150, 380, .05, .34, .6], [130, 460, .24, .36, -.6], [180, 560, .46, .4, .1]] : [[110, 290, .05, .4, -.6], [95, 250, .26, .36, .6], [120, 340, .5, .38, 0]];
  for (const [a, b, at, t, x] of sv) k.S(a, b, at, t, .5, { d: P(x) });
  hits.forEach((at, i) => { const v = .3 + i * .085; k.L(at, v, (1.25 - i * .07) * lo, P(i % 2 ? .55 : -.55)); k.C(at + .008, v * .55, (1.15 - i * .06) * lo, P(i % 2 ? .4 : -.4)); k.N([900 + i * 260, 3000 + i * 320], .08, .2, { at: at - .05, a: .035, q: 1.3, d: P(i % 2 ? -.4 : .4) }); });
  const e = .93, w = k.D(o, 2.4, 1); k.C(e, 1, .86 * lo, w); k.U(f === 2 ? 92 : 118, 30, .6, 1, { at: e, d: w }); k.N([4200, 260], .12, .6, { at: e, y: 'lowpass', d: w });
  [[146.8, .2], [164.8, .32], [220, e]].forEach(([q, at], i) => { const t = i === 2 ? .75 : .28, g = i === 2 ? .3 : .13; for (const [r, v] of [[2, 1], [4.02, .4], [5.43, .22], [8.1, .1]]) k.T(q * r * (f === 0 ? 1.5 : f === 2 ? .75 : 1), t / Math.sqrt(r / 2), g * v, { at, d: P(0), a: .002 }); });
  if (f === 0) { k.N([500, 6500], .5, .5, { at: .5, a: .42, q: .8, d: P(-.4) }); k.N([5200, 900], .6, .55, { at: e, a: .01, q: .7, d: P(.4) }); k.T([700, 2600], .55, .07, { at: .5, a: .4, d: w }); }
  if (f === 1) k.N([3800, 5600], .42, .26, { at: e + .1, a: .03, q: .8, d: P(.3) });
  if (f === 2) { k.N([800, 90], .4, .8, { at: e, y: 'lowpass', d: w }); k.N([3000, 4200], .5, .24, { at: e + .12, a: .03, q: .8, d: P(-.3) }); }
}
// エンジンのループ音
const LOOPS = {
  eJet: { d: 2.4, g: 1, f(k) { const w = k.D(null, 1.8, 1); k.noise(k.F(k.G(w, .9), 'lowpass', 420, .6), 0, k.dur, 'b'); k.noise(k.F(k.G(w, .3), 'bandpass', 780, .7)); k.noise(k.F(k.G(w, .12), 'bandpass', 2400, .8)); const g = k.G(w, .16); k.lfo(g.gain, 23, .06); k.osc(g, 'sawtooth', 62); k.osc(g, 'sawtooth', 62.7); } },
  eWhn: { d: 2.4, g: 1, f(k) { for (const [f, v] of [[880, .3], [884, .2], [1318, .16], [1764, .1], [2637, .05]]) { const g = k.G(null, v); k.lfo(g.gain, k.rr(3, 9), v * .3); k.osc(g, 'sine', f); } k.noise(k.F(k.G(null, .5), 'bandpass', 1760, 9)); k.noise(k.F(k.G(null, .3), 'bandpass', 3500, 5)); } },
  eMch: { d: 2.4, g: 1, f(k) { const l = k.F(null, 'lowpass', 420, 1.2); for (const f of [55, 55.4, 82.4]) k.osc(k.G(l, .3), 'sawtooth', f); k.osc(k.G(null, .4), 'sine', 55); const g = k.G(null, .05); k.lfo(g.gain, 7.5, .03); k.osc(k.F(g, 'bandpass', 900, 3), 'square', 221); k.noise(k.F(k.G(null, .25), 'bandpass', 320, 1)); } },
  eQud: { d: 2.4, g: 1, f(k) { const w = k.D(null, 2.2, 1), g = k.G(w, .5); k.lfo(g.gain, 15, .3); for (const f of [41.2, 41.6, 61.7]) k.osc(k.F(k.G(g, .5), 'lowpass', 300, 1.5), 'sawtooth', f); k.noise(k.F(k.G(g, .8), 'lowpass', 260, 1), 0, k.dur, 'b'); const m = k.G(w, .05); k.lfo(m.gain, 15, .04); k.noise(k.F(m, 'bandpass', 1500, 2)); } },
  eBst: { d: 2.4, g: 1, f(k) { const w = k.D(null, 3, 1); k.noise(k.F(k.G(w, .8), 'bandpass', 1100, .5)); k.noise(k.F(k.G(w, .9), 'lowpass', 300, .8), 0, k.dur, 'b'); k.noise(k.F(k.G(w, .18), 'highpass', 4200, .7)); const g = k.G(w, .2); k.lfo(g.gain, 31, .14); k.osc(g, 'sawtooth', 48); } },
  rNoise: { d: 2.4, g: 1, f(k) { const l = k.F(k.F(null, 'lowpass', 3200, .7), 'highpass', 450, .7); k.noise(k.G(l, .4)); for (let i = 0; i < 22; i++) k.N(k.rr(900, 3000), .006, k.rr(.2, .8), { at: k.r() * 2.3, d: l }); const g = k.G(l, .04); k.osc(g, 'sine', 1012); } },
};

// ==================================================================
// 4) 作曲言語  旋律 'D4:6 E4:2'(音名:16分音符の数) / 和音 'Dm9 Gm7/D:8' / 打楽器 '9...5...'(強さ)
// ==================================================================
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUAL = { '': [0, 4, 7], m: [0, 3, 7], 5: [0, 7], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], 7: [0, 4, 7, 10], maj9: [0, 4, 7, 11, 2], m9: [0, 3, 7, 10, 2], 9: [0, 4, 7, 10, 2], add9: [0, 4, 7, 2], madd9: [0, 3, 7, 2], sus4: [0, 5, 7], sus2: [0, 2, 7], '7sus4': [0, 5, 7, 10], '9sus4': [0, 5, 7, 10, 2], dim: [0, 3, 6], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], '7b9': [0, 4, 7, 10, 1], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], aug: [0, 4, 8] };
const pcOf = s => (PC[s[0]] + (s[1] === '#' ? 1 : s[1] === 'b' ? 11 : 0)) % 12;
const noteCache = new Map();
function parseNotes(s) {
  let o = noteCache.get(s); if (o) return o; o = []; let t = 0, d = 4;
  for (const w of s.split(/[\s|]+/)) { if (!w) continue; const m = /^([A-G][#b]?)(\d)(?::([\d.]+))?(!?)$/.exec(w), r = /^-(?::([\d.]+))?$/.exec(w); if (r) { if (r[1]) d = +r[1]; t += d; continue; } if (!m) throw new Error('note? ' + w); if (m[3]) d = +m[3]; const n = PC[m[1][0]] + (m[1][1] === '#' ? 1 : m[1][1] === 'b' ? -1 : 0) + (+m[2] + 1) * 12; o.push([t, n, d, m[4] ? 1.18 : 1]); t += d; }
  o.len = t; noteCache.set(s, o); return o;
}
function parseChords(s, st) {
  const o = []; let t = 0; for (const w of s.split(/[\s|]+/)) { if (!w) continue; const [n, d] = w.split(':'), m = /^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(n); if (!m || !QUAL[m[2]]) throw new Error('chord? ' + w); const r = pcOf(m[1]), L = d ? +d : st; o.push({ t, d: L, pcs: QUAL[m[2]].map(x => (r + x) % 12), root: r, bass: m[3] ? pcOf(m[3]) : r, name: n }); t += L; }
  o.len = t; return o;
}
// 声部連結: 直前の和音から最も動きの少ない配置を選ぶ。半音の密集は避ける
function voicing(ch, lo, hi, n, prev) {
  const p = ch.pcs, want = p.length <= n ? p : n === 3 && p.length >= 4 ? [p[1], p[3], p[2]] : p.length === 5 && n === 4 ? [p[1], p[2], p[3], p[4]] : p.slice(0, n), pool = []; for (let m = lo; m <= hi; m++) if (want.includes(m % 12)) pool.push(m);
  let best = null, bs = 1e9; for (let i = 0; i < pool.length; i++) { const v = [pool[i]]; for (let j = i + 1; j < pool.length && v.length < n; j++) if (pool[j] - v[v.length - 1] > 2 || v.length > n - 2 && pool[j] - v[v.length - 1] > 1) v.push(pool[j]); if (v.length < Math.min(n, 3)) continue; let c = 0; const set = new Set(v.map(x => x % 12)); c += (want.length - Math.min(want.length, set.size)) * 7; if (prev) { for (const x of v) { let d = 99; for (const y of prev) d = Math.min(d, Math.abs(x - y)); c += d; } } else c += Math.abs(v[0] - (lo + 3)) * .8; for (let j = 1; j < v.length; j++) if (v[j] - v[j - 1] === 1) c += 9; if (c < bs) { bs = c; best = v; } }
  return best || pool.slice(0, n);
}
// --- パート生成子。x = {st,bars,len,ch,tr,add(楽器,音,開始,長さ,強さ,層,オプション)} ---
const V = c => c === '.' || c === '-' ? 0 : +c / 9, strip = s => s.replace(/[\s|]/g, '');
const cres = (o, t, len) => o.cr ? o.cr[0] + (o.cr[1] - o.cr[0]) * t / len : 1;
const pad = (i, lo, hi, n, v, o = {}) => x => { let pv = null; const m = isLow() && n > 3 ? 3 : n; for (const c of x.ch) { pv = voicing(c, lo, hi, m, pv); pv.forEach((q, j) => x.add(i, q, c.t, c.d + (o.ov ?? .6), v * cres(o, c.t, x.len) * (j ? .92 : 1), o, 1)); } };
const at = (x, t) => { let c = x.ch[0]; for (const k of x.ch) if (k.t <= t) c = k; return c; };
const stab = (i, pat, lo, hi, n, v, o = {}) => x => { const p = strip(pat); let pv = null, pc = null, vo = null; for (let t = 0; t < x.len; t++) { const a = V(p[t % p.length]); if (!a) continue; const c = at(x, t); if (c !== pc) { vo = voicing(c, lo, hi, n, pv); pv = vo; pc = c; } let d = o.d || 0; if (!d) { d = 1; while (d < 16 && p[(t + d) % p.length] === '-') d++; } for (const q of vo) x.add(i, q, t, d, v * a * cres(o, t, x.len), o, 1); } };
const mel = (i, s, v, o = {}) => x => { const N = parseNotes(s); for (let b = 0; b < x.len; b += N.len) for (const [t, n, d, a] of N) { if (b + t >= x.len) break; for (const h of o.oct || [0]) x.add(i, n + h + (o.tr || 0), (b + t) * 1, d * (o.leg || 1), v * a * cres(o, b + t, x.len), o, 2); } };
const ost = (i, pat, lo, v, o = {}) => x => { const p = strip(pat); let lc = null, lad = null; for (let t = 0; t < x.len; t++) { const c = p[t % p.length]; if (c === '.') continue; const ch = at(x, t); if (ch !== lc) { lc = ch; const s = o.tri ? ch.pcs.slice(0, 3) : ch.pcs; lad = []; for (let m = lo; m < lo + 40; m++) if (s.includes(m % 12)) lad.push(m); } const ac = t % 4 === 0 ? 1 : t % 2 === 0 ? .8 : .66; x.add(i, lad[parseInt(c, 36)], t, o.d || 1, v * (o.flat ? 1 : ac) * cres(o, t, x.len), o); } };
const bass = (i, pat, lo, v, o = {}) => x => { const p = strip(pat); for (let t = 0; t < x.len; t++) { const c = p[t % p.length]; if (c === '.' || c === '-') continue; const ch = at(x, t); let m = lo + ((ch.bass - lo) % 12 + 12) % 12; if (c === 'f') { const five = (ch.root + 7) % 12; m = lo + ((five - lo) % 12 + 12) % 12; } if (c === 'o') m += 12; let d = 1; while (d < 32 && t + d < x.len && p[(t + d) % p.length] === '-') d++; x.add(i, m, t, d * (o.leg || .95), v * (t % 4 ? .86 : 1) * cres(o, t, x.len), o, 3); } };
const drum = (i, pat, v, o = {}) => x => { const p = strip(pat); for (let t = 0; t < x.len; t++) { const a = V(p[t % p.length]); if (a) x.add(i, 0, t, 0, v * a * cres(o, t, x.len), o); } };
const hit = (i, bar, v, o = {}) => x => x.add(i, o.m || 0, bar * x.st + (o.s || 0), o.d || 0, v, o); // 単発。swl/ris は頂点が指定位置に合う
// セクションを並べて時系列のイベント列へ。 form: 'I A B+2'(+2=2半音上へ転調)
function compile(song) {
  const st = song.st || 16, sp = 60 / song.bpm / 4, low = isLow(), r = rng(7), ev = [], marks = []; let T = 0, loop = 0; const form = song.form.split(' ');
  form.forEach((f, fi) => {
    const [n, tr] = f.split('+'), S = song.sec[n], ch = parseChords(S.ch, st), tp = tr ? +tr : 0; if (tp) for (const c of ch) { c.pcs = c.pcs.map(q => (q + tp) % 12); c.root = (c.root + tp) % 12; c.bass = (c.bass + tp) % 12; } if (fi === (song.loop || 0)) loop = T; marks.push([T, f, ch.len / st]);
    const held = []; const x = { st, len: ch.len, ch, add(i, m, t, d, v, o, kind) { if (o.hq && low) return; const I = INST[i], dr = I.bus === 5 && !I.r; const off = dr || o.tight ? (r() - .5) * .004 : (r() - .5) * .012; let tt = (T + t) * sp + off; if (i === 'swl') tt = (T + t) * sp - 1.94; if (i === 'ris') tt = (T + t) * sp - 3.5; if (kind) held.push([t, t + d, m + tp + (o.up || 0), kind, ev.length]); ev.push([Math.max(0, tt), i, dr ? 0 : m + tp + (o.up || 0), d * sp, v * (.94 + r() * .12), o.l || 0, (o.sc ? 1 : 0) + (kind > 1 || o.sc || i === 'imp' ? 2 : 0), o.a || 0]); } };
    for (const p of S.p) p(x); T += ch.len;
    // 自動配置した和音が、旋律や他の和音と半音でぶつかる音だけを間引く
    const kept = held.filter(h => h[3] === 2), dead = new Set(); for (const h of held) { if (h[3] !== 1) continue; let bad = false; for (const q of kept) { const iv = Math.abs(q[2] - h[2]); if ((iv === 1 || iv === 13) && Math.min(q[1], h[1]) - Math.max(q[0], h[0]) >= 3) { bad = true; break; } } if (bad) dead.add(h[4]); else kept.push(h); } for (const i of dead) ev[i][4] = 0;
  });
  for (let i = ev.length - 1; i >= 0; i--) if (!ev[i][4]) ev.splice(i, 1);
  ev.sort((a, b) => a[0] - b[0]); const lt = loop * sp, N = ev.length, o = { t: new Float32Array(N), i: [], m: new Uint8Array(N), d: new Float32Array(N), v: new Float32Array(N), l: new Int8Array(N), k: new Uint8Array(N), a: new Float32Array(N), n: N, len: T * sp, loop: lt, li: 0, marks: marks.map(q => [q[0] * sp, q[1], q[2]]), inst: new Set(), bars: T / st, song };
  ev.forEach((e, j) => { o.t[j] = e[0]; o.i.push(e[1]); o.m[j] = e[2]; o.d[j] = e[3]; o.v[j] = e[4]; o.l[j] = e[5]; o.k[j] = e[6]; o.a[j] = e[7]; o.inst.add(e[1]); if (e[0] < lt - .03) o.li = j + 1; }); return o;
}

// ==================================================================
// 5) 楽曲 — 全曲を1つの主題で統一する
// 主題「三形態の動機」: 1-2-5度(D-E-A)。長調でも短調でも成立し、機体のように姿を変える。
// 帝国の動機: それを歪めた 1-♭2-5度(C-D♭-G)。最終戦では両者が同時に鳴ってぶつかる。
// ==================================================================
const TA = 'D4:6 E4:2 A4:8 | D5:6 C5:2 A4:8 | A4:6 Bb4:2 C5:6 A4:2 | G4:12 E4:4 | D4:6 E4:2 A4:8 | F5:6 E5:2 D5:8 | D5:4 C5:4 Bb4:4 D5:4 | A4:16';
const TB = 'D5:6 E5:2 F5:4 C5:4 | E5:6 D5:2 C5:4 G4:4 | C5:6 D5:2 E5:4 A4:4 | D5:8 C5:4 D5:4 | D5:6 E5:2 F5:4 A5:4 | G5:6 F5:2 E5:4 C5:4 | F5:6 E5:2 D5:4 Bb4:4 | D5:8 C#5:8';
const TAM = 'D4:6 E4:2 A4:8 | D5:6 C#5:2 A4:8 | B4:6 C#5:2 D5:6 B4:2 | A4:12 E4:4 | D4:6 E4:2 A4:8 | F#5:6 E5:2 D5:8 | D5:4 C#5:4 B4:4 G4:4 | A4:16';
const TBM = 'B4:6 C#5:2 D5:4 A4:4 | C#5:6 B4:2 A4:4 E4:4 | A4:6 B4:2 C#5:4 F#4:4 | B4:8 A4:4 B4:4 | B4:6 C#5:2 D5:4 F#5:4 | E5:6 D5:2 C#5:4 A4:4 | D5:6 C#5:2 B4:4 G4:4 | D5:8 C#5:8';
const TE = 'C4:6 Db4:2 G4:8 | Ab4:6 G4:2 F4:8 | G4:6 Ab4:2 C5:8 | Bb4:12 F4:4 | C4:6 Db4:2 G4:8 | Ab4:6 C5:2 F5:8 | Eb5:4 Db5:4 C5:4 Ab4:4 | G4:8 B4:8';
// 主題の対旋律(二分音符で下行・上行を支える)
const CA = 'F4:8 E4:8 | D4:8 F4:8 | C4:8 A3:8 | C4:8 E4:8 | F4:8 A4:8 | D4:8 F4:8 | G4:8 F4:8 | D4:8 C#4:8';
const CB = 'F4:8 A4:8 | G4:8 E4:8 | E4:8 G4:8 | F4:8 A4:8 | F4:8 D5:8 | G4:8 G4:8 | D5:8 G4:8 | G4:8 E4:8';
const HA = 'Dm Bbmaj7 F C Dm Bbmaj7 Gm7 Asus4:8 A:8', HB = 'Bbmaj7 C Am7 Dm7 Bbmaj7 C Gm9 A7sus4:8 A7:8';
const HAM = 'D Bm7 Gmaj7 A D/F# Gmaj7 Em7 Asus4:8 A:8', HBM = 'Gmaj7 A F#m7 Bm7 Gmaj7 A Em9 A7sus4:8 A7:8';
const trc = (s, n) => s.replace(/([A-G][#b]?)([^\s/:|]*)(\/([A-G][#b]?))?/g, (m, r, q, _, b) => { const N = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'], f = z => N[(pcOf(z) + n + 120) % 12]; return f(r) + q + (b ? '/' + f(b) : ''); });
const dbl = s => s.replace(/:(\d+)/g, (m, d) => ':' + d * 2), dblc = s => s.split(/\s+/).map(w => { const [n, d] = w.split(':'); return d ? n + ':' + d * 2 : n + ' ' + n; }).join(' ');
const G16 = '0212 0212 0313 0212';

const SONGS = {
  // ---- タイトル: ニ短調。静かな導入→ホルンの主題→全合奏の「解放」→転調 ----
  title: { bpm: 72, g: 1.1, sc: .12, rv: 1.25, form: 'I A A2 B C B+2 O', loop: 0, sec: {
    I: { ch: 'Dm9 Dm9 Bbmaj7/D Bbmaj7/D Gm9/D Dm9 Bbmaj9 A7sus4', p: [hit('imp', 0, .55), hit('brm', 0, .5, { m: 26, d: 48 }), hit('brm', 4, .5, { m: 26, d: 48 }), bass('drn', 'r---------------', 26, .42, { leg: 1.05 }), mel('pno', 'D5:6 E5:2 A5:24 | -:32 | D5:6 E5:2 A5:16 F5:8 | -:32', .5), mel('pno', '-:32 | D4:6 E4:2 A4:8 G4:16 | -:32 | A4:6 G4:2 F4:8 E4:16', .36), pad('str', 55, 76, 4, .3, { cr: [.3, 1.25], a: .7 }), pad('cho', 55, 74, 3, .3, { cr: [0, 1.2], a: .8, hq: 1 }), drum('tkL', '4............... ................', .6), drum('tic', '3...2...3...2...', .5, { cr: [0, 1] }), hit('swl', 8, .7)] },
    A: { ch: HA, p: [hit('crs', 0, .4), hit('tkE', 0, .6), mel('hrn', TA, .7), mel('hrn', TA, .3, { up: -12, hq: 1 }), pad('str', 53, 74, 4, .4), bass('str', 'r---------------', 36, .5, { leg: 1.03 }), ost('pno', '0.2.4.2.3.2.4.2.', 62, .26), drum('tkL', '7.........4..... 5...........3.4.', .7), drum('tic', '3...2...3...2...', .5), hit('swl', 8, .7)] },
    A2: { ch: HA, p: [hit('crs', 0, .6), hit('tkE', 0, .8), mel('str', TA, .68, { oct: [12, 0] }), mel('hrn', TA, .66), mel('sol', CA, .5, { up: 12, hq: 1 }), mel('hrn', CA, .42), pad('brs', 50, 70, 3, .24, { cr: [.4, 1.3], a: .4 }), ost('spc', G16, 50, .5), ost('spc', '0...0...0...0.0.', 38, .55), bass('str', 'r-------r-------', 31, .5), drum('tkL', '9.....5...6..... 8.....5...6.4.6.', .75), drum('tkH', '....3.......3.3. ....3...3...4.45', .5, { cr: [.4, 1.1] }), hit('ris', 8, .6), hit('swl', 8, .9), hit('swl', 4, .5)] },
    B: { ch: HB, p: [hit('imp', 0, .8), hit('crs', 0, .9), hit('crs', 4, .7), mel('brs', TB, .62), mel('cho', TB, .62, { oct: [0, -12] }), mel('str', TB, .62, { oct: [0, 12] }), mel('hrn', CB, .6), pad('cho', 55, 74, 4, .34, { hq: 1 }), pad('brs', 48, 67, 3, .3), ost('spc', '0213 0213 0213 0213', 50, .56), bass('brs', 'r-------r-----f-', 31, .4), bass('bas', 'r---r---r---r-r-', 26, .5, { sc: 0 }), drum('kik', '9.......9.....5.', .75, { sc: 1 }), drum('tkE', '9............... 7.........5.....', .7), drum('tkH', '..3.5..3..3.5.44', .55), drum('snr', '........7....... ........7...3456', .5), hit('swl', 4, .7)] },
    C: { ch: 'Dm9 Bbmaj9 Gm9 A7sus4 Dm/F Bbmaj7 Gm9 B7sus4:8 B7:8', p: [hit('imp', 0, .5), mel('pno', 'D5:6 E5:2 A5:8 | D5:6 C5:2 A4:8 | Bb4:6 A4:2 D5:8 | E5:16 | -:64', .5, {}), mel('sol', '-:64 | D5:6 E5:2 A5:8 | F5:6 E5:2 D5:8 | A5:4 G5:4 F5:4 D5:4 | E5:8 D#5:8', .55), pad('str', 53, 74, 4, .34, { cr: [.5, 1.4], a: .5 }), bass('drn', 'r---------------', 26, .34), ost('spc', G16, 62, .3, { cr: [-.4, 1.4] }), drum('tkL', '........5....... ................', .5), drum('snr', '1111111111111111', .5, { cr: [-.7, 1.4] }), drum('tkH', '..............56', .6, { cr: [-.6, 1] }), hit('ris', 8, .9), hit('swl', 8, 1)] },
    O: { ch: 'Em9 Cmaj9 Am9 Em9/B A7sus4 A7sus4', p: [hit('imp', 0, .8), hit('crs', 0, .8), hit('brm', 0, .5, { m: 28, d: 48 }), pad('str', 55, 76, 4, .5, { cr: [1, .3] }), pad('cho', 55, 74, 3, .5, { cr: [1, .1] }), mel('hrn', 'E4:6 F#4:2 B4:24 | -:16 | -:16 | -:32', .55), mel('pno', '-:32 | E5:6 F#5:2 B5:8 | G5:16 | A4:6 B4:2 E5:24', .42), bass('drn', 'r---------------', 26, .4), drum('tkL', '8............... ................', .6)] },
  } },
  // ---- 基地: ト短調。整備場の落ち着いた鼓動と希望 ----
  base: { bpm: 88, g: 1.3, sc: .14, rv: 1.05, form: 'I A A2 B C A2 B', loop: 1, sec: {
    I: { ch: 'Gm9 Gm9 Ebmaj9 Ebmaj9', p: [pad('pad', 55, 74, 4, .5, { cr: [.4, 1], a: .8 }), ost('plk', '0...2...3...2...', 62, .3, { cr: [.3, 1] }), bass('bas', 'r-------------..', 31, .4), drum('shk', '3.2.3.2.3.2.3.2.', .5, { cr: [.3, 1] }), drum('pip', '........2....... ................', .5)] },
    A: { ch: trc(HA, 5), p: [mel('pno', TA, .56, { up: 5 }), pad('pad', 55, 74, 4, .5), bass('bas', 'r-----r---r--.r.', 31, .52), ost('plk', '0..2..3.2..3..2.', 62, .27), drum('kik', '8......5..8.....', .55, { sc: 1 }), drum('snr', '....2.......3...', .42), drum('shk', '4.2.4.2.4.2.4.23', .55), drum('pip', '..............2. ................ ......2......... ................', .5)] },
    A2: { ch: trc('Dm9 Bbmaj9 Fadd9 C Dm9 Bbmaj7 Gm9 A7sus4', 5), p: [mel('hrn', TA, .4, { up: 5 }), mel('pno', CA, .42, { up: 17 }), pad('pad', 55, 74, 4, .42), pad('str', 55, 74, 3, .3, { cr: [.5, 1.2] }), bass('bas', 'r-----r---r--.r.', 31, .55), ost('plk', '0.32.3.2.03.2.3.', 62, .27), drum('kik', '8......5..8..3..', .6, { sc: 1 }), drum('snr', '....4.......5..1', .46), drum('shk', '4.2.4.2.4.2.4.23', .6), drum('hat', '..3...3...3...32', .55), drum('mtl', '................ ................ ................ ............2...', .4), hit('swl', 8, .4)] },
    B: { ch: trc(HB, 5), p: [hit('crs', 0, .3), mel('str', TB, .46, { up: 5, oct: [0, -12] }), mel('pno', TB, .42, { up: 5 }), mel('hrn', CB, .42, { up: 5 }), pad('cho', 55, 74, 3, .26, { hq: 1 }), pad('pad', 55, 74, 4, .42), bass('bas', 'r---r-r-..r-r-o-', 31, .55), ost('plk', '0.32.3.2.03.2.3.', 62, .24), drum('kik', '8.....8...8.....', .62, { sc: 1 }), drum('snr', '....5.......5..2', .5), drum('shk', '4.2.4.2.4.2.4.23', .6), drum('hat', '..4...4...4...42', .55), drum('tkL', '6............... ................', .45)] },
    C: { ch: 'Ebmaj9 Dm7 Cm9 F9sus4 Ebmaj9 Gm7/D Cm9 D7sus4', p: [mel('sol', '-:16 | A4:6 Bb4:2 D5:8 | G5:6 F5:2 D5:8 | C5:16 | G4:6 A4:2 D5:8 | F5:6 D5:2 Bb4:8 | D5:6 C5:2 Bb4:4 G4:4 | A4:16', .42), pad('pad', 53, 74, 4, .5), pad('str', 55, 74, 3, .3), ost('pno', '0..2..4...3..2..', 60, .3), bass('bas', 'r-------------..', 31, .4), drum('shk', '3...3...3...3...', .45), drum('pip', '......2......... ............2...', .42), drum('kik', '6.........4.....', .5, { sc: 1 }), hit('swl', 8, .5)] },
  } },
  // ---- フィールド: イ短調。層0=空気 層1=律動 層2=管弦 層3=戦意 ----
  field: { bpm: 112, g: 1.22, ad: 1, sc: .16, rv: 1.1, form: 'I M M2 B D M2+3 B+3', loop: 1, sec: {
    I: { ch: 'Am9 Am9 Fmaj7 Esus4', p: [pad('pad', 52, 72, 4, .5, { cr: [.4, 1], a: .7 }), ost('plk', '0.2.3.2.4.2.3.2.', 57, .3, { cr: [.3, 1] }), bass('bas', 'r-------------..', 33, .4), hit('tkE', 0, .5), hit('swl', 4, .5)] },
    M: { ch: 'Am9 Am9 Fmaj7 Fmaj7 C G/B Dm9 Esus4:8 E:8', p: [mel('hrn', 'A4:12 B4:4 | E5:16 | C5:12 B4:4 | A4:8 E4:8 | G4:12 A4:4 | B4:8 D5:8 | F5:6 E5:2 D5:8 | B4:16', .56), pad('pad', 52, 72, 4, .5), ost('plk', '0.2.3.2.4.2.3.2.', 57, .32), bass('bas', 'r-r-..r-r-..r-r.', 33, .5), drum('kik', '8.......8.......', .55, { sc: 1 }), drum('shk', '3.2.4.2.3.2.4.2.', .5), ost('spc', '0.0.1.0.2.0.1.0.', 45, .5, { l: 1 }), drum('snr', '....3.......3..1', .45, { l: 1 }), drum('hat', '..4...4...4...43', .6, { l: 1 }), drum('tkL', '7.....4...5.....', .6, { l: 2 }), pad('str', 57, 76, 3, .36, { l: 2 }), drum('tkH', '..3..3..4..3..34', .5, { l: 3 }), stab('brs', '9-....5-......7-', 52, 69, 3, .34, { l: 3 })] },
    M2: { ch: 'Am9 Am9 Fmaj9 Fmaj7 C G/B Dm9 Esus4:8 E:8', p: [mel('str', 'A4:12 B4:4 | E5:12 D5:4 | C5:12 B4:4 | A4:8 C5:8 | G4:12 A4:4 | B4:8 D5:8 | F5:6 E5:2 D5:8 | B4:12 E5:4', .52, { oct: [0, 12] }), mel('hrn', 'E4:16 | C5:8 A4:8 | A4:16 | F4:8 A4:8 | E4:16 | D4:8 G4:8 | A4:8 F4:8 | A4:8 G#4:8', .48), pad('pad', 52, 72, 4, .42), ost('plk', '0.2.3.2.4.2.3.2.', 57, .3), ost('spc', '0212021303120212', 57, .42), bass('bas', 'r-r-..r-r-..r-o.', 33, .54), drum('kik', '8.......8.....4.', .6, { sc: 1 }), drum('shk', '3.2.4.2.3.2.4.2.', .5), drum('tkL', '6............... ..........4.....', .55), ost('spc', '0.00.00.0.00.00.', 45, .5, { l: 1 }), drum('snr', '....4.......4..2', .5, { l: 1 }), drum('hat', '..4...4...4...43', .6, { l: 1 }), drum('tkL', '7.....4...5...4.', .62, { l: 2 }), pad('brs', 50, 69, 3, .28, { l: 2, cr: [.7, 1.2] }), drum('tkH', '..3..3..4..3..34', .5, { l: 3 }), bass('chg', 'r.rr..r.r.rr..r.', 33, .34, { l: 3 }), hit('swl', 8, .6)] },
    B: { ch: trc(HB, -5), p: [hit('crs', 0, .5), mel('hrn', TB, .6, { up: -5 }), mel('str', TB, .54, { up: -5, oct: [12, 0] }), pad('cho', 53, 72, 3, .34, { l: 1 }), pad('pad', 52, 72, 4, .42), ost('plk', '0.2.3.2.4.2.3.2.', 57, .28), ost('spc', '0213021302130213', 57, .44), bass('bas', 'r-r-r-r-r-r-r-o-', 33, .56), drum('kik', '8...6...8...6...', .6, { sc: 1 }), drum('shk', '3.2.4.2.3.2.4.2.', .5), drum('tkL', '7.........5.....', .6), drum('snr', '....5.......5.12', .52, { l: 1 }), drum('hat', '3.4.3.4.3.4.3.43', .55, { l: 1 }), mel('brs', TB, .4, { up: -5, l: 2 }), pad('brs', 48, 67, 3, .26, { l: 2 }), drum('tkH', '..3..3..4..3..34', .55, { l: 2 }), drum('tkE', '7............... 6.......5.......', .6, { l: 3 }), bass('chg', 'r.rr..r.r.rr..r.', 33, .34, { l: 3 })] },
    D: { ch: 'Am D/A Am9 D/A Fmaj7 G Am7 Esus4:8 E7:8', p: [mel('pno', 'E5:6 D5:2 C5:8 | A4:6 B4:2 D5:8 | E5:6 G5:2 E5:8 | F#5:12 D5:4 | A4:6 B4:2 E5:8 | D5:6 C5:2 B4:8 | C5:6 B4:2 A4:4 G4:4 | A4:8 G#4:8', .5), pad('pad', 52, 72, 4, .5), pad('str', 57, 76, 3, .28, { cr: [.4, 1.3] }), ost('plk', '0...3...2...4...', 57, .3), bass('bas', 'r-------------..', 33, .46), drum('shk', '3...3...3...3...', .5), drum('pip', '................ ............2...', .4), ost('spc', '0.0.1.0.2.0.1.0.', 45, .5, { l: 1 }), drum('kik', '8.......8.......', .55, { sc: 1, l: 1 }), drum('snr', '....3.......3..1', .45, { l: 1 }), drum('tkL', '7..4..4.7..4..4.', .6, { l: 2 }), bass('chg', 'r..r..r.r..r..r.', 33, .34, { l: 3 }), hit('swl', 8, .7), hit('ris', 8, .5, { l: 1 })] },
  } },
  // ---- 戦闘: ホ短調 3+3+2 の駆動 ----
  battle: { bpm: 144, g: 1.12, ad: 1, sc: .22, rv: .8, form: 'I R R2 A B K R2 A+3 B+3', loop: 1, sec: {
    I: { ch: 'Em Em C D', p: [hit('imp', 0, .9), hit('brm', 0, .5, { m: 28, d: 24 }), mel('chg', 'E2:3 E2:3 E2:2 G2:3 E2:3 D2:2', .62, {}), ost('spc', '0..0..0.0..0..1.', 40, .7), drum('tkE', '9..7..7.9..7..7.', .55), drum('kik', '9..9..9.9..9..9.', .6, { sc: 1 }), drum('tkH', '................ ................ ................ 4.4.5.5.66778899', .6), hit('ris', 4, .7), hit('swl', 4, .8)] },
    R: { ch: 'Em Em Cmaj7 D Em G Am7 Bsus4:12 B:4', p: [hit('crs', 0, .7), mel('brs', 'E4:3 F#4:3 B4:6 A4:4 | G4:6 F#4:2 E4:8 | E4:3 G4:3 C5:6 B4:4 | A4:6 F#4:2 D4:8 | E4:3 F#4:3 B4:6 D5:4 | B4:6 A4:2 G4:8 | A4:3 B4:3 C5:6 E5:4 | F#5:8 E5:4 D#5:4', .5), bass('bas', 'r.rr.rr.r.rr.rr.', 28, .6), ost('spc', '0101021001010310', 52, .6), drum('kik', '9..5..8.9.5..5..', .8, { sc: 1 }), drum('snG', '....7.......7...', .56), drum('hat', '4.3.4.3.4.3.4.33', .6), drum('tkL', '8.....5...6.....', .55), bass('chg', 'r.rr.rr.r.rr.rr.', 28, .5, { l: 1 }), drum('tkH', '..4..4....4..445', .55, { l: 1 }), stab('brs', '9..9..9-........', 52, 67, 3, .3, { l: 2 }), drum('mtl', '....4.......4...', .4, { l: 2 }), pad('cho', 57, 74, 3, .34, { l: 3 })] },
    R2: { ch: 'Em Em Cmaj7 D Em G Am7 Bsus4:12 B:4', p: [hit('crs', 0, .7), mel('brs', 'E4:3 F#4:3 B4:6 A4:4 | G4:6 F#4:2 E4:8 | E4:3 G4:3 C5:6 B4:4 | A4:6 F#4:2 D4:8 | E4:3 F#4:3 B4:6 D5:4 | B4:6 A4:2 G4:8 | A4:3 B4:3 C5:6 E5:4 | F#5:8 E5:4 D#5:4', .5, { oct: [0, -12] }), mel('str', 'B4:16 | E5:8 D5:8 | C5:8 E5:8 | D5:8 F#5:8 | G5:16 | D5:8 B4:8 | E5:8 C5:8 | E5:12 D#5:4', .55, { oct: [0, 12] }), bass('bas', 'r.rr.rr.r.rr.ro.', 28, .6), ost('spc', '0212021303120213', 52, .6), drum('kik', '9..5..8.9.5..5.4', .8, { sc: 1 }), drum('snG', '....7.......7..3', .56), drum('hat', '4.3.4.3.4.3.4.33', .6), drum('tkL', '8.....5...6.....', .55), bass('chg', 'r.rr.rr.r.rr.rr.', 28, .5, { l: 1 }), drum('tkH', '..4..4..4.4..445', .55, { l: 1 }), stab('brs', '9..9..9-........', 52, 67, 3, .3, { l: 2 }), drum('mtl', '....4.......4...', .4, { l: 2 }), pad('cho', 57, 74, 3, .36, { l: 3 }), hit('swl', 8, .7)] },
    A: { ch: trc(HA, 2), p: [hit('crs', 0, .8), hit('tkE', 0, .9), mel('hrn', TA, .8, { up: 2 }), mel('brs', TA, .42, { up: 2, l: 1 }), mel('str', CA, .5, { up: 14 }), bass('bas', 'r.rr.rr.r.rr.ro.', 28, .6), bass('chg', 'r-----r-r-----r-', 28, .46), ost('spc', G16, 52, .6), drum('kik', '9.....5.9.5.....', .8, { sc: 1 }), drum('snG', '....7.......7...', .56), drum('hat', '4.3.4.3.4.3.4.33', .6), drum('tkL', '7..4..5...6.4...', .6), drum('tkH', '..4..4..4.4..445', .55, { l: 1 }), pad('brs', 50, 67, 3, .26, { l: 2 }), pad('cho', 57, 74, 3, .36, { l: 2 }), drum('tkE', '7............... ........6.......', .55, { l: 3 })] },
    B: { ch: trc(HB, 2), p: [hit('imp', 0, .7), hit('crs', 0, .9), hit('crs', 4, .7), mel('brs', TB, .54, { up: 2 }), mel('str', TB, .6, { up: 2, oct: [0, 12] }), mel('hrn', CB, .6, { up: 2 }), mel('cho', TB, .56, { up: 2, l: 1 }), pad('cho', 55, 74, 3, .34, { l: 2 }), bass('bas', 'r.r.r.r.r.r.r.o.', 28, .62), bass('chg', 'r---r---r---r-r-', 28, .46), ost('spc', '0213021302130213', 52, .6), drum('kik', '9...9...9...9.5.', .8, { sc: 1 }), drum('snG', '....8.......8..4', .58), drum('hto', '..4...4...4...4.', .5), drum('tkL', '8.....5...6..5..', .6), drum('tkH', '..4..4..4.4..445', .55, { l: 1 }), drum('tkE', '8............... 7.......6.......', .6, { l: 3 }), hit('swl', 8, .7)] },
    K: { ch: 'Em Em F#dim/E F#dim/E Cmaj7 Am6/C Bsus4 B7b9', p: [hit('imp', 0, .8), hit('brm', 0, .6, { m: 28, d: 28 }), hit('brm', 2, .5, { m: 28, d: 28 }), hit('brm', 4, .5, { m: 24, d: 28 }), drum('kik', '9.......5.......', .8, { sc: 1 }), drum('tkE', '9............... 7.....5.........', .7), drum('mtl', '........6...3...', .5), drum('pip', '..3...3...3..3..', .5), pad('trm', 55, 74, 4, .5, { cr: [.5, 1.4] }), bass('drn', 'r---------------', 26, .5), ost('spc', '0..1..2.0..1..3.', 52, .5, { cr: [.3, 1.4] }), ost('plk', '0102010301020104', 64, .3, { cr: [.2, 1.3], l: 1 }), drum('tkH', '4.4.4.4.4.4.4.4.', .6, { cr: [-.5, 1.5] }), drum('snr', '3333333333333333', .5, { cr: [-1.2, 1.5] }), hit('ris', 8, .9), hit('swl', 8, .9)] },
  } },
  // ---- ボス1 巨人タイタン: ハ短調、足踏みの行進。帝国の動機を低音金管で ----
  boss1: { bpm: 84, g: 1.05, sc: .16, rv: 1.15, form: 'I A A2 C H D C A2', loop: 1, sec: {
    I: { ch: 'C5 Db/C C5 Db/C', p: [hit('imp', 0, 1), hit('imp', 2, .9), hit('brm', 0, .8, { m: 24, d: 30 }), hit('brm', 1, .7, { m: 25, d: 14 }), hit('brm', 2, .8, { m: 24, d: 30 }), hit('brm', 3, .7, { m: 25, d: 14 }), bass('drn', 'r---------------', 24, .5), drum('tkE', '9.......8.......', .8), drum('pip', '....4.......4.4.', .6), pad('trm', 55, 72, 3, .4, { cr: [.2, 1.3] }), hit('swl', 4, .9)] },
    A: { ch: 'Cm Db/C Cm Bbm Cm Db Fm G:8 G7b9:8', p: [hit('crs', 0, .7), mel('brs', TE, .72, { up: -12 }), mel('hrn', TE, .6, { up: -12 }), bass('bas', 'r---..r-r---r-r-', 24, .7), ost('spc', '0.0.0.000.0.0.00', 36, .75), pad('trm', 58, 75, 3, .34), drum('tkE', '9.......8.......', .9), drum('kik', '9.......9.....4.', .8, { sc: 1 }), drum('tkL', '..........5.5... ..........5.5.55', .7), drum('pip', '....6.......6...', .6), drum('snr', '....4..2....4.22', .5), hit('swl', 8, .8)] },
    A2: { ch: 'Cm Db/C Cm Bbm Cm Db Fm G:8 G7b9:8', p: [hit('imp', 0, .8), hit('crs', 0, .8), mel('brs', TE, .7, { oct: [0, -12] }), mel('chs', TE, .5, { hq: 1 }), stab('chs', '9.......7...7...', 55, 72, 3, .56), mel('str', 'Eb5:8 G5:8 | F5:16 | Eb5:8 C5:8 | Db5:16 | G5:8 Eb5:8 | F5:8 Ab5:8 | Ab5:8 F5:8 | D5:8 F5:8', .5, { oct: [0, 12] }), bass('bas', 'r---..r-r---r-r-', 24, .7), bass('chg', 'r-....r.r-..r.r.', 36, .4), ost('spc', '0.0.0.000.0.0.00', 36, .75), drum('tkE', '9.......8.....5.', .9), drum('kik', '9.......9.....4.', .8, { sc: 1 }), drum('tkL', '..........5.5... ..........5.5.55', .7), drum('mtl', '....6.......6...', .55), drum('snr', '....5..2....5.22', .55), hit('swl', 8, .8)] },
    C: { ch: 'Cm Cm Ebm Ebm F#m F#m Gsus4 G7b9', p: [hit('brm', 0, .7, { m: 24, d: 28 }), hit('brm', 2, .7, { m: 27, d: 28 }), hit('brm', 4, .7, { m: 30, d: 28 }), hit('brm', 6, .7, { m: 31, d: 28 }), mel('brs', 'C4:6 Db4:2 G4:8 | Eb4:4 D4:4 C4:8 | Eb4:6 E4:2 Bb4:8 | F#4:4 F4:4 Eb4:8 | F#4:6 G4:2 C#5:8 | A4:4 G#4:4 F#4:8 | G4:6 A4:2 D5:8 | F5:8 D5:4 B4:4', .66, { cr: [.8, 1.15] }), pad('cho', 55, 74, 4, .5, { cr: [.7, 1.3] }), pad('trm', 58, 77, 3, .4, { cr: [.7, 1.3] }), ost('spc', '0.00.00.0.00.000', 48, .66), bass('bas', 'r-..r-..r-..r-r-', 24, .65), drum('tkE', '9.......8.......', .85), drum('kik', '9.......9.......', .8, { sc: 1 }), drum('tkH', '..4.4...4.4.4.44', .55, { cr: [.5, 1.3] }), drum('mtl', '........6.......', .5), hit('ris', 8, .7), hit('swl', 8, .8), hit('swl', 4, .6)] },
    H: { ch: trc(HA, -2), p: [hit('imp', 0, .8), hit('crs', 0, .9), mel('hrn', TA, .8, { up: -2 }), mel('str', TA, .66, { up: -2, oct: [12, 0] }), mel('brs', CA, .44, { up: -2 }), pad('cho', 53, 72, 4, .42), ost('spc', G16, 48, .6), bass('bas', 'r-----r-r-----r-', 24, .66), drum('tkE', '9.......8.......', .85), drum('kik', '9.......9.....4.', .8, { sc: 1 }), drum('tkL', '...5..5...5.5... ...5..5...5.5.55', .65), drum('snr', '....5..2....5.22', .55), drum('pip', '....4.......4...', .5), hit('swl', 8, .7)] },
    D: { ch: 'C5 C5 Db/C Db/C', p: [hit('imp', 0, 1), hit('imp', 2, .9), hit('brm', 1, .7, { m: 24, d: 14 }), hit('brm', 3, .8, { m: 25, d: 14 }), bass('drn', 'r---------------', 24, .55), drum('tkE', '9............... 8...............', .9), drum('pip', '....5...5....... ....5...5...5.5.', .6), drum('tkH', '................ ................ ................ 3.3.4.4.55667788', .65), pad('trm', 60, 77, 3, .4, { cr: [.2, 1.4] }), hit('ris', 4, .8), hit('swl', 4, .9)] },
  } },
  // ---- ボス2 要塞ベヒモス: ニ短調(フリギア)7/8拍子。止まらない工場 ----
  boss2: { bpm: 138, st: 14, g: 1.12, sc: .2, rv: .85, form: 'I A A2 E K H E+1 K2', loop: 1, sec: {
    I: { ch: 'D5 D5 D5 D5 Eb5 D5 D5 Eb5', p: [hit('imp', 0, 1), hit('imp', 4, .8), drum('pip', '7..5.7..5.7.5.', .6), drum('kik', '9....9....9...', .8, { sc: 1 }), bass('drn', 'r-------------', 26, .5), drum('mtl', '.............. .............. 6....6....6... 6....6....6...', .5), ost('plk', '01001010010101', 50, .34, { cr: [.1, 1] }), drum('tkE', '9............. ..............', .7), hit('ris', 8, .8), hit('swl', 8, .9)] },
    A: { ch: 'Dm Dm Eb/D Dm Dm Dm F Eb', p: [hit('crs', 0, .7), bass('chg', 'r.rr.r.rr.r.r.', 26, .66), bass('bas', 'r.rr.r.rr.r.r.', 26, .6), mel('brs', 'D3:5 Eb3:2 A3:7 | -:14 | Bb3:5 A3:2 G3:7 | -:14 | D3:5 Eb3:2 A3:7 | -:14 | C4:5 Bb3:2 A3:7 | Bb3:14', .66), drum('kik', '9..6.9..6.9.6.', .8, { sc: 1 }), drum('snG', '.....8....8...', .6), drum('pip', '6.4..6.4..6.4.', .55), drum('hat', '4.4.44.4.44.4.', .6), drum('tkL', '8.........6...', .6), ost('plk', '01001010010101', 50, .28)] },
    A2: { ch: 'Dm Dm Eb/D Dm Dm Dm F Eb', p: [hit('crs', 0, .7), bass('chg', 'r.rr.r.rr.r.r.', 26, .66), bass('bas', 'r.rr.r.rr.r.r.', 26, .6), mel('brs', 'D3:5 Eb3:2 A3:7 | D4:7 C4:7 | Bb3:5 A3:2 G3:7 | A3:14 | D3:5 Eb3:2 A3:7 | F4:7 D4:7 | C4:5 Bb3:2 A3:7 | Bb3:14', .66, { oct: [0, 12] }), ost('spc', '0.01.0.01.0.2.', 62, .62), pad('trm', 57, 76, 3, .36), stab('chs', '9....9....9...', 57, 72, 3, .42), drum('kik', '9..6.9..6.9.6.', .8, { sc: 1 }), drum('snG', '.....8....8..4', .6), drum('mtl', '6....5....5...', .5), drum('hat', '4.4.44.4.44.4.', .6), drum('tkL', '8..4......6.4.', .6), drum('tkH', '..4..44..44.45', .5), hit('swl', 8, .8)] },
    E: { ch: 'Dm Eb/D Dm Cm Dm Eb Gm A:7 A7b9:7', p: [hit('imp', 0, .8), hit('crs', 0, .8), mel('brs', 'D4:5 Eb4:2 A4:7 | Bb4:5 A4:2 G4:7 | A4:5 Bb4:2 D5:7 | C5:10 G4:4 | D4:5 Eb4:2 A4:7 | Bb4:5 D5:2 G5:7 | F5:4 Eb5:3 D5:3 Bb4:4 | A4:7 C#5:7', .6, { oct: [0, -12] }), mel('cho', 'A4:14 | G4:14 | F4:14 | G4:14 | A4:14 | Bb4:14 | D5:14 | E5:7 G5:7', .5, { oct: [0, -12] }), bass('chg', 'r---.r---.r-r-', 26, .56), bass('bas', 'r.rr.r.rr.r.r.', 26, .6), ost('spc', '0.01.0.01.0.2.', 50, .6), drum('kik', '9..6.9..6.9.6.', .8, { sc: 1 }), drum('snG', '.....8....8...', .6), drum('pip', '6.4..6.4..6.4.', .55), drum('hto', '4....4....4...', .5), drum('tkE', '9............. 7.............', .7), hit('swl', 8, .8)] },
    K: { ch: 'D5 D5 D5 Eb/D D5 D5 Eb/D Eb/D', p: [hit('imp', 0, 1), hit('brm', 0, .7, { m: 26, d: 26 }), hit('brm', 4, .7, { m: 26, d: 26 }), hit('brm', 6, .7, { m: 27, d: 26 }), drum('mtl', '9....7....7...', .7), drum('pip', '..5.5..5.5..55', .65), drum('kik', '9....9....9...', .85, { sc: 1 }), bass('drn', 'r-------------', 26, .5), ost('plk', '01001010010101', 62, .34, { cr: [.2, 1.3] }), drum('tkE', '9.............', .8), pad('trm', 57, 76, 3, .4, { cr: [.1, 1.5] }), drum('snr', '44444444444444', .5, { cr: [-1, 1.4] }), hit('ris', 8, .9), hit('swl', 8, .9)] },
    H: { ch: 'Dm Bbmaj7 F C Dm Bbmaj7 Gm7 Asus4:7 A:7', p: [hit('imp', 0, .8), hit('crs', 0, .9), mel('hrn', 'D4:5 E4:2 A4:7 | D5:5 C5:2 A4:7 | A4:5 Bb4:2 C5:7 | G4:10 E4:4 | D4:5 E4:2 A4:7 | F5:5 E5:2 D5:7 | D5:4 C5:3 Bb4:3 D5:4 | A4:14', .8), mel('str', 'D4:5 E4:2 A4:7 | D5:5 C5:2 A4:7 | A4:5 Bb4:2 C5:7 | G4:10 E4:4 | D4:5 E4:2 A4:7 | F5:5 E5:2 D5:7 | D5:4 C5:3 Bb4:3 D5:4 | A4:14', .64, { oct: [12, 0] }), pad('cho', 53, 72, 3, .42), pad('brs', 50, 67, 3, .26), bass('chg', 'r.rr.r.rr.r.r.', 26, .5), bass('bas', 'r.rr.r.rr.r.r.', 26, .6), ost('spc', '02120213021302', 50, .56), drum('kik', '9..6.9..6.9.6.', .8, { sc: 1 }), drum('snG', '.....8....8..4', .6), drum('mtl', '5....4....4...', .42), drum('hto', '4....4....4...', .5), drum('tkL', '8..4......6.4.', .6), hit('swl', 8, .7)] },
    K2: { ch: 'Eb5 Eb5 Eb5 E5 A7sus4 A7sus4 A7b9 A7b9', p: [hit('imp', 0, 1), hit('brm', 0, .7, { m: 27, d: 40 }), hit('brm', 4, .6, { m: 33, d: 40 }), drum('mtl', '9....7....7...', .7), drum('pip', '..5.5..5.5..55', .65), drum('kik', '9....9....9...', .85, { sc: 1 }), bass('chg', 'r....r....r...', 26, .6), ost('spc', '0.01.0.01.0.2.', 57, .5, { cr: [.4, 1.4] }), pad('trm', 57, 76, 3, .4, { cr: [.4, 1.5] }), drum('tkH', '4.44.4.44.4.44', .6, { cr: [.2, 1.4] }), hit('ris', 8, .9), hit('swl', 8, .9)] },
  } },
  // ---- ボス3 空中戦艦: ト短調、疾走する騎行リズムの上を主題が倍の長さで飛ぶ ----
  boss3: { bpm: 154, g: 1.1, sc: .18, rv: 1.1, form: 'I A S B S+3 B+3 K', loop: 1, sec: {
    I: { ch: 'Gm Gm Eb/G Eb/G Cm/G Cm/G Dsus4 D', p: [hit('imp', 0, .9), hit('crs', 0, .8), ost('spc', '0.120.120.120.12', 55, .6, { cr: [.5, 1.1] }), ost('spc', '0.000.000.000.00', 43, .66), bass('drn', 'r---------------', 26, .4), pad('hrn', 50, 67, 3, .4, { cr: [.3, 1.4] }), drum('tkL', '8.448.448.448.44', .55, { cr: [.4, 1.1] }), drum('tkE', '9............... ................', .7), hit('ris', 8, .8), hit('swl', 8, .9)] },
    A: { ch: dblc(trc(HA, 5)), p: [hit('crs', 0, .8), hit('crs', 8, .7), hit('tkE', 0, .9), hit('tkE', 8, .9), mel('hrn', dbl(TA), .8, { up: 5 }), mel('str', dbl(CA), .5, { up: 17 }), mel('brs', dbl(TA), .36, { up: -7, hq: 1 }), ost('spc', '0.120.120.120.12', 55, .58), bass('bas', 'r.rrr.rrr.rrr.rr', 31, .56), pad('cho', 55, 74, 3, .28, { cr: [.3, 1.3] }), drum('kik', '9...6...9...6...', .74, { sc: 1 }), drum('snr', '....5..2....5.22', .56), drum('hat', '4.334.334.334.33', .5), drum('tkL', '8.44..448.44..44', .5), hit('swl', 16, .8), hit('swl', 8, .6)] },
    S: { ch: 'Eb F Gm Bb Eb F Dm7 Gm Cm7 F Bbmaj7 Ebmaj7 Cm9 Cm7 Dsus4 D', p: [hit('crs', 0, .7), hit('imp', 8, .6), mel('str', 'G5:12 F5:4 | A5:12 C6:4 | Bb5:16 | F5:8 D5:8 | G5:12 Bb5:4 | C6:12 A5:4 | F5:8 A5:8 | G5:16 | Eb5:12 G5:4 | F5:12 A5:4 | F5:8 D5:8 | G5:8 Bb5:8 | D5:12 Eb5:4 | G5:16 | G5:16 | F#5:16', .62, { oct: [0, -12] }), mel('brs', '-:8 G3:2 A3:2 Bb3:4 | -:8 A3:2 C4:2 F4:4 | -:8 G3:2 Bb3:2 D4:4 | -:8 F4:2 D4:2 Bb3:4 | -:8 G3:2 A3:2 Bb3:4 | -:8 A3:2 C4:2 F4:4 | -:8 A3:2 C4:2 D4:4 | -:8 G3:2 Bb3:2 D4:4', .56, { oct: [0, 12] }), ost('spc', '0.230.230.230.23', 55, .54), bass('bas', 'r.rrr.rrr.rrr.rr', 31, .56), pad('cho', 55, 74, 4, .4), drum('kik', '9...6...9...6...', .74, { sc: 1 }), drum('snr', '....5..2....5.22', .56), drum('hat', '4.334.334.334.33', .5), drum('tkL', '8.44..448.44..44', .5), drum('tkE', '7............... ................', .6), hit('swl', 8, .6), hit('swl', 16, .8)] },
    B: { ch: dblc(trc(HB, 5)), p: [hit('imp', 0, .9), hit('crs', 0, .9), hit('crs', 8, .8), mel('brs', dbl(TB), .54, { up: 5 }), mel('cho', dbl(TB), .56, { up: 5, oct: [0, -12] }), mel('str', dbl(TB), .6, { up: 5, oct: [0] }), mel('hrn', dbl(CB), .62, { up: 5 }), pad('brs', 48, 67, 3, .24, { hq: 1 }), ost('spc', '0.120.120.130.13', 55, .56), bass('bas', 'r.rrr.rrr.rrr.oo', 31, .58), bass('chg', 'r-------r-----r-', 31, .34), drum('kik', '9...7...9...7.5.', .78, { sc: 1 }), drum('snG', '....7.......7..3', .54), drum('hto', '..4...4...4...4.', .5), drum('tkL', '8.44..448.44..44', .52), drum('tkE', '8............... ........6.......', .66), hit('swl', 8, .7), hit('swl', 16, .8)] },
    K: { ch: 'Bbm Bbm Gb/Bb Gb/Bb Ab Ab D7sus4 D7', p: [hit('imp', 0, .9), hit('brm', 0, .6, { m: 34, d: 60 }), hit('brm', 4, .6, { m: 32, d: 60 }), pad('trm', 58, 77, 4, .5, { cr: [.5, 1.4] }), pad('hrn', 50, 67, 3, .5, { cr: [.4, 1.3] }), ost('spc', '0.000.000.000.00', 46, .6), drum('tkL', '8.448.448.448.44', .55, { cr: [.4, 1.2] }), bass('drn', 'r---------------', 26, .4), drum('snr', '3.223.223.223.22', .5, { cr: [0, 1.4] }), hit('ris', 8, .8), hit('swl', 8, .9)] },
  } },
  // ---- ボス4 紅のエース: 嬰ヘ短調、高速で悲壮。独奏弦とピアノの分散和音 ----
  boss4: { bpm: 172, g: 1.14, sc: .22, rv: .9, form: 'I M M2 A B L M2 B+3 L2', loop: 1, sec: {
    I: { ch: 'F#m F#m D D Bm Bm C#sus4 C#7', p: [hit('imp', 0, .7), ost('pno', '0213243524231213', 54, .5, { tri: 1 }), mel('sol', '-:16 | C#5:12 B4:4 | A4:16 | F#4:16 | B4:6 C#5:2 F#5:8 | D5:12 C#5:4 | F#5:16 | F5:16', .6), pad('str', 54, 73, 3, .34, { cr: [.2, 1.4] }), bass('drn', 'r---------------', 26, .34), drum('hat', '3.3.3.3.3.3.3.3.', .5, { cr: [-.5, 1.2] }), drum('snr', '4444444444444444', .5, { cr: [-1.6, 1.4] }), hit('ris', 8, .8), hit('swl', 8, .9)] },
    M: { ch: 'F#m D E C#/F F#m Bm7 C#7sus4 C#7', p: [hit('crs', 0, .8), mel('sol', 'C#5:6 B4:2 A4:4 G#4:4 | F#4:8 A4:8 | B4:6 A4:2 G#4:4 B4:4 | C#5:12 F5:4 | F#5:6 G#5:2 C#6:8 | B5:6 A5:2 F#5:8 | G#5:4 F#5:4 B5:4 F#5:4 | F5:16', .72), ost('pno', '0213243524231213', 54, .46, { tri: 1 }), bass('bas', 'r..r..r.r..r..r.', 30, .6), drum('kik', '9.....5...9.....', .82, { sc: 1 }), drum('snG', '....7.......7..2', .54), drum('hat', '4.344.344.344.34', .55), drum('shk', '..3...3...3...3.', .5), pad('str', 54, 73, 3, .3), ost('spc', '0..0..0.0..0..0.', 42, .6)] },
    M2: { ch: 'F#m D E C#/F F#m Bm7 C#7sus4 C#7', p: [hit('crs', 0, .8), hit('tkE', 0, .8), mel('str', 'C#5:6 B4:2 A4:4 G#4:4 | F#4:8 A4:8 | B4:6 A4:2 G#4:4 B4:4 | C#5:12 F5:4 | F#5:6 G#5:2 C#6:8 | B5:6 A5:2 F#5:8 | G#5:4 F#5:4 B5:4 F#5:4 | F5:16', .62, { oct: [0] }), mel('sol', 'C#5:6 B4:2 A4:4 G#4:4 | F#4:8 A4:8 | B4:6 A4:2 G#4:4 B4:4 | C#5:12 F5:4 | F#5:6 G#5:2 C#6:8 | B5:6 A5:2 F#5:8 | G#5:4 F#5:4 B5:4 F#5:4 | F5:16', .5), mel('hrn', 'F#4:16 | D4:8 F#4:8 | E4:8 G#4:8 | G#4:16 | A4:16 | F#4:8 D4:8 | C#4:8 F#4:8 | G#4:16', .56), ost('spc', '0213243524231213', 54, .5, { tri: 1 }), bass('bas', 'r..r..r.r..r..o.', 30, .6), bass('chg', 'r--...r-r--...r-', 30, .44), drum('kik', '9.....5...9..4..', .82, { sc: 1 }), drum('snG', '....7.......7..3', .56), drum('hat', '4.344.344.344.34', .55), drum('tkL', '7..4......5.....', .55), drum('tkH', '..3..3.3..3..334', .45), pad('cho', 54, 73, 3, .3, { cr: [.4, 1.3] }), hit('swl', 8, .8)] },
    A: { ch: trc(HA, 4), p: [hit('crs', 0, .8), mel('hrn', TA, .76, { up: 4 }), mel('str', TA, .56, { up: 4, oct: [12] }), mel('brs', CA, .36, { up: 4 }), ost('pno', '0213243524231213', 54, .44, { tri: 1 }), ost('spc', '0.0.0.0.0.0.0.0.', 42, .62), bass('bas', 'r..r..r.r..r..o.', 30, .6), drum('kik', '9.....5...9..4..', .82, { sc: 1 }), drum('snG', '....7.......7..3', .56), drum('hat', '4.344.344.344.34', .55), drum('tkL', '8.....4...6.....', .55), pad('cho', 54, 73, 3, .3), hit('swl', 8, .8)] },
    B: { ch: trc(HB, 4), p: [hit('imp', 0, .8), hit('crs', 0, .9), hit('crs', 4, .7), mel('brs', TB, .5, { up: 4 }), mel('str', TB, .62, { up: 4, oct: [0] }), mel('sol', TB, .5, { up: 4 }), mel('cho', TB, .5, { up: 4, oct: [-12] }), mel('hrn', CB, .56, { up: 4 }), ost('spc', '0213243524231213', 54, .5, { tri: 1 }), ost('pno', '0213243524231213', 66, .3, { tri: 1, hq: 1 }), bass('bas', 'r.r.r.r.r.r.r.o.', 30, .6), bass('chg', 'r-----r-r-----r-', 30, .42), drum('kik', '9.....5...9...5.', .84, { sc: 1 }), drum('snG', '....8.......8..4', .58), drum('hto', '4...4...4...4...', .5), drum('tkL', '8.....4...6..4..', .55), drum('tkE', '8............... ................', .6), hit('swl', 8, .8)] },
    L: { ch: 'Dmaj9 E F#m9 F#m9 Dmaj7 C#m7 Bm9 C#7sus4', p: [hit('imp', 0, .6), mel('sol', 'F#5:12 E5:4 | B4:8 G#4:8 | A4:6 B4:2 E5:8 | C#5:16 | F#5:12 A5:4 | G#5:8 E5:8 | F#5:6 E5:2 D5:4 C#5:4 | F#5:16', .66), ost('pno', '0...2...4...3...', 54, .5), pad('str', 54, 73, 4, .4, { cr: [.7, 1.3] }), bass('str', 'r---------------', 36, .5), drum('kik', '7...............', .7, { sc: 1 }), drum('tic', '4...3...4...3...', .5), drum('tkL', '5.........3.....', .5), drum('hat', '..3...3...3...3.', .5, { cr: [0, 1.2] }), drum('tkH', '4.4.4.4.4.4.4.44', .55, { cr: [-1.6, 1.4] }), hit('ris', 8, .8), hit('swl', 8, .9)] },
    L2: { ch: 'Am Am Fmaj7 Fmaj7 Dm Dm C#sus4 C#7', p: [hit('imp', 0, .8), hit('brm', 0, .5, { m: 33, d: 60 }), ost('pno', '0213243524231213', 57, .46, { tri: 1 }), pad('trm', 57, 76, 3, .44, { cr: [.6, 1.4] }), mel('hrn', 'A4:6 B4:2 E5:24 | C5:16 | A4:16 | F4:6 G4:2 A4:24 | F#4:16 | F4:16', .6), bass('bas', 'r..r..r.r..r..r.', 30, .56), drum('kik', '9.......9.......', .8, { sc: 1 }), drum('snr', '4..4..4.4..4..44', .5, { cr: [0, 1.4] }), drum('tkL', '7..4..4.7..4..4.', .6), hit('ris', 8, .8), hit('swl', 8, .9)] },
  } },
  // ---- ボス5 最終兵器オメガ: 嬰ハ短調。帝国の合唱 対 主題。最後は長調側へ押し切る ----
  boss5: { bpm: 136, g: 1.02, sc: .2, rv: 1.2, form: 'I E H E2 X Q V V+3 Z', loop: 1, sec: {
    I: { ch: 'C#m D/C# C#m D/C# A/C# F#m/C# G#sus4 G#7b9', p: [hit('imp', 0, 1), hit('imp', 4, .8), hit('brm', 0, .7, { m: 25, d: 30 }), hit('brm', 2, .6, { m: 25, d: 30 }), mel('cho', 'C#4:6 D4:2 G#4:8 | A4:6 G#4:2 F#4:8 | G#4:6 A4:2 C#5:8 | D5:16 | C#5:8 E5:8 | F#5:8 C#5:8 | D#5:16 | D#5:8 F#5:8', .7, { oct: [0, -12], cr: [.7, 1.25] }), pad('cho', 54, 70, 3, .36, { hq: 1 }), bass('drn', 'r---------------', 25, .5), hit('bel', 0, .5, { m: 61, d: 32 }), hit('bel', 2, .5, { m: 61, d: 32 }), hit('bel', 4, .5, { m: 57, d: 32 }), hit('bel', 6, .5, { m: 56, d: 32 }), drum('tkE', '9............... 6.........5.....', .7), drum('tkH', '4.4.4.4.4.4.4.44', .6, { cr: [-1.4, 1.4] }), pad('trm', 56, 75, 3, .4, { cr: [0, 1.4] }), hit('ris', 8, .8), hit('swl', 8, 1)] },
    E: { ch: trc('Cm Db/C Cm Bbm Cm Db Fm G:8 G7b9:8', 1), p: [hit('crs', 0, .8), hit('tkE', 0, 1), stab('chs', '9.....7.9.7.....', 56, 73, 3, .66), mel('chs', TE, .5, { up: -11, hq: 1 }), mel('brs', TE, .62, { up: 1, oct: [0, -12] }), bass('bas', 'r.rr.rr.r.rr.rr.', 25, .62), bass('chg', 'r.rr.rr.r.rr.rr.', 25, .56), ost('spc', '0100210001002100', 49, .62), drum('kik', '9..5..8.9.5..5..', .82, { sc: 1 }), drum('snG', '....8.......8...', .58), drum('hat', '4.3.4.3.4.3.4.33', .55), drum('tkL', '8.....5...6..5..', .6), drum('mtl', '....4.......4...', .42), hit('swl', 8, .7)] },
    H: { ch: trc(HA, -1), p: [hit('imp', 0, .7), hit('crs', 0, .9), mel('hrn', TA, .82, { up: -1 }), mel('str', TA, .64, { up: -1, oct: [12, 0] }), mel('brs', CA, .42, { up: -1 }), pad('cho', 53, 72, 3, .38), ost('spc', G16, 49, .58), bass('bas', 'r.rr.rr.r.rr.ro.', 25, .6), bass('chg', 'r-----r-r-----r-', 25, .42), drum('kik', '9.....5.9.5.....', .82, { sc: 1 }), drum('snG', '....7.......7..3', .56), drum('hat', '4.3.4.3.4.3.4.33', .55), drum('tkL', '8..4..5...6.4...', .6), drum('tkH', '..4..4..4.4..445', .5), hit('swl', 8, .8)] },
    E2: { ch: 'C#m C#m Em Em Gm Gm G#sus4 G#7b9', p: [hit('imp', 0, .9), hit('imp', 4, .8), hit('crs', 0, .8), stab('chs', '9..7..9.7..9..7.', 56, 74, 4, .66, { cr: [.8, 1.2] }), mel('brs', 'C#4:6 D4:2 G#4:8 | E4:4 D#4:4 C#4:8 | E4:6 F4:2 B4:8 | G4:4 F#4:4 E4:8 | G4:6 Ab4:2 D5:8 | Bb4:4 A4:4 G4:8 | G#4:6 A#4:2 D#5:8 | F#5:8 D#5:4 C5:4', .62, { oct: [0, -12], cr: [.85, 1.15] }), pad('trm', 58, 78, 4, .44, { cr: [.6, 1.4] }), bass('bas', 'r.rr.rr.r.rr.rr.', 25, .62), bass('chg', 'r.rr.rr.r.rr.rr.', 25, .54), drum('kik', '9..9..9.9..9..9.', .8, { sc: 1 }), drum('snG', '....8.......8..5', .58), drum('tkE', '9............... 7..7..7.........', .7), drum('tkH', '..4..4..4.4..445', .6, { cr: [.6, 1.3] }), drum('mtl', '6.....5...5.....', .45), hit('ris', 8, .8), hit('swl', 8, .9)] },
    X: { ch: trc(HA, -1), p: [hit('imp', 0, .9), hit('crs', 0, .9), hit('crs', 4, .8), mel('str', TA, .66, { up: -1, oct: [12, 0] }), mel('brs', TA, .5, { up: -1 }), mel('hrn', TA, .6, { up: -1 }), mel('brs', '-:8 C#3:6 D3:2 | E3:16 | -:8 E3:6 F3:2 | F#3:16 | -:8 G#3:6 A3:2 | A3:16 | -:8 F#3:6 G3:2 | G#3:16', .62), mel('chs', '-:8 C#4:6 D4:2 | E4:16 | -:8 E4:6 F4:2 | F#4:16 | -:8 G#4:6 A4:2 | A4:16 | -:8 F#4:6 G4:2 | G#4:16', .6), pad('cho', 56, 73, 3, .4, { hq: 1 }), ost('spc', '0213021302130213', 49, .56), bass('bas', 'r.rr.rr.r.rr.ro.', 25, .62), drum('kik', '9..5..8.9.5..5..', .82, { sc: 1 }), drum('snG', '....8.......8..4', .58), drum('hto', '4...4...4...4...', .5), drum('tkL', '8..4..5...6.4...', .6), drum('tkE', '9............... 8.......7.......', .7), hit('swl', 8, .8)] },
    Q: { ch: 'C#m9 Amaj7 Emaj7 B C#m9 Amaj9 F#m9 G#7sus4', p: [hit('imp', 0, 1), hit('brm', 0, .5, { m: 25, d: 30 }), mel('pno', 'C#5:6 D#5:2 G#5:8 | C#5:6 B4:2 G#4:8 | G#4:6 A4:2 B4:8 | F#4:16 | C#5:6 D#5:2 G#5:8 | E5:6 D#5:2 C#5:8 | C#5:4 B4:4 A4:4 C#5:4 | C#5:16', .58), pad('str', 56, 75, 4, .34, { cr: [.4, 1.6] }), pad('cho', 56, 75, 3, .3, { cr: [-.2, 1.7] }), bass('drn', 'r---------------', 25, .34), drum('kik', '7...5...........', .7), ost('spc', G16, 61, .4, { cr: [-.8, 1.5] }), drum('snr', '4444444444444444', .52, { cr: [-1.5, 1.4] }), drum('tkL', '5.....5...5...5.', .6, { cr: [-.6, 1.3] }), hit('ris', 8, 1), hit('swl', 8, 1)] },
    V: { ch: trc(HB, -1), p: [hit('imp', 0, .9), hit('crs', 0, 1), hit('crs', 4, .8), mel('brs', TB, .58, { up: -1 }), mel('cho', TB, .64, { up: -1, oct: [0, -12] }), mel('str', TB, .64, { up: -1, oct: [0, 12] }), mel('hrn', CB, .62, { up: -1 }), pad('cho', 54, 73, 4, .36, { hq: 1 }), pad('brs', 48, 66, 3, .24), ost('spc', '0213021302130213', 49, .56), bass('bas', 'r.r.r.r.r.r.r.o.', 25, .62), bass('chg', 'r---r---r---r-r-', 25, .4), drum('kik', '9...9...9...9.5.', .82, { sc: 1 }), drum('snG', '....8.......8..4', .6), drum('hto', '..4...4...4...4.', .5), drum('tkL', '8.....5...6..5..', .6), drum('tkE', '9............... 7.......6.......', .7), drum('tkH', '..4..4..4.4..445', .5), hit('bel', 0, .5, { m: 64, d: 32 }), hit('bel', 4, .5, { m: 64, d: 32 }), hit('swl', 8, .8), hit('swl', 4, .5)] },
    Z: { ch: 'Em D/E Em D/E Cmaj7 Am7 G#sus4 G#7b9', p: [hit('imp', 0, .9), hit('brm', 0, .6, { m: 28, d: 60 }), hit('brm', 4, .6, { m: 24, d: 60 }), stab('chs', '9.......7.......', 55, 73, 3, .6), pad('trm', 57, 76, 4, .46, { cr: [.7, 1.4] }), bass('bas', 'r-....r.r-....r.', 25, .6), drum('tkE', '9.......7.......', .8), drum('kik', '9.......9.......', .8, { sc: 1 }), drum('mtl', '....6.......6...', .5), drum('tkH', '4.4.4.4.4.4.4.44', .6, { cr: [-.8, 1.4] }), hit('ris', 8, .8), hit('swl', 8, .9)] },
  } },
  // ---- 勝利: ニ長調。主題が長調へ「変形」する ----
  victory: { bpm: 108, g: 1, sc: .1, rv: 1.15, form: 'F R R2', loop: 1, sec: {
    F: { ch: 'D Gmaj7 A Bm7 Gmaj7 A7sus4:8 A7:8 D Dadd9', p: [hit('imp', 0, .7), hit('crs', 0, .9), hit('crs', 6, .9), hit('tkE', 6, 1), mel('brs', 'D4:6 E4:2 A4:8 | B4:6 C#5:2 D5:8 | C#5:6 D5:2 E5:8 | F#5:6 E5:2 D5:8 | B4:4 C#5:4 D5:4 F#5:4 | E5:8 C#5:8 | D5:32', .62, {}), mel('str', 'D4:6 E4:2 A4:8 | B4:6 C#5:2 D5:8 | C#5:6 D5:2 E5:8 | F#5:6 E5:2 D5:8 | B4:4 C#5:4 D5:4 F#5:4 | E5:8 C#5:8 | F#5:32', .56, { oct: [0, 12] }), mel('hrn', 'F#4:8 D4:8 | G4:8 B4:8 | A4:8 C#5:8 | B4:8 F#4:8 | G4:8 B4:8 | D5:8 A4:8 | A4:32', .66), pad('cho', 57, 76, 4, .5), bass('brs', 'r-------r-------', 31, .4), bass('str', 'r---------------', 36, .5), ost('spc', '0213021302130213', 50, .46), drum('tkL', '9.....5...6.4... 8.....5...6.4.6.', .66), drum('snr', '6..3..3.6..33333', .5), hit('bel', 6, .5, { m: 74, d: 32 }), hit('swl', 6, .8)] },
    R: { ch: HAM, p: [mel('pno', TAM, .5), pad('str', 55, 74, 4, .34, { a: .4 }), pad('pad', 50, 69, 3, .34), bass('str', 'r---------------', 36, .36), ost('plk', '0...2...3...2...', 62, .2), drum('shk', '2...2...2...2...', .4)] },
    R2: { ch: HBM, p: [mel('hrn', TBM, .46), mel('str', TBM, .36, { oct: [0, 12] }), ost('pno', '0.2.3.2.4.2.3.2.', 57, .28), pad('str', 55, 74, 3, .3), pad('pad', 50, 69, 3, .32), bass('str', 'r---------------', 36, .38), drum('shk', '2.1.2.1.2.1.2.1.', .4), drum('tkL', '4............... ................', .4)] },
  } },
  // ---- エンディング: ニ長調。記憶(短調)を経て、全合奏の解放へ ----
  end: { bpm: 70, g: 1, sc: .06, rv: 1.3, form: 'I A A2 B C B2+2 O', loop: 1, sec: {
    I: { ch: 'Dadd9 Gmaj7/D Dadd9 A7sus4', p: [mel('pno', 'D5:6 E5:2 A5:24 | -:32', .5), ost('pno', '0.2.3.2.4.2.3.2.', 50, .32), pad('pad', 50, 69, 3, .34, { cr: [.2, 1], a: .8 })] },
    A: { ch: HAM, p: [mel('pno', TAM, .58, { up: 12, oct: [0] }), ost('pno', '0.2.3.2.4.2.3.2.', 50, .32), pad('str', 55, 74, 4, .28, { cr: [.2, 1.3], a: .6 }), bass('str', 'r---------------', 36, .32, { cr: [.2, 1.2] })] },
    A2: { ch: HAM, p: [mel('sol', TAM, .56, { up: 12 }), mel('hrn', 'F#4:8 E4:8 | D4:8 F#4:8 | D4:8 F#4:8 | C#4:16 | F#4:8 D4:8 | B4:8 F#4:8 | G4:8 E4:8 | D4:8 C#4:8', .5), ost('pno', '0.2.3.2.4.2.3.2.', 50, .32), pad('str', 55, 74, 4, .38, { cr: [.7, 1.2] }), bass('str', 'r---------------', 36, .44), drum('tkL', '4............... ..........3.....', .5), hit('swl', 8, .5)] },
    B: { ch: HBM, p: [hit('crs', 0, .5), mel('hrn', TBM, .66), mel('str', TBM, .56, { oct: [0, 12] }), pad('cho', 55, 74, 4, .42), pad('brs', 48, 66, 3, .16), ost('spc', G16, 50, .34), ost('pno', '0.2.3.2.4.2.3.2.', 57, .28, { hq: 1 }), bass('str', 'r-------r-------', 31, .5), drum('tkL', '7.........4..... 6.....3...4.....', .6), drum('snr', '................ ................ ................ 1111112222333344', .5), hit('swl', 4, .4), hit('swl', 8, .6)] },
    C: { ch: 'Bm Gmaj7 D A Bm Gmaj7 Em7 B7sus4:8 B7:8', p: [mel('cho', TA, .5, { up: -3 }), mel('pno', TA, .46, { up: 9 }), pad('str', 54, 73, 4, .34, { cr: [.6, 1.4] }), bass('str', 'r---------------', 36, .44), drum('tkL', '4............... ................', .5), drum('snr', '1111111111111111', .5, { cr: [-2, 1.6] }), hit('ris', 8, .5), hit('swl', 8, .9)] },
    B2: { ch: HBM, p: [hit('imp', 0, .7), hit('crs', 0, .9), hit('crs', 4, .7), mel('brs', TBM, .48), mel('cho', TBM, .6, { oct: [0, -12] }), mel('str', TBM, .64, { oct: [0, 12] }), mel('hrn', 'F#4:8 D4:8 | E4:8 C#4:8 | C#4:8 E4:8 | D4:8 F#4:8 | D4:8 B4:8 | C#5:8 E4:8 | G4:8 E4:8 | G4:8 E4:8', .6), pad('cho', 55, 74, 4, .36, { hq: 1 }), pad('brs', 48, 66, 3, .24), ost('spc', '0213021302130213', 50, .46), bass('str', 'r-------r-------', 31, .56), bass('brs', 'r---------------', 31, .3), drum('tkL', '9.....5...6..... 8.....5...6.4.6.', .7), drum('tkE', '8............... ................', .6), drum('snr', '....3.......3.12', .5), hit('bel', 0, .5, { m: 76, d: 32 }), hit('bel', 4, .4, { m: 76, d: 32 }), hit('swl', 4, .6), hit('swl', 8, .6)] },
    O: { ch: 'E Amaj7 E/G# F#m9 Amaj7 A6 Asus2 A7sus4', p: [hit('crs', 0, .6), mel('hrn', 'E4:6 F#4:2 B4:24 | -:32', .56), mel('pno', '-:32 | E5:6 F#5:2 B5:24 | A5:6 G#5:2 E5:8 | F#5:16 | E5:16 | D5:16', .5), pad('str', 55, 74, 4, .46, { cr: [1, .2] }), pad('cho', 55, 74, 3, .4, { cr: [1, -.2] }), bass('str', 'r---------------', 33, .44, { cr: [1, .3] }), ost('pno', '0...2...3...2...', 57, .26)] },
  } },
  // ---- 出撃シークエンス: 25秒で頂点へ(基地の7段階オープニング用) ----
  launch: { bpm: 96, g: 1, sc: .14, rv: 1, form: 'L Y', loop: 1, sec: {
    L: { ch: 'Dm9 Dm9 Bbmaj7/D Bbmaj7/D Gm9 Gm9 A7sus4 A7', p: [hit('imp', 0, .6), hit('brm', 0, .5, { m: 26, d: 28 }), hit('brm', 4, .55, { m: 31, d: 28 }), bass('bas', 'r.r.r.r.r.r.r.r.', 26, .5, { cr: [.4, 1.1] }), ost('spc', '0.0.1.0.2.0.1.0.', 50, .56, { cr: [.2, 1.2] }), ost('plk', '0212021303120212', 62, .34, { cr: [0, 1.2] }), mel('hrn', '-:32 | D4:6 E4:2 A4:24 | D4:6 F4:2 Bb4:24 | D5:6 C5:2 D5:8 | E5:16', .7, { cr: [.5, 1.1] }), pad('str', 55, 74, 4, .4, { cr: [.2, 1.5] }), drum('tic', '5.3.4.3.5.3.4.3.', .5), drum('kik', '7.......7.......', .7, { sc: 1 }), drum('tkL', '7.........4..... 6.....4...5.4...', .66, { cr: [.3, 1.2] }), drum('snr', '3.223.223.223.22', .5, { cr: [-1, 1.5] }), drum('pip', '........4....... ............4...', .5), hit('ris', 8, 1), hit('swl', 8, 1), hit('swl', 4, .6)] },
    Y: { ch: HB, p: [hit('imp', 0, 1), hit('crs', 0, 1), mel('brs', TB, .58), mel('str', TB, .6, { oct: [0, 12] }), mel('hrn', CB, .6), pad('cho', 55, 74, 4, .44), ost('spc', '0213021302130213', 50, .54), bass('bas', 'r-r-r-r-r-r-r-o-', 26, .56), drum('kik', '9...6...9...6...', .76, { sc: 1 }), drum('snr', '....7.......7.23', .56), drum('tkL', '8.....5...6.4...', .62), drum('tkH', '..4..4..4.4..445', .5), drum('tkE', '9............... ................', .7), hit('swl', 8, .7)] },
  } },
  // ---- 敗北 ----
  fail: { bpm: 60, g: 1.5, sc: 0, rv: 1.4, form: 'A B', loop: 0, sec: {
    A: { ch: 'Dm9 Bbmaj7 Gm9 Asus4', p: [hit('imp', 0, .5), mel('pno', 'D5:6 E5:2 A4:8 | F4:16 | D4:6 F4:2 Bb4:8 | A4:16', .5), pad('str', 50, 69, 4, .36, { a: .8 }), bass('drn', 'r---------------', 26, .36)] },
    B: { ch: 'Dm9/F Bbmaj9 Gm9 A7sus4', p: [mel('sol', 'A4:12 G4:4 | F4:6 E4:2 D4:8 | Bb4:6 A4:2 G4:4 D4:4 | E4:16', .44), ost('pno', '0...2...4...2...', 50, .28), pad('str', 50, 69, 4, .36), pad('cho', 50, 69, 3, .2, { hq: 1 }), bass('drn', 'r---------------', 26, .34)] },
  } },
};

// ==================================================================
// 6) Audio 本体
// ==================================================================
const SEC = { UI: ['ui', 'ok', 'back', 'ng', 'radio', 'mark', 'lock', 'coin'], CORE: ['bolt', 'ebolt', 'gun', 'boom', 'hit', 'armor', 'transform', 'boost', 'step', 'missile', 'land', 'jump', 'saber', 'slash', 'warn', 'boomL', 'explodeFar', 'break', 'reload', 'toJet', 'toQuad', 'alarm'], SONG: ['field', 'battle'] };
const MIX = { music: .5, sfx: 1.05, revM: .85, revS: .55 };
const CAP = { LOW: { m: 38, s: 12 }, MEDIUM: { m: 64, s: 22 }, HIGH: { m: 90, s: 30 } }; // 同時発音数の上限(1音=2〜5ノード)
const layer = (l, x) => l === 0 ? 1 : l === 1 ? smooth(.12, .34, x) : l === 2 ? smooth(.36, .6, x) : smooth(.62, .86, x);
function freeMusic() { this.onended = null; this.disconnect(); this.g_.disconnect(); this.g_ = null; }
function freeSfx() { this.onended = null; const s = this.slot_; if (s && s.src === this) { s.src = null; s.g = null; } for (const n of this.ns_) n.disconnect(); this.disconnect(); this.ns_ = this.slot_ = null; }
const WSND = ['bolt', 'laser', 'gun', 'missile', 'rocket', 'rail', 'shell', 'saber', 'snipe'];
const real = n => SFX[n] && SFX[n].alias || n;

export class Audio {
  constructor() {
    this.vol = { bgm: .6, sfx: .8, voice: 1 }; this.track = null; this.want = null; this.ctx = null;
    this.smp = new Map(); this.jobs = []; this.queued = new Set(); this.busy = false; this.sr = 0; this.cmp = {}; this.pos = {};
    this.dk = null; this.old = []; this.pend = null; this.it = .5; this.itS = .5; this.itT = -9;
    this.mEnd = new Float64Array(96); this.slots = Array.from({ length: 32 }, () => ({ src: null, g: null, end: 0, p: 0 })); this.st = {}; this.loops = {}; this.stat = { peakM: 0, peakS: 0, drop: 0, ms: 0, n: 0, renderMs: 0, bytes: 0, max: 0 };
    this._tick = () => this._sched(); setTimeout(() => this.preload(), 300);
  }
  get tier() { return isLow() ? 'LOW' : isHigh() ? 'HIGH' : 'MEDIUM'; }

  // ---------------- 起動・設定 ----------------
  start(ctx) {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume().catch(() => { }); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!ctx && !AC) return; let c; try { c = this.ctx = ctx || new AC({ latencyHint: isLow() ? 'balanced' : 'interactive' }); } catch { return; } this._graph(c); this.apply(); this.preload();
    if (!ctx) { this.timer = setInterval(this._tick, 45); document.addEventListener('visibilitychange', () => { if (document.hidden) c.suspend().catch(() => { }); else c.resume().catch(() => { }); }); this._voices(); }
    if (this.want) { const w = this.want; this.want = null; this.play(w); }
  }
  _graph(c) {
    const g = (d, v = 1) => { const n = c.createGain(); n.gain.value = v; if (d) n.connect(d); return n; };
    // 合計 → 緩いコンプ → 天井(-0.3dBFSを超えない) → 出力
    const N = 2049, cv = new Float32Array(N); for (let i = 0; i < N; i++) { const x = (i / (N - 1) * 2 - 1) * 3, a = Math.abs(x); cv[i] = Math.sign(x) * (a < .7 ? a : .7 + .265 * Math.tanh((a - .7) / .265)); }
    const clip = c.createWaveShaper(); clip.curve = cv; clip.connect(c.destination); const pre = g(clip, 1 / 3), cp = c.createDynamicsCompressor(); cp.threshold.value = -12; cp.knee.value = 10; cp.ratio.value = 4; cp.attack.value = .004; cp.release.value = .2; cp.connect(pre); this.mix = g(cp, .8);
    this.sfxG = g(this.mix); this.bgmG = g(this.mix); const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 3200; air.gain.value = 5; air.connect(this.bgmG); this.duckG = g(air); this.eg = g(this.sfxG, 0); this.stG = g(this.sfxG, 0);
    this.rvOut = g(this.duckG, MIX.revM); this.rvIn = g(null); this.rsOut = g(this.sfxG, MIX.revS); this.rsIn = g(null); this._reverb();
  }
  _reverb() { // 品質に応じて残響を差し替える。LOWは短いモノラル1本だけ
    const c = this.ctx, t = this.tier; if (!c || this.rq === t) return; this.rq = t; for (const n of [this.cvM, this.cvS]) if (n) n.disconnect(); this.rvIn.disconnect(); this.rsIn.disconnect(); this.cvM = this.cvS = null; const lo = t === 'LOW';
    const mk = (i, o, name, ch) => { const v = c.createConvolver(); v.buffer = irBuf(c.sampleRate, name, ch); i.channelCount = ch; i.channelCountMode = 'explicit'; i.connect(v); v.connect(o); return v; };
    this.cvM = mk(this.rvIn, this.rvOut, lo ? 'hallS' : 'hall', lo ? 1 : 2); if (!lo) this.cvS = mk(this.rsIn, this.rsOut, 'field', t === 'HIGH' ? 2 : 1);
  }
  apply() { if (!this.ctx) return; const t = this.ctx.currentTime, v = x => x > 0 ? Math.pow(x, 1.25) : 0; this.sfxG.gain.setTargetAtTime(v(this.vol.sfx) * MIX.sfx, t, .03); this.bgmG.gain.setTargetAtTime(v(this.vol.bgm) * MIX.music / .53, t, .05); if (!(this.vol.voice > 0)) this.hush(); this._reverb(); }

  // ---------------- 録音(オフライン描画)の待ち行列 ----------------
  preload() {
    if (this.pre) return; this.pre = true; for (const n of SEC.UI) this._needSfx(n); const w = this.want || this.track; if (w && SONGS[w]) this._needSong(w); for (const n of ['eJet', 'eWhn', 'eMch']) this._add('L|' + n, n, LOOPS[n], 0, 0); for (const n of SEC.CORE) this._needSfx(n);
    for (const n of SEC.SONG) this._needSong(n); for (const n in LOOPS) this._add('L|' + n, n, LOOPS[n], 0, 0); for (const n in SFX) this._needSfx(n); for (const n in SONGS) this._needSong(n);
  }
  _add(key, name, def, m, v, front) { if (this.smp.has(key)) return; if (this.queued.has(key)) { if (front) { const i = this.jobs.findIndex(j => j.key === key); if (i > 0) this.jobs.unshift(this.jobs.splice(i, 1)[0]); } return; } this.queued.add(key); const j = { key, name, def, m, v }; front ? this.jobs.unshift(j) : this.jobs.push(j); if (!this.busy) { this.busy = true; setTimeout(() => this._run(), 0); } }
  _needSfx(n, front) { n = real(n); const d = SFX[n]; if (!d) return; for (let v = 0, k = this._vars(d.n); v < k; v++) this._add('S|' + n + '|' + v, n, d, 0, v, front); }
  _vars(n) { return isLow() ? Math.min(n || 1, 2) : n || 1; }
  _song(n) { const k = n + (isLow() ? '_' : ''); return this.cmp[k] || (this.cmp[k] = compile(SONGS[n])); }
  _needSong(n, front) { const c = this._song(n); if (!c.keys) { const s = new Set(); for (let i = 0; i < c.n; i++) { const q = INST[c.i[i]], r = q.r ? this._root(q, c.m[i]) : 0; for (let v = 0, k = this._vars(q.n); v < k; v++) s.add(c.i[i] + '|' + r + '|' + v); } c.keys = [...s]; } const L = front ? [...c.keys].reverse() : c.keys; for (const k of L) { const [i, r, v] = k.split('|'); this._add('I|' + k, i, INST[i], +r, +v, front); } }
  _root(q, m) { let b = q.r[0], d = 99; for (const r of q.r) { const e = Math.abs(r - m); if (e < d) { d = e; b = r; } } return b; }
  async _run() {
    if (!this.sr) this.sr = isLow() ? 32000 : isHigh() ? 44100 : 38000; const lo = this.sr < 36000;
    while (this.jobs.length) {
      const j = this.jobs.shift(), d = j.def, kind = j.key[0], t0 = performance.now(); try {
        const kl = d.l && kind === 'I' && !isHigh() ? lo ? .72 : .85 : 1, stereo = d.ch === 2 && (!lo || 'str cho pad crs imp'.includes(j.name) || kind === 'S' && d.p >= 9), k = new Kit(d.d * kl, this.sr, stereo ? 2 : 1, 17 + j.m * 131 + j.v * 977 + j.name.length * 31 + j.name.charCodeAt(0));
        if (kind === 'S' && !d.ui) k.o = k.F(k.F(k.F(k.out, 'highshelf', 1100, .7, 9), 'lowshelf', 130, .7, -5), 'highpass', 28, .6); // 小型スピーカーでも輪郭が残る仕上げ
        if (kind === 'I') d.f(k, j.m, j.v); else d.f(k, j.v); const b = await k.c.startRendering(), loop = kind === 'L' ? [.45, d.d - .02] : d.l ? [d.l[0] * kl, d.l[1] * kl] : null; const t1 = performance.now(), s = finish(b, kind === 'I' ? d.bus === 5 && !d.r ? .34 : .22 : kind === 'L' ? .22 : .3, loop); this.smp.set(j.key, s); this.stat.bytes += b.length * b.numberOfChannels * 4; this.stat.max = Math.max(this.stat.max, performance.now() - t1);
      } catch (e) { this.smp.set(j.key, null); console.warn('audio render', j.key, e && e.message); } this.queued.delete(j.key); this.stat.renderMs += performance.now() - t0; await new Promise(r => setTimeout(r, G.mode === 'play' && !this.pend ? 24 : 0));
    } this.busy = false; if (this.onready) this.onready();
  }

  // ---------------- BGM ----------------
  play(name) {
    if (!this.ctx) { this.want = name; return; } if (this.track === name) return; this.track = name; if (!SONGS[name]) { this.pend = null; this._fadeOld(1.2); return; } this._needSong(name, true); this.pend = { name, t: this.ctx.currentTime };
  }
  stop(sec = 1.2) { this.want = this.track = this.pend = null; if (this.ctx) this._fadeOld(sec); }
  // 戦況の熱さ 0..1。field/battle の層が増減する
  intensity(v) { this.it = clamp(+v || 0, 0, 1); this.itT = this.ctx ? this.ctx.currentTime : 0; }
  _deck(name) {
    const c = this.ctx, sg = SONGS[name], g = (d, v) => { const n = c.createGain(); n.gain.value = v; n.connect(d); return n; }, dk = { name, sg, c: this._song(name), t0: 0, i: 0, end: 0, kill: 0 };
    dk.out = g(this.duckG, sg.g * .53); dk.sd = g(this.rvIn, sg.g * (sg.rv || 1) * .53); dk.sc = g(dk.out, 1); dk.bus = BUS_REV.map((r, i) => { const b = g(i === 1 || i === 3 || i === 5 ? dk.out : dk.sc, 1); b.connect(g(dk.sd, r)); return b; }); return dk;
  }
  _fadeOld(sec, at = this.ctx.currentTime) { const d = this.dk; if (!d) return; this.dk = null; const el = at - d.t0; if (d.sg.ad) { let m = d.c.marks[0]; for (const q of d.c.marks) if (q[0] <= el) m = q; this.pos[d.name] = { t: Math.max(m[0], d.c.loop), at }; } for (const n of [d.out, d.sd]) { const v = n.gain.value; n.gain.cancelScheduledValues(at); n.gain.setValueAtTime(v, at); n.gain.setTargetAtTime(0, at, sec / 3.2); } d.end = at + sec; d.kill = at + sec + 4; this.old.push(d); }
  _begin(name) { // 前の曲の拍に合わせて次の曲へ入る
    const now = this.ctx.currentTime, o = this.dk; let at = now + .12; if (o) { const b = 60 / o.sg.bpm; at = o.t0 + Math.ceil((at - o.t0) / b) * b; } this._fadeOld(1.5, at); const d = this._deck(name), p = this.pos[name]; let off = 0; if (p && d.sg.ad && at - p.at < 90) off = p.t; d.t0 = at - off; while (d.i < d.c.n && d.c.t[d.i] < off - .03) d.i++; if (off) for (const [n, v] of [[d.out, d.out.gain.value], [d.sd, d.sd.gain.value]]) { n.gain.setValueAtTime(0, now); n.gain.setValueAtTime(v * .05, at); n.gain.linearRampToValueAtTime(v, at + .9); } this.dk = d;
  }
  _ready(name) { const k = this._song(name).keys; for (let i = 0; i < k.length; i++) if (!this.smp.has('I|' + k[i])) return false; return true; }
  _sched() {
    const c = this.ctx; if (!c || c.state !== 'running') return; const T0 = performance.now(), now = c.currentTime; this._reverb();
    if (this.pend && (now - this.pend.t > 3.5 || this._ready(this.pend.name))) { const n = this.pend.name; this.pend = null; this._begin(n); }
    if (now - this.itT > 3) this._auto(now); this.itS += clamp(this.it - this.itS, -.02, .05); const la = now + (isLow() ? .19 : .13);
    if (this.dk) this._fill(this.dk, la, now); for (let i = this.old.length - 1; i >= 0; i--) { const d = this.old[i]; if (now > d.kill) { this.old.splice(i, 1); d.out.disconnect(); d.sd.disconnect(); d.sc.disconnect(); for (const b of d.bus) b.disconnect(); } else this._fill(d, Math.min(la, d.end), now); }
    if (this.egOn && now - this.egT > .9) { this.egOn = false; this.eg.gain.setTargetAtTime(0, now, .15); } for (const n in this.loops) { const l = this.loops[n]; if (!this.egOn && n !== 'rNoise' && now - this.egT > 1.6) l.v = 0; if (l.src && l.v < .002 && now - l.t > 1.2) { l.src.g_ = l.g; l.src.onended = freeMusic; l.src.stop(); l.src = null; } }
    const ms = performance.now() - T0; this.stat.ms += ms; this.stat.n++; if (ms > (this.stat.worst || 0)) this.stat.worst = ms;
  }
  // intensity() が呼ばれない場合は周囲の敵から推定
  _auto(now) { if (now - (this.auT || 0) < .5) return; this.auT = now; const p = G.player; let n = 0; if (p && p.pos && G.units) for (const u of G.units) if (u.team === 1 && !u.dead && Math.abs(u.pos.x - p.pos.x) + Math.abs(u.pos.z - p.pos.z) < 900) n++; this.it = G.mode === 'play' ? clamp((this.track === 'battle' ? .45 : .15) + n * .1, 0, 1) : .5; }
  _fill(d, until, now) {
    const c = d.c, mute = !(this.vol.bgm > 0); for (let guard = 0; guard < 400; guard++) {
      if (d.i >= c.n) { d.t0 += c.len - c.loop; d.i = c.li; } let t = d.t0 + c.t[d.i]; if (t > until) break; if (t < now - .06) { d.t0 += now - t; t = now; } const i = d.i++; if (mute) continue; if (t < now) t = now;
      let v = c.v[i]; if (d.sg.ad) v *= c.l[i] ? layer(c.l[i], this.itS) : .7 + .3 * this.itS; if (v < .02) continue; this._note(d, c.i[i], c.m[i], t, c.d[i], v, c.a[i], i, c.k[i] > 1);
      if (c.k[i] & 1 && d.sg.sc) { const g = d.sc.gain; g.setTargetAtTime(1 - d.sg.sc * Math.min(1, v * 1.5), t, .006); g.setTargetAtTime(1, t + .06, .09); }
    }
  }
  _note(d, name, m, at, len, v, a, i, main) {
    const I = INST[name], drum = I.bus === 5 && !I.r, r = I.r ? this._root(I, m) : 0, n = this._vars(I.n); let s = this.smp.get('I|' + name + '|' + r + '|' + (n > 1 ? i * 7 % n : 0)), rr = r; if (!s && I.r) for (const q of I.r) { const z = this.smp.get('I|' + name + '|' + q + '|0'); if (z && (!s || Math.abs(q - m) < Math.abs(rr - m))) { s = z; rr = q; } } if (!s) return;
    const cap = CAP[this.tier].m; let slot = -1, on = 0; for (let j = 0; j < cap; j++) if (this.mEnd[j] > at) on++; else if (slot < 0) slot = j; if (slot < 0 || !main && on >= cap * .8) { // 混み合ったら和音や飾りを先に諦め、旋律・低音・キックは残す
      if (main) this.stat.dropMain = (this.stat.dropMain || 0) + 1; this.stat.drop++; return; } if (on + 1 > this.stat.peakM) this.stat.peakM = on + 1;
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain(), rate = drum ? .985 + (i * 37 % 11) * .003 : Math.pow(2, (m - rr) / 12); src.buffer = s.b; src.playbackRate.value = rate; const vv = v * I.g, natural = s.d / rate; let end;
    if (s.le) { src.loop = true; src.loopStart = s.ls; src.loopEnd = s.le; const at1 = Math.min(len * .6, a || .008); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vv, at + at1); const e = at + Math.max(at1, len); g.gain.setTargetAtTime(0, e, I.rel / 3.6); end = e + I.rel * 1.35; }
    else { g.gain.setValueAtTime(vv, at); end = at + natural; const lim = drum ? isLow() ? name === 'imp' || name === 'crs' ? 2 : name === 'ris' || name === 'swl' ? 9 : .9 : 9 : len + (I.rel || .2); if (lim < natural) { g.gain.setTargetAtTime(0, at + lim, .06); end = at + lim + .32; } }
    this.mEnd[slot] = end; src.connect(g); g.connect(d.bus[I.bus]); src.g_ = g; src.onended = freeMusic; src.start(at); src.stop(end);
  }
  _duck(v, tc) { this.duckG.gain.setTargetAtTime(v, this.ctx.currentTime, tc); }

  // ---------------- 効果音 ----------------
  // sfx(名前, 発生位置|null=耳元, 強さ, 音程倍率)
  sfx(name, pos, k = 1, rate = 1) {
    const c = this.ctx; if (!c || c.state !== 'running' && !this.off || !(this.vol.sfx > 0) || !SFX[name]) return; const now = c.currentTime;
    if (name === 'transform') { const u = this._who(pos); name = ['toJet', 'toMech', 'toQuad'][u ? u.form : pos ? 1 : G.player ? G.player.form : 1] || 'toMech'; } name = real(name); let d = SFX[name], v = k, pan = 0, dist = 0;
    if (pos && G.camera) { const q = G.camera, dx = pos.x - q.position.x, dy = pos.y - q.position.y, dz = pos.z - q.position.z; dist = Math.hypot(dx, dy, dz); const R = d.big || d.p >= 8 ? 150 : 75; v = k / (1 + dist / R); if (v < .035) return; const e = q.matrixWorld.elements; pan = clamp((dx * e[0] + dy * e[1] + dz * e[2]) / (dist + 20), -.8, .8); if (d.far && dist > 300) { name = d.far; d = SFX[name]; v *= 1.5; } }
    const s = this.st[name] || (this.st[name] = { last: -9, i: 0, heat: 0 }); if (now - s.last < d.gap) return; s.heat = Math.max(0, s.heat - (now - s.last) * 3) + 1; s.last = now;
    const n = this._vars(d.n), b = this.smp.get('S|' + name + '|' + (s.i++ % n)) || this.smp.get('S|' + name + '|0'); if (!b) { this._needSfx(name, true); return; }
    // 連射時は少しずつ引いて聴き疲れを防ぐ
    const gain = d.g * Math.min(1.7, v) / (1 + Math.min(8, s.heat - 1) * .055), rj = d.rj || 0, rt = clamp(rate * (1 + (Math.random() * 2 - 1) * rj), .4, 2.5), at = now + (d.dl && dist > 60 ? Math.min(.45, dist / 900) : 0), cap = CAP[this.tier].s;
    let sl = null, on = 0, lo = null; for (let i = 0; i < cap; i++) { const q = this.slots[i]; if (q.end > now) { on++; if (!lo || q.p < lo.p || q.p === lo.p && q.end < lo.end) lo = q; } else if (!sl) sl = q; } if (!sl) { if (lo.p > d.p) return; sl = lo; if (sl.src) { sl.g.gain.setTargetAtTime(0, now, .008); sl.src.stop(now + .04); sl.src.slot_ = null; } } else on++; if (on > this.stat.peakS) this.stat.peakS = on;
    const src = c.createBufferSource(), g = c.createGain(), ns = [g]; src.buffer = b.b; src.playbackRate.value = rt; g.gain.value = gain; let head = g;
    if (dist > 45 || !d.ui && s.heat > 3) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.max(500, 17000 * Math.exp(-dist / 330) * (s.heat > 3 ? .62 + Math.random() * .3 : 1)); f.connect(g); ns.push(f); head = f; }
    src.connect(head); let tail = g; if (Math.abs(pan) > .04) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); ns.push(p); tail = p; } tail.connect(this.sfxG); if (d.rv && !d.ui && this.cvS) { const w = c.createGain(); w.gain.value = d.rv * (.35 + Math.min(1.1, dist / 260)); g.connect(w); w.connect(this.rsIn); ns.push(w); }
    sl.src = src; sl.g = g; sl.end = at + b.d / rt; sl.p = d.p; src.slot_ = sl; src.ns_ = ns; src.onended = freeSfx; src.start(at); if (d.big && gain > .5) { this._duck(.68, .03); this.boomT = now; this.duckG.gain.setTargetAtTime(this.talk ? .5 : 1, now + .3, .35); }
  }
  // 武器定義から音を選ぶ(9カテゴリ+上位機種は低く重く)
  weapon(d, pos, k = 1, enemy = false) { if (!d) return; const e = d.id && d.id.startsWith('e_') || enemy; this.sfx(d.cat === 0 && e ? 'ebolt' : WSND[d.cat] || 'bolt', pos, k, d.id === 'e_boss' ? .72 : /2$/.test(d.id || '') ? .9 : 1); }
  _who(pos) { if (!pos) return null; if (G.player && G.player.pos === pos) return G.player; for (const u of G.units || []) if (u.pos === pos) return u; return null; }

  // ---------------- エンジン(毎フレーム呼んでよい) ----------------
  engine(on, k = 0, form = 0, boost = false) {
    const c = this.ctx; if (!c) return; const now = c.currentTime, key = (on ? 1 : 0) + form * 2 + (boost ? 16 : 0); if (key === this.eKey && now - (this.eU || 0) < .06) return; this.eKey = key; this.eU = this.egT = now; k = clamp(k, 0, 1);
    if (on !== this.egOn) { this.egOn = on; this.eg.gain.setTargetAtTime(on ? .42 : 0, now, on ? .15 : .12); } if (!on && !this.loops.eJet) return; const f0 = on && form === 0, f1 = on && form === 1, f2 = on && form === 2, b = boost ? 1 : 0;
    this._loop('eJet', f0 ? .16 + k * .26 : 0, .72 + k * .55 + b * .12); this._loop('eWhn', f0 ? .018 + k * .045 : 0, .55 + k * .75 + b * .18); this._loop('eMch', f1 ? .13 + k * .1 : 0, .9 + k * .3 + b * .15); this._loop('eQud', f2 ? .17 + k * .16 : 0, .8 + k * .5 + b * .12); this._loop('eBst', on && boost ? form ? .24 : .32 : 0, form ? .9 : 1.05 + k * .15);
  }
  _loop(n, v, rate, dst) {
    const c = this.ctx, now = c.currentTime, l = this.loops[n] || (this.loops[n] = { src: null, g: null, v: 0, r: 0, t: 0 }); if (!l.src) { if (v < .002) return; const s = this.smp.get('L|' + n); if (!s) { this._add('L|' + n, n, LOOPS[n], 0, 0, true); return; } l.g = c.createGain(); l.g.gain.value = 0; l.g.connect(dst || this.eg); l.src = c.createBufferSource(); l.src.buffer = s.b; l.src.loop = true; l.src.loopStart = s.ls; l.src.loopEnd = s.le; l.src.playbackRate.value = rate; l.src.connect(l.g); l.src.start(now, s.ls + Math.random() * .5); l.v = -1; l.r = rate; }
    if (v >= .002) l.t = now; if (Math.abs(v - l.v) > .004 || v === 0 && l.v !== 0) { l.v = v; l.t = now; l.g.gain.setTargetAtTime(v, now, .11); } if (Math.abs(rate - l.r) > .006) { l.r = rate; l.src.playbackRate.setTargetAtTime(rate, now, .14); }
  }

  // ---------------- 無線音声 ----------------
  _voices() { const y = window.speechSynthesis; if (!y) return; const f = () => { try { this.ja = y.getVoices().filter(v => /^ja/i.test(v.lang) && v.localService); } catch { this.ja = []; } }; f(); if (y.addEventListener) y.addEventListener('voiceschanged', f); }
  // 外部通信を避けるため端末内蔵の日本語音声だけを使う。無ければ無線の話し声風の合成音で代用
  say(who, text) {
    if (!(this.vol.voice > 0) || !text) return; this.hush(true); const s = SPEAKERS[who] || {}, id = this.sayId = (this.sayId || 0) + 1, t = String(text).replace(/[「」『』…〈〉]/g, ' ').trim(), p = s.pitch || 1; if (!t) return; if (this.ctx && this.ctx.state === 'running') { this.talk = true; this._duck(.5, .08); this._loop('rNoise', .05, 1, this.sfxG); }
    const done = () => { if (this.sayId !== id) return; clearTimeout(this.sayT); this._endTalk(); this.sfx('radioEnd', null, .8); }, est = 900 + t.length * 190; clearTimeout(this.sayT); this.sayT = setTimeout(done, est * 1.8 + 1500);
    const ja = this.ja || []; if (window.speechSynthesis && ja.length) { try { const u = this.utt = new SpeechSynthesisUtterance(t), hi = p >= 1.1, fem = /kyoko|o-ren|haruka|ayumi|nanami|female|女/i, mal = /otoya|hattori|ichiro|keita|\bmale|男/i; u.voice = ja.find(v => (hi ? fem : mal).test(v.name)) || ja[0]; u.lang = 'ja-JP'; u.rate = 1.15; u.pitch = clamp(p, .5, 1.6); u.volume = clamp(this.vol.voice, 0, 1); u.onend = u.onerror = done; setTimeout(() => { if (this.sayId === id) speechSynthesis.speak(u); }, 90); return; } catch { } }
    if (this.ctx) this._babble(id, t, p, done);
  }
  _babble(id, t, p, done) { let i = 0; const n = Math.min(26, Math.ceil(t.length * .62)); const step = () => { if (this.sayId !== id) return; if (i >= n) { done(); return; } const ch = t.charCodeAt(i * 1.6 | 0) || 0; i++; if (!/[\s、。!?!?]/.test(t[i * 1.6 | 0] || '')) { const vol = this.st.vox; if (vol) { vol.i = ch; vol.heat = 0; } this.sfx('vox', null, .55 * Math.min(1, this.vol.voice), clamp(p * (.94 + (ch % 9) * .018), .55, 1.7)); } this.babT = setTimeout(step, 105 + ch % 5 * 12); }; this.babT = setTimeout(step, 140); }
  _endTalk() { this.talk = false; this.utt = null; if (!this.ctx) return; this._duck(1, .35); if (this.loops.rNoise) this._loop('rNoise', 0, 1, this.sfxG); }
  hush(keep) { this.sayId = (this.sayId || 0) + 1; clearTimeout(this.sayT); clearTimeout(this.babT); try { if (window.speechSynthesis && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel(); } catch { } if (!keep && this.talk) this._endTalk(); }
}
export { SONGS, INST, SFX, LOOPS, compile as compileSong };
