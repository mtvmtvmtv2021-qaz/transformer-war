// オンライン通信: 接続 / ルーム / 自機状態の送信 / 他プレイヤー機の補間再生 / ホストの戦場配信と再現 / クラウドセーブ
//
// 権限モデル  協力: 敵とミッションはホストが計算し配信。対戦: 各自が自機だけを計算。被弾は必ず被弾側の端末が判定する。
// 時刻        全メッセージに送信側の時刻T(ms)を付け、受信側は少し遅らせた時刻で位置・変形・発砲・爆発を同じ時間軸で再生する。
import { G, V, clamp, lerp, angDiff, wrap, near, TAU } from './core.js';
import { WMAP, PMAP, FMAP, SLOTS, PATTERNS, EMBLEMS, MARKINGS, ENEMIES, BOSSES } from './data.js';
import { MechRig, VehRig, EMPIRE, EMPIRE_AIR, EMPIRE_HEAVY, EMPIRE_ACE } from './mech.js';
import { makeUnit, removeUnit, spawnEnemy, spawnBoss, setForm, breakPart, restorePart, breakWeak, apply, kill, wstate, center, topY, PARTS_HP } from './units.js';
import { Combat, unitById } from './combat.js';
import { mech, mkMech, stats, rigCfg } from './save.js';
import { dropAt, removeDrop, zoneOf, wayTo, arrive, markBase, markFreed } from './mission.js';
import { planetOf, roamId } from './planets.js';
import { openRoom, enterRoom, newCode, QUICK, supported } from './p2p.js';

export const PID = 1e6;                         // プレイヤー機のユニットid = PID + 接続番号(main.js と共通)
const PROTO = 4, CONNECT_MS = 3000, DEAD_MS = 9000, PING_MS = 2000;
const STATE_MS = 1000 / 15, IDLE_MS = 330, WORLD_MS = 100, KEY_MS = 3000, FLUSH_MS = 33;
const DELAY = 120, EXTRAP = 250, WARP = 250;    // 補間の遅延 / 外挿の上限(ms) / これ以上の移動は瞬間移動扱い(m)
const HIT_MAX = 4000, HIT_POOL = 12000, HIT_RATE = 4000, HIT_RANGE = 3200; // hit検証: 1発 / 瞬間 / 毎秒 / 距離
const PARTS = Object.keys(PARTS_HP), now = () => performance.now(), int = v => Math.round(v) || 0;
// 描画フレームの時刻。機体はフレーム間隔ぶん進むので、位置に付ける時刻も再生時刻もこれを使うと速度むらが出ない(裏タブではrAFが止まるので実時刻)
const frameTime = () => { const t = now(), f = typeof document === 'object' && document.timeline && document.timeline.currentTime; return f > 0 && f <= t && t - f < 120 ? +f : t; };
const own = (o, k) => typeof k === 'string' && Object.hasOwn(o, k), fin = v => typeof v === 'number' && Number.isFinite(v), num = (v, a, b, d = 0) => fin(v) ? clamp(v, a, b) : d;
const ang = a => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const wpBits = u => { let b = 0; if (u.wp) for (const w of u.wp) b |= (w.broken ? 1 : 0) << w.i | (w.open ? 256 : 0) << w.i; return b; }, wpHp = (u, i) => { const w = u.wp && u.wp[i]; return w ? Math.ceil(clamp(w.hp / w.max, 0, 1) * 100) : 0; };
const _c = V();

// ---------------------------------------------------------------- アドレス
const page = () => (typeof location === 'object' ? location : { protocol: 'file:', host: '', hostname: '' }), PUBLIC = 'https://mtvmtvmtv2021-qaz.github.io/transformer-war/', LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;
export function defaultServer() { const l = page(); return /^http/.test(l.protocol) && l.host ? (l.protocol === 'https:' ? 'wss://' : 'ws://') + l.host : 'ws://localhost:8080'; }
// 「192.168.0.5」「http://…」「wss://…」など、どの書き方でもWebSocketのURLに直す
export function serverURL(s) {
  s = String(s || '').trim().replace(/^http/i, 'ws'); if (!s) return defaultServer(); const bare = !/^[a-z]+:\/\//i.test(s); if (bare) s = (page().protocol === 'https:' ? 'wss://' : 'ws://') + s;
  let u; try { u = new URL(s); } catch { u = null; } if (!u || !/^wss?:$/.test(u.protocol) || !u.hostname) throw new Error('サーバーのアドレスが正しくありません(例: ws://192.168.0.10:8080)'); if (bare && !u.port && u.protocol === 'ws:') u.port = '8080'; return u.protocol + '//' + u.host;
}

// ---------------------------------------------------------------- 補間バッファ
// 1サンプル: 時刻, 位置3, 速度3, yaw, pitch, roll, spd, side, yr, aim, tyaw, 形態, フラグ
const T = 0, X = 1, Y = 2, Z = 3, VX = 4, VY = 5, VZ = 6, YAW = 7, PIT = 8, ROL = 9, SPD = 10, SID = 11, YR = 12, AIM = 13, TYW = 14, FRM = 15, FLG = 16, SZ = 17, CAP = 24;
const F_BOOST = 1, F_GROUND = 2, F_THR = 4, F_DEAD = 8, F_INV = 16, F_HIDE = 32, F_SLASH = 64, F_FIRE = 128, F_SHIELD = 256, F_EVD = 512, F_EVR = 1024, F_DOWN = 2048, F_STUN = 4096, F_ANCH = 8192;
class Track {
  constructor() { this.b = new Float64Array(SZ * CAP); this.o = new Float64Array(SZ); this.n = 0; this.e = V(); this.p = V(); this.live = false; this.ext = false; }
  at(i) { return ((this.n - 1 - i) % CAP) * SZ; }              // i=0 が最新
  get last() { return this.n ? this.b[this.at(0)] : -1e9; }
  // 新しいサンプルの書き込み位置を返す(中身は直前の値で初期化済み)
  push(t) { const p = this.n ? this.at(0) : -1, q = (this.n % CAP) * SZ; this.n++; if (this.n > CAP * 1000) this.n = CAP * 500 + this.n % CAP; if (p >= 0) this.b.copyWithin(q, p, p + SZ); this.b[q] = t; return q; }
  // 停止中は送信を間引くので、動き出しの直前に「止まっていた」サンプルを補う
  hold(t) { if (!this.n) return; const p = this.at(0), b = this.b; if (t - b[p] > STATE_MS * 2.5 && Math.hypot(b[p + VX], b[p + VY], b[p + VZ]) < .6) { const q = this.push(t - STATE_MS); b[q + VX] = b[q + VY] = b[q + VZ] = 0; } }
  // 座標を直前と連続になるよう周回補正。derive=true なら速度を差分から求める
  commit(q, derive) {
    if (this.n < 2) return; const b = this.b, p = this.at(1), dt = (b[q] - b[p]) / 1000; b[q + X] = near(b[q + X], b[p + X]); b[q + Z] = near(b[q + Z], b[p + Z]); if (dt <= 0) return;
    // 申告速度より実際の移動が遅い(低FPSで進行が遅れている・壁に当たっている)場合は、実移動に合わせて行き過ぎを防ぐ
    if (!derive) { const v = Math.hypot(b[q + VX], b[q + VY], b[q + VZ]), k = Math.hypot(b[q + X] - b[p + X], b[q + Y] - b[p + Y], b[q + Z] - b[p + Z]) / (v * dt || 1); if (dt < .5 && v > 4 && k < .95) for (let i = 0; i < 3; i++) b[q + VX + i] *= k; return; }
    const warp = Math.hypot(b[q + X] - b[p + X], b[q + Z] - b[p + Z]) > WARP; for (let k = 0; k < 3; k++) b[q + VX + k] = warp ? 0 : (b[q + X + k] - b[p + X + k]) / dt;
    if (this.n > 2 && !warp) { const r = this.at(2), d2 = (b[q] - b[r]) / 1000; if (d2 < .5) for (let k = 0; k < 3; k++) b[p + VX + k] = (b[q + X + k] - b[r + X + k]) / d2; }
  }
  // 時刻tの姿勢を this.o へ
  sample(t, dt) {
    if (!this.n) return false; const b = this.b, o = this.o, m = Math.min(this.n, CAP); let i = 0; while (i < m - 1 && b[this.at(i)] > t) i++; const p = this.at(i); for (let k = 0; k < SZ; k++) o[k] = b[p + k]; this.ext = false; let warp = false;
    if (i === 0) { const e = clamp(t - b[p], 0, EXTRAP) / 1000; if (e > 0) { this.ext = true; const f = o[FLG] & F_DEAD ? 0 : e; o[X] += o[VX] * f; o[Y] += o[VY] * f; o[Z] += o[VZ] * f; o[YAW] += o[YR] * f; } }
    else if (b[p] <= t) {
      const q = this.at(i - 1), h = (b[q] - b[p]) / 1000, s = clamp((t - b[p]) / 1000 / h, 0, 1), d = Math.hypot(b[q + X] - b[p + X], b[q + Y] - b[p + Y], b[q + Z] - b[p + Z]);
      if (d < WARP && !((b[p + FLG] ^ b[q + FLG]) & F_DEAD)) {
        const s2 = s * s, s3 = s2 * s, h0 = 2 * s3 - 3 * s2 + 1, h1 = (s3 - 2 * s2 + s) * h, h2 = 3 * s2 - 2 * s3, h3 = (s3 - s2) * h; for (let k = 0; k < 3; k++) { o[X + k] = h0 * b[p + X + k] + h1 * b[p + VX + k] + h2 * b[q + X + k] + h3 * b[q + VX + k]; o[VX + k] = lerp(b[p + VX + k], b[q + VX + k], s); }
        for (let k = SPD; k <= AIM; k++) o[k] = lerp(b[p + k], b[q + k], s); for (let k = YAW; k <= ROL; k++) o[k] = b[p + k] + angDiff(b[p + k], b[q + k]) * s; o[TYW] = b[p + TYW] + angDiff(b[p + TYW], b[q + TYW]) * s;
      }
    }
    // 外挿の外れや遅延の変化で生じる段差は、ずれとして持ち越して素早く溶かす
    const P = this.p, E = this.e; if (this.live) { const dx = o[X] - P.x - o[VX] * dt, dy = o[Y] - P.y - o[VY] * dt, dz = o[Z] - P.z - o[VZ] * dt, d = Math.hypot(dx, dy, dz), v = Math.hypot(o[VX], o[VY], o[VZ]); if (d > WARP * .5) { warp = true; E.set(0, 0, 0); } else if (d > .4 + v * .04) { E.x -= dx; E.y -= dy; E.z -= dz; } } this.live = true; this.warp = warp;
    P.set(o[X], o[Y], o[Z]); E.multiplyScalar(Math.exp(-9 * dt)); o[X] += E.x; o[Y] += E.y; o[Z] += E.z; return true;
  }
}

// ---------------------------------------------------------------- 相手1人分
class Peer {
  constructor(p) { this.id = p.id; this.name = p.name; this.team = p.team; this.mech = safeMech(p.cfg); this.tr = new Track(); this.u = null; this.q = []; this.s = null; this.off = 1e12; this.jit = 0; this.delay = DELAY; this.rt = -1e12; this.hp = HIT_POOL; this.ht = now(); this.hpAt = 0; this.gone = false; }
  // 相手の時計との差(最小遅延)と揺らぎを推定
  clock(t) { const r = now() - t; if (r < this.off || r - this.off > 4000) this.off = r; else this.off += (r - this.off) * .01; this.jit = lerp(this.jit, r - this.off, .1); }
  tick(dt, base, T) { this.delay += clamp(base + clamp(this.jit * 2.2, 0, 180) - this.delay, -40 * dt, 160 * dt); const t = T - this.off - this.delay; this.rt = t < this.rt && this.rt - t < 500 ? this.rt : t; }
}
// 受信した機体構成は全項目を検証してから使う(改造クライアント対策)
function safeMech(c) {
  c = c && typeof c === 'object' ? c : {}; const m = mkMech(own(FMAP, c.id) ? c.id : 'falcon'), P = c.parts || {}, U = c.up || {};
  for (const { id } of SLOTS) { if (own(PMAP, P[id]) && PMAP[P[id]].slot === id) m.parts[id] = P[id]; if (fin(U[id])) m.up[id] = clamp(U[id] | 0, 0, 10); } if (Array.isArray(c.colors)) m.colors = m.colors.map((d, i) => /^#[0-9a-f]{6}$/i.test(c.colors[i]) ? c.colors[i] : d);
  const pick = (k, n) => { if (fin(c[k])) m[k] = clamp(c[k] | 0, 0, n - 1); }; pick('pattern', PATTERNS.length); pick('emblem', EMBLEMS.length); pick('marking', MARKINGS.length); m.weapons = Array.from({ length: 5 }, (_, i) => Array.isArray(c.weapons) && own(WMAP, c.weapons[i]) && !c.weapons[i].startsWith('e_') ? c.weapons[i] : null); if (!m.weapons.some(Boolean)) m.weapons[0] = 'br1'; return m;
}
const myMech = () => { const m = G.save && mech(); return m ? { id: m.id, parts: m.parts, up: m.up, colors: m.colors, pattern: m.pattern, emblem: m.emblem, marking: m.marking, weapons: m.weapons } : null; };

// ---------------------------------------------------------------- 参加者側のミッション(ホストの進行を写す。形は Mission と同じ)
const say = (l, d) => { if (l) l.forEach((r, i) => G.later(d + i * .3, () => G.hud.radio(r[0], r[1]))); };
export class RemoteMission {
  constructor(def) { this.def = def; this.name = def.name; this.objs = [{ text: 'ホストと同期中…', done: false }]; this.marks = []; this.boss = null; this.state = 'active'; this.time = 0; this.remote = true; this.k = []; this.pool = []; this.mid = false; this.ph = 0; this.bid = 0; this.synced = false; }
  start() { const d = this.def; G.level = d.lv || d.ch || 1; if (d.tod !== undefined) G.tod = d.tod; say(d.start, 1.8); G.hud.banner(d.name, d.ch ? `MISSION ${String(d.ch).padStart(2, '0')}` : 'FREE MISSION', 'mission'); }
  sync(m) {
    const d = this.def, first = !this.synced; this.synced = true; if (Array.isArray(m.o)) { const old = this.objs; this.objs = m.o.slice(0, 8).map(o => ({ text: String(o[0]).slice(0, 80), done: !!o[1], hide: !!o[2] })); const a = /(\d+) \/ (\d+)/, x = a.exec(this.objs[0]?.text), y = a.exec(old[0]?.text); if (!first && x && y && +x[1] > +y[1]) G.hud.notice(`目標撃破 ${x[1]} / ${x[2]}`, 'good'); }
    if (Array.isArray(m.k)) this.k = m.k.slice(0, 24); this.bid = m.b || 0; if (fin(m.t)) this.time = m.t; if (m.md && !this.mid) { this.mid = true; if (!first) say(d.mid, 0); }
    if (m.ph > this.ph && d.kind === 'hq' && !first) { say([['varg', '親衛隊! 奴をここで葬れ!'], ['mira', '敵エース二機、来ます!']], 0); G.hud.banner('総帥親衛隊', 'IMPERIAL GUARD', 'boss'); } this.ph = m.ph || 0;
    if (m.s !== this.state && this.state === 'active') { this.state = m.s === 'win' ? 'win' : m.s === 'fail' ? 'fail' : 'active'; if (this.state === 'win') { G.audio.play('victory'); G.later(1.2, () => { G.hud.banner('作戦成功', 'MISSION COMPLETE', 'win'); say(d.win, .8); }); } else if (this.state === 'fail') G.hud.banner('作戦失敗', 'MISSION FAILED', 'fail'); }
  }
  update(dt) {
    this.time += dt; if (this.bid && (!this.boss || this.boss.id !== this.bid || this.boss.gone && !this.boss.dead)) { const b = unitById(this.bid); if (b && b !== this.boss) { this.boss = b; G.hud.banner(b.name, b.bd ? b.bd.sub : '', 'boss'); if (b.bd) G.audio.play(b.bd.bgm); G.audio.sfx('roar', b.pos, 2); G.shake = 1; } }
    const M = this.marks, p = G.player; M.length = 0; if (!p || this.state !== 'active') return;
    for (let i = 0; i < this.k.length; i++) { const k = this.k[i], o = this.pool[i] || (this.pool[i] = { x: 0, y: 0, z: 0, label: '', type: '', u: null }); if (k[0]) { const u = unitById(k[1]); if (!u || u.dead) continue; o.u = u; o.x = u.pos.x; o.y = topY(u) + num(k[2], -50, 200); o.z = u.pos.z; } else { o.u = null; o.x = near(num(k[1], -1e6, 1e6), p.pos.x); o.y = num(k[2], -1e4, 1e4); o.z = near(num(k[5], -1e6, 1e6), p.pos.z); } o.label = String(k[3]).slice(0, 24); o.type = String(k[4]); M.push(o); }
  }
}

// 「一緒に冒険」の参加者側。目標・敵・出来事はホストから届き、地域名・目的地・仲間の位置・保存は自分で処理する
export const ADV = { name: '一緒に冒険', kind: 'roam' };
class RemoteRoam extends RemoteMission {
  constructor(net) { super(ADV); this.net = net; this.free = true; this.zt = 0; this.sv = 60; this.box = null; this.txt = ''; }
  start() { arrive(); }
  sync(m) { super.sync(m); this.txt = this.objs[0] ? this.objs[0].text : ''; if (fin(m.td) && Math.abs(m.td - G.tod) > .02) G.tod = clamp(m.td, 0, 1); }
  update(dt) {
    super.update(dt); const p = G.player; if (!p) return; this.zt -= dt; this.sv -= dt; if (this.sv <= 0) { this.sv = 60; G.game.save('auto'); } if (this.zt <= 0) { this.zt = 1; const z = zoneOf(p); if (this.zone && z !== this.zone) G.hud.notice(z, 'info'); this.zone = z; if (this.objs[0] && this.txt.startsWith('自由探索中')) this.objs[0].text = `${this.txt.split(' — ')[0]} — ${z}`; }
    // ホストの出した補給ポッドを、こちらの画面にも置く
    const c = this.marks.find(k => k.type === 'crate'); if (!c) { if (this.box) { if (!this.box.taken) removeDrop(this.box); this.box = null; } } else if (!this.box || Math.hypot(wrap(this.box.x - c.x), wrap(this.box.z - c.z)) > 60) { if (this.box && !this.box.taken) removeDrop(this.box); this.box = dropAt(c.x, c.z, 'supply'); }
    if (this.net.info && this.net.info.late && !this.met) { const h = this.net.peers.get(this.net.info.host); if (h && h.u && !h.u.dead) { this.met = true; G.game.meet(h.u, true); } } wayTo(this.marks, p);
  }
}

// ---------------------------------------------------------------- 本体
const COLS = [EMPIRE, EMPIRE_AIR, EMPIRE_HEAVY, EMPIRE_ACE], SHIELD = () => true;
const NQ = 22, GROUPS = [[0, 3], [3, 4], [4, 6], [6, 9], [9, 11], [11, 13], [13, 15], [15, 17], [17, 22]], NG = GROUPS.length; // 差分送信の単位(ビット順)
const flagsOf = u => (u.boosting ? F_BOOST : 0) | (u.ground ? F_GROUND : 0) | (u.thr > 0 ? F_THR : 0) | (u.dead ? F_DEAD : 0) | (u.invuln ? F_INV : 0) | (u.hidden && !u.dead ? F_HIDE : 0) | (u.evd > 0 || u.rollS ? F_EVD : 0) | (u.rollS < 0 ? F_EVR : 0) | (u.down > .25 ? F_DOWN : 0) | (u.stun > 0 ? F_STUN : 0) | (u.anchor > .5 ? F_ANCH : 0);
const brokenOf = u => { let b = 0; for (let i = 0; i < PARTS.length; i++) if (u.pbroken[PARTS[i]]) b |= 1 << i; return b; };
export class Net {
  constructor() { this.connected = false; this.connecting = false; this.id = 0; this.name = ''; this.room = null; this.rooms = []; this.err = ''; this.ping = 0; this.playing = false; this.info = null; this.score = [0, 0]; this.left = 0; this.chats = []; this.onchange = null; this.url = ''; this.tx = 0; this.rx = 0; this.ws = null; this.waits = []; this.peers = new Map(); this._reset(); }
  _reset() { this.entered = false; this.peers.clear(); this.pup = new Map(); this.seen = new Map(); this.newq = []; this.out = []; this.hq = []; this.tS = this.tW = this.tK = this.tF = 0; this.sPrev = null; this.mPrev = ''; this.rm = null; this.mute = false; this.upN = 0; this.upT = this.bgT = now(); this.mkT = 0; this.lives = 0; this.liveObj = null; }
  _changed() { try { this.onchange && this.onchange(); } catch (e) { console.error(e); } }
  _error(m) { this.err = m; this._changed(); }
  get isHost() { return !!this.room && this.room.host === this.id; }
  get me() { return this.room ? this.room.players.find(p => p.id === this.id) || null : null; }
  get adv() { return !!this.info && this.info.mode === 'coop' && !!planetOf(this.info.mission); } // 一緒に冒険
  count() { return this.room ? this.room.players.length : 1; }

  // ---- かんたん接続(サーバー不要・P2P)。成否を boolean で返し、理由は err に入る ----
  _step(m) { this.step = m; this._changed(); }
  async _p2p(f) {
    if (this.connecting) return false; this.disconnect(); this.err = ''; this.name = (G.settings && G.settings.name) || 'ACE'; if (!supported()) { this._error('このブラウザは直接接続に対応していません。'); return false; } this.connecting = true; const seq = this.seq = (this.seq || 0) + 1; let ok = false, err = '';
    try { ok = await f(seq); } catch (e) { err = e.message; } if (seq !== this.seq) return false; this.connecting = false; this.step = ''; if (!ok) { err = err || this.err || '接続できませんでした。'; this.disconnect(); this.err = err; } this._changed(); return ok;
  }
  async _adopt(ws, seq) { if (seq !== this.seq) { ws.close(); throw new Error('中断しました。'); } await this._shake(ws, 'p2p', 6000, seq); this.p2p = true; }
  async _host(code, mode, priv, seq) { const ws = await openRoom(code, mode === 'roam' ? 'coop' : mode, priv); await this._adopt(ws, seq); const adv = mode === 'roam', ok = await this.create(adv ? 'coop' : mode, priv); if (ok && adv) this.setMission(roamId(G.save && G.save.planet || 'verda'), G.save ? G.save.diff : 'normal'); return ok; }
  async _enter(code, seq, ms) { const ws = await enterRoom(code, ms); await this._adopt(ws, seq); return this.join(code); }
  // 部屋を作る(招待コードの友だちだけが入れる)
  hostRoom(mode = 'coop') { return this._p2p(async seq => { this._step('部屋を準備しています…'); for (let i = 0; ; i++) try { return await this._host(newCode(), mode, true, seq); } catch (e) { if (e.code !== 'taken' || i > 3) throw e; } }); }
  // 招待コードの部屋に入る
  enterRoom(code) { code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (code.length !== 5) { this._error('招待コードは5文字です。'); return Promise.resolve(false); } return this._p2p(seq => { this._step('部屋を探しています…'); return this._enter(code, seq); }); }
  // すぐに遊ぶ: 空いている部屋に入る。なければ自分が部屋を開いて待つ
  quick(mode = 'coop') {
    return this._p2p(async seq => {
      this._step('空いている部屋を探しています…'); let last; for (const c of QUICK[mode] || QUICK.coop) { if (seq !== this.seq) return false; try { return await this._host(c, mode, false, seq); } catch (e) { last = e; if (e.code !== 'taken') throw e; } try { if (await this._enter(c, seq, 8000)) return true; } catch (e) { last = e; } const w = this.ws; this.ws = null; this.connected = this.p2p = false; if (w) { w.onclose = null; w.close(); } this.err = ''; }
      throw new Error('いまは部屋がいっぱいか、つながりにくい状態です。少し待ってからもう一度試してください。' + (last && last.code === 'p2p' ? '(この回線では直接つながらない可能性があります)' : ''));
    });
  }
  inviteURL() { const l = page(); return (/^https?:$/.test(l.protocol) && !LOCAL.test(l.hostname) ? l.origin + l.pathname : PUBLIC) + '#room=' + (this.room ? this.room.code : ''); }

  // ---- 接続 ----
  async connect(url = G.settings && G.settings.server, name = G.settings && G.settings.name) {
    this.err = ''; let list; try { const u = serverURL(url), d = defaultServer(); list = [u]; if (d !== u && LOCAL.test(new URL(u).hostname) && !LOCAL.test(page().hostname) && /^http/.test(page().protocol)) list.push(d); } catch (e) { this._error(e.message); throw e; }
    if (this.connected && this.url === list[0]) { if (name && name !== this.name) { this.name = name; this._send({ t: 'hello', name, v: PROTO }); } return this; } this.disconnect(); this.name = name || 'ACE'; const seq = this.seq = (this.seq || 0) + 1, end = now() + CONNECT_MS; this.connecting = true; this._changed(); let err;
    for (const u of list) { try { await this._open(u, Math.max(800, end - now()), seq); this.connecting = false; this._changed(); return this; } catch (e) { err = e; if (seq !== this.seq) throw e; } } this.connecting = false; this._error(err.message); throw err;
  }
  _open(u, ms, seq) {
    return new Promise((ok, ng) => {
      if (page().protocol === 'https:' && u.startsWith('ws:') && !LOCAL.test(new URL(u).hostname)) return ng(new Error('https のページからは wss:// のサーバーにしか接続できません。ゲームサーバーのアドレスを直接ブラウザで開いてください。')); let ws; try { ws = new WebSocket(u); } catch { return ng(new Error('このアドレスには接続できません。')); } this._shake(ws, u, ms, seq).then(ok, ng);
    });
  }
  // hello → welcome の確認。WebSocketでもP2Pの通信路でも同じ
  _shake(ws, u, ms, seq) {
    return new Promise((ok, ng) => {
      const direct = u === 'p2p'; let done = false; const fail = m => { if (done) return; done = true; clearTimeout(tm); ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; try { ws.close(); } catch { } ng(new Error(m)); }, tm = setTimeout(() => fail(direct ? '相手が応答しません。もう一度試してください。' : 'サーバーが応答しません。アドレスと、同じWi-Fiに接続しているかを確認してください。'), ms), refused = () => fail(direct ? '相手との接続が切れました。' : navigator.onLine === false && !LOCAL.test(new URL(u).hostname) ? 'ネットワークに接続されていません。' : 'サーバーに接続できません。サーバーが起動しているか、アドレスを確認してください。');
      ws.onerror = ws.onclose = refused; const hi = () => ws.send(JSON.stringify({ t: 'hello', name: this.name, v: PROTO })); if (!direct) ws.onopen = hi;
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.t === 'err') return fail(m.m); if (m.t !== 'welcome') return; if (seq !== this.seq) return fail('中断しました。'); done = true; clearTimeout(tm); this.ws = ws; this.url = u; this.id = m.id; this.connected = true; this.rxT = this.tickT = now(); this.pingT = 0; ws.onmessage = e => this._recv(e.data); ws.onerror = null; ws.onclose = () => { if (this.ws === ws) this._lost(direct ? 'ホストとの接続が切れました。' : 'サーバーとの接続が切れました。'); }; this._timer(); this.sendCfg(); this.list(); ok(); }; if (direct) hi();
    });
  }
  disconnect() { this.seq = (this.seq || 0) + 1; const w = this.ws; this.ws = null; if (w) { w.onclose = w.onmessage = null; try { w.close(1000); } catch { } } const p = this.playing; this.connected = this.connecting = this.playing = this.p2p = false; this.step = ''; this.room = null; this.rooms = []; this.ping = 0; this._settle(false); this._timer(); this._clear(p); this._changed(); }
  _lost(m) { const was = this.playing || this.room; m = this.byeMsg || m; this.byeMsg = ''; this.disconnect(); this.err = m; if (was || this.byeMsg) this._closed(m); this._changed(); }
  _closed(m) { try { G.game && G.game.netClosed && G.game.netClosed(m); } catch (e) { console.error(e); } }
  _send(o) { const w = this.ws; if (!w || w.readyState !== 1) return false; const s = JSON.stringify(o); this.tx += s.length; w.send(s); return true; }

  // ---- ルーム操作(create / join は成否の boolean で解決。失敗理由は err) ----
  create(mode = 'coop', priv = false) { this.err = ''; this.sendCfg(); this._send({ t: 'create', mode, priv }); return this._wait(); }
  join(code) { this.err = ''; code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (code.length !== 5) { this._error('招待コードは5文字です。'); return Promise.resolve(false); } this.sendCfg(); this._send({ t: 'join', code }); return this._wait(); }
  _wait() { if (!this.connected) { this._error('サーバーに接続していません。'); return Promise.resolve(false); } return new Promise(r => { const w = { r, t: setTimeout(() => { this.waits = this.waits.filter(x => x !== w); this._error('サーバーが応答しません。'); r(false); }, 4000) }; this.waits.push(w); }); }
  _settle(v) { const a = this.waits; this.waits = []; for (const w of a) { clearTimeout(w.t); w.r(v); } }
  list() { this._send({ t: 'list' }); }
  ready(v = true) { this.err = ''; this.sendCfg(); this._send({ t: 'ready', v: !!v }); }
  team(v) { this.err = ''; this._send({ t: 'team', v: v ? 1 : 0 }); }
  setMission(id, diff) { this._send({ t: 'set', mission: id, diff }); }
  start() { this.err = ''; this.sendCfg(); this._send({ t: 'start' }); }
  // ホストが行き先の惑星を変える(全員がいっしょに移動する)
  travel(id) { if (this.isHost && this.playing && this.adv) this._send({ t: 'travel', mission: roamId(id) }); }
  leave() { this.back = this.room && !this.isHost && this.p2p && planetOf(this.room.mission) ? this.room.code : ''; this._send({ t: 'leave' }); if (this.p2p) return this.disconnect(); const p = this.playing; this.room = null; this.playing = false; this._timer(); this._clear(p); this._changed(); this.list(); }
  chat(m) { this._send({ t: 'chat', m }); }
  sendCfg() { const m = myMech(); if (!m || !this.connected) return; const s = JSON.stringify(m); if (s === this.cfgS && this.cfgWs === this.ws) return; this.cfgS = s; this.cfgWs = this.ws; this._send({ t: 'cfg', cfg: m }); }

  // ---- 受信 ----
  _recv(s) { this.rx += s.length; this.rxT = now(); let m; try { m = JSON.parse(s); } catch { return; } const f = m && own(R, m.t) && R[m.t]; if (f) try { f.call(this, m); } catch (e) { console.error('net:' + m.t, e); } }

  // ---- 裏タブ対策とping。タブが隠れるとrAFが止まるため、Workerのタイマーで進行を続ける ----
  _timer() {
    const ms = !this.connected ? 0 : this.playing ? 50 : 1000; if (ms === this.tms) return; this.tms = ms; if (!ms) { if (this.wk) { this.wk.terminate ? this.wk.terminate() : clearInterval(this.wk.i); this.wk = null; } return; }
    if (!this.wk) { try { const u = URL.createObjectURL(new Blob(['let i;onmessage=e=>{clearInterval(i);i=setInterval(()=>postMessage(0),e.data)}'], { type: 'text/javascript' })); this.wk = new Worker(u); URL.revokeObjectURL(u); this.wk.onmessage = () => this._tick(); this.wk.onerror = () => { this.wk = { postMessage: n => { clearInterval(this.wk.i); this.wk.i = setInterval(() => this._tick(), n); } }; this.wk.postMessage(this.tms); }; } catch { this.wk = { postMessage: n => { clearInterval(this.wk.i); this.wk.i = setInterval(() => this._tick(), n); } }; } } this.wk.postMessage(ms);
  }
  _tick() {
    if (!this.connected) return; const t = now(); if (t - this.tickT > 3000) this.rxT = t; this.tickT = t; // 端末のスリープ明けは切断と見なさず、pingで確かめる
    if (t - this.rxT > DEAD_MS) return this._lost(this.p2p ? 'ホストからの応答が途絶えました。' : 'サーバーからの応答が途絶えました。'); if (t - this.pingT > PING_MS) { this.pingT = t; this._send({ t: 'ping', c: int(t) }); if (this.room && !this.playing) this.sendCfg(); }
    if (!this.playing || t - this.upT < 250 || !G.game || !G.game.bgTick) { this.bgT = t; return; } // upT は画面更新(rAF)経由の最終時刻
    let left = Math.min(.5, (t - this.bgT) / 1000); this.bgT = t; this.bg = true; try { while (left > .004 && this.playing) { const dt = Math.min(.1, left); left -= dt; G.game.bgTick(dt); } } catch (e) { console.error(e); } finally { this.bg = false; }
  }

  // ---- 毎フレーム ----
  update(dt) {
    this.upN++; if (!this.bg) this.upT = this.bgT = now(); const t = this.T = Math.max(frameTime(), this.T || 0); if (!this.playing) return; const p = G.player; if (G.mode !== 'play' || !p || p.gone) return;
    if (!this.entered) { this.entered = true; this.tK = 0; if (!this.isHost && this.info.mode === 'coop') this._send({ t: 'e', to: 'host', d: { hi: 1 } }); }
    if (t - this.tS >= STATE_MS - 4) this._sendState(p, t);
    const coop = this.info.mode === 'coop'; for (const q of this.peers.values()) { q.tick(dt, coop && q.id === this.info.host ? DELAY + 25 : DELAY, t); this._events(q); this._drive(q, dt); }
    if (coop) { if (this.isHost) { if (!this.adv) this._lifeLine(); } else this._puppets(dt); } if (t - this.tF >= FLUSH_MS || this.out.length > 40) this._flush(t); if (coop && this.isHost && t - this.tW >= WORLD_MS - 4) this._sendWorld(t);
  }
  dirty() { this.tS = 0; }
  shift() { } // 補間バッファは送信側と連続な座標で持ち、表示の直前に自機の近傍へ写すため、周回時のずらしは不要
  // 自機: 15Hz。変化が無いときは3Hzに落とす
  _sendState(p, t) {
    const w = p.weapons[p.wi], L = p.lock && !p.lock.dead ? p.lock.id : 0, a = [0, int(wrap(p.pos.x) * 50), int(p.pos.y * 50), int(wrap(p.pos.z) * 50), int(p.vel.x * 10), int(p.vel.y * 10), int(p.vel.z * 10), int(ang(p.yaw) * 1000), int(p.pitch * 1000), int(p.roll * 1000), int(p.spd * 10), int(p.side * 10), int(p.yr * 100), int(p.aim * 100), p.form, flagsOf(p), int(p.energy), int(p.hp), int(p.armor), int(p.maxHp), int(p.maxArmor), brokenOf(p), w ? p.wi : -1, L];
    const o = this.sPrev; let same = !!o; for (let i = 1; same && i < a.length; i++) if (a[i] !== o[i]) same = false; if (same && t - this.tS < IDLE_MS) return; a[0] = int(t); this.sPrev = a; this.tS = t; this._send({ t: 's', d: a });
  }
  // main.js から: 撃墜された / 復活した
  died(src) { this.tS = 0; if (!this.playing) return; if (this.info.mode === 'pvp') this._send({ t: 'died', by: src && src.id > PID ? src.id - PID : 0 }); else if (this.isHost && !this.adv) this._loseLife(this.name); }
  respawned() { this.tS = 0; }
  end(win, d) { if (!this.playing || !this.isHost) return; this._flush(this.T); this._sendWorld(this.T, true); this._send({ t: 'end', win: !!win, d }); }
  // 協力の共有残機(3×人数)。ホストが数え、尽きたら作戦失敗。残数は目標欄の1行として全員に配られる
  _loseLife(name) {
    const m = G.mission; if (!this.isHost || !m || m.state !== 'active') return; this.lives = Math.max(0, this.lives - 1); m.lives = this.lives; if (this.lives) return; const why = '共有残機が尽きました'; if (m.fail) m.fail(why); else m.state = 'fail';
    G.hud.banner('作戦失敗', why, 'fail'); const n = this.info; G.later(3.5, () => { if (this.info === n) this.end(false, { why }); });
  }
  _lifeLine() { const m = G.mission; if (!m || !m.objs) return; const o = this.liveObj ||= { text: '', done: false, lives: true }; if (this.livesN !== this.lives) { this.livesN = this.lives; o.text = `共有残機  ${this.lives}`; } if (!m.objs.includes(o)) m.objs.push(o); m.lives = this.lives; }
  remoteMission(def) { return this.rm = def ? new RemoteMission(def) : new RemoteRoam(this); }
  // ホストの探索で起きた通知・報酬を全員へ
  share(f, a) { if (this.playing && this.isHost) this.out.push(['g', f, ...a]); }

  // ---- 戦闘イベント ----
  ev(e) {
    if (!this.playing || this.mute) return; const I = v => int(v * 10); let a;
    if (e.k === 'p') { const l = Math.hypot(e.d[0], e.d[1], e.d[2]) || 1; a = ['p', e.w, I(wrap(e.o[0])), I(e.o[1]), I(wrap(e.o[2])), int(e.d[0] / l * 5000), int(e.d[1] / l * 5000), int(e.d[2] / l * 5000), e.s, e.t || 0, int(e.dm), e.tm]; if (e.tu) a.push(e.tu); }
    else if (e.k === 'sl_') { a = ['l', e.s]; const x = {}; let n = 0; for (const k in e) if (k !== 'k' && k !== 's') { x[k] = e[k]; n++; } if (n) a.push(x); }
    else if (e.k === 'die') { if (e.id > PID) return; const u = unitById(e.id), m = G.mission, by = u && u.lastHit; a = ['d', e.id, I(wrap(e.x)), I(e.y), I(wrap(e.z)), by && by.id > PID ? by.id : 0, m && m.state !== 'active' && !(u && u.boss) ? 1 : 0]; }
    else { const o = {}; for (const k in e) o[k] = typeof e[k] === 'number' ? Math.round((k === 'x' || k === 'z' ? wrap(e[k]) : e[k]) * 100) / 100 : e[k]; a = ['o', o]; } this.out.push(a);
  }
  // 自分の攻撃が他者管理のユニットに命中 → 管理者へ送る(同じ相手への連射は1通にまとめる)
  // o(任意): { melee, blast, kb } よろけ・吹き飛ばしの計算用
  hit(u, dmg, part, o) { if (!this.playing || u.dead || !(dmg > 0)) return; u.lastHit = G.player; const k = !part ? -1 : /^w\d$/.test(part) ? 10 + +part[1] : PARTS.indexOf(part), f = o ? (o.melee ? 1 : 0) | (o.blast ? 2 : 0) | clamp(Math.round(o.kb || 0), 0, 200) << 2 : 0; for (const h of this.hq) if (h[0] === u.id && h[2] === k && h[4] === f) { h[1] += dmg; h[3]++; return; } this.hq.push([u.id, dmg, k, 1, f]); }
  _flush(t) {
    this.tF = t; if (this.hq.length) { const a = this.hq; this.hq = []; const to = new Map(); for (const h of a) { const k = h[0] > PID ? h[0] - PID : 'host'; if (!to.has(k)) to.set(k, []); to.get(k).push(h[0], Math.round(h[1] * 10) / 10, h[2], h[3], h[4]); } for (const [k, h] of to) this._send({ t: 'e', to: k, d: { h } }); }
    if (this.out.length) { const d = this.out; this.out = []; d.unshift(int(t)); this._send({ t: 'e', d }); }
  }
  _onHit(q, h) {
    if (!Array.isArray(h) || !q.u || h.length > 500) return; const t = now(); q.hp = Math.min(HIT_POOL, q.hp + (t - q.ht) / 1000 * HIT_RATE); q.ht = t; const pvp = this.info.mode === 'pvp', me = G.player; if (!pvp && !this.isHost) return;
    for (let i = 0; i + 4 < h.length; i += 5) { const u = pvp ? (me && h[i] === me.id ? me : null) : unitById(h[i]), n = clamp(h[i + 3] | 0, 1, 40), dmg = Math.min(num(h[i + 1], 0, 1e5), HIT_MAX * n, q.hp); if (!u || !u.local || u.dead || u.invuln || u.team === q.team || dmg <= 0) continue; if (Math.hypot(wrap(u.pos.x - q.u.pos.x), wrap(u.pos.z - q.u.pos.z)) > HIT_RANGE + u.r) continue; q.hp -= dmg; const k = h[i + 2], f = h[i + 4] | 0; apply(u, dmg, q.u, null, { part: k >= 10 && k < 18 ? 'w' + (k - 10) : PARTS[k], melee: !!(f & 1), blast: !!(f & 2), kb: clamp(f >> 2, 0, 200) }); }
  }
  // 受信イベントは相手の時間軸で再生し、発砲炎と機体の位置を一致させる
  _events(q) {
    const a = q.q; let i = 0; for (; i < a.length && a[i][0] <= q.rt; i++) { const late = q.rt - a[i][0] > 1500; try { this._play(q, a[i][1], late); } catch (e) { console.error('net event', e); } if (!this.playing) return; } if (i) a.splice(0, i);
  }
  _play(q, a, late) {
    const k = a[0], host = this.info.mode === 'coop' && q.id === this.info.host, mine = id => id === PID + q.id || host && id > 0 && id < PID;
    if (k === 'p') {
      if (late || !own(WMAP, a[1]) || !mine(a[8])) return; for (let i = 2; i < 12; i++) if (!fin(a[i])) return; const u = unitById(a[8]); if (!u && a[8] > PID) return; if (u && u.rig) u.rig.fire = 1;
      Combat.run({ k: 'p', w: a[1], o: [a[2] / 10, a[3] / 10, a[4] / 10], d: [a[5] / 5000, a[6] / 5000, a[7] / 5000], s: a[8], t: a[9], dm: clamp(a[10], 0, HIT_MAX), tm: a[8] > PID ? q.team : a[11] ? 1 : 0, tu: a[8] > PID && typeof a[12] === 'string' && a[12].length < 32 ? a[12] : undefined }, true);
    } else if (k === 'l') { // 斬撃は相手の機体に再現させる。敵の斬撃は、ここで自機への命中も判定される
      if (late || !mine(a[1])) return; const u = unitById(a[1]), w = u && u.weapons.find(w => w && w.d.kind === 'melee'); if (!u || u.dead) return; if (!w || !u.rig.isMech) { u.rig.slash = 1; return; } this.mute = true; try { Combat.slash(u, w, null); } finally { this.mute = false; }
    } else if (k === 'd') { if (host && fin(a[1])) this._die(a[1], a[5], !!a[6], a); }
    else if (k === 'g' && host && this.adv) this._shared(a);
    else if (k === 'o' && host && (!late || a[1] && a[1].k === 'wp')) {
      const e = a[1], ok = v => fin(v) || typeof v === 'string' && v.length < 16 || typeof v === 'boolean' || Array.isArray(v) && v.length < 9 && v.every(fin); if (!e || typeof e.k !== 'string' || e.k === 'p' || e.k === 'die' || e.s !== undefined && !mine(e.s)) return; for (const f in e) if (!ok(e[f])) return;
      const need = { sw: ['x', 'y', 'z', 'r', 'v', 'dm'], sb: ['s', 'oy', 'oz', 'y0', 'y1', 'pi', 'tl', 'du', 'len', 'w', 'dm'], mk: ['x', 'z', 'r', 'dl', 'dm'] }[e.k]; if (need && need.some(f => !fin(e[f]))) return; Combat.run({ ...e }, true);
      if (e.k === 'sb') G.hud.notice('高エネルギー反応 — 射線から離れろ', 'warn'); else if (e.k === 'mk' && e.dl > 1 && now() - this.mkT > 3000) { this.mkT = now(); G.hud.notice('着弾予告 — 赤い円から離れろ', 'warn'); }
    }
  }

  _shared(a) {
    const f = a[1], t = v => String(v ?? '').replace(/[<>&]/g, '').slice(0, 90);
    if (f === 'gain') { if (G.save) G.save.cr += Math.round(num(a[2], 0, 60000)); G.audio.sfx('coin'); } else if (f === 'cap') { if (G.save && typeof a[2] === 'string' && /^[a-z0-9]{1,6}$/.test(a[2])) { G.save.captured[a[2]] = Date.now(); markBase(a[2]); } G.game.save('auto'); }
    else if (f === 'freed') { if (G.save && a[2] === G.world.pl.id) { markFreed(a[2]); G.game.save('auto'); } }
    else if (f === 'radio') { if (['mira', 'sos', 'doc', 'cmd', 'enemy'].includes(a[2])) G.hud.radio(a[2], t(a[3])); } else if (f === 'notice') G.hud.notice(t(a[2]), ['good', 'warn', 'info'].includes(a[3]) ? a[3] : 'info'); else if (f === 'banner') G.hud.banner(t(a[2]), t(a[3]), ['mission', 'boss', 'win', 'fail'].includes(a[4]) ? a[4] : 'mission');
  }

  // ---- 他プレイヤー機 ----
  _drive(q, dt) {
    if (!q.s || !q.tr.sample(q.rt, dt)) return; let u = q.u; if (!u || u.gone) u = q.u = this._avatar(q); const s = q.s, o = q.tr.o, dead = !!(o[FLG] & F_DEAD);
    if (dead && !u.dead) { this._pose(u, q.tr, dt); u.lastHit = null; kill(u, null); u.hidden = true; } else if (!dead && u.dead) { u.dead = false; u.hidden = false; u.form = o[FRM]; u.rig.snap(u.form); q.tr.e.set(0, 0, 0); } if (dead) { u.hp = 0; u.pos.set(near(o[X], G.player.pos.x), o[Y], near(o[Z], G.player.pos.z)); return; }
    this._pose(u, q.tr, dt); u.hidden = !!(o[FLG] & F_HIDE); u.energy = s[16]; u.hp = Math.max(1, s[17]); u.armor = s[18]; u.maxHp = Math.max(1, s[19]); u.maxArmor = s[20]; this._broken(u, s[21]); if (u.wi !== s[22] && u.weapons[s[22]]) this._weapon(u, s[22]); u.lock = s[23] ? unitById(s[23]) || null : null; u.team = q.team;
  }
  _avatar(q) {
    const m = q.mech, st = stats(m), u = makeUnit({ id: PID + q.id, team: q.team, kind: 'remote', name: q.name, maxHp: st.hp, maxArmor: st.armor, rig: new MechRig({ ...rigCfg(m), form: q.s[14] }), weapons: m.weapons.map(w => w ? wstate(w) : null), st, local: false, remote: true, perk: FMAP[m.id].perk || '', wi: -1 }), w = u.weapons.find(w => w && w.d.kind === 'melee');
    u.pid_ = q.id; u.rig.addBlade(w ? w.d.col : 0xff66cc, w ? w.d.range * .45 : 7); for (let i = 0; i < PARTS.length; i++) if (q.s[21] >> i & 1) breakPart(u, PARTS[i], true); return u;
  }
  _weapon(u, i) { u.wi = i; const w = u.weapons[i], b = u.weapons.filter((x, j) => x && j !== i && x.d.cat !== 7).sort((x, y) => y.d.wt - x.d.wt)[0]; u.rig.setWeapon(w.d.cat, b ? b.d.cat : null); }
  _broken(u, bits) { if (!u.rig || !u.rig.isMech) return; for (let i = 0; i < PARTS.length; i++) { const k = PARTS[i], b = bits >> i & 1; if (b && !u.pbroken[k]) breakPart(u, k); else if (!b && u.pbroken[k]) restorePart(u, k); } }
  // 補間結果をユニットへ
  _pose(u, tr, dt) {
    const o = tr.o, P = G.player.pos, f = o[FLG], r = u.rig; u.pos.set(near(o[X], P.x), o[Y], near(o[Z], P.z)); u.vel.set(o[VX], o[VY], o[VZ]); u.yaw = o[YAW]; u.pitch = o[PIT]; u.roll = o[ROL]; u.spd = o[SPD]; u.side = o[SID]; u.yr = o[YR]; u.aim = o[AIM]; u.tyaw = o[TYW]; u.boosting = !!(f & F_BOOST); u.ground = !!(f & F_GROUND); u.thr = f & F_THR ? .15 : 0; u.invuln = !!(f & F_INV); u.hitT += dt;
    if (f & F_EVD && !(u.nf & F_EVD)) { if (o[FRM] === 0) { u.rollA = 0; u.rollS = f & F_EVR ? -1 : 1; } G.fx.flash(center(u, _c), 2.6 * u.scale, u.team ? 0xff7755 : 0x77ccff, .14, 1.8); G.audio.sfx('boost', u.pos, .7); } u.evd = f & F_EVD && u.form ? .1 : 0; if (u.rollS) { u.rollA += u.rollS * dt * TAU / .46; if (Math.abs(u.rollA) >= TAU || u.form) u.rollA = u.rollS = 0; }
    if (f & F_DOWN) u.down = Math.max(u.down, .3); u.stun = f & F_STUN ? .2 : 0; u.anchor = lerp(u.anchor, f & F_ANCH ? 1 : 0, Math.min(1, dt * 6)); u.nf = f;
    if (r.isMech && u.form !== o[FRM]) { if (tr.warp || u.cd_ > G.q.view) { r.snap(o[FRM]); u.form = o[FRM]; } else if (!r.morphing) setForm(u, o[FRM]); } if (!u.flying) u.foot = r.footH();
    if (tr.ext && u.ground && u.form !== 0) { const h = G.world.height(u.pos.x, u.pos.z) + u.foot; if (u.pos.y < h) u.pos.y = h; }
  }

  // ---- ホスト: 戦場の配信(10Hz・変化した項目だけ。3秒ごとに全量) ----
  _sendWorld(t, force) {
    this.tW = t; const full = force || t - this.tK >= KEY_MS, d = { T: int(t) }, U = [], N = [], D = []; if (full) { this.tK = t; d.f = 1; }
    for (const u of G.units) {
      if (!u.local || u === G.player || u.dead || u.gone || !u.rig) continue; let c = this.seen.get(u.id); if (!c) { c = { q: new Int32Array(NQ), u, n: 0 }; this.seen.set(u.id, c); } const isNew = c.n === 0; c.n = this.upN + 1; if (isNew || full) N.push(this._desc(u));
      const q = c.q, r = u.rig; let m = 0; for (let g = 0; g < NG; g++) { let ch = isNew || full; for (let i = GROUPS[g][0]; i < GROUPS[g][1]; i++) { const v = i === 0 ? wrap(u.pos.x) * 10 : i === 1 ? u.pos.y * 10 : i === 2 ? wrap(u.pos.z) * 10 : i === 3 ? ang(u.yaw) * 500 : i === 4 ? u.pitch * 500 : i === 5 ? u.roll * 500 : i === 6 ? u.spd * 5 : i === 7 ? u.side * 5 : i === 8 ? u.yr * 50 : i === 9 ? u.aim * 100 : i === 10 ? ang(u.tyaw) * 100 : i === 11 ? u.form : i === 12 ? flagsOf(u) | (r.slash > .6 ? F_SLASH : 0) | (u.boss && r.fire > .6 ? F_FIRE : 0) | (u.shieldBy && u.shieldBy() ? F_SHIELD : 0) : i === 13 ? Math.ceil(u.hp) : i === 14 ? u.armor : i === 15 ? brokenOf(u) : i === 16 ? (u.tgt && !u.tgt.dead ? u.tgt.id : 0) : i === 17 ? wpBits(u) : wpHp(u, i - 18), n = Math.round(v) | 0; if (q[i] !== n) { q[i] = n; ch = true; } } if (ch) m |= 1 << g; }
      if (m) { U.push(u.id, m); for (let g = 0; g < NG; g++) if (m >> g & 1) for (let i = GROUPS[g][0]; i < GROUPS[g][1]; i++) U.push(q[i]); }
    }
    for (const [id, c] of this.seen) if (c.n !== this.upN + 1) { this.seen.delete(id); D.push(id, c.u.dead ? 1 : 0); }
    if (N.length) d.n = N; if (U.length) d.u = U; if (D.length) d.x = D; const m = this._mission(full); if (m) d.m = m; if (full || U.length || D.length || m) this._send({ t: 'w', d, ...(full || N.length || D.length ? { k: 1 } : {}) });
  }
  _desc(u) {
    const o = { i: u.id, t: u.team, h: u.maxHp, a: u.maxArmor, m: Math.round(u.dmgMul * 1000) / 1000, r: u.reward || 0 }; if (u.boss) { o.b = u.boss; if (u.name !== BOSSES[u.boss].name) o.n = u.name; } else if (own(ENEMIES, u.kind)) { o.k = u.kind; if (u.elite) o.e = 1; if (u.name !== ENEMIES[u.kind].name) o.n = u.name; } else { o.v = u.rig.type; o.n = u.name; o.k = u.kind; o.o = (u.isStatic ? 1 : 0) | (u.building ? 2 : 0) | (u.outpost ? 4 : 0); o.s = [Math.round(u.r * 10) / 10, u.capTop || 0]; }
    if (o.k && u.rig.isMech) { const c = u.rig.cfg.colors, i = COLS.findIndex(p => p.every((x, j) => x === c[j])); o.c = i >= 0 ? i : c; } return o;
  }
  _mission(full) {
    const m = G.mission; if (!m || !m.objs) return null; const k = (m.marks || []).filter(a => !a.own).slice(0, 24).map(a => a.u ? [1, a.u.id, Math.round((a.y - topY(a.u)) * 10) / 10, a.label, a.type] : [0, int(wrap(a.x)), int(a.y), a.label, a.type, int(wrap(a.z))]), o = { o: m.objs.map(x => [x.text, x.done ? 1 : 0, x.hide ? 1 : 0]), k, b: m.boss ? m.boss.id : 0, s: m.state, md: m.midDone ? 1 : 0, ph: m.phase || 0, lv: this.lives }, s = JSON.stringify(o); if (!full && s === this.mPrev) return null; this.mPrev = s; o.t = Math.round(m.time * 10) / 10; if (this.adv) o.td = Math.round(G.tod * 1000) / 1000; return o;
  }

  // ---- 参加者: 戦場の再現 ----
  _onWorld(q, d) {
    if (!d || !fin(d.T)) return; q.clock(d.T); if (!this.entered) return; const t = d.T; if (Array.isArray(d.n)) for (const n of d.n) if (n && fin(n.i) && n.i > 0 && n.i < PID && !this.pup.has(n.i)) this.pup.set(n.i, { n, tr: new Track(), q: new Int32Array(NQ), u: null, end: 0, by: 0, fl: 0, ph: -1 });
    const U = d.u, touched = new Set(); if (Array.isArray(U)) for (let i = 0; i + 1 < U.length;) { const id = U[i++], m = U[i++] | 0, c = this.pup.get(id); if (c) touched.add(id); for (let g = 0; g < NG; g++) if (m >> g & 1) for (let j = GROUPS[g][0]; j < GROUPS[g][1]; j++) { const v = U[i++]; if (c && fin(v)) c.q[j] = v; } }
    for (const [id, c] of this.pup) { if (d.f && !touched.has(id) && !c.end) c.end = t; if (!c.tr.n && !touched.has(id)) continue; if (t <= c.tr.last) continue; const v = c.q, b = c.tr.b, o = c.tr.push(t); b[o + X] = v[0] / 10; b[o + Y] = v[1] / 10; b[o + Z] = v[2] / 10; b[o + YAW] = v[3] / 500; b[o + PIT] = v[4] / 500; b[o + ROL] = v[5] / 500; b[o + SPD] = v[6] / 5; b[o + SID] = v[7] / 5; b[o + YR] = v[8] / 50; b[o + AIM] = v[9] / 100; b[o + TYW] = v[10] / 100; b[o + FRM] = clamp(v[11], 0, 3); b[o + FLG] = v[12]; c.tr.commit(o, true); }
    if (Array.isArray(d.x)) for (let i = 0; i + 1 < d.x.length; i += 2) { const c = this.pup.get(d.x[i]); if (c && !c.end) { c.end = t; c.die = !!d.x[i + 1]; } } if (d.m && this.rm) { this.rm.sync(d.m); this.lives = this.rm.lives = d.m.lv | 0; }
  }
  _puppets(dt) {
    const q = this.peers.get(this.info.host); if (!q) return; let budget = 3; // 生成は1フレーム3機まで(出現時のカクつき防止)
    for (const [id, c] of this.pup) {
      if (c.end && q.rt >= c.end) { if (c.u && !c.u.gone) { if (c.die && !c.u.dead) this._die(id, 0, false); else if (!c.u.dead) removeUnit(c.u); } this.pup.delete(id); continue; }
      if (!c.tr.n) continue; let u = c.u; if (u && u.dead) continue; if (!u || u.gone) { if (budget-- <= 0) continue; u = c.u = this._puppet(c); if (!u) { this.pup.delete(id); continue; } }
      if (!c.tr.sample(q.rt, dt)) continue; this._pose(u, c.tr, dt); const v = c.q, f = c.tr.o[FLG], up = f & ~c.fl; c.fl = f; if (v[13] < u.hp - .5) { u.hitT = 0; u.rig.flash = Math.max(u.rig.flash || 0, .12); } u.hp = Math.max(1, v[13]); u.armor = v[14]; this._broken(u, v[15]); u.tgt = v[16] ? unitById(v[16]) || null : null; u.hidden = !!(f & F_HIDE); u.shieldBy = f & F_SHIELD ? SHIELD : null; if (up & F_SLASH && u.boss) u.rig.slash = 1; if (up & F_FIRE) u.rig.fire = 1; if (u.wp) this._weak(u, v); if (u.boss) this._bossFx(u, c);
    }
  }
  _weak(u, v, quiet) { for (const w of u.wp) { if (v[17] >> w.i & 1) { if (!w.broken) breakWeak(u, w, quiet); } else if (w.i < 4) w.hp = w.max * v[18 + w.i] / 100; w.open = !!(v[17] >> w.i & 256); } }
  _puppet(c) {
    const n = c.n, v = c.q, x = near(v[0] / 10, G.player.pos.x), z = near(v[2] / 10, G.player.pos.z), id = n.i, cl = unitById(id); if (cl && cl.local) { let k = 2e6; while (unitById(k)) k++; cl.id = k; } // 自端末で生成済みのidと衝突したら自分側を振り直す
    let u; if (own(BOSSES, n.b)) u = spawnBoss(n.b, x, z, { id, local: false, ...(n.n ? { name: String(n.n).slice(0, 24) } : {}) }); else if (own(ENEMIES, n.k)) { const col = Array.isArray(n.c) ? (n.c.length === 3 && n.c.every(s => /^#[0-9a-f]{6}$/i.test(s)) ? n.c : undefined) : COLS[n.c]; u = spawnEnemy(n.k, x, z, { id, local: false, lv: 1, elite: !!n.e, yaw: v[3] / 500, ...(col ? { cols: [...col] } : {}), ...(n.n ? { name: String(n.n).slice(0, 24) } : {}) }); }
    else if (typeof n.v === 'string') { let rig; try { rig = new VehRig(n.v); } catch { return null; } u = makeUnit({ id, team: n.t ? 1 : 0, kind: String(n.k), name: String(n.n).slice(0, 24), maxHp: 1, rig, local: false, isStatic: !!(n.o & 1), building: !!(n.o & 2), outpost: !!(n.o & 4) }); if (Array.isArray(n.s)) { u.r = num(n.s[0], 1, 60, 4); if (n.s[1]) u.capTop = num(n.s[1], 1, 80, 4); } } else return null;
    u.team = n.t ? 1 : 0; u.maxHp = num(n.h, 1, 1e7, 100); u.maxArmor = num(n.a, 0, 1e7); u.hp = v[13]; u.armor = v[14]; u.dmgMul = num(n.m, 0, 50, 1); u.reward = num(n.r, 0, 1e6); u.ai = null; u.puppet = true; if (u.rig.isMech) { u.form = clamp(v[11], 0, 2); u.rig.snap(u.form); for (let i = 0; i < PARTS.length; i++) if (v[15] >> i & 1) breakPart(u, PARTS[i], true); } if (u.wp) this._weak(u, v, true); c.fl = v[12]; return u;
  }
  // 敵の撃破。報酬は G.onKill に任せる(作戦終了後の一斉撤収では報酬なし)
  _die(id, by, cleanup, a) {
    const c = this.pup.get(id), u = c && c.u; if (!u || u.dead || u.gone) { if (c) this.pup.delete(id); return; } if (a && fin(a[2]) && fin(a[4])) { center(u, _c); const dx = near(a[2] / 10, G.player.pos.x) - _c.x, dz = near(a[4] / 10, G.player.pos.z) - _c.z; if (Math.hypot(dx, dz) < 60) { u.pos.x += dx; u.pos.z += dz; } }
    const src = by ? unitById(by) || null : null, f = G.onKill; u.lastHit = src; if (cleanup) G.onKill = null; try { kill(u, src); } finally { G.onKill = f; } if (src === G.player && !cleanup) { G.hud.hitMark(true); G.audio.sfx('mark', null, .8); } this.pup.delete(id);
  }
  // ボスの形態移行などホスト側だけで鳴る演出を、HPから再現
  _bossFx(u, c) {
    const h = u.hp / u.maxHp, ph = u.boss === 'omega' ? (h > .66 ? 0 : h > .33 ? 1 : 2) : h > .5 ? 0 : 1; if (u.ace && ph) G.fx.trail(u.pos, 0xff2040, 2.2, .5); if (ph === c.ph) return; const first = c.ph < 0; c.ph = ph; if (first) return; G.audio.sfx(u.ace ? 'charge' : 'roar', u.pos, 2); if (u.ace) { G.fx.flash(u.pos, 14, 0xff3050, .5, 2); G.hud.notice('レイヴン リミッター解除', 'warn'); return; }
    G.fx.explode(center(u, _c), 26); G.shake = 1; G.hud.notice(u.boss === 'omega' ? `オメガ 第${ph + 1}形態へ移行` : 'リミッター解除 — 攻撃激化', 'warn');
  }
  _clear(play) { if (play && G.mode === 'play') { for (const q of this.peers.values()) if (q.u && !q.u.gone) removeUnit(q.u); for (const c of this.pup.values()) if (c.u && !c.u.gone) removeUnit(c.u); } this._reset(); }

  // ---- クラウドセーブ(成功: true / セーブデータ。失敗: 日本語メッセージの Error) ----
  newKey() { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = crypto.getRandomValues(new Uint8Array(16)); let s = 'TW'; for (let i = 0; i < 16; i++) s += (i % 4 ? '' : '-') + A[r[i] & 31]; return s; }
  async _api(path, body) {
    const key = body.key = String(body.key || '').trim().toUpperCase(); if (!/^[A-Z0-9-]{12,40}$/.test(key)) throw new Error('セーブキーは英数字とハイフンで12文字以上です。'); const u = (this.connected && !this.p2p ? this.url : serverURL(G.settings && G.settings.server)).replace(/^ws/, 'http'), ac = new AbortController(), tm = setTimeout(() => ac.abort(), 6000); let r, o;
    try { r = await fetch(u + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal }); o = await r.json(); } catch { throw new Error(ac.signal.aborted ? 'サーバーが応答しません。' : 'サーバーに接続できません。アドレスとサーバーの起動を確認してください。'); } finally { clearTimeout(tm); } if (!r.ok || !o.ok) throw new Error(o.m || 'サーバーが処理できませんでした。'); return o;
  }
  async cloudSave(key, data) { await this._api('/api/save', { key, data }); return true; }
  async cloudLoad(key) { return (await this._api('/api/load', { key })).data; }
}

// ---------------------------------------------------------------- サーバーからのメッセージ
const R = {
  welcome(m) { this.id = m.id; }, pong(m) { const r = now() - m.c; if (r >= 0 && r < 20000) this.ping = Math.round(this.ping ? lerp(this.ping, r, .3) : r); }, err(m) { this.err = String(m.m); this._settle(false); this._changed(); }, bye(m) { this.byeMsg = String(m.m); },
  list(m) { this.rooms = Array.isArray(m.rooms) ? m.rooms : []; this._changed(); }, joined() { this.err = ''; this.chats = []; this.joinOk = true; }, gone() { },
  room(m) { this.room = m.room; for (const p of m.room.players) { const q = this.peers.get(p.id); if (q) q.name = p.name; } if (this.joinOk) { this.joinOk = false; this._settle(true); } this._changed(); },
  chat(m) { this.chats.push({ name: String(m.n), text: String(m.m), mine: m.id === this.id }); if (this.chats.length > 30) this.chats.shift(); if (this.playing && m.id !== this.id) G.hud.notice(`${m.n}: ${m.m}`, 'info'); this._changed(); },
  start(m) {
    this._clear(false); this.info = m; this.playing = true; this.score = [0, 0]; this.left = m.time; this.lives = m.players.length * 3; this.livesN = -1; for (const p of m.players) if (p.id !== this.id) this.peers.set(p.id, new Peer(p)); this._timer(); m.me = this.id; m.isHost = m.host === this.id; m.team = m.players.find(p => p.id === this.id)?.team || 0; try { G.game.netStart(m); } catch (e) { console.error(e); this.leave(); this._closed('出撃の準備に失敗しました。'); } this._changed();
  },
  // 冒険の途中で仲間が加わった
  came(m) { const p = m.p; if (!this.playing || !p || p.id === this.id || this.peers.has(p.id)) return; this.peers.set(p.id, new Peer(p)); this.tK = 0; G.audio.sfx('ok'); G.hud.notice(`${p.name} が冒険に加わりました`, 'good'); this._changed(); },
  s(m) {
    const q = this.playing && this.peers.get(m.f), d = m.d; if (!q || !Array.isArray(d) || d.length < 24) return; for (let i = 0; i < 24; i++) if (!fin(d[i])) return; q.clock(d[0]); if (d[0] <= q.tr.last) return; d[14] = clamp(d[14] | 0, 0, 2); const o0 = q.s; q.s = d; if (this.info.mode === 'coop' && !this.adv && this.isHost && d[15] & F_DEAD && !(o0 && o0[15] & F_DEAD)) this._loseLife(q.name); q.tr.hold(d[0]); const o = q.tr.push(d[0]), b = q.tr.b;
    b[o + X] = d[1] / 50; b[o + Y] = d[2] / 50; b[o + Z] = d[3] / 50; for (let k = 0; k < 3; k++) { b[o + VX + k] = d[4 + k] / 10; b[o + YAW + k] = d[7 + k] / 1000; } b[o + SPD] = d[10] / 10; b[o + SID] = d[11] / 10; b[o + YR] = d[12] / 100; b[o + AIM] = d[13] / 100; b[o + TYW] = 0; b[o + FRM] = d[14]; b[o + FLG] = d[15]; q.tr.commit(o, false); if (o0 && q.u && d[17] + d[18] < o0[17] + o0[18] - 1) { q.u.rig.flash = .16; q.u.hitT = 0; }
  },
  w(m) { const q = this.playing && this.peers.get(this.info.host); if (q && this.info.mode === 'coop') this._onWorld(q, m.d); },
  e(m) { const q = this.playing && this.peers.get(m.f), d = m.d; if (!q || !d) return; if (Array.isArray(d)) { if (!this.entered || !fin(d[0]) || d.length > 200) return; for (let i = 1; i < d.length; i++) if (Array.isArray(d[i])) q.q.push([d[0], d[i]]); if (q.q.length > 1200) q.q.splice(0, q.q.length - 1200); } else if (d.hi) this.tK = 0; else if (d.h && this.entered) this._onHit(q, d.h); },
  score(m) { this.score = m.score; this.left = m.left; const M = G.mission, k = m.kill; if (this.playing && M && M.pvp) { M.score = [...m.score]; M.left = m.left; } if (k && this.playing) { if (k.by === this.id) { G.hud.hitMark(true); G.hud.pop(`${k.name} 撃破`); } else if (k.id !== this.id) G.hud.notice(k.byName ? `${k.byName} が ${k.name} を撃破` : `${k.name} が大破`, 'info'); } this._changed(); },
  left(m) { const q = this.peers.get(m.id); if (!q) return; this.peers.delete(m.id); if (q.u && !q.u.gone) { if (!q.u.dead && G.mode === 'play') G.fx.flash(q.u.pos, 6, 0x66ddff, .4, 2); removeUnit(q.u); } if (this.playing) G.hud.notice(`${m.name} が離脱しました`, 'warn'); },
  over(m) { const p = this.playing; this.playing = false; this.score = m.score; this._timer(); if (p) { try { G.game.netOver({ win: m.win, score: m.score, why: m.d && m.d.why ? String(m.d.why).slice(0, 60) : m.why, d: m.d, mode: this.info.mode, mission: this.info.mission }); } catch (e) { console.error(e); } } this._reset(); this._changed(); },
  closed(m) { const p = this.playing; this.playing = false; this._timer(); this.err = String(m.m); this._clear(p); if (p) this._closed(this.err); this._changed(); },
};
