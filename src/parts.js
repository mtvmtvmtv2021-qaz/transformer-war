// Blenderで作った部品データの展開。圧縮(deflate)された頂点・面を最初に使うときに1度だけ読み出す
import { HEAD, DATA } from './parts3d.js';
const COL = 'PQSADFMHUNKCGBRYW';
export function inflate(src, size) {
  const out = new Uint8Array(size); let p = 0, bb = 0, bn = 0, o = 0;
  const bits = n => { while (bn < n) { bb |= src[p++] << bn; bn += 8; } const v = bb & ((1 << n) - 1); bb >>>= n; bn -= n; return v; };
  const tree = L => { const cnt = new Uint16Array(16), off = new Uint16Array(16), sym = new Uint16Array(L.length); for (const l of L) cnt[l]++; cnt[0] = 0; for (let i = 1; i < 16; i++) off[i] = off[i - 1] + cnt[i - 1]; L.forEach((l, i) => { if (l) sym[off[l]++] = i; }); return { cnt, sym }; };
  const get = t => { let c = 0, f = 0, x = 0; for (let l = 1; l < 16; l++) { c |= bits(1); const n = t.cnt[l]; if (c - n < f) return t.sym[x + c - f]; x += n; f = (f + n) << 1; c <<= 1; } throw Error('parts: bad data'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LX = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0], DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], ORD = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  for (let last = 0; !last;) {
    last = bits(1); const ty = bits(2); let lt, dt;
    if (ty === 0) { bb = bn = 0; const n = src[p] | src[p + 1] << 8; p += 4; out.set(src.subarray(p, p + n), o); p += n; o += n; continue; }
    if (ty === 1) { lt = tree(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)); dt = tree(Array(30).fill(5)); }
    else { const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = Array(19).fill(0); for (let i = 0; i < nc; i++) cl[ORD[i]] = bits(3); const ct = tree(cl), L = []; while (L.length < nl + nd) { const s = get(ct); if (s < 16) L.push(s); else { const v = s === 16 ? L[L.length - 1] : 0; let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) L.push(v); } } lt = tree(L.slice(0, nl)); dt = tree(L.slice(nl)); }
    for (;;) { const s = get(lt); if (s < 256) out[o++] = s; else if (s === 256) break; else { const n = LB[s - 257] + bits(LX[s - 257]), d = get(dt), k = DB[d] + bits(d < 2 ? 0 : (d >> 1) - 1); for (let i = 0; i < n; i++, o++) out[o] = out[o - k]; } }
  }
  return out;
}
let P = null;
function load() {
  let nv = 0, ni = 0; for (const k in HEAD) for (const [, n, t] of HEAD[k]) { nv += n; ni += t * 3; }
  const s = atob(DATA), z = new Uint8Array(s.length); for (let i = 0; i < z.length; i++) z[i] = s.charCodeAt(i); const raw = inflate(z, nv * 11 + ni * 2); let q = 0;
  const d16 = (n, A) => { let v = 0; for (let i = 0; i < n; i++) A[i] = v = (v + raw[q + i] + (raw[q + n + i] << 8)) & 65535; q += n * 2; return A; }, X = [0, 1, 2].map(() => d16(nv, new Int16Array(nv))), B = []; for (let i = 0; i < 5; i++) { B.push(raw.subarray(q, q + nv)); q += nv; } const I = d16(ni, new Uint16Array(ni));
  P = {}; let v = 0, w = 0; for (const k in HEAD) P[k] = HEAD[k].map(([s, n, t]) => { const m = { n, pos: new Float32Array(n * 3), nor: new Float32Array(n * 3), ao: new Float32Array(n), bev: new Uint8Array(n), col: [], idx: I.subarray(w, w + t * 3) }; for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) { m.pos[i * 3 + c] = X[c][v + i] / 4000 * s; m.nor[i * 3 + c] = (B[c][v + i] << 24 >> 24) / 100; } m.ao[i] = (B[3][v + i] >> 4) / 15; m.bev[i] = B[3][v + i] & 1; m.col.push(COL[B[4][v + i]]); } v += n; w += t * 3; return m; });
}
export function part(name, lv) { if (!P) load(); return P[name][lv > 0 ? 1 : 0]; }
