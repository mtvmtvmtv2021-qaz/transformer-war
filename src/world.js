// 惑星: 周回する地形・チャンクLOD・遠景・バイオーム・施設・空と時間変化
import * as THREE from 'three';
import { G, WORLD, HALF, wrap, clamp, lerp, smooth, rng, TAU } from './core.js';
import { BIOMES } from './data.js';
import { PLMAP, LANDS } from './planets.js';
import { RC, TW_DECL, TW_FOG, TW_HM } from './post.js';
const CH = 512, NC = WORLD / CH, SEG = 32, CELL = CH / SEG, NG = NC * SEG, FS = 128, NF = WORLD / FS, HMN = 64;

// ===== ノイズ =====
// いまの惑星。use() で切り替える(NS=地形の種, SL=地域の配置, PO=施設, AB=使う地域の番号)
let NS = 0, PL = null, SL = [], PO = [], AB = [], volcanoSeed = null, craterSeed = null;
const hash = (ix, iz, s) => { let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(s + NS, 982451653) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1; };
function vn(x, z, cell, s) { const n = WORLD / cell; x = x / cell + n * 4; z = z / cell + n * 4; const ix = Math.floor(x), iz = Math.floor(z); let fx = x - ix, fz = z - iz; fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz); const a = ix % n, b = (ix + 1) % n, c = iz % n, d = (iz + 1) % n; const p = hash(a, c, s), q = hash(b, c, s), r = hash(a, d, s), t = hash(b, d, s); return p + (q - p) * fx + (r - p) * fz + (p - q - r + t) * fx * fz; }
const fbm = (x, z, c, s) => vn(x, z, c, s) * .55 + vn(x, z, c / 2, s + 1) * .28 + vn(x, z, c / 4, s + 2) * .17;
const rdg = (x, z, c, s) => { const v = 1 - Math.abs(vn(x, z, c, s)); return v * v; };
// 小さな衝突孔(1マスに1つ)
function pits(x, z, cell, s, dens) { const n = WORLD / cell, X = x / cell + n * 4, Z = z / cell + n * 4, ix = Math.floor(X) % n, iz = Math.floor(Z) % n; if (hash(ix, iz, s) > dens) return 0; const cx = .5 + hash(ix, iz, s + 1) * .18, cz = .5 + hash(ix, iz, s + 2) * .18, r = .16 + (hash(ix, iz, s + 3) + 1) * .06, q = Math.hypot(X - Math.floor(X) - cx, Z - Math.floor(Z) - cz) / r; if (q > 1.8) return 0; const e = (q - 1) / .28; return (q < 1 ? -(1 - q * q) * r * .42 : 0) * cell + Math.exp(-e * e) * r * cell * .16; }

// ===== バイオームの設計色 =====
const LK = Object.keys(LANDS), BK = [...Object.keys(BIOMES), ...LK], BI = Object.fromEntries(BK.map((k, i) => [k, i]));
const lin = h => { const c = new THREE.Color(h); return [c.r * 255, c.g * 255, c.b * 255]; };
//            地表A(暗/湿)  地表B(明/乾)  岩肌
const COLS = { plain: ['#55652f', '#8f8c50', '#77705f'], forest: ['#2b3a22', '#4c5732', '#5a574b'], desert: ['#c79a6a', '#e3c295', '#a9694a'], snow: ['#dbe7f3', '#ffffff', '#565d69'], volcano: ['#2a2526', '#453733', '#262123'], crater: ['#7d7590', '#aaa0b4', '#63587c'], canyon: ['#b98058', '#d3a67c', '#a9613f'], city: ['#4a5058', '#656c74', '#3c4148'], waste: ['#463d35', '#6b5c49', '#3a3230'] };
for (const k of LK) COLS[k] = LANDS[k][2];
const CL = BK.map(k => COLS[k].map(lin));
//               水面高  植生  地層  雪  砂(+)/舗装(-)
const MATS = { plain: [13, .5, .1, 0, 0], forest: [26, 1, .1, 0, 0], desert: [-90, 0, .85, 0, 1], snow: [78, 0, .15, 1, 0], volcano: [-90, 0, .2, 0, 0], crater: [-200, 0, .5, 0, .35], canyon: [17, .06, 1, 0, .6], city: [-90, .05, 0, 0, -.75], waste: [-90, .05, .35, 0, .1] };
for (const k of LK) MATS[k] = LANDS[k][3];
const SH = BK.map(k => LANDS[k] ? LANDS[k][1] : k), ML = BK.map(k => MATS[k]);
// 空気: [霞の色, 混合率, 密度倍率, 太陽散乱倍率]
const AIR = { plain: ['#cfe3ef', .15, 1, 1], forest: ['#a9c8b4', .4, 1.5, 1.05], desert: ['#f0c78c', .5, 1.15, 1.35], snow: ['#dcebfa', .4, 1.2, .9], volcano: ['#5a2f28', .62, 1.9, 1.3], crater: ['#a493d6', .5, .95, 1], canyon: ['#eab58a', .42, .95, 1.3], city: ['#8a86a0', .45, 1.5, 1], waste: ['#7d6a58', .55, 1.8, 1.2] };
for (const k of LK) AIR[k] = LANDS[k][4];
const AL = BK.map(k => ({ c: new THREE.Color(AIR[k][0]), m: AIR[k][1], d: AIR[k][2], s: AIR[k][3] }));

const W = new Float64Array(BK.length), D = new Float64Array(32);
let domB = 0, mLava = 0, mWet = 0;
function weights(x, z) {
  const wx = x + vn(x, z, 1024, 71) * 420, wz = z + vn(x, z, 1024, 72) * 420; let dm = 1e9; W.fill(0);
  for (let i = 0; i < SL.length; i++) { const s = SL[i], dx = wrap(wx - s[1]), dz = wrap(wz - s[2]), d = Math.sqrt(dx * dx + dz * dz); D[i] = d; if (d < dm) { dm = d; domB = s[3]; } }
  let t = 0; for (let i = 0; i < SL.length; i++) { const e = (D[i] - dm) / 420; if (e < 5) { const w = Math.exp(-e); W[SL[i][3]] += w; t += w; } } for (let i = 0; i < AB.length; i++) W[AB[i]] /= t;
}
function use(id) {
  PL = PLMAP[id] || PLMAP.verda; NS = PL.ns || 0; SL = PL.seeds.map(s => [s[0], s[1], s[2], BI[s[0]]]); PO = PL.pois; AB = [...new Set(SL.map(s => s[3]))]; const f = (...k) => SL.find(s => k.includes(SH[s[3]])) || SL[0]; volcanoSeed = f('volcano', 'cone'); craterSeed = f('crater');
  if (!PO[0].h) for (const p of PO) { const h = rawH(p.x, p.z); p.h = Math.max(12, h, NS ? mWet + 9 : 0, PL.heat ? 40 : 0); } return PL;
}
// 蛇行する川: 0=川の中心
const river = (x, z, s) => Math.abs(vn(x + vn(x, z, 512, s + 1) * 130, z + vn(x, z, 512, s + 2) * 130, 2048, s));
function bh(b, x, z) {
  switch (SH[b]) {
    case 'plain': { let h = 31 + fbm(x, z, 1024, 1) * 30 + vn(x, z, 128, 4) * 3; const k = vn(x, z, 2048, 9); if (k > .1) h += smooth(.1, .75, k) * (80 + rdg(x, z, 1024, 10) * 210 + rdg(x, z, 256, 7) * 30); const r = river(x, z, 110); return r < .13 ? lerp(5, h, smooth(.016, .13, r)) : h; }
    case 'forest': { let h = 62 + fbm(x, z, 1024, 5) * 80 + rdg(x, z, 512, 6) * 46 + vn(x, z, 128, 8) * 7; const r = river(x, z, 120); return r < .16 ? lerp(17, h, smooth(.016, .16, r)) : h; }
    case 'desert': {
      const w = vn(x, z, 512, 11), k = vn(x, z, 1024, 17) + vn(x, z, 256, 18) * .13, m = smooth(.34, .4, k) * 92 + smooth(.5, .545, k) * 64, n = vn(x + w * 120, z + w * 40, 256, 12), c = 1 - Math.abs(n), s = 1 - Math.abs(vn(x + w * 60, z, 128, 14)), f = 1 - smooth(.16, .33, k);
      return 24 + fbm(x, z, 2048, 13) * 30 + (c * c * (n > 0 ? 40 : 40 * c) + s * s * 6) * (.25 + .75 * f) + m + (m > 4 ? vn(x, z, 64, 19) * 4 : 0);
    }
    case 'snow': { const w = vn(x, z, 1024, 24) * 260, X = x + w, Z = z - w, a = rdg(X, Z, 2048, 21), q = rdg(X, Z, 1024, 22), c = rdg(X, z, 512, 23), e = rdg(x, Z, 256, 25); return 66 + a * a * 250 + a * q * 270 + q * c * 120 * (.3 + a) + c * e * 62 * (.25 + a) + vn(x, z, 64, 26) * 5; }
    case 'cone': case 'volcano': {
      const dx = wrap(x - volcanoSeed[1]), dz = wrap(z - volcanoSeed[2]), d = Math.sqrt(dx * dx + dz * dz) + .01, ux = dx / d * 1300, uz = dz / d * 1300; let h = 38 + fbm(x, z, 1024, 31) * 42 + rdg(x, z, 256, 32) * 30 + vn(x, z, 64, 34) * 5;
      const wob = vn(x, z, 256, 37) * 120, n = Math.abs(vn(ux + wob, uz - wob, 512, 35)); if (d < 2600) { const k = 1 - d / 2600; h += Math.pow(k, 1.9) * 930; const g = rdg(ux, uz, 256, 36); h -= g * 95 * smooth(0, .35, k) * smooth(1, .8, k); if (d < 430) { h -= smooth(430, 270, d) * 330; } }
      mLava = d < 330 ? smooth(320, 250, d) : 0; if (d > 380 && d < 3300 && n < .085) { const e = smooth(.085, .03, n) * smooth(3300, 2500, d); mLava = Math.max(mLava, e); h -= e * 11; } const c = Math.abs(vn(x, z, 512, 33)); if (d > 1900 && c < .06) { const e = smooth(.06, .02, c); mLava = Math.max(mLava, e); h -= e * 9; } if (SH[b] === 'cone') mLava = 0; return h;
    }
    case 'crater': {
      const dx = wrap(x - craterSeed[1]), dz = wrap(z - craterSeed[2]), rr = Math.sqrt(dx * dx + dz * dz) + .01, d = rr + vn(x, z, 512, 41) * 90 + vn(x, z, 128, 44) * 26; let h = 66 + fbm(x, z, 1024, 42) * 44 + pits(x, z, 512, 45, .1);
      if (d < 2150) { const t = smooth(1230, 1930, d), q = t * 5, i = Math.floor(q), st = (i + smooth(.55, 1, q - i)) / 5; h = lerp(-90 + fbm(x, z, 512, 43) * 14 + pits(x, z, 256, 46, .2), h, t * .35 + st * .65); }
      const e = (d - 1960) / 250; h += Math.exp(-e * e) * (215 + vn(x, z, 128, 47) * 34 + vn(x, z, 256, 48) * 30); if (d > 1960 && d < 4200) { const g = rdg(dx / rr * 1500, dz / rr * 1500, 256, 49); h += g * 34 * smooth(4200, 2100, d); } if (d < 520) h += Math.pow(1 - d / 520, 1.4) * (235 + vn(x, z, 64, 50) * 40); return h;
    }
    case 'canyon': { const n = Math.abs(vn(x + vn(x, z, 512, 52) * 170, z + vn(x, z, 256, 54) * 40, 1024, 51)) + vn(x, z, 64, 55) * .009, t = smooth(.1, .165, n) * 98 + smooth(.23, .275, n) * 66 + smooth(.4, .435, n) * 52 + smooth(.62, .65, n) * 44; return lerp(9, 21, smooth(.02, .05, n)) + t + vn(x, z, 128, 53) * 7 * smooth(.04, .1, n); }
    // --- ほかの惑星の地形 ---
    case 'ridge': { const a = rdg(x, z, 1024, 131), q = rdg(x, z, 256, 132); return 60 + fbm(x, z, 2048, 133) * 50 + a * a * 120 + a * q * 46 + vn(x, z, 64, 134) * 4; }
    case 'ice': { const n = Math.abs(vn(x + vn(x, z, 256, 142) * 90, z, 512, 141)), k = Math.abs(vn(x, z + vn(x, z, 256, 144) * 60, 1024, 143)); return 41 + fbm(x, z, 2048, 145) * 22 + smooth(.07, .0, n) * (16 + vn(x, z, 64, 146) * 12) + smooth(.05, .01, k) * 34 + vn(x, z, 128, 147) * 3; }
    case 'spikes': { const a = rdg(x, z, 256, 151), q = rdg(x, z, 512, 152); return 58 + fbm(x, z, 1024, 153) * 46 + a * a * a * 96 * (.3 + q) + smooth(.72, .9, a * q) * 90 + vn(x, z, 64, 154) * 6; }
    case 'crack': { const n = Math.abs(vn(x + vn(x, z, 512, 162) * 190, z + vn(x, z, 256, 163) * 50, 1024, 161)), m = Math.abs(vn(x + vn(x, z, 256, 165) * 60, z, 512, 164)); return 128 + fbm(x, z, 1024, 166) * 44 - smooth(.1, .045, n) * 112 - smooth(.055, .02, m) * 58 * smooth(.08, .2, n) + vn(x, z, 128, 167) * 6; }
    case 'lava': { const h = 13 + fbm(x, z, 1024, 171) * 56 + rdg(x, z, 256, 172) * 18 + smooth(.62, .8, rdg(x, z, 512, 173)) * 74; mLava = smooth(33, 25, h); return Math.max(h, 24 + (h - 24) * .06); }
    case 'basalt': { const a = rdg(x, z, 512, 181), c = Math.abs(vn(x, z, 512, 182)), v = vn(x, z, 256, 184); let h = 50 + fbm(x, z, 1024, 183) * 50 + a * a * 104 + Math.floor((v + 1) * 5) * 7 + rdg(x, z, 128, 185) * 9; if (c < .05) { const e = smooth(.05, .018, c); mLava = e; h -= e * 13; } return h; }
    case 'ash': return 46 + fbm(x, z, 1024, 191) * 58 + rdg(x, z, 256, 192) * 17 + pits(x, z, 512, 193, -.3) + vn(x, z, 64, 194) * 3;
    case 'mare': return 74 + fbm(x, z, 2048, 201) * 24 + rdg(x, z, 1024, 202) * 14 + pits(x, z, 1024, 203, -.35) + pits(x, z, 256, 204, -.1) + pits(x, z, 128, 205, .1) * .8 + vn(x, z, 64, 206) * 1.6;
    case 'moon': return 150 + fbm(x, z, 1024, 211) * 86 + rdg(x, z, 1024, 212) * 90 + pits(x, z, 2048, 213, .3) + pits(x, z, 512, 214, .3) + pits(x, z, 256, 215, .2) + pits(x, z, 128, 216, 0) * .8 + vn(x, z, 64, 217) * 2.4;
    case 'sea': { const k = fbm(x, z, 1024, 221); return 12 + k * 74 + smooth(.42, .66, k) * 60 + vn(x, z, 128, 222) * 5; }
    case 'isles': { const k = fbm(x, z, 1024, 231), a = rdg(x, z, 512, 232); return 38 + k * 78 + a * a * 62 * smooth(-.25, .35, k) + vn(x, z, 128, 233) * 6; }
    case 'atoll': { const n = Math.abs(vn(x, z, 1024, 241) - .1); return 34 + smooth(.13, .04, n) * (12 + vn(x, z, 256, 242) * 9) + fbm(x, z, 512, 243) * 9 - smooth(.35, .7, n) * 16; }
    case 'cliff': { const k = vn(x, z, 1024, 251) + vn(x, z, 256, 252) * .16; return 20 + fbm(x, z, 512, 253) * 18 + smooth(.02, .07, k) * 92 + smooth(.3, .35, k) * 70 + smooth(.52, .56, k) * 60 + rdg(x, z, 256, 254) * 14 * smooth(.02, .2, k); }
    case 'city': return 30 + fbm(x, z, 2048, 61) * 14;
    default: { const r = rdg(x, z, 512, 66); return 40 + fbm(x, z, 1024, 65) * 58 + r * r * 78 + rdg(x, z, 128, 68) * 9 + pits(x, z, 512, 67, .55) + pits(x, z, 256, 69, .1); }
  }
}
function rawH(x, z) { weights(x, z); let h = 0; mLava = 0; let lv = 0, wl = 0; for (let q = 0; q < AB.length; q++) { const i = AB[q]; if (W[i] > .012) { mLava = 0; h += bh(i, x, z) * W[i]; lv += mLava * W[i]; wl += ML[i][0] * W[i]; } } mLava = lv; mWet = wl; return h; }

// ===== 手続きテクスチャ =====
function noiseTex() {
  const n = 256, A = new Uint8Array(n * n * 4), B = new Uint8Array(n * n * 4), H = new Float32Array(n * n);
  const L = p => { const r = rng(p * 91 + 7), a = new Float32Array(p * p); for (let i = 0; i < a.length; i++) a[i] = r(); return (u, v) => { const x = u * p, y = v * p, i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); const i0 = i % p, i1 = (i + 1) % p, j0 = j % p * p, j1 = (j + 1) % p * p; return (a[j0 + i0] * (1 - f) + a[j0 + i1] * f) * (1 - g) + (a[j1 + i0] * (1 - f) + a[j1 + i1] * f) * g; }; };
  const l4 = L(4), l8 = L(8), l16 = L(16), l32 = L(32), l64 = L(64), l128 = L(128), q = 9, r = rng(3), P = Array.from({ length: q * q }, () => [r(), r()]);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i / n, v = j / n, o = j * n + i, f = l4(u, v) * .5 + l8(u, v) * .26 + l16(u, v) * .15 + l32(u, v) * .09, g = l32(u, v) * .35 + l64(u, v) * .35 + l128(u, v) * .3;
    const wu = u + (l16(u, v) - .5) * .05, wv = v + (l16(v, u) - .5) * .05, X = wu * q, Y = wv * q, ix = Math.floor(X), iy = Math.floor(Y); let d1 = 9, d2 = 9; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const p = P[((iy + b + q) % q) * q + (ix + a + q) % q], e = Math.hypot(ix + a + p[0] - X, iy + b + p[1] - Y); if (e < d1) { d2 = d1; d1 = e; } else if (e < d2) d2 = e; }
    const c = clamp((d2 - d1) * 1.5, 0, 1), rg = 1 - Math.abs(l8(u, v) * 2 - 1) * .6 - Math.abs(l16(u, v) * 2 - 1) * .4;
    A[o * 4] = clamp((f - .5) * 1.7 + .5, 0, 1) * 255; A[o * 4 + 1] = clamp((g - .5) * 1.9 + .5, 0, 1) * 255; A[o * 4 + 2] = c * 255; A[o * 4 + 3] = clamp((l16(u, v) * .5 + l32(u, v) * .3 + l64(u, v) * .2 - .5) * 2 + .5, 0, 1) * 255;
    H[o] = Math.min(c * 2.2, 1) * .16 + rg * .72 + f * .5 + g * .26 + l16(v, u) * .22; B[o * 4 + 3] = (Math.cos((v * 14 + (l4(u, v) - .5) * 2.4 + (l8(u, v) - .5) * .8) * TAU) * .5 + .5) * 255;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const o = (j * n + i) * 4, a = H[j * n + (i + 1) % n] - H[j * n + (i + n - 1) % n], b = H[((j + 1) % n) * n + i] - H[((j + n - 1) % n) * n + i]; B[o] = clamp(.5 - a * 2.6, 0, 1) * 255; B[o + 1] = clamp(.5 - b * 2.6, 0, 1) * 255; B[o + 2] = clamp(H[j * n + i] * .72, 0, 1) * 255; }
  const mk = d => { const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = G.q.detail ? 4 : 2; t.needsUpdate = true; return t; };
  return [mk(A), mk(B)];
}
// 植物アトラス: 左上=広葉の房 右上=針葉の枝 左下=草 右下=無地/枯れ枝
function vegTex(S) {
  const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d', { willReadFrequently: true }), h = S / 2, r = rng(21); const cell = (i, j, f) => { x.save(); x.translate(i * h, j * h); x.beginPath(); x.rect(0, 0, h, h); x.clip(); x.scale(h / 256, h / 256); f(); x.restore(); };
  cell(0, 0, () => { for (let i = 0; i < 520; i++) { const a = r() * TAU, d = Math.sqrt(r()) * 112, X = 128 + Math.cos(a) * d, Y = 128 + Math.sin(a) * d * .92, v = 95 + (i / 520) * 120 + (1 - Y / 256) * 40; x.fillStyle = `rgb(${v * .95 | 0},${v | 0},${v * .82 | 0})`; x.beginPath(); x.ellipse(X, Y, 8 + r() * 8, 3.4 + r() * 3, r() * 3.14, 0, 7); x.fill(); } });
  cell(1, 0, () => { x.fillStyle = 'rgb(105,110,100)'; x.fillRect(0, 0, 256, 60); for (let k = 0; k < 5; k++) for (let i = 0; i < 26; i++) { const X = (i + r()) * 10, y0 = k * 34 - 20, L = 70 + r() * 62, v = 90 + k * 26 + r() * 40, w = 5 + r() * 7; x.fillStyle = `rgb(${v * .93 | 0},${v | 0},${v * .9 | 0})`; for (const o of [-256, 0, 256]) { x.beginPath(); x.moveTo(X + o - w, y0); x.lineTo(X + o + w, y0); x.lineTo(X + o + (r() - .5) * 10, y0 + L); x.fill(); } } });
  cell(0, 1, () => { for (let k = 0; k < 2; k++) for (let i = 0; i < 34; i++) { const X = 64 + k * 128 + (r() - .5) * 92, L = 120 + r() * 126 * (1 - Math.abs(X - 64 - k * 128) / 70), b = (r() - .5) * 56, w = 3 + r() * 3.5, v = 110 + r() * 130; const g = x.createLinearGradient(0, 256, 0, 256 - L); g.addColorStop(0, `rgb(${v * .62 | 0},${v * .62 | 0},${v * .52 | 0})`); g.addColorStop(1, `rgb(${v | 0},${v | 0},${v * .8 | 0})`); x.fillStyle = g; x.beginPath(); x.moveTo(X - w, 256); x.quadraticCurveTo(X - w * .5, 256 - L * .6, X + b, 256 - L); x.quadraticCurveTo(X + w * .9, 256 - L * .55, X + w, 256); x.fill(); if (k && r() < .3) { x.fillStyle = '#fff'; x.beginPath(); x.arc(X + b, 256 - L + 4, 6.5, 0, 7); x.fill(); } } });
  cell(1, 1, () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 100, 256); for (let i = 0; i < 90; i++) { x.fillStyle = `rgba(0,0,0,${r() * .3})`; x.fillRect(r() * 100, r() * 256, 2 + r() * 3, 20 + r() * 60); } x.strokeStyle = '#ccc'; const br = (X, Y, a, L, w) => { if (w < .8) return; const X2 = X + Math.cos(a) * L, Y2 = Y + Math.sin(a) * L; x.lineWidth = w; x.beginPath(); x.moveTo(X, Y); x.lineTo(X2, Y2); x.stroke(); br(X2, Y2, a + .3 + r() * .4, L * .74, w * .62); br(X2, Y2, a - .3 - r() * .4, L * .78, w * .62); }; br(178, 256, -1.57, 74, 9); });
  const im = x.getImageData(0, 0, S, S).data, d = new Uint8Array(S * S * 4); for (let j = 0; j < S; j++) for (let k = 0; k < S; k++) { const i = (j * S + k) * 4, o = ((S - 1 - j) * S + k) * 4, a = im[o + 3]; if (a > 8) { d[i] = im[o]; d[i + 1] = im[o + 1]; d[i + 2] = im[o + 2]; } else d[i] = d[i + 1] = d[i + 2] = 120; d[i + 3] = a; }
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = G.q.detail ? 4 : 1; t.needsUpdate = true; return t;
}

// ===== 地形シェーダー =====
const TERR_PARS = `
varying vec3 vN,vW; varying vec4 vC,vR,vM; varying float vE; uniform sampler2D nz,rn; uniform float propR; float tAO, tWat, tLav; vec3 tEm;
`;
function terrainMat(world, far) {
  const m = new THREE.MeshLambertMaterial(), q = G.q.name === 'LOW' ? 0 : G.q.name === 'HIGH' ? 2 : 1;
  m.onBeforeCompile = s => {
    s.uniforms.nz = { value: world.nz }; s.uniforms.rn = { value: world.rn }; s.uniforms.propR = { value: G.q.prop * PR }; s.uniforms.farR = world.farR; s.uniforms.wS = world.wS; s.uniforms.wD = world.wD;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec4 aC,aR,aM,aN; varying vec3 vN,vW; varying vec4 vC,vR,vM; varying float vE; uniform vec4 farR;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal=aN.xyz; vN=aN.xyz; vE=aN.w; vC=aC; vR=aR; vM=aM;')
      .replace('#include <begin_vertex>', `vec3 transformed=position; vW=(modelMatrix*vec4(position,1.)).xyz;${far ? 'if(length(vW.xz-farR.xy)<farR.z-420.) transformed.y=-1e5; else transformed.y-=6.;' : ''}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n#define TQ ${far ? -1 : q}\nuniform vec3 wS,wD;\n${far ? 'uniform vec4 farR;' : ''}` + TERR_PARS)
      .replace('#include <color_fragment>', `
${far ? 'if(length(vW.xz-farR.xy)<farR.z) discard;' : ''}
vec3 Nw=normalize(vN); float dist=vFogDepth, slope=1.-Nw.y; vec2 P=vW.xz; tEm=vec3(0.); tAO=vC.a;
vec4 ma=texture2D(nz,P*(1./256.)), md=texture2D(nz,P*(1./1024.)+.37);
#if TQ>=0
vec4 de=texture2D(nz,P*(1./16.)); float nk=1.-smoothstep(20.,90.,dist);
#if TQ>=1
vec4 fi=texture2D(nz,P*(1./5.)); de=mix(de,fi,nk*.45);
#endif
#else
vec4 de=ma.gbra; float nk=0.;
#endif
float veg=vM.x, strata=vM.y, snow=vM.z, lava=vM.w, sand=max(vE,0.), paved=max(-vE,0.);
float rk=smoothstep(.13,.3,slope+(ma.a-.5)*.13+(de.r-.5)*.1-snow*.05-sand*.05+(md.r-.5)*.05);
bool sx=abs(Nw.x)>abs(Nw.z); vec2 cu=sx?vW.zy:vW.xy;
#if TQ>=1
vec4 rt=texture2D(rn,cu*(1./40.)); vec4 gt=texture2D(rn,P*(1./28.));
#else
vec4 rt=texture2D(rn,mix(P*(1./60.),cu*(1./40.),step(.2,slope))); vec4 gt=rt;
#endif
// --- 地表 ---

#if TQ==0
vec4 mi=rt;
#else
vec4 mi=texture2D(rn,vec2(P.x*.8+P.y*.6,P.y*.8-P.x*.6)*(1./97.));
#endif
 float mv=1.-smoothstep(700.,1800.,dist);
vec3 g=vC.rgb*(.62+.76*ma.r)*(.7+.6*de.g); g*=mix(1.,(.56+.78*mi.b),mv*(1.-snow*.55)*(1.-sand*.35));
#if TQ>=0
{ float pb=smoothstep(.7,.84,de.r*.55+de.g*.45)*nk*(1.-snow)*(1.-veg*.45); g=mix(g,vR.rgb*(.7+.8*de.a),pb*.75); g*=1.-.45*smoothstep(.16,.02,de.b)*nk*(1.-sand*.6)*(1.-snow*.7)*(1.-veg*.6); }
#endif
g=mix(g,g*vec3(1.28,1.12,.68),smoothstep(.45,.75,md.a)*veg*.8);
g*=mix(1.,.55+.9*de.a,veg*.75);
g=mix(g,vec3(.115,.085,.055)*(.6+.8*de.g),smoothstep(.62,.8,ma.a+(de.r-.5)*.4)*min(veg*1.6,1.)*.55);
g=mix(g,vC.rgb*(.86+.22*md.r+.1*ma.r)*(.94+.1*de.g),max(snow,sand*.75));
float nd=1.;
#if TQ==0
// 軽量画質でも足元の砂に風紋と粒が見えるように(近距離だけ)
{ float nn=1.-smoothstep(14.,52.,dist); if(nn>.01){ vec2 Q=mix(P,cu,step(.16,slope)); /* 急斜面は横から貼る */ vec4 gr=texture2D(nz,Q*(1./3.4)), g2=texture2D(nz,Q.yx*(1./9.7)+.37); float gk=(gr.r-.5)*.62+(gr.b-.5)*.34+(g2.g-.5)*.5; g=mix(g,vC.rgb*(.80+.34*g2.r),nn*sand*.62); nd=1.+gk*nn*mix(.8,1.05,sand)*(1.-snow*.55); g*=nd;
 if(sand>.02){ float rw=Q.y*1.15+sin(Q.x*.31)*.9+g2.r*3.4; float rs=abs(fract(rw)-.5)*2.; g*=1.+(smoothstep(.15,.95,rs)-.55)*.24*nn*sand; } } }
#endif
// 遠くの森は樹冠の凹凸で描く
float cano=smoothstep(.62,.95,veg)*smoothstep(propR*.55,propR,dist);
#if TQ<0
cano=smoothstep(.62,.95,veg);
#endif
g=mix(g,vec3(.022,.048,.02)*(.35+1.7*ma.a*ma.a+ma.g*.5),cano*.9);
// --- 岩肌と地層 ---
float bw=vW.y+(ma.r-.5)*13.+(md.r-.5)*16.; vec2 bg=vec2(dFdx(bw),dFdy(bw));
#if TQ<1
// 軽量画質: 岩肌が見える所だけ計算する
vec3 alb=g; if(rk>.004){ vec4 bd=vec4(.5); if(strata>.02) bd=textureGrad(nz,vec2(.31,bw*(1./150.)),vec2(0.,bg.x/150.),vec2(0.,bg.y/150.)); float b2=bd.g;
vec3 r=vR.rgb*(.42+.95*rt.b)*nd; r*=mix(1.,.5+.75*bd.a+.5*b2,strata); r=mix(r,r*vec3(1.35,1.2,1.05)+.03,strata*smoothstep(.55,.75,bd.r)); r=mix(r,r*vec3(.8,.66,.72),strata*smoothstep(.5,.3,bd.g));
r*=mix(1.,.72+.5*ma.a,1.-strata);
r=mix(r,vC.rgb*.95,snow*smoothstep(.45,.2,slope+(rt.b-.5)*.5)*.9);
r=mix(r,g*.8,veg*.5*smoothstep(.55,.3,slope+(ma.r-.5)*.4));
alb=mix(g,r,rk); }
#else
vec4 bd=vec4(.5); float b2=.5; if(strata>.02){ bd=textureGrad(nz,vec2(.31,bw*(1./150.)),vec2(0.,bg.x/150.),vec2(0.,bg.y/150.)); b2=textureGrad(nz,vec2(.77,bw*(1./38.)),vec2(0.,bg.x/38.),vec2(0.,bg.y/38.)).a; }
vec3 r=vR.rgb*(.42+.95*rt.b); r*=mix(1.,.5+.75*bd.a+.5*b2,strata); r=mix(r,r*vec3(1.35,1.2,1.05)+.03,strata*smoothstep(.55,.75,bd.r)); r=mix(r,r*vec3(.8,.66,.72),strata*smoothstep(.5,.3,bd.g));
r*=mix(1.,.72+.5*ma.a,1.-strata);
r=mix(r,vC.rgb*.95,snow*smoothstep(.45,.2,slope+(rt.b-.5)*.5)*.9);
r=mix(r,g*.8,veg*.5*smoothstep(.55,.3,slope+(ma.r-.5)*.4));
vec3 alb=mix(g,r,rk);
#endif
// --- 舗装 ---
if(paved>.01){ vec2 e=abs(fract(P*(1./8.))-.5), w=fwidth(P)*(1./8.)+.004; float ln=max(smoothstep(.5-w.x*1.6,.5,e.x),smoothstep(.5-w.y*1.6,.5,e.y))*(1.-smoothstep(200.,500.,dist)); vec2 id=floor(P*(1./8.)); float hh=fract(sin(dot(id,vec2(12.98,78.23)))*4375.5);
 vec3 pc=vC.rgb*(.82+.2*hh)*(.72+.5*ma.r)*(.85+.25*de.g); pc*=1.-.45*ln; pc*=1.-.35*smoothstep(.62,.85,ma.a); alb=mix(alb,pc,smoothstep(.3,.8,paved+(de.r-.5)*.4)*(1.-rk)); }
// --- 法線 ---
vec2 gp=(gt.rg*2.-1.); vec2 cp=(rt.rg*2.-1.); vec3 nG=vec3(gp.x,0.,gp.y)*mix(.42,.2,max(snow*.6,max(sand,paved))); { vec2 mp=(mi.rg*2.-1.)*mv; 
#if TQ>=1
mp=vec2(mp.x*.8+mp.y*.6,mp.y*.8-mp.x*.6);
#endif
nG.xz+=mp*mix(.55,.2,max(paved,sand*.6)); } vec3 nR=(sx?vec3(0.,cp.y,cp.x):vec3(cp.x,cp.y,0.))*.85;
#if TQ>=0
{
#if TQ>=1
float rp=texture2D(rn,P*(1./40.)).a*2.-1.;
#else
float rp=rt.a*2.-1.;
#endif
 nG.z+=rp*.2*max(sand,snow*.3)*(1.-rk)*(1.-smoothstep(120.,320.,dist)); }
nG.xz+=(de.rg-.5)*.8*nk*(1.-snow*.5);
#endif
nG.xz+=(ma.gr-.5)*cano*1.6;
vec3 Np=normalize(Nw+mix(nG,nR,rk));
// --- 水面・氷 ---
float wd=vR.a*2.-1.0039; tWat=smoothstep(-.004,.006,wd+(de.r-.5)*.012)*(1.-paved);
vec3 V=-vTw/max(length(vTw),.001);
if(wd>-.12){ float wet=smoothstep(-.09,0.,wd+(ma.a-.5)*.03)*(1.-snow); alb*=1.-.5*wet*(1.-paved); }
if(tWat>0.){ float t=tw[0].w; vec2 w1=texture2D(rn,P*(1./36.)+t*vec2(.018,.011)).rg, w2=texture2D(rn,P*(1./90.)-t*vec2(.008,.013)).rg; vec2 wn=(w1+w2-1.)*mix(.16,.02,snow)*(1.-smoothstep(200.,1600.,dist)*.7); vec3 Nu=normalize(vec3(wn.x,1.,wn.y));
 vec3 R=reflect(-V,Nu); R.y=abs(R.y); float F=.03+.97*pow(1.-max(dot(V,Nu),0.),5.); F=mix(F,min(F+.1,.5),snow); float dp=clamp(wd*2.6,0.,1.);
 vec3 deep=mix(mix(wS,wD,dp),mix(vec3(.5,.68,.78),vec3(.14,.32,.42),dp)*(.75+.5*ma.r),snow); float fo=smoothstep(.03,.0,wd+(de.a-.5)*.03+sin(t*.9+ma.r*20.)*.004)*(1.-snow);
 deep=mix(deep,vec3(.75),fo*.6); deep=mix(deep,vec3(.85,.93,1.),snow*smoothstep(.1,.0,texture2D(nz,P*(1./70.)).b)*.7);
 vec3 sk=mix(twInscatter(R,fogColor),tw[4].rgb,smoothstep(0.,.5,R.y)); float sp=pow(max(dot(R,tw[0].xyz),0.),mix(380.,90.,smoothstep(100.,900.,dist)));
 alb=mix(alb,deep*(1.-F),tWat); tEm+=(sk*F+tw[3].rgb*sp*mix(5.,1.2,smoothstep(100.,900.,dist)))*tWat*(1.-fo*.7); Np=normalize(mix(Np,Nu,tWat)); tAO=mix(tAO,1.,tWat); }
// --- 溶岩 ---
tLav=0.;
if(lava>.02){ float t=tw[0].w; float c1=texture2D(nz,P*(1./56.)+t*vec2(.0035,.0022)).b, c2=texture2D(nz,P*(1./19.)-t*vec2(.004,.002)).b; float th=lava*lava*.55+.03; float e=smoothstep(th,th*.12,c1*(.6+.8*c2)+(1.-smoothstep(.1,.45,lava+(ma.a-.5)*.3))*.6); e=max(e,smoothstep(.82,1.,lava)*(.32+.6*smoothstep(.55,.1,c2)));
 float pu=.85+.15*sin(t*1.7+ma.r*30.); tEm+=mix(vec3(.9,.06,.004),vec3(5.2,1.75,.26),e*e)*e*pu*1.25+vec3(.55,.07,.012)*smoothstep(.1,.8,lava)*.5; alb=mix(alb,vec3(.018,.014,.014),smoothstep(.05,.35,lava)); tLav=e; }
// --- 雪のきらめき ---
#if TQ>=0
if(snow>.1&&dist<70.){ vec4 sp=texture2D(nz,P*(1./2.7)); float k=fract(sp.g*23.+dot(V,vec3(7.,3.,5.))*2.2); tEm+=tw[3].rgb*.9*smoothstep(.955,1.,k)*step(.55,sp.a)*(1.-rk)*snow*(1.-dist/70.); }
#endif
float curv=mix(1.,.55+.6*rt.b,rk*.8); tAO*=curv;
diffuseColor.rgb=alb;`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal=normalize((viewMatrix*vec4(Np,0.)).xyz); vec3 nonPerturbedNormal=normal;').replace('#include <normal_fragment_maps>', '')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=tEm;')
      .replace('#include <aomap_fragment>', `
#if TQ==0
float cs=smoothstep(.36,.66,md.r*.75+md.a*.25+.05*sin(tw[0].w*.05+P.x*.004+P.y*.003));
#else
float cs=smoothstep(.4,.66,texture2D(nz,P*(1./4096.)+tw[7].xy*tw[0].w*.00012).r*.6+md.r*.4);
#endif
 reflectedLight.directDiffuse*=mix(.45,1.,cs)*mix(.55,1.,tAO); reflectedLight.indirectDiffuse*=tAO*(1.+snow*.25);
{ float tr=max(dot(-V,tw[0].xyz),0.); reflectedLight.directDiffuse+=alb*tw[3].rgb*(.10*tr*tr*tr*veg+.05*snow)*cs*.6; }`);
  };
  m.customProgramCacheKey = () => 'twterr' + q + (far ? 'f' : ''); return m;
}
const PR = 1.35; // 小物の描画距離倍率(視錐台カリングした分だけ伸ばす)

// ===== 小物メッシュビルダー =====
class MB {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  v(x, y, z, nx, ny, nz, u, v, r, g, b) { const l = Math.hypot(nx, ny, nz) || 1; this.p.push(x, y, z); this.n.push(nx / l, ny / l, nz / l); this.u.push(u, v); this.c.push(r, g, b); return this.p.length / 3 - 1; }
  tube(x0, y0, z0, r0, x1, y1, z1, r1, n, c0, c1) { const b = this.p.length / 3, d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0).normalize(), a = Math.abs(d.y) > .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), s = new THREE.Vector3().crossVectors(a, d).normalize(), t = new THREE.Vector3().crossVectors(d, s); for (let i = 0; i <= n; i++) { const q = i / n * TAU, C = Math.cos(q), S = Math.sin(q), X = s.x * C + t.x * S, Y = s.y * C + t.y * S, Z = s.z * C + t.z * S; this.v(x0 + X * r0, y0 + Y * r0, z0 + Z * r0, X, Y, Z, .52 + .16 * i / n, .1, ...c0); this.v(x1 + X * r1, y1 + Y * r1, z1 + Z * r1, X, Y, Z, .52 + .16 * i / n, .45, ...c1); } for (let i = 0; i < n; i++) { const o = b + i * 2; this.i.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); } }
  // 円錐の輪(針葉の段)
  skirt(y0, r0, y1, r1, n, c0, c1, solid, jit, r) { const b = this.p.length / 3, k = solid ? 1 : 3; for (let i = 0; i <= n; i++) { const a = i / n * TAU, j = i % n, w = jit ? 1 + (hash(j, n, y0 * 7 | 0)) * jit : 1, C = Math.cos(a), S = Math.sin(a), u = solid ? .56 : .5 + (i / n * k % 1.0001) * .5; const uu = solid ? .56 : .505 + Math.abs(((i / n * k * 2) % 2) - 1) * .49; this.v(C * r0, y0, S * r0, C * .5, .85, S * .5, uu, solid ? .2 : .99, ...c0); this.v(C * r1 * w, y1 + (w - 1) * 2, S * r1 * w, C, .35, S, uu, solid ? .2 : .515, ...c1); } for (let i = 0; i < n; i++) { const o = b + i * 2; this.i.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); } }
  card(x, y, z, s, a, tilt, cx, cy, cz, col, col2, r) { const C = Math.cos(a), S = Math.sin(a), ty = Math.cos(tilt), tx = Math.sin(tilt), b = this.p.length / 3; for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const X = x + C * i * s + S * tx * j * s, Y = y + ty * j * s, Z = z - S * i * s + C * tx * j * s, k = clamp((Y - cy) / 6 + .5, 0, 1); this.v(X, Y, Z, X - cx, (Y - cy) * 1.2 + 1, Z - cz, .25 + i * .245, .75 + j * .245, lerp(col[0], col2[0], k), lerp(col[1], col2[1], k), lerp(col[2], col2[2], k)); } this.i.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  geo() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setIndex(this.i); return g; }
}
function rockGeo(det, sx, sy, sz, amp, s, flat = .3) { const g = new THREE.IcosahedronGeometry(1, det), p = g.attributes.position, v = new THREE.Vector3(), c = []; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 1 + amp * (vn(v.x * 700 + s * 999, v.y * 700 + v.z * 400, 512, s) + .5 * vn(v.z * 700, v.x * 700 - v.y * 500, 256, s + 3)); v.multiplyScalar(n); const q = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)); v.multiplyScalar(lerp(1, .82 / q, flat)); p.setXYZ(i, v.x * sx, Math.max(v.y, -.4) * sy, v.z * sz); const k = clamp(.45 + v.y * .5, .25, 1); c.push(k, k, k); } g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); g.computeVertexNormals(); return g; }
const merge = gs => { let nv = 0; for (const g of gs) nv += g.attributes.position.count; const o = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) { const a = new Float32Array(nv * n); let q = 0; for (const g of gs) { const e = g.attributes[k]; if (e) a.set(e.array, q); q += g.attributes.position.count * n; } o.setAttribute(k, new THREE.BufferAttribute(a, n)); } const ix = []; let b = 0; for (const g of gs) { const n = g.attributes.position.count; if (g.index) for (const i of g.index.array) ix.push(i + b); else for (let i = 0; i < n; i++) ix.push(i + b); b += n; } o.setIndex(ix); return o; };
const paint = (g, f) => { const p = g.attributes.position, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const k = f(p.getX(i), p.getY(i), p.getZ(i), i); c[i * 3] = k[0]; c[i * 3 + 1] = k[1]; c[i * 3 + 2] = k[2]; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
// ===== 建造物: 配列テクスチャ+1マテリアル =====
const LY = { PLAIN: 0, PANEL: 1, CORR: 2, WINA: 3, WINB: 4, GLASS: 5, HAZ: 6, VENT: 7, DOOR: 8, GREEB: 9, ROAD: 10, SIGN: 11, ROOF: 12, SOFT: 13, PAD: 14, MARK: 15 };
function structTex() {
  const n = 256, L = 16, D = new Uint8Array(n * n * 4 * L), c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', { willReadFrequently: true }); let r = rng(77); const F = (s, a, b, w, h) => { x.fillStyle = s; x.fillRect(a, b, w, h); };
  const grime = (k, st = 1) => { for (let i = 0; i < 26 * k; i++) { const w = 6 + r() * 40, X = r() * n, Y = r() * n; x.fillStyle = `rgba(${r() < .6 ? '20,16,12' : '255,250,240'},${.02 + r() * .055})`; for (const o of [0, -n]) { x.beginPath(); x.ellipse(X + o, Y, w, w * .5, r() * 3, 0, 7); x.fill(); } } if (st) for (let i = 0; i < 22 * k; i++) { const X = r() * n, Y = r() * n, h = 20 + r() * 90, g = x.createLinearGradient(0, Y, 0, Y + h); g.addColorStop(0, `rgba(30,22,16,${.07 + r() * .14})`); g.addColorStop(1, 'rgba(30,22,16,0)'); x.fillStyle = g; x.fillRect(X, Y, 1 + r() * 5, h); } };
  const seam = (X, Y, w, h) => { F('rgba(0,0,0,.5)', X, Y, w, h); if (w > h) F('rgba(255,255,255,.3)', X, Y + h, w, 1.5); else F('rgba(255,255,255,.22)', X + w, Y, 1.5, h); };
  const A = [];
  const fn = [
    () => { F('#dcdcdc', 0, 0, n, n); grime(2); },
    () => { F('#d6d6d6', 0, 0, n, n); for (const [X, Y, w, h, v] of [[0, 0, 128, 96, 232], [128, 0, 128, 64, 205], [128, 64, 128, 96, 222], [0, 96, 64, 160, 198], [64, 96, 64, 64, 240], [64, 160, 192, 96, 214]]) { F(`rgb(${v},${v},${v})`, X, Y, w, h); seam(X, Y, w, 3); seam(X, Y, 3, h); for (let i = 10; i < w - 6; i += 24) F('rgba(0,0,0,.35)', X + i, Y + 8, 3, 3); } F('#4a4e54', 150, 176, 40, 26); for (let i = 0; i < 5; i++) F('#22252a', 153, 179 + i * 5, 34, 2.5); F('#b8b8b8', 12, 120, 30, 44); seam(12, 120, 30, 2); F('rgba(240,170,20,.8)', 78, 108, 30, 5); grime(1.6); },
    () => { for (let i = 0; i < 16; i++) { const g = x.createLinearGradient(i * 16, 0, i * 16 + 16, 0); g.addColorStop(0, '#8b8b8b'); g.addColorStop(.35, '#f0f0f0'); g.addColorStop(.6, '#d0d0d0'); g.addColorStop(1, '#858585'); x.fillStyle = g; x.fillRect(i * 16, 0, 16, n); } for (const y of [0, 128]) { F('rgba(0,0,0,.45)', 0, y, n, 3); F('rgba(255,255,255,.2)', 0, y + 3, n, 2); } grime(2); },
    () => { F('#d2d2d2', 0, 0, n, n); grime(1.4); for (let j = 0; j < 4; j++) { F('rgba(0,0,0,.22)', 0, j * 64 + 60, n, 4); for (let i = 0; i < 4; i++) { const X = i * 64 + 13, Y = j * 64 + 13; F('#777', X - 3, Y - 3, 44, 40); F('#2a323c', X, Y, 38, 34); F('#38424e', X, Y, 38, 12); F('#777', X + 18, Y, 2, 34); F('#efefef', X - 5, Y + 36, 48, 4); A.push([3, X, Y, 38, 34]); } } },
    () => { F('#c4c4c4', 0, 0, n, n); grime(1); for (let j = 0; j < 4; j++) { F('#2a323c', 0, j * 64 + 14, n, 30); F('#3a4654', 0, j * 64 + 14, n, 9); F('#9a9a9a', 0, j * 64 + 44, n, 3); F('rgba(0,0,0,.35)', 0, j * 64 + 10, n, 4); for (let i = 0; i < 8; i++) F('#8a8a8a', i * 32, j * 64 + 14, i % 2 ? 1.5 : 4, 30); A.push([4, 0, j * 64 + 14, n, 30]); } },
    () => { for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const v = 42 + r() * 20 | 0; F(`rgb(${v * .8 | 0},${v},${v * 1.25 | 0})`, i * 64, j * 64, 64, 64); } for (let i = 0; i < 8; i++) F('#9aa2aa', i * 32, 0, i % 2 ? 1.5 : 3, n); for (let j = 0; j < 4; j++) { F('#868e96', 0, j * 64, n, 4); F('#565e66', 0, j * 64 + 4, n, 8); } A.push([5, 0, 0, n, n]); },
    () => { F('#e8b010', 0, 0, n, n); x.fillStyle = '#17181a'; for (let i = -4; i < 8; i++) { x.beginPath(); x.moveTo(i * 64, n); x.lineTo(i * 64 + 32, n); x.lineTo(i * 64 + 32 + n, 0); x.lineTo(i * 64 + n, 0); x.fill(); } grime(2.4); },
    () => { F('#9a9a9a', 0, 0, n, n); for (let i = 0; i < 16; i++) { F('#1b1d20', 6, i * 16 + 5, n - 12, 9); F('#dcdcdc', 6, i * 16 + 2, n - 12, 3); } F('#777', 0, 0, 6, n); F('#777', n - 6, 0, 6, n); F('#777', 124, 0, 8, n); grime(1); },
    () => { F('#c9c9c9', 0, 0, n, n); for (let i = 0; i < 4; i++) { const g = x.createLinearGradient(i * 64, 0, i * 64 + 64, 0); g.addColorStop(0, 'rgba(0,0,0,.5)'); g.addColorStop(.08, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(0,0,0,.12)'); x.fillStyle = g; x.fillRect(i * 64, 0, 64, n); for (let j = 0; j < 3; j++) { F('rgba(0,0,0,.25)', i * 64 + 10, 40 + j * 66, 44, 46); F('rgba(255,255,255,.14)', i * 64 + 12, 42 + j * 66, 40, 3); } F('#2e3640', i * 64 + 16, 14, 32, 14); } x.save(); x.beginPath(); x.rect(0, 226, n, 30); x.clip(); x.fillStyle = '#e8b010'; x.fillRect(0, 226, n, 30); x.fillStyle = '#17181a'; for (let i = -2; i < 18; i++) { x.beginPath(); x.moveTo(i * 24, 256); x.lineTo(i * 24 + 12, 256); x.lineTo(i * 24 + 42, 226); x.lineTo(i * 24 + 30, 226); x.fill(); } x.restore(); grime(1.6); },
    () => { F('#70757b', 0, 0, n, n); for (let i = 0; i < 46; i++) { const w = 12 + r() * 60, h = 10 + r() * 44, X = r() * (n - w), Y = r() * (n - h), v = 110 + r() * 110 | 0; F('rgba(0,0,0,.45)', X + 3, Y + 4, w, h); F(`rgb(${v},${v},${v + 6})`, X, Y, w, h); F('rgba(255,255,255,.3)', X, Y, w, 2); if (r() < .3) for (let k = 4; k < h - 3; k += 6) F('#2a2c30', X + 4, Y + k, w - 8, 2.5); } for (let i = 0; i < 7; i++) { const Y = r() * n, g = x.createLinearGradient(0, Y, 0, Y + 12); g.addColorStop(0, '#555'); g.addColorStop(.35, '#eee'); g.addColorStop(1, '#333'); x.fillStyle = g; x.fillRect(0, Y, n, 12); for (let k = 0; k < 4; k++) F('#444', k * 64 + 20, Y - 2, 6, 16); } grime(1.4); },
    () => { F('#74777a', 0, 0, n, n); for (let i = 0; i < 5000; i++) F(`rgba(${r() < .5 ? '0,0,0' : '255,255,255'},.09)`, r() * n, r() * n, 2, 2); grime(2, 0); F('rgba(20,20,20,.22)', 40, 0, 34, n); F('rgba(20,20,20,.22)', 182, 0, 34, n); F('#d8d4c8', 10, 0, 5, n); F('#d8d4c8', n - 15, 0, 5, n); F('#e0b030', 120, 0, 4, n); F('#e0b030', 132, 0, 4, n); for (const X of [66, 186]) F('#cfcbc0', X, 0, 4, 128); },
    () => { F('#0c0d10', 0, 0, n, n); x.textAlign = 'center'; x.textBaseline = 'middle'; const T = [['ネオ・レギオン', '#ffb040', 32], ['帝国第三工廠', '#ff5040', 36], ['第七特務隊 ALTAIR', '#8fe8ff', 25], ['警戒区域 DANGER', '#ffd040', 28]]; T.forEach(([t, s, z], i) => { x.font = `900 ${z}px "Hiragino Sans","Noto Sans CJK JP","Noto Sans JP",sans-serif`; x.fillStyle = s; x.fillText(t, 128, i * 64 + 33); x.strokeStyle = s; x.globalAlpha = .7; x.lineWidth = 3; x.strokeRect(5, i * 64 + 6, n - 10, 52); x.globalAlpha = 1; }); },
    () => { F('#a9a9a9', 0, 0, n, n); for (let i = 0; i < 2600; i++) F(`rgba(${r() < .5 ? '0,0,0' : '255,255,255'},.12)`, r() * n, r() * n, 2, 2); for (const p of [0, 128]) { seam(p, 0, 3, n); seam(0, p, n, 3); } grime(2, 0); F('rgba(0,0,0,.4)', 34, 34, 46, 34); F('#d0d0d0', 30, 30, 46, 34); F('#60656a', 34, 34, 38, 26); },
    () => { const g = x.createRadialGradient(128, 128, 0, 128, 128, 128); for (let i = 0; i <= 10; i++) { const t = i / 10, v = Math.pow(1 - t, 2) * 255 | 0; g.addColorStop(t, `rgb(${v},${v},${v})`); } x.fillStyle = g; x.fillRect(0, 0, n, n); },
    () => { F('#5e6469', 0, 0, n, n); grime(2, 0); x.strokeStyle = '#f0d050'; x.lineWidth = 9; x.beginPath(); x.arc(128, 128, 112, 0, 7); x.stroke(); x.strokeStyle = '#eee'; x.lineWidth = 4; x.beginPath(); x.arc(128, 128, 92, 0, 7); x.stroke(); F('#eee', 84, 74, 18, 108); F('#eee', 154, 74, 18, 108); F('#eee', 84, 119, 88, 18); },
    () => { F('#000', 0, 0, n, n); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '900 96px "Arial Black",Impact,sans-serif'; x.fillText('07', 64, 70); x.font = '900 40px "Arial Black",Impact,sans-serif'; x.fillText('KEEP', 192, 40); x.fillText('CLEAR', 192, 88, 122); x.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - 1.571, q = i % 2 ? 22 : 56; x.lineTo(64 + Math.cos(a) * q, 192 + Math.sin(a) * q); } x.fill(); x.beginPath(); x.moveTo(192, 138); x.lineTo(236, 190); x.lineTo(208, 190); x.lineTo(208, 246); x.lineTo(176, 246); x.lineTo(176, 190); x.lineTo(148, 190); x.fill(); },
  ];
  for (let l = 0; l < L; l++) { r = rng(77 + l * 13); x.clearRect(0, 0, n, n); fn[l](); const d = x.getImageData(0, 0, n, n).data, o = l * n * n * 4; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = ((n - 1 - j) * n + i) * 4, b = o + (j * n + i) * 4; D[b] = d[a]; D[b + 1] = d[a + 1]; D[b + 2] = d[a + 2]; D[b + 3] = l === LY.SOFT || l === LY.MARK ? d[a] : l === LY.SIGN ? Math.max(d[a], d[a + 1], d[a + 2]) : 0; } }
  for (const [l, X, Y, w, h] of A) for (let j = Y; j < Y + h; j++) for (let i = X; i < X + w; i++) { const o = (l * n * n + (n - 1 - j) * n + i) * 4; D[o + 3] = l === 5 && (j % 64 < 12 || i % 32 < 3) ? 0 : l === 4 && i % 32 < 3 ? 0 : 255; }
  const t = new THREE.DataArrayTexture(D, n, n, L); t.format = THREE.RGBAFormat; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = G.q.detail ? 8 : 2; t.needsUpdate = true; return t;
}
const HEX = new Map(), RGB = h => { let c = HEX.get(h); if (!c) { const k = new THREE.Color(h); HEX.set(h, c = [k.r, k.g, k.b]); } return c; };
const rect = (x, z, w, d) => [[x - w / 2, z + d / 2], [x + w / 2, z + d / 2], [x + w / 2, z - d / 2], [x - w / 2, z - d / 2]];
const cham = (x, z, w, d, b) => { const X = w / 2, Z = d / 2; return [[x - X + b, z + Z], [x + X - b, z + Z], [x + X, z + Z - b], [x + X, z - Z + b], [x + X - b, z - Z], [x - X + b, z - Z], [x - X, z - Z + b], [x - X, z + Z - b]]; };
const ngon = (x, z, r, n, o = .5) => Array.from({ length: n }, (_, i) => { const t = (i + o) / n * TAU; return [x + Math.cos(t) * r, z - Math.sin(t) * r]; });
class SB {
  constructor(glow = 0) { this.p = []; this.n = []; this.c = []; this.u = []; this.k = []; this.i = []; this.glow = glow; }
  // 4点(反時計回り)の面。em=自己発光の強さ(0..8)
  quad(a, b, c, d, uv, col, l = 0, em = 0, seed = 0, al, flag = 0) {
    const o = this.p.length / 3, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; let L = Math.hypot(nx, ny, nz); if (L < 1e-6) { const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2]; nx = uy * wz - uz * wy; ny = uz * wx - ux * wz; nz = ux * wy - uy * wx; L = Math.hypot(nx, ny, nz); if (L < 1e-6) return this; } nx = nx / L * 127; ny = ny / L * 127; nz = nz / L * 127;
    const P = [a, b, c, d]; for (let i = 0; i < 4; i++) { this.p.push(P[i][0], P[i][1], P[i][2]); this.n.push(nx, ny, nz, this.glow * 127); this.c.push(Math.sqrt(col[0]) * 255, Math.sqrt(col[1]) * 255, Math.sqrt(col[2]) * 255, em ? em * 31 : 0); this.u.push(uv[i * 2], uv[i * 2 + 1]); this.k.push(l, seed, al ? al[i] * 255 : 255, flag); }
    this.i.push(o, o + 1, o + 2, o, o + 2, o + 3); return this;
  }
  // 角柱。o:{l,c,tl,tc,s(1繰返しの長さm),t:[sx,sz],o:[dx,dz],em,par(手すり壁),nocap}
  prism(poly, y0, y1, o = {}) {
    const n = poly.length, c = RGB(o.c ?? 0x888888), l = o.l ?? LY.PANEL, win = l >= 3 && l <= 5, s = o.s || (win ? 14 : 12), em = o.em || 0, seed = o.seed ?? (this.sd = ((this.sd || 0) * 5 + 37) % 251); let cx = 0, cz = 0; for (const q of poly) { cx += q[0] / n; cz += q[1] / n; }
    const t = o.t || [1, 1], f = o.o || [0, 0], top = poly.map(q => [cx + (q[0] - cx) * t[0] + f[0], cz + (q[1] - cz) * t[1] + f[1]]); let v = (y1 - y0) / s; if (win) v = Math.max(1, Math.round(v * 4)) / 4; else if (o.fit) v = o.fit;
    let U = 0; for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n], A = top[i], B = top[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]); let u = len / s; if (win) u = Math.max(1, Math.round(u * 4)) / 4; else if (o.fit) u = 1; const w = o.skip && o.skip.includes(i) ? 0 : 1; if (w) this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], win || o.fit ? [0, 0, u, 0, u, v, 0, v] : [U, y0 / s, U + u, y0 / s, U + u, y0 / s + v, U, y0 / s + v], c, l, em, (seed + i * 17) & 255, null, o.flag || 0); U += u; }
    if (o.nocap) return this; const tc = RGB(o.tc ?? o.c ?? 0x888888), tl = o.tl ?? (win ? LY.ROOF : l), ts = o.ts || 16, y = o.par ? y1 - o.par : y1; const cap = (q, Y) => { const b = this.p.length / 3; for (const e of q) { this.p.push(e[0], Y, e[1]); this.n.push(0, 127, 0, 0); this.c.push(Math.sqrt(tc[0]) * 255, Math.sqrt(tc[1]) * 255, Math.sqrt(tc[2]) * 255, 0); this.u.push(e[0] / ts, e[1] / ts); this.k.push(tl, seed, 255, 0); } for (let i = 1; i < q.length - 1; i++) this.i.push(b, b + i, b + i + 1); };
    if (o.par) { const w = o.pw || 1.2, ins = top.map(q => { const X = q[0] - cx, Z = q[1] - cz, L = Math.hypot(X, Z) || 1; return [q[0] - X / L * w * 1.4, q[1] - Z / L * w * 1.4]; }); for (let i = 0; i < n; i++) { const j = (i + 1) % n, A = top[i], B = top[j], a = ins[i], b = ins[j]; this.quad([A[0], y1, A[1]], [B[0], y1, B[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [0, 0, 1, 0, 1, .1, 0, .1], c, 0); this.quad([b[0], y, b[1]], [a[0], y, a[1]], [a[0], y1, a[1]], [b[0], y1, b[1]], [0, 0, 1, 0, 1, .2, 0, .2], c, 0); } cap(ins, y); } else cap(top, y1);
    return this;
  }
  box(x, z, w, d, y0, y1, o = {}) { return this.prism(o.b ? cham(x, z, w, d, o.b) : rect(x, z, w, d), y0, y1, o); }
  cyl(x, z, r, y0, y1, o = {}) { return this.prism(ngon(x, z, r, o.n || 12), y0, y1, o); }
  // 発光する細い帯(水平。建物の輪郭灯)
  band(poly, y, h, c, em = 3, out = .25) { let cx = 0, cz = 0; for (const q of poly) { cx += q[0] / poly.length; cz += q[1] / poly.length; } const P = poly.map(q => { const X = q[0] - cx, Z = q[1] - cz, L = Math.hypot(X, Z); return [q[0] + X / L * out, q[1] + Z / L * out]; }); return this.prism(P, y, y + h, { c, l: 0, em, nocap: true, flag: 2 }); }
  // かまぼこ屋根(z方向に長い)
  vault(x, z, w, d, y0, h, n, o) { const P = []; for (let i = 0; i <= n; i++) { const a = Math.PI * i / n; P.push([x + Math.cos(a) * w / 2, y0 + Math.sin(a) * h]); } const c = RGB(o.c), z0 = z - d / 2, z1 = z + d / 2; for (let i = 0; i < n; i++) { const a = P[i], b = P[i + 1]; this.quad([a[0], a[1], z1], [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [0, i / 3, d / 14, i / 3, d / 14, (i + 1) / 3, 0, (i + 1) / 3], c, o.l ?? LY.CORR); } const e = RGB(o.ec ?? o.c); for (let i = 1; i < n; i += 2) { const a = P[i - 1], b = P[i], q = P[i + 1], m = [x, y0]; this.quad([m[0], m[1], z1], [a[0], a[1], z1], [b[0], b[1], z1], [q[0], q[1], z1], [m[0] / 12, m[1] / 12, a[0] / 12, a[1] / 12, b[0] / 12, b[1] / 12, q[0] / 12, q[1] / 12], e, LY.PANEL); this.quad([q[0], q[1], z0], [b[0], b[1], z0], [a[0], a[1], z0], [m[0], m[1], z0], [q[0] / 12, q[1] / 12, b[0] / 12, b[1] / 12, a[0] / 12, a[1] / 12, m[0] / 12, m[1] / 12], e, LY.PANEL); } return this; }
  dome(x, z, r, y, h, n, c, l = LY.PANEL) { for (let j = 0; j < 3; j++) { const a = j / 3 * 1.571, b = (j + 1) / 3 * 1.571; this.prism(ngon(x, z, r * Math.cos(a), n), y + Math.sin(a) * h, y + Math.sin(b) * h, { c, l, t: [Math.max(.02, Math.cos(b) / Math.cos(a)), Math.max(.02, Math.cos(b) / Math.cos(a))], nocap: j < 2 }); } return this; }
  // 斜めの部材(トラス・支柱・配管)
  strut(a, b, w, c, l = 0, em = 0) { const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length(); d.normalize(); const s = new THREE.Vector3().crossVectors(Math.abs(d.y) > .95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), d).normalize().multiplyScalar(w / 2), t = new THREE.Vector3().crossVectors(d, s), k = RGB(c); const P = (q, i) => { const S = i === 0 || i === 3 ? -1 : 1, T = i < 2 ? -1 : 1; return [q[0] + s.x * S + t.x * T, q[1] + s.y * S + t.y * T, q[2] + s.z * S + t.z * T]; }; for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(P(a, i), P(a, j), P(b, j), P(b, i), [0, 0, .1, 0, .1, L / 12, 0, L / 12], k, l, em, 0, null, em ? 2 : 0); } return this; }
  // 壁面の看板 row=看板アトラスの段。face: 0:+z 1:+x 2:-z 3:-x
  sign(x, y, z, w, h, face, row, em = 3) { const C = [1, 0, -1, 0][face], S = [0, -1, 0, 1][face], X = w / 2, v0 = 1 - (row + 1) / 4, v1 = 1 - row / 4; const P = (i, j) => [x + C * i * X, y + j * h / 2, z + S * i * X]; return this.quad(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [0, v0, 1, v0, 1, v1, 0, v1], [1, 1, 1], LY.SIGN, em, 0, null, 3); }
  // --- 地面用(透過あり) ---
  flat(x, z, w, d, y, c, o = {}) { const a = o.r || 0, C = Math.cos(a), S = Math.sin(a), P = (i, j) => { const X = i * w / 2, Z = j * d / 2; return [x + C * X + S * Z, y, z - S * X + C * Z]; }, u = o.uv || [0, 0, w / (o.s || 16), 0, w / (o.s || 16), d / (o.s || 16), 0, d / (o.s || 16)], q = o.a ?? 1; return this.quad(P(-1, 1), P(1, 1), P(1, -1), P(-1, -1), u, RGB(c), o.l ?? LY.PLAIN, o.em || 0, 0, [q, q, q, q], o.flag || 0); }
  shade(x, z, w, d, out = 7, a = .62) { const X = w / 2, Z = d / 2, y = .1, K = [0, 0, 0], q = (p, al) => this.quad(p[0], p[1], p[2], p[3], [0, 0, 0, 0, 0, 0, 0, 0], K, 0, 0, 0, al, 4), A = [x - X, x + X, z - Z, z + Z], O = [A[0] - out, A[1] + out, A[2] - out, A[3] + out]; const p = (i, j) => [i, y, j]; q([p(A[0], O[3]), p(A[1], O[3]), p(A[1], A[3]), p(A[0], A[3])], [0, 0, a, a]); q([p(A[0], A[2]), p(A[1], A[2]), p(A[1], O[2]), p(A[0], O[2])], [a, a, 0, 0]); q([p(A[1], A[3]), p(O[1], A[3]), p(O[1], A[2]), p(A[1], A[2])], [a, 0, 0, a]); q([p(O[0], A[3]), p(A[0], A[3]), p(A[0], A[2]), p(O[0], A[2])], [0, a, a, 0]); q([p(O[0], O[3]), p(A[0], O[3]), p(A[0], A[3]), p(O[0], A[3])], [0, 0, a, 0]); q([p(A[1], O[3]), p(O[1], O[3]), p(O[1], A[3]), p(A[1], A[3])], [0, 0, 0, a]); q([p(A[1], A[2]), p(O[1], A[2]), p(O[1], O[2]), p(A[1], O[2])], [a, 0, 0, 0]); q([p(O[0], A[2]), p(A[0], A[2]), p(A[0], O[2]), p(O[0], O[2])], [0, a, 0, 0]); return this; }
  pool(x, z, r, c, em = 1) { return this.flat(x, z, r * 2, r * 2, .2, c, { l: LY.SOFT, uv: [0, 0, 1, 0, 1, 1, 0, 1], em, flag: 5 }); }
  geo() { const g = new THREE.BufferGeometry(), F = (k, T, a, n, norm) => g.setAttribute(k, new THREE.BufferAttribute(new T(a), n, norm)); F('position', Float32Array, this.p, 3); F('normal', Int8Array, this.n, 4, true); F('aC', Uint8Array, this.c.map(v => Math.min(255, v)), 4, true); F('uv', Float32Array, this.u, 2); F('aK', Uint8Array, this.k, 4, false); g.setIndex(this.p.length / 3 > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.i), 1) : new THREE.BufferAttribute(new Uint16Array(this.i), 1)); g.computeBoundingSphere(); return g; }
}
function structMat(world, ground) {
  const m = new THREE.MeshLambertMaterial(), hq = G.q.detail; if (ground) { m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4; m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.premultipliedAlpha = true; }
  m.onBeforeCompile = s => {
    s.uniforms.arr = { value: world.arr }; s.uniforms.nz = { value: world.nz };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aC,aK; varying vec4 sC; flat varying vec3 sK; varying vec2 sU; varying vec3 sN,sP; varying float sG,sA;').replace('#include <beginnormal_vertex>', 'vec3 objectNormal=normal; sN=normal; sC=aC; sK=aK.xyw; sA=aK.z/255.; sU=uv; sP=position; sG=0.;').replace('#include <begin_vertex>', '#include <begin_vertex>');
    s.vertexShader = s.vertexShader.replace('attribute vec4 aC,aK;', 'attribute vec4 aC,aK; ').replace('sG=0.;', '');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform mediump sampler2DArray arr; uniform sampler2D nz; varying vec4 sC; flat varying vec3 sK; varying vec2 sU; varying vec3 sN,sP; varying float sG,sA; vec3 tEm; float tA;\nfloat h21(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}')
      .replace('#include <color_fragment>', `
float ly=sK.x, fl=sK.z, nt=tw[2].w; vec4 tx=texture(arr,vec3(sU,ly)); vec3 base=sC.rgb*sC.rgb; vec3 Vw=vTw/max(length(vTw),.001); tEm=vec3(0.); tA=sA; vec3 alb=base*tx.rgb*1.12;
vec4 mc=texture2D(nz,(abs(sN.y)>.5?sP.xz:vec2(sP.x+sP.z,sP.y*.5))*(1./60.)); float mac=mc.r; alb*=.72+.52*mac;
${hq ? `if(fl<.5&&(ly<1.5||(ly>8.5&&ly<9.5)||ly>11.5)){ vec2 tc=floor(sU*2.+.001); float th=h21(tc+sK.y*5.1+ly); alb*=.8+.4*th;
 if(abs(sN.y)>.6){ vec2 sp=sP.xz; vec4 st=texture2D(nz,sp*(1./47.)), s2=texture2D(nz,sp*(1./13.)); vec2 wd=fwidth(sp); float aw=max(wd.x,wd.y); float sl=h21(floor(sp*(1./14.))+3.7); alb*=mix(.74+.52*sl,1.,smoothstep(3.,9.,aw)); vec2 e=abs(fract(sp*(1./14.))-.5)*14.; float jn=smoothstep(6.6,6.95,max(e.x,e.y))*(1.-smoothstep(.5,2.5,aw)); alb*=1.-.55*jn;
  float oil=smoothstep(.6,.86,st.a*.65+s2.r*.35); alb*=1.-.6*oil; alb=mix(alb,alb*vec3(1.35,1.02,.72)+.012,smoothstep(.55,.8,st.r)*.55); alb*=.82+.36*s2.g; }
 else { float rs=smoothstep(.55,.9,texture2D(nz,vec2((sP.x+sP.z)*(1./9.),sP.y*(1./70.))).g)*smoothstep(26.,2.,sP.y); alb=mix(alb,alb*vec3(.74,.55,.42),rs*.6); } }` : 'if(ly<1.5||ly>8.5){ alb*=.8+.4*h21(floor(sU*2.+.001)+sK.y*5.1+ly); float oil=smoothstep(.5,.78,mc.a*.65+mc.g*.35)*abs(sN.y); alb*=1.-.55*oil; alb*=mix(vec3(1.),vec3(1.2,1.,.8),mc.b*.5); }'}
if(fl<.5){ float up=1.-abs(sN.y);
 // 下端ほど汚れと接地影
 float lo=exp(-max(sP.y,0.)*.16)*up; alb*=1.-.42*lo; tA=mix(1.,.62,lo*.8);
 if(ly>2.5&&ly<5.5){ vec2 cu=sU*4.; vec2 id=floor(cu); float w=max(fwidth(cu.x),fwidth(cu.y)); float r1=h21(id+sK.y*7.3), r2=h21(id.yx*1.7+sK.y*3.1+9.); float bl=h21(vec2(floor(id.y/3.),sK.y)); float on=step(ly>4.5?.74:.66,r1*.7+bl*.42); on=mix(on,.26,smoothstep(.35,1.1,w)); float mk=tx.a;
  float r3=h21(vec2(sK.y,3.)); vec3 wc=r2<.62?(r3<.6?vec3(1.,.6,.28):vec3(.62,.84,1.)):r2<.88?vec3(1.,.82,.56):r2<.97?vec3(.5,.8,1.):vec3(1.,.28,.16); vec2 f=fract(cu); float room=.55+.6*smoothstep(.2,.9,f.y)-.35*smoothstep(.3,.0,abs(f.x-.5-(.3*(r2-.5))));
  room=mix(room,.8,smoothstep(.1,.5,w)); vec3 R=reflect(Vw,sN); vec3 sk=mix(twInscatter(R,fogColor),tw[4].rgb,smoothstep(-.05,.6,R.y)); float F=.12+.88*pow(1.-abs(dot(Vw,sN)),4.); float gl=pow(max(dot(R,tw[0].xyz),0.),90.);
  tEm+=mk*(1.-nt*.55)*(sk*F*.9+tw[3].rgb*gl*2.2*(.6+.8*r2)); alb*=1.-mk*.6; tEm+=mk*on*wc*room*(1.9*nt+.05)*(.35+1.2*r1*r1); }
 // 街明かりの照り返し
 float gd=sG; vec3 gc=gd>=0.?vec3(1.,.52,.2):vec3(1.,.16,.07); tEm+=alb*gc*abs(gd)*nt*(1.1*exp(-max(sP.y,0.)*.06)+.16)*(.35+.65*up);
 // 昼の日陰でも壁の模様と輪郭が読めるだけの照り返し
 tEm+=(alb*.62+.012)*tw[4].rgb*(1.-nt)*(.5+.5*up);
}
else if(fl<1.5){ tEm+=base*sC.a*8.2*(.18+.82*nt); }
else if(fl<2.5){ float pl=1.; tEm+=base*sC.a*8.2*(.4+.6*nt)*pl; alb=base*.4; }
else if(fl<3.5){ tEm+=tx.rgb*tx.a*sC.a*8.2*(.3+.7*nt); alb=tx.rgb*.6+.02; }
else if(fl<4.5){ alb=vec3(0.); }
else if(fl<5.5){ tEm+=base*tx.a*sC.a*8.2*nt; alb=vec3(0.); tA=0.; }
else { float wr=smoothstep(.2,.55,mac+tx.a*.12); tA*=tx.a*wr; alb=base; }
diffuseColor.rgb=alb;`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=tEm;')
      .replace('#include <aomap_fragment>', ground ? `float al=tA; reflectedLight.directDiffuse*=al; reflectedLight.indirectDiffuse*=al;` : 'reflectedLight.indirectDiffuse*=tA;');
    // 街明かりの強さは法線の4成分目
    s.vertexShader = s.vertexShader.replace('attribute vec4 aC,aK; ', 'attribute vec4 aC,aK; attribute float aG;').replace('sN=normal;', 'sN=normal; sG=aG;');
    if (ground) s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'gl_FragColor=vec4(outgoingLight,al);').replace('#include <premultiplied_alpha_fragment>', '').replace('#include <fog_fragment>', '{ float L=length(vTw); float k=dot(twFog(vec3(1.),vTw,vec3(0.))-twFog(vec3(0.),vTw,vec3(0.)),vec3(.3333)); vec3 ins=twFog(vec3(0.),vTw,fogColor); gl_FragColor.rgb=gl_FragColor.rgb*k+ins*al; }');
  };
  m.customProgramCacheKey = () => 'twst' + (ground ? 'g' : '') + (hq ? 1 : 0); return m;
}
// 光点(窓明かり以外の灯り・航空障害灯・滑走路灯・車列)。加算の小さな光暈で、LOWでも光が滲んで見える
class Lamps {
  constructor() { this.p = []; this.c = []; this.v = []; }
  add(x, y, z, c, s = 3, blink = 0, ph = 0, mv) { const k = RGB(c); this.p.push(x, y, z); this.c.push(k[0], k[1], k[2], s); this.v.push(mv ? mv[0] : 0, mv ? mv[1] : 0, mv ? mv[2] : blink, ph); return this; }
  build(mat) { const g = new THREE.BufferGeometry(), F = (k, a, n) => g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); F('position', this.p, 3); F('aC', this.c, 4); F('aV', this.v, 4); g.computeBoundingSphere(); g.boundingSphere.radius += 60; const m = new THREE.Points(g, mat); m.renderOrder = 4; m.matrixAutoUpdate = false; return m; }
}
const lampMat = () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { tw: RC.u, k: { value: 500 } },
  vertexShader: TW_DECL + `attribute vec4 aC,aV; uniform float k; varying vec3 c;
  void main(){ vec3 p=position; float t=tw[0].w,b=1.,nt=tw[2].w; if(abs(aV.x)+abs(aV.y)>0.){ float f=fract(aV.w+t*aV.z); p.x+=aV.x*(f-.5); p.z+=aV.y*(f-.5); b=smoothstep(0.,.04,f)*smoothstep(1.,.96,f)*nt; } else if(aV.z>0.) b=.12+.88*smoothstep(.5,.95,sin((t*aV.z+aV.w)*6.283)*.5+.5);
  vec4 m=modelViewMatrix*vec4(p,1.); float d=max(-m.z,1.); m.xyz*=1.-min(2.5/d,.4); gl_Position=projectionMatrix*m; float s=aC.w*k/d; float q=max(s,2.2); b*=min(1.,(s*s)/(q*q)*3.); gl_PointSize=min(q,170.); b*=(.16+.84*nt)*exp(-d*(tw[2].x*.8+tw[7].z))*smoothstep(0.,6.,d); c=aC.rgb*b; if(b<.004) gl_Position=vec4(2.,2.,2.,1.); }`,
  fragmentShader: `varying vec3 c; void main(){ vec2 q=gl_PointCoord*2.-1.; float d=dot(q,q); if(d>1.) discard; float g=1.-d; g*=g; float s=g*g*.4+exp(-d*26.)*2.4; gl_FragColor=vec4(c*s+vec3(exp(-d*60.))*dot(c,vec3(.6)),1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
// サーチライト(加算の円錐)
const beamMat = () => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { tw: RC.u },
  vertexShader: TW_DECL + 'attribute vec4 aB; varying float v; varying vec3 n,e; void main(){ float a=tw[0].w*aB.w+aB.x*7.,t=.32+.2*sin(tw[0].w*aB.w*1.7+aB.x*3.); vec3 p=position; p.yz=vec2(p.y*cos(t)-p.z*sin(t),p.y*sin(t)+p.z*cos(t)); p.xz=vec2(p.x*cos(a)+p.z*sin(a),-p.x*sin(a)+p.z*cos(a)); vec3 q=normal; q.yz=vec2(q.y*cos(t)-q.z*sin(t),q.y*sin(t)+q.z*cos(t)); q.xz=vec2(q.x*cos(a)+q.z*sin(a),-q.x*sin(a)+q.z*cos(a)); v=uv.y; vec4 w=modelMatrix*vec4(p+aB.xyz*vec3(0.)+vec3(aB.y,0.,aB.z),1.); n=q; e=w.xyz-cameraPosition; gl_Position=projectionMatrix*viewMatrix*w; }',
  fragmentShader: TW_DECL + `varying float v; varying vec3 n,e; void main(){ float f=abs(dot(normalize(n),normalize(e))); float a=pow(f,2.2)*pow(1.-v,1.6)*.34*tw[2].w; gl_FragColor=vec4(vec3(.75,.88,1.)*a,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}` });
// ===== 空: 体積雲を小さなパノラマへ少しずつ焼き、本描画は数サンプルで済ませる =====
function noise3() {
  const n = 32, D = new Uint8Array(n * n * n * 4), r = rng(9), q = 5, P = new Float32Array(q * q * q * 3).map(() => r()), q2 = 10, P2 = new Float32Array(q2 * q2 * q2 * 3).map(() => r());
  const wor = (P, q, x, y, z) => { x *= q; y *= q; z *= q; const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); let m = 9; for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const o = (((Z + c + q) % q) * q * q + ((Y + b + q) % q) * q + (X + a + q) % q) * 3, dx = X + a + P[o] - x, dy = Y + b + P[o + 1] - y, dz = Z + c + P[o + 2] - z, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; } return 1 - Math.min(1, Math.sqrt(m)); };
  const L = p => { const a = new Float32Array(p * p * p).map(() => r()), g = (i, j, k) => a[((k % p) * p + j % p) * p + i % p]; return (x, y, z) => { x *= p; y *= p; z *= p; const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let f = x - i, e = y - j, h = z - k; f = f * f * (3 - 2 * f); e = e * e * (3 - 2 * e); h = h * h * (3 - 2 * h); return lerp(lerp(lerp(g(i, j, k), g(i + 1, j, k), f), lerp(g(i, j + 1, k), g(i + 1, j + 1, k), f), e), lerp(lerp(g(i, j, k + 1), g(i + 1, j, k + 1), f), lerp(g(i, j + 1, k + 1), g(i + 1, j + 1, k + 1), f), e), h); }; }, l4 = L(4), l8 = L(8), l16 = L(16);
  for (let k = 0, o = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o += 4) { const x = i / n, y = j / n, z = k / n, f = l4(x, y, z) * .5 + l8(x, y, z) * .3 + l16(x, y, z) * .2, w = wor(P, q, x, y, z), w2 = wor(P2, q2, x, y, z); D[o] = clamp(f * .55 + w * .55, 0, 1) * 255; D[o + 1] = clamp(w2 * .8 + l16(x, y, z) * .25, 0, 1) * 255; D[o + 2] = f * 255; D[o + 3] = 255; }
  const t = new THREE.Data3DTexture(D, n, n, n); t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
class Clouds {
  constructor() {
    const lo = G.q.name === 'LOW'; this.w = lo ? 1024 : 1536; this.h = lo ? 320 : 448; const mk = () => { const t = new THREE.WebGLRenderTarget(this.w, this.h, { depthBuffer: false }); t.texture.wrapS = THREE.RepeatWrapping; return t; }; this.a = mk(); this.b = mk(); this.n3 = noise3(); this.row = -1; this.mix = 1; this.sd = new THREE.Vector3(9, 9, 9); this.wt = 0;
    this.mat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, fog: false, toneMapped: false, defines: { N: lo ? 30 : 44 }, uniforms: { n3: { value: this.n3 }, sd: { value: new THREE.Vector3() }, cov: { value: .5 }, wt: { value: 0 } }, vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: `precision highp sampler3D; varying vec2 v; uniform sampler3D n3; uniform vec3 sd; uniform float cov,wt; const float R=52000.;
float hh(vec3 p){ return (length(p+vec3(0.,R,0.))-R-1000.)/2300.; }
float den(vec3 p,float h){ vec3 q=p*(1./9200.); q.xz+=wt; float cv=texture(n3,vec3(p.xz*(1./38000.)+wt*.6,.35)).b; float a=texture(n3,q).r, b=texture(n3,q*2.7).g, c=texture(n3,q*7.1).g; float s=smoothstep(0.,.1,h)*(1.-smoothstep(.25+cv*.35,1.,h)); float d=a*s+(cv-.5)*1.1-cov*.84-(1.-b)*.15-(1.-c)*.07; return clamp(d*5.,0.,1.); }
void main(){ float az=(v.x-.5)*6.2831853, el=v.y*v.y*1.5707963; vec3 d=vec3(sin(az)*cos(el),sin(el),cos(az)*cos(el)); float b=R*d.y; float t0=-b+sqrt(b*b+2.*R*1000.+1e6), t1=-b+sqrt(b*b+2.*R*3300.+1.089e7); t1=min(t1,t0+15000.); float st=(t1-t0)/float(N); float T=1.,S=0.,A=0.; float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))); float t=t0+st*j; float mu=dot(d,sd); float ph=.42+.7*pow(max(mu,0.),5.)+1.7*pow(max(mu,0.),40.);
 for(int i=0;i<N;i++){ vec3 p=d*t; float h=hh(p), q=den(p,h); if(q>.003){ float o=0.,l=110.; vec3 pp=p; for(int k=0;k<5;k++){ pp+=sd*l; float H=hh(pp); if(H>1.)break; o+=den(pp,H)*l; l*=1.65; } float L=exp(-o*.0016)*.68+exp(-o*.00035)*.32; L*=1.-.4*exp(-q*3.4); float e=exp(-q*st*.0052); S+=T*(1.-e)*L; A+=T*(1.-e)*(.35+.65*clamp(h,0.,1.)); T*=e; if(T<.02)break; } t+=st; }
 float fd=exp(-t0*.000045); gl_FragColor=vec4(sqrt(clamp(S*ph*.42,0.,1.)),A,0.,(1.-T)*fd*smoothstep(.0,.05,v.y)); }` });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2)); this.sc = new THREE.Scene(); const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; this.sc.add(m); this.cam = new THREE.Camera();
  }
  _rows(n) { const r = G.renderer, t = this.b, y = this.row, o = r.getRenderTarget(), ac = r.autoClear; t.scissorTest = true; t.scissor.set(0, y, this.w, Math.min(n, this.h - y)); r.autoClear = false; r.setRenderTarget(t); r.render(this.sc, this.cam); r.setRenderTarget(o); r.autoClear = ac; this.row += n; if (this.row >= this.h) { this.row = -1; const q = this.a; this.a = this.b; this.b = q; this.mix = this.first ? 0 : 1; this.first = true; } }
  update(sd, cov, now) {
    if (!G.renderer) return; const U = this.mat.uniforms, start = () => { this.sd.copy(sd); U.sd.value.copy(sd); U.cov.value = this.cov = cov; this.wt += .004; U.wt.value = this.wt; this.row = 0; this.t = now; };
    if (this.row < 0 && this.mix >= 1 && (this.sd.dot(sd) < .9995 || Math.abs(this.cov - cov) > .03)) { const jump = this.sd.dot(sd) < .9 || (this.nb = (this.nb || 0) + 1) < 3; start(); if (jump) { this._rows(this.h); this.mix = 1; if (this.nb < 2) this.sd.set(9, 9, 9); return; } }
    if (this.row >= 0) this._rows(8); else if (this.mix < 1) this.mix = Math.min(1, this.mix + .02);
  }
  dispose() { this.a.dispose(); this.b.dispose(); this.n3.dispose(); this.mat.dispose(); }
}
const skyMat = () => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { tw: RC.u, top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, sunc: { value: new THREE.Color() }, amb: { value: new THREE.Color() }, ca: { value: null }, cb: { value: null }, cm: { value: 1 }, nz: { value: null }, ga: { value: new THREE.Color() }, gb: { value: new THREE.Color() }, gc: { value: new THREE.Color() }, gp: { value: new THREE.Vector4() }, gq: { value: new THREE.Vector4() } },
  vertexShader: 'varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*mat4(mat3(modelViewMatrix))*vec4(position,1.);gl_Position=p.xyww;}',
  fragmentShader: TW_FOG + `uniform vec3 top,mid,hor,sunc,amb; uniform sampler2D ca,cb,nz; uniform float cm; uniform vec3 ga,gb,gc; uniform vec4 gp,gq; varying vec3 d;
const vec3 PD=vec3(.4588,.3440,.8192), PX=vec3(.8725,0.,-.4887), PY=vec3(-.1681,.9390,-.3001);
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
void main(){ vec3 n=normalize(d); float y=max(n.y,0.), nt=tw[2].w; vec3 S=tw[0].xyz;
 vec3 c=mix(hor,mid,1.-exp(-y*7.)); c=mix(c,top,smoothstep(.08,.8,y)); c=twInscatter(n,c); float s=max(dot(n,S),0.);
 // 星と銀河
 float st=max(nt,gp.w); if(st>.05&&y>.01){ vec3 q=n*95., g=floor(q); float k=h3(g); if(k>.955){ vec3 o=vec3(h3(g+7.),h3(g+13.),h3(g+29.))*.6+.2; float r=length(q-g-o); float b=pow((k-.955)/.045,5.)*2.6+.16; c+=mix(vec3(1.,.8,.6),vec3(.65,.8,1.),h3(g+3.))*b*smoothstep(.13+.05*b,.0,r)*st*smoothstep(0.,.25,y)*(.8+.2*sin(tw[0].w*3.+k*900.)); }
  float mw=exp(-pow(dot(n,normalize(vec3(.62,-.35,.5))),2.)*16.); vec4 m=texture2D(nz,n.xz*.6+n.y*.3), m2=texture2D(nz,n.xz*2.1-n.y); c+=mw*st*smoothstep(0.,.4,y)*(vec3(.075,.085,.15)*(.25+m.r*1.3)+vec3(.12,.05,.09)*pow(m2.r,2.)*m.r)*(.45+.55*smoothstep(.8,.2,m.a*.75+m2.a*.25)); }
 // 巨大惑星と環
 { float a=dot(n,PD); if(a>.8){ float RS=gp.x; vec2 q=vec2(dot(n,PX),dot(n,PY))/RS; float r2=dot(q,q); vec3 L=vec3(dot(S,PX),dot(S,PY),-dot(S,PD)); float vis=mix(.62,1.,nt)*smoothstep(-.02,.1,n.y)*min(gp.z,1.);    vec2 e=vec2(q.x*.94+q.y*.342,(-q.x*.342+q.y*.94)); vec2 re=vec2(e.x,e.y/.2); float rr=length(re); vec3 pc=vec3(0.); float al=0.;
   if(r2<1.){ float z=sqrt(1.-r2); vec3 N=vec3(q,z); float lt=e.y+.05*sin(e.x*3.); float bn=texture2D(nz,vec2(.13+e.x*.02,lt*.55)).r*.6+texture2D(nz,vec2(e.x*.12+z*.1,lt*2.1)).a*.4; vec3 b=mix(ga,gb,smoothstep(.25,.72,bn)); b=mix(b,gc,smoothstep(.6,.75,texture2D(nz,vec2(e.x*.2+z*.15,lt*.9)).a)*.6); if(gq.w>.5){ vec2 tq=q*(.2+.1*(1.-z)); float ld=texture2D(nz,tq*.9+.21).r*.7+texture2D(nz,tq*2.6).a*.3; float cw=texture2D(nz,tq*vec2(1.3,2.2)+.6+tw[0].w*.0001).r*.65+texture2D(nz,tq*5.).g*.35; b=mix(ga,mix(gb,gc,smoothstep(.56,.72,ld)),smoothstep(.49,.53,ld)); b=mix(b,vec3(.95),smoothstep(.93,1.,abs(e.y)+(ld-.5)*.12)); b=mix(b,vec3(.92,.95,1.),smoothstep(.5,.72,cw)*.85); } float l=dot(N,L); float sh=smoothstep(-.12,.45,l); float rs2=length(vec2(e.x-L.x*.3,(e.y+L.y*.6)/.2)); sh*=1.-.45*smoothstep(1.3,1.45,rs2)*smoothstep(2.1,1.9,rs2)*step(0.,e.y); pc=b*sh*1.05+vec3(.25,.45,.8)*pow(1.-z,3.)*(.15+sh)*.9; al=smoothstep(1.,.965,r2); }
   else pc=vec3(0.);
   float rg=gp.y*smoothstep(1.32,1.38,rr)*smoothstep(2.25,2.15,rr); if(rg>0.&&(r2>1.||e.y<0.)){ float bd=texture2D(nz,vec2(rr*.9,.4)).a; bd=smoothstep(.25,.6,bd)*(1.-.85*smoothstep(.02,.0,abs(rr-1.86)-.02)); vec3 rc=mix(vec3(.72,.58,.46),vec3(.95,.9,.82),bd)*(.35+.65*smoothstep(-.3,.5,L.z+.6)); float ra=rg*(.25+.65*bd); pc=mix(pc,rc*.85,ra); al=max(al*(1.-ra)+ra,ra); }
   vec3 sky=c; float day=(1.-nt)*(1.-gp.w); c=mix(sky,sky*mix(.12,.86,day)+pc*mix(.8,1.05,day)*mix(vec3(1.),sunc,.35*day),al*vis); c+=vec3(.3,.45,.8)*exp(-max(sqrt(r2)-1.,0.)*9.)*(1.-al)*.09*vis*max(L.x+.6,0.); } }
 // 小さな月
 { const vec3 MD=vec3(-.548,.536,.642); float a=dot(n,MD); if(a>.9992&&gq.z>.5){ vec3 q=(n-MD*a)/.036; float r2=dot(q,q); vec3 N=normalize(q-MD*sqrt(max(1.-r2,0.))); float l=smoothstep(-.05,.5,dot(N,S)); float m=texture2D(nz,q.xy*.12+q.z*.1).a; c=mix(c,c*.7+vec3(.75,.78,.85)*(.55+.5*m)*l*.7,smoothstep(1.,.9,r2)); } }
 // オーロラ
 if(gq.y>0.&&nt>.05&&n.y>.04){ vec2 p=n.xz/(n.y+.3); float w=texture2D(nz,p*.07+tw[0].w*.0012).r; float a1=fract(p.x*.32+p.y*.12+w*1.5)-.5, a2=fract(p.x*.21-p.y*.17+w*1.9+.4)-.5; float b=exp(-a1*a1*70.)+.6*exp(-a2*a2*90.); float ry=.45+1.1*texture2D(nz,vec2(p.x*.9+w*.6,p.y*.05+tw[0].w*.003)).g; c+=mix(vec3(.05,.75,.42),vec3(.42,.16,.85),smoothstep(.25,.85,n.y+a1*.6))*b*ry*gq.y*nt*.62*smoothstep(.04,.28,n.y); }
 // 太陽
 float sd=smoothstep(.99955,.99985,s); c+=sunc*(sd*mix(26.,3.,nt)+pow(s,1400.)*mix(3.,.9,nt)+pow(s,180.)*mix(.45,.25,nt));
 // 雲
 if(n.y>0.){ vec2 u=vec2(atan(n.x,n.z)*.15915494+.5+tw[0].w*.00006,sqrt(asin(min(n.y,1.))*.63661977)); vec4 k=texture2D(ca,u); if(cm<1.) k=mix(texture2D(cb,u),k,cm); k*=gq.x; float su=k.r*k.r*2.38; float ci=smoothstep(.45,.95,texture2D(nz,vec2(n.x*.35+n.z*.1,n.z*1.1)/(n.y+.25)*.35+tw[0].w*.0004).r)*smoothstep(.12,.5,n.y)*.33*gq.x; c=mix(c,c*.6+sunc*(.32+.5*pow(s,6.))+amb*.3,ci*(1.-nt*.6));
  vec3 cl=sunc*su*mix(2.3,.5,nt)+(amb*.75+hor*.3)*k.g*mix(1.05,.8,nt); cl=mix(cl,hor*k.a,.35*exp(-n.y*9.)); c=c*(1.-k.a)+cl; }
 else c=mix(c,twInscatter(n,hor),smoothstep(0.,-.02,n.y));
 gl_FragColor=vec4(c,1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
 gl_FragColor.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/255.;
}` });
// 時刻ごとの色設計: 天頂/中間/地平/太陽/直射強度/空からの環境光/地面からの環境光/環境強度/影の色味/光の色味/彩度/コントラスト/雲量
const KEY = (t, top, mid, hor, sun, si, hs, hg, hi, lift, gain, sat, con, cov) => { const C = h => new THREE.Color(h); return { t, top: C(top), mid: C(mid), hor: C(hor), sun: C(sun), si, hs: C(hs), hg: C(hg), hi, lift, gain, sat, con, cov }; };
const NIGHT = ['#03060f', '#0a1730', '#1b2f4f', '#a3c0ff', 1.15, '#6d8ccc', '#2c3148', 1.5, [-.004, .006, .03], [.0, .03, .1], .1, .3, .56];
const KEYS = [KEY(0, ...NIGHT), KEY(.2, ...NIGHT), KEY(.235, '#0d1a44', '#4a4a80', '#c07a78', '#ff9a78', 1.0, '#8890c8', '#3a3040', 1.1, [.0, .004, .03], [.06, .0, -.02], .12, .3, .5), KEY(.275, '#254a92', '#7f97c4', '#ffc08c', '#ffae6a', 2.7, '#a4b2dc', '#5a4a40', 1.25, [.0, .006, .03], [.06, .01, -.05], .12, .3, .48),
  KEY(.36, '#16509e', '#4f92cf', '#b9d6e6', '#ffe9c8', 3.9, '#a9ccf2', '#6f6450', 1.35, [-.004, .006, .022], [.035, .012, -.03], .12, .34, .5), KEY(.62, '#124a9a', '#478bcb', '#b4d3e4', '#fff0d6', 4.0, '#a5caf2', '#6f6450', 1.35, [-.004, .006, .022], [.03, .012, -.03], .12, .34, .5),
  KEY(.7, '#1f468e', '#8e98bc', '#ffcf94', '#ffc684', 3.8, '#b0b0d4', '#7a6250', 2.0, [.0, .002, .03], [.05, .01, -.045], .07, .34, .46), KEY(.755, '#1d2a62', '#93688e', '#ffa562', '#ff9a55', 3.6, '#aaa2cc', '#8c7060', 3.3, [.004, .0, .034], [.05, .005, -.05], .02, .34, .44), KEY(.8, '#0c163c', '#45467a', '#8f6a80', '#e0a8a4', 1.0, '#7a7ec0', '#4a4058', 3.06, [.004, .0, .035], [.04, .0, .03], .12, .32, .5), KEY(.835, ...NIGHT), KEY(1, ...NIGHT)];
// 惑星の「昼・夕・夜」の色から、時刻ごとの色設計を組み立てる
function skyKeys(p) {
  const D = p.day, U = p.dusk, N = p.night, L = [-.002, .003, .014], A = [.02, .008, -.02], z = [0, 0, .02], k = (t, c, o = {}) => KEY(t, c[0], c[1], c[2], c[3], o.si ?? c[4], c[5], c[6], c[7], o.n ? [-.004, .004, .02] : L, o.n ? [0, .02, .06] : A, p.sat ?? .08, .32, p.cov); return [k(0, N, { n: 1 }), k(.2, N, { n: 1 }), k(.235, [N[0], U[1], U[2], U[3], 1, N[5], N[6], N[7]], { n: 1 }), k(.275, U), k(.36, D), k(.62, D), k(.7, [D[0], D[1], U[2], U[3], D[4], D[5], D[6], D[7]]), k(.755, U), k(.8, [N[0], U[1], U[2], U[3], 1, N[5], N[6], N[7]], { n: 1 }), k(.835, N, { n: 1 }), k(1, N, { n: 1 })];
}
// ===== 小物のジオメトリとマテリアル =====
const PT = ['pine', 'pineF', 'tree', 'treeF', 'rock', 'rockF', 'spire', 'crystal', 'cactus', 'dead', 'slab', 'block', 'palm'], PI_ = Object.fromEntries(PT.map((k, i) => [k, i]));
const PS = 7; // 1個あたり: lx,y,lz,scale,rot,type,color
function propGeos() {
  const o = {}, tr = [.13, .09, .06], r = rng(4);
  { const m = new MB(); m.tube(0, -1, 0, .5, 0, 6, 0, .3, 5, tr, tr); for (let i = 0; i < 6; i++) { const t = i / 6, y = 5.2 + t * 9.4, R = 4.1 * (1 - t) + .75; m.skirt(y + .8, R * .12, y - 2.5 - (1 - t) * .7, R, 7, [.025, .05, .03], [.085, .16, .07], false, .16); } o.pine = m.geo(); }
  { const m = new MB(); m.skirt(9.5, .2, 1.8, 3.5, 5, [.03, .06, .034], [.05, .1, .045], true, .1); m.skirt(15.2, .02, 6.8, 2.3, 5, [.045, .09, .04], [.055, .11, .05], true, .1); o.pineF = m.geo(); }
  { const m = new MB(); m.tube(0, -1, 0, .7, .2, 4.4, 0, .42, 6, tr, tr); for (const [a, b, c] of [[2.6, 8, .8], [-2.3, 7.6, 1.4], [.3, 8.6, -2.4]]) m.tube(.2, 4.2, 0, .34, a, b, c, .12, 4, tr, tr); for (let i = 0; i < 17; i++) { const a = i * 2.4, y = i / 16, R = 3.5 * Math.sin(.5 + y * 2.35), h = 5.6 + y * 6.2; m.card(Math.cos(a) * R, h, Math.sin(a) * R, 2.35 + r() * .7, a + 1.57 + (r() - .5), (r() - .5) * .9, 0, 8, 0, [.035, .06, .02], [.17, .24, .075]); } o.tree = m.geo(); }
  { const a = rockGeo(1, 4.3, 3.7, 4.3, .45, 5, .1), b = a.attributes.position; paint(a, (x, y) => { const k = clamp(.5 + y / 7, .15, 1); return [.03 + .1 * k, .055 + .145 * k, .018 + .045 * k]; }); a.translate(0, 8.4, 0); const n = a.attributes.position.count; a.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(.56), 2)); o.treeF = merge([a]); }
  const rk = (g, t = .9) => { const n = g.attributes.position.count; if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2)); return g; };
  o.rock = merge([rk(rockGeo(2, 3.4, 2.5, 2.9, .55, 1, .45)), rk(rockGeo(1, 1.6, 1.1, 1.5, .5, 2, .5).translate(3.6, -.2, 1.2))]); o.rockF = merge([rk(rockGeo(1, 3.4, 2.5, 2.9, .5, 1, .45))]);
  { const L = []; for (let i = 0; i < 7; i++) { const a = i * .9 + .2, R = i ? 1.9 + r() * .8 : 0, h = i ? 5 + r() * 7 : 15, g = new THREE.CylinderGeometry(.95, 1.25, h, 6, 1); paint(g, (x, y) => { const k = .45 + .55 * (y / h + .5); return [k, k, k]; }); g.rotateZ((r() - .5) * .16).translate(Math.cos(a) * R, h / 2 - 1.6, Math.sin(a) * R); L.push(g); } o.spire = merge(L); }
  { const L = []; for (let i = 0; i < 6; i++) { const a = i * 1.1, h = i ? 3.5 + r() * 5 : 12, w = i ? .7 + r() * .5 : 1.5, g = new THREE.CylinderGeometry(.02, w, h * .28, 6, 1).translate(0, h * .86, 0), b = new THREE.CylinderGeometry(w, w * .75, h * .72, 6, 1).translate(0, h * .36, 0), f = (x, y) => { const k = .3 + .9 * y / h; return [k, k, k]; }; for (const q of [g, b]) { paint(q, f); const e = q.toNonIndexed(); e.computeVertexNormals(); e.translate(0, -.8, 0).rotateZ(i ? .35 + r() * .35 : .06).rotateY(a); L.push(e); } } o.crystal = merge(L); }
  { const m = new MB(), g = [.1, .17, .06], h = [.17, .26, .1]; m.tube(0, -1, 0, .72, 0, 7, 0, .66, 8, g, h); m.tube(0, 7, 0, .66, 0, 7.6, 0, .1, 8, h, h); for (const [s, y, q] of [[1, 2.8, 5.8], [-1, 3.9, 6.4]]) { m.tube(0, y, 0, .4, s * 2, y + .5, 0, .46, 6, g, g); m.tube(s * 2, y + .2, 0, .46, s * 2.1, q, 0, .4, 6, g, h); m.tube(s * 2.1, q, 0, .4, s * 2.1, q + .4, 0, .06, 6, h, h); } o.cactus = m.geo(); }
  { const m = new MB(), b = [.16, .12, .08], c = [.045, .11, .03], d = [.13, .24, .06], X = [.0, .5, 1.3, 2.3], Y = [-1, 4, 8, 11.6]; for (let i = 0; i < 3; i++) m.tube(X[i], Y[i], 0, .5 - i * .08, X[i + 1], Y[i + 1], 0, .42 - i * .08, 5, b, b); for (let i = 0; i < 9; i++) { const a = i * .698 + r() * .3, C = Math.cos(a), S = Math.sin(a), l = 4.4 + r() * 1.3, x = 2.3, y = 11.5, u = 1.1 + r() * .9; m.tube(x, y, 0, .16, x + C * l * .5, y + u, S * l * .5, .62, 3, c, d); m.tube(x + C * l * .5, y + u, S * l * .5, .62, x + C * l, y - 1.2 + r() * 1.2, S * l, .05, 3, d, d); } o.palm = m.geo(); }
  { const m = new MB(), c = [.075, .06, .05]; const br = (x, y, z, a, e, L, w, d) => { const X = x + Math.cos(a) * Math.cos(e) * L, Y = y + Math.sin(e) * L, Z = z + Math.sin(a) * Math.cos(e) * L; m.tube(x, y, z, w, X, Y, Z, w * .55, 4, c, c); if (d) for (let i = 0; i < 2; i++) br(X, Y, Z, a + (i ? 1.2 : -1.1) + r() * .7, e * .62 + r() * .2, L * .68, w * .55, d - 1); }; br(0, -1, 0, 0, 1.5, 4.6, .55, 3); br(0, 2, 0, 2.6, .8, 3, .3, 1); o.dead = m.geo(); }
  { const L = [], q = (w, h, d, x, y, z, rx, rz) => { const g = new THREE.BoxGeometry(w, h, d, 1, 2, 1); paint(g, (X, Y) => { const k = .5 + .5 * (Y / h + .5); return [k, k, k]; }); g.rotateX(rx).rotateZ(rz).translate(x, y, z); L.push(g); }; q(5, 11, 1.2, 0, 3.8, 0, .08, .13); q(1.3, 7.5, 6, 4, 2.4, 1, -.1, -.06); q(6, 1, 4, 1, .5, 3.6, .2, .1); q(.35, 5, .35, -1.4, 10.4, .1, .1, .2); q(.35, 4, .35, .9, 10.3, .1, -.15, .05); q(2, 2.4, 1.6, -4, .8, 2, .5, .4); o.slab = merge(L); }
  { const b = new SB(1); b.box(0, 0, 26, 20, -4, 13, { l: LY.WINA, c: 0x8a8f96, par: 1, s: 9 }); b.box(16, 3, 9, 13, -4, 7.5, { l: LY.WINB, c: 0x767c84, par: .8, s: 9 }); b.box(-4, 2, 7, 5, 12, 15.5, { l: LY.VENT, c: 0x9aa0a6 }); b.cyl(7, -5, 2.1, 12, 16.5, { n: 7, c: 0xa39a8c, l: LY.PANEL }); b.box(-9, -6, .5, .5, 12, 23, { l: 0, c: 0x55595f }); o.block = glowAttr(b).geo2; }
  return o;
}
// SBの法線4成分目を独立属性へ
function glowAttr(b) { const g = b.geo(), n = b.p.length / 3, a = new Int8Array(n).fill(b.glow * 127), N = new Int8Array(n * 4); for (let i = 0; i < n * 4; i++) N[i] = i % 4 === 3 ? 0 : b.n[i]; g.setAttribute('normal', new THREE.BufferAttribute(N, 4, true)); g.setAttribute('aG', new THREE.BufferAttribute(a, 1, true)); return { geo2: g }; }
function propMat(world, kind) {
  const veg = kind === 'veg', m = new THREE.MeshLambertMaterial(veg ? { map: world.vt, alphaTest: .4, side: THREE.DoubleSide, vertexColors: true } : { vertexColors: true });
  m.onBeforeCompile = s => {
    s.uniforms.rn = { value: world.rn }; s.uniforms.propR = { value: G.q.prop * PR };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + TW_DECL + 'varying float vSn; varying vec3 vO,vOn; uniform float propR;')
      .replace('#include <color_vertex>', `vColor=vec4(color,1.); vSn=0.;\n#ifdef USE_INSTANCING_COLOR\n vec3 ic=instanceColor.rgb; vSn=step(1.5,ic.r); ic.r-=2.*vSn; ic.b-=2.*step(1.5,ic.b); vColor.rgb*=ic;\n#endif`)
      .replace('#include <begin_vertex>', `vec3 transformed=position; vOn=normal;\n#ifdef USE_INSTANCING\n vec4 tv=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.); float nf=1.;\n#ifdef USE_INSTANCING_COLOR\n { float Rm=propR*(instanceColor.b>1.5?.66:1.)-64.; nf=smoothstep(Rm,Rm*.72,length(tv.xyz)); }\n#endif\n${veg ? 'float ts=length(instanceMatrix[0].xyz); nf*=max(smoothstep(0.,2.5,abs(tv.x)-4.6*ts-1.5),smoothstep(0.,4.,-tv.z-15.-3.*ts));' : ''} transformed*=nf; vO=(instanceMatrix*vec4(position,1.)).xyz; vOn=mat3(instanceMatrix)*normal;\n#endif\n` + (veg ? 'float tt=tw[0].w; float hh=max(position.y,0.)*nf; vec2 ip=instanceMatrix[3].xz; transformed.xz+=tw[7].xy*(sin(tt*1.5+ip.x*.05+ip.y*.03)*.5+.5)*hh*hh*.0045+vec2(sin(tt*3.1+vO.y*.9+vO.x),cos(tt*2.7+vO.z))*.045*step(5.,hh);' : ''));
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D rn; varying float vSn; varying vec3 vO,vOn;');
    // カメラと自機の間に入った木は、木ごと縮めて消す(視界を塞がない)
    if (veg) s.fragmentShader = s.fragmentShader.replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\n').replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal; diffuseColor.rgb*=1.35; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.78,.86,.95)*(.55+.5*diffuseColor.g*8.),vSn*smoothstep(.05,.5,vOn.y)*.92*smoothstep(4.2,5.,vO.y-(vO.y-10.)));')
      .replace('#include <aomap_fragment>', '{ vec3 V=vTw/max(length(vTw),.001); float tr=max(dot(V,tw[0].xyz),0.); reflectedLight.directDiffuse+=diffuseColor.rgb*tw[3].rgb*tr*tr*tr*.28; }');
    else s.fragmentShader = s.fragmentShader.replace('#include <color_fragment>', `vec3 N0=normalize(vOn); vec3 w3=abs(N0); vec2 cu=w3.y>max(w3.x,w3.z)?vO.xz:w3.x>w3.z?vO.zy:vO.xy; vec4 rt=texture2D(rn,cu*(1./${kind === 'crys' ? '9.' : '13.'}));
${kind === 'crys' ? `vec3 V=vTw/max(length(vTw),.001); float fr=pow(1.-abs(dot(V,N0)),2.); vec3 cc=vColor.rgb; diffuseColor.rgb=cc*.35; vec3 cE=cc*(.16+1.15*fr+.35*rt.b*rt.b)*(.75+.9*tw[2].w)*(1.+.25*sin(tw[0].w*.8+vO.x*.2));` : `diffuseColor.rgb=vColor.rgb*(.35+1.05*rt.b); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.82,.89,.97),vSn*smoothstep(.35,.75,N0.y+(rt.b-.5)*.5));`}`)
      .replace('#include <normal_fragment_begin>', 'vec2 bp=(rt.rg*2.-1.)*.8; vec3 Nw=normalize(N0+(w3.y>max(w3.x,w3.z)?vec3(bp.x,0.,bp.y):w3.x>w3.z?vec3(0.,bp.y,bp.x):vec3(bp.x,bp.y,0.))); vec3 normal=normalize((viewMatrix*vec4(Nw,0.)).xyz); vec3 nonPerturbedNormal=normal;').replace('#include <emissivemap_fragment>', kind === 'crys' ? 'totalEmissiveRadiance+=cE;' : '');
  };
  m.customProgramCacheKey = () => 'twprop' + kind; return m;
}
// 草むら: 位置決め・風・地形追従をすべて頂点シェーダーで行う(CPUコストなし)
function grassMesh(world) {
  const lo = G.q.name === 'LOW', hi = G.q.name === 'HIGH', n = lo ? 1900 : hi ? 13000 : 6000, SZ = lo ? 78 : hi ? 170 : 124, g = new THREE.InstancedBufferGeometry(), P = [], U = [], ix = [], r = rng(8); for (let k = 0; k < 2; k++) { const a = k * 1.57, C = Math.cos(a), S = Math.sin(a), b = k * 4; for (const [i, j] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) { P.push(C * i, j, S * i); U.push(i * .5 + .5, j); } ix.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(P.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setIndex(ix); const O = new Float32Array(n * 4); for (let i = 0; i < n; i++) { O[i * 4] = r() * SZ; O[i * 4 + 1] = r() * SZ; O[i * 4 + 2] = r(); O[i * 4 + 3] = r(); } g.setAttribute('aO', new THREE.InstancedBufferAttribute(O, 4)); g.instanceCount = n;
  const m = new THREE.MeshLambertMaterial({ map: world.vt, alphaTest: .42, side: THREE.DoubleSide });
  m.onBeforeCompile = s => { s.uniforms.hmH = RC.hmH; s.uniforms.hmC = RC.hmC; s.uniforms.foc = world.foc;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n' + TW_DECL + TW_HM + 'attribute vec4 aO; uniform vec3 foc; varying vec3 gC; varying float gH;')
      .replace('#include <uv_vertex>', '').replace('#include <uv_pars_vertex>', 'varying vec2 vMapUv;')
      .replace('#include <begin_vertex>', `const float SZ=${SZ}.; vec2 gp=foc.xz+mod(aO.xy-foc.xz+SZ*.5,SZ)-SZ*.5; vec4 cm=texelFetch(hmC,ivec2(mod(floor(gp/16.+aO.zw-.5),64.)),0); float ed=1.-smoothstep(SZ*.32,SZ*.5,length(gp-foc.xz)); float dn=step(aO.w,cm.a*1.5-.12); float sc=(.40+.38*aO.z)*ed*dn; float a=aO.z*6.283+aO.w*40.; mat2 R=mat2(cos(a),sin(a),-sin(a),cos(a)); vec3 q=vec3(R*(position.xz*(.52+.34*aO.w)),0.); vec3 transformed=vec3(gp.x+q.x*sc,twH(gp)-.12,gp.y+q.y*sc); float hh=position.y; transformed.y+=hh*sc*(1.05+.85*aO.w)*(aO.w>.86?.62:1.); float ws=sin(tw[0].w*1.9+gp.x*.09+gp.y*.05)*.6+.5+sin(tw[0].w*4.3+gp.x*.5)*.18; transformed.xz+=tw[7].xy*ws*hh*sc*.62; if(sc<.05) transformed.y=-1e5; gC=cm.rgb; gH=hh; vMapUv=vec2(uv.x*.245+(aO.w>.86?.2525:.0025),uv.y*.49+.003);`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 gC; varying float gH;').replace('#include <map_fragment>', 'vec4 gt=texture2D(map,vMapUv); diffuseColor=vec4(gC*gt.rgb*(1.25+1.35*gH)*vec3(1.05,1.05,.88),gt.a);').replace('#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal); vec3 nonPerturbedNormal=normal;')
      .replace('#include <aomap_fragment>', '{ vec3 V=vTw/max(length(vTw),.001); float tr=max(dot(V,tw[0].xyz),0.); reflectedLight.directDiffuse+=diffuseColor.rgb*tw[3].rgb*tr*tr*tr*.35*gH; }'); };
  m.customProgramCacheKey = () => 'twgrass' + SZ; const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.receiveShadow = G.q.shadow > 0; o.renderOrder = .2; return o;
}
// 空気中の粒子: 雪・火の粉・砂塵・花粉・灰。カメラ周囲の箱の中を循環
function moteMesh(world) {
  const n = { LOW: 220, MEDIUM: 500, HIGH: 1100 }[G.q.name], g = new THREE.BufferGeometry(), a = new Float32Array(n * 3), b = new Float32Array(n), r = rng(6); for (let i = 0; i < n; i++) { a[i * 3] = r() * 80; a[i * 3 + 1] = r() * 50; a[i * 3 + 2] = r() * 80; b[i] = r(); } g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('aR', new THREE.BufferAttribute(b, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { tw: RC.u, k: world.lampK, mc: world.moteC, mv: world.moteV, off: world.moteO }, vertexShader: TW_DECL + 'attribute float aR; uniform float k; uniform vec4 mv; uniform vec3 off; varying float a; void main(){ vec3 B=vec3(80.,50.,80.); float t=tw[0].w; vec3 p=position+off*(.75+.5*aR)+vec3(sin(t*.7+aR*40.),sin(t*.9+aR*70.),cos(t*.6+aR*50.))*1.4; p=mod(p-cameraPosition,B)-B*.5; float d=length(p); vec4 m=viewMatrix*vec4(p+cameraPosition,1.); gl_Position=projectionMatrix*m; float s=mv.w*(.6+.8*aR)*k/max(-m.z,1.); gl_PointSize=clamp(s,1.4,26.); a=(1.-smoothstep(22.,40.,d))*smoothstep(1.5,5.,d)*min(1.,s*.7); }', fragmentShader: 'uniform vec4 mc; varying float a; void main(){ vec2 q=gl_PointCoord*2.-1.; float d=1.-dot(q,q); if(d<0.)discard; float k=a*d*abs(mc.a); gl_FragColor=vec4(mc.rgb*k,mc.a>0.?k:0.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
  const o = new THREE.Points(g, m); o.frustumCulled = false; o.renderOrder = 7; return o;
}
//           粒子色(rgb) 不透明(+)/発光(-)   速度xyz   大きさ
const MOTE = { plain: [[.9, .85, .6], .35, [1.2, .15, .6], .05], forest: [[.8, .9, .5], .4, [.6, -.25, .3], .055], desert: [[.75, .55, .35], .4, [11, .3, 5], .06], snow: [[.95, .98, 1], .95, [3, -3.4, 1.6], .055], volcano: [[3.2, .8, .12], -1, [1.6, 2.2, 1], .07], crater: [[.6, .45, 1.2], -.6, [.2, .5, .2], .05], canyon: [[.8, .55, .35], .3, [4, .4, 2], .05], city: [[.6, .62, .66], .25, [1, -.6, .5], .045], waste: [[.55, .5, .46], .7, [2.4, -1, 1.2], .08] };
for (const k of LK) MOTE[k] = LANDS[k][5];
const MOL = BK.map(k => MOTE[k]);
// ===== 施設の設計。col=コライダー追加, sec(x,z)=描画の分割単位(SB) =====
const HOMEC = { hull: 0xb9c3cc, dark: 0x3b444e, blue: 0x2b5fa8, conc: 0x8d9398, trim: 0xe8a820 };
function perim(S, x, z, w, d, h, th, c, o = {}) { S.box(x, z, w, d, -4, h, { l: LY.PANEL, c, tc: o.tc, t: w > d ? [1, .55] : [.55, 1], s: 14 }); }
function floodPole(S, L, Gd, x, z, h, c, pr = 26, row) { S.box(x, z, .7, .7, -1, h, { l: 0, c: 0x4a5058, t: [.6, .6] }); S.box(x, z, 4.4, .8, h - .4, h + .9, { l: 0, c: 0x30353b }); S.box(x, z, 3.9, .95, h - .2, h + .5, { c, em: 5, l: 0, flag: 2 }); L.add(x, h, z, c, 5.5); Gd.pool(x, z, pr, c, .24); }
function container(S, x, z, r, c, y = 0) { const w = r ? 12 : 3, d = r ? 3 : 12; S.box(x, z, w, d, y - (y ? 0 : 1), y + 3.1, { l: LY.CORR, c, s: 7 }); }
function radar(S, x, y, z, r, c, yaw) { S.cyl(x, z, r * .16, y, y + r * .9, { c: 0x5a626a, n: 8, l: LY.PANEL }); const C = Math.cos(yaw), Sx = Math.sin(yaw), Y = y + r * 1.25, n = 14, K = RGB(c), D = RGB(0x33383e); const P = (R, i, o) => { const a = i / n * TAU, u = Math.cos(a) * R, v = Math.sin(a) * R; const f = o, vy = v * .8 + f * .6, vf = -v * .6 + f * .8; return [x + C * u + Sx * vf, Y + vy, z - Sx * u + C * vf]; }; for (let i = 0; i < n; i++) { S.quad(P(r * .5, i, -r * .28), P(r, i, 0), P(r, i + 1, 0), P(r * .5, i + 1, -r * .28), [0, 0, .5, 0, .5, .3, 0, .3], K, LY.PANEL); S.quad(P(0, i, -r * .36), P(r * .5, i, -r * .28), P(r * .5, i + 1, -r * .28), P(0, i + 1, -r * .36), [0, 0, .4, 0, .4, .2, 0, .2], K, LY.PANEL); S.quad(P(r * .5, i + 1, -r * .34), P(r, i + 1, -.1), P(r, i, -.1), P(r * .5, i, -r * .34), [0, 0, .5, 0, .5, .3, 0, .3], D, LY.PANEL); S.quad(P(0, i + 1, -r * .42), P(r * .5, i + 1, -r * .34), P(r * .5, i, -r * .34), P(0, i, -r * .42), [0, 0, .5, 0, .5, .3, 0, .3], D, LY.PANEL); } for (let i = 0; i < 3; i++) S.strut(P(r * .7, i * n / 3 + 1, -r * .12), P(0, 0, r * .55), r * .035, 0x9aa0a6); }
function jet(S, x, z, yaw, c, k = 1) { const C = Math.cos(yaw), N = Math.sin(yaw), P = (a, b, y) => [x + (C * a + N * b) * k, y * k, z + (-N * a + C * b) * k], K = RGB(c), D = RGB(0x2c3138), G2 = RGB(0x163040); const q = (a, b, e, f, c2 = K, l = LY.PANEL) => S.quad(a, b, e, f, [0, 0, .6, 0, .6, .5, 0, .5], c2, l); for (const s of [1, -1]) { const o = (a, b, e, f, c2, l) => s > 0 ? q(a, b, e, f, c2, l) : q(b, a, f, e, c2, l); o(P(0, 9, 2.2), P(s * 1.3, 2, 2), P(s * 1.3, 2, 2), P(0, 2, 3.5)); o(P(s * 1.3, 2, 2), P(s * 1.7, -7, 2), P(0, -7, 3.3), P(0, 2, 3.5)); o(P(s * 1.4, 2.5, 2.1), P(s * 7.2, -4.6, 1.9), P(s * 7.2, -6.2, 1.9), P(s * 1.6, -6, 2.2)); o(P(s * 1.4, -5.5, 2.4), P(s * 3.6, -8.8, 5.4), P(s * 3.6, -10, 5.4), P(s * 1.6, -8.4, 2.4)); o(P(s * 3.6, -8.8, 5.4), P(s * 1.4, -5.5, 2.4), P(s * 1.6, -8.4, 2.4), P(s * 3.6, -10, 5.4)); o(P(0, 9, 2.1), P(0, 9, 2.1), P(s * 1.7, -7, 1.1), P(s * 1.3, 2, 1.1), D); o(P(0, 5, 3), P(s * .7, 3, 3), P(s * .7, 1, 3.4), P(0, 2.4, 4.1), G2, LY.GLASS); } S.box(x, z, .5 * k, .5 * k, 0, 1.6 * k, { l: 0, c: 0x222222 }); }
const DESIGN = {
  home(p, r, S, Gd, L, B) {
    const { hull, dark, blue, conc, trim } = HOMEC;
    // 滑走路と誘導路
    Gd.flat(0, 0, 640, 610, .04, 0x6f757b, { l: LY.ROOF, s: 22, a: .92 }); Gd.flat(0, 8, 60, 440, .06, 0x34383d, { l: LY.PLAIN, s: 30 }); Gd.flat(0, 8, 46, 436, .08, 0x25282c, { l: LY.PLAIN, s: 40 }); B(0, 40, 46, .5, 420);
    for (const s of [-1, 1]) { Gd.flat(s * 20.6, 8, .9, 430, .1, 0xe6e2d2, {}); for (let i = 0; i < 6; i++) Gd.flat(s * (3 + i * 2.7), 205, 1.5, 26, .1, 0xe6e2d2, { flag: 6, l: 0 }); for (let i = 0; i < 15; i++) { L.add(s * 23, 1, -140 + i * 26, 0x7fe8ff, 2.2); S.box(s * 23, -140 + i * 26, .8, .8, 0, .9, { c: 0x7fe8ff, em: 5, l: 0, flag: 2 }); } Gd.flat(s * 74, 0, 90, 22, .07, 0x3a3f44, { l: 0, s: 30 }); Gd.flat(s * 74, 0, 90, .6, .1, 0xe0b030, {}); Gd.flat(s * 120, 0, 84, 50, .06, 0x5b6167, { l: LY.ROOF, s: 18 }); for (let i = -1; i < 2; i++) { Gd.flat(s * 120 + i * 24, 2, .5, 30, .1, 0xe0b030, {}); } }
    for (let i = 0; i < 11; i++) Gd.flat(0, -120 + i * 27, 1.1, 14, .1, 0xe6e2d2, { l: 0 }); Gd.flat(0, 176, 15, 18, .11, 0xe6e2d2, { l: LY.MARK, uv: [1 / 2, 1, 0, 1, 0, .5, .5, .5].map((v, i) => i % 2 ? v : v), flag: 6 }); for (const z of [150, -96]) for (const s of [-1, 1]) Gd.flat(s * 10, z, 3, 24, .1, 0xe6e2d2, {});
    for (let i = 0; i < 9; i++) L.add(0, 1.4, 226 + i * 15, 0xffffff, 2.4, 1.1, -i * .1);
    // 発進トンネル(射出口は +Z)
    B(-34, -205, 24, 44, 110); B(34, -205, 24, 44, 110); B(0, -205, 46, 14, 110, 30, true); B(0, -255, 46, 32, 10);
    for (const s of [-1, 1]) { S.box(s * 34, -205, 24, 110, -3, 34, { l: LY.PANEL, c: hull, s: 18, b: 2 }); S.box(s * 34.5, -205, 21, 106, 34, 44, { l: LY.GREEB, c: 0x9aa4ae, s: 20, t: [.72, .96], tl: LY.ROOF, tc: 0x8a9298 }); for (let i = 0; i < 4; i++) { S.box(s * 48.5, -248 + i * 29, 8, 7, -3, 31, { l: LY.PANEL, c: 0x97a2ad, t: [.25, .8], o: [-s * 3.2, 0] }); S.box(s * 46.4, -233.5 + i * 29, 1, 12, 5, 13, { l: LY.VENT, c: 0x7b858f, s: 8 }); } S.box(s * 46.3, -205, .7, 104, 18, 21, { c: blue, l: 0 }); S.box(s * 21.85, -205, .3, 108, 7, 7.8, { c: 0x66e4ff, em: 6, l: 0, flag: 2 }); S.box(s * 21.8, -205, .4, 108, 20, 21.2, { c: 0xfff0d8, em: 5, l: 0, flag: 2 }); S.box(s * 21.9, -205, .3, 108, 0, 3, { c: 0xffffff, l: LY.HAZ, s: 6 }); S.box(s * 3.2, -196, .7, 126, 0, .45, { c: 0x5fe0ff, em: 5, l: 0, flag: 2 }); }
    S.box(0, -205, 46, 110, 30, 44, { l: LY.PANEL, c: 0xaab4bd, s: 20, par: 1.2, tl: LY.ROOF, tc: 0x8f979d }); Gd.flat(0, -205, 44, 110, .07, 0x3b4148, { l: LY.PANEL, s: 18 });
    for (let i = 0; i < 6; i++) { S.box(0, -160 - i * 18, 43.4, 1.6, 27.6, 30, { l: 0, c: 0x4a525b }); S.box(0, -160 - i * 18, 26, .7, 27, 27.7, { l: 0, c: 0xfff2dc, em: 7, flag: 2 }); Gd.pool(0, -160 - i * 18, 24, 0xbfe8ff, .22); } S.box(0, -254, 44, 8, -2, 30, { l: LY.DOOR, c: 0x6d7782, s: 15 });
    for (const s of [-1, 1]) S.box(s * 23.4, -149.2, 3.4, 2.4, -2, 36, { l: LY.HAZ, c: 0xffffff, s: 7 }); S.box(0, -149.2, 50, 2.6, 30.6, 36, { l: LY.PANEL, c: dark, s: 14 }); S.sign(0, 33.3, -147.8, 21, 5, 0, 2, 3.6); S.box(0, -205, 9, 40, 44, 50, { l: LY.GREEB, c: 0x8d97a1, b: 1.5 }); for (const [x, z] of [[-12, -165], [12, -165], [-12, -240], [12, -240]]) { S.box(x, z, 6, 9, 43, 47, { l: LY.VENT, c: 0xa7b0b8, s: 9 }); } for (const s of [-1, 1]) { S.box(s * 40, -158, .5, .5, 44, 66, { l: 0, c: 0x666c72 }); L.add(s * 40, 66.5, -158, 0xff3828, 3.4, .6, s * .2); }
    // 格納庫(かまぼこ)と整備棟
    for (const s of [-1, 1]) {
      B(s * 120, -60, 70, 26, 60); B(s * 120, 40, 60, 18, 50); Gd.shade(s * 120, -60, 70, 60, 9); Gd.shade(s * 120, 40, 60, 50, 8);
      S.box(s * 120, -60, 70, 60, -2, 9, { l: LY.PANEL, c: 0xa5afb8, nocap: true, s: 14 }); S.vault(s * 120, -60, 70, 60, 9, 17.5, 12, { c: 0xc3ccd3, ec: 0x8f9aa4 }); for (let i = -1; i < 2; i++) S.box(s * 120 + i * 17, -29.6, 15.6, 1.2, 0, 17 - Math.abs(i) * 2, { l: LY.DOOR, c: i ? 0x7f8a95 : 0x8e99a4, fit: 1 }); S.box(s * 120, -29.3, 55, 1, 19, 20.6, { l: 0, c: trim }); S.sign(s * 120, 22.4, -29.2, 11, 2.8, 0, 2, 3); for (const e of [-1, 1]) { S.box(s * 120 + e * 27.5, -29, 1.2, 1.2, 0, 19, { l: LY.HAZ, c: 0xffffff, s: 6 }); L.add(s * 120 + e * 27, 18.5, -27.6, 0xffe2b0, 3.6); Gd.pool(s * 120 + e * 16, -18, 24, 0xffd8a0, .22); }
      for (let i = 0; i < 5; i++) S.box(s * 120, -85 + i * 12.5, 9, 3, 25.8, 28.4, { l: LY.VENT, c: 0x9da6ae, s: 8 });
      S.box(s * 120, 40, 60, 50, -2, 13, { l: LY.CORR, c: 0x7f93a6, s: 16, nocap: true }); for (let i = 0; i < 4; i++) { const z = 58.75 - i * 12.5, x0 = s * 120 - 30, x1 = s * 120 + 30, K = RGB(0x8d989f); S.quad([x0, 13, z + 6.25], [x1, 13, z + 6.25], [x1, 18.6, z + 6.25], [x0, 18.6, z + 6.25], [0, 0, 5, 0, 5, .5, 0, .5], RGB(0x9fb4c4), LY.WINB, 0, i); S.quad([x0, 18.6, z + 6.25], [x1, 18.6, z + 6.25], [x1, 13, z - 6.25], [x0, 13, z - 6.25], [0, 0, 4, 0, 4, 1, 0, 1], K, LY.CORR); S.quad([x1, 13, z + 6.25], [x1, 13, z - 6.25], [x1, 18.6, z + 6.25], [x1, 18.6, z + 6.25], [0, 0, 1, 0, 0, .5, 0, .5], K, LY.CORR); S.quad([x0, 13, z - 6.25], [x0, 13, z + 6.25], [x0, 18.6, z + 6.25], [x0, 18.6, z + 6.25], [0, 0, 1, 0, 1, .5, 1, .5], K, LY.CORR); } for (let i = -1; i < 2; i += 2) S.box(s * 120 + i * 14, 14.6, 18, 1, 0, 10, { l: LY.DOOR, c: 0x5f6b77, fit: 1 }); S.box(s * 120, 14.4, 58, .8, 11, 12, { l: 0, c: trim });
      // 燃料タンク群
      for (const z of [-20, 24]) { const x = s * 200; B(x, z, 25.5, 24, 25.5); Gd.shade(x, z, 26, 26, 8); S.cyl(x, z, 15, -2, 19, { n: 18, l: LY.PANEL, c: 0xd3d8dc, s: 15, nocap: true }); S.dome(x, z, 15, 19, 5, 18, 0xc4cacf); S.cyl(x, z, 15.25, 12.5, 15, { n: 18, l: 0, c: z < 0 ? blue : 0xc9552a, nocap: true }); S.cyl(x, z, 15.8, 18.4, 19.2, { n: 18, l: 0, c: 0x5d656d, nocap: true }); for (let i = 0; i < 9; i++) S.strut([x + Math.cos(-1.2 + i * .22) * 15.9, 1 + i * 2.1, z + Math.sin(-1.2 + i * .22) * 15.9], [x + Math.cos(-1 + i * .22) * 15.9, 3.1 + i * 2.1, z + Math.sin(-1 + i * .22) * 15.9], .7, 0x6b737b); L.add(x, 25, z, 0xff3828, 2.8, .5, z * .1); }
      for (const o of [-3, 0, 3]) S.strut([s * 186 + o * .2, 2.2 + o * .3, -34 + o], [s * 186 + o * .2, 2.2 + o * .3, 38 + o], .9, 0xb6bcc2, LY.PANEL); S.strut([s * 186, 2.2, 2], [s * 152, 2.2, 2], 1.2, 0xb6bcc2, LY.PANEL);
      // 兵舎
      B(s * 180, 120, 46, 14, 70); Gd.shade(s * 180, 120, 46, 70, 7); S.box(s * 180, 120, 46, 70, -2, 10.5, { l: LY.WINA, c: 0xb8c0c6, par: 1, b: 2, s: 14 }); S.box(s * 180, 120, 30, 50, 10, 14, { l: LY.WINB, c: 0x97a2ab, par: .8, s: 14 }); S.band(rect(s * 180, 120, 46.4, 70.4), 9.6, .8, blue, 0); S.box(s * 180 - 6, 106, 6, 8, 14, 17, { l: LY.VENT, c: 0xa0a8b0, s: 8 }); S.box(s * 180 + 7, 134, 5, 5, 14, 17.5, { l: LY.GREEB, c: 0xa0a8b0, s: 10 });
      // 外周壁
      B(s * 262, 0, 6, 12, 470); perim(S, s * 262, 0, 6, 470, 12, 0, 0x7d8892); B(s * 160, 262, 200, 12, 6); perim(S, s * 160, 262, 200, 6, 12, 0, 0x7d8892); for (let i = -4; i <= 4; i++) { S.box(s * 262, i * 52, 8, 5, -3, 13.5, { l: LY.PANEL, c: 0x66717c, t: [.7, .8] }); L.add(s * 262, 14, i * 52, 0x9fe4ff, 2.2); } for (let i = 0; i < 5; i++) { S.box(s * (76 + i * 42), 262, 5, 8, -3, 13.5, { l: LY.PANEL, c: 0x66717c, t: [.8, .7] }); }
      for (let i = 0; i < 4; i++) floodPole(S, L, Gd, s * 62, -110 + i * 74, 19, 0xffe6c0, 30);
      for (let i = 0; i < 7; i++) container(S, s * 232, -160 + i * 5.2, i % 3 === 0, [0x35618f, 0xa5532a, 0x6f7a52, 0x8d959c][(i * 3) % 4], i % 4 === 3 ? 3.1 : 0); jet(S, s * 96, 4, s > 0 ? 1.2 : -1.2, 0xc6ced6); jet(S, s * 122, 6, s > 0 ? 1.2 : -1.2, 0x8fa2b6); if (s > 0) jet(S, 148, 8, 1.2, 0xc6ced6);
    }
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const x = a * 260, z = b * 250; B(x, z, 16, 34, 16); S.box(x, z, 16, 16, -3, 25, { l: LY.PANEL, c: 0x8793 << 8 | 0x9d, t: [.62, .62], b: 2.5 }); S.box(x, z, 15, 15, 25, 27, { l: 0, c: dark, b: 3 }); S.box(x, z, 13, 13, 27, 31, { l: LY.GLASS, c: 0x9fc4d8, b: 3, s: 9 }); S.box(x, z, 17, 17, 31, 34, { l: LY.PANEL, c: hull, b: 4, t: [.7, .7] }); L.add(x, 36, z, 0xff3828, 3.4, .5, a * .2 + b * .1); L.add(x - a * 6, 26, z - b * 6, 0xfff0d0, 5); }
    // 管制塔
    B(75, 110, 14, 62, 14); B(75, 110, 26, 12, 26, 62); Gd.shade(75, 110, 34, 34, 8); S.box(75, 110, 34, 30, -2, 9, { l: LY.WINB, c: 0xb4bdc5, b: 4, par: 1 }); S.box(75, 110, 13, 13, 8, 58, { l: LY.PANEL, c: hull, b: 3.5, t: [.78, .78], s: 16 }); for (const s of [-1, 1]) S.box(75 + s * 5.6, 110, 1.4, 5, 8, 56, { l: 0, c: blue, t: [1, .8], o: [-s * 1.2, 0] }); S.box(75, 110, 14, 14, 55, 61, { l: LY.PANEL, c: dark, b: 4, t: [1.8, 1.8] }); S.box(75, 110, 25, 25, 61, 63, { l: 0, c: hull, b: 7 }); S.box(75, 110, 23, 23, 63, 69.5, { l: LY.GLASS, c: 0xa8d4ea, b: 6.6, t: [1.1, 1.1], s: 10 }); S.band(cham(75, 110, 23.4, 23.4, 6.7), 63.1, .5, 0x7fe8ff, 5); S.box(75, 110, 28, 28, 69.5, 72, { l: LY.PANEL, c: hull, b: 8, tl: LY.ROOF }); S.box(75, 110, 12, 12, 72, 75, { l: LY.GREEB, c: 0x8d97a1, b: 3 }); radar(S, 75, 74, 110, 6, 0xdfe5ea, .6); S.box(82, 104, .5, .5, 72, 92, { l: 0, c: 0xc8ccd0 }); L.add(82, 92.6, 104, 0xff3828, 4.4, .55); L.add(75, 66, 110, 0xbfeaff, 13);
    // ヘリパッドと大型レーダー
    B(-90, 130, 40, .9, 40); S.cyl(-90, 130, 24, -1, .7, { n: 24, l: 0, c: 0x767d84, tl: LY.PAD, tc: 0xffffff, ts: 48 }); { const o = S.u.length / 2; for (let i = o - 24; i < o; i++) { const q = i * 3; S.u[i * 2] = (S.p[q] + 90) / 48 + .5; S.u[i * 2 + 1] = (S.p[q + 2] - 130) / 48 + .5; } } for (let i = 0; i < 8; i++) L.add(-90 + Math.cos(i * .785) * 23, 1.2, 130 + Math.sin(i * .785) * 23, 0xffc040, 2, 1.2, i / 8);
    B(-75, 190, 14, 12, 14); S.box(-75, 190, 18, 18, -2, 9, { l: LY.PANEL, c: hull, b: 3, t: [.8, .8] }); radar(S, -75, 9, 190, 13, 0xdfe5ea, -.5); L.add(-75, 32, 190, 0xff3828, 3, .5); Gd.shade(-75, 190, 18, 18, 7);
    for (const s of [-1, 1]) L.add(s * 120, 27, -60, 0xff3828, 2.8, .5, s * .3);
  },
  ebase(p, r, S, Gd, L, B) {
    const R = p.r * .82, snow = p.id === 'b2', vi = { b1: [0x9a7752, 0x5b4636], b2: [0x7f8d9b, 0x434e5a], b3: [0x584a4a, 0x2d2628], b4: [0x94664a, 0x4d382f], b5: [0x66705a, 0x373d33] }[p.id] || [0x6a5a56, 0x3e3436], [c1, c2] = vi, red = 0xb8321f, gl = 0xff5030;
    Gd.flat(0, 0, R * 2.1, R * 2.1, .04, snow ? 0xb4bfca : 0x827b70, { l: LY.ROOF, s: 20, a: .92 }); if (G.q.name === 'LOW') for (const s of [-1, 1]) { Gd.flat(s * R * 1.15, 0, R * .2, 20, .07, 0x5c5852, { l: LY.PLAIN, s: 24 }); Gd.flat(0, s * R * 1.15, 20, R * .2, .07, 0x5c5852, { l: LY.PLAIN, s: 24 }); } /* LOWは床の重ね塗りを1枚減らす */ else for (const a of [0, 1]) Gd.flat(0, 0, a ? R * 2.5 : 20, a ? 20 : R * 2.5, .07, 0x5c5852, { l: LY.PLAIN, s: 24 }); Gd.flat(0, 0, 110, 110, .08, snow ? 0x8a96a2 : 0x68635c, { l: LY.PANEL, s: 26 });
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) {
        B(s * R, e * R * .58, 7, 17, R * .8); B(e * R * .58, s * R, R * .8, 17, 7); for (const [x, z, w, d] of [[s * R, e * R * .58, 9, R * .8], [e * R * .58, s * R, R * .8, 9]]) { Gd.shade(x, z, w, d, 9); S.box(x, z, w, d, -4, 15, { l: LY.PANEL, c: c1, t: w > d ? [1, .5] : [.5, 1], s: 15, tc: c2 }); S.box(x, z, w > d ? w : 6, w > d ? 6 : d, 15, 17, { l: LY.PANEL, c: c2, s: 12 }); const n = 5; S.box(x, z, w > d ? w : 9.3, w > d ? 9.3 : d, 11.4, 12.7, { l: LY.PANEL, c: red, t: [1, 1], s: 12 }); for (let i = 0; i < n - 1; i++) { const t = ((i + 1) / n - .5) * R * .8, X = w > d ? x + t : x, Z = w > d ? z : z + t, k = (i + (s > 0 ? 1 : 0) + (e > 0 ? 2 : 0)) % 4, L_ = R * .8 / n * [.42, .3, .5, .34][k], H = [7.5, 8.6, 5.6, 9.6][k], D_ = [10.6, 10.2, 11.4, 10][k]; S.box(X, Z, w > d ? L_ : D_, w > d ? D_ : L_, k === 3 ? 3 : -2, H, { l: [LY.GREEB, LY.DOOR, LY.CORR, LY.VENT][k], c: [0x9a8f84, 0x8d7d70, c1, 0x77706a][k], s: k === 1 ? 9 : 10, tl: LY.PANEL, tc: c2 }); if (k === 1) L.add(w > d ? X : X - s * 6.4, 9.6, w > d ? Z - s * 6.4 : Z, 0xffb070, 3.4); } for (let i = 0; i < n; i++) { const t = ((i + .5) / n - .5) * R * .8, X = w > d ? x + t : x, Z = w > d ? z : z + t; S.box(X, Z, w > d ? 5 : 12, w > d ? 12 : 5, -4, 18.5, { l: LY.PANEL, c: c2, t: w > d ? [.7, .5] : [.5, .7] }); S.box(X, Z, w > d ? 5.2 : 6.4, w > d ? 6.4 : 5.2, 16.6, 17.3, { l: 0, c: gl, em: 4.5, flag: 2 }); } }
        const x = s * R, z = e * R; B(x, z, 20, 41, 20); Gd.shade(x, z, 24, 24, 9); S.box(x, z, 26, 26, -4, 10, { l: LY.PANEL, c: c2, b: 5, t: [.8, .8], s: 16 }); S.box(x, z, 19, 19, 10, 32, { l: LY.PANEL, c: c1, b: 4.5, t: [.85, .85], s: 16 }); S.box(x, z, 17, 17, 32, 35, { l: 0, c: c2, b: 4, t: [1.45, 1.45] }); S.box(x, z, 22, 22, 35, 38.5, { l: LY.WINB, c: 0x6a5f5a, b: 5, s: 12 }); S.box(x, z, 24, 24, 38.5, 41, { l: LY.PANEL, c: red, b: 6, t: [.8, .8], tl: LY.ROOF, tc: c2 }); S.band(cham(x, z, 19, 19, 4.5), 20, .7, gl, 5, -.6); S.box(x, z, .6, .6, 41, 56, { l: 0, c: 0x55504c }); L.add(x, 56.5, z, 0xff3020, 4.4, .5, s * .1 + e * .2); L.add(x - s * 9, 34, z - e * 9, 0xffd0a0, 6); Gd.pool(x - s * 26, z - e * 26, 40, 0xff9a50, .32);
        p.turrets.push([s * R * .72, e * R * .72]); S.cyl(s * R * .72, e * R * .72, 7.5, -2, .8, { n: 10, l: LY.PANEL, c: c2, tl: LY.PANEL }); Gd.shade(s * R * .72, e * R * .72, 13, 13, 5);
        S.box(s * R, e * 12, 10, 4, -3, 23, { l: LY.PANEL, c: c2, t: [.7, 1] }); S.box(e * 12, s * R, 4, 10, -3, 23, { l: LY.PANEL, c: c2, t: [1, .7] }); L.add(s * R, 24, e * 12, gl, 4); L.add(e * 12, 24, s * R, gl, 4);
      }
      S.box(s * R, 0, 5, 28, 19, 23.5, { l: LY.HAZ, c: 0xffffff, s: 9 }); S.sign(s * (R - 2.8), 21.2, 0, 14, 3.5, s > 0 ? 3 : 1, 3, 3.5); S.box(0, s * R, 28, 5, 19, 23.5, { l: LY.HAZ, c: 0xffffff, s: 9 }); S.sign(0, 21.2, s * (R - 2.8), 14, 3.5, s > 0 ? 2 : 0, 3, 3.5);
      p.turrets.push([s * (R + 35), 0], [0, s * (R + 35)]); S.cyl(s * (R + 35), 0, 7.5, -2, .8, { n: 10, l: LY.PANEL, c: c2 }); S.cyl(0, s * (R + 35), 7.5, -2, .8, { n: 10, l: LY.PANEL, c: c2 });
    }
    for (const a of [0, 1]) for (const s of [-1, 1]) { const F = (u, v, w, d, c, o) => a ? Gd.flat(u, v, w, d, .11, c, o) : Gd.flat(v, u, d, w, .11, c, o); F(s * 9.2, 0, .5, R * 2.1, 0xb8a070, { a: .8 }); for (let q = 66; q < R * 1.15; q += 16) F(0, s * q, .6, 7, 0xd8c690, { a: .75 }); F(0, s * (R - 14), 17, 2.4, 0xffffff, { l: LY.HAZ, s: 5, a: .9 }); F(0, s * (R + 14), 17, 2.4, 0xffffff, { l: LY.HAZ, s: 5, a: .9 }); }
    for (const s of [-1, 1]) { Gd.flat(s * 54, 0, 2.2, 110, .12, 0xffffff, { l: LY.HAZ, s: 6, a: .85 }); Gd.flat(0, s * 54, 110, 2.2, .12, 0xffffff, { l: LY.HAZ, s: 6, a: .85 }); }
    // 中央司令塔
    B(0, 0, 54, 26, 54); B(0, 0, 34, 20, 34, 26); B(0, 0, 9, 34, 9, 46); Gd.shade(0, 0, 58, 58, 14); S.box(0, 0, 60, 60, -3, 9, { l: LY.PANEL, c: c2, b: 12, t: [.9, .9], s: 18 }); S.box(0, 0, 53, 53, 9, 26, { l: LY.GREEB, c: c1, b: 10, t: [.86, .86], s: 22, tl: LY.ROOF, tc: c2 }); S.band(cham(0, 0, 54, 54, 10.4), 9.2, .9, gl, 5.5); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, C = Math.cos(a), N = Math.sin(a); S.strut([C * 42, -2, N * 42], [C * 20, 34, N * 20], 7, c2, LY.PANEL); S.strut([C * 43.5, 1, N * 43.5], [C * 22.6, 34, N * 22.6], 1, gl, 0, 4); }
    S.box(0, 0, 36, 36, 26, 40, { l: LY.WINB, c: c1, b: 8, t: [.88, .88], s: 14 }); S.box(0, 0, 40, 40, 40, 46, { l: LY.PANEL, c: red, b: 9, t: [.6, .6], tl: LY.PANEL, tc: c2 }); S.box(0, 0, 10, 10, 46, 72, { l: LY.PANEL, c: c2, b: 2.5, t: [.5, .5] }); for (let i = 0; i < 3; i++) S.box(0, 0, 13 - i * 2, 13 - i * 2, 51 + i * 7, 52.4 + i * 7, { l: 0, c: gl, em: 5, b: 3, flag: 2 }); S.box(0, 0, .8, .8, 72, 92, { l: 0, c: 0x605a56 }); L.add(0, 92.5, 0, 0xff3020, 6, .45); L.add(0, 48, 0, gl, 20); radar(S, 14, 42, 10, 7, 0xb0a498, 2.4); for (let i = 0; i < 4; i++) S.sign([0, 24, 0, -24][i], 31.5, [24, 0, -24, 0][i] * .75, 1, 1, i, 3, 0);
    for (const [a, b] of [[-.5, -.5], [.5, -.5], [-.5, .5], [.5, .5], [0, -.62], [0, .62], [-.62, 0], [.62, 0]]) { const x = a * R, z = b * R; p.gens.push([x, z]); S.cyl(x, z, 14, -2, .5, { n: 16, l: LY.HAZ, c: 0xcccccc, tl: LY.PANEL, tc: 0x6d6863, s: 6 }); Gd.shade(x, z, 22, 22, 7); Gd.pool(x, z, 34, 0xff7038, .34); for (let i = 0; i < 3; i++) { const q = i * TAU / 3 + .5; S.strut([x + Math.cos(q) * 13, 1, z + Math.sin(q) * 13], [x + Math.cos(q) * 34, .8, z + Math.sin(q) * 34], 1.3, 0x77716b, LY.PANEL); } }
    for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + .45, d = R * .42; if (i % 2) { const x = Math.cos(a) * d * 1.25, z = Math.sin(a) * d * 1.25; B(x, z, 17, 20, 17); Gd.shade(x, z, 18, 18, 7); S.cyl(x, z, 10, -2, 16, { n: 14, l: LY.PANEL, c: 0xa09080, s: 14, nocap: true }); S.dome(x, z, 10, 16, 4, 14, 0x8c7e70); S.cyl(x, z, 10.3, 11, 13, { n: 14, l: 0, c: red, nocap: true }); S.strut([x, 17, z], [x * .5, 20, z * .5], 1.3, 0x7d746a, LY.PANEL); }
      else { const x = Math.cos(a) * d * 1.3, z = Math.sin(a) * d * 1.3, h = 12 + r() * 8; B(x, z, 24, h, 20); Gd.shade(x, z, 24, 20, 7); S.box(x, z, 24, 20, -2, h - 3, { l: i % 4 ? LY.CORR : LY.WINA, c: c1, s: i % 4 ? 12 : 14, b: 1.6, par: .8 }); S.box(x - 3, z, 12, 14, h - 4, h, { l: LY.GREEB, c: 0x8b8178, b: 1, s: 14 }); S.box(x, z + 10.3, 9, .7, 0, 7, { l: LY.DOOR, c: 0x6d635c, fit: 1 }); L.add(x, 9, z + 12, 0xffb070, 4); Gd.pool(x, z + 20, 20, 0xff9a50, .4); S.cyl(x + 8, z - 5, 1.5, h - 4, h + 8, { n: 7, l: LY.PANEL, c: 0x6a615a }); } }
    for (let i = 0; i < 16; i++) { const a = r() * TAU, d = R * (.25 + r() * .6), x = Math.cos(a) * d, z = Math.sin(a) * d; if (Math.abs(x) < 16 || Math.abs(z) < 16 || p.gens.some(g => Math.hypot(g[0] - x, g[1] - z) < 26) || d < 52) continue; container(S, x, z, i % 2, [0x8a3a24, 0x5d6650, 0x6d6a66, 0x40464e][i % 4]); if (i % 3 === 0) container(S, x, z, i % 2, 0x6d6a66, 3.1); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + .2, d = R * .78; floodPole(S, L, Gd, Math.cos(a) * d, Math.sin(a) * d, 17, 0xffa060, 30); }
  },
  city(p, r, sec, Gd, L, B) {
    const pal = [0x8f99a4, 0x6f7a87, 0x59636f, 0x9b9186, 0x4a5461, 0x7c6f68], neon = [0xff8a30, 0x3fd8ff, 0xff3a4a, 0xffc870, 0x8f7bff];
    // 街路
    for (let i = -11; i <= 10; i++) { const t = (i + .5) * 88, l = 2 * Math.sqrt(Math.max(0, 1000 * 1000 - t * t)); if (l < 200) continue; Gd.flat(t, 0, 24, l, .05, 0x8a8d90, { l: LY.ROAD, uv: [0, 0, 1, 0, 1, l / 24, 0, l / 24] }); Gd.flat(0, t, 24, l, .065, 0x8a8d90, { l: LY.ROAD, uv: [0, 0, 1, 0, 1, l / 24, 0, l / 24], r: Math.PI / 2 }); const n = G.q.name === 'LOW' ? 4 : 9; for (let k = 0; k < n; k++) { const s = r() < .5 ? 1 : -1, v = (14 + r() * 12) / l * s, c = s > 0 ? 0xffe8c8 : 0xff4020; L.add(t - s * 5, 1.6, 0, c, 2.6, 0, r(), [0.0001, l, v]); L.add(0, 1.6, t + s * 5, c, 2.6, 0, r(), [l, 0.0001, v]); } }
    for (let i = -11; i <= 11; i++) for (let j = -11; j <= 11; j++) {
      const x = i * 88, z = j * 88, d = Math.hypot(x, z); if (d > p.r * .92) continue; const S = sec(x, z), k = 1 - d / p.r;
      if (d < 960) { const X = x + 44, Z = z + 44; if (Math.hypot(X, Z) < 970) { L.add(X - 13, 9, Z - 13, 0xffb060, 5.5); Gd.pool(X, Z, 44, 0xffa860, .17); if (G.q.detail) { S.box(X - 13, Z - 13, .5, .5, 0, 9, { l: 0, c: 0x40454b, nocap: true }); } } }
      const plaza = i % 4 === 0 && j % 4 === 0;
      if (plaza && d > 200) { p.gens.push([x, z]); Gd.flat(x, z, 62, 62, .07, 0x6c7177, { l: LY.PANEL, s: 22 }); Gd.pool(x, z, 44, 0xff7038, .4); for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { S.box(x + a * 28, z + b * 28, 3, 3, -1, 13, { l: LY.PANEL, c: 0x4a4f57, t: [.5, .5] }); L.add(x + a * 28, 13.5, z + b * 28, 0xff5030, 4.5); } continue; }
      if (i % 4 === 0 && r() < .5) { if (d > 100 && r() < .5) p.turrets.push([x, z]); Gd.flat(x, z, 60, 60, .07, 0x63696f, { l: LY.ROOF, s: 18 }); for (let q = 0; q < 3; q++) container(S, x - 24 + q * 5, z + 22, 0, [0x35618f, 0xa5532a, 0x6f7a52][q]); continue; }
      if (r() < .1 || d < 130) { if (d > 130) { B(x, z, 40, 15, 30); S.box(x, z, 40, 30, -2, 11, { l: LY.CORR, c: 0x7a838c, s: 14, par: 1 }); for (let q = 0; q < 3; q++) { S.cyl(x - 12 + q * 12, z, 4.4, 10, 15, { n: 10, l: LY.PANEL, c: 0x9a958c }); } S.cyl(x + 15, z + 9, 2.2, 0, 44, { n: 8, l: LY.PANEL, c: 0x8a8078, t: [.6, .6] }); S.cyl(x + 15, z + 9, 1.7, 37, 40, { n: 8, l: 0, c: 0xb23020, nocap: true }); L.add(x + 15, 45, z + 9, 0xff3020, 3.6, .5, r()); Gd.shade(x, z, 40, 30, 8); } continue; }
      const h = 18 + r() * 34 + k * k * 130 * (.4 + r()), w = 34 + r() * 22, dd = 34 + r() * 22, c = pal[r() * 6 | 0], ty = r(), l = [LY.WINA, LY.WINB, LY.GLASS][r() * 3 | 0], nc = neon[r() * 5 | 0], ac = 0x9aa2a9;
      Gd.flat(x, z, w + 14, dd + 14, .08, 0x8d9195, { l: LY.PLAIN, s: 14 }); Gd.shade(x, z, w, dd, 9, .7);
      if (h > 90) {
        B(x, z, w, h * 1.3, dd); if (ty < .34) { S.box(x, z, w, dd, -2, h * .22, { l: LY.WINB, c, par: 1.2, b: 3 }); S.box(x, z, w * .84, dd * .84, h * .22, h, { l, c, par: 1.4, b: 5 }); S.box(x, z, w * .6, dd * .6, h, h * 1.22, { l: LY.WINB, c, b: 5 }); S.box(x, z, w * .42, dd * .42, h * 1.22, h * 1.32, { l: LY.GREEB, c: ac, b: 3 }); for (const [a, b] of [[-1, -1], [1, 1]]) S.box(x + a * w * .37, z + b * dd * .37, 1.1, 1.1, h * .22, h, { l: 0, c: nc, em: 3.6, flag: 2 }); S.band(cham(x, z, w * .6, dd * .6, 5), h * 1.2, 1.1, nc, 5); }
        else if (ty < .67) { const g = w * .5; for (const s of [-1, 1]) { S.box(x + s * g * .5, z, g * .86, dd * .9, -2, h * (s > 0 ? 1.28 : 1.02), { l, c, par: 1.2, b: 2 }); S.box(x + s * g * .5, z, g * .9, 2.4, -2, h * (s > 0 ? 1.3 : 1.04), { l: LY.PANEL, c: 0x3d454e }); } for (const t of [.4, .72]) { S.box(x, z, g * .5, dd * .4, h * t, h * t + 6, { l: LY.GLASS, c: 0xa0b4c0 }); S.band(rect(x, z, g * .4, dd * .42), h * t - .4, .6, nc, 5); } S.box(x + g * .5, z, .5, .5, h * 1.28, h * 1.28 + 16, { l: 0, c: 0x9a3030 }); }
        else { S.cyl(x, z, w * .5, -2, h * .14, { n: 12, l: LY.WINB, c, par: 1 }); S.cyl(x, z, w * .4, h * .14, h * 1.12, { n: 12, l, c, t: [.86, .86] }); S.cyl(x, z, w * .42, h * 1.12, h * 1.18, { n: 12, l: LY.PANEL, c: ac }); S.cyl(x, z, w * .26, h * 1.18, h * 1.3, { n: 10, l: LY.GREEB, c: ac, t: [.7, .7] }); S.band(ngon(x, z, w * .43, 12), h * 1.14, 1, nc, 5); for (let q = 0; q < 4; q++) { const a = q * 1.571 + .4; S.box(x + Math.cos(a) * w * .4, z + Math.sin(a) * w * .4, 2, 2, 0, h * 1.12, { l: LY.PANEL, c: 0x3d454e, o: [-Math.cos(a) * w * .055, -Math.sin(a) * w * .055] }); } }
        S.box(x, z, .8, .8, h * 1.25, h * 1.3 + 24, { l: 0, c: 0xb8bcc0 }); L.add(x, h * 1.3 + 25, z, 0xff3020, 5.5, .4 + r() * .3, r()); if (r() < .75) { const f = r() * 4 | 0, W2 = f % 2 ? dd : w, D2 = f % 2 ? w : dd, sh = 20; S.sign(x + [0, 1, 0, -1][f] * (D2 * .5 + 1.2), h * .16 + 9, z + [1, 0, -1, 0][f] * (D2 * .5 + 1.2), W2 * .74, W2 * .19, f, r() * 4 | 0, 4.5); }
      } else {
        B(x, z, w, h, dd); if (ty < .4) { S.box(x, z, w, dd, -2, h, { l, c, par: 1.2, b: 2.5 }); } else if (ty < .75) { S.box(x - w * .16, z, w * .68, dd, -2, h, { l, c, par: 1.1 }); S.box(x + w * .32, z + dd * .06, w * .36, dd * .8, -2, h * .62, { l: LY.WINB, c: 0x7c858e, par: 1 }); } else { S.box(x, z, w, dd, -2, h * .55, { l: LY.WINB, c, par: 1.1, b: 2 }); S.box(x, z - dd * .08, w * .66, dd * .62, h * .55, h, { l, c, par: 1.1, b: 2 }); }
        S.box(x - w * .2, z - dd * .16, 6, 5, h - 1.4, h + 2.4, { l: LY.VENT, c: ac, s: 7 }); if (G.q.detail) { S.box(x + w * .02, z + dd * .2, 5, 7, h - 1.4, h + 1.6, { l: LY.GREEB, c: ac, s: 9 }); S.cyl(x - w * .22, z + dd * .22, 2, h - 1.4, h + 3.6, { n: 7, l: LY.PANEL, c: 0xa2988c }); } if (r() < .3) { const f = r() * 4 | 0; S.sign(x + [0, 1, 0, -1][f] * (w * .5 + .9), h * .5, z + [1, 0, -1, 0][f] * (dd * .5 + .9), 22, 5.5, f, r() * 4 | 0, 4.5); } if (r() < .5) L.add(x - w * .2, h + 4, z, 0xff3020, 2.8, .5, r());
      }
    }
    // 中央塔
    { const S = sec(0, 0), n2 = 0xff4830; B(0, 0, 76, 210, 76); B(0, 0, 46, 60, 46, 210); Gd.flat(0, 0, 210, 210, .075, 0x5c6066, { l: LY.PANEL, s: 26 }); Gd.shade(0, 0, 92, 92, 18, .75); S.box(0, 0, 104, 104, -3, 16, { l: LY.PANEL, c: 0x4a4650, b: 22, t: [.88, .88], s: 20 }); S.box(0, 0, 78, 78, 16, 120, { l: LY.WINB, c: 0x5d5862, b: 17, t: [.9, .9] }); S.box(0, 0, 70, 70, 120, 205, { l: LY.GLASS, c: 0x6c6672, b: 16, t: [.86, .86] }); S.box(0, 0, 82, 82, 117, 123, { l: LY.GREEB, c: 0x7c7680, b: 18, s: 16 }); S.box(0, 0, 66, 66, 204, 214, { l: LY.PANEL, c: 0x3c3842, b: 14, t: [1.12, 1.12] }); S.box(0, 0, 46, 46, 214, 262, { l: LY.WINB, c: 0x6a3a3a, b: 10, t: [.6, .6] }); S.box(0, 0, 20, 20, 262, 286, { l: LY.PANEL, c: 0x3c3842, b: 5, t: [.3, .3] }); S.box(0, 0, 1.4, 1.4, 286, 330, { l: 0, c: 0xb0b4b8 }); for (const y of [17, 124, 215]) S.band(cham(0, 0, y > 200 ? 74 : y > 100 ? 71 : 80, y > 200 ? 74 : y > 100 ? 71 : 80, 16), y, 1.6, n2, 6); for (let i = 0; i < 4; i++) { const a = i * 1.5708 + .785, C = Math.cos(a), N = Math.sin(a); S.strut([C * 74, -4, N * 74], [C * 41, 118, N * 41], 9, 0x45414b, LY.PANEL); S.strut([C * 76, 0, N * 76], [C * 44, 118, N * 44], 1.2, n2, 0, 4.5); L.add(C * 34, 218, N * 34, 0xff3020, 6, .5, i * .25); S.sign([0, 40.5, 0, -40.5][i], 66, [40.5, 0, -40.5, 0][i], 44, 11, i, 0, 5); } L.add(0, 331, 0, 0xff3020, 9, .35); L.add(0, 214, 0, n2, 46); }
    p.gens.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  },
  hq(p, r, S, Gd, L, B) {
    const c = 0x3a3742, d = 0x55464e, k = 0x25232b, red = 0xc02838, gl = 0xff3a2c;
    Gd.flat(0, 0, 780, 780, .04, 0x4a474a, { l: LY.PANEL, s: 36, a: .95 }); for (const a of [0, 1]) Gd.flat(0, 0, a ? 860 : 34, a ? 34 : 860, .07, 0x2b2a2e, { l: LY.PLAIN, s: 30 }); for (const s of [-1, 1]) for (const a of [0, 1]) Gd.flat(a ? 0 : s * 15.5, a ? s * 15.5 : 0, a ? 860 : .9, a ? .9 : 860, .1, gl, { em: 2.2, flag: 2, l: 0 });
    let y = 0; const T = [[230, 24], [170, 54], [116, 100], [70, 170], [34, 250]]; for (const [s, h] of T) B(0, 0, s, h, s); B(0, 0, 14, 90, 14, 250); Gd.shade(0, 0, 236, 236, 26, .75);
    T.forEach(([s, h], i) => { const b = s * .2, hi = h - 4; S.box(0, 0, s * 1.04, s * 1.04, i ? y : -4, hi, { l: [LY.PANEL, LY.WINB, LY.GREEB, LY.WINB, LY.PANEL][i], c: i % 2 ? d : c, b, t: [.9, .9], s: i === 1 || i === 3 ? 14 : 24, tl: LY.PANEL, tc: k }); S.box(0, 0, s * .97, s * .97, hi, h, { l: LY.PANEL, c: k, b: b * .95, t: [1.03, 1.03], s: 18 }); S.band(cham(0, 0, s * .985, s * .985, b * .96), hi - 1.6, 1.5, gl, 6, .6); for (let j = 0; j < 4; j++) { const a = j * 1.5708, C = Math.cos(a), N = Math.sin(a), q = s * .5; S.box(C * q, N * q, C ** 2 > .5 ? 8 : s * .2, C ** 2 > .5 ? s * .2 : 8, i ? y : -4, h + 5, { l: LY.PANEL, c: k, t: [.75, .75], s: 16 }); S.box(C * (q + 4.05), N * (q + 4.05), C ** 2 > .5 ? .5 : s * .05, C ** 2 > .5 ? s * .05 : .5, y + 4, h - 3, { l: 0, c: gl, em: 5, flag: 2, t: [.8, .8] }); } y = h; });
    for (let i = 0; i < 4; i++) { const a = i * 1.5708 + .7854, C = Math.cos(a), N = Math.sin(a); S.strut([C * 176, -6, N * 176], [C * 74, 112, N * 74], 15, k, LY.PANEL); S.strut([C * 74, 112, N * 74], [C * 26, 236, N * 26], 9, k, LY.PANEL); S.strut([C * 181, 2, N * 181], [C * 79, 114, N * 79], 1.6, gl, 0, 4.5); L.add(C * 74, 118, N * 74, 0xff3020, 7, .4, i * .25); }
    S.box(0, 0, 40, 40, 248, 256, { l: LY.GREEB, c: 0x6a5a62, b: 9, s: 16 }); S.box(0, 0, 15, 15, 256, 326, { l: LY.PANEL, c: red, b: 4, t: [.3, .3], s: 16 }); for (let i = 0; i < 4; i++) { const a = i * 1.5708; S.strut([Math.cos(a) * 19, 252, Math.sin(a) * 19], [Math.cos(a) * 9, 300, Math.sin(a) * 9], 3, k, LY.PANEL); S.sign([0, 50, 0, -50][i], 125, [50, 0, -50, 0][i] * .74, 1, 1, i, 1, 0); } S.box(0, 0, 1.6, 1.6, 326, 356, { l: 0, c: 0x8a8088 }); L.add(0, 357, 0, 0xff3020, 12, .3); L.add(0, 262, 0, gl, 60);
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + Math.PI / 8, x = Math.cos(a) * 300, z = Math.sin(a) * 300, h = 90 + (i % 2) * 40; B(x, z, 26, h + 12, 26); Gd.shade(x, z, 30, 30, 12); S.box(x, z, 36, 36, -4, 14, { l: LY.PANEL, c: k, b: 8, t: [.8, .8] }); S.box(x, z, 25, 25, 14, h, { l: LY.PANEL, c: d, b: 7, t: [.6, .6], s: 20 }); S.band(cham(x, z, 25, 25, 7), 15, 1.2, gl, 5); S.box(x, z, 15, 15, h, h + 4, { l: LY.GREEB, c: 0x6a5a62, b: 4, t: [1.3, 1.3] }); S.cyl(x, z, 5, h + 4, h + 13, { n: 8, l: 0, c: gl, em: 4, flag: 2, t: [.5, .5] }); L.add(x, h + 9, z, gl, 16, 0); Gd.pool(x, z, 60, gl, .3); p.turrets.push([Math.cos(a) * 225, Math.sin(a) * 225]); S.cyl(Math.cos(a) * 225, Math.sin(a) * 225, 9, -2, .9, { n: 10, l: LY.PANEL, c: k }); }
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + .3, x = Math.cos(a) * 185, z = Math.sin(a) * 185; p.gens.push([x, z]); S.cyl(x, z, 18, -2, .5, { n: 18, l: LY.HAZ, c: 0xcccccc, tl: LY.PANEL, tc: k, s: 7 }); Gd.pool(x, z, 46, 0xc050ff, .4); }
    for (const s of [-1, 1]) for (const e of [-1, 1]) for (const [x, z, w, q] of [[s * 390, e * 220, 12, 300], [e * 220, s * 390, 300, 12]]) { B(x, z, w, 30, q); Gd.shade(x, z, w, q, 14); S.box(x, z, w * (w < 20 ? 1.4 : 1), q * (q < 20 ? 1.4 : 1), -4, 26, { l: LY.PANEL, c, s: 20, t: w < 20 ? [.6, 1] : [1, .6], tc: k }); S.box(x, z, w, q, 26, 30, { l: LY.PANEL, c: k, s: 14 }); for (let i = 0; i < 6; i++) { const t = ((i + .5) / 6 - .5) * 300, X = w < 20 ? x : x + t, Z = w < 20 ? z + t : z; S.box(X, Z, w < 20 ? 19 : 8, w < 20 ? 8 : 19, -4, 35, { l: LY.PANEL, c: k, t: w < 20 ? [.5, .7] : [.7, .5] }); S.box(X, Z, w < 20 ? 12.8 : 3, w < 20 ? 3 : 12.8, 10, 25, { l: 0, c: gl, em: 4, flag: 2 }); L.add(X, 36, Z, gl, 6); } }
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU + .1; floodPole(S, L, Gd, Math.cos(a) * 262, Math.sin(a) * 262, 22, 0xff6a50, 42); }
  }
};
// ===== World =====
const _hm = new Float32Array(3), _c1 = new THREE.Color(), _c2 = new THREE.Color(), lum = c => c.r * .3 + c.g * .59 + c.b * .11;
export class World {
  constructor() {
    const n = NC * NC; this.H = new Array(n); this.C = new Array(n); this.M = new Array(n); this.R = new Array(n); this.B = new Array(n); this.lru = [];
    this.FH = new Float32Array(NF * NF).fill(NaN); this.FA = new Uint8Array(NF * NF * 13);
    this.props = new Map(); this.chunks = new Map(); this.free = [[], [], []]; this.queue = []; this.pq = []; this.last = null; this.cols = new Map(); this.night = 0; this.o = new Float64Array(14); this.foc = { value: new THREE.Vector3() };
    this.pl = use(G.planet); this.wS = { value: new THREE.Color() }; this.wD = { value: new THREE.Color() }; this.group = new THREE.Group(); this.buildPOI();
  }
  get pois() { return this.pl.pois; }
  // 別の惑星へ降りる: 地形・施設・小物の控えを捨てて作り直す(材質や画質の設定はそのまま使う)
  land(id) {
    this.reset(); for (const o of this.poi) if (o.g) { o.g.removeFromParent(); o.g.traverse(m => m.geometry && m.geometry.dispose()); o.g = null; }
    const n = NC * NC; this.H = new Array(n); this.C = new Array(n); this.M = new Array(n); this.R = new Array(n); this.B = new Array(n); this.lru = []; this.FH.fill(NaN); this.props.clear(); this.pst = null; this.queue.length = 0; this.cols.clear(); this.hx.fill(1e9); this.hk = null; this.zoneName = ''; G.planet = id; this.pl = use(id); this.buildPOI(); this._look();
  }
  // 惑星ごとの空と水の色
  _look() { const p = this.pl, g = p.giant, U = this.skyM.uniforms, w = p.water || ['#0d2927', '#02080c']; G.grav = p.g; this.keys = p.sky ? skyKeys(p.sky) : KEYS; g.c.forEach((c, i) => U['g' + 'abc'[i]].value.set(c)); U.gp.value.set(...g.p); U.gq.value.set(...g.q); if (p.water) { this.wS.value.set(w[0]); this.wD.value.set(w[1]); } else { this.wS.value.setRGB(.05, .16, .15); this.wD.value.setRGB(.006, .03, .045); } }
  // その場所が水面か / 溶岩の強さ(0〜1)
  _q(x, z) { const i = Math.round((x + HALF) / CELL) & NG - 1, j = Math.round((z + HALF) / CELL) & NG - 1; this._cell(i, j); return [(j >> 5) * NC + (i >> 5), ((j & 31) * SEG + (i & 31)) * 4]; }
  wet(x, z) { const [k, q] = this._q(x, z); return this.R[k][q + 3] > 129 && this.M[k][q + 2] < 128; }
  lava(x, z) { const [k, q] = this._q(x, z); return this.M[k][q + 3] / 255; }
  // --- 高さと地表素材 --- 戻り値=衝突用の高さ(水中は水面から最大1.2m沈む)
  _calc(gx, gz) {
    const x = gx * CELL - HALF, z = gz * CELL - HALF, O = this.o; let h = rawH(x, z), lava = mLava, wl = mWet, pf = 0; const n = clamp(vn(x, z, 64, 81) * .35 + vn(x, z, 512, 82) * .4 + .5, 0, 1); let r = 0, g = 0, b = 0, R = 0, Gc = 0, Bc = 0, veg = 0, st = 0, sn = 0, sp = 0;
    for (let i = 0; i < AB.length; i++) { const j = AB[i], w = W[j]; if (w > .012) { const a = CL[j][0], e = CL[j][1], k = CL[j][2], m = ML[j]; r += lerp(a[0], e[0], n) * w; g += lerp(a[1], e[1], n) * w; b += lerp(a[2], e[2], n) * w; R += k[0] * w; Gc += k[1] * w; Bc += k[2] * w; veg += m[1] * w; st += m[2] * w; sn += m[3] * w; sp += m[4] * w; } }
    const db = domB; if (BK[db] === 'forest') veg *= vn(x, z, 256, 91) > -.45 ? 1 : .72;
    for (const p of PO) { const d = Math.hypot(wrap(x - p.x), wrap(z - p.z)); if (d < p.r * 2.2) { const f = smooth(p.r * 2.2, p.r * 1.12, d); h = lerp(h, p.h, f); wl = lerp(wl, -90, smooth(0, .4, f)); lava *= 1 - f; if (d < p.r * 1.15) pf = smooth(p.r * 1.2, p.r, d); } }
    if (pf) { r = lerp(r, 40, pf); g = lerp(g, 41, pf); b = lerp(b, 43, pf); sp = lerp(sp, -1, pf); veg *= 1 - pf; sn *= 1 - pf * .8; }
    const dp = wl - h; O[0] = r; O[1] = g; O[2] = b; O[3] = clamp(sp * 127 + 128, 0, 255); O[4] = veg * 255; O[5] = st * 255; O[6] = sn * 255; O[7] = lava * 255; O[8] = R; O[9] = Gc; O[10] = Bc; O[11] = clamp(dp * 8 + 128, 0, 255); O[12] = db; return dp > 0 ? wl - Math.min(1.2, dp) : h;
  }
  _alloc(k) { const n = SEG * SEG, H = this.H[k] = new Float32Array(n).fill(NaN); this.C[k] = new Uint8Array(n * 4); this.M[k] = new Uint8Array(n * 4); this.R[k] = new Uint8Array(n * 4); this.B[k] = new Uint8Array(n); this.lru.push(k); return H; }
  _cell(gx, gz) {
    const k = (gz >> 5) * NC + (gx >> 5), i = (gz & 31) * SEG + (gx & 31); let H = this.H[k]; if (!H) H = this._alloc(k);
    if (H[i] !== H[i]) { H[i] = this._calc(gx, gz); const c = this.C[k], m = this.M[k], r = this.R[k], O = this.o, j = i * 4; c[j] = O[0]; c[j + 1] = O[1]; c[j + 2] = O[2]; c[j + 3] = O[3]; m[j] = O[4]; m[j + 1] = O[5]; m[j + 2] = O[6]; m[j + 3] = O[7]; r[j] = O[8]; r[j + 1] = O[9]; r[j + 2] = O[10]; r[j + 3] = O[11]; this.B[k][i] = O[12]; }
    return H[i];
  }
  gridH(gx, gz) { return this._cell(gx & NG - 1, gz & NG - 1); }
  // 見た目の高さ(水面は平ら)
  _vis(gx, gz) { gx &= NG - 1; gz &= NG - 1; const h = this._cell(gx, gz), d = (this.R[(gz >> 5) * NC + (gx >> 5)][((gz & 31) * SEG + (gx & 31)) * 4 + 3] - 128) / 8; return d > 0 ? h + Math.min(1.2, d) : h; }
  height(x, z) {
    const u = (x + HALF) / CELL, v = (z + HALF) / CELL, i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    const b = this.gridH(i + 1, j), c = this.gridH(i, j + 1);
    if (fx + fz <= 1) { const a = this.gridH(i, j); return a + (b - a) * fx + (c - a) * fz; }
    const d = this.gridH(i + 1, j + 1); return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }
  biomeAt(x, z) { const i = Math.round((x + HALF) / CELL) & NG - 1, j = Math.round((z + HALF) / CELL) & NG - 1; this._cell(i, j); return BK[this.B[(j >> 5) * NC + (i >> 5)][(j & 31) * SEG + (i & 31)]]; }
  // 地表の色(線形RGB)。砂塵の色に使う
  tint(x, z) { const i = Math.round((x + HALF) / CELL) & NG - 1, j = Math.round((z + HALF) / CELL) & NG - 1; this._cell(i, j); const c = this.C[(j >> 5) * NC + (i >> 5)], q = ((j & 31) * SEG + (i & 31)) * 4, t = _hm; t[0] = c[q] / 255 * .85 + .05; t[1] = c[q + 1] / 255 * .85 + .05; t[2] = c[q + 2] / 255 * .85 + .05; return t; }
  // 128m間隔の粗い高さ(遠景・大域AO用)
  _far(i, j) { i &= NF - 1; j &= NF - 1; const k = j * NF + i; if (this.FH[k] !== this.FH[k]) { let h = this._calc(i * 8, j * 8); const O = this.o, d = (O[11] - 128) / 8; if (d > 0) h += Math.min(1.2, d); this.FH[k] = h; for (let q = 0; q < 13; q++) this.FA[k * 13 + q] = O[q]; } return this.FH[k]; }
  _coarse(gx, gz) { const u = gx / 8, v = gz / 8, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j; return (this._far(i, j) * (1 - a) + this._far(i + 1, j) * a) * (1 - b) + (this._far(i, j + 1) * (1 - a) + this._far(i + 1, j + 1) * a) * b; }
  // --- 初期化 ---
  init(scene) {
    this.scene = scene; scene.add(this.group); const q = G.q; this.q = q; this.cap = Math.floor(q.propCap * .9); [this.nz, this.rn] = noiseTex(); this.vt = vegTex(q.tex < 256 ? 256 : 512); this.arr = structTex(); this.farR = { value: new THREE.Vector4(0, 0, 1e9, 0) }; this.lampK = { value: 500 }; this.moteC = { value: new THREE.Vector4() }; this.moteV = { value: new THREE.Vector4() }; this.moteO = { value: new THREE.Vector3() };
    this.mat = terrainMat(this, false); this.farMat = terrainMat(this, true); this.sMat = structMat(this, false); this.gMat = structMat(this, true); this.lMat = lampMat(); this.lMat.uniforms.k = this.lampK; this.beamM = beamMat();
    this.lodGeo = [1, 2, 4].map(s => { const m = SEG / s, k = m + 3, idx = []; for (let j = 0; j < k - 1; j++) for (let i = 0; i < k - 1; i++) { const a = j * k + i, b = a + 1, e = a + k, d = e + 1; idx.push(a, e, b, b, e, d); } return { s, m, k, index: new THREE.BufferAttribute(new Uint16Array(idx), 1) }; });
    this.hh = new Float32Array(HMN * HMN); this.hc = new Uint8Array(HMN * HMN * 4); this.hx = new Int32Array(HMN * HMN).fill(1e9); this.tH = new THREE.DataTexture(this.hh, HMN, HMN, THREE.RedFormat, THREE.FloatType); this.tC = new THREE.DataTexture(this.hc, HMN, HMN); this.tH.needsUpdate = this.tC.needsUpdate = true; RC.hmH.value = this.tH; RC.hmC.value = this.tC; this.hk = null;
    this._sky(scene); this._propsInit(scene); this._farInit(scene); this.grass = grassMesh(this); this.motes = moteMesh(this); scene.add(this.grass, this.motes);
    const on = () => { RC.tw[7] = 1; }, off = () => { RC.tw[7] = 0; RC.tw[27] = RC.tw[31] = 0; }; scene.onBeforeRender = (r, s, cam, rt) => { on(); r.getDrawingBufferSize(_sz); this.lampK.value = (rt ? rt.height : _sz.y) * .5 / Math.tan((cam.fov || 60) * Math.PI / 360); }; this._off = off; scene.onAfterRender = () => { RC.tw[7] = 0; };
  }
  dispose() {
    if (G.fx && G.fx.dispose) G.fx.dispose(); // 画質変更の作り直しでは旧FXも一緒に解放(main.js はこの直後に新しいFXを作る)
    for (const [, c] of this.chunks) this._drop(c); this.chunks.clear(); for (const f of this.free) for (const m of f) m.geometry.dispose(); this.free = [[], [], []];
    for (const o of this.poi) { if (o.g) { o.g.removeFromParent(); o.g.traverse(m => m.geometry && m.geometry.dispose()); o.g = null; } } for (const k in this.pm || {}) { this.pm[k].geometry.dispose(); this.pm[k].dispose(); }
    for (const t of [this.nz, this.rn, this.vt, this.arr, this.tH, this.tC, this.mat, this.farMat, this.sMat, this.gMat, this.lMat, this.beamM, this.skyM, this.clouds, this.vegM, this.rockM, this.crysM]) if (t) t.dispose(); for (const m of [this.farMesh, this.grass, this.motes, this.sky]) if (m) { m.geometry.dispose(); if (m.material) m.material.dispose(); m.removeFromParent(); } if (this.sun && this.sun.shadow.map) this.sun.shadow.map.dispose(); if (this._off) this._off(); RC.hmH.value = RC.hmC.value = null;
  }
  // --- チャンク ---
  _attrs(g, n) { const A = (k, T, s, z) => g.setAttribute(k, new THREE.BufferAttribute(new T(n * s), s, z)); A('position', Float32Array, 3, false); A('aN', Int8Array, 4, true); A('aC', Uint8Array, 4, true); A('aR', Uint8Array, 4, true); A('aM', Uint8Array, 4, true); }
  _mesh(l) {
    const f = this.free[l].pop(); if (f) return f; const L = this.lodGeo[l], g = new THREE.BufferGeometry(); this._attrs(g, L.k * L.k); g.setIndex(L.index); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 400);
    const m = new THREE.Mesh(g, this.mat); m.receiveShadow = this.q.shadow > 0 && l < 2; m.renderOrder = .3; /* 建物と機体の後に描き、隠れる地面の計算を省く */ m.matrixAutoUpdate = false; m.userData.l = l; return m;
  }
  // 必要な格子点を時間内に少しずつ計算。終われば true
  _warm(e, end) {
    const s = this.lodGeo[e.l].s, M = SEG / s, gx = (e.x + NC / 2) * SEG, gz = (e.z + NC / 2) * SEG; if (e.j === undefined) e.j = -1;
    for (; e.j <= M + 1; e.j++) { for (let i = -1; i <= M + 1; i++) this.gridH(gx + i * s, gz + e.j * s); if (performance.now() > end) { e.j++; return e.j > M + 1; } } return true;
  }
  _build(cx, cz, l) {
    const L = this.lodGeo[l], m = this._mesh(l), g = m.geometry, A = g.attributes, P = A.position.array, N = A.aN.array, C = A.aC.array, R = A.aR.array, MM = A.aM.array, { s, k } = L, M = L.m, gx = (cx + NC / 2) * SEG, gz = (cz + NC / 2) * SEG, sp = 2 * s * CELL; let o = 0, lo = 1e9, hi = -1e9;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++, o++) {
      const a = clamp(i - 1, 0, M) * s, b = clamp(j - 1, 0, M) * s, X = gx + a, Z = gz + b, sk = i === 0 || j === 0 || i === k - 1 || j === k - 1, h = this._vis(X, Z);
      const x0 = this._vis(X - s, Z), x1 = this._vis(X + s, Z), z0 = this._vis(X, Z - s), z1 = this._vis(X, Z + s), wx = X & NG - 1, wz = Z & NG - 1, kk = (wz >> 5) * NC + (wx >> 5), q = ((wz & 31) * SEG + (wx & 31)) * 4, c = this.C[kk], r = this.R[kk], mm = this.M[kk];
      const nx = (x0 - x1) / sp, nz = (z0 - z1) / sp, il = 127 / Math.sqrt(nx * nx + nz * nz + 1), cv = ((x0 + x1 + z0 + z1) * .25 - h) / s, cg = this._coarse(X, Z) - h, ao = clamp(1 - Math.max(cv, 0) * .06 - clamp(cg, 0, 70) * .0062 + clamp(-cv, 0, 4) * .03, .32, 1);
      if (h < lo) lo = h; if (h > hi) hi = h; const p = o * 3, v = o * 4; P[p] = a * CELL; P[p + 1] = sk ? h - 30 * s : h; P[p + 2] = b * CELL; N[v] = nx * il; N[v + 1] = il; N[v + 2] = nz * il; N[v + 3] = clamp(c[q + 3] - 128, -127, 127); C[v] = c[q]; C[v + 1] = c[q + 1]; C[v + 2] = c[q + 2]; C[v + 3] = ao * 255; R[v] = r[q]; R[v + 1] = r[q + 1]; R[v + 2] = r[q + 2]; R[v + 3] = r[q + 3]; MM[v] = mm[q]; MM[v + 1] = mm[q + 1]; MM[v + 2] = mm[q + 2]; MM[v + 3] = mm[q + 3];
    }
    for (const n in A) A[n].needsUpdate = true; const y = (lo + hi) / 2; g.boundingSphere.center.set(CH / 2, y, CH / 2); g.boundingSphere.radius = Math.hypot(CH * .71, (hi - lo) / 2 + 30 * s);
    m.position.set(cx * CH, 0, cz * CH); m.updateMatrix(); m.updateMatrixWorld(true); this.group.add(m); return m;
  }
  _drop(c) { this.group.remove(c.m); this.free[c.l].push(c.m); }
  update(p, sync = false) {
    const q = this.q || G.q, cx = Math.floor(p.x / CH), cz = Math.floor(p.z / CH), key = cx * 1000 + cz; this.foc.value.copy(p);
    if (key !== this.last || sync) {
      this.last = key; const R = Math.ceil(q.view / CH) + 1; this.queue = []; const want = new Set();
      for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const d = Math.hypot(i, j); if (d * CH > q.view + CH * .8) continue; const l = d <= q.lod[0] + .5 ? 0 : d <= q.lod[1] + .5 ? 1 : 2, k = (cx + i) + ',' + (cz + j); want.add(k); const c = this.chunks.get(k); if (!c || c.l !== l) this.queue.push({ k, x: cx + i, z: cz + j, l, d: c ? d + 1.5 : d, n: !c, e: d }); }
      for (const [k, c] of this.chunks) if (!want.has(k)) { this._drop(c); this.chunks.delete(k); } this.queue.sort((a, b) => a.d - b.d); this.propDirty = true; this.fw = { cx, cz, j: 0 }; this._evict(cx, cz);
    }
    const end = performance.now() + (sync ? 1e6 : q.chunkMs); while (this.queue.length) { const e = this.queue[0]; if (!this._warm(e, end)) break; this.queue.shift(); const o = this.chunks.get(e.k), m = this._build(e.x, e.z, e.l); if (o) this._drop(o); this.chunks.set(e.k, { m, l: e.l }); if (performance.now() > end) break; }
    // 遠景は標本計算を数フレームに分け、揃ってから差し替える(古い遠景はその間もそのまま使える)
    if (this.fw && (sync || (!this.queue.length || this.queue[0].d > 2))) { const f = this.fw, F = this.fo, k = F.length, bx = (f.cx + NC / 2) * 4 + 2, bz = (f.cz + NC / 2) * 4 + 2, lim = sync ? 1e15 : performance.now() + q.chunkMs * .6; while (f.j < k && performance.now() < lim) { const Z = bz + F[f.j++]; for (let i = 0; i < k; i++) { const X = bx + F[i], sx = F[Math.min(i + 1, k - 1)] - F[Math.max(i - 1, 0)] >> 1 || 1; this._far(X, Z); this._far(X - sx, Z); this._far(X + sx, Z); this._far(X, Z - sx); this._far(X, Z + sx); } } if (f.j >= k) { this._farBuild(f.cx, f.cz); this.fw = null; } }
    let R0 = q.view - 330; for (const e of this.queue) if (e.n) R0 = Math.min(R0, (e.e - .72) * CH); this.farR.value.set(p.x, p.z, Math.max(R0, 0), 0);
    this._hmap(p); const cam = G.camera, yaw = cam ? Math.atan2(-cam.matrixWorld.elements[8], -cam.matrixWorld.elements[10]) : 0; if (this.pq.length && !sync) { const t = this.pq[0]; if (this._chunkProps(t[0], t[1], performance.now() + q.chunkMs * .5)) { this.pq.shift(); if (!this.pq.length) this.propDirty = true; } }
    this._tread(); if (this.propDirty || sync || Math.hypot(p.x - this.ppx, p.z - this.ppz) > 60 || Math.abs(Math.atan2(Math.sin(yaw - this.pyaw), Math.cos(yaw - this.pyaw))) > .25) this._fillProps(p, yaw, sync);
    for (const o of this.poi) { const dx = wrap(o.p.x - p.x), dz = wrap(o.p.z - p.z), dd = Math.hypot(dx, dz), v = dd < Math.max(q.view * 1.6, 3600) + o.p.r; if (!o.g && (v || (!this.queue.length && !this._pm))) { this._pm = !v; this._poiMesh(o); } if (o.g) { o.g.visible = v; if (v) { o.gd.visible = dd < q.view + o.p.r; const nx = p.x + dx, nz = p.z + dz; if (Math.abs(o.g.position.x - nx) > 1 || Math.abs(o.g.position.z - nz) > 1) { o.g.position.set(nx, o.p.h, nz); o.g.updateMatrixWorld(true); } } } } this._pm = false;
  }
  _evict(cx, cz) { if (this.lru.length < 620) return; const keep = []; const R = Math.ceil(this.q.view / CH) + 4; for (const k of this.lru) { const x = k % NC - NC / 2, z = Math.floor(k / NC) - NC / 2, dx = Math.abs(((x - cx) % NC + NC * 1.5) % NC - NC / 2), dz = Math.abs(((z - cz) % NC + NC * 1.5) % NC - NC / 2); if (dx > R || dz > R) this.H[k] = this.C[k] = this.M[k] = this.R[k] = this.B[k] = undefined; else keep.push(k); } this.lru = keep; }
  // 足元の高さ/色テクスチャ(環状に差分更新)
  _hmap(p) { const cx = Math.floor((p.x + HALF) / CELL), cz = Math.floor((p.z + HALF) / CELL), key = (cx >> 1) * 8192 + (cz >> 1); if (key === this.hk) return; this.hk = key; let ch = false; const h = HMN / 2; for (let j = -h + 1; j < h; j++) for (let i = -h + 1; i < h; i++) { const X = cx + i & NG - 1, Z = cz + j & NG - 1, o = (Z & 63) * HMN + (X & 63), id = Z * NG + X; if (this.hx[o] === id) continue; this.hx[o] = id; ch = true; this.hh[o] = this._vis(X, Z); const k = (Z >> 5) * NC + (X >> 5), q = ((Z & 31) * SEG + (X & 31)) * 4, C = this.C[k], M = this.M[k]; const wet = this.R[k][q + 3] > 124; this.hc[o * 4] = C[q]; this.hc[o * 4 + 1] = C[q + 1]; this.hc[o * 4 + 2] = C[q + 2]; this.hc[o * 4 + 3] = wet ? 0 : Math.min(255, M[q] * 1.3); } if (ch) this.tH.needsUpdate = this.tC.needsUpdate = true; }
  // --- 遠景(地平線の山並み) ---
  _farInit(scene) { const cfg = { LOW: [[1, 14], [2, 10], [4, 6]], MEDIUM: [[1, 20], [2, 12], [4, 7]], HIGH: [[1, 30], [2, 14], [4, 7]] }[this.q.name], a = [0]; for (const [s, n] of cfg) for (let i = 0; i < n; i++) a.push(a[a.length - 1] + s); this.fo = [...a.slice(1).reverse().map(v => -v), ...a]; const k = this.fo.length, ix = []; for (let j = 0; j < k - 1; j++) for (let i = 0; i < k - 1; i++) { const p = j * k + i; ix.push(p, p + k, p + 1, p + 1, p + k, p + k + 1); } const g = new THREE.BufferGeometry(); this._attrs(g, k * k); g.setIndex(ix); this.farMesh = new THREE.Mesh(g, this.farMat); this.farMesh.frustumCulled = false; this.farMesh.renderOrder = .4; scene.add(this.farMesh); }
  _farBuild(cx, cz) {
    const F = this.fo, k = F.length, A = this.farMesh.geometry.attributes, P = A.position.array, N = A.aN.array, C = A.aC.array, R = A.aR.array, MM = A.aM.array, bx = (cx + NC / 2) * 4 + 2, bz = (cz + NC / 2) * 4 + 2; let o = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++, o++) { const X = bx + F[i], Z = bz + F[j], h = this._far(X, Z), sx = F[Math.min(i + 1, k - 1)] - F[Math.max(i - 1, 0)] >> 1 || 1, x0 = this._far(X - sx, Z), x1 = this._far(X + sx, Z), z0 = this._far(X, Z - sx), z1 = this._far(X, Z + sx), sp = 2 * sx * FS, nx = (x0 - x1) / sp, nz = (z0 - z1) / sp, il = 127 / Math.sqrt(nx * nx + nz * nz + 1), q = ((Z & NF - 1) * NF + (X & NF - 1)) * 13, E = this.FA, p = o * 3, v = o * 4; P[p] = X * FS - HALF; P[p + 1] = h; P[p + 2] = Z * FS - HALF; N[v] = nx * il; N[v + 1] = il; N[v + 2] = nz * il; N[v + 3] = clamp(E[q + 3] - 128, -127, 127); C[v] = E[q]; C[v + 1] = E[q + 1]; C[v + 2] = E[q + 2]; C[v + 3] = clamp(1 - ((x0 + x1 + z0 + z1) / 4 - h) * .005, .4, 1) * 255; MM[v] = E[q + 4]; MM[v + 1] = E[q + 5]; MM[v + 2] = E[q + 6]; MM[v + 3] = E[q + 7]; R[v] = E[q + 8]; R[v + 1] = E[q + 9]; R[v + 2] = E[q + 10]; R[v + 3] = E[q + 11]; }
    for (const n in A) A[n].needsUpdate = true;
  }
  reset() { for (const [, c] of this.chunks) this._drop(c); this.chunks.clear(); this.last = null; this.propDirty = true; this.air = null; this.fw = null; this.pq.length = 0; }
  // --- 小物 ---
  _propsInit(scene) {
    const geos = propGeos(); this.vegM = propMat(this, 'veg'); this.rockM = propMat(this, 'rock'); this.crysM = propMat(this, 'crys'); const veg = { pine: 1, pineF: 1, tree: 1, treeF: 1, cactus: 1, dead: 1, palm: 1 }, cap = this.cap; this.pm = {}; this.pcap = {};
    for (const k of PT) { const near = k === 'pine' || k === 'tree', n = near ? Math.ceil(cap * .3) : k === 'rock' ? Math.ceil(cap * .2) : k === 'pineF' || k === 'treeF' || k === 'rockF' ? cap : Math.ceil(cap * .35), m = new THREE.InstancedMesh(geos[k], k === 'block' ? this.sMat : k === 'crystal' ? this.crysM : veg[k] ? this.vegM : this.rockM, n); this.pcap[k] = n; m.frustumCulled = false; m.count = 0; m.visible = false; m.castShadow = this.q.shadow > 0 && !/F$/.test(k); m.receiveShadow = this.q.shadow > 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage); this.pm[k] = m; scene.add(m); }
  }
  _chunkProps(cx, cz, end = 1e15) {
    const wx = ((cx + NC / 2) % NC + NC) % NC, wz = ((cz + NC / 2) % NC + NC) % NC, k = wz * NC + wx; let a = this.props.get(k); if (a) return a; const st = this.pst && this.pst.k === k ? this.pst : (this.pst = { k, L: [], r: rng(k * 7919 + 13), i: 0 }), { L, r } = st, x0 = wx * CH - HALF, z0 = wz * CH - HALF, near = PO.filter(p => Math.hypot(wrap(x0 + 256 - p.x), wrap(z0 + 256 - p.z)) < p.r * 1.2 + 380), n = 640;
    for (; st.i < n; st.i++) { if ((st.i & 7) === 7 && performance.now() > end) { st.i++; return null; }
      const lx = r() * CH, lz = r() * CH, t = r(), s = r(), x = x0 + lx, z = z0 + lz, b = this.biomeAt(x, z); let T = -1, c = 0xffffff, sc = .8 + s * .7, sink = .5;
      if (b === 'forest') { const d = vn(x, z, 256, 91); if (d > -.45) { if (t < .9) { T = d + (s - .5) * .8 > .1 ? PI_.tree : PI_.pine; sc = 1 + s * .85; c = [0xffffff, 0xdfe8b0, 0xc8e0a8, 0xf0d898][s * 4 | 0]; } else T = PI_.rock, c = 0x6e7060; } else if (t < .05) T = PI_.rock, c = 0x7a7a6a; }
      else if (b === 'plain') { const d = vn(x, z, 256, 92); if (d > .38 && t < .5) { T = PI_.tree; sc = .9 + s * .8; c = [0xffffff, 0xf0e8a0, 0xe8c878][s * 3 | 0]; } else if (t < .03) T = PI_.tree, sc = 1.1 + s; else if (t < .055) T = PI_.rock, c = 0x9a948a, sc *= 1 + (s > .9 ? 3 : 0); }
      else if (b === 'desert') { if (t < .035) T = PI_.cactus, sc *= 1.2; else if (t < .1) T = PI_.rock, c = 0xc98a58, sc *= .5 + s * s * 4, sink = 1; }
      else if (b === 'snow') { const d = vn(x, z, 256, 93), h = this.height(x, z); if (d > -.15 && t < .6 && h < 300) T = PI_.pine, c = 0x1ffffff, sc = .9 + s * .8; else if (t < .68 && t > .6) T = PI_.rock, c = 0x18a92a0, sc *= .7 + s * s * 3.4, sink = 1; }
      else if (b === 'volcano') { if (t < .07) T = PI_.spire, c = 0x6a6064, sc *= .8 + s * s * 1.8; else if (t < .2) T = PI_.rock, c = 0x554c4c, sc *= .5 + s * s * 4; else if (t < .24) T = PI_.dead; }
      else if (b === 'crater') { const d = vn(x, z, 256, 94); if (d > .3 && t < .22) T = PI_.crystal, c = [0x9a5cff, 0x5c7cff, 0xc86cff][s * 3 | 0], sc = .6 + s * s * 1.9; else if (t < .1) T = PI_.rock, c = 0x9a90a8, sc *= .6 + s * s * 4, sink = 1; }
      else if (b === 'canyon') { if (t < .025) T = PI_.cactus; else if (t < .14) T = PI_.rock, c = 0xc67a4c, sc *= .5 + s * s * 4.5, sink = 1; else if (t < .155) T = PI_.dead; }
      else if (b === 'city') { if (t < .075) T = PI_.block, sc = .9 + s * .7, sink = 0; else if (t < .1) T = PI_.slab, c = 0x8d9296; }
      else if (b === 'rdune' || b === 'rcone') { if (t < .06) T = PI_.rock, c = 0xa85636, sc *= .5 + s * s * 4, sink = 1; else if (t < .066) T = PI_.spire, c = 0x9a4c34, sc *= 1.4 + s; }
      else if (b === 'rmesa') { if (t < .13) T = PI_.rock, c = 0xb0583a, sc *= .5 + s * s * 5, sink = 1; else if (t < .15) T = PI_.spire, c = 0xa4502f, sc *= 1 + s * 1.6; }
      else if (b === 'rcrat' || b === 'rpole') { if (t < .1) T = PI_.rock, c = b === 'rpole' ? 0x1a86450 : 0x8a4c3a, sc *= .6 + s * s * 4, sink = 1; else if (b === 'rcrat' && t < .125 && vn(x, z, 256, 95) > .2) T = PI_.crystal, c = 0xff7a4c, sc = .6 + s * 1.2; }
      else if (b === 'ifield' || b === 'imount') { if (t < .035) T = PI_.rock, c = 0x19ab4cc, sc *= .7 + s * s * 4, sink = 1; else if (t < .05) T = PI_.crystal, c = 0x8fd4ff, sc = .5 + s * s; }
      else if (b === 'ispike' || b === 'icrack') { if (t < (b === 'ispike' ? .075 : .03)) T = PI_.crystal, c = [0x7fd0ff, 0xa8f0ff, 0x6a9cff][s * 3 | 0], sc = .7 + s * s * 2.8; else if (t < .22) T = PI_.rock, c = 0x188a8c4, sc *= .6 + s * s * 3, sink = 1; }
      else if (b === 'lsea' || b === 'lcone' || b === 'lrock') { if (t < .07) T = PI_.spire, c = 0x4a4048, sc *= .9 + s * s * 2.6; else if (t < .18) T = PI_.rock, c = 0x3c3438, sc *= .5 + s * s * 4.5, sink = 1; else if (t < .19) T = PI_.crystal, c = 0xff5a1c, sc = .5 + s; }
      else if (b === 'lash') { if (t < .06) T = PI_.dead, sc *= 1.3; else if (t < .13) T = PI_.rock, c = 0x5a504a, sc *= .5 + s * s * 3, sink = 1; }
      else if (b === 'mmare' || b === 'mhigh' || b === 'mcrat') { if (t < .08) T = PI_.rock, c = b === 'mhigh' ? 0xb4b5ba : 0x7c7d84, sc *= .3 + s * s * s * 5, sink = 1; }
      else if (b === 'mcrys') { if (t < .065) T = PI_.crystal, c = [0xb08cff, 0x6cf0e0, 0xff9ae8][s * 3 | 0], sc = .6 + s * s * 2.6; else if (t < .2) T = PI_.rock, c = 0x6a6484, sc *= .5 + s * s * 3, sink = 1; }
      else if (b === 'ojung' || b === 'ocliff') { if (t < (b === 'ojung' ? .34 : .12)) T = PI_.palm, sc = .85 + s * .7, c = [0xffffff, 0xe8f0b0, 0xc8f0a8][s * 3 | 0]; else if (t < (b === 'ojung' ? .66 : .3)) T = PI_.tree, sc = 1 + s * .8, c = [0xffffff, 0xc8f0a0, 0xa8e890][s * 3 | 0]; else if (t < .71 && t > .67) T = PI_.rock, c = 0x8a8674, sc *= .6 + s * s * 3; }
      else if (b === 'osea' || b === 'oatoll') { if (t < .1) T = PI_.palm, sc = .85 + s * .6; else if (t < .14) T = PI_.rock, c = b === 'oatoll' ? 0xe08c8c : 0xb0a488, sc *= .4 + s * s * 2.4; }
      else { if (t < .06) T = PI_.dead, sc *= 1.2; else if (t < .1) T = PI_.slab, c = 0x7d766c, sc *= .8 + s; else if (t < .2) T = PI_.rock, c = 0x6b6258, sc *= .6 + s * s * 3.4, sink = 1; }
      if (T < 0) continue; let ok = true; for (const p of near) if (Math.hypot(wrap(x - p.x), wrap(z - p.z)) < p.r * 1.16) { ok = false; break; } if (!ok) continue; const X = Math.round((x + HALF) / CELL) & NG - 1, Z = Math.round((z + HALF) / CELL) & NG - 1, kk = (Z >> 5) * NC + (X >> 5), q = ((Z & 31) * SEG + (X & 31)) * 4; if (this.R[kk][q + 3] > 126 || this.M[kk][q + 3] > 40) continue;
      const h = this.height(x, z); if (T === PI_.pine || T === PI_.tree || T === PI_.block) { const g = Math.max(Math.abs(this.height(x + 6, z) - h), Math.abs(this.height(x, z + 6) - h)); if (g > (T === PI_.block ? 1.6 : 5.4)) continue; } L.push(lx, h - sink * sc, lz, sc, T === PI_.block ? (s * 4 | 0) * 1.5708 : s * 47, T, c);
    }
    a = new Float32Array(L); if (this.props.size > 260) this.props.delete(this.props.keys().next().value); this.props.set(k, a); this.pst = null; return a;
  }
  _fillProps(p, yaw, sync) {
    this.propDirty = false; this.ppx = p.x; this.ppz = p.z; this.pyaw = yaw; const q = this.q, R = q.prop * PR, ND = { LOW: 85, MEDIUM: 150, HIGH: 230 }[q.name], n = this._n || (this._n = new Int32Array(PT.length)); n.fill(0); const r = Math.ceil(R / CH), cx = Math.floor(p.x / CH), cz = Math.floor(p.z / CH), dx = Math.sin(yaw), dz = Math.cos(yaw), PM = this._pa || (this._pa = PT.map(k => this.pm[k])), PC = this._pc || (this._pc = PT.map(k => this.pcap[k])), cosF = Math.cos(1.2);
    for (let ring = 0; ring <= r; ring++) for (let j = -ring; j <= ring; j++) for (let i = -ring; i <= ring; i++) { if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue; const X = (cx + i) * CH, Z = (cz + j) * CH, ox = clamp(p.x, X, X + CH) - p.x, oz = clamp(p.z, Z, Z + CH) - p.z; if (ox * ox + oz * oz > R * R) continue; const wk = (((cz + j + NC / 2) % NC + NC) % NC) * NC + (((cx + i + NC / 2) % NC + NC) % NC); if (!sync && !this.props.has(wk)) { if (!this.pq.some(t => t[0] === cx + i && t[1] === cz + j)) this.pq.push([cx + i, cz + j]); continue; } const a = this._chunkProps(cx + i, cz + j);
      for (let o = 0; o < a.length; o += PS) { const x = X + a[o], z = Z + a[o + 2], ex = x - p.x, ez = z - p.z, d2 = ex * ex + ez * ez; if (d2 > R * R) continue; const d = Math.sqrt(d2); if (d > 90 && (ex * dx + ez * dz) / d < cosF) continue; let T = a[o + 5]; if (d > ND) { if (T === 0) T = 1; else if (T === 2) T = 3; else if (T === 4) T = 5; } const od = (o / PS & 1) && T !== 11; if (od && d > R * .66) continue; const m = n[T]; if (m >= PC[T]) continue; const sc = a[o + 3], c = Math.cos(a[o + 4]) * sc, s = Math.sin(a[o + 4]) * sc, E = PM[T].instanceMatrix.array, e = m * 16, C = PM[T].instanceColor.array, hx = a[o + 6]; E[e] = c; E[e + 1] = 0; E[e + 2] = -s; E[e + 3] = 0; E[e + 4] = 0; E[e + 5] = sc; E[e + 6] = 0; E[e + 7] = 0; E[e + 8] = s; E[e + 9] = 0; E[e + 10] = c; E[e + 11] = 0; E[e + 12] = x; E[e + 13] = a[o + 1]; E[e + 14] = z; E[e + 15] = 1; const sn = hx >= 0x1000000, K = RGB(hx & 0xffffff); C[m * 3] = K[0] + (sn ? 2 : 0); C[m * 3 + 1] = K[1]; C[m * 3 + 2] = K[2] + (od ? 2 : 0); n[T]++; } }
    for (let i = 0; i < PT.length; i++) { const m = PM[i]; m.count = n[i]; m.visible = n[i] > 0; if (n[i]) { const a = m.instanceMatrix, b = m.instanceColor; a.clearUpdateRanges(); a.addUpdateRange(0, n[i] * 16); a.needsUpdate = true; b.clearUpdateRanges(); b.addUpdateRange(0, n[i] * 3); b.needsUpdate = true; } }
  }
  // 巨大兵器の足元の木を踏み倒す。keep = 残す割合
  crush(x, z, R, keep = 0) {
    const a0 = Math.floor((x - R) / CH), a1 = Math.floor((x + R) / CH), b0 = Math.floor((z - R) / CH), b1 = Math.floor((z + R) / CH); let n = 0;
    for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) { const a = this.props.get((((j + NC / 2) % NC + NC) % NC) * NC + (((i + NC / 2) % NC + NC) % NC)); if (!a) continue; for (let o = 0; o < a.length; o += PS) { const T = a[o + 5]; if (T > 3 && T !== 9 && T !== 12 || !a[o + 3]) continue; const d = Math.hypot(i * CH + a[o] - x, j * CH + a[o + 2] - z); if (d > R || keep && (o / PS % 97) * 37 % 97 / 97 < keep) continue; a[o + 3] = 0; n++; } }
    if (n) this.propDirty = true; return n;
  }
  _tread() { const t = G.time; if (this.trT > t && this.trT < t + 1) return; this.trT = t + .3; for (const u of G.units) if (u.boss && !u.dead && !u.ace && u.pos.y - this.height(u.pos.x, u.pos.z) < u.r * 2.5 + 20) { this.crush(u.pos.x, u.pos.z, u.r * 1.3 + 12); this.crush(u.pos.x, u.pos.z, 115, .22); } }
  // --- 施設 ---
  buildPOI() {
    this.poi = PO.map(p => { const o = { p, blds: [], S: new Map(), Gd: new SB(0), L: new Lamps() }, r = rng(p.x * 31 + p.z * 17 + 99), y = p.h, gl = { home: .55, ebase: -.7, city: 1, hq: -1 }[p.kind], N = p.kind === 'city' ? 440 : 1e9; p.gens = []; p.turrets = []; p.spawns = [];
      const B = (x, z, w, h, d, y0 = 0, roof) => { if (h > 3) o.blds.push([x, y + y0 + h / 2, z, w, h, d]); this._addCol(p.x + x - w / 2, p.x + x + w / 2, roof ? y + y0 : y - 5, y + y0 + h, p.z + z - d / 2, p.z + z + d / 2); }, sec = (x, z) => { const k = Math.floor(x / N + .5) + ',' + Math.floor(z / N + .5); let s = o.S.get(k); if (!s) o.S.set(k, s = new SB(gl)); return s; };
      DESIGN[p.kind](p, r, p.kind === 'city' ? sec : sec(0, 0), o.Gd, o.L, B); /* レーダー用: 大きい順に80個 */ o.blds.sort((a, b) => b[3] * b[5] * Math.sqrt(b[4]) - a[3] * a[5] * Math.sqrt(a[4])); o.blds.length = Math.min(80, o.blds.length); return o; });
  }
  _addCol(x0, x1, y0, y1, z0, z1) { const c = { x0, x1, y0, y1, z0, z1 }; for (let i = Math.floor(x0 / 64); i <= Math.floor(x1 / 64); i++) for (let j = Math.floor(z0 / 64); j <= Math.floor(z1 / 64); j++) { const k = i * 4096 + j; let a = this.cols.get(k); if (!a) this.cols.set(k, a = []); a.push(c); } }
  collidersAt(x, z) { return this.cols.get(Math.floor(wrap(x) / 64) * 4096 + Math.floor(wrap(z) / 64)); }
  solid(x, y, z) { const a = this.collidersAt(x, z); if (!a) return false; x = wrap(x); z = wrap(z); for (const c of a) if (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1 && y > c.y0 && y < c.y1) return true; return false; }
  // 足元の床の高さ(地形+建物屋上)
  floor(x, y, z, step = 3) { let h = this.height(x, z); const a = this.collidersAt(x, z); if (a) { const X = wrap(x), Z = wrap(z); for (const c of a) if (X > c.x0 - 1 && X < c.x1 + 1 && Z > c.z0 - 1 && Z < c.z1 + 1 && c.y1 <= y + step && c.y1 > h) h = c.y1; } return h; }
  // 水平方向の押し戻し
  pushOut(p, r, yb, yt) {
    let hit = false; for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) { const a = this.collidersAt(p.x + ox, p.z + oz); if (!a) continue; for (const c of a) { if (yb > c.y1 - 2.5 || yt < c.y0) continue; const X = wrap(p.x), Z = wrap(p.z); if (X > c.x0 - r && X < c.x1 + r && Z > c.z0 - r && Z < c.z1 + r) { const l = X - c.x0 + r, R = c.x1 + r - X, n = Z - c.z0 + r, f = c.z1 + r - Z, m = Math.min(l, R, n, f); if (m === l) p.x -= l; else if (m === R) p.x += R; else if (m === n) p.z -= n; else p.z += f; hit = true; } } } return hit;
  }
  // 射線が通っているか
  los(a, b) { const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.min(24, Math.ceil(d / 24)); for (let i = 1; i < n; i++) { const t = i / n, x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t), z = lerp(a.z, b.z, t); if (y < this.height(x, z) || this.solid(x, y, z)) return false; } return true; }
  _poiMesh(o) {
    const g = o.g = new THREE.Group(), sh = this.q.shadow > 0; for (const [, s] of o.S) { const m = new THREE.Mesh(glowAttr(s).geo2, this.sMat); m.castShadow = m.receiveShadow = sh; g.add(m); }
    o.gd = new THREE.Mesh(glowAttr(o.Gd).geo2, this.gMat); o.gd.renderOrder = .5; o.gd.receiveShadow = sh; g.add(o.gd); if (o.L.p.length) g.add(o.L.build(this.lMat));
    if (o.p.kind !== 'home') { const n = o.p.kind === 'city' ? 7 : o.p.kind === 'hq' ? 6 : 3, P = [], N = [], U = [], A = [], R = o.p.kind === 'city' ? 520 : o.p.kind === 'hq' ? 300 : o.p.r * .8; for (let i = 0; i < n; i++) { const a = i / n * TAU + .4, x = Math.cos(a) * R, z = Math.sin(a) * R, L = 430, w = 26, s = 10; for (let k = 0; k < s; k++) { const v = (q, t) => { const b = q / s * TAU; P.push(Math.cos(b) * (1 + w * t), 14 + L * t, Math.sin(b) * (1 + w * t)); N.push(Math.cos(b), 0, Math.sin(b)); U.push(0, t); A.push(i * 1.3, x, z, (i % 2 ? .11 : -.085)); }; v(k, 0); v(k, 1); v(k + 1, 1); v(k, 0); v(k + 1, 1); v(k + 1, 0); } } const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); bg.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); bg.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); bg.setAttribute('aB', new THREE.Float32BufferAttribute(A, 4)); const m = new THREE.Mesh(bg, this.beamM); m.frustumCulled = false; m.renderOrder = 4; m.onBeforeRender = () => { }; o.bm = m; g.add(m); }
    g.position.set(o.p.x, o.p.h, o.p.z); g.matrixAutoUpdate = false; g.updateMatrix(); for (const c of g.children) { c.matrixAutoUpdate = false; } const um = g.updateMatrixWorld; g.updateMatrixWorld = function (f) { this.updateMatrix(); um.call(this, f); }; g.updateMatrixWorld(true); o.S = o.Gd = o.L = null; this.scene.add(g);
  }
  // --- 空と時間 ---
  _sky(scene) {
    this.sunDir = new THREE.Vector3(0, 1, 0); this.sun = new THREE.DirectionalLight(0xffffff, 3); this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(this.sun, this.sun.target, this.hemi); const q = this.q;
    if (q.shadow) { this.sun.castShadow = true; this.sun.shadow.mapSize.set(q.shadow, q.shadow); const c = this.sun.shadow.camera, s = this.shS = q.shadow > 1500 ? 130 : 80; c.left = c.bottom = -s; c.right = c.top = s; c.near = 10; c.far = 700; this.sun.shadow.bias = -.0008; this.sun.shadow.normalBias = .35; }
    scene.fog = new THREE.Fog(0xaaccee, q.view * .35, q.view * .97); this.skyM = skyMat(); this.skyM.uniforms.nz.value = this.nz; this.clouds = new Clouds(); this.sky = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), this.skyM); this.sky.frustumCulled = false; this.sky.renderOrder = .8; scene.add(this.sky); this._look();
  }
  sky_(cam, focus) {
    const t = ((G.tod % 1) + 1) % 1, K = this.keys, U = this.skyM.uniforms, now = performance.now() * .001 % 4096; let i = 0; while (K[i + 1].t < t) i++; const a = K[i], b = K[i + 1], f = (t - a.t) / (b.t - a.t || 1); if (cam.far < 12000) { cam.far = 14000; cam.updateProjectionMatrix(); }
    // バイオームの空気(カメラ位置で滑らかに混ぜる)
    if (!this.air || now - this.airT > .25 || now < this.airT) { const j = !this.air, A = this.air || (this.air = { c: new THREE.Color(), m: 0, d: 1, s: 1, w: new Float64Array(BK.length) }), k = j ? 1 : .12; this.airT = now; weights(wrap(focus.x), wrap(focus.z)); _c1.setRGB(0, 0, 0); let m = 0, d = 0, s = 0, mb = 0; for (let j = 0; j < W.length; j++) { const w = W[j]; if (!w) continue; const e = AL[j]; _c1.r += e.c.r * w; _c1.g += e.c.g * w; _c1.b += e.c.b * w; m += e.m * w; d += e.d * w; s += e.s * w; if (w > W[mb]) mb = j; } A.c.lerp(_c1, k); A.m = lerp(A.m, m, k); A.d = lerp(A.d, d, k); A.s = lerp(A.s, s, k); if (j || mb !== this.mb) { this.mb = mb; } const M = MOL[mb], c = this.moteC.value, v = this.moteV.value; c.x = lerp(c.x, M[0][0], k); c.y = lerp(c.y, M[0][1], k); c.z = lerp(c.z, M[0][2], k); c.w = Math.sign(M[1]) * lerp(Math.abs(c.w), Math.abs(M[1]), k); v.set(lerp(v.x, M[2][0], k), lerp(v.y, M[2][1], k), lerp(v.z, M[2][2], k), lerp(v.w, M[3], k)); this.vol = W[BI.volcano] + W[BI.lcone] + W[BI.lsea] * 1.2 + W[BI.lrock] * .4; this.wc = W[BI.city]; }
    const A = this.air, dtm = Math.min(.1, Math.max(0, now - (this.pt || now))); this.pt = now; this.moteO.value.addScaledVector(_v3.set(this.moteV.value.x, this.moteV.value.y, this.moteV.value.z), dtm);
    const tint = (o, x, y, m) => { o.lerpColors(x, y, f); const l = lum(o), al = Math.max(lum(A.c), .004); _c2.copy(A.c).multiplyScalar(l / al * lerp(.75, 1.1, al)); return o.lerp(_c2, A.m * m); };
    tint(U.top.value, a.top, b.top, .3); tint(U.mid.value, a.mid, b.mid, .65); tint(U.hor.value, a.hor, b.hor, 1); const nz = clamp(1 - smooth(.225, .275, t) + smooth(.755, .82, t), 0, 1) * (this.wc || 0); if (nz > .02) { U.hor.value.lerp(_c1.setRGB(.13, .075, .085), nz * .75); U.mid.value.lerp(_c1.setRGB(.022, .02, .045), nz * .4); } U.sunc.value.lerpColors(a.sun, b.sun, f); const si = lerp(a.si, b.si, f); this.sun.color.copy(U.sunc.value); this.sun.intensity = si; tint(this.hemi.color, a.hs, b.hs, .5); this.hemi.groundColor.lerpColors(a.hg, b.hg, f); if (this.vol > .05) this.hemi.groundColor.lerp(_c1.setRGB(.5, .1, .03), this.vol * .5); this.hemi.intensity = lerp(a.hi, b.hi, f); this.scene.fog.color.copy(U.hor.value); U.amb.value.copy(U.mid.value).lerp(this.hemi.color, .35).multiplyScalar(.95);
    const nt = this.night = clamp(1 - smooth(.225, .275, t) + smooth(.755, .82, t), 0, 1); const an = (t - .25) * TAU; if (t < .232 || t > .81) this.sunDir.set(.28, .62, .73).normalize(); else this.sunDir.set(Math.cos(an) * .8, Math.max(.055, Math.sin(an) * .92), .45).normalize();
    const sd = this.sunDir, S = U.sunc.value, sc = (1 - nt) * lerp(.22, .85, 1 - clamp(sd.y * 1.6, 0, 1)) * A.s + nt * .05; RC.set(0, sd.x, sd.y, sd.z, now); RC.set(1, S.r * sc, S.g * sc, S.b * sc); const sm = this.pl.storm ? 1 + 3.2 * (this.storm = smooth(.45, .9, Math.sin(G.tod * TAU * 5 + 2))) : 1; RC.set(2, .00023 * A.d * sm, .0062, focus.y > 300 ? 60 : 40, nt); const dl = si / Math.PI; RC.set(3, S.r * dl, S.g * dl, S.b * dl); RC.set(4, U.top.value.r * .7 + U.mid.value.r * .3, U.top.value.g * .7 + U.mid.value.g * .3, U.top.value.b * .7 + U.mid.value.b * .3, 0); const L = j => lerp(a.lift[j], b.lift[j], f), Q = j => lerp(a.gain[j], b.gain[j], f); RC.set(5, L(0), L(1), L(2), lerp(a.sat, b.sat, f)); RC.set(6, Q(0), Q(1), Q(2), lerp(a.con, b.con, f)); RC.set(7, .8 * Math.min(2, sm), .45, .000085 * A.d, .62);
    if (G.renderer) G.renderer.toneMappingExposure = lerp(.88, 1.12, nt); if (G.post) G.post.rays = (1 - nt) * clamp(1.3 - sd.y, .3, 1);
    this.clouds.update(sd, lerp(a.cov, b.cov, f), now); U.ca.value = this.clouds.a.texture; U.cb.value = this.clouds.b.texture; U.cm.value = this.clouds.mix; this.sky.position.copy(cam.position); for (const o of this.poi) if (o.bm) o.bm.visible = nt > .05;
    // 影: テクセルに揃えて揺れを防ぐ
    _v3.copy(focus); if (this.shS) { const s = this.shS * 2 / this.q.shadow * 4; _v3.set(Math.round(focus.x / s) * s, Math.round(focus.y / s) * s, Math.round(focus.z / s) * s); } this.sun.target.position.copy(_v3); this.sun.position.copy(_v3).addScaledVector(sd, 350); this.sun.target.updateMatrixWorld();
  }
  timeName() { const t = ((G.tod % 1) + 1) % 1; return t < .22 || t > .8 ? '夜' : t < .32 ? '朝' : t < .68 ? '昼' : '夕方'; }
  // --- 全体地図 ---
  // 惑星ごとに一度だけ作って控える。今いる惑星と違うときは、地形の表だけを一時的に切り替える
  mapCanvas(n = 160, id = this.pl.id) {
    const key = id + n; if (MAPS.has(key)) return MAPS.get(key); const cur = this.pl.id; if (id !== cur) use(id); try { return this._map(n, key); } finally { if (id !== cur) use(cur); }
  }
  _map(n, key) {
    const sea = PL.sea; const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), im = x.createImageData(n, n), g = v => Math.pow(clamp(v, 0, 255) / 255, 1 / 2.2) * 255, O = this.o;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const gx = Math.floor((i + .5) / n * NG), gz = Math.floor((j + .5) / n * NG), h2 = this._calc((gx + NG - 5) % NG, (gz + 5) % NG), h = this._calc(gx, gz), l = clamp(.78 + (h - h2) * .007 + h * .0005, .35, 1.35), o = (j * n + (n - 1 - i)) * 4; let r = O[0], a = O[1], b = O[2]; if (O[11] > 129) { r = sea ? 4 : 14; a = sea ? 78 : 48; b = sea ? 104 : 62; if (O[6] > 128) r = 120, a = 165, b = 190; } if (O[7] > 60) { r = 255; a = 70; b = 12; } im.data[o] = g(r) * l; im.data[o + 1] = g(a) * l; im.data[o + 2] = g(b) * l; im.data[o + 3] = 255; }
    x.putImageData(im, 0, 0); MAPS.set(key, c); return c;
  }
}
const MAPS = new Map();
const _sz = new THREE.Vector2(), _v3 = new THREE.Vector3();
// 地図座標: +Xは「左」なので、北(+Z)を上にすると画像ではXが反転する
export const mapXY = (x, z, n) => [(.5 - wrap(x) / WORLD) * n, (.5 - wrap(z) / WORLD) * n];
