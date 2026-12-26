// TRANSFORMER WAR — 起動・ゲームループ・画面遷移
import * as THREE from 'three';
import { G, QUALITY, DIFF, V, clamp, damp, rand, chance, wrap, near, HALF, WORLD, fmt } from './core.js';
import { MMAP, POIS, PIMAP, WMAP, FMAP } from './data.js';
import { PLMAP, planetOf } from './planets.js';
import { World } from './world.js';
import { FX } from './fx.js';
import { Post } from './post.js';
import { Audio } from './audio.js';
import { HUD } from './hud.js';
import { UI } from './ui.js';
import { Base } from './base.js';
import { Net } from './net.js';
import { Combat } from './combat.js';
import { removeUnit, spawnAlly, syncRig, unitFx, kill, lowY, setForm, spawnEnemy, spawnBoss, hurt, makeUnit } from './units.js';
import { aiUpdate, initAI, clearTokens } from './ai.js';
import { Mission, Roam, Versus, grant, freeMission, dropAt, updateDrops, clearDrops, shiftDrops, grantFreed } from './mission.js';
import { ACTIONS, Input, bindKeys, spawnPlayer, updatePlayer, updateCamera, resetCam, shiftCam, playerAction, storeCondition, initCockpit, cockSet, endLaunch } from './player.js';
import { Saves, newSave, mech, fix } from './save.js';

const $ = s => document.querySelector(s), canvas = $('#gl');
const isCros = /CrOS/.test(navigator.userAgent), weak = (navigator.hardwareConcurrency || 4) <= 4 || (navigator.deviceMemory || 8) <= 4;
const DEF = { quality: isCros || weak ? 'low' : 'medium', bgm: .6, sfx: .8, voice: .8, voiceOn: true, autoRes: true, assist: true, server: location.protocol.startsWith('http') ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host : 'ws://localhost:8080', name: 'ACE', keys: {} };
G.settings = { ...DEF, ...Saves.settings() }; if (!QUALITY[G.settings.quality]) G.settings.quality = DEF.quality; if (location.protocol.startsWith('http')) G.settings.server = DEF.server;
if (G.settings.kv !== 2) { G.settings.keys = {}; G.settings.kv = 2; } // 操作配置を変えた版: 古い割り当ては使わない
G.q = QUALITY[G.settings.quality]; G.diff = DIFF.normal; G.actions = ACTIONS; bindKeys();

// ---- 遅延実行(ゲーム内時間) ----
let timers = []; G.later = (s, fn) => { timers.push({ t: s, fn }); };
function runTimers(dt) { if (!timers.length) return; const a = timers; timers = []; for (const e of a) { e.t -= dt; if (e.t <= 0) { try { e.fn(); } catch (x) { console.error(x); } } else timers.push(e); } }

// ---- 描画 ----
let playCam, builtQ = null, post, scale = isCros ? .85 : 1, fpsA = 0, fpsN = 0, fpsBad = 0, fpsGood = 0, contextLost = false;
function initRenderer() {
  const r = G.renderer = new THREE.WebGLRenderer({ canvas, antialias: G.q.aa, powerPreference: 'high-performance', stencil: false }); r.shadowMap.type = THREE.PCFShadowMap; r.info.autoReset = false; post = G.post = new Post(r);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); contextLost = true; if (G.save) G.game.save('auto'); }); canvas.addEventListener('webglcontextrestored', () => { contextLost = false; location.reload(); }); addEventListener('resize', resize); resize();
}
function resize() { const w = innerWidth, h = innerHeight, r = G.renderer, px = clamp(Math.min(devicePixelRatio || 1, G.q.px <= 1 ? 1 : G.q.px) * (G.q.px < 1 ? G.q.px : 1) * scale, .4, 2); r.setPixelRatio(px); r.setSize(w, h, false); post.setSize(w, h, px); if (playCam) { playCam.aspect = w / h; playCam.updateProjectionMatrix(); } if (G.base) G.base.resize(w / h); if (G.fx) G.fx.resize(r.domElement.height, playCam.fov); document.documentElement.style.setProperty('--u', Math.max(.72, Math.min(w / 1366, h / 768)).toFixed(3)); }
function buildScene() {
  if (G.world && G.scene) { G.scene.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); G.world.dispose && G.world.dispose(); } G.renderer.shadowMap.enabled = !!G.q.shadow; const s = G.scene = new THREE.Scene(); playCam = new THREE.PerspectiveCamera(64, innerWidth / innerHeight, .4, 9000); s.add(playCam); G.camera = playCam; G.world = new World(); G.world.init(s); G.fx = new FX(s); initCockpit(playCam); builtQ = G.settings.quality; resize();
}
// ---- 場面 ----
function clearPlay() { for (const u of [...G.units]) removeUnit(u); G.units.length = 0; G.player = null; G.allies = []; Combat.clear(); clearDrops(); clearTokens(); timers = []; G.fx && G.fx.clear(); G.mission = null; G.shake = 0; G.slow = 1; G.lockInput = false; }
function toMode(m) { G.mode = m; document.body.dataset.mode = m; if (m === 'base' || m === 'title' || m === 'cine') G.camera = G.base.camera; else if (m === 'play') G.camera = playCam; G.hud.show(m === 'play'); }
// 行き先の惑星を用意する(同じ惑星なら何もしない)
function land(id = 'verda') { if (!PLMAP[id]) id = 'verda'; clearPlay(); if (builtQ !== G.settings.quality) { G.planet = id; buildScene(); } else if (G.world.pl.id !== id) G.world.land(id); G.nearHome = G.nearSpace = false; }
// ほかの惑星へは、前線基地の上空へ大気圏から降りてくる
const entry = id => id === 'verda' ? {} : { pos: [0, G.world.pois[0].h + 540, -1250], yaw: 0 };
function enterPlay(mission, o = {}) {
  land(o.planet); G.world.reset(); toMode('play'); G.diff = DIFF[o.diff || G.save.diff] || DIFF.normal; G.mission = mission; G.waypoint = null; G.order = 0; G.stats = { kills: 0, t: 0, forms: 0, cr0: G.save.cr }; G.tod = G.save.tod ?? .4;
  const h = G.world.pois[0].h; let sp = mission.startPos ? mission.startPos() : null, pos, yaw = 0; if (o.pos) { pos = V(...o.pos); yaw = o.yaw || 0; } else if (sp) { pos = V(sp.x, G.world.height(sp.x, sp.z) + 170, sp.z); yaw = sp.yaw; } else pos = V(0, h + 15, -165);
  const u = spawnPlayer(pos, yaw, o.team || 0, o.id); u.spd = o.ground ? 40 : u.st.fly * 1.45; u.vel.set(Math.sin(yaw) * u.spd, 0, Math.cos(yaw) * u.spd); if (!sp && !o.pos) { u.invuln = true; G.later(1.6, () => { u.invuln = false; }); } cockSet(u); G.camera.position.copy(pos); G.world.update(pos, true); resetCam(); updateCamera(.016);
  if (!o.online) G.save.team.slice(0, 3).forEach((id, i) => { if (!PIMAP[id]) return; const a = spawnAlly(id, V(pos.x + Math.cos(yaw) * [28, -28, 0][i] - Math.sin(yaw) * (30 + (i === 2 ? 25 : 0)), pos.y + 10 + (sp ? 0 : 34), pos.z - Math.sin(yaw) * [28, -28, 0][i] - Math.cos(yaw) * (30 + (i === 2 ? 25 : 0))), yaw, i); a.spd = u.spd; initAI(a, { alert: true }); G.allies.push(a); });
  mission.start(); G.paused = false; bgm(); G.audio.sfx('launch', null, .6);
}
let bT = 0, calm = 0; function bgm() { const m = G.mission; if (!m || m.state !== 'active') return; if (m.boss && !m.boss.dead) return; let hot = false, n = 0; const p = G.player; for (const u of G.units) if (u.team !== (p ? p.team : 0) && !u.dead && u.tgt && p && Math.hypot(u.pos.x - p.pos.x, u.pos.z - p.pos.z) < 1000) { hot = true; n++; } calm = hot ? 0 : calm + .5; if (G.audio.intensity) G.audio.intensity(clamp(hot ? .45 + n * .12 : .15, 0, 1)); if (hot || m.pvp) G.audio.play('battle'); else if (calm > 9 || !G.audio.track || !/battle|field/.test(G.audio.track)) G.audio.play('field'); }

G.onKill = (u, src) => {
  const p = G.player; if (u === p) { onDeath(src); return; } if (u.kind === 'ally') { G.hud.radio(u.pid, PIMAP[u.pid].lines[2]); G.hud.notice(`${u.name}機 撃墜`, 'warn'); return; } if (u.outpost || u.remote) return; if (u.team !== 1) return;
  const by = src === p, team = src && src.team === 0; if (!src && !(G.net && G.net.playing && !G.net.isHost)) return; const r = Math.round((u.reward || 0) * G.diff.money * (by ? 1 : team ? .5 : .5)); G.save.cr += r; if (by) { G.save.kills++; G.stats.kills++; } G.hud.pop(`${u.name} 撃破  +${fmt(r)}`); if (src && src.pid && chance(.45)) G.hud.radio(src.pid, PIMAP[src.pid].lines[1]);
  if (!u.boss && chance(u.building ? .9 : .3)) dropAt(u.pos.x, u.pos.z, p && p.hp < p.maxHp * .5 && chance(.7) ? 'repair' : chance(.5) ? 'ammo' : 'repair', u.pos.y); if (by && u.boss) { G.slow = .25; G.later(.35, () => { G.slow = 1; }); }
};
function onDeath(src) {
  const p = G.player; G.lockInput = true; p.hidden = true; p.rig.root.visible = false; Input.clear(); G.audio.engine(false); G.hud.banner('機体大破', 'SIGNAL LOST', 'fail'); if (!(G.net && G.net.playing)) G.audio.play('fail'); if (G.net && G.net.playing) { G.net.died && G.net.died(src); const me = p; G.later(5, () => { if (G.player === me && G.mode === 'play' && G.net.playing) respawn(); }); return; } if (G.mission && G.mission.fail) G.mission.fail('自機が撃墜された'); mech().cond = .35; G.later(2.6, () => { G.paused = true; G.ui.open('over', { mission: G.mission && G.mission.def ? G.mission.name : '自由探索', free: !(G.mission && G.mission.def) }); });
}
function respawn() { const o = G.player, team = o.team, id = o.id, m = G.mission, s = m && m.spawnFor ? m.spawnFor(team) : null, x = s ? s[0] : o.pos.x + rand(-300, 300), z = s ? s[1] : o.pos.z - 500; removeUnit(o); const u = spawnPlayer(V(x, G.world.height(x, z) + 150, z), s ? s[2] : 0, team, id); u.hp = u.maxHp; for (const k in u.pbroken) { delete u.pbroken[k]; u.parts[k] = u.pmax[k]; u.rig.broken.delete(k); } u.invuln = true; G.later(3, () => { u.invuln = false; }); u.spd = 120; G.lockInput = false; resetCam(); cockSet(u); G.net.respawned && G.net.respawned(); }

let lastId = null, lastDef = null;
// 発進演出の完了通知。基地の更新処理の途中で場面を替えるとカメラが基地側へ戻るため、更新が終わってから出撃する
let launched = null;
G.game = {
  newGame(d, temp) { G.save = newSave(d); G.diff = DIFF[d]; if (!temp) this.save('auto'); G.base.refreshMech(null); },
  load(n) { const s = Saves.read(n); if (!s) return false; G.save = s; G.diff = DIFF[s.diff] || DIFF.normal; const got = grantFreed(); this.toBase(true); if (got.length) G.ui.toast(`解放した惑星の機体を入手: ${got.map(f => f.name).join('、')}`); return true; },
  save(n) { if (!G.save) return false; G.save.tod = G.tod; const ok = Saves.write(n, G.save); return ok; },
  // missionId: 'm1'など / 'f_base'等の自由任務 / null=自由探索
  sortie(id, o = {}) {
    if (G.mode === 'cine') return; lastId = id; const full = !G.save.story; const pl = id ? 'verda' : PLMAP[o.planet] ? o.planet : G.save.planet || 'verda'; if (!id) G.save.planet = pl; let def = id ? MMAP[id] || freeMission(id.replace('f_', ''), G.save.kills % 5) : null; lastDef = def; this.save('auto'); G.ui.close(); Input.clear(); G.hud.clearRadio(); const go = () => { const lc = o.skip ? null : { u: null, k: 3, t: 0, du: full ? 3 : 1.7 }; G.hud.lastB = null; try { land(pl); enterPlay(def ? new Mission(def) : new Roam(), { planet: pl, ...(def ? {} : entry(pl)) }); } finally { G.hud.fade('#ffffff', .9, true); } G.save.story = true; if (lc && G.player) { lc.u = G.player; if (G.hud.lastB) lc.bn = G.hud.lastB; G.hud.hideBanner && G.hud.hideBanner(); G.cut = lc; if (full) { G.hud.caption('管制官 ミラ「──必ず、帰ってきて」'); if (G.audio.say) G.audio.say('mira', '──必ず、帰ってきて'); } } }; if (o.skip) return go(); toMode('cine'); G.audio.play(full ? 'launch' : 'battle'); G.base.playLaunch(full, () => { launched = go; });
  },
  retry() { G.ui.close(); G.paused = false; if (lastDef) { mech().cond = Math.max(mech().cond, .7); mech().pc = {}; land('verda'); enterPlay(new Mission(lastDef)); } else { const q = G.world.pl.id; enterPlay(new Roam(), { planet: q, ...entry(q) }); } G.hud.fade('#000', .5, true); },
  toBase(noStore) { if (G.net && G.net.playing) { G.net.leave(); } if (!noStore && G.mode === 'play' && G.player && !G.player.dead) storeCondition(); clearPlay(); G.paused = false; if (builtBase !== G.settings.quality) buildBase(); toMode('base'); G.hud.clearRadio(); G.audio.engine(false); G.audio.play('base'); G.base.enter(); G.base.refreshMech(null); G.base.focus('hangar'); this.save('auto'); G.hud.fade('#000', .5, true); G.ui.open('base'); },
  // 冒険の途中でほかの惑星へワープする。オンラインではホストが全員を連れていく
  travel(id) {
    if (!PLMAP[id] || G.mode !== 'play') return; if (G.net && G.net.playing) { this.resume(); if (G.net.isHost) G.net.travel(id); return; } const p = G.player; if (!p || p.dead || G.mission && G.mission.def) return; storeCondition(); G.save.planet = id; lastDef = null; this.save('auto'); G.ui.close(); Input.clear(); G.paused = true; const same = p;
    G.hud.warp(PLMAP[id], () => { if (G.player !== same || G.mode !== 'play') return; enterPlay(new Roam(), { planet: id, ...entry(id), ...(id === 'verda' ? { pos: [0, POIS[0].h + 540, -1250], yaw: 0 } : {}) }); this.save('auto'); });
  },
  resume() { G.ui.close(); G.paused = false; Input.clear(); }, continueRoam() { G.ui.close(); G.paused = false; const r = new Roam(); G.mission = r; r.start(); G.audio.play('field'); Input.clear(); },
  missionEnd(win) { const m = G.mission; if (!m || G.mode !== 'play') return; if (G.net && G.net.playing) { if (G.net.isHost) G.net.end(win); return; } const g = win ? grant(m.def) : null, st = G.stats, p = G.player, hpk = p.hp / p.maxHp, sc = (hpk > .6 ? 2 : hpk > .3 ? 1 : 0) + (m.time < 300 ? 2 : m.time < 480 ? 1 : 0) + (st.kills > 8 ? 1 : 0); storeCondition(); this.save('auto'); G.paused = true; Input.clear(); G.ui.open('result', { win, name: m.name, reward: g, time: m.time, kills: st.kills, earned: G.save.cr - st.cr0, rank: ['C', 'B', 'B', 'A', 'S', 'S'][sc], final: !!m.def.final && win, first: g && g.first, why: m.why, best: m.rt }); },
  quitToTitle() { if (G.mode === 'play') { storeCondition(); this.save('auto'); } if (G.net && G.net.room) G.net.leave(); clearPlay(); title(); },
  applySettings() { const s = G.settings; Saves.saveSettings(s); bindKeys(); Object.assign(G.audio.vol, { bgm: s.bgm, sfx: s.sfx, voice: s.voiceOn ? s.voice : 0 }); G.audio.apply(); if (QUALITY[s.quality] !== G.q) { const old = G.q; G.q = QUALITY[s.quality]; scale = 1; if (G.mode === 'play') { G.world.reset(); if (G.scene.fog) { G.scene.fog.near = G.q.view * .35; G.scene.fog.far = G.q.view * .97; } } else { const m = G.mode; buildBase(); if (m === 'title' || m === 'base') { toMode(m); G.base.enter(); G.base.refreshMech(null); G.base.focus(m === 'title' ? 'title' : 'hangar'); } } } resize(); },
  rigChanged() { G.base.refreshMech(null); }, toggleFullscreen() { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { }); },
  // --- オンライン ---
  netStart(info) { if (G.mode === 'title' && !G.save) return; G.ui.close(); Input.clear(); const to = planetOf(info.mission), roam = info.mode === 'coop' && to; land(roam || 'verda'); const me = info.players.find(p => p.id === G.net.id) || info.players[0], i = info.players.indexOf(me), id = 1e6 + me.id; if (info.mode === 'pvp') { const v = new Versus(info), S = [[-7400, 9450, 0], [-7400, 11350, Math.PI]], j = info.players.filter(p => p.team === me.team).indexOf(me); v.spawnFor = t => { const s = S[t]; return [s[0] + rand(-60, 60) + j * 40, s[1], s[2]]; }; const s = v.spawnFor(me.team); G.save.tod = .82; enterPlay(v, { online: true, team: me.team, id, pos: [s[0], G.world.height(s[0], s[1]) + 170, s[1]], yaw: s[2], diff: 'normal' }); G.tod = .82; }
    else if (roam) { const h = G.world.pois[0].h, host = info.host === G.net.id; enterPlay(host ? new Roam() : G.net.remoteMission(null), { planet: to, online: true, id, ...(to === 'verda' ? { pos: [i * 34 - 50, h + 130, 260], yaw: Math.atan2(2300, 2700) } : { pos: [i * 34 - 50, h + 540, -1250], yaw: 0 }), diff: info.diff }); G.save.planet = to; if (to !== 'verda' || G.warped) G.hud.warp(PLMAP[to]); G.warped = true; G.hud.notice(host ? `招待コード ${G.net.room ? G.net.room.code : ''}　友だちは今からでも入れます` : '仲間の場所へは、メニューから合流できます', 'info'); }
    else { const def = MMAP[info.mission] || MMAP.m1, m = info.host === G.net.id ? new Mission(def) : (G.net.remoteMission ? G.net.remoteMission(def) : new Mission(def)), sp = new Mission(def).startPos() || { x: 0, z: 700, yaw: Math.atan2(2300, 2700) }, x = sp.x + Math.cos(sp.yaw) * (i * 34 - 50), z = sp.z - Math.sin(sp.yaw) * (i * 34 - 50); enterPlay(m, { online: true, id, pos: [x, G.world.height(x, z) + 170, z], yaw: sp.yaw, diff: info.diff }); } G.hud.fade('#fff', .7, true); },
  // 仲間のすぐ後ろへ移動する
  meet(u, quiet) { const p = G.player; if (!p || p.dead || !u || u.dead || u.gone) return false; const f = p.form === 0, d = f ? 150 : 45, x = u.pos.x - Math.sin(u.yaw) * d + 20, z = u.pos.z - Math.cos(u.yaw) * d, y = Math.max(G.world.height(x, z) + (f ? 80 : 30), u.pos.y + (f ? 25 : 6)); G.fx.flash(p.pos, 7, 0x66ddff, .4, 2); p.pos.set(x, y, z); p.yaw = u.yaw; p.pitch = p.roll = 0; p.spd = f ? 120 : 0; p.vel.set(Math.sin(p.yaw) * p.spd, 0, Math.cos(p.yaw) * p.spd); p.ground = false; p.lock = null; p.invuln = true; G.later(2.5, () => { p.invuln = false; }); shiftWorld(); G.world.reset(); G.world.update(p.pos, true); resetCam(); G.net.dirty(); G.fx.flash(p.pos, 7, 0x66ddff, .5, 2); G.audio.sfx('launch', null, .5); if (!quiet) G.hud.notice(`${u.name} と合流`, 'good'); return true; },
  netOver(info) { if (G.mode !== 'play') return; const m = G.mission, pvp = m && m.pvp, win = pvp ? info.win === G.player.team : info.win === 0; let g = null; if (pvp) { const cr = win ? 5000 : 2000; G.save.cr += cr; g = { first: false, cr, items: [] }; } else if (win && m && m.def) g = grant(m.def); this.save('auto'); G.paused = true; Input.clear(); if (win) G.audio.play('victory'); G.ui.open('result', { win, draw: info.win === -1, online: true, pvp, score: info.score, why: info.why, name: m ? m.name : '', reward: g, time: m ? m.time : 0, kills: G.stats.kills, earned: G.save.cr - G.stats.cr0, rank: win ? 'A' : 'C' }); },
  netClosed(msg) { if (G.mode === 'play') { clearPlay(); this.toBase(true); } G.hud.notice(msg || '接続が切断されました', 'warn'); }, bgTick(dt) { if (G.mode === 'play' && document.hidden) sim(Math.min(dt, .1)); },
};
let builtBase = null; function buildBase() { if (G.base && G.base.dispose) G.base.dispose(); G.base = new Base(); builtBase = G.settings.quality; G.base.resize(innerWidth / innerHeight); }
function title() { toMode('title'); G.paused = false; G.audio.engine(false); G.audio.play('title'); G.base.enter(); if (!G.save) { const l = Saves.latest(); if (l) G.save = l.s; } G.base.refreshMech(null); G.base.focus('title'); G.ui.open('title'); }

// ---- シミュレーション ----
function shiftWorld() { const p = G.player.pos, dx = p.x > HALF ? -WORLD : p.x < -HALF ? WORLD : 0, dz = p.z > HALF ? -WORLD : p.z < -HALF ? WORLD : 0; if (!dx && !dz) return; for (const u of G.units) { u.pos.x += dx; u.pos.z += dz; if (u.home) { u.home.x += dx; u.home.z += dz; } if (u.ai && u.ai.path) for (const w of u.ai.path) { w[0] += dx; w[1] += dz; } if (u.ai) u.ai.wp = null; } if (G.mission && G.mission.c) G.mission.c = [G.mission.c[0] + dx, G.mission.c[1] + dz]; Combat.shift(dx, dz); G.fx.shift(dx, dz); shiftCam(dx, dz); shiftDrops(dx, dz); G.net && G.net.shift && G.net.shift(dx, dz); G.world.reset(); G.world.update(p, true); }
let homeT = 0; function sim(dt) {
  G.dt = dt; G.time += dt; G.tod = (G.tod + dt / 1300) % 1; if (G.save) G.save.time += dt; runTimers(dt); if (G.mode !== 'play') return; const net = G.net && G.net.playing, slave = net && !G.net.isHost; updatePlayer(dt); for (const u of [...G.units]) { if (u === G.player || u.gone || u.dead) continue; if (!u.local || slave && u.team === 1) continue; Combat.tick(u, dt); aiUpdate(u, dt); } if (net) G.net.update(dt); if (G.mode !== 'play' || !G.player) return; Combat.update(dt); updateDrops(dt); if (G.mission) G.mission.update(dt); if (G.mode !== 'play') return; shiftWorld();
  for (const u of G.units) { if (u.dead && u.hidden) { u.rig.root.visible = false; continue; } syncRig(u, dt); } const p = G.player; updateCamera(dt); if (!G.fpvOn && !p.dead) p.rig.root.visible = true; G.scene.updateMatrixWorld(); for (const u of G.units) if (!u.dead && !(u === p && G.fpvOn)) unitFx(u, dt); bT -= dt; if (bT <= 0) { bT = .5; bgm(); const o = G.world.pois[0], d = Math.hypot(wrap(p.pos.x - o.x), wrap(p.pos.z - o.z)), n = d < 420 && !(G.mission && G.mission.def) && !net; if (n && !G.nearHome) G.hud.notice('基地上空 — Eキーで帰投', 'good'); G.nearHome = n; const m = G.mission, sp = !p.dead && m && m.free && !m.def && p.pos.y > 1000 && !(net && !G.net.isHost); if (sp && !G.nearSpace) G.hud.notice('大気圏の上限 — Eキーで星図をひらく', 'good'); G.nearSpace = sp; if (G.world.pl.heat && !p.dead && p.form && (p.ground || p.pos.y - G.world.height(p.pos.x, p.pos.z) < p.foot + 2) && G.world.lava(p.pos.x, p.pos.z) > .45) { G.fx.spark(p.pos, 14, 0xff8a30, 16, .6); G.audio.sfx('hit', null, .5); if (!p.invuln) { p.hp = Math.max(1, p.hp - p.maxHp * .02); if (!(G.time - (G.heatT || -99) < 6)) { G.heatT = G.time; G.hud.notice('溶岩で機体が焼けている! 飛び上がれ!', 'warn'); } if (p.hp <= 1) kill(p, null); } } }
  G.audio.engine(!p.dead, clamp(Math.abs(p.spd) / (p.form ? 60 : p.st.fly * 1.6), 0, 1), p.form, p.boosting);
}
// 表示部品の例外でゲーム全体を止めない(同じ種類の記録は3回まで)
const errs = {}; function safe(k, fn) { try { fn(); } catch (e) { if ((errs[k] = (errs[k] || 0) + 1) <= 3) console.error(k, e); } }
let last = 0; function frame(now) {
  requestAnimationFrame(frame); const raw = (now - last) / 1000; last = now; if (contextLost || document.hidden) return; const dt = clamp(raw, .001, .07); G.frame++; pollPad(dt); let sd = dt * G.slow; if (G.slowT > 0) { G.slowT -= dt; sd = dt * .15; } render(G.paused ? 0 : sd, dt); autoRes(raw);
}
function render(sd, dt) {
  G.renderer.info.reset(); if (G.mode === 'play') { if (sd > 0) sim(sd); if (!G.player) return; const f = G.player.pos; G.world.update(f); G.world.sky_(playCam, f); if (sd > 0) G.fx.end(sd); G.renderer.shadowMap.autoUpdate = G.q.shadow > 1500; if (G.frame & 1) G.renderer.shadowMap.needsUpdate = true; post.render(G.scene, playCam, dt); } else if (G.base) { sd = dt; runTimers(sd); G.dt = sd; G.time += sd; G.base.update(sd); if (launched) { const f = launched; launched = null; f(); return; } if (G.mode === 'play') return; G.renderer.shadowMap.autoUpdate = true; post.render(G.base.scene, G.base.camera, dt); } safe('hud', () => G.hud.update(dt)); safe('ui', () => G.ui.update && G.ui.update(dt)); if (G.net && G.net.connected && !G.net.playing) G.net.update(dt);
}
// 描画解像度の自動調整(FPS安定化)
let trial = null, hold = 0, holdN = 0, slowS = 0, hinted = false;
function autoRes(raw) {
  if (raw > .4) return; fpsA += raw; fpsN++; if (fpsA < 1) return; const f = G.fps = fpsN / fpsA; fpsA = fpsN = 0; if (!G.settings.autoRes || G.mode !== 'play' || G.paused) { trial = null; fpsBad = fpsGood = 0; return; }
  const set = v => { scale = v; fpsBad = fpsGood = 0; resize(); }, back = () => { set(trial.s); hold = Math.min(120, 20 << holdN); holdN = Math.min(holdN + 1, 3); trial = null; };
  // 変更の結果を確かめる: 下げても速くならない(原因は解像度ではない)、上げたら遅くなった、のどちらでも元へ戻してしばらく触らない
  if (trial && --trial.n <= 0) { if (trial.s > scale ? f < trial.f * 1.04 : f < 47) { back(); return; } if (trial.s > scale) holdN = 0; trial = null; } if (trial) return; if (hold > 0) hold--;
  const lo = 47, hi = 56, floor = f < 32 ? .57 : .7;
  if (f < lo) { fpsGood = 0; if (++fpsBad >= 2 && scale > floor + .01 && !hold) { trial = { s: scale, f, n: 2 }; set(Math.max(floor, scale - (f < 34 ? .15 : .1))); } } else if (f > hi) { fpsBad = 0; if (++fpsGood >= 6 && scale < 1 && !hold) { trial = { s: scale, f, n: 3 }; set(Math.min(1, scale + .1)); } } else fpsBad = fpsGood = 0;
  slowS = f < 34 ? slowS + 1 : 0; if (slowS > 12 && !hinted && G.settings.quality !== 'low') { hinted = true; G.hud.notice('動作が重い時は「設定 → 画質」をLOWにすると軽くなります', 'info'); }
}
// ---- 入力 ----
const GAMEKEYS = /^(Tab|Space|Arrow|Enter|Backspace|Escape|Shift|Key[A-Z]|Digit|F[1-9]$|Slash|Quote)/;
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return; G.audio.start(); const inp = /INPUT|TEXTAREA/.test(e.target.tagName); if (!inp && GAMEKEYS.test(e.code) && !/^F\d/.test(e.code)) e.preventDefault(); if (G.mode === 'boot') return;
  if (G.ui.isOpen) { G.ui.key(e); return; } if (G.mode === 'cine') { if (!e.repeat && /Enter|Space|Escape/.test(e.code)) G.base.skip(); return; } if (G.mode !== 'play') return; if (!e.repeat) endLaunch(); if (G.hud.mapOpen) { if (G.hud.mapKey && G.hud.mapKey(e)) return; const a = Input.action(e.code); if (!e.repeat && (a === 'map' || a === 'pause')) { G.hud.toggleMap(); G.paused = false; } return; } if (e.repeat) return; act(Input.press(e.code));
});
function act(a) {
  if (a === 'pause' || a === 'menu') { if (G.player && G.player.dead) return; Input.clear(); if (!(G.net && G.net.playing)) G.paused = true; G.audio.sfx('ui'); G.ui.open('pause', { tab: a === 'menu' }); } else if (a === 'map') { G.hud.toggleMap(); Input.clear(); if (!(G.net && G.net.playing)) G.paused = true; } else if (a === 'use') { if (G.nearSpace) { Input.clear(); if (!(G.net && G.net.playing)) G.paused = true; G.ui.open('star', { fly: 1 }); } else if (G.nearHome) G.game.toBase(); } else if (a) playerAction(a);
}
// マウス(使わなくても遊べる): 左クリック=攻撃 / 右クリック=強攻撃
const inPlay = () => G.mode === 'play' && !G.paused && !G.ui.isOpen && !G.hud.mapOpen;
addEventListener('mousedown', e => { if (inPlay() && (e.button === 0 || e.button === 2)) { endLaunch(); Input.press('Mouse' + e.button); } }); addEventListener('mouseup', e => Input.release('Mouse' + e.button)); addEventListener('contextmenu', e => { if (G.mode === 'play') e.preventDefault(); });
// ゲームパッド(配置は PROJECT ARCANE と同じ)
const PAD = { 0: 'up', 1: 'boost', 2: 'fire', 3: 'heavy', 4: 'ult', 5: 'skill', 6: 'form', 7: 'form', 8: 'view', 9: 'menu', 10: 'order', 11: 'front', 12: 'use', 13: 'target', 14: 'next', 15: 'reload' }, PADM = { 0: 'Enter', 1: 'Escape', 9: 'Escape', 12: 'ArrowUp', 13: 'ArrowDown', 14: 'ArrowLeft', 15: 'ArrowRight', 4: 'KeyQ', 5: 'KeyE', 3: 'KeyF' };
let padB = [], navT = 0;
function pollPad(dt) {
  let g = null; try { for (const q of navigator.getGamepads ? navigator.getGamepads() : []) if (q && q.connected) { g = q; break; } } catch { return; } if (!g) { if (padB.length) { padB = []; Input.clear(); } return; }
  const P = Input.pad, dz = v => Math.abs(v || 0) < .2 ? 0 : clamp((v - Math.sign(v) * .2) / .75, -1, 1), x = dz(g.axes[0]), y = dz(g.axes[1]), rx = dz(g.axes[2]), ry = dz(g.axes[3]), play = inPlay();
  P.fwd = play ? Math.max(0, -y) : 0; P.back = play ? Math.max(0, y) : 0; P.left = play ? Math.max(0, -x) : 0; P.right = play ? Math.max(0, x) : 0; P.yawL = play ? Math.max(0, -rx) : 0; P.yawR = play ? Math.max(0, rx) : 0; P.lookU = play ? Math.max(0, -ry) : 0; P.lookD = play ? Math.max(0, ry) : 0;
  const menu = c => { const e = { code: c, key: '', repeat: false, preventDefault() { } }; if (G.ui.isOpen) G.ui.key(e); else if (G.mode === 'cine') { if (/Enter|Escape/.test(c)) G.base.skip(); } else if (G.hud.mapOpen) { if (c === 'Escape') { G.hud.toggleMap(); G.paused = false; } else G.hud.mapKey(e); } };
  for (let i = 0; i < g.buttons.length; i++) { const on = g.buttons[i].pressed; if (on === !!padB[i]) continue; padB[i] = on; const a = PAD[i]; if (!on) { if (a) P[a] = 0; continue; } G.audio.start(); if (play && inPlay()) { if (a) { endLaunch(); P[a] = 1; act(a); } } else if (PADM[i]) menu(PADM[i]); }
  if (play) { navT = 0; return; } const d = Math.abs(y) > Math.abs(x) ? (y > .5 ? 'ArrowDown' : y < -.5 ? 'ArrowUp' : '') : x > .5 ? 'ArrowRight' : x < -.5 ? 'ArrowLeft' : ''; navT -= dt; if (!d) navT = 0; else if (navT <= 0) { navT = .22; menu(d); }
}
addEventListener('keyup', e => { Input.release(e.code); }); addEventListener('blur', () => { Input.clear(); if (G.mode === 'play' && !G.paused && !G.ui.isOpen && !(G.net && G.net.playing) && !G.hud.mapOpen && !window.TW.noBlur) { G.paused = true; G.ui.open('pause', {}); } }); addEventListener('pointerdown', () => G.audio.start()); addEventListener('beforeunload', () => { if (G.save && G.mode === 'play') { storeCondition(); G.game.save('auto'); } });
setInterval(() => { if (G.save && (G.mode === 'play' && !G.paused || G.mode === 'base')) G.game.save('auto'); }, 60000);
// ---- 起動 ----
window.TW = { G, FMAP, THREE, Combat, V, Input, spawnEnemy, spawnBoss, initAI, setForm, kill, hurt, enterPlay, Mission, MMAP, Roam, sim, render, respawn, makeUnit, resetCam, quality(q) { G.settings.quality = q; G.game.applySettings(); }, step(dt = 1 / 30, n = 1) { for (let i = 0; i < n; i++) { G.frame++; render(dt, dt); } }, noBlur: false };
// 招待リンク(#room=ABCDE)で開いたら、そのまま部屋に入る
function invited() { const m = /^#room=([a-z0-9]{5})$/i.exec(location.hash); if (!m || G.mode === 'play' || G.net.room) return; try { history.replaceState(null, '', location.pathname + location.search); } catch { } G.ui.online(m[1].toUpperCase()); }
async function boot() {
  try { initRenderer(); G.audio = new Audio(); G.hud = new HUD(); G.ui = new UI(); G.net = new Net(); await new Promise(r => setTimeout(r, 30)); buildScene(); await new Promise(r => setTimeout(r)); buildBase(); G.game.applySettings(); title(); $('#boot').remove(); requestAnimationFrame(t => { last = t; frame(t); }); invited(); addEventListener('hashchange', invited); }
  catch (e) { console.error(e); const b = $('#boot'); if (b) { b.className = 'err'; b.innerHTML = '<b>起動できませんでした</b><span></span>'; b.querySelector('span').textContent = /WebGL/i.test(String(e)) ? 'このブラウザではWebGLが利用できません。Chromeの設定で「グラフィック アクセラレーション」を有効にしてください。' : String(e.message || e); } }
}
boot();
