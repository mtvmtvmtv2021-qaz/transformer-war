// 武装の細かい調整。1つの武器につき「4つの配分・改造部品・弾の色」を持ち、性能表(WMAP)から実際に撃つ性能を作る
import { WMAP } from './data.js';
export const T_MAX = 3;
// key: [名前, 左端, 右端, 説明]
export const AXES = [
  ['p', '出力配分', '連射', '威力', '威力を上げると連射が落ちる'], ['m', '弾倉', '軽い弾倉', '大きい弾倉', '装弾数を増やすと再装填が遅くなる'],
  ['b', '銃身', '短い', '長い', '長いほど射程・弾速・集弾が伸び、威力は少し落ちる'], ['l', '重量', '重い', '軽い', '軽くすると機体が速くなり、威力は少し落ちる'],
];
export const MODS = [
  { id: 'rapid', name: '過給器', cr: 5000, desc: '連射 +14%。装弾数 -15%', ok: d => d.kind !== 'melee', f: d => { d.rps *= 1.14; d.mag *= .85; } },
  { id: 'drum', name: '大容量弾倉', cr: 4500, desc: '装弾数 +40%、予備弾 +25%。重量 +15%', ok: d => d.kind !== 'melee', f: d => { d.mag *= 1.4; if (d.res > 0) d.res *= 1.25; d.wt *= 1.15; } },
  { id: 'cool', name: '急速冷却器', cr: 5500, desc: '再装填の時間 -30%。威力 -4%', ok: d => d.kind !== 'melee', f: d => { d.rel *= .7; d.dmg *= .96; } },
  { id: 'focus', name: '集束レンズ', cr: 6000, desc: '射程 +20%、弾のばらつき -60%。連射 -8%', ok: d => d.kind === 'bolt' || d.kind === 'beam', f: d => { d.range *= 1.2; d.spread *= .4; d.rps *= .92; } },
  { id: 'twin', name: '二連装機構', cr: 9000, desc: '同時に2発撃つ。1発の威力 -46%、少しばらける', ok: d => d.kind === 'bolt' && d.n === 1, f: d => { d.n = 2; d.dmg *= .54; d.spread += .011; } },
  { id: 'pod', name: '増設ポッド', cr: 8000, desc: '誘導弾 +2発。全弾の合計威力 +10%、1発ずつは弱くなる。重量 +12%', ok: d => d.kind === 'missile', f: d => { d.dmg *= 1.1 * d.n / (d.n + 2); d.n += 2; d.wt *= 1.12; } },
  { id: 'pierce', name: '貫通加工', cr: 8000, desc: '光線が敵を貫通し、後ろの敵にも当たる。威力 -8%', ok: d => d.kind === 'beam' && !d.pierce, f: d => { d.pierce = true; d.dmg *= .92; } },
  { id: 'blast', name: '炸裂弾頭', cr: 8500, desc: '爆風の範囲 +40%。威力 -5%', ok: d => d.splash > 0, f: d => { d.splash *= 1.4; d.dmg *= .95; } },
  { id: 'edge', name: '高周波ブレード', cr: 6500, desc: '斬撃の威力 +10%。重量 +20%', ok: d => d.kind === 'melee', f: d => { d.dmg *= 1.1; d.wt *= 1.2; } },
  { id: 'reach', name: '延長刀身', cr: 6500, desc: '斬撃の届く距離 +25%。威力 -6%', ok: d => d.kind === 'melee', f: d => { d.range *= 1.25; d.dmg *= .94; } },
];
export const MODMAP = Object.fromEntries(MODS.map(m => [m.id, m]));
export const COLORS = [['標準の色', null], ['蒼', 0x3fa8ff], ['水色', 0x66f0ff], ['翠', 0x4dff9a], ['黄緑', 0xb8ff3f], ['金', 0xffd040], ['橙', 0xff8a30], ['紅', 0xff3a4a], ['桃', 0xff70c8], ['紫', 0xb06aff], ['白銀', 0xf2f6ff]];
export const PRESET = [['標準', {}], ['一撃重視', { p: 3, b: 1 }], ['連射重視', { p: -3, m: 2 }], ['遠距離', { p: 1, b: 3 }], ['長期戦', { m: 3 }], ['軽量', { l: 3, m: -1 }]];
export const axesOf = d => d.kind === 'melee' ? AXES.filter(a => a[0] === 'p' || a[0] === 'l') : AXES;
const int = v => Math.max(-T_MAX, Math.min(T_MAX, Math.round(+v) || 0));
// 不正な値を落として正しい形にする(古いセーブ・通信相手のデータ対策)
export function norm(id, t) { const d = WMAP[id], o = { p: 0, m: 0, b: 0, l: 0, x: '', c: 0 }; if (!d || !t) return o; for (const [k] of axesOf(d)) o[k] = int(t[k]); if (typeof t.x === 'string' && Object.hasOwn(MODMAP, t.x) && MODMAP[t.x].ok(d)) o.x = t.x; const c = Math.round(+t.c) || 0; o.c = COLORS[c] ? c : 0; return o; }
export const isStd = t => !t || !(t.p || t.m || t.b || t.l || t.x || t.c);
export const pack = t => isStd(t) ? '' : [t.p | 0, t.m | 0, t.b | 0, t.l | 0, t.x || '', t.c | 0].join();
export const unpack = s => { const a = String(s).slice(0, 40).split(','); return { p: a[0], m: a[1], b: a[2], l: a[3], x: a[4], c: a[5] }; };
const cache = new Map();
export function tuned(id, t) {
  const b = WMAP[id]; if (!b || !t) return b; const q = norm(id, typeof t === 'string' ? unpack(t) : t); if (isStd(q)) return b; const k = id + '|' + pack(q); let d = cache.get(k); if (d) return d;
  d = { ...b }; if (d.kind === 'melee') { d.dmg *= 1 + .04 * q.p; d.range *= 1 - .05 * q.p; } else { d.dmg *= 1 + .07 * q.p; d.rps /= 1 + .075 * q.p; d.mag *= 1 + .14 * q.m; d.rel *= 1 + .12 * q.m; d.range *= 1 + .07 * q.b; if (d.spd) d.spd *= 1 + .06 * q.b; d.spread *= 1 - .16 * q.b; d.dmg *= 1 - .018 * q.b; }
  d.wt *= 1 - .08 * q.l; d.dmg *= 1 - .02 * q.l; if (q.x) MODMAP[q.x].f(d); if (d.kind !== 'melee') d.mag = Math.max(1, Math.round(d.mag)); if (d.res > 0) d.res = Math.round(d.res); d.wt = Math.max(1, Math.round(d.wt)); d.range = Math.round(d.range); if (COLORS[q.c][1] !== null) d.col = COLORS[q.c][1]; d.tu = pack(q); if (cache.size > 300) cache.clear(); cache.set(k, d); return d;
}
