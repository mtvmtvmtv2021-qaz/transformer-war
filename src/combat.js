// 弾・誘導弾・ビーム・格闘・範囲攻撃・攻撃予告。JSON化できるイベントとして扱い、オンラインでも同じ攻撃を再現する
import { tuned } from './tune.js';
import { G, V, clamp, lerp, rand, chance, near, damp, angDiff, smooth, FORM } from './core.js';
import { WMAP } from './data.js';
import { hurt, center, lowY, topY, hostile, onDodge, breakWeak, updateWrecks, clearWrecks } from './units.js';
const _a = V(), _b = V(), _d = V(), _h = V(), _c = V(), _m = V(), _k = V(), UPV = V(0, 1, 0); const pool = [], list = [], haz = [], arcs = []; const RED = 0xff2a20;
export const unitById = id => G.units.find(u => u.id === id);
const solid = (x, y, z) => y < G.world.height(x, z) || G.world.solid(x, y, z);
// 線分 a→b とユニットの交差(0..1、当たらなければ-1)
const BX = [0, 0, 0], BD = [0, 0, 0];
function slab(u, a, b, hx, hy, hz, oz) {
  const s = Math.sin(-u.yaw), c = Math.cos(-u.yaw), ax = a.x - u.pos.x, az = a.z - u.pos.z, bx = b.x - u.pos.x, bz = b.z - u.pos.z; BX[0] = ax * c + az * s; BX[1] = a.y - u.pos.y; BX[2] = -ax * s + az * c - oz; BD[0] = bx * c + bz * s - BX[0]; BD[1] = b.y - a.y; BD[2] = -bx * s + bz * c - oz - BX[2]; let t0 = 0, t1 = 1;
  for (let i = 0; i < 3; i++) { const h = i === 0 ? hx : i === 1 ? hy : hz, o = BX[i], d = BD[i]; if (Math.abs(d) < 1e-6) { if (Math.abs(o) > h) return -1; continue; } let p = (-h - o) / d, q = (h - o) / d; if (p > q) { const t = p; p = q; q = t; } if (p > t0) t0 = p; if (q < t1) t1 = q; if (t0 > t1) return -1; } return t0;
}
export function hitTest(u, a, b, pad = 0) {
  if (u.box) { const p = slab(u, a, b, u.box.x + pad, u.box.y + pad, u.box.z + pad, 0), q = slab(u, a, b, u.box.w + pad, 6 + pad, 14 + pad, -32); return p < 0 ? q : q < 0 ? p : Math.min(p, q); }
  const r = u.r + pad, dx = b.x - a.x, dz = b.z - a.z, fx = a.x - u.pos.x, fz = a.z - u.pos.z, A = dx * dx + dz * dz, lo = lowY(u) - pad - (u.form === 0 ? u.r * .4 : 0), hi = topY(u) + pad + (u.form === 0 ? u.r * .5 : 0); if (A < 1e-6) return fx * fx + fz * fz <= r * r && a.y >= lo && a.y <= hi ? 0 : -1;
  const B = fx * dx + fz * dz, C = fx * fx + fz * fz - r * r, D = B * B - A * C; if (D < 0) return -1; const q = Math.sqrt(D); let t = (-B - q) / A; const t2 = (-B + q) / A; if (t2 < 0 || t > 1) return -1; if (t < 0) t = 0; const tm = clamp(-B / A, t, 1), te = Math.min(1, t2); let y = a.y + (b.y - a.y) * t; if (y >= lo && y <= hi) return t; y = a.y + (b.y - a.y) * tm; if (y >= lo && y <= hi) return tm; y = a.y + (b.y - a.y) * te; return y >= lo && y <= hi ? te : -1;
}
// サーベル三段の性能: [倍率, 次までの秒, 判定の遅れ, 吹き飛ばし, 有効角]
const COMBO = [[1, .34, .12, 16, 1.3], [1.15, .36, .12, 20, 1.45], [2.1, .78, .19, 62, 1.9]];
const HO = { dir: null, splash: 0, blast: false, kb: 0 };
const opt = (dir, splash, kb) => { const o = { dir: dir ? { x: dir.x, y: dir.y, z: dir.z } : null }; if (splash) { o.splash = splash; o.blast = true; } if (kb) o.kb = kb; return o; };
// 衝撃波: 幅を一定にした細い光の輪(半径に比例させると地面全体が染まるため)
const swRing = (F, h) => { const k = clamp(1.15 - h.cr / h.r, .25, 1); const hx = h.c || 0xff7a30, cr = (hx >> 16) / 255, cg = (hx >> 8 & 255) / 255, cb = (hx & 255) / 255; if (F.gnd) { const w = Math.min(.6, 12 / h.cr); F.gnd.add(h.x, h.y + 1.4, h.z, h.cr, 0, 1 - w, 1, 0, cr * cr * 1.6, cg * cg * 1.6, cb * cb * 1.6, k); } F.ringNow(h.x, h.y + 1.2, h.z, h.cr, h.c || 0xff7a30, k * .14); };
export const Combat = {
  list, haz,
  clear() { while (list.length) pool.push(list.pop()); haz.length = 0; arcs.length = 0; clearWrecks(); },
  shift(dx, dz) { for (const p of list) { p.p.x += dx; p.p.z += dz; } for (const h of haz) { h.x += dx; h.z += dz; } arcs.length = 0; },
  // ---- 武器発射 ----
  tick(u, dt) { for (const w of u.weapons) { if (!w) continue; w.cd -= dt; if (w.rel > 0) { w.rel -= dt; if (w.rel <= 0) { const n = w.res < 0 ? w.d.mag : Math.min(w.d.mag - w.ammo, w.res); if (w.res >= 0) w.res -= n; w.ammo = w.res < 0 ? w.d.mag : w.ammo + n; if (u === G.player) G.audio.sfx('reload', null, .6); } } } },
  reload(u, w) { if (!w || w.rel > 0 || w.ammo >= w.d.mag || w.res === 0 || w.d.kind === 'melee') return false; w.rel = Math.max(.05, w.d.rel); if (u === G.player) G.audio.sfx('reload'); return true; },
  // aim: 目標ワールド座標 / tgt: 誘導対象
  fire(u, w, aim, tgt) {
    if (!w || w.cd > 0 || w.rel > 0 || (u.rig.isMech && u.rig.mt < .8)) return false; const d = w.d, me = u === G.player;
    if (d.kind === 'melee') { if (u.form !== FORM.MECH || u.stun > 0) return false; let st = 0; if (me || u.ace) { st = u.cmbT > G.time && u.cmb !== undefined ? (u.cmb + 1) % 3 : 0; u.cmb = st; } const C = COMBO[st]; w.cd = me || u.ace ? C[1] : 1 / d.rps; u.cmbT = G.time + C[1] + .42; this.slash(u, w, tgt, st); return true; }
    if (w.ammo <= 0) { if (!this.reload(u, w) && me && w.res === 0) { G.audio.sfx('empty'); w.cd = .3; } return false; }
    w.cd = 1 / d.rps / (1 + .2 * (u.anchor || 0)); w.ammo--; u.rig.fire = 1; let dm = w.dmg * u.dmgMul * (u.st.dmg || 1); const big = d.heavy || d.splash && d.kind !== 'missile' || d.cat === 5;
    // 形態ごとの得意分野: 戦闘機=誘導弾、四脚=重火器(固定でさらに強化)、人型=取り回し
    if (u.form === FORM.QUAD) { if (big) dm *= 1.3 * u.st.heavy; else if (d.kind !== 'missile') dm *= 1.12; dm *= 1 + .12 * (u.anchor || 0); } if (d.snipe) dm *= u.st.snipe; if (d.kind === 'missile' && u.form === 0) dm *= 1.25; if (u.fury > 0) dm *= 1.25; if (u.tb > 0 && u.tbF === u.form) dm *= u.form === 0 ? (d.kind === 'missile' ? 1.3 : 1.1) : u.form === 1 ? 1.22 : big ? 1.35 : 1.15;
    const sp = (d.spread + (u.pbroken.armR ? .03 : 0)) * (u.form === FORM.QUAD ? 1 - .7 * (u.anchor || 0) : 1); if (u.pbroken.armR && !['missile', 'rocket', 'shell'].includes(d.kind)) dm *= .7;
    u.rig.muzzle(_m); if (!isFinite(_m.x) || Math.hypot(_m.x - u.pos.x, _m.z - u.pos.z) > 30 + u.r * 2) { _m.copy(u.pos); _m.y += 2; } if (u.isStatic && u.rig.tur) _m.y += .4;
    _d.subVectors(aim, _m).normalize(); if (me && u.form === 1 && G.world.solid(_m.x, _m.y, _m.z)) { center(u, _m); _d.subVectors(aim, _m).normalize(); } const o = [+_m.x.toFixed(1), +_m.y.toFixed(1), +_m.z.toFixed(1)], X = _d.x, Y = _d.y, Z = _d.z;
    for (let i = 0; i < d.n; i++) { let dx = X, dy = Y, dz = Z; if (d.kind === 'missile') { const a = i / d.n * 6.28 + .4, s = d.n > 1 ? .62 : .1; const lx = Math.cos(u.yaw), lz = -Math.sin(u.yaw); dx += lx * Math.cos(a) * s; dz += lz * Math.cos(a) * s; dy += .22 + Math.abs(Math.sin(a)) * s; } else if (sp) { dx += rand(-sp, sp); dy += rand(-sp, sp); dz += rand(-sp, sp); } this.emit({ k: 'p', w: d.id, o, d: [+dx.toFixed(4), +dy.toFixed(4), +dz.toFixed(4)], s: u.id, t: tgt ? tgt.id : 0, dm: Math.round(dm), tm: u.team, ...(d.tu ? { tu: d.tu } : null) }, u); }
    if (w.ammo <= 0 && (w.res !== 0)) this.reload(u, w);
    if (me) { const an = 1 - (u.anchor || 0) * .85, k = d.kind === 'missile' ? .25 : clamp(d.dmg * d.n / 190, .05, 1); G.kick = Math.min(1.2, (G.kick || 0) + k * an); G.shake = Math.max(G.shake, k * .5 * an + .05); if (big && d.rps < 4) { const r = u.form === 0 ? 0 : (u.form === 1 ? 15 : 7) * an * k; u.vel.x -= X * r; u.vel.z -= Z * r; if (u.ground) G.fx.dust(u.pos.x, lowY(u), u.pos.z, 4, 2.6); } } return true;
  },
  // 斬撃: 目標へ一気に踏み込み、三段目は広範囲を薙いで吹き飛ばす。敵の弾も斬り払える
  slash(u, w, tgt, st = 0) {
    const C = COMBO[st] || COMBO[0], me = u === G.player, TM = me || u.ace ? C[2] : .3, big = st === 2, asa = me && u.tb > 0 && u.tbF === 1, sc = Math.max(1, (u.scale || 1) * .8); u.rig.slash = 1; u.rig.slashN = st; u.cmb = st; u.rig.addBlade(w.d.col, w.d.range * .45); G.audio.sfx('saber', u.pos, big ? 1.3 : 1);
    const R = w.d.range * sc * (big ? 1.25 : 1), dm = w.dmg * u.dmgMul * u.st.melee * (u.pbroken.armL ? .5 : 1) * (me || u.ace ? C[0] : 1) * (u.fury > 0 ? 1.25 : 1) * (asa ? 1.5 : 1);
    if (tgt && !tgt.dead) { const dx = tgt.pos.x - u.pos.x, dz = tgt.pos.z - u.pos.z, d = Math.hypot(dx, dz) || 1, need = d - tgt.r - 6 * sc, far = asa ? 135 : 80; u.yaw += angDiff(u.yaw, Math.atan2(dx, dz)) * .8; if (d - tgt.r < far && need > 1) { const t = TM + .02, v = Math.min(need / t, asa ? 620 : 430); u.lgT = t; u.lgx = dx / d * v; u.lgz = dz / d * v; const lo = lowY(tgt), hi = topY(tgt), dy = clamp(u.pos.y, lo + u.foot * .5, Math.max(lo + u.foot, hi - 3)) - u.pos.y; u.lgy = Math.abs(dy) > 3 ? clamp(dy / t, -160, 190) : 0; if (me && need > 26) { u.iv = Math.max(u.iv, .12); G.audio.sfx('boost', u.pos, .9); } } else if (me && u.ground) { u.vel.x += Math.sin(u.yaw) * 20; u.vel.z += Math.cos(u.yaw) * 20; } }
    if (G.net && G.net.playing && u.remote !== true) G.net.ev({ k: 'sl_', s: u.id }); if (arcs.length < 12) arcs.push({ u, t: 0, du: TM + .14, st, R: R * .82, c: w.d.col });
    G.later(TM, () => {
      if (u.dead) return; let any = false; for (const t of G.units.slice()) { if (!hostile(u, t)) continue; const dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z, d = Math.hypot(dx, dz) - t.r; if (d > R || lowY(t) > topY(u) + R * .7 || topY(t) < lowY(u) - R * .6) continue; if (d > 2 && Math.abs(angDiff(u.yaw, Math.atan2(dx, dz))) > C[4]) continue; center(t, _c); const l = d + t.r + .1; _c.x -= dx / l * t.r; _c.z -= dz / l * t.r; if (Math.abs(_c.y - u.pos.y) > 8 * u.scale) _c.y = u.pos.y + 2; const p = _c.clone(); if (hurt(t, dm, u, p, { melee: true, kb: me ? C[3] : 12 }) || !t.local) { G.fx.spark(p, big ? 26 : 14, w.d.col, big ? 34 : 22, big ? 1 : .7); G.fx.flash(p, big ? 2.6 : 1.7, w.d.col, .1, 1.5); if (big) G.fx.ring(p, 12, w.d.col, .2); any = true; } }
      if (me) for (let i = list.length - 1; i >= 0; i--) { const p = list[i]; if (p.tm !== u.team && p.p.distanceTo(u.pos) < R + 5) { G.fx.spark(p.p, 5, 0xffffff, 16, .4); list.splice(i, 1); pool.push(p); u.cut = (u.cut || 0) + 1; } }
      if (any) { G.audio.sfx('slash', u.pos, big ? 1.4 : 1); if (me) { G.shake = Math.max(G.shake, big ? .62 : .3); G.slowT = big ? .13 : .065; u.energy = Math.min(100, u.energy + 8); if (asa) { G.hud.pop('強襲斬り'); u.tb = Math.min(u.tb, .3); } } }
    });
  },
  // ---- イベント(ローカル生成+必要なら配信) ----
  emit(e, u) { this.run(e); if (G.net && G.net.playing && u && (u === G.player || (G.net.isHost && u.local))) G.net.ev(e); },
  run(e, remote) {
    const ow = unitById(e.s), P = G.player ? G.player.pos : null; if (remote && e.o && P) { e.o[0] = near(e.o[0], P.x); e.o[2] = near(e.o[2], P.z); } if (remote && e.x !== undefined && P) { e.x = near(e.x, P.x); e.z = near(e.z, P.z); } const F = G.fx, S = (n, p, k) => G.audio.sfx(n, p, k);
    if (e.k === 'p') {
      const d = e.tu ? tuned(e.w, e.tu) : WMAP[e.w]; if (!d) return; const src = ow || { id: e.s, team: e.tm, pos: V(e.o[0], e.o[1], e.o[2]), local: !remote, remote: remote && e.tm === 0, dead: true }; _a.set(e.o[0], e.o[1], e.o[2]); if (d.kind === 'beam') return this._beam(d, src, _a.clone(), e, remote); this._proj(d, src, e); const gun = d.cat === 2; G.audio.weapon(d, _a, ow === G.player ? .55 : .8, e.tm === 1);
      _k.set(e.d[0], e.d[1], e.d[2]); if (d.kind === 'missile') { if (chance(.5)) F.smoke(_a, 1.6, .5, .6, 1); } else if (F.muzzle && (ow === G.player || chance(.6))) F.muzzle(_a, _k, d.kind === 'bolt' ? (gun ? .7 : 1) * (d.size || 1) : 2.4, d.col); else F.flash(_a, d.kind === 'bolt' ? .9 * (d.size || 1) : 2.4, d.col, .07, 1.2);
    }
    else if (e.k === 'sw') { haz.push({ ...e, cr: 4, hit: new Set() }); S('quake', { x: e.x, y: e.y, z: e.z }, 1.6); G.shake = Math.max(G.shake, .5); }
    else if (e.k === 'sb') { haz.push({ ...e, t: 0, tick: 0 }); S('charge', ow ? ow.pos : null, 1.4); }
    else if (e.k === 'mk') { haz.push({ ...e, t: 0, y: G.world.floor(e.x, 1e4, e.z, 0) }); }
    else if (e.k === 'ln' || e.k === 'ab' || e.k === 'gp') { haz.push({ ...e, t: 0, y: e.y ?? G.world.height(e.x, e.z), hit: new Set() }); if (e.k === 'gp') S('charge', ow ? ow.pos : null, 1.6); }
    else if (e.k === 'gz') { let n = 0; for (const h of haz) if (h.k === 'gz') n++; if (n < 14) haz.push({ ...e, t: 0, tick: 0, y: G.world.height(e.x, e.z) }); }
    else if (e.k === 'tg') { if (ow) haz.push({ ...e, t: 0, x: 0, z: 0 }); if (e.m === 1) S('blade', ow && ow.pos, .8); else if (e.m === 2) S('charge', ow && ow.pos, .6); }
    else if (e.k === 'wp') { if (ow && ow.wp && ow.wp[e.i]) breakWeak(ow, ow.wp[e.i]); }
    else if (e.k === 'sl_') { if (ow && ow.rig) { ow.rig.slash = 1; S('saber', ow.pos); } }
  },
  // 攻撃予告: m=0 照準線(終盤は向き固定) / 1 格闘 / 2 溜め
  warn(u, t, du, m = 0) { this.emit({ k: 'tg', s: u.id, t: t ? t.id : 0, du, m }, u); },
  _proj(d, src, e) { const p = pool.pop() || { p: V(), v: V() }; p.p.set(e.o[0], e.o[1], e.o[2]); const l = Math.hypot(e.d[0], e.d[1], e.d[2]) || 1, s = d.kind === 'missile' ? d.spd * .45 : d.spd; p.v.set(e.d[0] / l * s, e.d[1] / l * s, e.d[2] / l * s); p.d = d; p.src = src; p.dm = e.dm; p.tm = e.tm; p.tgt = e.t ? unitById(e.t) : null; p.life = d.range / d.spd * (d.kind === 'missile' ? 1.5 : 1.08); p.age = 0; p.tr = 0; p.wv = rand(6.28); if (list.length >= G.q.proj) { let i = list.findIndex(q => q.tm === 1); if (i < 0) i = 0; pool.push(list.splice(i, 1)[0]); } list.push(p); },
  _beam(d, src, a, e, remote) {
    const l = Math.hypot(e.d[0], e.d[1], e.d[2]) || 1; _b.set(a.x + e.d[0] / l * d.range, a.y + e.d[1] / l * d.range, a.z + e.d[2] / l * d.range); _k.set(e.d[0], e.d[1], e.d[2]); let end = 1; const n = Math.ceil(d.range / 14); for (let i = 1; i <= n; i++) { const t = i / n; if (solid(lerp(a.x, _b.x, t), lerp(a.y, _b.y, t), lerp(a.z, _b.z, t))) { end = t; break; } }
    const hits = []; for (const u of G.units) { if (u.dead || u.team === e.tm || u === src) continue; const t = hitTest(u, a, _b, 1.4); if (t >= 0 && t <= end) hits.push([t, u]); } hits.sort((x, y) => x[0] - y[0]); if (!d.pierce && hits.length) { hits.length = 1; end = hits[0][0]; } _h.lerpVectors(a, _b, end); const w = d.cat === 5 ? 1.7 : d.cat === 1 ? 1.3 : .8; G.fx.beam(a, _h, d.col, w, d.cat === 5 ? .5 : .28); if (G.fx.muzzle) G.fx.muzzle(a, _k, d.cat === 5 ? 3 : 1.8, d.col); else G.fx.flash(a, 2, d.col, .1); G.audio.weapon(d, a, src === G.player ? .6 : .8, !!src && src.team === 1);
    const dir = opt(_k, 0, d.cat === 5 ? 26 : 0); for (const [t, u] of hits) { _c.lerpVectors(a, _b, t); G.fx.spark(_c, 12, d.col, 20, .7); G.fx.flash(_c, 3.4, d.col, .16); if (!remote || u.local && !src.remote) hurt(u, e.dm, src, _c.clone(), { ...dir }); } if (!hits.length && end < 1) { G.fx.spark(_h, 6, d.col, 12); G.fx.dust(_h.x, _h.y, _h.z, 2, 2); G.fx.scorch && G.fx.scorch(_h.x, _h.z, 2.6, 8); }
  },
  _hit(p, pos, u) {
    const d = p.d; if (d.splash) { G.fx.explode(pos, clamp(d.splash * .75, 5, 24)); const kb = d.kind === 'missile' ? 0 : d.cat === 6 ? 40 : 22; for (const t of G.units.slice()) { if (t.dead || t.team === p.tm) continue; if (t === u) { hurt(t, p.dm, p.src, pos, opt(p.v, 0, kb)); continue; } center(t, _c); const g = Math.max(0, Math.hypot(_c.x - pos.x, _c.z - pos.z) - t.r) + Math.max(0, lowY(t) - pos.y, pos.y - topY(t)); if (g < d.splash) hurt(t, p.dm * (1 - g / d.splash * .7), p.src, pos, opt(null, d.splash, kb * .6)); } }
    else if (u) { G.fx.spark(pos, 5, d.col, 13, .45); G.fx.flash(pos, 1.5 * (d.size || 1), d.col, .1); hurt(u, p.dm, p.src, pos, opt(p.v)); } else { G.fx.spark(pos, 3, d.col, 8, .35); G.fx.dust(pos.x, pos.y, pos.z, 1, 1.2); }
  },
  // 誘導弾が自機へ向かっているか
  incoming(u) { let n = 1e9; for (const p of list) if (p.tgt === u && p.tm !== u.team) n = Math.min(n, p.p.distanceTo(u.pos)); return n; },
  // 追尾を振り切る(ジャスト回避・変形回避)
  loseTrack(u) { let n = 0; for (const p of list) if (p.tgt === u && p.tm !== u.team) { p.tgt = null; n++; } return n; },
  update(dt) {
    const F = G.fx, W = G.world; for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i], d = p.d; p.age += dt; p.life -= dt; let dead = p.life <= 0;
      if (d.kind === 'missile') { const sp = Math.min(d.spd, p.v.length() + d.spd * 1.3 * dt); if (p.tgt && !p.tgt.dead && p.age > .18) { const t = p.tgt, wp = p.tm === 0 && t.wp && t === G.player?.lock && G.player.lockW; if (wp && !wp.broken) _c.copy(wp.pos); else center(t, _c); const L = p.p.distanceTo(_c); _c.addScaledVector(t.vel, clamp(L / sp, 0, 1.2) * .8); _d.subVectors(_c, p.p).normalize(); _a.copy(p.v).normalize(); const jink = (t.boosting ? .55 : 1) * (t.form === 0 && t.alt < 22 ? .65 : 1), k = clamp((p.tm === 0 ? 4.4 : (d.trn || 1.75) * jink) * dt / Math.max(.01, _a.angleTo(_d)), 0, 1); _a.lerp(_d, k).normalize(); if (L > 60) { p.wv += dt * 9; _a.x += Math.cos(p.wv) * .02; _a.y += Math.sin(p.wv * 1.3) * .02; } p.v.copy(_a).setLength(sp); } else p.v.setLength(sp || 1); p.tr -= dt; if (p.tr <= 0) { p.tr = .035; F.trail(p.p, p.tm ? 0xff7050 : 0xffa060, 1.3, .5); } } else if (d.kind === 'rocket') { p.tr -= dt; if (p.tr <= 0) { p.tr = .04; F.trail(p.p, 0xff9050, 1.5, .4); } }
      _a.copy(p.p); _b.copy(p.p).addScaledVector(p.v, dt); let best = 2, bu = null; if (!dead) {
        for (const u of G.units) { if (u.dead || u.team === p.tm || u === p.src) continue; const R = u.r + 40; if (!u.box && (Math.abs(u.pos.x - _b.x) > R || Math.abs(u.pos.z - _b.z) > R)) continue; const t = hitTest(u, _a, _b, p.tm === 0 ? 1.3 : d.kind === 'missile' ? .6 : .2); if (t >= 0 && t < best) { best = t; bu = u; } }
        const L = p.v.length() * dt, n = Math.max(1, Math.ceil(L / 9)); for (let j = 1; j <= n; j++) { const t = j / n; if (t > best) break; if (solid(lerp(_a.x, _b.x, t), lerp(_a.y, _b.y, t), lerp(_a.z, _b.z, t))) { best = t; bu = null; break; } } if (best <= 1) { _h.lerpVectors(_a, _b, best); list.splice(i, 1); this._hit(p, _h.clone(), bu); pool.push(p); continue; }
      } else if (d.splash && d.kind !== 'bolt') F.explode(p.p, 5);
      if (dead) { const j = list.indexOf(p); if (j >= 0) list.splice(j, 1); pool.push(p); continue; } p.p.copy(_b); if (!F.vis(p.p)) continue;
      if (d.kind === 'bolt') F.bolt(p.p, p.v, d.cat === 2 ? 6 : 9 * (d.size || 1), d.cat === 2 ? .4 : .85 * (d.size || 1), d.col); else if (d.kind === 'shell') { F.bolt(p.p, p.v, 6, 1.7, d.col); } else { F.missile(p.p, p.v, d.kind === 'rocket' ? 1.1 : .85); _c.copy(p.v).normalize(); F.flame(p.p, -_c.x, -_c.y, -_c.z, 1, 4, 0xff9040); }
    }
    for (let i = haz.length - 1; i >= 0; i--) if (this._haz(haz[i], dt)) haz.splice(i, 1);
    for (let i = arcs.length - 1; i >= 0; i--) if (arcDraw(arcs[i], dt)) arcs.splice(i, 1); updateWrecks(dt);
  },
  // 範囲攻撃が自分側の機体に当たるか(h.dm を与える)
  _haz(h, dt) {
    const F = G.fx, W = G.world, src = unitById(h.s) || (h.src ||= { team: 1, pos: V(h.x || 0, h.y || 0, h.z || 0), local: true, dead: true });
    if (h.k === 'sw') {
      h.cr += h.v * dt; swRing(F, h); if (G.frame % 2 === 0) for (let i = 0; i < 3; i++) { const a = rand(6.28), x = h.x + Math.cos(a) * h.cr, z = h.z + Math.sin(a) * h.cr; F.dust(x, W.height(x, z), z, 1, 5); }
      for (const u of G.units) { if (!u.local || u.dead || u.team === 1 || h.hit.has(u)) continue; const d = Math.hypot(u.pos.x - h.x, u.pos.z - h.z); if (Math.abs(d - h.cr) < 7 && lowY(u) - W.height(u.pos.x, u.pos.z) < 5) { h.hit.add(u); hurt(u, h.dm, src, u.pos); if (u.iv <= 0) { u.vel.y = Math.max(u.vel.y, 13); u.ground = false; } } } return h.cr > h.r;
    }
    if (h.k === 'mk') { // 着弾予告円
      h.t += dt; const k = Math.min(1, h.t / h.dl); F.ringNow(h.x, h.y + 1.5, h.z, h.r, RED, .9); F.disc(h.x, h.y + 1.2, h.z, h.r * k, RED, .22 + .2 * k); if (k > .72) { _a.set(h.x, h.y + (1 - k) * 3.6 * 260, h.z); F.bolt(_a, UPV, 30, 3, 0xffa040); } if (h.t < h.dl) return false;
      _a.set(h.x, h.y + 2, h.z); F.explode(_a, h.r * .8); F.scorch && F.scorch(h.x, h.z, h.r * .8, 14); for (const u of G.units.slice()) { if (!u.local || u.dead || u.team === 1) continue; const d = Math.hypot(u.pos.x - h.x, u.pos.z - h.z); if (d < h.r + u.r * .4 && lowY(u) < h.y + h.r * 1.2 && topY(u) > h.y - h.r) hurt(u, h.dm * (1 - .5 * d / (h.r + u.r)), src, _a.clone()); } return true;
    }
    if (h.k === 'ln') { // 直線予告(突進・爆撃): yaw方向へ len×w。dl秒後に始点から順に爆ぜる
      h.t += dt; const s = Math.sin(h.yaw), c = Math.cos(h.yaw), w = h.w * .5, k = Math.min(1, h.t / h.dl), run = Math.max(0, h.t - h.dl) * (h.v || 600), y = h.y + 1.4; if (h.t < h.dl) { const bl = .45 + .35 * Math.sin(h.t * (8 + k * 18)); for (const e of [-1, 1]) { _a.set(h.x + c * w * e, y, h.z - s * w * e); lineG(_a, s, c, h.len, .9, bl + .2); } lineG(_a.set(h.x, y, h.z), s, c, h.len * k, h.w * .42, .22); return false; }
      if (h.nofx) return true; h.b = h.b ?? 0; while (h.b < run && h.b < h.len) { const X = h.x + s * h.b, Z = h.z + c * h.b; _a.set(X, W.height(X, Z) + 1.5, Z); F.explode(_a, w * .8, h.b % 3 < 1); h.b += Math.max(12, w * 1.5); }
      for (const u of G.units) { if (!u.local || u.dead || u.team === 1 || h.hit.has(u)) continue; const dx = u.pos.x - h.x, dz = u.pos.z - h.z, f = dx * s + dz * c, l = Math.abs(dx * c - dz * s); if (f > -6 && f < Math.min(run, h.len) + 8 && f > run - 70 && l < w + u.r * .4 && lowY(u) - W.height(u.pos.x, u.pos.z) < (h.h || 16)) { h.hit.add(u); hurt(u, h.dm, src, u.pos); } } return run > h.len + 60;
    }
    if (h.k === 'ab') { // 空中炸裂(対空弾幕)
      h.t += dt; const k = Math.min(1, h.t / h.dl); _a.set(h.x, h.y, h.z); F.ringNow(h.x, h.y, h.z, h.r, 0xff6a30, .5 + .4 * k); if (h.t < h.dl) { if (k > .5) F.flash(_a, 1 + k * 2, 0xff5030, .04); return false; } F.explode(_a, h.r * .7); for (const u of G.units) { if (!u.local || u.dead || u.team === 1) continue; const d = u.pos.distanceTo(_a); if (d < h.r + u.r * .5) hurt(u, h.dm * (1 - .5 * d / (h.r + u.r)), src, _a.clone()); } return true;
    }
    if (h.k === 'gz') { // 燃える地面
      h.t += dt; const k = Math.min(1, h.t * 3, (h.du - h.t) * 1.5); if (h.t > h.du) return true; F.disc(h.x, h.y + .8, h.z, h.r * k, 0xff5a10, .5); if (chance(dt * 16)) { const a = rand(6.28), q = rand(h.r * .8); _a.set(h.x + Math.cos(a) * q, h.y + 1, h.z + Math.sin(a) * q); F.trail(_a, 0xff7a20, 3, .5); if (chance(.3)) F.smoke(_a, 2.4, .08, 1.4, 6); } h.tick -= dt; if (h.tick <= 0) { h.tick = .4; for (const u of G.units) if (u.local && !u.dead && u.team !== 1 && Math.hypot(u.pos.x - h.x, u.pos.z - h.z) < h.r && lowY(u) - h.y < 5 && u.iv <= 0) hurt(u, h.dm * .4, src, u.pos); } return false;
    }
    if (h.k === 'gp') { // 重力井: 自軍を引き寄せる
      h.t += dt; if (src.dead || h.t > h.du) return true; const k = h.t / h.du; for (let i = 0; i < 3; i++) F.ringNow(src.pos.x, h.y + 2, src.pos.z, h.r * (1 - ((h.t * .9 + i / 3) % 1)), 0xb060ff, .55); for (const u of G.units) { if (!u.local || u.dead || u.team === 1) continue; const dx = src.pos.x - u.pos.x, dz = src.pos.z - u.pos.z, d = Math.hypot(dx, dz); if (d < h.r && d > src.r * 1.2) { const f = h.f * (u.boosting ? .45 : 1) * dt; u.pos.x += dx / d * f; u.pos.z += dz / d * f; } } return false;
    }
    if (h.k === 'tg') { // 攻撃予告(判定なし)
      h.t += dt; const u = unitById(h.s); if (!u || u.dead || u.stun > 0 || h.t > h.du) return true; if (!F.vis(u.pos)) return false; const k = h.t / h.du; if (h.m === 1) { center(u, _a); _a.y += 2 * u.scale; F.flash(_a, (1.5 + 3.5 * k) * Math.sqrt(u.scale), 0xff3050, .05); u.rig.fire = Math.max(u.rig.fire, .2); return false; } u.rig.muzzle(_a); if (!isFinite(_a.x)) return true; F.flash(_a, (.8 + 2.6 * k) * Math.sqrt(u.scale || 1), 0xff4030, .05); if (h.m === 2) return false;
      return tgLine(h, u, k);
    }
    if (h.k === 'sb') {
      const u = unitById(h.s); if (!u || u.dead || u.down > 0 && h.t < h.tl) return true; h.t += dt; const act = h.t > h.tl, k = clamp((h.t - h.tl) / h.du, 0, 1), y = lerp(h.y0, h.y1, k), pi = h.pi, s = Math.sin(u.yaw), c = Math.cos(u.yaw); _a.set(u.pos.x + s * h.oz + c * (h.ox || 0), u.pos.y + h.oy, u.pos.z + c * h.oz - s * (h.ox || 0)); _d.set(Math.sin(y) * Math.cos(pi), Math.sin(pi), Math.cos(y) * Math.cos(pi)); let L = h.len; for (let q = 30; q < h.len; q += 30) if (_a.y + _d.y * q < W.height(_a.x + _d.x * q, _a.z + _d.z * q)) { L = q; break; }
      if (!act) { const q = h.t / h.tl; F.bolt(_a, _d, L, 1.2, 0xff2020, .35 + .3 * Math.sin(h.t * 30)); _k.set(Math.sin(h.y1) * Math.cos(pi), Math.sin(pi), Math.cos(h.y1) * Math.cos(pi)); F.bolt(_a, _k, L * q, .5, 0xff2020, .25); F.flash(_a, 2 + q * h.w * 1.3, h.c || 0xff3040, .05); return false; } if (!h.on) { h.on = true; G.audio.sfx('rail', _a, 2.4); G.audio.sfx('boomL', _a, 1.2); }
      const w = h.w * (1 + .15 * Math.sin(h.t * 50)); F.bolt(_a, _d, L, w * 2, h.c || 0xff3040, 1); F.bolt(_a, _d, L, w * .8, 0xffffff, .9); F.flash(_a, h.w * 1.8, h.c || 0xff3040, .05); _b.copy(_a).addScaledVector(_d, L); if (chance(.6)) { F.spark(_b, 5, 0xffa060, 22, 1); F.dust(_b.x, _b.y, _b.z, 2, 6); if (L < h.len && F.scorch && chance(.3)) F.scorch(_b.x, _b.z, h.w * 1.4, 9); } G.shake = Math.max(G.shake, .22); h.tick -= dt; if (h.tick <= 0) { h.tick = .12; for (const t of G.units) { if (!t.local || t.dead || t.team === 1) continue; if (hitTest(t, _a, _b, h.w * .8) >= 0) hurt(t, h.dm * .12, u, t.pos); } } return h.t > h.tl + h.du;
    }
    return true;
  },
};
onDodge(u => Combat.loseTrack(u));
function lineG(p, s, c, len, w, k) { // 地面に沿う線。起伏に合わせて4分割
  const W = G.world, n = 4, l = len / n; let y0 = Math.max(p.y, W.height(p.x, p.z) + 1.2); for (let i = 0; i < n; i++) { const x = p.x + s * l * i, z = p.z + c * l * i, x1 = x + s * l, z1 = z + c * l, y1 = W.height(x1, z1) + 1.2; _k.set(x, y0, z); _d.set(x1 - x, y1 - y0, z1 - z); G.fx.bolt(_k, _d, Math.hypot(l, y1 - y0), w, RED, k); y0 = y1; }
}
// 照準線: 終わりの25%は向きを固定し、動けば避けられる
function tgLine(h, u, k) {
  const t = u.tgt && !u.tgt.dead ? u.tgt : null; if (!h.dir) h.dir = V(0, 0, 1); if (t && k < .75) { center(t, _c); h.dir.subVectors(_c, _a); h.L = h.dir.length(); h.dir.multiplyScalar(1 / (h.L || 1)); } if (!h.L) return false; G.fx.bolt(_a, h.dir, h.L + 20, .22 + k * .3, RED, k < .75 ? .25 + k * .4 : .5 + .5 * Math.sin(h.t * 60)); return false;
}
// 剣閃: 三日月状の光の帯
function arcDraw(a, dt) {
  a.t += dt; const u = a.u; if (u.dead || u.gone || a.t > a.du) return true; const k = a.t / a.du, sw = smooth(.1, .75, k), n = G.q.detail ? 10 : 7, sgn = a.st === 1 ? -1 : 1, span = a.st === 2 ? 4.2 : 2.6, f = k > .7 ? 1 - (k - .7) / .3 : 1, y = u.pos.y + (u.form === 1 ? 1.2 : 0) * u.scale; let px = 0, py = 0, pz = 0;
  for (let i = 0; i <= n; i++) { const q = i / n, b = u.yaw + sgn * (span * .5 - span * sw * q), R = a.R * (.78 + .22 * Math.sin(q * Math.PI)), x = u.pos.x + Math.sin(b) * R, z = u.pos.z + Math.cos(b) * R, yy = y + (a.st === 2 ? 1 : sgn * (.5 - sw * q) * 5) * u.scale; if (i) { _k.set(px, py, pz); _d.set(x - px, yy - py, z - pz); { const C = G.camera.position, cd = Math.hypot(px - C.x, py - C.y, pz - C.z), nf = clamp((cd - 7) / 14, 0, 1); /* カメラ寄りの刃先は細く暗く: 画面を白く飛ばさない */ if (nf > .02) G.fx.bolt(_k, _d, _d.length(), (.3 + q * 1.5) * u.scale * (a.st === 2 ? .8 : 1) * (.35 + .65 * nf), a.c, q * f * nf * (a.st === 2 ? .3 : .8)); } } px = x; py = yy; pz = z; } return false;
}
