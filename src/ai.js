// 敵・味方AI。思考は低頻度(品質設定依存)、移動だけ毎フレーム。兵種ごとに役割と予告動作を持つ
import { G, V, clamp, rand, chance, angDiff, dist2, dist3, FORM, TAU } from './core.js';
import { drive, setForm, center, hostile, eff, evade, lowY, topY, spawnEnemy } from './units.js';
import { Combat } from './combat.js';
import { bossUpdate } from './boss.js';
const _t = V(), _p = V(), _q = V();
const CONE = { fighter: .22, tank: 3.2, apc: 3.2, truck: 0, mech: .5, quad: .5, heavy: .6, ace: .45, turret: 7 };
const attackers = new Set(); export const clearTokens = () => attackers.clear();
export function alertSquad(u) { for (const e of G.units) if (e.team === u.team && e !== u && e.ai && !e.ai.alert && dist2(e.pos, u.pos) < 420) { e.ai.alert = true; e.ai.reactT = rand(.4, 1.4); } }
function target(u) {
  let best = null, bs = 1e9; const R = u.ai.alert ? 1500 : (u.st.lock || 700) * .8;
  for (const t of G.units) { if (!hostile(u, t) || t.hidden || t.invuln && t !== G.player || t.kind === 'crate') continue; if (u.team === 0 && t.building && !(G.player && G.player.lock === t)) continue; const d = dist3(u.pos, t.pos), st = t.st ? clamp(t.st.stealth || 1, .6, 2.4) : 1; if (!u.ai.alert && d > R / st || d > 1600) continue; let s = d * (t === G.player || t.remote ? .75 : 1) + (t.building && !t.outpost ? 200 : 0); if (u.ai.prey && t === u.ai.prey) s *= .3; if (t === u.tgt) s *= .75; if (u.team === 0 && G.player && G.player.lock === t) s *= .5; if (s < bs) { bs = s; best = t; } } return best;
}
export function initAI(u, o = {}) { u.ai = { t: rand(.3), st: 'idle', stT: 0, side: chance(.5) ? 1 : -1, sideT: 0, slot: rand(TAU), alert: !!o.alert, wp: null, reactT: .7, jumpT: rand(2, 5), hold: !!o.hold, path: o.path || null, formT: 3, fireT: rand(.5, 2), call: 0, wu: null, wuT: 0, ap: V(), meleeT: rand(2, 4), evT: rand(1, 3), digT: rand(1, 3), artT: rand(3, 7), covT: 0, cov: null, fi: 0, lead: null, ...o }; return u; }
const turnTo = (u, yaw, k = 2.6) => { u.inp.turn = clamp(angDiff(u.yaw, yaw) * k, -1, 1); };
const bearing = (u, x, z) => Math.atan2(x - u.pos.x, z - u.pos.z);
export function aiUpdate(u, dt) {
  const a = u.ai, i = u.inp; if (!a || u.dead) return; if (u.boss) return bossUpdate(u, dt); a.t -= dt; a.stT -= dt; a.sideT -= dt; a.jumpT -= dt; a.fireT -= dt; a.formT -= dt; a.meleeT -= dt; a.evT -= dt; a.digT -= dt; a.artT -= dt; u.hitT += dt;
  if (a.t <= 0) { a.t = 1 / G.q.aiHz * rand(.8, 1.3) * (u.cd_ > 700 && !(G.net && G.net.playing) ? 2.5 : 1); think(u, a); } if (u.isStatic) { aimFire(u, a, dt); return; } i.boost = false; u.crouch = 0;
  if (u.dropping) { i.fwd = i.strafe = i.turn = i.vert = 0; } else if (u.team === 0) ally(u, a, dt); else if (!u.tgt) idle(u, a, dt); else (T[u.kind] || T.mech)(u, a, dt, u.tgt); separate(u); drive(u, dt); if (u.tgt && !u.dropping) aimFire(u, a, dt);
}
function think(u, a) {
  const was = u.tgt; u.tgt = target(u); if (u.tgt && u.team === 1 && !a.alert) { a.alert = true; a.reactT = .7; alertSquad(u); } if (!u.tgt && was) a.alert = a.hold ? a.alert : false; if (u.tgt) a.los = u.form === 0 || G.world.los(_p.copy(u.pos).setY(topY(u)), center(u.tgt, _t)); if (u.hitT < .5 && u.team === 1 && !a.alert) { a.alert = true; alertSquad(u); }
  if (u.team !== 1) { a.token = true; return; } if (u.isStatic) { a.token = true; return; }
  // 同時に攻撃できる敵数を制限(攻撃役と、回り込み・援護役に分かれる)
  for (const e of attackers) if (e.dead || e.gone || !e.tgt) attackers.delete(e); if (attackers.has(u) && !a.wu && chance(.035)) attackers.delete(u); if (!attackers.has(u) && u.tgt && attackers.size < G.diff.tokens * (G.net && G.net.playing && G.net.adv ? Math.min(3, G.net.count()) : 1) + (u.kind === 'fighter' ? 1 : 0)) attackers.add(u); a.token = attackers.has(u);
  // 編隊/挟撃の割り当て: 同じ兵種の中での番号
  let n = 0, me = 0, lead = null; for (const e of G.units) { if (e.team !== 1 || e.dead || e.kind !== u.kind || !e.ai || dist2(e.pos, u.pos) > 900) continue; if (e === u) me = n; if (!lead) lead = e; n++; } a.fi = me; a.fn = n; a.lead = lead === u ? null : lead;
}
let sepN = 0; function separate(u) { if ((++sepN + u.id) % 3) return; for (const o of G.units) { if (o === u || o.dead || o.building) continue; const dx = u.pos.x - o.pos.x, dz = u.pos.z - o.pos.z, r = (u.r + o.r) * .85, d2 = dx * dx + dz * dz; if (d2 < r * r && Math.abs(u.pos.y - o.pos.y) < r * 1.5 && d2 > .01) { const d = Math.sqrt(d2), k = Math.min(1.2, (r - d) * .5); u.pos.x += dx / d * k; u.pos.z += dz / d * k; } } }
function idle(u, a, dt) {
  const i = u.inp; i.boost = false; i.strafe = 0; i.vert = 0;
  if (u.form === 0) { if (a.lead && a.lead.form === 0 && !a.lead.tgt) { formation(u, a, a.lead); return; } const g = u.home || u.pos, an = bearing(u, g.x, g.z), d = dist2(u.pos, g); turnTo(u, d > 260 ? an : u.yaw + .5 * a.side, 1); i.fwd = .6; i.vert = clamp((G.world.height(u.pos.x, u.pos.z) + 110 - u.pos.y) / 60, -.6, .6); return; }
  if (a.path) { const w = a.path[a.pi || 0]; if (!w) { i.fwd = 0; i.turn = 0; a.arrived = true; return; } turnTo(u, bearing(u, w[0], w[1])); i.fwd = a.pace || .8; if (Math.hypot(w[0] - u.pos.x, w[1] - u.pos.z) < 25) { a.pi = (a.pi || 0) + 1; if (a.pi >= a.path.length && !a.once) a.pi = 0; } return; }
  if (!a.wp || a.stT <= 0) { a.stT = rand(5, 11); const r = rand(20, 90), t = rand(TAU), h = u.home || u.pos; a.wp = [h.x + Math.cos(t) * r, h.z + Math.sin(t) * r]; } const d = Math.hypot(a.wp[0] - u.pos.x, a.wp[1] - u.pos.z); if (d > 8) { turnTo(u, bearing(u, a.wp[0], a.wp[1])); i.fwd = .45; } else { i.fwd = 0; i.turn = 0; }
}
// 編隊飛行: 隊長機の左右斜め後ろへ
function formation(u, a, L) {
  const i = u.inp, s = Math.sin(L.yaw), c = Math.cos(L.yaw), k = a.fi % 2 ? 1 : -1, n = Math.ceil(a.fi / 2), X = L.pos.x + c * 24 * k * n - s * 20 * n, Z = L.pos.z - s * 24 * k * n - c * 20 * n, dx = X - u.pos.x, dz = Z - u.pos.z, al = dx * s + dz * c, d = Math.hypot(dx, dz); turnTo(u, d > 70 ? Math.atan2(dx, dz) : L.yaw + clamp((dx * c - dz * s) * .02, -.4, .4), 2.4); i.fwd = clamp(L.spd / (eff(u, 'fly') || 1) + al * .012, .3, 1); i.boost = al > 120; i.strafe = 0; i.vert = clamp((L.pos.y + 3 * n - u.pos.y) / 24, -.8, .8);
}
// 地上型の間合い維持。flank>0 なら目標の正面から左右へ回り込む(挟撃)
function orbit(u, a, t, R, o = {}) {
  const i = u.inp, dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z, d = Math.hypot(dx, dz), yaw = Math.atan2(dx, dz); turnTo(u, yaw); if (a.sideT <= 0) { a.sideT = rand(1.2, 3); a.side = chance(.55) ? -a.side : a.side; if (chance(.15)) a.side = 0; else if (!a.side) a.side = 1; }
  let sd = a.side; if (o.flank && d < 500) { const want = t.yaw + (a.fi % 2 ? 1 : -1) * o.flank, cur = Math.atan2(-dx, -dz), e = angDiff(cur, want); if (Math.abs(e) > .35) sd = e > 0 ? -1 : 1; }
  const rr = a.token ? R : R * 1.4; i.fwd = clamp((d - rr) / 40, -1, 1); if (a.los === false) i.fwd = .9; i.strafe = sd * (o.str ?? .7) * (d < rr * 2 ? 1 : .3); i.boost = !!o.dash && (d > rr * 2.1 || o.flank && Math.abs(sd) && d < 420 && u.energy > 60 && a.sideT > 1 || u.hitT < .35 && chance(.5)); i.vert = 0;
  if (o.jump && a.jumpT <= 0) { if (u.hitT < .8 || chance(.35) || t.pos.y - u.pos.y > 25) a.jt = rand(.35, .9); a.jumpT = rand(2.5, 6); } if (a.jt > 0) { a.jt -= G.dt; i.vert = 1; } return d;
}
const sideStep = (u, a, iv = .12) => { const k = a.side || 1, c = Math.cos(u.yaw), s = Math.sin(u.yaw); return evade(u, c * k, -s * k, { iv, cd: 1.6 }); };
// 誘導弾・集中砲火への回避(エースと量産メカ)
function dodgeAI(u, a, p, iv) { if (a.evT > 0) return; a.evT = rand(.35, .6); if (Combat.incoming(u) < 90 && chance(p) || u.hitT < .25 && chance(p * .5)) { if (sideStep(u, a, iv)) a.evT = rand(1.8, 3.6) / G.diff.rate; } }
// 斬り込み: 予告(刀身が赤く光る)→一気に踏み込む。直前の回避で体勢を崩せる
function rush(u, a, dt, t, d) {
  const i = u.inp; if (a.st !== 'rush') { if (a.token && a.meleeT <= 0 && d < 78 && d > 8 && a.los !== false && u.form === 1 && Math.abs(t.pos.y - u.pos.y) < 40 && u.stun <= 0 && !a.wu) { a.st = 'rush'; a.stT = .72; Combat.warn(u, t, .7, 1); } else return false; }
  i.fwd = i.strafe = i.vert = 0; i.boost = false; turnTo(u, bearing(u, t.pos.x, t.pos.z), 5); u.crouch = .5; if (u.stun > 0) { a.st = 'move'; a.meleeT = 3; return true; } if (a.stT <= 0) { a.st = 'move'; a.meleeT = rand(3.5, 6.5) / G.diff.rate; const w = u.weapons.find(w => w.d.kind === 'melee'); if (w && d < 100) { w.cd = 0; Combat.fire(u, w, center(t, _t), t); } } return true;
}
const T = {
  fighter(u, a, dt, t) { // 編隊で接近→一機ずつ突入→一斉に散開(一撃離脱)
    const i = u.inp, d = dist3(u.pos, t.pos), gy = G.world.height(u.pos.x, u.pos.z); i.strafe = 0; if (a.evT <= 0 && Combat.incoming(u) < 150) { a.evT = rand(3, 6); if (chance(.3 * G.diff.rate)) sideStep(u, a, .1); }
    if (a.st === 'break') { turnTo(u, a.by, 2); i.fwd = 1; i.boost = u.hitT < 1.2 || a.stT > 1.6; i.vert = clamp((gy + 150 + a.bh - u.pos.y) / 60, -.7, .9); i.strafe = u.hitT < .6 ? a.side : 0; if (a.stT <= 0) a.st = 'run'; return; }
    if (!a.token && a.lead && a.lead.form === 0 && a.lead.ai && a.lead.ai.st !== 'break' && dist2(a.lead.pos, u.pos) < 500 && d > 260) { formation(u, a, a.lead); return; }
    const lead = d / 480; _t.copy(t.pos).addScaledVector(t.vel, lead); turnTo(u, bearing(u, _t.x, _t.z), 2.6); const ty = Math.max(_t.y + (d > 350 ? 34 : 8), gy + 22); i.vert = clamp((ty - u.pos.y) / Math.max(50, d * .4), -.85, .85); i.fwd = a.token ? 1 : .7; if (d < 120 || !a.token && d < 360) { a.st = 'break'; a.stT = u.fav ? rand(1.1, 1.9) : rand(2, 3.4); a.by = u.yaw + a.side * rand(.7, 1.8); a.bh = rand(-10, 100); a.side = -a.side || 1; }
  },
  tank(u, a, dt, t) { // 稜線・建物の陰から出て撃ち、装填中は隠れる。視界外なら味方の観測で曲射
    const i = u.inp, d = dist2(u.pos, t.pos), yaw = bearing(u, t.pos.x, t.pos.z), rel = u.weapons[0].rel > .3; i.strafe = 0; a.covT -= dt; if (a.covT <= 0) { a.covT = 2.6; a.cov = null; for (let k = 0; k < 4; k++) { const g = rand(TAU), r = rand(25, 75), x = u.pos.x + Math.cos(g) * r, z = u.pos.z + Math.sin(g) * r; if (Math.hypot(x - t.pos.x, z - t.pos.z) < 170) continue; _q.set(x, G.world.height(x, z) + 3, z); if (!G.world.solid(x, _q.y, z) && !G.world.los(_q, center(t, _t))) { a.cov = [x, z]; break; } } }
    if (a.wu) { i.fwd = 0; i.turn = 0; return; } if (rel && a.cov && u.hitT < 6) { turnTo(u, bearing(u, a.cov[0], a.cov[1]), 2); i.fwd = Math.hypot(a.cov[0] - u.pos.x, a.cov[1] - u.pos.z) > 8 ? 1 : 0; }
    else { const off = d > 430 ? 0 : d < 230 ? Math.PI : Math.PI / 2 * a.side; turnTo(u, a.los === false ? yaw : yaw + off, 1.6); i.fwd = d > 430 || d < 230 || a.los === false ? 1 : .5; if (a.sideT <= 0) { a.sideT = rand(4, 8); a.side = -a.side || 1; } }
    if (a.artT <= 0) { a.artT = rand(7, 11) / G.diff.rate; if (a.los === false && d < 750 && t.form !== 0 && G.units.some(e => e.team === 1 && e !== u && e.ai && e.ai.los && e.tgt === t)) { for (let k = 0; k < 2; k++) Combat.emit({ k: 'mk', x: t.pos.x + t.vel.x * 1.2 + rand(-12, 12), z: t.pos.z + t.vel.z * 1.2 + rand(-12, 12), r: 13, dl: 2.1 + k * .35, dm: Math.round(62 * u.dmgMul), s: u.id }, u); G.audio.sfx('shell', u.pos); } }
  },
  apc(u, a, dt, t) { // 傷ついた味方の陰へ回って修理。危険になると信号弾で増援を呼ぶ(4秒以内に倒せば阻止)
    const i = u.inp; let h = null, hs = .93; for (const o of G.units) if (o.team === 1 && o !== u && !o.boss && !o.isStatic && !o.dead && dist2(o.pos, u.pos) < 420) { const k = o.hp / o.maxHp; if (k < hs) { hs = k; h = o; } } const d = dist2(u.pos, t.pos), yaw = bearing(u, t.pos.x, t.pos.z); i.strafe = 0; if (a.sideT <= 0) { a.sideT = rand(5, 9); a.side = chance(.4) ? -a.side : a.side || 1; }
    if (h) { const bx = h.pos.x - t.pos.x, bz = h.pos.z - t.pos.z, l = Math.hypot(bx, bz) || 1, X = h.pos.x + bx / l * 22, Z = h.pos.z + bz / l * 22, e = Math.hypot(X - u.pos.x, Z - u.pos.z); turnTo(u, bearing(u, X, Z), 2); i.fwd = clamp(e / 20, 0, 1); a.fix = (a.fix || 0) - dt; if (a.fix <= 0 && dist2(h.pos, u.pos) < 90) { a.fix = .5; h.hp = Math.min(h.maxHp, h.hp + h.maxHp * .02); center(u, _t); _t.y += 2; G.fx.beam(_t, center(h, _p), 0x66ff99, .5, .45); } } else { turnTo(u, yaw + (d > 230 ? .35 : d < 110 ? 2.4 : 1.5) * (a.side || 1), 2); i.fwd = 1; }
    if (!a.call && u.hp < u.maxHp * .65) { a.call = 4; G.hud.notice('装甲車が増援を要請中 — 阻止せよ', 'warn'); G.audio.sfx('alarm', u.pos, .8); } if (a.call > 0) { i.fwd = .2; a.call -= dt; _t.set(u.pos.x + rand(-.5, .5), u.pos.y + 5 + (4 - a.call) * 26, u.pos.z + rand(-.5, .5)); G.fx.trail(_t, 0xff3040, 3.2, .9); if (a.call <= 0) { a.call = -1; let n = 0; for (const e of G.units) if (e.team === 1 && !e.dead && !e.isStatic) n++; for (let k = 0; k < 2 && n + k < G.q.maxEnemy; k++) { const g = rand(TAU), e = spawnEnemy('fighter', u.pos.x + Math.cos(g) * 600, u.pos.z + Math.sin(g) * 600, { yaw: g + Math.PI }); initAI(e, { alert: true }); } G.hud.notice('敵増援が到着', 'warn'); } }
  },
  truck(u, a, dt, t) { idle(u, a, dt); u.inp.fwd = a.path && !a.arrived ? 1 : 0; },
  mech(u, a, dt, t) { const d = dist2(u.pos, t.pos); dodgeAI(u, a, .3 * G.diff.rate, .1); if (rush(u, a, dt, t, d)) return; orbit(u, a, t, u.elite ? 95 : 135, { dash: true, jump: true, str: .85, flank: a.fn > 1 ? 1.25 : 0 }); if (a.meleeT < 0 && a.token && d < 190 && u.energy > 40) { u.inp.fwd = 1; u.inp.boost = true; } },
  quad(u, a, dt, t) { // 遠距離で脚を固定し、二斉射の飽和攻撃→位置を変える
    const d = dist2(u.pos, t.pos), w = u.weapons[0]; if (a.st === 'dig') { u.inp.fwd = u.inp.strafe = u.inp.vert = 0; turnTo(u, bearing(u, t.pos.x, t.pos.z)); u.crouch = .8; if (a.stT < a.nx && a.vol > 0) { a.vol--; a.nx -= .55; w.ammo = 1; w.rel = 0; w.cd = 0; _p.copy(u.pos); _p.y += 90; Combat.fire(u, w, _p, t); w.rel = 9; } if (a.stT <= 0) { a.st = 'move'; a.digT = rand(6, 9) / G.diff.rate; } return; }
    orbit(u, a, t, 330, { str: .8, dash: u.hitT < 1.4 }); w.rel = 9; if (a.digT <= 0 && a.token && u.ground && d < 700 && d > 110) { a.st = 'dig'; a.stT = 2.5; a.nx = 1.15; a.vol = 2; Combat.warn(u, t, 1.3, 2); } },
  heavy(u, a, dt, t) { // 正面装甲を向けたまま歩いて制圧。背面が弱点。近づくと踏みつけ
    const d = dist2(u.pos, t.pos), i = u.inp; turnTo(u, bearing(u, t.pos.x, t.pos.z), 1.5); i.vert = 0; i.strafe = 0; i.fwd = a.st === 'stomp' ? 0 : d > 75 ? .9 : 0; if (a.st === 'stomp') { u.crouch = .9; if (a.stT <= 0) { a.st = 'move'; a.meleeT = rand(5, 8) / G.diff.rate; const h = G.world.height(u.pos.x, u.pos.z); Combat.emit({ k: 'sw', x: u.pos.x, y: h, z: u.pos.z, r: 85, v: 62, dm: Math.round(80 * u.dmgMul), s: u.id, c: 0xff9a40 }, u); } } else if (a.meleeT <= 0 && d < 62 && u.ground) { a.st = 'stomp'; a.stT = .95; Combat.warn(u, t, .9, 1); } },
  ace(u, a, dt, t) { aceMove(u, a, dt, t); },
};
// エース: 距離に応じて変形し、被弾時に回避、接近時は斬り込む
export function aceMove(u, a, dt, t) {
  const d = dist3(u.pos, t.pos), i = u.inp; dodgeAI(u, a, u.boss ? .55 : .42, .18); if (a.st === 'rush') { rush(u, a, dt, t, d); return; }
  if (a.formT <= 0 && !u.rig.morphing && !a.wu) { let f = u.form; const fl = u.pos.y - G.world.height(u.pos.x, u.pos.z); if (d > 420) f = 0; else if (u.form === 0 && d < 230 && fl < 130) f = chance(.7) ? 1 : 2; else if (u.form && t.form === 0 && chance(.55)) f = 0; else if (u.form && chance(.3)) f = u.form === 1 ? 2 : 1; if (f !== u.form && setForm(u, f)) { center(u, _t); G.fx.ring(_t, 12, 0xff5060, .35); } a.formT = rand(3.4, 7); }
  if (u.form === 0) { T.fighter(u, a, dt, t); if (u.hitT < .5) { i.strafe = a.side; i.boost = true; } return; }
  if (u.form === 1 && rush(u, a, dt, t, d)) return; orbit(u, a, t, u.form === 2 ? 190 : a.meleeT < .5 ? 50 : 105, { dash: true, jump: true, str: 1 }); if (u.hitT < .4) { i.strafe = a.side || 1; i.boost = true; } if (u.form === 1 && a.meleeT < .5) { i.fwd = 1; i.boost = true; if (t.pos.y - u.pos.y > 8) i.vert = 1; }
}
// ---- 僚機 ----
const PIL = { gald: 2 }; const SX = [26, -26, 0];
function ally(u, a, dt) {
  const p = G.player, i = u.inp, t = u.tgt; i.boost = false; i.vert = 0; i.strafe = 0; i.turn = 0; i.fwd = 0; if (!p) return; const fd = dist3(u.pos, p.pos), al = u.pos.y - G.world.height(u.pos.x, u.pos.z); if (a.formT <= 0 && !u.rig.morphing) { let f = p.form; if (fd > 420) f = 0; else if (p.form && t && PIL[u.pid] === 2) f = 2; if (f !== u.form) setForm(u, f); a.formT = rand(1.2, 2.5); }
  if (fd > 2600) { u.pos.set(p.pos.x - Math.sin(p.yaw) * 120 + (u.slot - 1) * 30, p.pos.y + 30, p.pos.z - Math.cos(p.yaw) * 120); u.vel.set(0, 0, 0); return; } dodgeAI(u, a, .45, .15);
  const order = G.order || 0; if (t && (order === 1 || fd < (order === 2 ? 260 : 620))) { if (u.form === 0) T.fighter(u, a, dt, t); else { const w = u.weapons[0].d; orbit(u, a, t, (w.snipe ? 320 : u.form === 2 ? 180 : 130) + (t.r > 9 ? t.r : 0), { dash: true, jump: true, str: .8 }); if (u.pos.y < t.pos.y - 30 && t.form === 0 && chance(.4)) i.vert = 1; } return; }
  const s = Math.sin(p.yaw), c = Math.cos(p.yaw), sx = SX[u.slot % 3], bz = u.slot === 2 ? -44 : -24, k = p.form ? .8 : 1.3; _t.set(p.pos.x + c * sx * k + s * bz * k, p.pos.y + (u.slot === 2 ? 6 : 3), p.pos.z - s * sx * k + c * bz * k); const d = dist2(u.pos, _t), yaw = bearing(u, _t.x, _t.z);
  if (u.form === 0) { const far = d > 60; turnTo(u, far ? yaw : p.yaw, 2.2); const need = p.form === 0 ? p.spd / (eff(u, 'fly') || 1) : 0; i.fwd = far && Math.abs(angDiff(u.yaw, yaw)) < 1.6 ? 1 : clamp(need, .02, 1); if (!far && need < .05) i.fwd = .02; i.boost = d > 260 || (p.boosting && d > 30); i.vert = clamp((_t.y - u.pos.y) / 30, -1, 1); } else { turnTo(u, d > 20 ? yaw : p.yaw); i.fwd = d > 16 ? 1 : 0; i.boost = d > 80; if (_t.y - u.pos.y > 14 && al < 60) i.vert = 1; }
}
// ---- 射撃: 武器ごとの予告(照準線・溜め)を挟み、照準線の終盤は狙いを固定する ----
const behind = u => { const e = G.camera.matrixWorld.elements, c = G.camera.position, dx = u.pos.x - c.x, dz = u.pos.z - c.z, l = Math.hypot(dx, dz) || 1; return -(dx * e[8] + dz * e[10]) / l < .15; };
function leadAim(u, t, w, out, err, k) { const d = _t.distanceTo(u.pos), tt = d / (w.d.spd || 3000); out.copy(_t).addScaledVector(t.vel, tt * k); const e = err * d; out.x += rand(-e, e); out.y += rand(-e, e) * .7; out.z += rand(-e, e); return out; }
export function aimFire(u, a, dt) {
  const t = u.tgt; if (!t || t.dead) { u.aim = 0; a.wu = null; return; } if (a.reactT > 0) { a.reactT -= dt; return; } if (u.stun > 0) { a.wu = null; return; } center(t, _t); const d = _t.distanceTo(u.pos), dx = _t.x - u.pos.x, dz = _t.z - u.pos.z, yaw = Math.atan2(dx, dz), ty = Math.atan2(_t.y - u.pos.y - 2, Math.hypot(dx, dz)); u.aim = clamp(ty, -1.1, 1.3); if (u.kind === 'tank') u.aim = clamp(ty, -.2, .55);
  if (u.form === FORM.VEHICLE || u.isStatic) { const w = angDiff(u.yaw + u.tyaw, yaw), r = a.wu ? .5 : 2.2; u.tyaw += clamp(w, -r * dt, r * dt); if (Math.abs(w) > .3 && !a.wu) return; }
  const off = u.team === 1 && t === G.player && behind(u), err = u.team === 1 ? G.diff.err * (off ? 1.7 : 1) * (t.boosting ? 1.25 : 1) : .02 / (u.acc || 1);
  if (a.wu) { const w = a.wu; a.wuT -= dt; if (!a.fix_ && a.wuT < w.d.wu * .25) { a.fix_ = true; leadAim(u, t, w, a.ap, err * .5, rand(.6, 1)); } if (a.wuT <= 0) { a.wu = null; w.hot = G.time + w.d.mag / w.d.rps + 1.2; if (a.los !== false || w.d.kind === 'missile') { if (Combat.fire(u, w, w.d.mag > 1 || !a.fix_ ? leadAim(u, t, w, _p, err, 1) : a.ap, t) && u.team === 1) w.cd /= G.diff.rate; } } return; }
  if (a.st === 'rush' || a.st === 'stomp' || a.st === 'dig') return; const aoff = Math.abs(angDiff(u.yaw, yaw)); if (!u.isStatic && u.form !== FORM.VEHICLE && aoff > (CONE[u.kind] ?? .5) + .15) return; const free = a.token || u.isStatic; if (a.los === false) return;
  for (const w of u.weapons) {
    if (w.cd > 0 || w.rel > 0 || d > w.d.range * .95) continue; const k = w.d.kind; if (k === 'melee') { if (u.team === 0 && d < w.d.range + t.r + 10 && u.form === 1) Combat.fire(u, w, _t, t); continue; } if (k === 'missile' && d < 90) continue; if (k === 'shell' && u.team === 1 && (ty > .6 || t.form === 0 && chance(.5))) { w.cd = .5; continue; }
    const hot = w.hot > G.time; if (!free && !hot && !chance(dt * .35)) continue; if (u.team === 1 && w.d.wu && !hot) { a.wu = w; a.fix_ = false; a.wuT = w.d.wu * (off ? 1.4 : 1); Combat.warn(u, t, a.wuT, w.d.tm); return; }
    if (Combat.fire(u, w, leadAim(u, t, w, _p, err, u.team === 1 ? rand(.55, 1.02) : 1), t)) { if (u.team === 1) w.cd /= G.diff.rate; if (w.rel > 0 && u.team === 1) { w.rel /= .6 + .4 * G.diff.rate; w.hot = 0; } break; }
  }
}
