// ユニット: 生成・移動物理・回避/変形ボーナス・ダメージ・部位/弱点破壊・撃破演出
import * as THREE from 'three';
import { G, V, clamp, lerp, damp, approach, angDiff, rand, chance, dist3, FORM, TAU } from './core.js';
import { WMAP, ENEMIES, BOSSES, FMAP, PIMAP } from './data.js';
import { tuned } from './tune.js';
import { MechRig, VehRig, EMPIRE, EMPIRE_AIR, EMPIRE_HEAVY, EMPIRE_ACE } from './mech.js';
let uid = 1; const _v = V(), _w = V(), _x = V();
export const PARTS_HP = { head: .2, armL: .24, armR: .26, legs: .4, wings: .3, engine: .3 };
export const PART_NAME = { head: '頭部', armL: '左腕', armR: '右腕', legs: '脚部', wings: '翼', engine: 'エンジン' };
export const wstate = (id, lv = 0, dm = 1, tn) => { const d = tuned(id, tn); return { id, d, dmg: d.dmg * (1 + lv * .1) * dm, ammo: d.mag, res: d.res, cd: 0, rel: 0, lv }; };
const online = () => !!(G.net && G.net.playing);
export function makeUnit(o) {
  const u = {
    id: o.id ?? uid++, team: 0, name: '', pos: V(), vel: V(), yaw: 0, pitch: 0, roll: 0, spd: 0, side: 0, yr: 0, form: 0, energy: 100, ground: false, hp: 100, maxHp: 100, armor: 0, maxArmor: 0, weapons: [], wi: 0, local: true, dead: false, r: 3.2, tgt: null,
    st: { fly: 100, walk: 16, quad: 24, turn: 1.2, boost: 100, lock: 800, stealth: 1, melee: 1, snipe: 1, heavy: 1, dmg: 1 }, parts: {}, pmax: {}, pbroken: {}, hitT: 99, dmgMul: 1, inp: { fwd: 0, strafe: 0, turn: 0, vert: 0, boost: false }, aim: 0, tyaw: 0, ai: null, bornT: G.time, lastHit: null, far: 0, acc: 0,
    // 戦闘状態: iv=無敵(回避)残り, evT=回避の再使用, evd=回避移動残り, lgT=踏み込み残り, tb/tbF=変形ボーナス残り/形態, fury=昂揚, guard=被害軽減, anchor=四脚の固定度, down=ダウン残り(被害増), kn=膝つき, stg=よろけ蓄積
    iv: 0, evT: 0, evd: 0, evx: 0, evz: 0, lgT: 0, lgx: 0, lgy: 0, lgz: 0, rollA: 0, rollS: 0, tb: 0, tbF: -1, tbCd: 0, fury: 0, guard: 0, anchor: 0, down: 0, kn: 0, stg: 0, stun: 0, kbT: 0, flinch: 0, skid: 0, jumps: 0, ...o };
  u.maxHp = u.hp = Math.round(u.maxHp); u.armor = u.maxArmor = Math.round(u.maxArmor); if (u.rig) { u.form = u.rig.isMech ? u.rig.to : FORM.VEHICLE; u.scale = u.rig.scale; G.scene.add(u.rig.root); u.foot = u.rig.footH(); }
  if (u.rig && u.rig.isMech) { for (const k in PARTS_HP) u.parts[k] = u.pmax[k] = u.maxHp * PARTS_HP[k]; u.r = 3 * u.scale; } syncRig(u, 0, true); G.units.push(u); return u;
}
export function removeUnit(u) { const i = G.units.indexOf(u); if (i >= 0) G.units.splice(i, 1); if (u.rig) u.rig.dispose(); u.gone = true; }
const capH = u => u.capTop ?? (u.form === 0 ? 1.4 : u.form === 1 ? 4.2 : 1.8) * (u.scale || 1);
export const lowY = u => u.pos.y - (u.form === 0 ? 1.4 * (u.scale || 1) : u.foot);
export const topY = u => u.pos.y + capH(u);
export const center = (u, out) => out.set(u.pos.x, u.form === 0 ? u.pos.y : (lowY(u) + topY(u)) / 2 + (u.form === 1 ? u.scale : 0), u.pos.z);

// 部隊名: 強化個体(elite)は色と大きさで一目で分かるようにする
const ELITE = ['#2b2f3a', '#8a1424', '#ffd040'];
export function spawnEnemy(kind, x, z, o = {}) {
  const e = ENEMIES[kind], D = G.diff, lv = o.lv ?? (G.level || 1), hp = e.hp * D.ehp * (1 + (lv - 1) * .075) * (o.hpk || 1), dm = D.edmg * (1 + (lv - 1) * .05); let rig;
  if (e.mech) { const col = o.cols || (o.elite ? ELITE : kind === 'fighter' ? EMPIRE_AIR : kind === 'heavy' || kind === 'quad' ? EMPIRE_HEAVY : kind === 'ace' ? EMPIRE_ACE : EMPIRE); rig = new MechRig({ parts: e.mech.parts, colors: col, scale: e.mech.scale * (o.elite ? 1.16 : 1), form: e.mech.form, guns: kind === 'heavy' || kind === 'quad' ? 2 : 1, pattern: kind === 'ace' || o.elite ? 1 : 0, emblem: 6 }); if (kind === 'mech' || kind === 'ace') rig.addBlade(0xff3355, 5.5); if (kind === 'ace') rig.dur = .7; } else rig = new VehRig(e.veh);
  const u = makeUnit({ team: 1, kind, name: o.name || e.name, maxHp: hp, maxArmor: e.armor * D.ehp * (o.elite ? 1.5 : 1), rig, reward: e.reward * (o.elite ? 2.5 : 1), dmgMul: dm * (o.elite ? 1.15 : 1), isStatic: !!e.static, building: !!e.building, ace: !!e.ace, elite: !!o.elite, weapons: e.weapons.map(w => wstate(w)), yaw: o.yaw ?? rand(TAU), squad: o.squad || 0, ...(o.id !== undefined ? { id: o.id } : {}), local: o.local ?? true });
  const m = e.mech || {}; Object.assign(u.st, { fly: m.fly || 90, walk: m.walk || e.speed || 14, quad: m.quad || 22, turn: m.turn || 1, boost: m.boost || 60, lock: 700 + lv * 20 }); if (e.veh) { const R = { tank: [4, 4], apc: [3.4, 3.4], truck: [4, 4.4], turret: [3.6, 6.2], gen: [8, 17], core: [11, 28], outpost: [14, 12] }[e.veh]; u.r = R[0]; u.capTop = R[1]; }
  u.pos.set(x, 0, z); const h = G.world.floor(x, z > 1e8 ? 0 : 400, z, 500) || 0, g = G.world.height(x, z); u.pos.y = kind === 'fighter' || (kind === 'ace' && u.form === 0) ? Math.max(g, h > g + 60 ? g : h) + rand(60, 130) : g + u.foot + .1; u.home = u.pos.clone(); if (e.static) u.yaw = 0;
  // 空中投下: 上空から推進炎を引いて降りてくる
  if (o.drop && u.rig.isMech && u.form) { u.pos.y = g + 210 + rand(30); u.vel.y = -40; u.ground = false; u.dropping = true; }
  if (u.form === 0 && u.rig.isMech) { u.spd = u.st.fly * .8; u.vel.set(Math.sin(u.yaw) * u.spd, 0, Math.cos(u.yaw) * u.spd); } syncRig(u, 0, true); return u;
}
export function spawnBoss(key, x, z, o = {}) {
  const b = BOSSES[key], D = G.diff, coop = online() ? 1 + .55 * (G.net.count() - 1) : 1; let rig; if (b.mech) { rig = new MechRig({ parts: b.mech.parts, colors: b.cols, scale: b.mech.scale, form: b.mech.form, guns: 2, emblem: 6, extra: key.startsWith('raven') ? 'raven' : key, dur: b.ace ? .62 : 2.4 }); rig.dur = b.ace ? .62 : 2.4; rig.addBlade(0xff2244, 7); } else rig = new VehRig(b.veh);
  const u = makeUnit({ team: 1, kind: 'boss', boss: key, bd: b, name: o.name || b.name, maxHp: b.hp * D.ehp * coop, maxArmor: b.armor * D.ehp * coop, rig, reward: b.reward, dmgMul: D.edmg * (1 + (G.level - 1) * .035), ace: !!b.ace, weapons: b.weapons.map(w => wstate(w)), yaw: o.yaw || 0, ...(o.id !== undefined ? { id: o.id } : {}), local: o.local ?? true });
  const m = b.mech || b; Object.assign(u.st, { fly: m.fly || 90, walk: m.walk || 14, quad: m.quad || 20, turn: m.turn || .6, boost: m.boost || 80, lock: 2600 }); if (key === 'leviathan') { u.box = { x: 16, y: 13, z: 95, w: 56 }; u.form = 0; u.flying = true; u.r = 40; u.capTop = 20; } const g = G.world.height(x, z); u.pos.set(x, u.flying ? g + 190 : u.ace ? g + 120 : g + u.foot, z); u.home = u.pos.clone();
  // 弱点: 位置は骨(またはルート)基準。破壊するとダウンし、対応する攻撃を失う
  if (b.wp) u.wp = b.wp.map((d, i) => ({ d, i, name: d.name, hp: u.maxHp * d.hp, max: u.maxHp * d.hp, broken: false, open: !d.shut, pos: V(), r: d.r })); syncRig(u, 0, true); return u;
}
export function spawnAlly(pid, pos, yaw, i) {
  const p = PIMAP[pid], f = FMAP[p.frame], rig = new MechRig({ parts: f.parts, colors: f.colors, pattern: f.pattern, emblem: 1 + i, marking: '', scale: f.scale, form: G.player ? G.player.form : 0, main: 0, sub: 3 }); rig.addBlade(0x66ddff, 6); rig.dur = .75; const prog = G.save ? G.save.done.length : 0;
  const u = makeUnit({ team: 0, kind: 'ally', pid, name: p.name, maxHp: f.base.hp * p.skill.hp * (1 + prog * .06), maxArmor: f.base.armor * (1 + prog * .06), rig, weapons: [wstate(p.role === '狙撃' ? 'sn1' : p.role === '重装' ? 'gg1' : 'br1', 0, .42), wstate('ml1', 0, .45), wstate('sb1', 0, .7)], dmgMul: p.skill.dmg * (1 + prog * .08), acc: p.skill.acc, yaw, slot: i }); Object.assign(u.st, f.base, { dmg: 1, fly: Math.max(f.base.fly, 165) }); u.pos.copy(pos); syncRig(u, 0, true); return u;
}

// --- 性能(部位破壊の影響を反映) ---
export const eff = (u, k) => { const b = u.pbroken; let v = u.st[k]; if (k === 'fly' && b.engine) v *= .65; if (k === 'boost' && b.engine) v *= .5; if ((k === 'walk' || k === 'quad') && b.legs) v *= .5; if (k === 'turn' && b.wings) v *= .65; if (k === 'lock' && b.head) v *= .5; return v; };

// --- 緊急回避: 短い無敵つきの横滑り(戦闘機はロール、人型はステップ、四脚はスライド)。dx,dzは世界座標の単位方向 ---
const EV = [[86, .34, .3], [66, .24, .28], [50, .26, .24]];
export function evade(u, dx, dz, o = {}) {
  if (u.evT > 0 || u.stun > 0 || u.form > 2 || u.energy < 15 || u.pbroken.legs && u.form && chance(.3)) return false; const e = EV[u.form]; u.energy -= 15; u.evT = o.cd ?? .62; u.evd = e[1]; u.iv = Math.max(u.iv, o.iv ?? e[2]); u.evx = dx * e[0]; u.evz = dz * e[0];
  const lat = dx * Math.cos(u.yaw) - dz * Math.sin(u.yaw); if (u.form === 0) { u.rollA = 0; u.rollS = lat > 0 ? -1 : 1; } G.audio.sfx('boost', u.pos, .9); if (u.form && u.ground) G.fx.dust(u.pos.x, lowY(u), u.pos.z, 5, 2.4 * u.scale); center(u, _x); G.fx.flash(_x, 2.6 * u.scale, u.team ? 0xff7755 : 0x77ccff, .14, 1.8); return true;
}
// 被弾するはずだった攻撃を回避した瞬間の報酬
function justDodge(u, src) {
  if (u.jdT > G.time - .5) return; u.jdT = G.time; if (u !== G.player) return; u.energy = Math.min(100, u.energy + 40); u.fury = 4.5; if (!online()) { G.slow = .28; G.later(.16, () => { G.slow = 1; }); } center(u, _x); G.fx.ring(_x, 16, 0x7fe8ff, .45); G.fx.flash(_x, 5, 0x9fefff, .2, 2); G.audio.sfx('dodge', null, 1); G.audio.sfx('charge', null, .35); G.hud.pop('ジャスト回避  攻撃力上昇'); G.stats && (G.stats.dodge = (G.stats.dodge || 0) + 1); loseTrack && loseTrack(u);
  if (src && !src.dead && src.local && src.form === 1 && dist3(src.pos, u.pos) < 46 * (src.scale > 2 ? 2 : 1) && !(src.scale > 3)) { knockDown(src, src.boss ? 1.9 : 1.6); G.hud.pop('体勢を崩した'); }
}
let loseTrack = null; export const onDodge = f => { loseTrack = f; };
export function knockDown(u, sec) { u.stun = Math.max(u.stun, sec); u.down = Math.max(u.down, sec); u.inp.boost = false; if (u.ai) u.ai.wu = null; }

// --- 移動 ---
export function drive(u, dt) {
  const i = u.inp, W = G.world, p = u.pos, v = u.vel, sc = u.scale || 1; if (u.stun > 0) { u.stun -= dt; i.fwd = i.strafe = i.vert = i.turn = 0; i.boost = false; } const s = Math.sin(u.yaw), c = Math.cos(u.yaw), moving = i.fwd || i.strafe || i.vert > 0; let boost = i.boost && moving && u.energy > (u.boosting ? 1 : 12); const was = u.boosting;
  if (u.form === FORM.FIGHTER) {
    // 慣性: 推力は目標速度へ、進行方向は機首へ遅れて追従(旋回で外へ流れる)。急旋回は速度を失い、減速中は鋭く曲がれる
    const mx = eff(u, 'fly'), bk = i.fwd < 0; let t = i.fwd > 0 ? mx * i.fwd : bk ? mx * .26 : mx * (u.cruise ?? .5); if (boost) { t = mx + eff(u, 'boost') * .95; if (!was && !u.flying) u.spd += eff(u, 'boost') * .28; }
    u.spd = approach(u.spd, t, (boost ? 200 : bk ? 165 : u.spd > t ? 48 : 92) * dt); const k = clamp(u.spd / mx, 0, 1.7), tr = eff(u, 'turn') * (u.flying ? 1 : bk ? 1.6 : k > 1 ? lerp(1, .76, (k - 1) / .7) : lerp(1.3, 1, k)); u.yr = damp(u.yr, i.turn * tr, i.turn ? 6 : 8, dt); u.yaw += u.yr * dt; if (!u.flying) u.spd *= 1 - Math.abs(u.yr) * (bk ? .2 : .13) * dt; u.side = damp(u.side, i.strafe * 52, 5, dt);
    u.pitch = damp(u.pitch, i.vert * .66 * clamp(.35 + Math.abs(u.spd) / mx, 0, 1), 4.8, dt); if (!u.flying) u.spd -= Math.sin(u.pitch) * 26 * dt; u.roll = damp(u.roll, clamp(-(u.yr / (u.st.turn || 1)) * (u.flying ? .3 : 1.02) - u.side / 52 * .5, -1.35, 1.35), 5.5, dt); const cp = Math.cos(u.pitch); let vy = Math.sin(u.pitch) * Math.abs(u.spd) + i.vert * 28;
    const look = Math.max(W.height(p.x + v.x * .8, p.z + v.z * .8), W.height(p.x + v.x * .35, p.z + v.z * .35)), min = look + (u.flying ? u.minAlt ?? 120 : 7 * sc); if (p.y < min) vy = Math.max(vy, (min - p.y) * 2.6); if (p.y > 1150) vy = Math.min(vy, 1150 - p.y); const kd = u.flying ? 9 : boost ? 5 : 7.5; v.x = damp(v.x, s * u.spd * cp + c * u.side, kd, dt); v.z = damp(v.z, c * u.spd * cp - s * u.side, kd, dt); v.y = damp(v.y, vy, 8, dt); u.ground = false; u.anchor = 0;
    u.alt = p.y - W.height(p.x, p.z); if (u.alt < 34 && !boost && u.team === 0) u.energy = Math.min(100, u.energy + 16 * dt); // 低空飛行: 地面効果でエネルギー回復が速い
  } else {
    const q = u.form === FORM.QUAD, mx = eff(u, q ? 'quad' : 'walk'), sp = boost ? mx + eff(u, 'boost') * (q ? .46 : .36) : mx; let f = i.fwd, l = i.strafe; const n = Math.hypot(f, l); if (n > 1) { f /= n; l /= n; } if (f < 0) f *= .75; const tx = (s * f + c * l) * sp, tz = (c * f - s * l) * sp;
    // 踏み込み: ブースト開始時に一気に加速し、離すと足裏で滑って止まる
    if (boost && !was && u.ground && n > 0) { v.x = lerp(v.x, tx * 1.12, .75); v.z = lerp(v.z, tz * 1.12, .75); if (sc < 3) G.fx.dust(p.x, lowY(u), p.z, 5, 2.6 * sc); } if (was && !boost && u.ground) u.skid = .3; if (u.skid > 0) { u.skid -= dt; if (chance(dt * 26) && sc < 3 && Math.hypot(v.x, v.z) > 14) G.fx.dust(p.x, lowY(u), p.z, 1, 2 * sc); }
    const k = u.kbT > 0 ? 1.6 : u.ground ? (u.skid > 0 ? 4 : n ? (q ? 7.5 : 11) : q ? 9 : 12) : 3.4; if (u.kbT > 0) u.kbT -= dt; v.x = damp(v.x, tx, k, dt); v.z = damp(v.z, tz, k, dt); u.spd = v.x * s + v.z * c; u.side = v.x * c - v.z * s; u.yr = damp(u.yr, i.turn * eff(u, 'turn') * (q ? 1.1 : 1.35), 11, dt); u.yaw += u.yr * dt; u.roll = damp(u.roll, 0, 6, dt);
    if (q && u.ground && !n && u.evd <= 0) u.anchor = Math.min(1, u.anchor + dt * 2.2); else u.anchor = Math.max(0, u.anchor - dt * 5);
    if (u.form === FORM.VEHICLE) { v.y = 0; } else {
      if (i.vert > 0 && u.ground && !u.jh) { v.y = (q ? 17 : 22) * Math.sqrt(sc); u.ground = false; u.jh = true; u.jumps = 0; if (sc < 3) { G.audio.sfx('jump', p, .7); G.fx.dust(p.x, lowY(u), p.z, 4, 2 * sc); } }
      else if (i.vert > 0 && !u.ground && !u.jh && !u.jumps && u.energy > 14) { u.jh = true; u.jumps = 1; u.energy -= 12; v.y = Math.max(v.y, 0) * .4 + (q ? 20 : 27) * Math.sqrt(sc); u.thr = .3; if (n) { v.x = tx * 1.25; v.z = tz * 1.25; } G.audio.sfx('boost', p, .8); _x.set(p.x, lowY(u), p.z); G.fx.ring(_x, 8 * sc, u.team ? 0xff8855 : 0x77ccff, .35); } // 二段ブースト跳躍
      else if (i.vert > 0 && u.energy > 1 && !u.ground) { v.y = Math.min(Math.max(v.y, v.y + (q ? 42 : 60) * dt), Math.max(v.y - 30 * dt, q ? 14 : 24)); u.energy -= 16 * dt; u.thr = Math.max(u.thr || 0, .15); } if (i.vert <= 0) u.jh = false; u.thr = Math.max(0, (u.thr || 0) - dt);
      if (!u.ground) { const dv = u.dropping ? -58 : -40; const gv = G.grav || 1, fs = -18 * Math.sqrt(gv); v.y -= (i.vert < 0 ? 78 : 30 * gv) * dt; v.y = Math.max(v.y, i.vert < 0 ? -92 : dv); if (u.thr <= 0 && i.vert === 0 && v.y < fs && u.energy > 0 && !u.dropping) v.y = damp(v.y, fs, 1.6, dt); if (u.dropping && p.y - W.height(p.x, p.z) < 46) { v.y = damp(v.y, -14, 6, dt); u.thr = .2; } } }
  }
  // 回避・踏み込み・ロールの上書き
  if (u.evT > 0) u.evT -= dt; if (u.iv > 0) u.iv -= dt; if (u.evd > 0) { u.evd -= dt; if (u.form === 0) { v.x += (u.evx - (v.x * c - v.z * s) * c * .2) * Math.min(1, dt * 7); v.z += (u.evz + (v.x * c - v.z * s) * s * .2) * Math.min(1, dt * 7); } else { v.x = u.evx; v.z = u.evz; if (v.y < 0) v.y *= .5; } }
  if (u.rollS) { u.rollA += u.rollS * dt * TAU / .46; if (Math.abs(u.rollA) >= TAU) { u.rollA = 0; u.rollS = 0; } } if (u.lgT > 0) { u.lgT -= dt; v.x = u.lgx; v.z = u.lgz; if (u.lgy) { v.y = u.lgy; u.ground = false; } if (u.lgT <= 0) { v.x *= .25; v.z *= .25; v.y *= .3; } }
  if (boost) { u.energy -= (u.form === 0 ? 14 : 19) * dt; if (!was && u === G.player) G.audio.sfx('boost', p, .8); } else if (!(u.thr > 0)) u.energy = Math.min(100, u.energy + (u.ground ? 34 : 19) * dt); u.energy = clamp(u.energy, 0, 100); u.boosting = boost;
  p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt; if (u.flying) return; u.foot = u.rig.footH();
  const lo = lowY(u); if (!u.isStatic && W.pushOut(p, u.r * (sc > 3 ? .35 : .75), lo, topY(u)) && u.form === 0) { u.spd *= 1 - 2.4 * dt; if (u === G.player && u.spd > 70 && !(u.scr > G.time)) { u.scr = G.time + .4; G.shake = Math.max(G.shake, .55); G.fx.spark(p, 12, 0xffc070, 22, .6); G.audio.sfx('hit', null, .6); } }
  if (!u.isStatic) for (const o of G.units) { if (!o.building || o.dead || o === u) continue; const dx = p.x - o.pos.x, dz = p.z - o.pos.z, R = o.r * 1.25 + u.r * .5, d = Math.hypot(dx, dz); if (d < R && lo < topY(o) - 2) { const q = R / Math.max(d, .01); p.x = o.pos.x + (d < .01 ? R : dx * q); p.z = o.pos.z + dz * q; } } // 動力炉などの中へは入れない
  const fl = W.floor(p.x, lo, p.z, u.form === 0 ? 1.5 : 4 * sc);
  if (u.form === 0) { const m = fl + 3.2 * sc; if (p.y < m) { p.y = m; if (v.y < -25 && u === G.player) { G.shake = Math.max(G.shake, .5); G.fx.dust(p.x, fl, p.z, 6, 3); } v.y = Math.max(v.y, 0); } }
  else { const h = fl + u.foot; if (u.form === FORM.VEHICLE) { p.y = h; const a = W.height(p.x + s * 3, p.z + c * 3), b = W.height(p.x - s * 3, p.z - c * 3); u.pitch = damp(u.pitch, Math.atan2(a - b, 6), 6, dt); } else { u.pitch = damp(u.pitch, 0, 6, dt); if (p.y <= h + (u.ground ? 1.6 : 0) && v.y <= .5) { if (!u.ground) land(u, fl, sc, v.y); p.y = u.ground && p.y > h ? damp(p.y, h, 18, dt) : h; u.ground = true; u.dropping = false; v.y = 0; } else if (p.y > h + 1.6) u.ground = false; } }
  if (p.y < fl) p.y = fl + u.foot; // 地形すり抜けの最終防止
}
function land(u, fl, sc, vy) {
  const p = u.pos; u.jumps = 0; u.landV = -vy; if (vy < -12) { G.audio.sfx('land', p, clamp(sc, .7, 2)); G.fx.dust(p.x, fl, p.z, 6, 2.4 * sc); if (u === G.player) { G.shake = Math.max(G.shake, clamp(-vy / 90, .18, .5)); G.dip = clamp(-vy / 40, .3, 1.2); } else if (u.dropping) G.fx.dust(p.x, fl, p.z, 8, 4 * sc); }
  // 四脚強襲着地: 空中で四脚へ変形して急降下すると、着地の衝撃波で周囲を吹き飛ばす
  if (u === G.player && u.form === 2 && u.tb > 0 && vy < -26) { _x.set(p.x, fl + 1.5, p.z); G.fx.ring(_x, 34, 0x8fd8ff, .5); G.fx.flash(_x, 9, 0xbfeaff, .2, 2); G.fx.dust(p.x, fl, p.z, 12, 5); G.audio.sfx('quake', p, 1.2); G.shake = Math.max(G.shake, .8); let n = 0; for (const t of G.units) { if (!hostile(u, t)) continue; const d = Math.hypot(t.pos.x - p.x, t.pos.z - p.z) - t.r; if (d < 34 && lowY(t) - fl < 14) { center(t, _w); hurt(t, 190 * u.dmgMul * (u.st.heavy || 1), u, _w.clone(), { blast: true, kb: 34 }); n++; } } if (n) G.hud.pop('強襲着地'); u.guard = Math.max(u.guard, 1.5); }
}
export function setForm(u, f) {
  if (!u.rig.isMech || u.rig.morphing || u.form === f) return false; u.rig.setForm(f); const from = u.form; u.form = f; G.audio.sfx('transform', u.pos, u === G.player ? .9 : .6);
  if (f === 0) { const h = Math.hypot(u.vel.x, u.vel.z); u.spd = Math.max(u === G.player ? 75 : 20, h); u.ground = false; u.vel.y = Math.max(u.vel.y, 22); u.pitch = 0; u.side = 0; if (u === G.player) { u.spd = Math.max(u.spd, eff(u, 'fly') * .7); G.fx.dust(u.pos.x, lowY(u), u.pos.z, 8, 3); } } else if (from === 0) { u.ground = false; u.vel.y = clamp(u.vel.y, -10, 24); u.skid = 0; }
  // 変形ボーナス: 直後3秒は新しい形態の長所が伸び、変形開始の一瞬は無敵
  if (u === G.player && u.tbCd <= 0) { u.tb = 3; u.tbF = f; u.tbCd = 4.2; u.iv = Math.max(u.iv, .24); u.energy = Math.min(100, u.energy + 25); for (const w of u.weapons) if (w && w.rel > 0) w.rel = Math.min(w.rel, .45); if (f === 2) u.guard = 1.6; u.jumps = 0; center(u, _x); G.fx.ring(_x, 11, [0x66ccff, 0xff8ad0, 0xffc766][f], .4); }
  return true;
}
// 状態タイマー(全ユニット毎フレーム)
export function tickState(u, dt) { if (u.tb > 0) u.tb -= dt; if (u.tbCd > 0) u.tbCd -= dt; if (u.fury > 0) u.fury -= dt; if (u.guard > 0) u.guard -= dt; if (u.down > 0) u.down -= dt; if (u.stg > 0) u.stg = Math.max(0, u.stg - 14 * dt); if (u.flinch > 0) u.flinch = Math.max(0, u.flinch - dt * 5); u.kn = damp(u.kn, u.down > .25 && !u.flying && u.form ? 1 : u.crouch || 0, u.down > .25 ? 7 : 5, dt); }
const rs = { spd: 0, side: 0, ground: false, aim: 0, tyaw: 0, boost: false, turn: 0, vy: 0, kneel: 0, anchor: 0, combo: 0, lunge: 0, stun: 0 };
export function wpPos(u, w) { const d = w.d, r = u.rig; if (d.b && r.isMech) return r.worldPoint(d.b, d.p[0], d.p[1], d.p[2], w.pos); return w.pos.set(d.p[0], d.p[1], d.p[2]).applyMatrix4(r.root.matrixWorld); }
// 巨大兵器に踏まれた木を倒す: 地形側が持つ配置表のうち、範囲内の樹木(0松/2広葉)を切り株の大きさにする
export function fellTrees(x, z, r) {
  const W = G.world, P = W && W.props; if (!P || !P.get) return 0; const C = 512, N = 64; let n = 0; for (let j = Math.floor((z - r) / C); j <= Math.floor((z + r) / C); j++) for (let i = Math.floor((x - r) / C); i <= Math.floor((x + r) / C); i++) { const a = P.get(((j + N / 2) % N + N) % N * N + ((i + N / 2) % N + N) % N); if (!a) continue; for (let o = 0; o + 6 < a.length; o += 7) { if (a[o + 5] !== 0 && a[o + 5] !== 2 || a[o + 3] < .2) continue; const X = i * C + a[o], Z = j * C + a[o + 2]; if ((X - x) * (X - x) + (Z - z) * (Z - z) > r * r) continue; a[o + 3] = .09; if (++n <= 5 && G.fx) { _x.set(X, a[o + 1] + 5, Z); G.fx.dust(X, a[o + 1] + 2, Z, 3, 6); G.fx.smoke(_x, 4, .1, 1.4, 5); } } } if (n) W.propDirty = true; return n;
}
export function syncRig(u, dt, force) {
  const r = u.rig; if (!r) return; if (dt) tickState(u, dt); const kn = u.kn * (u.form === 1 ? .3 : .22) * (u.foot || 0); r.root.position.set(u.pos.x, u.pos.y - kn, u.pos.z); r.root.rotation.set(-u.pitch + u.kn * (u.form === 1 ? .3 : .14) - u.flinch * .14, u.yaw, u.roll + u.rollA); u.acc += dt; const cam = G.camera.position, d = Math.hypot(u.pos.x - cam.x, u.pos.y - cam.y, u.pos.z - cam.z); u.cd_ = d; const vis = d < G.q.view * 1.05 + (u.scale > 3 || u.flying ? 500 : 0); r.root.visible = vis && !u.hidden; if (u.wp) for (const w of u.wp) wpPos(u, w); if (!vis && !force) { u.acc = 0; return; }
  const n = d > 320 && (u.scale || 1) < 3 ? G.q.rigFar : 1; if (!force && n > 1 && (G.frame + u.id) % n) return; rs.spd = u.spd; rs.side = u.side; rs.ground = u.ground; rs.aim = u.form === 0 ? 0 : u.aim; rs.tyaw = u.tyaw; rs.boost = u.boosting || u.evd > 0 || u.lgT > 0; rs.turn = u.yr; rs.vy = u.vel.y; rs.kneel = u.kn; rs.anchor = u.anchor; rs.combo = u.cmb || 0; rs.lunge = u.lgT; rs.stun = u.stun; r.update(u.acc, rs); u.acc = 0; const dv = Math.round((1 - u.hp / u.maxHp) * 25) / 25; if (dv !== r.dv_) { r.dv_ = dv; r.setDamage && r.setDamage(dv); } // 損傷の見た目は値が変わったときだけ反映
  if (r.popLock) while (r.popLock(_v)) if (d < 160) { G.fx.spark(_v, u === G.player ? 5 : 3, 0xffe2a8, 9 * Math.sqrt(u.scale || 1), .3 * Math.sqrt(u.scale || 1)); }
  if (r.step && d < 160 + (u.scale || 1) * 60) { G.audio.sfx('step', u.pos, (u === G.player ? .35 : .5) * u.scale); if (u.boss && !u.ace && !u.flying) fellTrees(u.pos.x, u.pos.z, u.r * 1.5); if ((u.scale || 1) > 3) { G.fx.dust(u.pos.x, lowY(u), u.pos.z, 4, 5); if (G.player && d < 260) G.shake = Math.max(G.shake, .34 * (1 - d / 320)); } r.step = false; }
}
const FCOL = { 0: 0x55bbff, 1: 0xff7744 };
export function unitFx(u, dt) {
  if (u.cd_ > G.q.view * .8) return; if (u.rig.isMech || u.flying) { const pw = u.form === 0 ? clamp(Math.abs(u.spd) / (u.st.fly || 100), .15, 1) * .55 + (u.boosting ? .75 : 0) : u.boosting || u.evd > 0 || u.lgT > 0 ? 1 : 0, vt = u.thr > 0 ? 1 : 0; if (pw > .1 || vt) u.rig.flames(G.fx, pw, FCOL[u.team], vt); }
  const sc = u.scale || 1, near_ = u.cd_ < 300; if (u.boosting && u.ground && chance(.5)) G.fx.dust(u.pos.x, lowY(u), u.pos.z, 2, 2.4 * sc);
  if (u.form === 0 && near_ && !u.flying) { // 低空の砂煙と、旋回時の翼端の雲
    if (u.alt < 26 && u.spd > 80 && chance(.55)) { const b = u.spd * .05; G.fx.dust(u.pos.x - Math.sin(u.yaw) * b, u.pos.y - u.alt, u.pos.z - Math.cos(u.yaw) * b, 1, 3.4); }
    if ((Math.abs(u.yr) > u.st.turn * .62 && u.spd > 70 || u.rollS) && chance(.8)) { const cr = Math.cos(u.roll + u.rollA), sr = Math.sin(u.roll + u.rollA), w = 4.6 * sc, c = Math.cos(u.yaw), s = Math.sin(u.yaw); for (const k of [-1, 1]) { _v.set(u.pos.x + c * cr * w * k - s * 1.5, u.pos.y + sr * w * k, u.pos.z - s * cr * w * k - c * 1.5); G.fx.trail(_v, 0xbfe4ff, .55, .32); } } }
  if (u.cd_ < 420 && !u.isStatic && u.form !== 0 || u.form === 0 && u.cd_ < 260) { const h = G.world.height(u.pos.x, u.pos.z), a = lowY(u) - h; if (a < 60 && !G.q.shadow) G.fx.blob(u.pos.x, Math.max(h, lowY(u) - 2 > h + 8 ? h : Math.min(lowY(u), h + 12)), u.pos.z, u.r * (1.15 - a / 90)); }
  if (u === G.player) { if (u.fury > 0 && chance(dt * 22)) { center(u, _v); _v.x += rand(-2, 2); _v.y += rand(-2, 2); _v.z += rand(-2, 2); G.fx.trail(_v, 0x66f0ff, .8, .4); } if (u.tb > 0 && chance(dt * 18)) { center(u, _v); _v.x += rand(-2, 2); _v.y += rand(-3, 2); _v.z += rand(-2, 2); G.fx.trail(_v, [0x66ccff, 0xff8ad0, 0xffc766][u.tbF] || 0xffffff, .7, .35); } }
  if (u.down > 0 && chance(dt * 14)) { center(u, _v); _v.x += rand(-1, 1) * u.r * .7; _v.y += rand(0, 1) * capH(u) * .7; _v.z += rand(-1, 1) * u.r * .7; G.fx.spark(_v, 4, 0x9fdcff, 11 * Math.sqrt(sc), .4 * Math.sqrt(sc)); }
  if (u.wp) for (const w of u.wp) if (w.broken && chance(dt * 9)) { G.fx.smoke(w.pos, 2.4 * Math.sqrt(sc), .08, 1.8, 7); if (chance(.4)) G.fx.trail(w.pos, 0xff7a30, 2.2 * Math.sqrt(sc), .5); }
  const k = u.hp / u.maxHp; if (k < .5 && chance(dt * (k < .25 ? 16 : 7))) { center(u, _v); _v.x += rand(-1, 1) * u.r * .5; _v.z += rand(-1, 1) * u.r * .5; G.fx.smoke(_v, 1.6 * sc, .12, 1.5, 5); if (k < .25 && chance(.4)) G.fx.spark(_v, 4, 0xffb060, 9, .4 * Math.sqrt(sc)); }
  for (const n in u.pbroken) if (chance(dt * 5) && u.rig.isMech) { u.rig.worldPoint({ head: 'torso', armL: 'torso', armR: 'torso', legs: 'shinL', wings: 'torso', engine: 'pack' }[n], n === 'armL' ? 1.3 : n === 'armR' ? -1.3 : 0, n === 'legs' ? -1.8 : 1, 0, _v); G.fx.smoke(_v, 1.1 * sc, .1, 1, 3); if (chance(.5)) G.fx.spark(_v, 3, 0xffe080, 8, .35 * Math.sqrt(sc)); }
}
// --- ダメージ ---
export function hurt(u, dmg, src, pos, o = {}) {
  if (u.dead || u.invuln || dmg <= 0) return false; if (src && src.team === u.team) return false; const mine = src && src === G.player; if (u.wp && !o.part) { const w = wpAt(u, pos, o); if (w) o.part = 'w' + w.i; }
  if (mine) { // 機体の特技(攻撃側)
    const k = src.perk; if (k === 'back' && !u.isStatic && Math.abs(angDiff(u.yaw, Math.atan2(src.pos.x - u.pos.x, src.pos.z - u.pos.z))) > 1.9) dmg *= 1.3; else if (k === 'maw' && u.hp < u.maxHp * .5) dmg *= 1.25; else if (k === 'breaker' && u.rig && !u.rig.isMech && !u.boss) dmg *= 1.4; else if (k === 'iai' && o.melee) src.armor = Math.min(src.maxArmor, src.armor + src.maxArmor * .04);
  }
  if (!u.local) { if (mine && G.net) { G.net.hit(u, dmg, o.part, o); if (u.rig) u.rig.flash = .16; G.hud.hitMark(false); } return true; }
  if (src && !src.local) return netDamage(u, dmg, src, pos, o); return apply(u, dmg, src, pos, o);
}
// 敵(ホスト管理)の攻撃は、被弾側の端末だけが判定する
function netDamage(u, dmg, src, pos, o) { if (src.remote) return false; return apply(u, dmg, src, pos, o); }
// 着弾点と弾道から、当たった弱点を求める(裏側の弱点には届かない)
function wpAt(u, pos, o) {
  if (!pos) return null; let b = null, bt = 1e9; const d = o.dir; for (const w of u.wp) { if (w.broken || !w.open) continue; const dx = w.pos.x - pos.x, dy = w.pos.y - pos.y, dz = w.pos.z - pos.z; if (d) { const l = Math.hypot(d.x, d.y, d.z) || 1, t = (dx * d.x + dy * d.y + dz * d.z) / l; if (t < -w.r || t > Math.max(u.box ? w.r * 2.2 : u.r * 1.05, w.r * 1.6)) continue; const q = dx * dx + dy * dy + dz * dz - t * t; if (q < w.r * w.r && t < bt) { bt = t; b = w; } } else { const q = Math.hypot(dx, dy, dz); if (q < w.r + (o.splash || (o.melee ? 12 : 4)) && q < bt) { bt = q; b = w; } } } return b;
}
export function apply(u, dmg, src, pos, o = {}) {
  if (u.dead) return false; if (u.fav && src && src.kind === 'ally') dmg = Math.min(dmg, Math.max(0, u.hp + u.armor - u.maxHp * .35)); const pl = u === G.player; if (pl && src && G.mission && G.mission.pr) dmg = Math.min(dmg * (u.hp < u.maxHp * .47 ? .4 : 1), u.maxHp * .1); if (u.iv > 0) { justDodge(u, src); return false; } if (u.shieldBy && u.shieldBy()) { G.fx.flash(u.pos, u.r * 1.1, 0xb060ff, .15, 1.1); return true; }
  if (u.form === FORM.QUAD && !u.boss) dmg *= u.team === 0 ? .74 - .12 * u.anchor : .9; if (u.guard > 0) dmg *= .55; if (u.down > 0) dmg *= 1.5;
  if (u.kind === 'heavy' && src && src.pos) { const a = Math.abs(angDiff(u.yaw, Math.atan2(src.pos.x - u.pos.x, src.pos.z - u.pos.z))); if (a < 1) { dmg *= .62; if (pos && src === G.player) G.fx.spark(pos, 3, 0xdfe8ff, 16, .3); } else if (a > 2.1) { dmg *= 1.6; if (src === G.player && !(u.bkT > G.time)) { u.bkT = G.time + 2; G.hud.pop('背面直撃'); } } }
  if (pl && u.perk === 'shell' && u.form === FORM.QUAD) dmg *= .75;
  if (u.dr) dmg *= u.dr; let w = null; if (u.wp && o.part && o.part[0] === 'w') { w = u.wp[+o.part.slice(1)]; if (w && !w.broken && w.open) { dmg *= w.d.k || 1.6; w.hp -= dmg; w.hitT = G.time; } else w = null; }
  const a = Math.min(u.armor, dmg * .65); u.armor -= a; const h = dmg - a; u.hp -= h; u.hitT = 0; u.lastHit = src; u.dodge = true; if (u.rig) u.rig.flash = u === G.player ? .05 : w ? .2 : .11; u.flinch = Math.min(1, u.flinch + dmg / (u.maxHp * .12));
  if (u.rig && u.rig.isMech && !u.boss) { let k = o.part; if (!k) { const y = pos ? (pos.y - lowY(u)) / Math.max(1, topY(u) - lowY(u)) : .5, r = Math.random(); k = u.form === 0 ? (r < .4 ? 'wings' : r < .75 ? 'engine' : r < .85 ? 'legs' : null) : y > .82 ? (r < .6 ? 'head' : null) : y > .45 ? (r < .3 ? 'armL' : r < .6 ? 'armR' : r < .75 ? 'wings' : null) : r < .7 ? 'legs' : r < .85 ? 'engine' : null; } if (k && !u.pbroken[k] && u.pmax[k]) { u.parts[k] -= dmg * (pl ? .42 : .55); if (u.parts[k] <= 0) breakPart(u, k); } }
  // よろけと吹き飛ばし
  if (!pl && !u.boss && !u.isStatic && u.team === 1) { u.stg += dmg / u.maxHp * 100 * (o.melee ? 1.5 : o.blast ? 1.15 : .55); if (u.stg > (u.ace ? 60 : u.kind === 'heavy' ? 52 : 36) && u.stun <= 0) { u.stg = 0; knockDown(u, u.ace ? .6 : .95); } if (o.kb && src && src.pos) { const dx = u.pos.x - src.pos.x, dz = u.pos.z - src.pos.z, l = Math.hypot(dx, dz) || 1, k = o.kb / (u.kind === 'heavy' ? 2.2 : 1) / Math.max(1, u.scale); u.vel.x = dx / l * k; u.vel.z = dz / l * k; if (u.form !== 0 && u.form !== 3) { u.vel.y = Math.max(u.vel.y, k * .22); u.ground = false; } u.kbT = .35; } }
  if (pl) { G.shake = Math.max(G.shake, clamp(dmg / 150, .14, .95)); G.hitK = Math.min(1, (G.hitK || 0) + dmg / 140); G.audio.sfx(u.armor > 0 ? 'armor' : 'hit', null, .9); G.audio.sfx('hit', null, clamp(dmg / 70, .3, 1)); G.hud.hurt(src ? src.pos : pos, dmg); u.dmgTaken = (u.dmgTaken || 0) + dmg; } else if (src === G.player) { G.hud.hitMark(u.hp <= 0, !!w); G.audio.sfx('mark', null, w ? 1.2 : .8); G.stats && (G.stats.dmg = (G.stats.dmg || 0) + dmg); }
  if (w && w.hp <= 0 && u.hp > 0) breakWeak(u, w); if (pl && u.hp <= 0 && u.perk === 'rebirth' && !u.reborn) { u.reborn = true; u.hp = u.maxHp * .4; u.armor = Math.max(u.armor, u.maxArmor * .4); u.iv = Math.max(u.iv, 2.2); center(u, _v); G.fx.explode(_v, 16, false); G.fx.ring(_v, 60, 0xffa030, .9); G.fx.flash(_v, 22, 0xffc060, .5, 2); G.audio.sfx('boomL', u.pos, 1.4); G.hud.banner('不死鳥 復活', 'REBIRTH', 'boss'); return true; }
  if (u.hp <= 0) kill(u, src); return true;
}
// 機体の特技(回復系)。自分の端末が持つ味方だけを回復させるので、オンラインでも二重にならない
export function perkTick(p, dt) {
  const cap = (u, h, a) => { if (u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * h * dt); if (u.armor < u.maxArmor) u.armor = Math.min(u.maxArmor, u.armor + u.maxArmor * a * dt); };
  if (p.perk === 'moon' && p.hitT > 3) cap(p, 0, .09); if (p.perk === 'sea' && G.world.wet(p.pos.x, p.pos.z) && p.pos.y - G.world.height(p.pos.x, p.pos.z) < 60) { cap(p, .018, .03); if (chance(dt * 8)) { center(p, _v); G.fx.trail(_v, 0x60e8ff, 1.2, .5); } }
  for (const h of G.units) { if (h.perk !== 'aid' || h.dead || h.team !== p.team) continue; for (const u of G.units) if (u.local && !u.dead && u.team === h.team && !u.isStatic && Math.hypot(u.pos.x - h.pos.x, u.pos.z - h.pos.z) < 220) cap(u, .008, 0); break; }
}
// 弱点破壊: 大爆発+ダウン。以後その部位の攻撃は使えない(boss.jsがonWeakで参照)
export function breakWeak(u, w, quiet) { if (w.broken) return; w.broken = true; w.hp = 0; w.pos.y += 0; G.fx.explode(w.pos, clamp(w.r * 3.4, 14, 34)); G.audio.sfx('break', w.pos, 1.6); for (let i = 0; i < 6; i++) G.fx.chunk(w.pos, 14, [.22, .2, .22], rand(1, 3)); if (quiet) return; G.shake = Math.max(G.shake, .8); if (!online()) { G.slow = .3; G.later(.12, () => { G.slow = 1; }); } G.hud.pop(`${w.name} 破壊`); if (u.local) { if (u.ai) u.ai.brokeW = w; if (w.d.stun) knockDown(u, w.d.stun); u.hp = Math.max(1, u.hp - u.maxHp * .03); if (online() && G.net.isHost) G.net.ev({ k: 'wp', s: u.id, i: w.i }); } }
export function breakPart(u, k, quiet) { u.pbroken[k] = true; u.parts[k] = 0; u.rig.broken.add(k); if (quiet) return; center(u, _v); G.fx.explode(_v, 5 * u.scale, false); G.audio.sfx('break', u.pos); for (let i = 0; i < 3; i++) G.fx.chunk(_v, 7 * u.scale, [.3, .3, .32], rand(.5, 1.2) * u.scale); if (u === G.player) { G.hud.notice(`${PART_NAME[k]}破損 — 性能低下`, 'warn'); G.audio.sfx('warn'); } else if (u.lastHit === G.player) G.hud.pop(`${PART_NAME[k]}破壊`); }
export function restorePart(u, k) { delete u.pbroken[k]; u.parts[k] = u.pmax[k]; u.rig.broken.delete(k); }
// ---- 撃破演出: 戦闘機は火を噴いて墜落、メカは膝をついてから爆散、ボスは連鎖爆発 ----
const wrecks = [];
export function clearWrecks() { wrecks.length = 0; }
export function updateWrecks(dt) {
  for (const u of G.units) { if (u.dead || u.isStatic || !u.local) continue; const h = G.world.height(u.pos.x, u.pos.z); if (u.pos.y < h + .5) { u.pos.y = h + (u.form === 0 ? 3.2 * (u.scale || 1) : u.foot); if (u.vel.y < 0) u.vel.y = 0; } } // 全機の最終補正: 地形の下へ潜らせない
 
  for (let i = wrecks.length - 1; i >= 0; i--) {
    const k = wrecks[i], u = k.u; k.t += dt; if (u.gone) { wrecks.splice(i, 1); continue; } let end = k.t > k.du;
    if (k.m === 0) { u.vel.y -= 34 * dt; u.pos.addScaledVector(u.vel, dt); u.pitch = damp(u.pitch, -.9, 1.6, dt); u.rollA += k.s * dt; u.yaw += k.s * .12 * dt; const h = G.world.height(u.pos.x, u.pos.z) + 1.5; if (u.pos.y < h || G.world.solid(u.pos.x, u.pos.y, u.pos.z)) end = true; if (u.cd_ < G.q.view) { G.fx.trail(u.pos, 0xff7a30, 2.6 * u.scale, .5); if (chance(.7)) G.fx.smoke(u.pos, 2.2, .07, 1.6, 2); } }
    else if (k.m === 1) { u.kn = damp(u.kn, 1, 7, dt); const h = G.world.floor(u.pos.x, lowY(u), u.pos.z, 4) + u.foot; u.vel.x *= 1 - 4 * dt; u.vel.z *= 1 - 4 * dt; u.vel.y -= 34 * dt; u.pos.addScaledVector(u.vel, dt); if (u.pos.y < h) { u.pos.y = h; u.vel.y = 0; } if (chance(dt * 22)) { center(u, _v); _v.x += rand(-2, 2) * u.scale; _v.y += rand(-2, 3) * u.scale; _v.z += rand(-2, 2) * u.scale; G.fx.spark(_v, 6, 0xffd080, 14, .5); if (chance(.4)) G.fx.flash(_v, 2.5 * u.scale, 0xffa050, .12); } }
    else { // ボス: 沈み込みながら誘爆
      const p = k.t / k.du; if (u.flying) { u.vel.y = damp(u.vel.y, -46, .8, dt); u.pitch = damp(u.pitch, -.3, .6, dt); u.roll = damp(u.roll, .42, .5, dt); u.pos.x += Math.sin(u.yaw) * 40 * dt; u.pos.z += Math.cos(u.yaw) * 40 * dt; u.pos.y += u.vel.y * dt; if (u.pos.y < G.world.height(u.pos.x, u.pos.z) + 12) { end = true; } } else { u.kn = damp(u.kn, 1.15, 2, dt); u.roll = Math.sin(k.t * 31) * .012 * (1 + p * 2); if (u.form === 0) { u.pos.y = Math.max(G.world.height(u.pos.x, u.pos.z) + u.r * .5, u.pos.y - 40 * p * dt * 2); } }
      k.n -= dt; if (k.n <= 0) { k.n = lerp(.26, .07, p); const R = u.r * 1.1; _v.set(u.pos.x + rand(-R, R), lerp(lowY(u), topY(u), rand()), u.pos.z + rand(-R, R)); if (u.box) { const z = rand(-80, 80); _v.set(u.pos.x + Math.sin(u.yaw) * z + rand(-14, 14), u.pos.y + rand(-8, 18), u.pos.z + Math.cos(u.yaw) * z + rand(-14, 14)); } G.fx.explode(_v, rand(8, 18) * (u.ace ? .5 : 1), chance(.6)); G.shake = Math.max(G.shake, .35 + p * .5); } }
    if (end) { wrecks.splice(i, 1); blast(u, k.R); u.hidden = true; if (u.rig) u.rig.root.visible = false; const q = u; G.later(.05, () => { q.gone || removeUnit(q); }); }
  }
}
function blast(u, R) {
  const C = center(u, V()); G.fx.explode(C, R); if (R > 26) { G.fx.flash(C, R * 1.6, 0xfff2d8, .5, 2.4); G.fx.ring(C, R * 6, 0xffc080, 1.1); G.fx.ring(C, R * 3.4, 0xffffff, .7); G.audio.sfx('boomL', C, 2.6); G.shake = Math.max(G.shake, 1.5); for (let i = 0; i < 14; i++) G.fx.chunk(C, R * .55, [.17, .16, .18], rand(1.4, 4)); for (let i = 0; i < 7; i++) G.later(.12 + .13 * i, () => { _w.set(C.x + rand(-R, R) * 1.1, C.y + rand(-.3, .8) * R * .6, C.z + rand(-R, R) * 1.1); G.fx.explode(_w, R * rand(.3, .6), i % 2 === 0); }); }
  else { for (let i = 0; i < 4; i++) G.fx.chunk(C, 10 * (u.scale || 1), [.26, .25, .25], rand(.5, 1.3) * (u.scale || 1)); if (G.player && !u.isStatic && C.distanceTo(G.player.pos) < 60) G.shake = Math.max(G.shake, .4); }
}
export function kill(u, src) {
  if (u.dead) return; u.dead = true; u.hp = 0; u.boosting = false; const C = center(u, _v), R = u.boss ? (u.ace ? 26 : 46) : u.building ? 32 : 10 * Math.max(1, u.scale || 1), me = u === G.player;
  if (online() && G.net.isHost && u.team === 1) G.net.ev({ k: 'die', id: u.id, x: C.x, y: C.y, z: C.z, r: R }); const near_ = u.cd_ < G.q.view * .7 && !u.remote && !me; let m = -1;
  if (near_ && u.rig && u.rig.isMech || u.boss && !u.remote) { if (u.boss) m = 2; else if (u.form === 0 && u.pos.y - G.world.height(u.pos.x, u.pos.z) > 14) m = 0; else if (u.form && chance(.55)) m = 1; }
  if (m < 0) { blast(u, R); if (!me && !u.remote) { u.hidden = true; G.later(0, () => { u.gone || removeUnit(u); }); } }
  else { center(u, _v); G.fx.explode(_v, m === 2 ? 20 : 7 * u.scale); wrecks.push({ u, m, t: 0, n: 0, R, s: rand(5, 11) * (chance(.5) ? 1 : -1), du: m === 0 ? rand(1.1, 2.4) : m === 1 ? rand(.45, .8) : u.ace ? 1.6 : 3.4 }); if (m === 2) u.invuln = true; }
  if (src === G.player && !u.boss && !online() && u.cd_ < 160) G.slowT = Math.max(G.slowT || 0, .05); G.onKill && G.onKill(u, src);
}
export const hostile = (a, b) => a.team !== b.team && !b.dead;
export const aimAngles = (u, t, out) => { const dx = t.x - u.pos.x, dz = t.z - u.pos.z; out.yaw = Math.atan2(dx, dz); out.d = Math.hypot(dx, dz); out.pitch = Math.atan2(t.y - u.pos.y, out.d); return out; };
