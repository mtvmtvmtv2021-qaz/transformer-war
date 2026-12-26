// セーブデータと機体性能計算
import { G, clamp } from './core.js';
import { FMAP, PMAP, WMAP, SLOTS, FRAMES } from './data.js';
import { tuned, norm, isStd, MODMAP } from './tune.js';
const KEY = 'transformer-war', SLOT = n => `${KEY}-${n}`; const mem = {};
const store = { get(k) { try { const v = localStorage.getItem(k); return v ?? mem[k] ?? null; } catch { return mem[k] ?? null; } }, set(k, v) { mem[k] = v; try { localStorage.setItem(k, v); return true; } catch { return false; } }, del(k) { delete mem[k]; try { localStorage.removeItem(k); } catch { } } };
export const mkMech = id => { const f = FMAP[id]; return { id, parts: { ...f.parts }, up: {}, colors: [...f.colors], pattern: f.pattern, emblem: 1, marking: 1, weapons: [], cond: 1, pc: {} }; };
export function newSave(diff) { const m = mkMech('falcon'); m.weapons = ['br1', 'ml1', 'sb1', null, null]; return { v: 1, diff, cr: 3000, cur: 'falcon', mechs: { falcon: m }, parts: [], weapons: ['br1', 'ml1', 'sb1'], wlv: {}, pilots: ['rex', 'yui'], team: ['rex', 'yui'], done: [], captured: {}, kills: 0, time: 0, tune: {}, tset: {}, mods: {}, seen: [], chat: {}, side: [], best: {}, medals: [], lib: {}, freed: [], planet: 'verda', tod: .36, story: false, final: false, at: Date.now() }; }
const valid = s => s && s.v === 1 && s.mechs && s.mechs[s.cur] && Array.isArray(s.weapons);
export const Saves = {
  read(n) { for (const k of [SLOT(n), SLOT(n) + '-bak']) { const r = store.get(k); if (!r) continue; try { const s = JSON.parse(r); if (valid(s)) return fix(s); } catch { } } return null; },
  // 前回分を必ずバックアップしてから書く(書き込み途中の破損対策)
  write(n, s) { s.at = Date.now(); const o = store.get(SLOT(n)); if (o) store.set(SLOT(n) + '-bak', o); return store.set(SLOT(n), JSON.stringify(s)); },
  latest() { return ['auto', '1', '2', '3'].map(n => ({ n, s: this.read(n) })).filter(x => x.s).sort((a, b) => b.s.at - a.s.at)[0] || null; },
  settings() { try { return JSON.parse(store.get(KEY + '-cfg')) || {}; } catch { return {}; } }, saveSettings(o) { store.set(KEY + '-cfg', JSON.stringify(o)); }, persistent() { try { localStorage.setItem(KEY + '-t', '1'); localStorage.removeItem(KEY + '-t'); return true; } catch { return false; } },
};
export function fix(s) { for (const id in s.mechs) { if (!FMAP[id]) { delete s.mechs[id]; continue; } const m = s.mechs[id], d = mkMech(id); for (const k in d) if (m[k] === undefined) m[k] = d[k]; for (const { id: q } of SLOTS) if (!PMAP[m.parts[q]]) m.parts[q] = d.parts[q]; m.weapons = Array.from({ length: 5 }, (_, i) => WMAP[m.weapons[i]] ? m.weapons[i] : null); } s.captured ||= {}; s.wlv ||= {};
  const O = v => v && typeof v === 'object' && !Array.isArray(v) ? v : {}, L = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : []; if (!Array.isArray(s.seen)) s.seen = [...(s.done || [])]; // 以前のデータでは、見ていない会話が一度に流れないようにする
  s.seen = L(s.seen); s.side = L(s.side); s.medals = L(s.medals); s.chat = O(s.chat); s.best = O(s.best); s.lib = O(s.lib); for (const k in s.lib) s.lib[k] = L(s.lib[k]); s.freed = L(s.freed); if (typeof s.planet !== 'string') s.planet = 'verda'; const T = O(s.tune); s.tune = {}; for (const w in T) if (WMAP[w]) { const t = norm(w, T[w]); if (!isStd(t)) s.tune[w] = t; } const M = O(s.mods); s.mods = {}; for (const w in M) if (WMAP[w]) s.mods[w] = L(M[w]).filter(x => Object.hasOwn(MODMAP, x)); const Z = O(s.tset); s.tset = {}; for (const w in Z) if (WMAP[w] && Array.isArray(Z[w])) s.tset[w] = [0, 1, 2].map(i => Z[w][i] ? norm(w, Z[w][i]) : null);
  return s; }
export const mech = () => G.save.mechs[G.save.cur];
export function ownedParts(s = G.save) { const o = new Set(s.parts); for (const id in s.mechs) for (const k in FMAP[id].parts) o.add(FMAP[id].parts[k]); return o; }
export function addFrame(id) { if (G.save.mechs[id]) return; const m = mkMech(id); m.weapons = Array.from({ length: 5 }, (_, i) => { const w = FMAP[id].weapons[i]; return w && G.save.weapons.includes(w) ? w : null; }); if (!m.weapons.some(Boolean)) m.weapons[0] = 'br1'; let w = weight(m); for (let i = 4; i > 0 && w > stats(m).load; i--) if (m.weapons[i]) { m.weapons[i] = null; w = weight(m); } G.save.mechs[id] = m; }
// 調整を反映した武器の性能
export const wdef = id => tuned(id, G.save && G.save.tune && G.save.tune[id]);
export const weight = m => m.weapons.reduce((a, w) => a + (w ? wdef(w).wt : 0), 0);
export function stats(m) {
  const s = { ...FMAP[m.id].base }; let load = s.load; for (const { id } of SLOTS) { const p = PMAP[m.parts[id]]; for (const k in p.m) if (k === 'load') load += p.m.load; else s[k] *= p.m[k]; } const L = k => m.up[k] || 0;
  s.lock *= 1 + L('head') * .05; s.snipe *= 1 + L('head') * .03; s.hp *= 1 + L('torso') * .06; s.dmg = 1 + L('arms') * .05; s.melee *= 1 + L('arms') * .03; s.walk *= 1 + L('legs') * .04; s.quad *= 1 + L('legs') * .04; s.armor *= 1 + L('legs') * .03 + L('torso') * .03; s.fly *= 1 + L('engine') * .03; s.boost *= 1 + L('engine') * .06; s.turn *= 1 + L('wings') * .04; s.load = Math.round(load + L('legs') * 4);
  const k = 1 - .14 * clamp(weight(m) / s.load, 0, 1); s.fly *= k; s.walk *= k; s.quad *= .5 + k * .5; s.hp = Math.round(s.hp); s.armor = Math.round(s.armor); return s;
}
import { MARKINGS } from './data.js';
export function rigCfg(m) { const f = FMAP[m.id], w = m.weapons.map(x => x && WMAP[x]).filter(Boolean), main = w[0] ? w[0].cat : 0, sub = w.filter((x, i) => i > 0 && x.cat !== 7).sort((a, b) => b.wt - a.wt)[0]; return { hero: 1, gim: f.gim || '', parts: m.parts, colors: m.colors, pattern: m.pattern, emblem: m.emblem, marking: MARKINGS[m.marking] || '', scale: f.scale, main, sub: sub ? sub.cat : null }; }
export const repairCost = m => Math.round((1 - m.cond) * 1200 + Object.values(m.pc).filter(v => v <= 0).length * 150);
export { FRAMES };
