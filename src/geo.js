// メカ用ジオメトリビルダー + 共有ディテールテクスチャ + 機体アトラス + 機体シェーダー
// ビルダーは「ボーン番号・頂点色・縁からの距離・実寸UV・材質・AO」を頂点へ焼き込み、1ドローコールで描けるようにする
import * as THREE from 'three';
import { G } from './core.js';
import { part } from './parts.js';
// アトラスは 4x4。左下 2x2 (8,9,12,13) は迷彩専用の連続領域
export const TILE = { PANEL: 0, PAINT: 1, EMBLEM: 2, MARK: 3, PLAIN: 4, VENT: 5, GLASS: 6, TREAD: 7, WARN: 10, CODE: 11, STRIPE: 14, CREST: 15 };
const FACES = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]];
const UVS = [[1, 0, 1, 1, 0, 1, 0, 0], [0, 0, 1, 0, 1, 1, 0, 1], [1, 0, 1, 1, 0, 1, 0, 0], [0, 0, 1, 0, 1, 1, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], [1, 0, 1, 1, 0, 1, 0, 0]];
const FIT = [0, 0, 1, 0, 1, 1, 0, 1], RAD = Math.PI / 180, FAR = 9;
const FN8 = ['R', 'RT', 'T', 'LT', 'L', 'LB', 'B', 'RB'], FN4 = ['R', 'T', 'L', 'B'], FN12 = ['R', 'RT', 'RT', 'T', 'LT', 'LT', 'L', 'LB', 'LB', 'B', 'RB', 'RB'];
// 平板(pl/decal)の向き: 法線n, 横u, 縦v (u×v=n)
const DIR = { z: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], '-z': [[0, 0, -1], [-1, 0, 0], [0, 1, 0]], x: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], '-x': [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], y: [[0, 1, 0], [1, 0, 0], [0, 0, -1]], '-y': [[0, -1, 0], [1, 0, 0], [0, 0, 1]] };
// 色記号ごとの光沢(0=つや消し塗装 1=鏡面)。W(デカール)は塗装と同じ
const GLOSS = { P: .3, Q: .26, S: .34, A: .36, D: .1, F: .16, M: .72, H: .86, U: .68, N: .62, K: .16, C: 1, W: .3 };
const _v = new THREE.Vector3(), _e = new THREE.Euler();
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], len = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function newell(p) { let x = 0, y = 0, z = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]); } const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }
const lineDist = (p, a, b) => { const d = sub(b, a), l = len(d); return l < 1e-5 ? FAR : len(cross(sub(p, a), d)) / l; };

export class GB {
  // detail: true/false(旧仕様) または 0..2(LOW/MEDIUM/HIGH)。den: 巨大メカで模様の密度を上げる倍率
  constructor(colors, detail = true, den = 1) {
    this.colors = colors; this.lv = detail === true ? 1 : detail === false ? 0 : detail; this.detail = this.lv > 0; this.den = den;
    this.pos = []; this.col = []; this.uv = []; this.bone = []; this.idx = []; this.nor = []; this.edge = []; this.duv = []; this.mat = []; this.pid = []; this.bao = []; this.prims = [];
    this.mirror = false; this.b = 0; this.T = null; this.ox = 0; this.oy = 0;
  }
  bone_(i, mirror = false) { this.b = i; this.mirror = mirror; return this; }
  // 左右対称に2回実行する
  sym(fn) { const m = this.mirror; fn(this, 1); this.mirror = !m; fn(this, -1); this.mirror = m; return this; }
  // --- 部品の開始/終了(姿勢・AO用の箱・平滑化)
  _begin(x, y, z, r) {
    this.T = { x, y, z, q: r ? new THREE.Quaternion().setFromEuler(_e.set(r[0] * RAD, r[1] * RAD, r[2] * RAD)) : null }; this._s = this.pos.length / 3; this._lo = [1e9, 1e9, 1e9]; this._hi = [-1e9, -1e9, -1e9];
    const h = this.prims.length * 2654435761 >>> 0; this.ox = (h & 255) / 256; this.oy = (h >> 8 & 255) / 256;
  }
  _end(sm, solid = true) {
    const T = this.T, c = [0, 1, 2].map(i => (this._lo[i] + this._hi[i]) / 2), h = [0, 1, 2].map(i => Math.max(.01, (this._hi[i] - this._lo[i]) / 2 * .93));
    this.prims.push(solid && h[0] < 1e8 ? { b: this.b, m: this.mirror ? -1 : 1, x: T.x, y: T.y, z: T.z, q: T.q ? T.q.clone().invert() : null, c, h } : null); if (sm) this._smooth(this._s, sm); return this;
  }
  _smooth(s, deg) {
    const n = this.pos.length / 3, map = new Map(), k = Math.cos(deg * RAD), N = this.nor, src = N.slice(s * 3);
    for (let i = s; i < n; i++) { const key = `${Math.round(this.pos[i * 3] * 500)},${Math.round(this.pos[i * 3 + 1] * 500)},${Math.round(this.pos[i * 3 + 2] * 500)}`; let a = map.get(key); if (!a) map.set(key, a = []); a.push(i); }
    for (const a of map.values()) for (const i of a) { const p = (i - s) * 3; let x = 0, y = 0, z = 0; for (const j of a) { const q = (j - s) * 3; if (src[p] * src[q] + src[p + 1] * src[q + 1] + src[p + 2] * src[q + 2] >= k) { x += src[q]; y += src[q + 1]; z += src[q + 2]; } } const l = Math.hypot(x, y, z) || 1; N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l; }
  }
  _w(p) { const T = this.T; for (let i = 0; i < 3; i++) { if (p[i] < this._lo[i]) this._lo[i] = p[i]; if (p[i] > this._hi[i]) this._hi[i] = p[i]; } if (T.q) { _v.set(p[0], p[1], p[2]).applyQuaternion(T.q); return [_v.x + T.x, _v.y + T.y, _v.z + T.z]; } return [p[0] + T.x, p[1] + T.y, p[2] + T.z]; }
  // 多角形1枚。pts:部品ローカル。uv:null=実寸で自動。k:{e:[縁を出すか], fan:中心扇, d:decal, duv}
  _face(L, uv, col, tile, k = {}) {
    let pts = L.map(p => this._w(p)); if (pts.length === 4 && !uv) { pts = pts.filter((p, i) => len(sub(p, pts[(i + 1) % 4])) > 1e-4); if (pts.length < 3) return; } if (k.flip) { pts.reverse(); if (uv) { const u = []; for (let i = uv.length - 2; i >= 0; i -= 2) u.push(uv[i], uv[i + 1]); uv = u; } }
    const n = newell(pts), c = this.colors[col] || this.colors.P, m = this.mirror ? -1 : 1, base = this.pos.length / 3, N = pts.length, em = Math.max(c.r, c.g, c.b) > 1.05 ? 1 : 0, gl = k.gl ?? GLOSS[col] ?? .3, fan = N > 4 && k.fan;
    const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]), U = ax > ay && ax > az ? 2 : 0, V = ay >= ax && ay > az ? 2 : 1, dn = this.den;
    const put = (p, i, e) => {
      this.pos.push(p[0] * m, p[1], p[2]); this.nor.push(n[0] * m, n[1], n[2]); this.col.push(c.r, c.g, c.b); this.bone.push(this.b); this.pid.push(this.prims.length);
      for (let j = 0; j < 4; j++) this.edge.push(e[j] ?? FAR); this.mat.push(1, gl, em, k.d ? 1 : 0);
      if (k.duv) this.duv.push(k.duv[i * 2] * dn / 4 + this.ox, k.duv[i * 2 + 1] * dn / 4 + this.oy); else this.duv.push(p[U] * dn / 4 + this.ox, p[V] * dn / 4 + this.oy);
      let u, v, t = tile; if (uv) { u = uv[i * 2]; v = uv[i * 2 + 1]; if (this.mirror && !k.keep) u = 1 - u; } else if (t === TILE.PAINT) { u = Math.min(.985, Math.max(.015, p[U] * m / 8 * dn + .5 + this.ox * .1)); v = Math.min(.985, Math.max(.015, p[V] / 8 * dn + .5)); this.uv.push(u / 2, v / 2); return; } else { u = v = .5; t = TILE.PLAIN; }
      const g = .03; u = g + u * (1 - 2 * g); v = g + v * (1 - 2 * g); this.uv.push((t % 4 + u) / 4, 1 - (Math.floor(t / 4) + 1 - v) / 4);
    };
    if (fan) { const cc = [0, 1, 2].map(j => pts.reduce((s, p) => s + p[j], 0) / N), r = lineDist(cc, pts[0], pts[1]) * dn; pts.forEach((p, i) => put(p, i, [k.noe ? FAR : 0])); put(cc, 0, [k.noe ? FAR : r]); for (let i = 0; i < N; i++) this._tri(base + N, base + i, base + (i + 1) % N); return; }
    for (let i = 0; i < N; i++) { const e = [FAR, FAR, FAR, FAR]; if (N <= 4 && !k.noe && !em) for (let j = 0; j < N; j++) if (!k.e || k.e[j] !== 0) e[j] = Math.min(FAR, lineDist(pts[i], pts[j], pts[(j + 1) % N]) * dn); put(pts[i], i, e); }
    for (let i = 1; i < N - 1; i++) this._tri(base, base + i, base + i + 1);
  }
  _tri(a, b, c) { this.mirror ? this.idx.push(a, c, b) : this.idx.push(a, b, c); }
  hexa(c, col, tile = 0, faceTiles) { for (let f = 0; f < 6; f++) { const t = faceTiles && faceTiles[f] ? faceTiles[f][0] : tile, cl = (faceTiles && faceTiles[f] && faceTiles[f][1]) || col; this._face(FACES[f].map(i => c[i]), t < 2 || t === 4 ? null : UVS[f], cl, t === 0 ? 4 : t, { d: t === 2 || t === 3 || t > 9 }); } return this; }
  // 箱: 中心(x,y,z) サイズ(w,h,d)。o.t:{a:'y',s:[sx,sz],o:[ox,oz]}で+側の面を縮小/移動、o.r:回転(度)、o.f:面ごとの[タイル,色]
  box(x, y, z, w, h, d, col = 'P', o = {}) {
    const t = o.t, c = []; this._begin(x, y, z, o.r);
    for (let i = 0; i < 8; i++) {
      let X = (i & 1 ? .5 : -.5) * w, Y = (i & 2 ? .5 : -.5) * h, Z = (i & 4 ? .5 : -.5) * d;
      if (t) { const s = t.s, f = t.o || [0, 0];
        if (t.a === 'y' && i & 2) { X = X * s[0] + f[0]; Z = Z * s[1] + f[1]; } else if (t.a === '-y' && !(i & 2)) { X = X * s[0] + f[0]; Z = Z * s[1] + f[1]; }
        else if (t.a === 'z' && i & 4) { X = X * s[0] + f[0]; Y = Y * s[1] + f[1]; } else if (t.a === '-z' && !(i & 4)) { X = X * s[0] + f[0]; Y = Y * s[1] + f[1]; }
        else if (t.a === 'x' && i & 1) { Y = Y * s[0] + f[0]; Z = Z * s[1] + f[1]; } else if (t.a === '-x' && !(i & 1)) { Y = Y * s[0] + f[0]; Z = Z * s[1] + f[1]; } }
      c.push([X, Y, Z]);
    }
    this.hexa(c, col, o.tile ?? (col === 'P' ? TILE.PAINT : TILE.PANEL), o.f); return this._end();
  }
  // 円柱/円錐: axis方向にlen、r1(始点)→r2(終点)。o.inv=内側を向いた筒(ノズル内部)
  cyl(x, y, z, r1, r2, ln, axis = 'y', col = 'D', n = 8, o = {}) {
    const a = [], b = [], N = [], T = o.tile ?? TILE.PLAIN, auto = T < 2 || T === 4; this._begin(x, y, z, o.r);
    const P = (r, k, t) => { const c = Math.cos(t) * r, s = Math.sin(t) * r; return axis === 'y' ? [s, k, c] : axis === 'z' ? [c, s, k] : [k, c, s]; };
    for (let i = 0; i < n; i++) { const t = (i + .5) / n * Math.PI * 2; a.push(P(r1, -ln / 2, t)); b.push(P(r2, ln / 2, t)); N.push(t); }
    const R = Math.max(r1, r2) * Math.PI * 2;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n, q = i / n * R, w = (i + 1) / n * R; this._face([a[i], a[j], b[j], b[i]], auto ? null : [i / n, 0, (i + 1) / n, 0, (i + 1) / n, 1, i / n, 1], col, auto ? (col === 'P' ? 1 : 4) : T, { duv: [q, 0, w, 0, w, ln, q, ln], e: [1, 0, 1, 0], flip: o.inv, gl: o.gl, noe: n < 6 && !this.detail }); }
    if (!o.inv && n > 5) this._smooth(this._s, 62);
    if (r2 > .01 && !o.open && o.cap2 !== 0) this._face(b, null, o.cap2 || col, 4, { fan: n > 4 && this.lv > 0 && !!o.fan, noe: 1 });
    if (r1 > .01 && !o.open && o.cap1 !== 0) this._face([...a].reverse(), null, o.cap1 || col, 4, { fan: n > 4 && this.lv > 0 && !!o.fan, noe: 1 });
    return this._end(0, !o.inv && !o.ghost);
  }
  // 断面を軸に沿ってつなぐロフト。secs:[[位置,幅,高さ,ox,oy,面取り上,面取り下],...]
  // 軸z:幅=x高さ=y / 軸y:幅=x高さ=z(T=前) / 軸x:幅=z高さ=y。o.f:{T:'色'|[タイル,色]|0} o.sc:[区間ごとの色] o.sm:平滑角
  loft(axis, p, secs, col = 'P', o = {}) {
    if (secs[secs.length - 1][0] < secs[0][0]) { secs = [...secs].reverse(); if (o.sc) o = { ...o, sc: [...o.sc].reverse() }; }
    const lim = o.sm ? 0 : this.lv === 0 ? .8 : this.lv === 1 ? .36 : 0, mw = lim ? Math.max(...secs.map(s => Math.min(s[1], s[2]))) * (this.den > 1 ? 1.4 : 1) : 9; if (this.lv === 0 && secs.length > 3 && !o.sc && !o.sm && mw < 1.05) secs = secs.filter((_, i) => i !== 1);
    const oct = !o.sq && mw >= lim && secs.some(s => s[5] > 0), M = axis === 'z' ? (u, v, k) => [u, v, k] : axis === 'y' ? (u, v, k) => [u, k, v] : (u, v, k) => [k, v, u], flip = axis !== 'z', rd = oct && o.cv && this.lv === 2, names = rd ? FN12 : oct ? FN8 : FN4, n = names.length, cv = oct && o.cv;
    this._begin(p[0], p[1], p[2], o.r);
    const rings = secs.map(s => { const [k, w0, h0, ox = 0, oy = 0, c0 = 0, b0 = c0] = s, w = w0 / 2, h = h0 / 2, c = Math.min(c0, w * .98, h * .98), b = Math.min(b0, w * .98, h * .98), q = rd ? [[w, -h + b], [w, h - c], [w - c * .293, h - c * .293], [w - c, h], [-w + c, h], [-w + c * .293, h - c * .293], [-w, h - c], [-w, -h + b], [-w + b * .293, -h + b * .293], [-w + b, -h], [w - b, -h], [w - b * .293, -h + b * .293]] : oct ? [[w, -h + b], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + b], [-w + b, -h], [w - b, -h]] : [[w, -h], [w, h], [-w, h], [-w, -h]]; return q.map(e => M(e[0] + ox, e[1] + oy, k)); });
    const nrm = []; for (let s = 0; s < rings.length - 1; s++) nrm.push(names.map((_, i) => { const j = (i + 1) % n; return newell([rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i]]); }));
    for (let s = 0; s < rings.length - 1; s++) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, f = o.f && o.f[names[i]]; if (f === 0) continue; const cl = (Array.isArray(f) ? f[1] : f) || (o.sc && o.sc[s]) || col, tl = Array.isArray(f) ? f[0] : cl === 'P' ? TILE.PAINT : TILE.PLAIN;
      const e0 = s === 0 || dot(nrm[s][i], nrm[s - 1][i]) < .95, e2 = s === rings.length - 2 || dot(nrm[s][i], nrm[s + 1][i]) < .95, lg = !o.sm && !cv;
      this._face([rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i]], tl === TILE.PAINT || tl === TILE.PLAIN ? null : FIT, cl, tl, { flip, e: flip ? [e2 ? 1 : 0, lg ? 1 : 0, e0 ? 1 : 0, lg ? 1 : 0] : [e0 ? 1 : 0, lg ? 1 : 0, e2 ? 1 : 0, lg ? 1 : 0], d: tl === 2 || tl === 3 || tl > 9 });
    }
    if (o.sm || cv) this._smooth(this._s, o.sm || 52);
    const cap = (r, k, fl) => { if (k === 0) return; const cc = (Array.isArray(k) ? k[1] : k) || col, ct = Array.isArray(k) ? k[0] : 4; this._face(r, null, cc, cc === 'P' && ct === 4 ? 1 : ct, { flip: fl, noe: 1 }); };
    const L = secs[secs.length - 1], S = secs[0]; if (L[1] > .05 && L[2] > .05) cap(rings[rings.length - 1], o.end, flip); if (S[1] > .05 && S[2] > .05) cap(rings[0], o.start, !flip); return this._end();
  }
  // 装甲板: 面dirの上に w×h の台形プレート(厚みth、縁の傾斜in)。o.r回転, o.t:[上辺の縮小, 上辺のずれ], o.f:天面の[タイル,色]
  pl(dir, x, y, z, w, h, th, ins, col = 'P', o = {}) {
    const [n, u, v] = DIR[dir], t = o.t || [1, 0], q = (a, b, c) => [u[0] * a + v[0] * b + n[0] * c, u[1] * a + v[1] * b + n[1] * c, u[2] * a + v[2] * b + n[2] * c]; this._begin(x, y, z, o.r);
    const w2 = w / 2, h2 = h / 2, A = [q(-w2, -h2, 0), q(w2, -h2, 0), q(w2 * t[0] + t[1], h2, 0), q(-w2 * t[0] + t[1], h2, 0)], i = ins, B = [q(-w2 + i, -h2 + i, th), q(w2 - i, -h2 + i, th), q(w2 * t[0] - i + t[1], h2 - i, th), q(-w2 * t[0] + i + t[1], h2 - i, th)];
    const sc = o.side || col, st = sc === 'P' ? 1 : 4; for (let k = 0; k < 4; k++) { const j = (k + 1) % 4; this._face([A[k], A[j], B[j], B[k]], null, sc, st, { e: [0, 1, 1, 1] }); }
    const f = o.f, tl = f ? f[0] : col === 'P' ? 1 : 4; this._face(B, tl === 1 || tl === 4 ? null : FIT, f ? f[1] : col, tl, { d: tl === 2 || tl === 3 || tl > 9 }); return this._end();
  }
  // デカール(文字・エンブレム・注意書き)。地の色colの上にタイルの絵を重ねる
  decal(dir, x, y, z, w, h, tile, col = 'P', o = {}) { const [n, u, v] = DIR[dir], q = (a, b) => [u[0] * a + v[0] * b + n[0] * .012, u[1] * a + v[1] * b + n[1] * .012, u[2] * a + v[2] * b + n[2] * .012]; this._begin(x, y, z, o.r); const s = o.t ?? 1; this._face([q(-w / 2, -h / 2), q(w / 2, -h / 2), q(w / 2 * s, h / 2), q(-w / 2 * s, h / 2)], this.mirror ? [1, 0, 0, 0, 0, 1, 1, 1] : FIT, col, tile, { d: 1, noe: 1, keep: 1 }); return this._end(0, false); }
  // 多角形の押し出し。plane:'xz'(翼) 'yz'(側面形: 座標は[z,y]) 'xy'。bev=縁の面取り幅。o.knife=刃のように薄い縁 o.th2(u)=厚みの倍率
  ext(plane, p, pts, th, col = 'P', bev = .08, o = {}) {
    let A = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; A += a[0] * b[1] - b[0] * a[1]; } if (A < 0) pts = [...pts].reverse(); const n = pts.length, flip = plane !== 'xy';
    const M = plane === 'xy' ? (u, v, k) => [u, v, k] : plane === 'xz' ? (u, v, k) => [u, k, v] : (u, v, k) => [k, v, u]; this._begin(p[0], p[1], p[2], o.r);
    const ins = pts.map((q, i) => { const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n]; let e1 = [q[0] - a[0], q[1] - a[1]], e2 = [b[0] - q[0], b[1] - q[1]]; const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1; e1 = [e1[0] / l1, e1[1] / l1]; e2 = [e2[0] / l2, e2[1] / l2]; let nx = -(e1[1] + e2[1]), ny = e1[0] + e2[0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l; const co = Math.max(.42, -e1[1] * nx + e1[0] * ny), d = Math.min(bev / co, l1 * .45, l2 * .45); return [q[0] + nx * d, q[1] + ny * d]; });
    const f = o.th2 || (() => 1), h = th / 2, wall = o.knife ? 0 : Math.max(0, h - Math.min(bev, h * .8)), mid = i => M(pts[i][0], pts[i][1], wall * f(pts[i][0])), low = i => M(pts[i][0], pts[i][1], -wall * f(pts[i][0])), top = i => M(ins[i][0], ins[i][1], h * f(ins[i][0])), bot = i => M(ins[i][0], ins[i][1], -h * f(ins[i][0])), ec = o.ec || col, et = ec === 'P' ? 1 : 4;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (o.skip && o.skip(pts[i], pts[j])) continue; const c = o.le && o.le(pts[i], pts[j]) || ec, t = c === 'P' ? 1 : 4; if (wall > 0) this._face([low(i), low(j), mid(j), mid(i)], null, c, t, { flip, e: flip ? [1, 0, 1, 0] : [1, 0, 1, 0] }); this._face([mid(i), mid(j), top(j), top(i)], null, c, t, { flip, e: [1, 0, 1, 0] }); if (!o.nb) this._face([bot(i), bot(j), low(j), low(i)], null, c, t, { flip, e: [1, 0, 1, 0] }); }
    const tri = n <= 4 ? null : THREE.ShapeUtils.triangulateShape(ins.map(q => new THREE.Vector2(q[0], q[1])), []), side = (g, fl, cc) => { const t = cc === 'P' ? 1 : 4; if (!tri) this._face(ins.map((_, i) => g(i)), null, cc, t, { flip: fl, noe: 1 }); else for (const r of tri) this._face(r.map(g), null, cc, t, { flip: fl, noe: 1 }); };
    side(top, flip, o.top || col); if (!o.nb) side(bot, !flip, o.bot || col); return this._end();
  }
  // Blenderで作った部品を置く。o: x,y,z 位置 / s:[sx,sy,sz] 拡縮 / r 回転(度) / map:{元の色:置き換える色}
  mesh(name, o = {}) {
    const M = part(name, o.lv ?? this.mlv ?? this.lv), S = o.s || [1, 1, 1], m = this.mirror ? -1 : 1, dn = this.den, seen = new Map(), v = new THREE.Vector3(), V = [], F = []; this._begin(o.x || 0, o.y || 0, o.z || 0, o.r); const T = this.T, pid = this.prims.length;
    for (let i = 0; i < M.n; i++) { V.push(this._w([M.pos[i * 3] * S[0], M.pos[i * 3 + 1] * S[1], M.pos[i * 3 + 2] * S[2]])); v.set(M.nor[i * 3] / S[0], M.nor[i * 3 + 1] / S[1], M.nor[i * 3 + 2] / S[2]).normalize(); if (T.q) v.applyQuaternion(T.q); F.push([v.x, v.y, v.z]); }
    for (let t = 0; t < M.idx.length; t += 3) {
      const I = [M.idx[t], M.idx[t + 1], M.idx[t + 2]], n = cross(sub(V[I[1]], V[I[0]]), sub(V[I[2]], V[I[0]])), ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]), U = ax > ay && ax > az ? 2 : 0, W = ay >= ax && ay > az ? 2 : 1;
      this._tri(...I.map(i => { const k = i * 9 + U * 3 + W; let j = seen.get(k); if (j !== undefined) return j; seen.set(k, j = this.pos.length / 3); const p = V[i], q = F[i], cl = o.map && o.map[M.col[i]] || M.col[i], c = this.colors[cl] || this.colors.P, em = Math.max(c.r, c.g, c.b) > 1.05 ? 1 : 0, e = M.bev[i] ? 0 : FAR;
        this.pos.push(p[0] * m, p[1], p[2]); this.nor.push(q[0] * m, q[1], q[2]); this.col.push(c.r, c.g, c.b); this.bone.push(this.b); this.pid.push(pid); this.edge.push(e, FAR, FAR, FAR); this.mat.push(1, GLOSS[cl] ?? .3, em, 0); this.bao[j] = .3 + .7 * M.ao[i]; this.duv.push(p[U] * dn / 4 + this.ox, p[W] * dn / 4 + this.oy);
        if (cl === 'P') this.uv.push(Math.min(.985, Math.max(.015, p[U] * m / 8 * dn + .5)) / 2, Math.min(.985, Math.max(.015, p[W] / 8 * dn + .5)) / 2); else this.uv.push((TILE.PLAIN % 4 + .5) / 4, 1 - (Math.floor(TILE.PLAIN / 4) + .5) / 4); return j; }));
    }
    return this._end(0, false);
  }
  // 折れ線に沿った配管
  pipe(pts, r, col = 'M', n = 5) {
    this._begin(0, 0, 0); let pr = null; const up = new THREE.Vector3(), d = new THREE.Vector3(), a = new THREE.Vector3(), c = new THREE.Vector3();
    pts.forEach((p, i) => { const q = pts[Math.min(i + 1, pts.length - 1)], o = pts[Math.max(i - 1, 0)]; d.set(q[0] - o[0], q[1] - o[1], q[2] - o[2]).normalize(); if (!i) { up.set(.13, 1, .21); if (Math.abs(up.dot(d)) > .95) up.set(1, .1, 0); } a.crossVectors(up, d).normalize(); c.crossVectors(d, a).normalize(); up.copy(c); const ring = []; for (let k = 0; k < n; k++) { const t = k / n * Math.PI * 2, x = Math.cos(t) * r, y = Math.sin(t) * r; ring.push([p[0] + a.x * x + c.x * y, p[1] + a.y * x + c.y * y, p[2] + a.z * x + c.z * y]); } if (pr) for (let k = 0; k < n; k++) { const j = (k + 1) % n; this._face([pr[k], pr[j], ring[j], ring[k]], null, col, 4, { noe: 1 }); } pr = ring; });
    return this._end(80, false);
  }
  // 翼(旧仕様): 付け根[z前,z後]から翼端[z前,z後]まで。+X方向に伸びる
  wing(x0, y0, zf, zr, span, dy, tf, tr, th, col = 'P', top = TILE.PAINT, topCol) {
    const h = th / 2, t = h * .35; this._begin(0, 0, 0);
    this.hexa([[x0, y0 - h, zr], [x0 + span, y0 + dy - t, tr], [x0, y0 + h, zr], [x0 + span, y0 + dy + t, tr], [x0, y0 - h, zf], [x0 + span, y0 + dy - t, tf], [x0, y0 + h, zf], [x0 + span, y0 + dy + t, tf]], col, col === 'P' ? TILE.PAINT : 4, [0, 0, [top, topCol], 0, 0, 0]); return this._end();
  }
  // 部品同士の近さから頂点AOを計算
  _ao() {
    const by = {}; this.prims.forEach((p, i) => { if (p) (by[p.b] || (by[p.b] = [])).push(i); }); const P = this.pos, N = this.nor, S = this.lv > 0 ? [[.1, .2], [.28, .16], [.6, .1]] : [[.14, .24], [.5, .16]], v = new THREE.Vector3();
    for (let i = 0; i < this.pid.length; i++) {
      const L = by[this.bone[i]]; if (!L || this.mat[i * 4 + 2]) continue; const me = this.pid[i]; let o = 0;
      for (let k = 0; k < S.length; k++) { const d = S[k][0] / this.den * (this.den > 1 ? 1.6 : 1), x = P[i * 3] + N[i * 3] * d, y = P[i * 3 + 1] + N[i * 3 + 1] * d - d * .12, z = P[i * 3 + 2] + N[i * 3 + 2] * d; for (const q of L) { if (q === me) continue; const p = this.prims[q]; v.set(x * p.m - p.x, y - p.y, z - p.z); if (p.q) v.applyQuaternion(p.q); if (Math.abs(v.x - p.c[0]) < p.h[0] && Math.abs(v.y - p.c[1]) < p.h[1] && Math.abs(v.z - p.c[2]) < p.h[2]) { o += S[k][1]; break; } } }
      if (N[i * 3 + 1] < -.5) o += .1; this.mat[i * 4] = Math.max(.32, (1 - o * 1.35 * (this.bao[i] === undefined ? 1 : .4)) * (this.bao[i] ?? 1));
    }
  }
  // 他の部品の内側に完全に埋まった三角形を捨てる(箱を0.74倍に縮めて安全側に判定)
  _cull() {
    const by = {}, P = this.pos, v = new THREE.Vector3(), out = []; this.prims.forEach((p, i) => { if (p) (by[p.b] || (by[p.b] = [])).push(i); });
    const inside = (p, x, y, z) => { v.set(x * p.m - p.x, y - p.y, z - p.z); if (p.q) v.applyQuaternion(p.q); return Math.abs(v.x - p.c[0]) < p.h[0] * .74 && Math.abs(v.y - p.c[1]) < p.h[1] * .8 && Math.abs(v.z - p.c[2]) < p.h[2] * .74; };
    for (let t = 0; t < this.idx.length; t += 3) { const a = this.idx[t], b = this.idx[t + 1], c = this.idx[t + 2], me = this.pid[a]; let hid = false; for (const q of by[this.bone[a]] || []) { if (q === me) continue; const p = this.prims[q]; if (inside(p, P[a * 3], P[a * 3 + 1], P[a * 3 + 2]) && inside(p, P[b * 3], P[b * 3 + 1], P[b * 3 + 2]) && inside(p, P[c * 3], P[c * 3 + 1], P[c * 3 + 2])) { hid = true; break; } } if (!hid) out.push(a, b, c); }
    this.idx = out;
  }
  // 体型: ボーン番号→[sx,sy,sz]。AO計算後に頂点を拡縮し、法線と縁の距離も合わせる
  _warp() {
    const W = this.warp; if (!W) return; for (let i = 0; i < this.bone.length; i++) { const w = W[this.bone[i]]; if (!w) continue; const j = i * 3; let x = this.nor[j] / w[0], y = this.nor[j + 1] / w[1], z = this.nor[j + 2] / w[2]; const l = Math.hypot(x, y, z) || 1; this.nor[j] = x / l; this.nor[j + 1] = y / l; this.nor[j + 2] = z / l; for (let k = 0; k < 3; k++) this.pos[j + k] *= w[k]; }
  }
  build(skinned = false, rich = true) {
    const g = new THREE.BufferGeometry(), F = (n, a, s) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s)), n = this.bone.length; F('position', this.pos, 3); F('color', this.col, 3); F('uv', this.uv, 2);
    if (rich) {
      this._cull(); this._ao(); this._warp(); const nn = new Int8Array(n * 4), mm = new Uint8Array(n * 4); for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) nn[i * 4 + j] = Math.round(this.nor[i * 3 + j] * 127); for (let i = 0; i < n * 4; i++) mm[i] = Math.round(this.mat[i] * 255);
      g.setAttribute('normal', new THREE.BufferAttribute(nn, 4, true)); g.setAttribute('aE', new THREE.Float16BufferAttribute(this.edge, 4)); g.setAttribute('aD', new THREE.Float16BufferAttribute(this.duv, 2)); g.setAttribute('aM', new THREE.BufferAttribute(mm, 4, true));
    } else F('normal', this.nor, 3);
    g.setIndex(this.idx);
    if (skinned) { const si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4); for (let i = 0; i < n; i++) { si[i * 4] = this.bone[i]; sw[i * 4] = 255; } g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true)); }
    g.computeBoundingSphere(); g.userData.tris = this.idx.length / 3; return g;
  }
}
// P主色 Q主色(暗) S副色 A差し色 D骨格 F骨格(明) M金属 N焼けた金属 K黒 C風防 / 発光: G噴射口 B青 R赤 Y黄
export const mkColors = (p, s, a) => { const c = (h, k = 1) => new THREE.Color(h).multiplyScalar(k), hot = c(a); const mx = Math.max(hot.r, hot.g, hot.b, .01); hot.multiplyScalar(2.6 / mx); hot.r = Math.max(hot.r, .5); hot.g = Math.max(hot.g, .35); hot.b = Math.max(hot.b, .25); const Q = c(p); Q.lerp(c('#4a5058'), .3).multiplyScalar(.74); return { P: c(p), Q, S: c(s), A: c(a), D: c('#262a31'), F: c('#474d57'), M: c('#8f97a2'), H: c('#d3d9e0'), U: c('#70737b'), N: c('#5b4a44'), K: c('#0e1014'), C: c('#1d5f86'), G: hot, B: c('#4fd8ff', 3), R: c('#ff1a0a', 2.5), Y: c('#ffb040', 2.6), W: c('#ffffff') }; };

// ===== 共有ディテールテクスチャ(4m周期・タイリング) R:パネルライン G:板ごとの明暗 B:均等化ノイズ A:雨だれ汚れ =====
let detTex = null, detN = 0;
export function detailTex(n) {
  if (detTex && detN === n) return detTex; if (detTex) detTex.dispose(); detN = n; let sd = 90210; const rn = () => { sd = sd + 0x6D2B79F5 | 0; let t = Math.imul(sd ^ sd >>> 15, sd | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', { willReadFrequently: true }); x.scale(n / 512, n / 512); return x; }, L = mk(), G = mk(); L.fillStyle = '#fff'; L.fillRect(0, 0, 512, 512); G.fillStyle = '#808080'; G.fillRect(0, 0, 512, 512);
  const lw = n < 400 ? 2 : 1.5, leaf = (x, y, w, h) => {
    const t = 128 + (rn() - .5) * 34 | 0; G.fillStyle = `rgb(${t},${t},${t})`; const c = Math.min(w, h) > 60 && rn() < .5 ? 14 : 0, path = X => { X.beginPath(); X.moveTo(x, y); X.lineTo(x + w - c, y); X.lineTo(x + w, y + c); X.lineTo(x + w, y + h); X.lineTo(x, y + h); X.closePath(); }; path(G); G.fill();
    L.strokeStyle = 'rgba(0,0,0,.62)'; L.lineWidth = lw; path(L); L.stroke(); const r = rn();
    if (w > 44 && h > 44) {
      if (r < .3) { L.fillStyle = 'rgba(0,0,0,.5)'; const s = n < 400 ? 4 : 3; for (const [a, b] of [[9, 9], [w - 9, 9], [9, h - 9], [w - 9, h - 9]]) L.fillRect(x + a - s / 2, y + b - s / 2, s, s); }
      else if (r < .5) { const a = w * .22, b = h * .22; L.strokeStyle = 'rgba(0,0,0,.55)'; L.lineWidth = lw * .7; L.strokeRect(x + a, y + b, w - a * 2, h - b * 2); L.fillStyle = 'rgba(0,0,0,.55)'; L.fillRect(x + a + 5, y + h / 2 - 2, 7, 4); }
      else if (r < .64) { L.fillStyle = 'rgba(0,0,0,.72)'; const k = Math.min(5, h / 14 | 0); for (let i = 0; i < k; i++) L.fillRect(x + w * .25, y + h / 2 - k * 5 + i * 10, w * .5, 4); }
      else if (r < .74) { L.fillStyle = 'rgba(0,0,0,.45)'; for (let i = 10; i < w - 6; i += 14) L.fillRect(x + i, y + 7, 3, 3); }
      else if (r < .82) { L.strokeStyle = 'rgba(0,0,0,.5)'; L.lineWidth = lw * .7; L.beginPath(); L.moveTo(x + 10, y + h * .5); L.lineTo(x + w * .5, y + h * .5); L.lineTo(x + w * .5 + 12, y + h * .5 - 12); L.lineTo(x + w, y + h * .5 - 12); L.stroke(); }
    }
  }, split = (x, y, w, h, d) => { const big = Math.max(w, h); if (big < 190 || Math.min(w, h) < 90 || d > 1 && big < 330 && rn() < .4) return leaf(x, y, w, h); const k = Math.round((.32 + rn() * .36) * (w > h ? w : h) / 8) * 8; if (w > h) { split(x, y, k, h, d + 1); split(x + k, y, w - k, h, d + 1); } else { split(x, y, w, k, d + 1); split(x, y + k, w, h - k, d + 1); } }; split(0, 0, 512, 512, 0);
  // タイリングする値ノイズを順位で均等化(しきい値がそのまま面積比になる)
  const noise = (oct) => { const f = new Float32Array(n * n); for (const [p, a] of oct) { const g = new Float32Array(p * p); for (let i = 0; i < g.length; i++) g[i] = rn(); for (let y = 0; y < n; y++) { const Y = y / n * p, j = Y | 0, v = Y - j, b = v * v * (3 - 2 * v), j2 = (j + 1) % p; for (let x = 0; x < n; x++) { const X = x / n * p, i = X | 0, u = X - i, s = u * u * (3 - 2 * u), i2 = (i + 1) % p; f[y * n + x] += a * ((g[j * p + i] * (1 - s) + g[j * p + i2] * s) * (1 - b) + (g[j2 * p + i] * (1 - s) + g[j2 * p + i2] * s) * b); } } } return f; };
  const B = noise([[5, 1], [11, .7], [23, .45], [57, .32], [128, .2]]), h = new Uint32Array(1024), lo = B.reduce((a, b) => Math.min(a, b), 9), hi = B.reduce((a, b) => Math.max(a, b), -9), q = v => Math.min(1023, (v - lo) / (hi - lo) * 1023 | 0); for (const v of B) h[q(v)]++; let s = 0; const cdf = h.map(v => { s += v; return s / B.length * 255; });
  const S = new Float32Array(n * n), sg = noise([[16, 1], [48, .8]]); for (let x = 0; x < n; x++) { let v = 0; for (let y = n * 2 - 1; y >= 0; y--) { v = Math.max(v * (1 - 3.4 / n), sg[(y % n) * n + x] > 1.16 ? .9 : 0); if (y < n) S[y * n + x] = v; } }
  const l = L.getImageData(0, 0, n, n).data, g = G.getImageData(0, 0, n, n).data, d = new Uint8Array(n * n * 4); for (let i = 0; i < n * n; i++) { d[i * 4] = l[i * 4]; d[i * 4 + 1] = g[i * 4]; d[i * 4 + 2] = cdf[q(B[i])]; d[i * 4 + 3] = 255 * S[i]; }
  detTex = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); detTex.wrapS = detTex.wrapT = THREE.RepeatWrapping; detTex.magFilter = THREE.LinearFilter; detTex.minFilter = THREE.LinearMipmapLinearFilter; detTex.generateMipmaps = true; detTex.anisotropy = 4; detTex.needsUpdate = true; return detTex;
}

// ===== 機体アトラス(4x4)。模様・エンブレム・マーキング =====
const atlasCache = new Map();
export function atlas(size, colors = ['#fff', '#888', '#f80'], pattern = 0, emblem = 0, marking = '') {
  const key = [size, ...colors, pattern, emblem, marking].join(); let t = atlasCache.get(key); if (t) { atlasCache.delete(key); atlasCache.set(key, t); return t; }
  const c = document.createElement('canvas'); c.width = c.height = size * 2; const x = c.getContext('2d'), T = size / 2;
  const tile = (i, fn, n = 1) => { x.save(); x.translate(i % 4 * T, Math.floor(i / 4) * T); x.beginPath(); x.rect(0, 0, T * n, T * n); x.clip(); x.scale(T / 64, T / 64); fn(); x.restore(); }, F = (s, a = 0, b = 0, w = 64, h = 64) => { x.fillStyle = s; x.fillRect(a, b, w, h); };
  for (const i of [0, 4, 6]) tile(i, () => F('#fff')); tile(1, () => { F('#fff'); drawPattern(x, pattern); });
  tile(8, () => { x.scale(2, 2); F('#fff'); drawPattern(x, pattern); }, 2);
  tile(2, () => drawEmblem(x, emblem, colors[2], colors[1]));
  const lum = new THREE.Color(colors[0]), dark = lum.r * .3 + lum.g * .6 + lum.b * .1 < .16, ink = dark ? '#dfe4ea' : '#1b1e24';
  tile(3, () => { if (!marking || marking === 'なし') { F(ink, 14, 24, 36, 5); F(ink, 14, 33, 22, 5); return; } x.fillStyle = ink; x.font = `900 ${marking.length > 2 ? 27 : 43}px "Arial Black",Impact,sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(marking, 32, 31, 60); F(colors[2], 8, 53, 48, 4); });
  tile(5, () => { F('#8a8a8a'); for (let i = 0; i < 6; i++) { F('#1a1a1a', 3, 3 + i * 10.4, 58, 6.4); F('#fff', 3, 9.4 + i * 10.4, 58, 1.6); } });
  tile(7, () => { F('#8a8a8a'); for (let i = 0; i < 8; i++) { F('#202020', i * 8, 0, 3.4, 64); F('#d8d8d8', i * 8 + 3.4, 0, 1.2, 64); } F('#444', 0, 14, 64, 4); F('#444', 0, 46, 64, 4); });
  tile(10, () => { x.strokeStyle = '#d33a24'; x.lineWidth = 3; x.beginPath(); x.moveTo(13, 6); x.lineTo(23, 24); x.lineTo(3, 24); x.closePath(); x.stroke(); F('#d33a24', 12, 12, 2.6, 7); F(ink, 28, 7, 33, 5); F(ink, 28, 15, 24, 3); F(ink, 28, 20, 30, 3); x.fillStyle = ink; x.font = '900 12px Arial,sans-serif'; x.fillText('NO STEP', 4, 42, 56); F('#d33a24', 4, 47, 56, 2.4); for (let i = 0; i < 9; i++) F(ink, 4 + i * 6.4, 53, 2 + i % 3, 7); });
  tile(11, () => { x.fillStyle = ink; x.font = '900 24px "Arial Black",Impact,sans-serif'; x.textAlign = 'center'; x.fillText('TW-' + ((key.length * 7 + (colors[0].charCodeAt(1) | 0)) % 90 + 10), 32, 30, 60); F(ink, 4, 38, 56, 2.5); x.font = '900 11px Arial,sans-serif'; x.fillText('ALTAIR 1st SQ', 32, 52, 56); });
  tile(14, () => { F('#e8b820'); x.fillStyle = '#17181b'; for (let i = -1; i < 5; i++) { x.beginPath(); x.moveTo(i * 18, 64); x.lineTo(i * 18 + 9, 64); x.lineTo(i * 18 + 41, 0); x.lineTo(i * 18 + 32, 0); x.fill(); } });
  tile(15, () => drawEmblem(x, 9, '#e6e0d2', '#8c1410'));
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; atlasCache.set(key, t);
  if (atlasCache.size > 32) for (const [k, v] of atlasCache) { if (!v.userData.refs) { v.dispose(); atlasCache.delete(k); break; } } return t;
}
export const holdTex = t => { t.userData.refs = (t.userData.refs || 0) + 1; return t; }, dropTex = t => { if (t) t.userData.refs = Math.max(0, (t.userData.refs || 0) - 1); };
function drawPattern(x, p) {
  const g = (v) => x.fillStyle = `rgb(${v},${v},${v})`;
  if (p === 1) { g(74); x.beginPath(); for (let i = -2; i < 5; i++) { const q = i * 16, w = i % 2 ? 3 : 7; x.moveTo(q, 64); x.lineTo(q + w, 64); x.lineTo(q + w + 24, 0); x.lineTo(q + 24, 0); x.closePath(); } x.fill(); }
  else if (p === 2) { let s = 7; const r = () => (s = (s * 73 + 41) % 251) / 251; for (let i = 0; i < 40; i++) { g([96, 150, 200][i % 3]); const X = r() * 64, Y = r() * 64, a = r() * 6, R = 3 + r() * 6; x.beginPath(); for (let k = 0; k < 9; k++) { const t = k / 9 * 6.283, q = R * (.55 + r() * .75); x.lineTo(X + Math.cos(t + a) * q * 1.5, Y + Math.sin(t + a) * q); } x.fill(); } }
  else if (p === 3) { let s = 3; const r = () => (s = (s * 91 + 17) % 241) / 241; for (let i = 0; i < 90; i++) { const X = (r() * 32 | 0) * 2, Y = (r() * 32 | 0) * 2; g([88, 140, 196][i % 3]); x.fillRect(X, Y, 6, 2); x.fillRect(X + 2, Y + 2, 6, 2); if (i % 2) x.fillRect(X - 2, Y - 2, 4, 2); } }
  else if (p === 4) { g(46); for (let i = 0; i < 9; i++) { const y = i * 7.4, l = i % 2 ? 1 : -1, a = l > 0 ? 64 : 0; x.beginPath(); x.moveTo(a, y); x.quadraticCurveTo(32, y + 5, 32 - l * 15, y + 3 - i % 3); x.quadraticCurveTo(32, y + 8, a, y + 4.4); x.fill(); } }
  else if (p === 5) { x.fillStyle = '#26262a'; for (let i = -2; i < 9; i++) for (const y of [12, 44]) { x.beginPath(); x.moveTo(i * 9, y + 8); x.lineTo(i * 9 + 4.5, y + 8); x.lineTo(i * 9 + 12.5, y); x.lineTo(i * 9 + 8, y); x.fill(); } }
  else if (p === 6) { let s = 11; const r = () => (s = (s * 57 + 29) % 239) / 239; for (let i = 0; i < 90; i++) { g(i % 4 ? 105 : 60); const q = r(); x.beginPath(); x.arc(r() * 64, r() * 64, .4 + q * q * 4.5, 0, 7); x.fill(); } }
  else if (p === 7) { for (let r = 0; r < 12; r++) for (let c = 0; c < 11; c++) { const X = c * 6.4 + (r % 2 ? 3.2 : 0), Y = r * 5.55; g([255, 205, 150, 235][(r * 7 + c * 5) % 4]); x.beginPath(); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + Math.PI / 6; x.lineTo(X + Math.cos(a) * 3.3, Y + Math.sin(a) * 3.3); } x.fill(); } }
}
function drawEmblem(x, e, a, b) {
  if (!e) return; x.save(); x.translate(32, 32); x.fillStyle = b; x.beginPath(); x.arc(0, 0, 28, 0, 7); x.fill(); x.lineWidth = 2; x.strokeStyle = a; x.beginPath(); x.arc(0, 0, 25.4, 0, 7); x.stroke(); x.fillStyle = a; x.strokeStyle = a; x.lineWidth = 4; x.beginPath();
  const poly = (p) => { x.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) x.lineTo(p[i], p[i + 1]); x.closePath(); x.fill(); };
  if (e === 1) poly([0, 12, -20, -8, -12, -8, -4, 0, 0, -14, 4, 0, 12, -8, 20, -8]);
  if (e === 2) { const p = []; for (let i = 0; i < 10; i++) { const r = i % 2 ? 8 : 20, t = i * Math.PI / 5 - Math.PI / 2; p.push(Math.cos(t) * r, Math.sin(t) * r); } poly(p); }
  if (e === 3) poly([0, -22, 4, -16, 4, 6, 11, 6, 11, 10, 3, 10, 3, 20, -3, 20, -3, 10, -11, 10, -11, 6, -4, 6, -4, -16]);
  if (e === 4) poly([-16, -16, -6, -8, 6, -8, 16, -16, 15, 2, 5, 16, 0, 20, -5, 16, -15, 2]);
  if (e === 5) poly([4, -22, -12, 4, -2, 4, -6, 22, 13, -6, 2, -6]);
  if (e === 6) poly([0, -18, 15, -12, 14, 6, 0, 20, -14, 6, -15, -12]);
  if (e === 7) { x.moveTo(0, -22); x.bezierCurveTo(16, -4, 18, 18, 0, 20); x.bezierCurveTo(-18, 18, -12, 2, -6, -2); x.bezierCurveTo(-4, 4, 2, 0, 0, -22); x.fill(); }
  if (e === 8) { x.arc(0, 0, 17, .6, 5.2); x.arc(8, -3, 13, 4.9, .9, true); x.fill(); }
  if (e === 9) { poly([0, -21, 5, -9, 20, -14, 13, 1, 17, 8, 7, 8, 0, 21, -7, 8, -17, 8, -13, 1, -20, -14, -5, -9]); x.fillStyle = b; x.beginPath(); x.arc(0, -1, 5, 0, 7); x.fill(); x.fillStyle = '#ff4030'; x.beginPath(); x.arc(0, -1, 2.6, 0, 7); x.fill(); }
  x.restore();
}
// ===== 機体マテリアル =====
// Lambertを土台に、縁の塗装はげ・パネルライン・汚れ・鏡面・疑似環境反射・リムライト・損傷を加える(テクスチャ2枚、損傷時のみ+1)
// m.userData.u = { dmg:{value:0..1}, glow:{value:発光倍率}, heat:{value} , sc:{value:実寸スケール} }
export function rigMaterial(map, det) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, map }), u = m.userData.u = { dmg: { value: 0 }, glow: { value: 1 }, wear: { value: 1 } };
  m.onBeforeCompile = s => {
    s.uniforms.uDet = { value: det || detailTex(512) }; s.uniforms.uDmg = u.dmg; s.uniforms.uGlow = u.glow; s.uniforms.uWear = u.wear;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aE; attribute vec2 aD; attribute vec4 aM; varying vec4 vE; varying vec2 vD; varying vec4 vM;').replace('#include <project_vertex>', '#include <project_vertex>\n vE = aE; vD = aD; vM = aM; gl_Position.z -= aM.w * .00025 * gl_Position.w;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D uDet; uniform float uDmg, uGlow, uWear; varying vec4 vE; varying vec2 vD; varying vec4 vM; float twGl, twHot, twMet;')
      .replace('#include <map_fragment>', `
      vec4 tm = texture2D(map, vMapUv), td = texture2D(uDet, vD); float sol = 1. - step(.5, vM.z);
      vec3 bc = vM.w > .5 ? mix(vColor.rgb, tm.rgb, tm.a) : vColor.rgb * tm.rgb; twGl = vM.y; twHot = 0.; twMet = 0.;
      if (sol > .5) {
        float metal = step(.6, twGl) * step(twGl, .9), glass = step(.9, twGl), pnt = 1. - glass; twMet = metal;
        bc *= mix(1., .42 + .58 * td.r, pnt * (1. - metal * .5)) * (1. + (td.g - .5) * .5 * pnt);
        float e = min(min(vE.x, vE.y), min(vE.z, vE.w)), px = fwidth(e) + .001, w = .012 + .026 * td.b * td.b;
        float ed = (1. - smoothstep(w * .5, w + px, e)) * clamp(.03 / px - .12, 0., 1.) * pnt;
        float gv = smoothstep(.034, .046, e) * (1. - smoothstep(.052, .066, e)) * clamp(.03 / px - .1, 0., 1.) * pnt; bc *= 1. - gv * .3;
        #ifdef RIG_FINE
        { // 近くで見ると分かる細かいパネル線・雨だれ・塗装むら。大きな面をおもちゃに見せない
          vec4 t2 = texture2D(uDet, vD * 2.17 + .21); float s1 = texture2D(uDet, vec2(vD.x * 1.35, vD.y * .11) + .13).b, big = texture2D(uDet, vD * .21 + .53).g;
          bc *= mix(1., .56 + .44 * t2.r, pnt * .75); bc *= 1. + (big - .5) * .34 * pnt; bc = mix(bc, bc * vec3(.60, .55, .50), smoothstep(.5, .82, s1) * .5 * pnt * uWear * (1. - metal * .5)); twGl *= mix(1., .62 + .6 * t2.b, pnt);
          vec2 pg = vD * vec2(2.6, 3.4); pg.x += step(1., mod(floor(pg.y), 2.)) * .5; vec2 pi = floor(pg), pf = abs(fract(pg) - .5), pw = fwidth(pg) + .012; float ph = fract(sin(dot(pi, vec2(41.3, 289.1))) * 4375.5), pk = clamp(.2 / max(pw.x, pw.y) - .6, 0., 1.) * pnt;
          float sm = max(smoothstep(.5 - pw.x, .5, pf.x), smoothstep(.5 - pw.y, .5, pf.y)); bc *= 1. + (ph - .5) * .2 * pk; twGl *= 1. + (fract(ph * 7.7) - .5) * .6 * pk; bc *= 1. - sm * .42 * pk; // 外板1枚ごとの差と継ぎ目
          float wr = smoothstep(.075, .01, e) * smoothstep(.60, .74, t2.b * .6 + td.b * .4) * uWear * pnt * pk; bc = mix(bc, vec3(.44, .45, .47) * (.7 + .5 * t2.r), wr * .5); twGl = mix(twGl, .72, wr); }
        #endif
        { float ly = dot(bc, vec3(.3, .59, .11)); bc = mix(vec3(ly), bc, mix(1., .87, pnt)); }
        float chip = ed * smoothstep(.5, .76, td.b) * uWear; bc = mix(bc, bc * 1.28 + .02, ed * .7); bc = mix(bc, vec3(.5, .52, .55), chip * .55); twGl = mix(twGl, .7, chip);
        float dirt = td.a * .3 * pnt + (1. - vM.x) * .35 * td.b; bc = mix(bc, bc * vec3(.4, .36, .32), dirt * uWear); twGl *= mix(1., (.55 + .45 * td.r) * (1. - dirt * .6), pnt);
        bc *= 1. - metal * (.42 + .16 * texture2D(uDet, vec2(vD.x * .35, vD.y * 7.)).b);
        if (uDmg > .01) {
          float nz = texture2D(uDet, vD * .31 + .37).b * .72 + td.b * .28, th = 1.02 - uDmg * .5, k = smoothstep(th - .1, th + .03, nz), pe = smoothstep(th + .06, th + .1, nz);
          bc = mix(bc, bc * .12 + vec3(.012, .01, .009), k * .92); bc = mix(bc, vec3(.17, .165, .16) * (.35 + .9 * td.r) * (.6 + td.g), pe); twMet *= 1. - k; twGl = mix(twGl, .1, k * (1. - pe)); twGl = mix(twGl, .55, pe);
          float rim = smoothstep(th + .03, th + .07, nz) * (1. - smoothstep(th + .08, th + .15, nz)); twHot = rim * .55 * smoothstep(.72, 1., uDmg) * smoothstep(.45, .7, texture2D(uDet, vD * .13 + .11).b) + pe * (1. - td.r) * .6 * smoothstep(.75, 1., uDmg);
        }
        bc *= .25 + .75 * vM.x;
      } else twGl = 0.;
      diffuseColor.rgb *= bc;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * (1. - sol) * uGlow * .62 + vec3(1.9, .42, .05) * twHot;')
      .replace('#include <opaque_fragment>', `
      { vec3 V = normalize(vViewPosition), N = normalize(normal); float nv = clamp(dot(N, V), 0., 1.), f = 1. - nv, fr = f * f; fr *= fr; float g2 = twGl * twGl, ao = vM.x * vM.x;
        float lit = clamp(dot(reflectedLight.directDiffuse, vec3(1.)) / (dot(diffuseColor.rgb, vec3(1.)) + .03) * 1.6, 0., 1.); vec3 tint = mix(vec3(1.), diffuseColor.rgb * 3.2 + .06, twMet); float mt = 1. - smoothstep(.02, .14, twGl), cl = smoothstep(.2, .34, twGl) * (1. - twMet);
        #if NUM_DIR_LIGHTS > 0
        { float nh = max(dot(N, normalize(V + directionalLights[0].direction)), 0.); float sh = mix(14., 110., g2); outgoingLight += directionalLights[0].color * tint * pow(nh, sh) * (.05 + .5 * g2 + .12 * twGl) * (.04 + fr * .3 + .5 * twGl) * (1. - mt) * (1. + twMet * 2.2) * lit; outgoingLight += directionalLights[0].color * pow(nh, 220.) * cl * .5 * lit; }
        #endif
        #if NUM_HEMI_LIGHTS > 0
        { float ry = dot(reflect(-V, N), hemisphereLights[0].direction); vec3 sk = hemisphereLights[0].skyColor, gd = hemisphereLights[0].groundColor; vec3 env = mix(gd * .55, sk, smoothstep(-.12, .3, ry)) + sk * .7 * exp(-abs(ry - .06) * 11.);
          vec3 chr = mix(gd * .3, sk * .55, smoothstep(-.05, .04, ry)) + sk * (1.9 * smoothstep(.3, .36, ry) * (1. - smoothstep(.56, .66, ry)) + .9 * exp(-abs(ry + .02) * 26.)); env = mix(env, chr, twMet);
          outgoingLight += env * tint * ao * (fr * (.16 + .5 * twGl) * (1. - mt) + g2 * .42 + twMet * .42) * (1. - step(.5, vM.z)); }
        #endif
      }
      #include <opaque_fragment>`);
  };
  if (G.q && G.q.name !== 'LOW') m.defines = { RIG_FINE: 1 }; m.customProgramCacheKey = () => 'twrig6' + (m.defines ? 'f' : ''); return m;
}
