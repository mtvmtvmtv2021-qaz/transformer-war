// TRANSFORMER WAR オンラインサーバー(追加パッケージ不要・Node.js 18以上)
//  ・ゲーム本体(index.html)の配信
//  ・WebSocketによるルーム管理 / 状態中継 / 対戦スコア集計
//  ・サーバー側セーブ
// 起動: node server/server.js [--open]   環境変数: PORT, SAVE_DIR, PVP_KILLS, PVP_TIME
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

if (+process.versions.node.split('.')[0] < 18) { console.error(`Node.js 18 以上が必要です(現在 ${process.version})。 https://nodejs.org/ja からLTS版を入れてください。`); process.exit(1); }

const DIR = path.dirname(fileURLToPath(import.meta.url)), PAGE = path.join(DIR, '..', 'index.html'), SAVES = process.env.SAVE_DIR || path.join(DIR, 'saves');
const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(+v) ? +v : d);
const PORT_SET = process.env.PORT !== undefined && process.env.PORT !== '', OPEN = process.argv.includes('--open');
let port = num(process.env.PORT, 8080);
const PROTO = 4, MAX_PLAYERS = 4, MAX_TEAM = 2, MAX_CLIENTS = 400, MAX_ROOMS = 200;
const MAX_MSG = 64 * 1024, MAX_FRAGS = 256, MAX_SAVE = 512 * 1024, MAX_SAVE_FILES = 5000;
const PVP_KILLS = num(process.env.PVP_KILLS, 10), PVP_TIME = num(process.env.PVP_TIME, 420), DEATH_GAP = 2000;
// 1接続あたりの流量上限。通常プレイは毎秒60通・15KB程度なので十分な余裕がある
const RATE_MSG = 150, BURST_MSG = 400, RATE_BYTES = 128 * 1024, BURST_BYTES = 512 * 1024, ABUSE_LIMIT = 3000;
// 送信が詰まった相手への扱い: 位置情報は捨てる(次が来るため) → それでも詰まるなら切断
const SLOW_SKIP = 48 * 1024, SLOW_KILL = 1024 * 1024;
const HEARTBEAT = num(process.env.HEARTBEAT, 10000);
const now = () => performance.now();

// ---------------------------------------------------------------- WebSocket (RFC 6455)
class WS {
  constructor(sock) {
    this.s = sock; this.buf = Buffer.alloc(0); this.parts = null; this.size = 0; this.text = true; this.open = true; this.alive = true;
    sock.setNoDelay(true); sock.setTimeout(0);
    sock.on('data', d => this.feed(d));
    // httpサーバー由来のソケットは半開を許すため、FINだけ送って消えた相手も明示的に片付ける
    sock.on('end', () => this.end()); sock.on('close', () => this.end()); sock.on('error', () => this.end());
  }
  end() { if (!this.open) return; this.open = false; this.buf = Buffer.alloc(0); this.parts = null; this.s.destroy(); this.onclose?.(); }
  feed(d) {
    if (!this.open) return; this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    while (this.open && this.buf.length >= 2) {
      const b = this.buf, fin = b[0] & 128, op = b[0] & 15; let len = b[1] & 127, o = 2;
      if (b[0] & 0x70 || !(b[1] & 128)) return this.close(1002, 'protocol');         // 拡張ビット / マスクなし
      if (op >= 8 && (!fin || len > 125)) return this.close(1002, 'control frame');
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); o = 4; }
      else if (len === 127) { if (b.length < 10) return; const n = b.readBigUInt64BE(2); if (n > BigInt(MAX_MSG)) return this.close(1009, 'too big'); len = Number(n); o = 10; }
      if (len > MAX_MSG || (op < 8 && this.size + len > MAX_MSG)) return this.close(1009, 'too big');
      if (b.length < o + 4 + len) return;
      const k = b.subarray(o, o + 4), p = Buffer.allocUnsafe(len); o += 4; for (let i = 0; i < len; i++) p[i] = b[o + i] ^ k[i & 3];
      this.buf = b.subarray(o + len); this.alive = true;
      if (op === 8) return this.close(1000); if (op === 9) { this.frame(10, p); continue; } if (op === 10) continue;
      if (op > 2) return this.close(1002, 'opcode');
      if ((op === 0) !== !!this.parts) return this.close(1002, 'fragment order');
      if (op) { this.parts = []; this.text = op === 1; }
      this.parts.push(p); this.size += len; if (this.parts.length > MAX_FRAGS) return this.close(1008, 'too many fragments');
      if (!fin) continue;
      const m = this.parts.length > 1 ? Buffer.concat(this.parts) : this.parts[0]; this.parts = null; this.size = 0;
      if (!this.text) return this.close(1003, 'text only');
      let s; try { s = UTF8.decode(m); } catch { return this.close(1007, 'utf-8'); }
      this.onmessage?.(s, m.length);
    }
  }
  frame(op, p) {
    if (!this.open) return; const n = p.length, h = Buffer.allocUnsafe(n < 126 ? 2 : n < 65536 ? 4 : 10); h[0] = 128 | op;
    if (n < 126) h[1] = n; else if (n < 65536) { h[1] = 126; h.writeUInt16BE(n, 2); } else { h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
    this.s.write(Buffer.concat([h, p]));
  }
  // volatile=true: 次の更新で上書きされる情報。詰まっている相手には送らない
  send(buf, volatile) {
    if (!this.open) return; const q = this.s.writableLength; if (volatile && q > SLOW_SKIP) { this.skipped = (this.skipped || 0) + 1; return; }
    if (q > SLOW_KILL) { this.end(); return; } this.frame(1, buf);
  }
  close(code = 1000, why = '') {
    if (!this.open) return; const p = Buffer.alloc(2 + Buffer.byteLength(why)); p.writeUInt16BE(code); p.write(why, 2); this.frame(8, p);
    this.open = false; this.buf = Buffer.alloc(0); this.parts = null; this.s.end(); const s = this.s; setTimeout(() => s.destroy(), 1000).unref(); this.onclose?.();
  }
}
const UTF8 = new TextDecoder('utf-8', { fatal: true });

// ---------------------------------------------------------------- ルーム
const clients = new Map(), rooms = new Map(); let nextId = 1;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 読み間違えやすい I O 0 1 を除いた32文字
const clean = (s, n) => [...String(typeof s === 'string' || typeof s === 'number' ? s : '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>&"'`]/gu, '').trim()].slice(0, n).join('');
const pack = o => Buffer.from(JSON.stringify(o));
const send = (c, o) => c.ws.send(pack(o));
const cast = (r, o, except, vol) => { const b = pack(o); for (const p of r.players) if (p !== except) p.ws.send(b, vol); };
const pub = p => ({ id: p.id, name: p.name, team: p.team, ready: p.ready, cfg: p.cfg });
const sync = r => cast(r, { t: 'room', room: { code: r.code, mode: r.mode, priv: r.priv, host: r.host.id, state: r.state, mission: r.mission, diff: r.diff, max: MAX_PLAYERS, players: r.players.map(pub) } });
const err = (c, m) => send(c, { t: 'err', m });
const teamN = (r, t) => r.players.reduce((n, p) => n + (p.team === t), 0);
const timeLeft = r => Math.max(0, Math.ceil((r.endAt - now()) / 1000));
function newCode() { let c; do c = Array.from(crypto.randomBytes(5), b => ALPHA[b & 31]).join(''); while (rooms.has(c)); return c; }
// 同じ部屋の同名は「REX(2)」のように区別する
function uniqueName(r, base) { const used = new Set(r.players.map(p => p.name)); if (!used.has(base)) return base; for (let i = 2; ; i++) { const n = [...base].slice(0, 9).join('') + `(${i})`; if (!used.has(n)) return n; } }
function join(c, r) {
  if (c.room) leave(c); c.ready = false; c.name = uniqueName(r, c.base); c.team = r.mode === 'pvp' && teamN(r, 0) > teamN(r, 1) ? 1 : 0; c.room = r; r.players.push(c);
  send(c, { t: 'joined', code: r.code }); sync(r);
}
const ROAM = /^roam(_[a-z]{1,7})?$/;
const adv = r => r.mode === 'coop' && ROAM.test(r.mission); // 一緒に冒険: 途中参加できる
const startMsg = (r, late) => ({ t: 'start', mode: r.mode, mission: r.mission, diff: r.diff, seed: crypto.randomInt(1e9), host: r.host.id, players: r.players.map(pub), goal: PVP_KILLS, time: PVP_TIME, late: !!late });
function leave(c) {
  const r = c.room; if (!r) return; c.room = null; r.players = r.players.filter(p => p !== c); send(c, { t: 'gone' });
  if (!r.players.length) { clearInterval(r.timer); rooms.delete(r.code); return; }
  cast(r, { t: 'left', id: c.id, name: c.name });
  if (r.host === c) {
    r.host = r.players[0];
    if (r.mode === 'coop' && r.state === 'play') { toLobby(r); cast(r, { t: 'closed', m: 'ホストが切断したため、作戦は中断されました。' }); }
  }
  if (r.mode === 'pvp' && r.state === 'play' && !(teamN(r, 0) && teamN(r, 1))) return finish(r, teamN(r, 0) ? 0 : 1, '相手チームが全員退出しました。');
  sync(r);
}
function toLobby(r) { clearInterval(r.timer); r.state = 'lobby'; for (const p of r.players) p.ready = false; }
function finish(r, win, why, d) { if (r.state !== 'play') return; toLobby(r); cast(r, { t: 'over', win, score: r.score, why, d }); sync(r); }
const leader = r => (r.score[0] === r.score[1] ? -1 : r.score[0] > r.score[1] ? 0 : 1);
const throttle = (c, k, n, ms) => { const q = (c.th[k] ||= []), t = now(); while (q.length && t - q[0] > ms) q.shift(); if (q.length >= n) return true; q.push(t); return false; };

// 受信メッセージの処理。送信者IDは必ずサーバーが付与する
const H = {
  // 冒険中の惑星移動: 全員に新しい行き先での開始を配り直す
  travel(c, m) { const r = c.room; if (!r || r.host !== c || r.state !== 'play' || !adv(r) || !ROAM.test(String(m.mission)) || throttle(c, 'travel', 3, 10000)) return; r.mission = String(m.mission); sync(r); cast(r, startMsg(r)); },
  hello(c, m) { if (m.v !== undefined && m.v !== PROTO) return err(c, 'ゲームとサーバーのバージョンが違います。ページを再読み込みしてください。'); c.base = clean(m.name, 12) || 'PILOT'; if (!c.room) c.name = c.base; send(c, { t: 'welcome', id: c.id, v: PROTO }); },
  list(c) { const a = []; for (const r of rooms.values()) if (!r.priv && (r.state === 'lobby' || adv(r)) && r.players.length < MAX_PLAYERS && a.push({ code: r.code, mode: r.mode, n: r.players.length, max: MAX_PLAYERS, host: r.host.name, mission: r.mission, diff: r.diff }) >= 30) break; send(c, { t: 'list', rooms: a }); },
  create(c, m) {
    if (throttle(c, 'create', 8, 20000)) return err(c, '操作が早すぎます。少し待ってからやり直してください。'); if (rooms.size >= MAX_ROOMS && !(c.room && c.room.players.length === 1)) return err(c, 'サーバーが満員です。');
    if (c.room) leave(c); const r = { code: newCode(), mode: m.mode === 'pvp' ? 'pvp' : 'coop', priv: !!m.priv, host: c, state: 'lobby', players: [], score: [0, 0], mission: 'm1', diff: 'normal', timer: 0, endAt: 0 }; rooms.set(r.code, r); join(c, r);
  },
  join(c, m) {
    const code = clean(m.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, ''), r = rooms.get(code); if (c.room && c.room === r) return sync(r);
    if (!r) { if (throttle(c, 'miss', 10, 30000)) return err(c, '試行回数が多すぎます。30秒ほど待ってください。'); return err(c, '招待コードの部屋が見つかりません。'); }
    if (r.players.length >= MAX_PLAYERS) return err(c, 'この部屋は満員です(最大4人)。'); const late = r.state === 'play' && adv(r); if (r.state !== 'lobby' && !late) return err(c, 'この部屋はすでに出撃中です。'); join(c, r); if (late) { c.ready = true; cast(r, { t: 'came', p: pub(c) }, c); send(c, startMsg(r, true)); }
  },
  leave,
  ready(c, m) { const r = c.room; if (r && r.state === 'lobby' && c.ready !== !!m.v) { c.ready = !!m.v; sync(r); } },
  team(c, m) { const r = c.room; if (!r || r.mode !== 'pvp' || r.state !== 'lobby') return; const v = m.v ? 1 : 0; if (v === c.team) return; if (teamN(r, v) >= MAX_TEAM) return err(c, 'そのチームは満員です(2対2)。'); c.team = v; c.ready = false; sync(r); },
  cfg(c, m) { const k = m.cfg; if (!k || typeof k !== 'object' || Array.isArray(k)) return; const s = JSON.stringify(k); if (s.length > 4000 || s === c.cfgS) return; c.cfg = k; c.cfgS = s; if (c.room) sync(c.room); },
  set(c, m) { const r = c.room; if (!r || r.host !== c || r.state !== 'lobby') return; if (typeof m.mission === 'string' && /^[a-z0-9_]{1,12}$/i.test(m.mission)) r.mission = m.mission; if (['easy', 'normal', 'hard'].includes(m.diff)) r.diff = m.diff; sync(r); },
  start(c) {
    const r = c.room; if (!r || r.state !== 'lobby') return; if (r.host !== c) return err(c, '出撃できるのはホストだけです。'); if (!adv(r) && r.players.some(p => p !== c && !p.ready)) return err(c, '全員の準備完了を待っています。');
    if (r.mode === 'pvp' && !(teamN(r, 0) && teamN(r, 1))) return err(c, '両チームに1人以上必要です。');
    r.state = 'play'; r.score = [0, 0]; for (const p of r.players) p.diedAt = -1e9; sync(r);
    cast(r, startMsg(r));
    if (r.mode === 'pvp') { r.endAt = now() + PVP_TIME * 1000; let last = 0; r.timer = setInterval(() => { const l = timeLeft(r); if (l <= 0) return finish(r, leader(r), '制限時間終了'); if (l % 5 === 0 && l !== last) { last = l; cast(r, { t: 'score', score: r.score, left: l }); } }, 500); }
  },
  // 状態(s:各自の機体 / w:ホストの戦場)とイベント(e)の中継。中身(d)には関知しない
  s(c, m) { const r = c.room; if (r && r.state === 'play') cast(r, { t: 's', f: c.id, d: m.d }, c, true); },
  w(c, m) { const r = c.room; if (r && r.state === 'play' && r.host === c && r.mode === 'coop') cast(r, { t: 'w', d: m.d }, c, !m.k); },
  e(c, m) {
    const r = c.room; if (!r || r.state !== 'play') return; const o = { t: 'e', f: c.id, d: m.d };
    if (m.to === undefined) return cast(r, o, c); const p = m.to === 'host' ? r.host : r.players.find(p => p.id === m.to); if (p && p !== c) send(p, o);
  },
  // 対戦の撃破: 被撃破側の申告をサーバーが集計(2秒に1回まで)
  died(c, m) {
    const r = c.room, t = now(); if (!r || r.mode !== 'pvp' || r.state !== 'play' || t - c.diedAt < DEATH_GAP) return; c.diedAt = t;
    const k = r.players.find(p => p.id === m.by && p.team !== c.team), v = c.team ? 0 : 1; r.score[v]++;
    cast(r, { t: 'score', score: r.score, left: timeLeft(r), kill: { by: k ? k.id : 0, byName: k ? k.name : '', id: c.id, name: c.name } }); if (r.score[v] >= PVP_KILLS) finish(r, v, `${PVP_KILLS}機撃破達成`);
  },
  end(c, m) { const r = c.room; if (!r || r.mode !== 'coop' || r.host !== c) return; const d = m.d && JSON.stringify(m.d).length < 2000 ? m.d : undefined; finish(r, m.win ? 0 : 1, m.win ? '作戦成功' : '作戦失敗', d); },
  chat(c, m) { const s = clean(m.m, 60); if (c.room && s && !throttle(c, 'chat', 6, 6000)) cast(c.room, { t: 'chat', id: c.id, n: c.name, m: s }); },
  ping(c, m) { send(c, { t: 'pong', c: Number.isFinite(m.c) ? m.c : 0 }); },
};
function onMessage(c, s, bytes) {
  const t = now(), dt = (t - c.tb) / 1000; c.tb = t; c.tm = Math.min(BURST_MSG, c.tm + dt * RATE_MSG); c.ty = Math.min(BURST_BYTES, c.ty + dt * RATE_BYTES);
  if (c.tm < 1 || c.ty < bytes) { if (++c.over > ABUSE_LIMIT) c.ws.close(1008, 'rate limit'); return; } c.tm--; c.ty -= bytes; if (c.over > 0) c.over -= .25;
  let m; try { m = JSON.parse(s); } catch { return; } if (!m || typeof m !== 'object' || typeof m.t !== 'string' || !Object.hasOwn(H, m.t)) return;
  try { H[m.t](c, m); } catch (e) { console.error(`[${m.t}] ${e.stack || e}`); }
}

// ---------------------------------------------------------------- HTTP(ゲーム配信とセーブAPI)
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600', 'X-Content-Type-Options': 'nosniff' };
const json = (res, st, o, h) => { res.writeHead(st, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS, ...h }); res.end(JSON.stringify(o)); };
const fail = (st, m) => Object.assign(new Error(m), { st });
async function body(req) {
  if (+req.headers['content-length'] > MAX_SAVE) throw fail(413, 'セーブデータが大きすぎます');
  const a = []; let n = 0; for await (const d of req) { n += d.length; if (n > MAX_SAVE) throw fail(413, 'セーブデータが大きすぎます'); a.push(d); }
  let o; try { o = JSON.parse(UTF8.decode(Buffer.concat(a))); } catch { throw fail(400, 'データの形式が正しくありません'); } if (!o || typeof o !== 'object') throw fail(400, 'データの形式が正しくありません'); return o;
}
const saveFile = k => path.join(SAVES, crypto.createHash('sha256').update(k).digest('hex') + '.json'), fsp = fs.promises;
const isSave = d => !!d && typeof d === 'object' && !Array.isArray(d) && Number.isInteger(d.v) && !!d.mechs && typeof d.mechs === 'object' && typeof d.cur === 'string' && Object.hasOwn(d.mechs, d.cur) && Array.isArray(d.weapons) && Array.isArray(d.done) && Number.isFinite(d.cr);
let saveCount = -1;
// 一時ファイルへ書いて同期→前回分を控えに回す→差し替え。どの瞬間に電源が落ちても読める版が残る
async function writeSave(k, data) {
  const f = saveFile(k); await fsp.mkdir(SAVES, { recursive: true }); if (saveCount < 0) saveCount = (await fsp.readdir(SAVES)).filter(n => n.endsWith('.json')).length;
  const exists = fs.existsSync(f); if (!exists && saveCount >= MAX_SAVE_FILES) throw fail(507, 'サーバーのセーブ領域が一杯です'); if (!exists) saveCount++;
  const tmp = `${f}.${crypto.randomBytes(6).toString('hex')}.tmp`, at = Date.now();
  try { const h = await fsp.open(tmp, 'w'); try { await h.writeFile(JSON.stringify({ at, data })); await h.sync(); } finally { await h.close(); } if (exists) await fsp.copyFile(f, f + '.bak').catch(() => { }); await fsp.rename(tmp, f); } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
  return at;
}
async function readSave(k) { const f = saveFile(k); for (const p of [f, f + '.bak']) { try { const o = JSON.parse(await fsp.readFile(p, 'utf8')); if (isSave(o.data)) return o; } catch { } } return null; }
const hits = new Map(); // IPごとのAPI回数(1分)
const apiLimited = ip => { const n = (hits.get(ip) || 0) + 1; hits.set(ip, n); return n > 240; };
setInterval(() => hits.clear(), 60000).unref();
// index.html は約1.5MB。gzipを一度だけ作って使い回す(Wi-Fi越しのChromebookで効く)
let page = null; const gzip = promisify(zlib.gzip);
async function getPage() { const st = await fsp.stat(PAGE), tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`; if (!page || page.tag !== tag) { const raw = await fsp.readFile(PAGE); page = { tag, raw, gz: await gzip(raw, { level: 6 }) }; } return page; }
const server = http.createServer(async (req, res) => {
  res.on('error', () => { });
  try {
    const u = req.url.split('?')[0], get = req.method === 'GET' || req.method === 'HEAD';
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    if (u === '/api/status') return json(res, 200, { ok: true, game: 'TRANSFORMER WAR', v: PROTO, rooms: rooms.size, players: clients.size });
    if (u === '/api/save' || u === '/api/load') {
      if (req.method !== 'POST') return json(res, 405, { ok: false, m: 'POSTで呼び出してください' }); if (apiLimited(req.socket.remoteAddress)) return json(res, 429, { ok: false, m: '操作が多すぎます。1分ほど待ってください' });
      const b = await body(req), k = b.key; if (typeof k !== 'string' || !/^[A-Z0-9-]{12,40}$/.test(k)) throw fail(400, 'セーブキーが正しくありません(英数字12文字以上)');
      if (u === '/api/save') { if (!isSave(b.data)) throw fail(400, 'セーブデータの内容が正しくありません'); return json(res, 200, { ok: true, at: await writeSave(k, b.data) }); }
      const o = await readSave(k); if (!o) throw fail(404, 'このキーのセーブはありません'); return json(res, 200, { ok: true, at: o.at, data: o.data });
    }
    if (get && (u === '/' || u === '/index.html')) {
      let p; try { p = await getPage(); } catch { res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('index.html が見つかりません。フォルダ構成を変えずに起動してください。'); }
      const h = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ETag: p.tag, Vary: 'Accept-Encoding' }; if (req.headers['if-none-match'] === p.tag) { res.writeHead(304, h); return res.end(); }
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || ''), d = gz ? p.gz : p.raw; if (gz) h['Content-Encoding'] = 'gzip'; h['Content-Length'] = d.length; res.writeHead(200, h); return res.end(req.method === 'HEAD' ? undefined : d);
    }
    if (u === '/favicon.ico') { res.writeHead(204); return res.end(); }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found');
  } catch (e) { if (!e.st) console.error('HTTP:', e.message); if (!res.headersSent && !res.destroyed) json(res, e.st || 500, { ok: false, m: e.st ? e.message : 'サーバー内部で問題が発生しました' }, { Connection: 'close' }); }
});
server.headersTimeout = 10000; server.requestTimeout = 20000;
server.on('clientError', (e, s) => { if (s.writable) s.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); else s.destroy(); });
server.on('upgrade', (req, sock, head) => {
  sock.on('error', () => { }); const no = st => sock.end(`HTTP/1.1 ${st}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), k = req.headers['sec-websocket-key'];
  if (stopping) return no('503 Service Unavailable'); if (!k || (req.headers.upgrade || '').toLowerCase() !== 'websocket') return no('400 Bad Request'); if (req.headers['sec-websocket-version'] !== '13') return no('426 Upgrade Required\r\nSec-WebSocket-Version: 13'); if (clients.size >= MAX_CLIENTS) return no('503 Service Unavailable');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(k + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  const ws = new WS(sock), c = { id: nextId++, ws, base: 'PILOT', name: 'PILOT', room: null, team: 0, ready: false, cfg: null, cfgS: '', diedAt: -1e9, th: {}, tb: now(), tm: BURST_MSG, ty: BURST_BYTES, over: 0 }; clients.set(c.id, c);
  ws.onmessage = (s, n) => onMessage(c, s, n); ws.onclose = () => { clients.delete(c.id); leave(c); };
  if (head && head.length) ws.feed(head); // ハンドシェイクと同じパケットで届いた分
});
// 応答の無い接続(蓋を閉じたChromebookなど)を最長で2周期以内に片付ける
setInterval(() => { for (const c of [...clients.values()]) { if (!c.ws.alive) { c.ws.end(); continue; } c.ws.alive = false; c.ws.frame(9, Buffer.alloc(0)); } }, HEARTBEAT).unref();

// ---------------------------------------------------------------- 起動と終了
let stopping = false;
function stop() {
  if (stopping) process.exit(0); stopping = true; console.log('\n  サーバーを終了します…'); const b = pack({ t: 'bye', m: 'サーバーが終了しました。' });
  for (const r of rooms.values()) clearInterval(r.timer); rooms.clear(); for (const c of [...clients.values()]) { c.room = null; c.ws.send(b); c.ws.close(1001, 'shutdown'); }
  server.close(() => process.exit(0)); server.closeIdleConnections?.(); setTimeout(() => process.exit(0), 1200).unref();
}
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, stop);
process.on('uncaughtException', e => console.error('内部エラー(継続します):', e.stack || e)); process.on('unhandledRejection', e => console.error('内部エラー(継続します):', e));
function openBrowser(url) { const [cmd, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]]; try { const p = spawn(cmd, a, { stdio: 'ignore', detached: true }); p.on('error', () => { }); p.unref(); } catch { } }
server.on('error', async e => {
  if (server.listening) return console.error(e.message); if (e.code === 'EACCES') { console.error(`  ポート ${port} を使う権限がありません。PORT=8090 のように1024以上を指定してください。`); process.exit(1); } if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
  const url = `http://localhost:${port}`; let same = false; try { same = (await (await fetch(url + '/api/status', { signal: AbortSignal.timeout(1500) })).json()).game === 'TRANSFORMER WAR'; } catch { }
  if (same && !PORT_SET) { console.log(`\n  サーバーはすでに起動しています: ${url}\n`); if (OPEN) openBrowser(url); setTimeout(() => process.exit(0), 300); return; }
  if (PORT_SET || port >= 8099) { console.error(`  ポート ${port} は使用中です。別の番号を指定してください(例: PORT=8090)。`); process.exit(1); }
  server.listen(++port);
});
server.on('listening', () => {
  port = server.address().port; const url = `http://localhost:${port}`; console.log(`\n  TRANSFORMER WAR サーバー起動\n\n  このPC:            ${url}`);
  for (const a of Object.values(os.networkInterfaces()).flat()) if (a && a.family === 'IPv4' && !a.internal) console.log(`  同じWi-Fiの端末:   http://${a.address}:${port}`);
  console.log('\n  上のアドレスをブラウザで開くと遊べます。この画面は閉じないでください。\n  終了: Ctrl+C\n'); if (OPEN) openBrowser(url);
});
server.listen(port);
