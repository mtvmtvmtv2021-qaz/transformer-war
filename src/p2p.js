// サーバー不要のオンライン: 部屋を作った人のブラウザが小さなゲームサーバーになり、WebRTCで直接つながる。
// 最初に相手を見つける時だけ、無料の仲介サービス(PeerJS公式の公開サーバー)を使う。やり取りの形は server/server.js と同じ。
import '../vendor/peerjs.min.js'; // window.Peer を用意する(PeerJS 1.5.4・MIT)
const PRE = 'tfwar1-', PROTO = 3;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', MAX = 4, KILLS = 10, TIME = 420, SKIP = 48 * 1024, now = () => performance.now();
const fault = (code, m) => Object.assign(new Error(m), { code });
const rnd = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
export const newCode = () => Array.from(rnd(5), b => ALPHA[b & 31]).join('');
// 「すぐに遊ぶ」で使う決まった部屋番号。先に開いた人がホストになる
export const QUICK = { coop: [1, 2, 3, 4, 5, 6].map(i => 'COOP' + i), pvp: [1, 2, 3, 4, 5, 6].map(i => 'DUEL' + i), roam: [1, 2, 3, 4, 5, 6].map(i => 'TRIP' + i) };
export const supported = () => typeof RTCPeerConnection === 'function' && typeof window.Peer === 'function';

// ---------------------------------------------------------------- 仲介サービスとの接続(相手探しだけに使う)
const NOROOM = '部屋が見つかりません。コードと、相手が部屋を開いたままかを確認してください。', BLOCK = '相手は見つかりましたが、この回線では直接つながりませんでした。別のWi-Fiやスマホのテザリングを試してください。';
const why = e => { const k = e && e.type; return k === 'unavailable-id' ? fault('taken', 'この部屋番号は使用中です。') : k === 'peer-unavailable' ? fault('none', NOROOM) : k === 'webrtc' ? fault('p2p', BLOCK) : k === 'browser-incompatible' ? fault('net', 'このブラウザは直接接続に対応していません。') : fault('net', navigator.onLine === false ? 'ネットワークに接続されていません。' : '仲介サービスに接続できません。学校などの回線では止められていることがあります。'); };
function openPeer(id) {
  return new Promise((ok, ng) => {
    const p = id ? new window.Peer(id, { debug: 0 }) : new window.Peer({ debug: 0 }), bad = e => { clearTimeout(tm); p.destroy(); ng(why(e)); }, tm = setTimeout(() => bad(), 10000);
    p.on('error', bad); p.on('open', () => { clearTimeout(tm); p.off('error', bad); ok(p); });
  });
}
// WebSocketと同じ形で使えるデータ通信路
class Link {
  constructor(c, end) { this.c = c; this.end = end; this.onmessage = this.onclose = this.onerror = this.onopen = null; this.done = false; c.on('data', s => { if (!this.done && this.onmessage && typeof s === 'string' && s.length <= 65536) this.onmessage({ data: s }); }); c.on('close', () => this._end()); c.on('error', () => this._end()); }
  get readyState() { return this.done ? 3 : this.c.open ? 1 : 0; }
  send(s, vol) { const d = this.c.dataChannel; if (this.readyState !== 1 || vol && d && d.bufferedAmount > SKIP) return; try { this.c.send(s); } catch { this._end(); } }
  _shut() { try { this.c.close(); } catch { } if (this.end) this.end(); }
  _end() { if (this.done) return; this.done = true; const f = this.onclose; this._shut(); if (f) f(); }
  close() { if (this.done) return; this.done = true; setTimeout(() => this._shut(), 250); } // 最後のメッセージが届くのを待ってから閉じる
}
// ホスト自身とハブを結ぶ内部の通信路
function pair() {
  const side = () => ({ readyState: 1, onmessage: null, onclose: null, onerror: null, onopen: null }), a = side(), b = side(); for (const [x, y] of [[a, b], [b, a]]) { x.send = s => { if (x.readyState === 1) queueMicrotask(() => { if (y.readyState === 1 && y.onmessage) y.onmessage({ data: s }); }); }; x.close = () => { if (x.readyState !== 1) return; x.readyState = y.readyState = 3; if (y.onclose) y.onclose(); }; } return [a, b];
}

// ---------------------------------------------------------------- 部屋(ホストのブラウザの中で動く)
const clean = (s, n) => [...String(typeof s === 'string' || typeof s === 'number' ? s : '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>&"'`]/gu, '').trim()].slice(0, n).join('');
const pub = p => ({ id: p.id, name: p.name, team: p.team, ready: p.ready, cfg: p.cfg });
export class Hub {
  constructor(code, mode, priv) { this.code = code; this.mode = mode; this.priv = priv; this.next = 1; this.all = new Set(); this.players = []; this.host = null; this.state = 'lobby'; this.score = [0, 0]; this.mission = 'm1'; this.diff = 'normal'; this.endAt = 0; this.onclose = null; this.tk = now(); this.hb = setInterval(() => this._sweep(), 3000); }
  add(link) { const c = { id: this.next++, link, base: 'PILOT', name: 'PILOT', team: 0, ready: false, cfg: null, cfgS: '', in: false, diedAt: -1e9, th: {}, at: now(), n: 0, nt: now() }; this.all.add(c); if (!this.host) this.host = c; link.onmessage = e => this._recv(c, e.data); link.onclose = () => { this.all.delete(c); this._leave(c); }; return c; }
  _sweep() { const t = now(); if (t - this.tk > 7000) for (const c of this.all) c.at = t; this.tk = t; for (const c of [...this.all]) if (c !== this.host && t - c.at > 12000) { const f = c.link.onclose; c.link.close(); if (f) f(); } } // 自分がスリープしていた間は切断と見なさない
  _send(c, o) { c.link.send(JSON.stringify(o)); }
  _cast(o, except, vol) { const s = JSON.stringify(o); for (const p of this.players) if (p !== except) p.link.send(s, vol); }
  _err(c, m) { this._send(c, { t: 'err', m }); }
  _sync() { this._cast({ t: 'room', room: { code: this.code, mode: this.mode, priv: this.priv, host: this.host.id, state: this.state, mission: this.mission, diff: this.diff, max: MAX, players: this.players.map(pub) } }); }
  _team(t) { return this.players.reduce((n, p) => n + (p.team === t), 0); }
  _thr(c, k, n, ms) { const q = (c.th[k] ||= []), t = now(); while (q.length && t - q[0] > ms) q.shift(); if (q.length >= n) return true; q.push(t); return false; }
  _join(c) { if (c.in) return this._sync(); if (this.players.length >= MAX) return this._err(c, 'この部屋は満員です(最大4人)。'); const late = this.state === 'play' && this._adv(); if (this.state !== 'lobby' && !late) return this._err(c, 'この部屋はすでに出撃中です。'); const used = new Set(this.players.map(p => p.name)); let nm = c.base; for (let i = 2; used.has(nm); i++) nm = [...c.base].slice(0, 9).join('') + `(${i})`; c.name = nm; c.ready = false; c.team = this.mode === 'pvp' && this._team(0) > this._team(1) ? 1 : 0; c.in = true; this.players.push(c); this._send(c, { t: 'joined', code: this.code }); this._sync(); if (late) { c.ready = true; this._cast({ t: 'came', p: pub(c) }, c); this._send(c, this._go(true)); } }
  _adv() { return this.mode === 'coop' && ROAM.test(this.mission); } // 一緒に冒険: 途中参加できる
  _go(late) { return { t: 'start', mode: this.mode, mission: this.mission, diff: this.diff, seed: new Uint32Array(rnd(4).buffer)[0] % 1e9, host: this.host.id, players: this.players.map(pub), goal: this.goal, time: TIME, late: !!late }; }
  _leave(c) { if (!c.in) return; c.in = false; this.players = this.players.filter(p => p !== c); this._send(c, { t: 'gone' }); if (c === this.host) return this.shutdown('ホストが部屋を閉じました。'); this._cast({ t: 'left', id: c.id, name: c.name }); if (this.mode === 'pvp' && this.state === 'play' && !(this._team(0) && this._team(1))) return this._finish(this._team(0) ? 0 : 1, '相手チームが全員退出しました。'); this._sync(); }
  _finish(win, why, d) { if (this.state !== 'play') return; clearInterval(this.timer); this.state = 'lobby'; for (const p of this.players) p.ready = false; this._cast({ t: 'over', win, score: this.score, why, d }); this._sync(); }
  _left() { return Math.max(0, Math.ceil((this.endAt - now()) / 1000)); }
  shutdown(m) { if (this.off) return; this.off = true; clearInterval(this.hb); clearInterval(this.timer); const s = JSON.stringify({ t: 'bye', m }); for (const c of this.all) { c.link.onclose = c.link.onmessage = null; if (c !== this.host) { c.link.send(s); c.link.close(); } } this.all.clear(); this.players = []; if (this.onclose) this.onclose(); }
  _recv(c, s) { const t = now(); c.at = t; if (t - c.nt > 1000) { c.nt = t; c.n = 0; } if (++c.n > 300) return; let m; try { m = JSON.parse(s); } catch { return; } if (m && typeof m === 'object' && typeof m.t === 'string' && Object.hasOwn(H, m.t)) try { H[m.t].call(this, c, m); } catch (e) { console.error('hub:' + m.t, e); } }
}
const ROAM = /^roam(_[a-z]{1,7})?$/;
const H = {
  // 冒険中の惑星移動: 全員に新しい行き先での開始を配り直す
  travel(c, m) { if (c !== this.host || this.state !== 'play' || !this._adv() || !ROAM.test(String(m.mission)) || this._thr(c, 'travel', 3, 10000)) return; this.mission = String(m.mission); this._sync(); this._cast(this._go()); },
  hello(c, m) { if (m.v !== undefined && m.v !== PROTO) return this._err(c, 'ゲームのバージョンが違います。2人ともページを再読み込みしてください。'); c.base = clean(m.name, 12) || 'PILOT'; if (!c.in) c.name = c.base; this._send(c, { t: 'welcome', id: c.id, v: PROTO }); },
  list(c) { this._send(c, { t: 'list', rooms: [] }); }, create(c) { if (c === this.host) this._join(c); }, join(c) { this._join(c); }, leave(c) { this._leave(c); },
  ready(c, m) { if (c.in && this.state === 'lobby' && c.ready !== !!m.v) { c.ready = !!m.v; this._sync(); } },
  team(c, m) { if (!c.in || this.mode !== 'pvp' || this.state !== 'lobby') return; const v = m.v ? 1 : 0; if (v === c.team) return; if (this._team(v) >= 2) return this._err(c, 'そのチームは満員です(2対2)。'); c.team = v; c.ready = false; this._sync(); },
  cfg(c, m) { const k = m.cfg; if (!k || typeof k !== 'object' || Array.isArray(k)) return; const s = JSON.stringify(k); if (s.length > 4000 || s === c.cfgS) return; c.cfg = k; c.cfgS = s; if (c.in) this._sync(); },
  set(c, m) { if (c !== this.host || this.state !== 'lobby') return; if (typeof m.mission === 'string' && /^[a-z0-9_]{1,12}$/i.test(m.mission)) this.mission = m.mission; if (['easy', 'normal', 'hard'].includes(m.diff)) this.diff = m.diff; this._sync(); },
  start(c) {
    if (!c.in || this.state !== 'lobby') return; if (c !== this.host) return this._err(c, '出撃できるのはホストだけです。'); if (!this._adv() && this.players.some(p => p !== c && !p.ready)) return this._err(c, '全員の準備完了を待っています。'); if (this.mode === 'pvp' && !(this._team(0) && this._team(1))) return this._err(c, '両チームに1人以上必要です。');
    this.state = 'play'; this.score = [0, 0]; for (const p of this.players) p.diedAt = -1e9; this._sync(); const goal = globalThis.TW_KILLS || KILLS; this.goal = goal; this._cast(this._go());
    if (this.mode === 'pvp') { this.endAt = now() + TIME * 1000; let last = 0; clearInterval(this.timer); this.timer = setInterval(() => { const l = this._left(), [a, b] = this.score; if (l <= 0) return this._finish(a === b ? -1 : a > b ? 0 : 1, '制限時間終了'); if (l % 5 === 0 && l !== last) { last = l; this._cast({ t: 'score', score: this.score, left: l }); } }, 500); }
  },
  s(c, m) { if (c.in && this.state === 'play') this._cast({ t: 's', f: c.id, d: m.d }, c, true); },
  w(c, m) { if (c === this.host && this.state === 'play' && this.mode === 'coop') this._cast({ t: 'w', d: m.d }, c, !m.k); },
  e(c, m) { if (!c.in || this.state !== 'play') return; const o = { t: 'e', f: c.id, d: m.d }; if (m.to === undefined) return this._cast(o, c); const p = m.to === 'host' ? this.host : this.players.find(p => p.id === m.to); if (p && p !== c) this._send(p, o); },
  died(c, m) { const t = now(); if (!c.in || this.mode !== 'pvp' || this.state !== 'play' || t - c.diedAt < 2000) return; c.diedAt = t; const k = this.players.find(p => p.id === m.by && p.team !== c.team), v = c.team ? 0 : 1; this.score[v]++; this._cast({ t: 'score', score: this.score, left: this._left(), kill: { by: k ? k.id : 0, byName: k ? k.name : '', id: c.id, name: c.name } }); if (this.score[v] >= this.goal) this._finish(v, `${this.goal}機撃破達成`); },
  end(c, m) { if (c !== this.host || this.mode !== 'coop') return; const d = m.d && JSON.stringify(m.d).length < 2000 ? m.d : undefined; this._finish(m.win ? 0 : 1, m.win ? '作戦成功' : '作戦失敗', d); },
  chat(c, m) { const s = clean(m.m, 60); if (c.in && s && !this._thr(c, 'chat', 6, 6000)) this._cast({ t: 'chat', id: c.id, n: c.name, m: s }); },
  ping(c, m) { this._send(c, { t: 'pong', c: Number.isFinite(m.c) ? m.c : 0 }); },
};

// ---------------------------------------------------------------- 部屋を開く / 部屋に入る
// ホスト: 部屋番号を名乗って待つ。戻り値は自分用の通信路
export async function openRoom(code, mode, priv) {
  const peer = await openPeer(PRE + code), hub = new Hub(code, mode, priv), [mine, theirs] = pair(); hub.add(theirs); const bye = () => hub.shutdown('ホストが部屋を閉じました。'); theirs.onclose = bye; addEventListener('pagehide', bye); hub.onclose = () => { removeEventListener('pagehide', bye); setTimeout(() => peer.destroy(), 350); };
  peer.on('error', () => { }); peer.on('disconnected', () => setTimeout(() => { if (!hub.off && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch { } }, 2500)); // 仲介が切れても部屋は続く。新しい参加者のためにつなぎ直す
  const seen = new Set(); peer.on('connection', c => { c.on('open', () => { if (seen.has(c.peer)) return; if (hub.off || hub.all.size > 12) return c.close(); seen.add(c.peer); hub.add(new Link(c)); }); }); mine.hub = hub; return mine; // 同じ相手の開通通知が2度届いても、二重に参加させない
}
// 参加者: 部屋番号の相手へ直接つなぐ
export async function enterRoom(code, ms = 15000) {
  const peer = await openPeer(); return new Promise((ok, ng) => {
    let end = false; const fail = e => { if (end) return; end = true; clearTimeout(tm); peer.destroy(); ng(e); }, c = peer.connect(PRE + code, { reliable: true, serialization: 'raw' }), pc = () => c.peerConnection, tm = setTimeout(() => fail(pc() && pc().remoteDescription ? fault('p2p', BLOCK) : fault('none', NOROOM)), ms);
    peer.on('error', e => fail(why(e))); c.on('error', () => fail(fault('p2p', BLOCK))); c.on('close', () => fail(fault('p2p', BLOCK)));
    c.on('open', () => { if (end) return; end = true; clearTimeout(tm); peer.disconnect(); ok(new Link(c, () => peer.destroy())); }); // つながったら仲介は不要
  });
}
