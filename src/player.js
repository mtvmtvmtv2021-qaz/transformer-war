// プレイヤー: キー入力・ロックオン・攻撃・カメラ・コックピット
import * as THREE from 'three';
import { G, V, clamp, damp, lerp, rand, angDiff, chance, FORM, FORM_NAME, smooth } from './core.js';
import { WMAP, FMAP } from './data.js';
import { MechRig, weaponGeometry } from './mech.js';
import { GB, mkColors, atlas, rigMaterial } from './geo.js';
import { makeUnit, wstate, drive, setForm, evade, center, hostile, eff, perkTick, lowY, topY, breakPart, PARTS_HP, hurt } from './units.js';
import { Combat } from './combat.js';
import { mech, stats, rigCfg } from './save.js';

// 既定のキーは「PROJECT ARCANE」と同じ配置(移動WASD・矢印で視点・J攻撃・K強攻撃・L回避・Spaceジャンプ・Q持ち替え・C正面・E決定)。
// 変形・マップなど、このゲームだけの操作は空いているキーに置く。4つ目は同じ働きをする予備のキー
export const ACTIONS = [
  ['fwd', '前進', 'KeyW'], ['back', '後退', 'KeyS'], ['left', '左移動', 'KeyA'], ['right', '右移動', 'KeyD'], ['lookU', '視点・機首を上へ', 'ArrowUp'], ['lookD', '視点・機首を下へ / 降下', 'ArrowDown'], ['yawL', '視点を左へ(旋回)', 'ArrowLeft'], ['yawR', '視点を右へ(旋回)', 'ArrowRight'],
  ['up', 'ジャンプ / 上昇', 'Space'], ['fire', '攻撃', 'KeyJ', ['Enter', 'NumpadEnter']], ['heavy', '強攻撃', 'KeyK'], ['boost', '回避 / ブースト', 'KeyL', ['ShiftLeft']], ['skill', 'ミサイル', 'KeyI'], ['ult', '一斉射撃', 'KeyU'], ['next', '武器を持ち替える', 'KeyQ'], ['front', '視点を正面へ', 'KeyC'], ['use', '帰投', 'KeyE'],
  ['form', '変形', 'KeyF'], ['view', '操縦席に入る / 出る', 'KeyV'], ['reload', 'リロード', 'KeyR'], ['target', 'ターゲット切り替え', 'KeyT'], ['order', '僚機への指令', 'KeyG'], ['map', '全体マップ', 'KeyM'],
  ['w1', '武器1', 'Digit1'], ['w2', '武器2', 'Digit2'], ['w3', '武器3', 'Digit3'], ['w4', '武器4', 'Digit4'], ['w5', '武器5', 'Digit5'], ['menu', 'メニュー', 'Tab'], ['pause', 'ポーズ', 'Escape'],
].map(([id, name, def, alt]) => ({ id, name, def, alt }));
const down = new Set(), pad = {}; let map = {};
export function bindKeys() { map = { Mouse0: 'fire', Mouse2: 'heavy' }; const k = G.settings.keys || {}; for (const a of ACTIONS) map[k[a.id] || a.def] = a.id; for (const a of ACTIONS) for (const c of a.alt || []) map[c] ||= a.id; }
export const Input = {
  pad, is: a => down.has(a) || pad[a] > .4, v: a => down.has(a) ? 1 : pad[a] || 0, clear() { down.clear(); for (const k in pad) pad[k] = 0; }, action: code => map[code === 'ShiftRight' ? 'ShiftLeft' : code],
  press(code) { const a = this.action(code); if (a) down.add(a); return a; }, release(code) { const a = this.action(code); if (a) down.delete(a); },
};
const _a = V(), _b = V(), _c = V(), _d = V(), X = V(1, 0, 0);

export function spawnPlayer(pos, yaw, team = 0, id) {
  const m = mech(), st = stats(m), cfg = rigCfg(m), rig = new MechRig({ ...cfg, form: 0, dur: .62 }), ws = m.weapons.map(w => w ? wstate(w, G.save.wlv[w] || 0, 1, G.save.tune[w]) : null), perk = FMAP[m.id].perk || ''; if (perk === 'frost') for (const w of ws) if (w) w.d = { ...w.d, rel: w.d.rel * .75 };
  const u = makeUnit({ team, kind: 'player', name: G.settings.name || 'ACE', maxHp: st.hp, maxArmor: st.armor, rig, weapons: ws, yaw, st: { ...st }, perk, wi: Math.max(0, ws.findIndex(Boolean)), ...(id ? { id } : {}) });
  rig.dur = .62; u.lockT = 0; u.lock = null; u.lockW = null; u.incoming = 1e9; u.fpv = !!G.fpv; u.pos.copy(pos); const c = Math.max(.35, m.cond ?? 1); u.hp = u.maxHp * c; for (const k in u.pmax) { u.parts[k] = u.pmax[k] * (m.pc[k] ?? 1); if (u.parts[k] <= 0) breakPart(u, k, true); }
  u.rig.addBlade(0xff66cc, 7); selectWeapon(u, u.wi, true); G.player = u; return u;
}
export function selectWeapon(u, i, quiet) {
  const w = u.weapons[i]; if (!w) { if (!quiet) G.audio.sfx('ng'); return; } u.wi = i; const subs = u.weapons.filter((x, j) => x && j !== i && x.d.cat !== 7).sort((a, b) => b.d.wt - a.d.wt)[0]; u.rig.setWeapon(w.d.cat, subs ? subs.d.cat : null); if (w.d.cat === 7) u.rig.addBlade(w.d.col, w.d.range * .45); if (!quiet) G.audio.sfx('ui'); if (cock.gun) cockGun(u);
}
// 撤収時に損傷状態をセーブへ反映
export function storeCondition() { const u = G.player; if (!u || !G.save || G.net && G.net.playing) return; const m = mech(); m.cond = clamp(u.hp / u.maxHp, .35, 1); m.pc = {}; for (const k in u.pmax) m.pc[k] = u.pbroken[k] ? 0 : clamp(u.parts[k] / u.pmax[k], 0, 1); }

// ---- ロックオン ----
// 近さ・正面度・脅威度(自機を狙い、予告中の敵)で採点。撃破後はすぐ次へ移る
function lockScore(u, t) {
  const dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z, d = Math.hypot(dx, dz, t.pos.y - u.pos.y), a = Math.abs(angDiff(u.yaw, Math.atan2(dx, dz))), R = eff(u, 'lock') * (u.weapons[u.wi] && u.weapons[u.wi].d.snipe ? 1.5 : 1); if (d > Math.max(R, 500) + (t.boss ? 700 : 0) || a > (u.form ? .85 : .62) + (d < 90 ? .8 : 0)) return 1e9;
  return (d + 30) * (1 + a * 2.6) * (t.building ? 1.6 : t.isStatic ? 1.15 : 1) * (t.tgt === u ? .82 : 1) * (t.ai && t.ai.wu && t.tgt === u ? .7 : 1) * (t.hp < t.maxHp * .35 ? .88 : 1) * (t.boss ? 1.1 : 1);
}
const openW = l => l.wp ? l.wp.filter(w => w.open && !w.broken) : [];
// T: 目標を切り替え。ボスを捉えている間は 本体→各弱点→次の敵 の順
export function cycleTarget(u) {
  const l = u.lock; if (l && l.wp && !l.dead) { const W = openW(l), i = u.lockW ? W.indexOf(u.lockW) : -1; if (i + 1 < W.length) { u.lockW = W[i + 1]; u.manW = 1e9; u.manual = 6; G.audio.sfx('lock', null, .7); G.hud.pop(`照準: ${u.lockW.name}`); return; } u.lockW = null; u.manW = 1e9; }
  const c = G.units.filter(t => hostile(u, t) && !t.hidden).map(t => [lockScore(u, t), t]).filter(x => x[0] < 1e9).sort((a, b) => a[0] - b[0]); if (!c.length) { G.audio.sfx('ng'); return; } const i = c.findIndex(x => x[1] === l), n = c[(i + 1) % c.length][1]; if (n === l) { if (l.wp) G.hud.pop('照準: 本体'); return; } u.lock = n; u.lockT = 0; u.lockW = null; u.manW = 0; u.manual = 5; G.audio.sfx('ui');
}
function updateLock(u, dt) {
  u.lkT = (u.lkT || 0) - dt; u.manual = (u.manual || 0) - dt; const l = u.lock; if (l && (l.dead || l.gone || l.hidden)) { u.lock = null; u.lockT = 0; u.lkT = 0; u.manual = 0; } else if (l) { const dx = l.pos.x - u.pos.x, dz = l.pos.z - u.pos.z, d = Math.hypot(dx, dz), a = Math.abs(angDiff(u.yaw, Math.atan2(dx, dz))); if (a > (l.boss ? 2.2 : d < 120 ? 2.4 : 1.25) || d > eff(u, 'lock') * 1.6 + (l.boss ? 900 : 200)) { u.lock = null; u.lockT = 0; } }
  if (u.lkT <= 0 && u.manual <= 0) { u.lkT = .14; let b = null, s = 1e9; for (const t of G.units) { if (!hostile(u, t) || t.hidden) continue; let k = lockScore(u, t); if (t === u.lock) k *= .6; if (k < s) { s = k; b = t; } } if (b && b !== u.lock) { u.lock = b; u.lockT = 0; u.lockW = null; u.manW = 0; } }
  if (!u.lock) { u.lockW = null; return; } if (u.lockW && (u.lockW.broken || !u.lockW.open)) { u.lockW = null; u.manW = 0; }
  if (u.lock.wp && !u.manW) { const c = u.lock.wp.find(w => w.d.g === 'core' && w.open); if (c && u.lockW !== c) { u.lockW = c; G.hud.pop(`弱点露出: ${c.name}`); G.audio.sfx('lock'); } } // 炉心が開いたら自動で狙う
  const o = u.lockT; u.lockT = Math.min(1, o + dt * (u.pbroken.head ? 1.2 : 2.8) * (u.tb > 0 && u.tbF === 0 ? 3 : u.form === 0 ? 1.35 : 1)); if (o < 1 && u.lockT >= 1) G.audio.sfx('lock', null, .7);
}
// ---- 操作 ----
let hintT = 0;
const ready = w => w.ammo > 0 || w.res !== 0;
// 強攻撃(K)で使う武器: 人型で敵が近ければサーベル、ほかは手に持っていない中で一撃が最も重い武器
function heavyOf(u) { const W = u.weapons, o = W.filter((x, i) => x && i !== u.wi), l = u.lock, me = o.find(x => x.d.kind === 'melee'); if (me && u.form === FORM.MECH && l && l.pos.distanceTo(u.pos) < 60 + l.r) return me; return o.filter(x => x.d.kind !== 'melee' && ready(x) && (x.d.kind !== 'missile' || l)).sort((a, b) => b.d.dmg * b.d.n - a.d.dmg * a.d.n)[0] || W[u.wi]; }
const say = (t, s = 1.4) => { if (hintT <= 0) { hintT = s; G.hud.notice(t, 'info'); G.audio.sfx('ng', null, .5); } };
// 武器 w で撃つときの照準点(弾速ぶん先を狙う)
function lead(u, l, w, out) {
  if (u.lockW) out.copy(u.lockW.pos); else center(l, out); const sp = w && w.d.spd; if (sp) out.addScaledVector(l.vel, clamp(out.distanceTo(u.pos) / sp, 0, 2)); if (l.building || l.isStatic) out.y = clamp(out.y, lowY(l) + 2, topY(l)); return out;
}
// 機首から大きく外れた方向へは撃てない(戦闘機の銃砲)
function gimbal(u, w, p) { if (u.form !== 0 || !w || w.d.kind === 'missile') return; const dx = p.x - u.pos.x, dz = p.z - u.pos.z, a = angDiff(u.yaw, Math.atan2(dx, dz)); if (Math.abs(a) > .7) { const h = Math.hypot(dx, dz), y = u.yaw + Math.sign(a) * .7; p.x = u.pos.x + Math.sin(y) * h; p.z = u.pos.z + Math.cos(y) * h; } }
function shoot(u, w, aim, quiet) {
  const l = u.lock; if (w.d.kind === 'melee' && u.form !== FORM.MECH) { if (!quiet) say('ビームサーベルは人型形態専用 (F: 変形)', 2.5); return; } if (w.d.kind === 'missile' && (!l || u.lockT < 1)) { if (!quiet && w.cd <= 0) say(l ? 'ロックオン中…' : '目標なし — 敵を正面に捉えろ'); return; }
  Combat.fire(u, w, aim, l && (u.lockT >= 1 || w.d.kind === 'melee') ? l : null);
}
function shootSub(u, w, aim, quiet) { if (w === u.weapons[u.wi]) return shoot(u, w, aim, quiet); const p = _d2; if (u.lock) { lead(u, u.lock, w, p); gimbal(u, w, p); } else p.copy(aim); shoot(u, w, p, quiet); }
const _d2 = V();
export function playerAction(a) {
  const u = G.player; if (!u || u.dead || G.cut) return; if (a === 'form') { const inc = u.incoming < 150, near_ = u.tbCd <= 0; if (setForm(u, (u.form + 1) % 3)) { if (inc && near_ && Combat.loseTrack(u)) { G.hud.pop('変形回避  追尾を振り切った'); G.audio.sfx('dodge'); } else G.hud.notice(`変形: ${FORM_NAME[u.form]}`, 'info'); G.net && G.net.playing && G.net.dirty && G.net.dirty(); G.stats && G.stats.forms++; cockSet(u); } }
  else if (a === 'view') { G.fpv = u.fpv = !u.fpv; cockSet(u); G.audio.sfx('ui'); } else if (a === 'reload') Combat.reload(u, u.weapons[u.wi]); else if (a === 'next') { const n = u.weapons.length; for (let k = 1; k < n; k++) { const j = (u.wi + k) % n; if (u.weapons[j]) { selectWeapon(u, j); G.hud.pop(u.weapons[j].d.name); break; } } }
  else if (a === 'front') { u.look = 0; const b = G.units.find(t => t.boss && hostile(u, t) && !t.dead && !t.hidden && t.pos.distanceTo(u.pos) < 1500); u.face = b || u.lock || null; u.faceT = .9; G.audio.sfx('ui'); } else if (a === 'target') cycleTarget(u); else if (/^w[1-5]$/.test(a)) selectWeapon(u, +a[1] - 1);
  else if (a === 'boost') { // 左右(地上は後退も)と同時、または地上で向きなしなら緊急回避。前進中は加速。直撃の瞬間ならジャスト回避
    const l = (Input.is('left') ? 1 : 0) - (Input.is('right') ? 1 : 0), b = !u.form ? 0 : l && !Input.is('back') || Input.is('fwd') ? 0 : -1; if ((l || b) && !G.lockInput) {  const s = Math.sin(u.yaw), c = Math.cos(u.yaw), n = Math.hypot(l, b); evade(u, (c * l + s * b) / n, (-s * l + c * b) / n); } }
  else if (a === 'order') { G.order = ((G.order || 0) + 1) % 3; G.hud.notice('僚機指令: ' + ['自由戦闘', '目標集中攻撃', '自機を援護'][G.order], 'info'); G.audio.sfx('radio'); }
}
export function updatePlayer(dt) {
  const u = G.player; if (!u || u.dead) return; const I = Input, i = u.inp, act = !G.lockInput && !G.cut; i.fwd = act ? I.v('fwd') - I.v('back') : u.form === 0 ? (G.cut ? (G.cut.k === 3 ? 1 : -1) : .6) : 0; i.strafe = act ? I.v('left') - I.v('right') : 0; i.turn = act ? I.v('yawL') - I.v('yawR') : 0; if (u.form === 0 && !i.turn) i.turn = i.strafe * .8; const lk = act ? I.v('lookU') - I.v('lookD') : 0; if (u.form === 0) u.look = 0; else if (lk) u.look = clamp((u.look || 0) + lk * 1.1 * dt, -.5, .7);
  // 矢印の上下: 戦闘機は機首、地上は視点。空中の下は降下も兼ねる
  i.vert = act ? clamp((I.is('up') ? 1 : 0) + (u.form === 0 ? lk : !u.ground && lk < -.4 && !I.is('up') ? -1 : 0), -1, 1) : G.cut && G.cut.k === 3 ? .55 : 0; i.boost = act && I.is('boost'); if (i.boost && u.form === 0 && !i.fwd) i.fwd = 1;
  updateLock(u, dt); const l = u.lock, aimP = _a, w = u.weapons[u.wi], firing = act && I.is('fire'), anyF = firing || act && (I.is('heavy') || I.is('skill') || I.is('ult'));
  // 照準点: 目標(または狙っている弱点)の未来位置
  if (l) lead(u, l, w, aimP);
  if (u.faceT > 0) { u.faceT -= dt; const t = u.face; if (i.turn || !t || t.dead || t.gone) u.faceT = 0; else { const a = angDiff(u.yaw, Math.atan2(t.pos.x - u.pos.x, t.pos.z - u.pos.z)); if (Math.abs(a) < .04) u.faceT = 0; else i.turn = clamp(a * 3, -1, 1); } } // C: ボスか目標の方を向く
  // 旋回補助: 地上は常に目標へ正対、戦闘機は手を離しているとき機首を未来位置へ寄せる(攻撃中は上下も)
  if (G.settings.assist && l && !i.turn && act) { const dx = aimP.x - u.pos.x, dz = aimP.z - u.pos.z, d = Math.hypot(dx, dz), a = angDiff(u.yaw, Math.atan2(dx, dz)); if (u.form) { if (Math.abs(a) < 1.9) i.turn = clamp(a * 2.6, -1, 1) * .9 * (d < 15 ? .4 : 1); } else if (Math.abs(a) < .75 && d > 60) { i.turn = clamp(a * 2.2, -1, 1) * (anyF ? .85 : .5); if (anyF && !i.vert && d < 700) i.vert = clamp((aimP.y - u.pos.y) / Math.max(50, d * .5) - Math.sin(u.pitch) * .3, -.7, .7) * (u.pos.y - G.world.height(u.pos.x, u.pos.z) < 24 && aimP.y < u.pos.y ? 0 : 1); } }
  drive(u, dt); Combat.tick(u, dt); u.hitT += dt; u.incoming = Combat.incoming(u); if (u.incoming < 420) { u.wt = (u.wt || 0) - dt; if (u.wt <= 0) { u.wt = clamp(u.incoming / 420, .12, .6); G.audio.sfx('warn', null, .55); } }
  perkTick(u, dt); if (u.hitT > 5 && u.armor < u.maxArmor * .7) u.armor = Math.min(u.maxArmor * .7, u.armor + u.maxArmor * (.05 + .05 * u.anchor) * dt); if (u.hp < u.maxHp * .25) { u.al = (u.al || 0) - dt; if (u.al <= 0) { u.al = 6; G.audio.sfx('alarm', null, .5); G.hud.notice('機体損傷率 危険域', 'warn'); } }
  if (!l) { const s = Math.sin(u.yaw), c = Math.cos(u.yaw), p = u.form === 0 ? u.pitch : u.look || 0; aimP.set(u.pos.x + s * Math.cos(p) * 600, u.pos.y + Math.sin(p) * 600 + (u.form ? 4 : 0), u.pos.z + c * Math.cos(p) * 600); } else gimbal(u, w, aimP);
  u.aimPt = (u.aimPt || V()).copy(aimP); u.aim = clamp(Math.atan2(aimP.y - u.pos.y - 2, Math.hypot(aimP.x - u.pos.x, aimP.z - u.pos.z)), -1.1, 1.3); hintT -= dt;
  if (act && u.stun <= 0) {
    if (I.is('ult')) for (const x of u.weapons) { if (x && (x.d.kind !== 'melee' || x === w && u.form === FORM.MECH)) shootSub(u, x, aimP, true); } // U: 撃てる武器をすべて同時に
    else { if (firing && w) shoot(u, w, aimP); if (I.is('heavy')) { const h = heavyOf(u); if (h) shootSub(u, h, aimP); } if (I.is('skill')) { const m = u.weapons.find(x => x && x.d.kind === 'missile' && ready(x)); if (m) shootSub(u, m, aimP); else say(u.weapons.some(x => x && x.d.kind === 'missile') ? 'ミサイル残弾なし' : 'ミサイル未装備', 2); } }
  }
  if (ram(u, dt)) G.shake = Math.max(G.shake, .6);
}
// 四脚の突進: ブースト中に体当たりで弾き飛ばす
function ram(u, dt) { if (u.form !== 2 || !u.boosting || !u.ground || Math.hypot(u.vel.x, u.vel.z) < 48) return false; let hit = false; for (const t of G.units) { if (!hostile(u, t) || t.ramT > G.time) continue; const dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z, d = Math.hypot(dx, dz) - t.r - u.r; if (d > 3 || Math.abs(t.pos.y - u.pos.y) > 9 + t.r || dx * u.vel.x + dz * u.vel.z < 0) continue; t.ramT = G.time + .8; hit = true; center(t, _b); hurt(t, 120 * u.dmgMul * (u.st.heavy || 1) * (u.st.dmg || 1), u, _b.clone(), { melee: true, kb: 48 }); G.fx.spark(_b, 18, 0xffd080, 26, .8); G.audio.sfx('land', u.pos, 1.4); G.slowT = .06; if (t.boss || t.building) { u.vel.x *= -.3; u.vel.z *= -.3; } } return hit; }
// ---- カメラ ----
const cam = { yaw: 0, pos: V(), look: V(), fov: 64, d: 14, h: 4, ly: 2, side: 0, rl: 0, pit: 0, lk: 0, lx: 0, k: 1, init: false, cut: 0, fp: 0, sway: V(), sv: V() }; export const resetCam = () => { cam.init = false; G.cut = null; G.hud && G.hud.letterbox && G.hud.letterbox(false); };
const CF = [[13.2, 3.3, 1.5, 62], [15.6, 3.5, 1.1, 58], [15, 5, .7, 58]]; const PV = V();
const near = [], UPS = [[.75, 3, 1], [.5, 4.5, .98], [.34, 5.5, .95], [.2, 6.5, .92]];
const wall = (W, x, y, z) => { if (W.solid(x, y, z)) return true; return false; };
function clearK(W, a, b, c, s) { for (let i = 2; i <= 15; i++) { const t = i / 14, x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t), z = lerp(a.z, b.z, t); if (wall(W, x, y, z) || wall(W, x + c * 1.1, y, z - s * 1.1) || wall(W, x - c * 1.1, y, z + s * 1.1)) return Math.max(0, (i - 2) / 14); } return 1; }
export function shiftCam(dx, dz) { cam.pos.x += dx; cam.pos.z += dz; cam.look.x += dx; cam.look.z += dz; }
const nz = (t, k) => Math.sin(t * 1.0 + k) * .5 + Math.sin(t * 2.17 + k * 2.3) * .32 + Math.sin(t * 3.71 + k * 5.1) * .18; // なめらかな乱数(酔わない揺れ)
function place(W, x, y, z, m = 1.8) { const g = W.height(x, z) + m; return y < g ? g : y; }
// 締めの演出を終えて操縦へ。キーを押せば途中でもすぐ終わる
export function endLaunch() { const c = G.cut; if (!c || c.k !== 3) return; G.cut = null; G.hud.letterbox && G.hud.letterbox(false); if (c.bn) G.hud.banner(...c.bn); G.hud.caption(''); cam.init = false; }
// 発進の締め: 本編の空と大地の上で、自機の斜め前から後方の定位置へ回り込む
function launchCam(c, C, dt) {
  const u = c.u, T = CF[0], sc = u.scale; c.t += dt; if (!c.on) { c.on = true; G.hud.letterbox && G.hud.letterbox(true); }
  if (c.t >= c.du || u.dead || u.gone) { endLaunch(); return false; }
  const q = c.t / c.du, e = smooth(.12, .96, q), a = u.yaw + lerp(.75, Math.PI, e), d = lerp(13, T[0] * sc, e), x = u.pos.x + Math.sin(a) * d, z = u.pos.z + Math.cos(a) * d, y = u.pos.y + lerp(-1.6, T[1] * sc, e);
  C.position.set(x, place(G.world, x, y, z, 1.6), z); C.up.set(0, 1, 0); const k = 16 * e * e * e; C.lookAt(u.pos.x + Math.sin(u.yaw) * k, u.pos.y + lerp(.6, T[2] * sc, e), u.pos.z + Math.cos(u.yaw) * k); setFov(C, lerp(48, T[3], e)); G.fpvOn = false; if (cock.root) cock.root.visible = false; u.rig.root.visible = true; cam.init = false; return true;
}
// 登場・撃破などの演出カメラ
function cutCam(c, C, dt) {
  if (c.k === 3) return launchCam(c, C, dt);
  const u = c.u, W = G.world; c.t += dt; if (c.t >= c.du || u.gone && c.k !== 2) { G.cut = null; G.hud.letterbox && G.hud.letterbox(false); return false; } if (!c.on) { c.on = true; G.hud.letterbox && G.hud.letterbox(true); c.a = c.k === 0 ? u.yaw + .62 : Math.atan2(cam.pos.x - u.pos.x, cam.pos.z - u.pos.z); c.p = center(u, V()); }
  const R = u.box ? 72 : u.r, h = u.box ? 34 : topY(u) - lowY(u), q = c.t / c.du; if (!u.gone) center(u, c.p); const p = c.p; let a, d, y, ly;
  if (c.k === 0) { a = c.a - q * .5; d = R * lerp(2.4, 4.2, smooth(0, 1, q)); y = p.y - h * .42 + q * h * .3 + 2; ly = p.y + lerp(h * .28, 0, q); } else if (c.k === 1) { a = c.a + q * 1.1; d = R * lerp(4.6, 3.6, q); y = p.y + h * .25; ly = p.y; } else { a = c.a + .3 + q * .5; d = R * lerp(4.2, 6, q); y = p.y + h * lerp(.2, .7, q); ly = p.y; }
  if (u.ace) d = Math.max(d, 14); const x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d, t = G.time * 9, s = G.shake * G.shake * 1.2; G.shake = Math.max(0, G.shake - dt * 1.6); C.position.set(x, place(W, x, y, z, 3), z); C.up.set(nz(t, 4) * s * .03, 1, 0); C.lookAt(p.x + nz(t, 1) * s, ly + nz(t, 2) * s, p.z); setFov(C, lerp(46, 54, q)); G.fpvOn = false; if (cock.root) cock.root.visible = false; if (G.player) G.player.rig.root.visible = true; cam.init = false; return true;
}
const SL = 14, slx = new Float32Array(SL), sly = new Float32Array(SL), slz = new Float32Array(SL).fill(-1);
function streaks(C, u, k, dt) { // 流れる風の筋で速度を見せる
  const e = C.matrixWorld.elements, v = u.vel, sp = v.length() || 1, n = G.q.detail ? SL : 9; PV.copy(v).multiplyScalar(-1 / sp); for (let i = 0; i < n; i++) { slz[i] -= sp * dt * 1.1; if (slz[i] < 2) { const a = rand(6.28), r = rand(5, 15); slx[i] = Math.cos(a) * r; sly[i] = Math.sin(a) * r * .7 + 1; slz[i] = rand(50, 110); } const c = C.position; _d.set(c.x + e[0] * slx[i] + e[4] * sly[i] - e[8] * slz[i], c.y + e[1] * slx[i] + e[5] * sly[i] - e[9] * slz[i], c.z + e[2] * slx[i] + e[6] * sly[i] - e[10] * slz[i]); G.fx.bolt(_d, PV, 4 + sp * .045, .05, 0xcfe6ff, k); }
}
export function updateCamera(dt) {
  const u = G.player, C = G.camera; if (!u) return; if (G.cut && cutCam(G.cut, C, dt)) return;
  const f = u.form, sc = u.scale, W = G.world, mt = u.rig.morphing ? smooth(0, 1, u.rig.mt) : 1, T = CF[f]; if (!cam.init) { cam.init = true; cam.yaw = u.yaw; cam.d = T[0]; cam.h = T[1]; cam.ly = T[2]; cam.side = cam.rl = cam.pit = cam.lk = cam.lx = 0; cam.k = 1; cam.fov = 62; }
  const mx = f === 0 ? eff(u, 'fly') * 1.5 : 70, sp = clamp(Math.hypot(u.vel.x, u.vel.z) / mx, 0, 1.2), bst = u.boosting ? 1 : 0, lk = u.lock; G.kick = damp(G.kick || 0, 0, 9, dt); G.dip = damp(G.dip || 0, 0, 7, dt); G.hitK = damp(G.hitK || 0, 0, 5, dt);
  cam.yaw += angDiff(cam.yaw, u.yaw) * (1 - Math.exp(-(f ? 10 : 6) * dt));
  // 目標を画面に残す: ロック対象の方向へ視線を少し寄せ、巨大な相手は引いて見上げる
  let lx = 0, ly = 0, big = 0, cl = 0, nb = 0, bs = 0; if (lk && !lk.dead) { center(lk, _c); const dx = _c.x - u.pos.x, dz = _c.z - u.pos.z, d = Math.hypot(dx, dz) || 1; lx = clamp(angDiff(u.yaw, Math.atan2(dx, dz)), -.6, .6) * (f ? .35 : .4) * clamp(d / 40, 0, 1); ly = clamp((_c.y - u.pos.y) / Math.max(40, d), -.55, .5) * (f ? 1 : .3); if (f) cl = clamp(1.35 - d / 50, 0, 1); if (lk.boss && !lk.ace) bs = clamp((d - 25) / 30, 0, 1) * clamp((260 - d) / 80, 0, 1), nb = clamp(1.5 - d / 55, 0, 1), ly = Math.max(ly, nb * .42), big = clamp(lk.r / 14, .6, 1.6) * clamp(1.5 - d / 320, 0, 1); }
  const ml = f === 1 && lk && !nb ? cl * (u.weapons[u.wi] && u.weapons[u.wi].d.kind === 'melee' ? 1 : .45) : 0; cam.or = damp(cam.or || 0, ml * .8, 4, dt); cam.nb = damp(cam.nb || 0, nb, 2.5, dt); const w1 = u.rig.morphing ? Math.sin(Math.PI * mt) : 0; cam.lx = damp(cam.lx, lx, 3.2, dt); cam.lk = damp(cam.lk, clamp(ly + (f ? u.look || 0 : 0), -.6, .8), u.look ? 7 : 3, dt); cam.d = damp(cam.d, T[0] * sc + sp * (f ? 1.6 : 3.4) + bst * (f ? 1.2 : 2.6) + big * 4.5 + nb * 13 + ml * 2.5 + w1 * 2.6, bst ? 5 : 3.2, dt); cam.h = damp(cam.h, T[1] * sc + big * 1.2 + cl * 2.2, 3.5, dt); cam.ly = damp(cam.ly, T[2] * sc, 4, dt); cam.pit = damp(cam.pit, f === 0 ? u.pitch * .8 : 0, 4.5, dt); cam.fov = damp(cam.fov, T[3] + bst * (f ? 9 : 14) + sp * 5 + big * 4 + nb * 9, bst ? 6 : 3.5, dt); cam.side = damp(cam.side, f === 1 ? (-3.4 - bs * 2.6 - cl * 2.6 * (1 - ml) + ml * 2.2) * sc : f === 2 ? (-1.4 - bs * 4 - cl * 3) * sc : -u.yr * 2.2 - u.side * .025, 3.4, dt); cam.rl = damp(cam.rl, f === 0 ? u.roll * .34 : -u.side * .0012, 4.5, dt);
  G.shake = Math.max(0, G.shake - dt * (1.5 + G.shake)); const low = f === 0 && u.alt < 30 ? (1 - u.alt / 30) * sp * .1 : 0, tr = Math.min(1.3, G.shake), sh = tr * tr + low + (bst && f === 0 ? .035 : 0), tt = G.time * 17, sx = nz(tt, 0) * sh, sy = nz(tt, 9) * sh, sr = nz(tt, 21) * sh * .035;
  if (u.fpv && mt > .55) { fpvCam(u, C, f, sc, dt, sx, sy, sr, bst); if ((f === 0 && sp > .75 || bst) && dt > 0) { C.updateMatrixWorld(); streaks(C, u, .3, dt); } return; }
  G.fpvOn = false; if (cock.root) cock.root.visible = false; u.rig.root.visible = true;
  const vy = cam.yaw + w1 * .5, s = Math.sin(vy), c = Math.cos(vy), Y = cam.yaw + cam.lx + cam.or, ls = Math.sin(Y), lc = Math.cos(Y), cp = Math.cos(cam.pit), spi = Math.sin(cam.pit), ty = u.pos.y + cam.ly;
  cam.look.set(u.pos.x + ls * 16 + c * cam.side * .55, ty + spi * 16 + cam.lk * 15 - G.dip * .7, u.pos.z + lc * 16 - s * cam.side * .55); _b.set(u.pos.x - ls * cam.d * cp + c * cam.side, u.pos.y + cam.h - spi * cam.d * .85 - cam.lk * cam.d * .5 - G.dip * .5, u.pos.z - lc * cam.d * cp - s * cam.side); _c.set(u.pos.x, u.pos.y + cam.ly, u.pos.z);
  // 地形・建物へのめり込み防止: 自機→カメラの線上で最初に塞がる位置まで寄せる
  // 壁や動力炉に埋まらない: 後ろがふさがれたら肩越しの高い位置へ逃がす
  for (const o of near) if (o.hid) { o.hid = false; o.rig.root.visible = true; } near.length = 0; for (const o of G.units) if (o.building && !o.dead && Math.hypot(o.pos.x - u.pos.x, o.pos.z - u.pos.z) < 60 + o.r) near.push(o);
  const k = clearK(W, _c, _b, c, s); let up = 0; if (k < .62) { up = 1; let best = -1; for (let i = 0; i < UPS.length; i++) { const q = UPS[i]; _d.set(u.pos.x - ls * cam.d * q[0], u.pos.y + cam.h + q[1] * sc, u.pos.z - lc * cam.d * q[0]); const v = clearK(W, _c, _d, c, s) * q[2]; if (v > best) { best = v; cam.ud = q[0]; cam.uh = q[1]; } } if (best < k) up = 0; }
  cam.up = damp(cam.up || 0, up, up ? 9 : 2.5, dt); if (cam.up > .02) { _d.set(u.pos.x - ls * cam.d * cam.ud, u.pos.y + cam.h + cam.uh * sc, u.pos.z - lc * cam.d * cam.ud); _b.lerp(_d, cam.up); /* 高い位置からは機体を見下ろして画面に残す */ _d.set(u.pos.x + ls * 9, u.pos.y + cam.ly * .55, u.pos.z + lc * 9); cam.look.lerp(_d, cam.up * .8); }
  const k2 = clearK(W, _c, _b, c, s); cam.k = k2 < cam.k ? k2 : damp(cam.k, k2, 3, dt); _b.lerpVectors(_c, _b, Math.max(.16, cam.k)); if (cam.k < .5) _b.y += (.5 - cam.k) * 5.5 * sc; _b.y = place(W, _b.x, _b.y, _b.z, 1.6); _b.y = place(W, _b.x + s * 3, _b.y, _b.z + c * 3, 1.4);
  for (const o of near) for (let i = 1; i <= 8; i++) { const t = i / 8, x = lerp(_c.x, _b.x, t) - o.pos.x, z = lerp(_c.z, _b.z, t) - o.pos.z; if (Math.hypot(x, z) < o.r * 1.55 && lerp(_c.y, _b.y, t) < topY(o) + 3) { o.hid = true; o.rig.root.visible = false; break; } } // 間に入った動力炉は透かす
  if (f) { // 寄ったカメラでは、自機が画面の下へ外れない所まで視線を下げる
    const hp = Math.max(.6, Math.hypot(_c.x - _b.x, _c.z - _b.z)), hl = Math.max(1, Math.hypot(cam.look.x - _b.x, cam.look.z - _b.z)), ap = Math.atan2(_c.y + 2.4 * sc - _b.y, hp + 1.2), al = Math.atan2(cam.look.y - _b.y, hl), lim = cam.fov * .0032; if (al - ap > lim) cam.look.y = _b.y + Math.tan(Math.max(-1.35, ap + lim)) * hl; }
  cam.pos.copy(_b); const kb = G.kick * .5; C.position.set(_b.x - s * kb + c * sx * .4, _b.y + sy * .4, _b.z - c * kb - s * sx * .4); const rl = cam.rl + sr + G.hitK * .02 * Math.sin(tt); C.up.set(c * Math.sin(-rl), Math.cos(rl), -s * Math.sin(-rl)); C.lookAt(cam.look.x + c * sx, cam.look.y + sy + G.kick * .5, cam.look.z - s * sx); setFov(C, cam.fov - G.kick * .8);
  if (dt > 0 && (f === 0 && sp > .72 || bst && f)) { C.updateMatrixWorld(); streaks(C, u, clamp((f ? .16 : (sp - .6) * .5), .05, .3), dt); }
}
export function setFov(C, f) { if (Math.abs(C.fov - f) > .05) { C.fov = f; C.updateProjectionMatrix(); G.fx && G.fx.resize(G.renderer.domElement.height, f); } }
// ---- 一人称 ----
function fpvCam(u, C, f, sc, dt, sx, sy, sr, bst) {
  const W = G.world, sY = Math.sin(u.yaw), cY = Math.cos(u.yaw), fw = f === 0 ? 2.2 : f === 1 ? .9 : 2.6, up = f === 0 ? 1.15 : f === 1 ? 3.7 : 2.4, st = f && u.ground ? clamp(Math.hypot(u.vel.x, u.vel.z) / 20, 0, 1) * (bst ? .25 : 1) : 0, ph = u.rig.ph || 0; const x = u.pos.x + sY * fw * sc, z = u.pos.z + cY * fw * sc; C.position.set(x, place(W, x, u.pos.y + up * sc + Math.abs(Math.cos(ph)) * .2 * st - G.dip * .5 + sy * .25, z, 1), z);
  let pi = f === 0 ? u.pitch : 0; if (u.lock && f) pi = clamp(u.aim * .75, -.5, .7); if (f) pi = clamp(pi + (u.look || 0), -.8, 1); cam.fp = damp(cam.fp, pi, 5, dt); C.up.set(0, 1, 0); C.rotation.order = 'YXZ'; C.rotation.set(cam.fp + sy * .02 + G.kick * .012, u.yaw + Math.PI + sx * .02 + cam.lx * .4, -(f === 0 ? u.roll * .85 + u.rollA * .8 : u.side * .0015) + sr); setFov(C, 70 + bst * 9 - G.kick); u.rig.root.visible = false; G.fpvOn = true; if (!cock.root) return; cock.root.visible = true;
  // 慣性で操縦席が遅れて動く
  const a = cam.sway, tx = clamp(u.yr * .05 + u.side * .0012, -.09, .09), tyy = clamp(-u.vel.y * .0012, -.05, .05) + Math.sin(ph) * .012 * st - G.dip * .05, tz = bst * .05 - G.kick * .05; a.x = damp(a.x, tx, 6, dt); a.y = damp(a.y, tyy, 7, dt); a.z = damp(a.z, tz, 6, dt); cock.root.position.set(a.x + sx * .02, a.y + sy * .025 + Math.cos(ph * 2) * .008 * st, a.z); cock.root.rotation.set(a.y * .3, a.x * .35, -a.x * .5 + sr * .8);
  cock.gun.position.z = damp(cock.gun.position.z, cock.gz + (u.rig.fire > .85 ? .2 : 0), 20, dt); cock.gun.rotation.set(-(u.aim - cam.fp) * .6, Math.PI, 0); cock.gun.position.y = cock.gy - Math.abs(a.y) * .6; if (u.rig.slash > 0 && f === 1) { const q = 1 - u.rig.slash, w = Math.sin(clamp(q * 1.3, 0, 1) * Math.PI); cock.blade.visible = true; cock.blade.material.color.setHex((u.weapons[u.wi] || u.weapons[0]).d.col); const n = u.cmb === 1 ? -1 : 1; cock.blade.position.set(n * (.9 - q * 1.7), -.35 + w * .3, -1.1); cock.blade.rotation.set(-.5 - w * .5, 0, n * (-1.1 + q * 2.4)); } else cock.blade.visible = false;
  cock.t -= dt; if (cock.t <= 0) { cock.t = .12; screens(u); }
}
// ---- コックピット: 計器盤・風防の枠・表示装置(毎秒8回だけ描き替える1枚の画面) ----
const cock = { root: null, gun: null, gz: 0, gy: 0, t: 0 }; const cgeo = {}, sgeo = {};
const SCR = [[[-.33, -.45, -1.2, .28, .2, -18, 0], [0, -.44, -1.22, .28, .2, -18, 1], [.33, -.45, -1.2, .28, .2, -18, 2]], [[-.46, -.47, -1.2, .3, .21, -12, 0], [0, -.49, -1.24, .3, .2, -12, 1], [.46, -.47, -1.2, .3, .21, -12, 2]], [[-.36, -.47, -1.14, .29, .2, -14, 0], [0, -.47, -1.16, .3, .2, -14, 1], [.36, -.47, -1.14, .29, .2, -14, 2]]];
function scrGeo(f) { // 画面: 1枚の描画面を3分割して貼る
  if (sgeo[f]) return sgeo[f]; const p = [], uv = [], ix = []; SCR[f].forEach(([x, y, z, w, h, r, k], n) => { const a = r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { p.push(x + i * w / 2, y + j * h / 2 * c + .012, z + j * h / 2 * s + .012); uv.push((k + (i + 1) / 2) / 3, (j + 1) / 2); } ix.push(n * 4, n * 4 + 1, n * 4 + 2, n * 4, n * 4 + 2, n * 4 + 3); }); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(ix); return sgeo[f] = g;
}
function cockGeo(f) {
  if (cgeo[f]) return cgeo[f]; const b = new GB(mkColors('#59626d', '#262b32', '#ff9d2e')), bx = (...a) => b.box(...a), frame = (x, y, z, w, h, r) => { bx(x, y, z - .03, w + .07, h + .07, .05, 'K', { r: [r, 0, 0], tile: 4 }); for (const e of [-1, 1]) bx(x + e * (w / 2 + .05), y, z, .035, h * .9, .05, 'M', { r: [r, 0, 0] }); };
  for (const [x, y, z, w, h, r] of SCR[f]) frame(x, y, z, w, h, r); const row = (x, y, z, n, dx, c) => { for (let i = 0; i < n; i++) bx(x + i * dx, y, z, .035, .03, .035, c[i % c.length], { tile: 4 }); };
  if (f === 0) {
    bx(0, -1.02, -1.34, 2.5, .5, .8, 'S', { t: { a: 'y', s: [.88, .66], o: [0, -.06] } }); bx(0, -.5, -1.52, 1.5, .07, .3, 'S', { t: { a: 'z', s: [.8, .6] } }); bx(0, -.44, -1.5, 1.1, .05, .12, 'K'); row(-.82, -.8, -.98, 5, .05, ['R', 'A', 'B']); row(.62, -.8, -.98, 5, .05, ['B', 'B', 'A']);
    for (const s of [-1, 1]) { bx(s * 1.3, -.78, -.9, .34, .5, 1.8, 'P', { t: { a: 'y', s: [.55, 1], o: [s * .05, 0] } }); bx(s * 1.14, -.51, -1, .08, .05, 1.5, 'D'); bx(s * 1.1, .3, -1.62, .055, 1.75, .11, 'S', { r: [-18, 0, s * 20] }); bx(s * 1.07, .3, -1.6, .02, 1.7, .05, 'K', { r: [-18, 0, s * 20] }); bx(s * .95, -.72, -1.02, .12, .1, .34, 'K', { r: [16, 0, 0] }); row(s * .95 - .04, -.66, -1.1, 2, .08, ['A', 'R']); bx(s * 1.22, -.46, -.72, .14, .06, .3, 'A', { r: [0, 0, 0] }); b.cyl(s * .3, -.92, -.92, .035, .03, .3, 'y', 'K', 6); }
    bx(0, 1.13, -1.72, 1.3, .06, .12, 'S'); bx(0, 1.09, -1.7, .3, .1, .05, 'K'); for (const s of [-1, 1]) bx(s * .3, -.3, -1.5, .02, .34, .02, 'M', { r: [0, 0, s * 8] }); bx(0, -.62, -1.32, 1.24, .3, .16, 'S', { t: { a: 'y', s: [.86, .7] } });
  } else if (f === 1) {
    bx(0, 1.02, -1.3, 3.1, .34, .5, 'S', { t: { a: '-y', s: [.92, .45] } }); bx(0, -1.06, -1.3, 3.1, .42, .6, 'S', { t: { a: 'y', s: [.9, .45] } }); bx(0, -.82, -1.42, 1.1, .1, .2, 'K'); row(-.35, -.76, -1.38, 8, .1, ['B', 'A', 'B', 'R']); bx(0, -.68, -1.34, 1.5, .3, .16, 'S', { t: { a: 'y', s: [.84, .7] } });
    for (const s of [-1, 1]) { bx(s * 1.68, 0, -1.2, .36, 2.4, .6, 'P', { r: [0, s * 18, s * -6] }); bx(s * 1.44, .1, -1.36, .05, 1.7, .1, 'S', { r: [0, 0, s * -7] }); bx(s * 1.2, .7, -1.36, .7, .07, .12, 'S', { r: [0, 0, s * -28] }); bx(s * 1.2, -.42, -1.36, .62, .06, .12, 'S', { r: [0, 0, s * 26] }); row(s * 1.42 - .02, .3, -1.28, 1, .05, ['A']); row(s * 1.44 - .02, .18, -1.28, 1, .05, ['B']); b.pipe && b.pipe([[s * 1.62, .9, -1], [s * 1.5, .3, -1.1], [s * 1.56, -.5, -1]], .03, 'D', 5); }
  } else {
    bx(0, 1.04, -1.2, 3.4, .5, .6, 'S'); bx(0, .76, -1.32, 2.7, .07, .14, 'K'); bx(0, -1.1, -1.2, 3.4, .62, .8, 'S', { t: { a: 'y', s: [.92, .6] } }); row(-.95, .7, -1.28, 20, .1, ['A', 'A', 'K']); bx(0, -.68, -1.26, 1.36, .34, .16, 'D', { t: { a: 'y', s: [.88, .7] } });
    for (const s of [-1, 1]) { bx(s * 1.7, 0, -1.2, .5, 2.4, .7, 'P'); bx(s * 1.4, .1, -1.34, .12, 1.5, .16, 'S'); bx(s * .72, .12, -1.5, .07, 1.35, .1, 'S', { r: [0, 0, s * -4] }); for (let i = 0; i < 4; i++) bx(s * 1.4, -.4 + i * .3, -1.24, .07, .07, .05, 'M'); bx(s * 1.15, -.74, -1.02, .16, .12, .3, 'A', { r: [22, 0, 0] }); }
  }
  return cgeo[f] = b.build();
}
export function initCockpit(camera) {
  const cv = document.createElement('canvas'); cv.width = 384; cv.height = 96; cock.cv = cv; cock.x = cv.getContext('2d'); cock.tex = new THREE.CanvasTexture(cv); cock.tex.colorSpace = THREE.SRGBColorSpace; cock.tex.generateMipmaps = false; cock.tex.minFilter = THREE.LinearFilter;
  cock.root = new THREE.Group(); cock.mat = rigMaterial(atlas(G.q.tex, ['#fff', '#888', '#f80'])); cock.mat.fog = false; cock.m = new THREE.Mesh(cockGeo(0), cock.mat); cock.gun = new THREE.Mesh(cockGeo(0), cock.mat); cock.scr = new THREE.Mesh(scrGeo(0), new THREE.MeshBasicMaterial({ map: cock.tex, fog: false, toneMapped: false })); cock.blade = new THREE.Mesh(new THREE.CylinderGeometry(.012, .05, 2.6, 6).translate(0, 1.1, 0), new THREE.MeshBasicMaterial({ transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); cock.blade.visible = false;
  cock.root.add(cock.m, cock.gun, cock.scr, cock.blade); cock.root.visible = false; cock.root.traverse(o => { o.frustumCulled = false; }); camera.add(cock.root);
}
// 左=機体状態 中央=レーダー 右=武装
function screens(u) {
  const x = cock.x, w = u.weapons[u.wi], T = (s, a, b, c = '#9fe8ff', n = 12, al = 'left') => { x.fillStyle = c; x.font = `700 ${n}px ui-monospace,Menlo,Consolas,monospace`; x.textAlign = al; x.fillText(s, a, b); }, bar = (a, b, l, k, c) => { x.fillStyle = 'rgba(120,190,210,.22)'; x.fillRect(a, b, l, 7); x.fillStyle = c; x.fillRect(a, b, l * clamp(k, 0, 1), 7); }; x.fillStyle = '#041218'; x.fillRect(0, 0, 384, 96); x.strokeStyle = 'rgba(110,210,235,.5)'; x.lineWidth = 1; for (let i = 0; i < 3; i++) x.strokeRect(i * 128 + 3.5, 3.5, 121, 89);
  const h = u.hp / u.maxHp; T('HP', 10, 20); T(String(Math.round(h * 100)), 118, 20, h < .3 ? '#ff6a4a' : '#e8fbff', 13, 'right'); bar(10, 25, 108, h, h < .3 ? '#ff5038' : '#74e6c8'); T('AR', 10, 46); bar(34, 39, 84, u.armor / (u.maxArmor || 1), '#7fb8ff'); T('EN', 10, 62); bar(34, 55, 84, u.energy / 100, '#ffc65a'); T(String(Math.round(Math.hypot(u.vel.x, u.vel.y, u.vel.z) * 3.6)), 74, 86, '#e8fbff', 17, 'right'); T('km/h', 80, 86, '#7fb0bd', 11);
  const cx = 192, cy = 50; x.strokeStyle = 'rgba(110,235,200,.45)'; x.beginPath(); for (const r of [14, 28, 41]) { x.moveTo(cx + r, cy); x.arc(cx, cy, r, 0, 6.3); } x.moveTo(cx, 9); x.lineTo(cx, 91); x.moveTo(cx - 41, cy); x.lineTo(cx + 41, cy); x.stroke(); const s = Math.sin(u.yaw), c = Math.cos(u.yaw); for (const t of G.units) { if (t === u || t.dead) continue; const dx = t.pos.x - u.pos.x, dz = t.pos.z - u.pos.z, f = dx * s + dz * c, l = dx * c - dz * s, k = 41 / 700; if (Math.hypot(f, l) > 690) continue; x.fillStyle = t.team === u.team ? '#6ad8ff' : '#ff5a48'; const q = t.boss ? 6 : 3.5; x.fillRect(cx - l * k - q / 2, cy - f * k - q / 2, q, q); } x.fillStyle = '#fff'; x.fillRect(cx - 1.5, cy - 1.5, 3, 3); T(String(Math.round(u.pos.y - G.world.height(u.pos.x, u.pos.z))), 134, 18, '#e8fbff', 11); T('ALT', 134, 30, '#7fb0bd', 9);
  if (w) { T(w.d.name.split(' ')[0], 266, 22, '#e8fbff', 13); if (w.rel > 0) { T('RELOAD', 266, 52, '#ffc65a', 15); bar(266, 60, 108, 1 - w.rel / Math.max(.01, w.d.rel), '#ffc65a'); } else { T(w.d.kind === 'melee' ? '--' : String(w.ammo), 320, 58, '#e8fbff', 30, 'right'); T(w.d.kind === 'melee' ? 'BLADE' : w.res < 0 ? '/ ∞' : '/ ' + w.res, 326, 58, '#7fb0bd', 11); bar(266, 66, 108, w.ammo / w.d.mag, '#74e6c8'); } const l = u.lock; T(l ? (u.lockT >= 1 ? 'LOCK' : 'SEEK') : '----', 266, 87, l ? (u.lockT >= 1 ? '#ff6a4a' : '#ffc65a') : '#56808c', 12); if (l) T(Math.round(l.pos.distanceTo(u.pos)) + 'm', 374, 87, '#e8fbff', 12, 'right'); } cock.tex.needsUpdate = true;
}
function cockGun(u) { const w = u.weapons[u.wi]; cock.gun.visible = !!w && u.form !== 0 && w.d.cat !== 7; if (!w) return; cock.gun.geometry = weaponGeometry(w.d.cat, u.rig.cfg.colors); cock.gun.rotation.set(0, Math.PI, 0); cock.gun.scale.setScalar(.36); cock.gz = -.95; cock.gy = u.form === 1 ? -.62 : -.5; cock.gun.position.set(u.form === 1 ? .7 : .84, cock.gy, cock.gz); }
export function cockSet(u) { if (!cock.root || !u) return; cock.m.geometry = cockGeo(u.form); cock.scr.geometry = scrGeo(u.form); cock.t = 0; cockGun(u); }
