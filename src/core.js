// 共有コンテキストと数学ユーティリティ
import * as THREE from 'three';
export const G = {
  mode: 'boot',          // boot | title | base | cine | play
  paused: false, time: 0, dt: 0, frame: 0, tod: 0.4,
  scene: null, camera: null, renderer: null,
  units: [], player: null, allies: [], credits: 0,
  diff: null, q: null, mission: null, net: null, shake: 0, slow: 1,
};
export const TAU = Math.PI * 2, DEG = Math.PI / 180;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
export const approach = (a, b, s) => a < b ? Math.min(a + s, b) : Math.max(a - s, b);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
export const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
export const pick = a => a[(Math.random() * a.length) | 0];
export const chance = p => Math.random() < p;
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const fmt = n => Math.round(n).toLocaleString('ja-JP');
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 惑星の周回サイズ(この距離を進むと一周して戻る)
export const WORLD = 32768, HALF = WORLD / 2;
export const wrap = v => { v = (v + HALF) % WORLD; if (v < 0) v += WORLD; return v - HALF; };
export const near = (v, ref) => ref + wrap(v - ref);
export const FORM = { FIGHTER: 0, MECH: 1, QUAD: 2, VEHICLE: 3 };
export const FORM_NAME = ['戦闘機', '人型メカ', '四脚メカ', '車両'];

export const QUALITY = {
  low:    { name: 'LOW',    view: 1500, lod: [1, 2], px: .7,  shadow: 0,    parts: 350,  smoke: .35, boom: .5, tex: 128, prop: 480,  propCap: 500,  detail: false, aiHz: 5,  maxEnemy: 7,  proj: 160, aa: false, chunkMs: 3, rigFar: 3 },
  medium: { name: 'MEDIUM', view: 2300, lod: [1, 3], px: 1,   shadow: 1024, parts: 900,  smoke: .7,  boom: .8, tex: 256, prop: 850,  propCap: 1400, detail: true,  aiHz: 8,  maxEnemy: 10, proj: 240, aa: false, chunkMs: 5, rigFar: 2 },
  high:   { name: 'HIGH',   view: 3400, lod: [2, 4], px: 1.5, shadow: 2048, parts: 2200, smoke: 1,   boom: 1,  tex: 512, prop: 1300, propCap: 3200, detail: true,  aiHz: 12, maxEnemy: 14, proj: 320, aa: true,  chunkMs: 8, rigFar: 1 },
};
export const DIFF = {
  easy:   { name: 'EASY',   edmg: .5,  ehp: .75, rate: .75, tokens: 2, err: .05,  money: 1.0, desc: '敵の攻撃が弱く、物語と探索を楽しみたい人向け。' },
  normal: { name: 'NORMAL', edmg: 1,   ehp: 1,   rate: 1,   tokens: 3, err: .03,  money: 1.0, desc: '標準の難易度。変形と武器を使い分けて戦う。' },
  hard:   { name: 'HARD',   edmg: 1.6, ehp: 1.3, rate: 1.3, tokens: 5, err: .015, money: 1.35, desc: '帝国軍が本気で連携してくる。報酬は35%増し。' },
};
