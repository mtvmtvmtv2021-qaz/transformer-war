// サーバー自動テスト: node server/test.mjs   (外部パッケージ不要・約10秒・失敗時は終了コード1)
// サーバーを空きポートで起動し、自前のWebSocketクライアントで実通信して検証する。
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const DIR = path.dirname(fileURLToPath(import.meta.url)), T0 = Date.now(), SAVE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tfwar-test-'));
const wait = ms => new Promise(r => setTimeout(r, ms)); let pass = 0, failed = 0, port = 0, log = ''; const live = new Set();
const ok = (v, name, info) => { if (v) { pass++; console.log('  ok   ' + name); } else { failed++; console.log('  NG   ' + name + (info === undefined ? '' : '  → ' + JSON.stringify(info))); } };
const until = async (f, ms = 1500) => { for (const t = Date.now(); Date.now() - t < ms; await wait(5)) { const v = f(); if (v) return v; } return f(); };

const mask = (op, p, fin = true) => { const n = p.length, k = crypto.randomBytes(4), h = n < 126 ? Buffer.from([(fin ? 128 : 0) | op, 128 | n]) : n < 65536 ? Buffer.from([(fin ? 128 : 0) | op, 254, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = (fin ? 128 : 0) | op; b[1] = 255; b.writeBigUInt64BE(BigInt(n), 2); return b; })(), d = Buffer.from(p); for (let i = 0; i < n; i++) d[i] ^= k[i & 3]; return Buffer.concat([h, k, d]); };
class Client {
  constructor(name) { this.name = name; this.msgs = []; this.code = 0; this.closed = false; this.buf = Buffer.alloc(0); this.pongs = 0; }
  // extra: ハンドシェイクと同時に送りつけるデータ
  open(extra) {
    return new Promise((res, rej) => {
      const s = this.s = net.connect(port, '127.0.0.1'); live.add(s); s.on('error', () => { }); s.on('close', () => { this.closed = true; live.delete(s); rej(new Error('closed')); }); let up = false;
      s.write(Buffer.concat([Buffer.from(`GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`), extra || Buffer.alloc(0)]));
      s.on('data', d => { this.buf = Buffer.concat([this.buf, d]); if (!up) { const i = this.buf.indexOf('\r\n\r\n'); if (i < 0) return; this.head = this.buf.subarray(0, i).toString(); this.buf = this.buf.subarray(i + 4); up = true; res(this); } this.parse(); });
    });
  }
  parse() { for (; ;) { const b = this.buf; if (b.length < 2) return; let n = b[1] & 127, o = 2; if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); o = 4; } else if (n === 127) { if (b.length < 10) return; n = Number(b.readBigUInt64BE(2)); o = 10; } if (b.length < o + n) return; const op = b[0] & 15, p = b.subarray(o, o + n); this.buf = b.subarray(o + n); if (op === 1) this.msgs.push(JSON.parse(p.toString())); else if (op === 8) this.code = p.readUInt16BE(0); else if (op === 9) { if (!this.mute) this.s.write(mask(10, p)); } else if (op === 10) this.pongs++; } }
  raw(op, p, fin) { this.s.write(mask(op, Buffer.from(p), fin)); } send(o) { this.raw(1, JSON.stringify(o)); } clear() { this.msgs.length = 0; }
  last(t) { return this.msgs.findLast(m => m.t === t); } all(t) { return this.msgs.filter(m => m.t === t); } get(t, f = () => true, ms) { return until(() => this.msgs.findLast(m => m.t === t && f(m)), ms); } get room() { return this.last('room')?.room; }
  async hello(extra) { await this.open(extra); this.send({ t: 'hello', name: this.name, v: 4 }); this.id = (await this.get('welcome')).id; return this; } drop() { this.s.destroy(); }
}
const mk = (...n) => Promise.all(n.map(x => new Client(x).hello()));
const api = (u, body, raw) => new Promise((res, rej) => { const d = raw ?? JSON.stringify(body), r = http.request({ port, host: '127.0.0.1', path: u, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(d) } }, s => { let t = ''; s.on('data', x => t += x); s.on('end', () => res({ st: s.statusCode, ...JSON.parse(t) })); }); r.on('error', rej); r.end(d); });
const get = (u, headers = {}) => new Promise((res, rej) => http.get({ port, host: '127.0.0.1', path: u, headers }, s => { const a = []; s.on('data', x => a.push(x)); s.on('end', () => res({ st: s.statusCode, h: s.headers, b: Buffer.concat(a) })); }).on('error', rej));
const boot = env => new Promise((res, rej) => { const p = spawn(process.execPath, [path.join(DIR, 'server.js')], { env: { ...process.env, SAVE_DIR, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); let o = ''; p.stdout.on('data', d => { o += d; const m = /localhost:(\d+)/.exec(o); if (m) res({ p, port: +m[1] }); }); p.stderr.on('data', d => { log += d; o += d; }); p.on('exit', c => rej(Object.assign(new Error('exit ' + c), { o, c }))); });

async function lobby() {
  console.log('\n[ルーム]'); const [a, b, c, d, e] = await mk('REX', 'YUI', 'REX', 'GALD', 'FIVE');
  a.send({ t: 'create', mode: 'coop', priv: false }); const code = (await a.get('joined')).code; ok(/^[A-HJ-NP-Z2-9]{5}$/.test(code), '招待コード発行', code);
  e.send({ t: 'list' }); const l = await e.get('list'); ok(l.rooms.length === 1 && l.rooms[0].code === code && l.rooms[0].host === 'REX' && l.rooms[0].n === 1, '公開一覧に表示', l);
  b.send({ t: 'join', code: ` ${code.toLowerCase()} ` }); await b.get('joined'); c.send({ t: 'join', code }); await c.get('joined'); d.send({ t: 'join', code }); await d.get('joined'); await a.get('room', m => m.room.players.length === 4);
  ok(a.room.players.length === 4, '4人参加(小文字・空白つきコード可)'); const names = a.room.players.map(p => p.name); ok(new Set(names).size === 4 && names[2] === 'REX(2)', '同名を区別', names);
  e.send({ t: 'join', code }); ok(/満員/.test((await e.get('err')).m), '5人目は満員で拒否'); e.clear(); e.send({ t: 'list' }); ok((await e.get('list')).rooms.length === 0, '満員の部屋は一覧から除外');
  a.send({ t: 'cfg', cfg: { f: 'falcon' } }); ok(await b.get('room', m => m.room.players[0].cfg?.f === 'falcon'), '機体構成を全員へ共有');
  b.send({ t: 'set', mission: 'm5', diff: 'hard' }); b.send({ t: 'start' }); ok(/ホスト/.test((await b.get('err')).m) && b.room.mission === 'm1', 'ホスト以外は設定も出撃も不可');
  a.send({ t: 'set', mission: 'm3', diff: 'hard' }); await b.get('room', m => m.room.mission === 'm3' && m.room.diff === 'hard'); a.send({ t: 'start' }); ok(/準備/.test((await a.get('err')).m), '準備未完了では出撃不可');
  for (const x of [b, c, d]) x.send({ t: 'ready', v: true }); await a.get('room', m => m.room.players.filter(p => p.ready).length === 3); a.send({ t: 'start' }); const st = await d.get('start'); ok(st && st.mission === 'm3' && st.host === a.id && st.players.length === 4 && st.players[0].cfg.f === 'falcon', '出撃情報を配布');
  e.clear(); b.clear(); d.clear(); a.clear();
  b.send({ t: 's', d: [1, 2, 3] }); ok((await a.get('s')).f === b.id && (await d.get('s')) && !b.last('s'), '状態中継(送信者ID付与・本人へは返さない)');
  b.send({ t: 'w', d: { evil: 1 } }); a.send({ t: 'w', d: { T: 1 } }); await b.get('w'); await wait(30); ok(d.all('w').length === 1 && !a.last('w'), '戦場データはホストのみ配信可');
  b.send({ t: 'e', to: 'host', d: { h: 1 } }); await a.get('e'); d.send({ t: 'e', to: b.id, d: { h: 2 } }); await b.get('e'); ok(a.last('e').f === b.id && !d.last('e') && b.last('e').d.h === 2 && a.all('e').length === 1, 'イベントの宛先指定(ホスト / 個人)');
  b.send({ t: 'e', d: [1] }); await d.get('e'); e.clear(); e.send({ t: 'join', code }); ok(/満員|出撃中/.test((await e.get('err')).m), '出撃中は入室不可');
  c.drop(); ok((await a.get('left')).id === c.id && !b.last('closed'), '途中切断を通知し作戦は継続'); b.send({ t: 'died', by: a.id }); await wait(30); ok(!a.last('score'), '協力では撃破集計なし');
  a.send({ t: 'end', win: true, d: { time: 9 } }); const ov = await b.get('over'); ok(ov.win === 0 && ov.d.time === 9 && await b.get('room', m => m.room.state === 'lobby' && m.room.players.every(p => !p.ready)), '作戦成功→全員ロビーへ', ov);
  b.send({ t: 'ready', v: true }); d.send({ t: 'ready', v: true }); await a.get('room', m => m.room.players.filter(p => p.ready).length === 2); a.send({ t: 'start' }); await d.get('start', () => true); await wait(20); a.drop();
  ok(/ホスト/.test((await d.get('closed')).m) && await d.get('room', m => m.room.host === b.id && m.room.state === 'lobby'), 'ホスト離脱→作戦中断とホスト交代'); b.send({ t: 'leave' }); await b.get('gone'); d.send({ t: 'leave' }); await d.get('gone');
  ok(JSON.parse((await get('/api/status')).b).rooms === 0, '無人の部屋は消滅');
  e.clear(); e.send({ t: 'create', mode: 'coop', priv: true }); const pc = (await e.get('joined')).code; d.clear(); d.send({ t: 'list' }); ok((await d.get('list')).rooms.length === 0, 'フレンド専用は一覧に出ない'); d.send({ t: 'join', code: pc }); ok(await d.get('joined') && e.room.priv, 'フレンド専用に招待コードで参加');
  b.clear(); b.send({ t: 'join', code: 'ZZZZZ' }); ok(/見つかりません/.test((await b.get('err')).m), '存在しないコード'); for (let i = 0; i < 12; i++) b.send({ t: 'join', code: 'YYYY' + i }); ok(await b.get('err', m => /試行回数/.test(m.m)), 'コード総当たりを制限'); for (const x of [b, d, e]) x.drop();
}
async function versus() {
  console.log('\n[対戦 2対2]'); const [a, b, c, d] = await mk('A', 'B', 'C', 'D'); a.send({ t: 'create', mode: 'pvp' }); const code = (await a.get('joined')).code; a.send({ t: 'start' }); ok(/両チーム/.test((await a.get('err')).m), '片側だけでは開始不可');
  for (const x of [b, c, d]) { x.send({ t: 'join', code }); await x.get('joined'); } await a.get('room', m => m.room.players.length === 4); const tm = a.room.players.map(p => p.team); ok(tm.join('') === '0101', '自動で2対2に振り分け', tm);
  a.send({ t: 'team', v: 1 }); ok(/満員/.test((await a.get('err', m => /チームは/.test(m.m))).m), '3人目のチーム移動を拒否'); for (const x of [b, c, d]) x.send({ t: 'ready', v: true }); await a.get('room', m => m.room.players.filter(p => p.ready).length === 3); a.send({ t: 'start' }); const s = await b.get('start'); ok(s.goal === 3 && s.mode === 'pvp', '対戦開始', s.goal);
  b.send({ t: 'died', by: a.id }); const k = await a.get('score', m => m.kill); ok(k.score.join() === '1,0' && k.kill.by === a.id && k.kill.id === b.id && k.kill.name === 'B', '撃破を集計・配信', k); b.send({ t: 'died', by: a.id }); await wait(50); ok(a.all('score').filter(m => m.kill).length === 1, '連続申告を無視');
  a.send({ t: 'died', by: c.id }); const q = await b.get('score', m => m.kill && m.kill.id === a.id); ok(q.score.join() === '1,1' && q.kill.by === 0, '味方による撃破は撃破者なしで集計', q); a.send({ t: 'end', win: true }); await wait(30); ok(!b.last('over'), '対戦をホストが勝手に終了できない');
  d.send({ t: 'died', by: a.id }); await wait(2050); b.send({ t: 'died', by: c.id }); const o = await d.get('over'); ok(o && o.win === 0 && o.score.join() === '3,1', '規定撃破数で勝敗確定', o);
  for (const x of [b, c, d]) x.send({ t: 'ready', v: true }); a.clear(); await a.get('room', m => m.room.players.filter(p => p.ready).length === 3); a.clear(); a.send({ t: 'start' }); await a.get('start'); b.drop(); await wait(60); ok(!a.last('over'), '1人抜けても続行'); d.drop(); const w = await a.get('over'); ok(w && w.win === 0 && /退出/.test(w.why), '相手全員退出で勝利', w); a.drop(); c.drop();
  const [e, f] = await mk('E', 'F'); e.send({ t: 'create', mode: 'pvp' }); f.send({ t: 'join', code: (await e.get('joined')).code }); await f.get('joined'); f.send({ t: 'ready', v: true }); await e.get('room', m => m.room.players[1]?.ready); e.send({ t: 'start' }); await f.get('start'); const t = await f.get('over', undefined, 5000); ok(t && t.win === -1 && /時間/.test(t.why), '制限時間で引き分け', t); e.drop(); f.drop();
}
async function saves() {
  console.log('\n[セーブAPI / HTTP]'); const key = 'TW-ABCD-2345-WXYZ', d = { v: 1, mechs: { falcon: {} }, cur: 'falcon', weapons: ['br1'], done: ['m1'], cr: 1234, memo: '日本語✓' }, d2 = { ...d, cr: 9 };
  ok((await api('/api/save', { key, data: d })).ok, '保存'); const r = await api('/api/load', { key }); ok(r.ok && JSON.stringify(r.data) === JSON.stringify(d) && r.at > 0, '往復一致'); ok((await api('/api/load', { key: 'TW-NONE-NONE-NONE' })).st === 404, '未登録キーは404'); ok((await api('/api/save', { key: '../../etc/passwd', data: d })).st === 400, '不正キー拒否');
  ok((await api('/api/save', { key, data: { v: 1 } })).st === 400 && (await api('/api/load', { key })).data.cr === 1234, '壊れたデータで上書きしない'); ok((await api('/api/save', null, '{oops')).st === 400, '不正JSONは400'); ok((await api('/api/save', null, JSON.stringify({ key, data: { ...d, x: 'x'.repeat(600e3) } })).catch(() => ({ st: 413 }))).st === 413, '巨大セーブは413');
  await Promise.all(Array.from({ length: 12 }, (_, i) => api('/api/save', { key, data: { ...d2, cr: i } }))); ok((await api('/api/load', { key })).ok && !fs.readdirSync(SAVE_DIR).some(f => f.endsWith('.tmp')), '同時書き込みでも破損・残骸なし');
  const f = path.join(SAVE_DIR, crypto.createHash('sha256').update(key).digest('hex') + '.json'); fs.writeFileSync(f, '{"at":1,"da'); ok((await api('/api/load', { key })).ok, '本体破損時は控えから復元');
  const p = await get('/', { 'accept-encoding': 'gzip' }), q = await get('/', { 'if-none-match': p.h.etag }); ok(p.st === 200 && p.h['content-encoding'] === 'gzip' && q.st === 304, `ゲーム配信 gzip ${p.b.length >> 10}KB / 再訪問304`); ok((await get('/server/server.js')).st === 404 && (await get('/../package.json')).st === 404, '他のファイルは非公開');
}
async function abuse() {
  console.log('\n[異常系]'); const [a, b] = await mk('<b>"悪\u0000\u202e役"</b>&' + 'x'.repeat(50), 'B'); a.send({ t: 'create' }); const code = (await a.get('joined')).code; await a.get('room'); ok(!/[<>&"\u0000\u202e]/.test(a.room.players[0].name) && [...a.room.players[0].name].length <= 12, '名前の無害化', a.room.players[0].name); b.send({ t: 'join', code }); await b.get('joined');
  for (const s of ['{bad', 'null', '[]', '1', '"x"', '{"t":5}', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"toString"}', '{"t":"join"}', '{"t":"join","code":{"a":1}}', '{"t":"create","mode":[]}', '{"t":"cfg","cfg":[1]}', '{"t":"set","mission":{},"diff":"x"}', '{"t":"died","by":{}}', '{"t":"e","to":{}}', '{"t":"end"}', '{"t":"ping","c":"x"}']) b.raw(1, s); b.send({ t: 'ping', c: 7 }); ok(await b.get('pong', m => m.c === 7), '不正JSON・未知命令・型違いに耐える'); b.send({ t: 'join', code }); await a.get('room', m => m.room.players.length === 2);
  b.raw(1, '{"t":"pi', false); b.raw(9, 'hb'); b.raw(0, 'ng","c', false); b.raw(0, '":8}', true); ok(await b.get('pong', m => m.c === 8) && b.pongs === 1, '断片化フレーム+途中のping'); const f = mask(1, Buffer.from('{"t":"ping","c":9}')); for (const x of f) { b.s.write(Buffer.from([x])); await wait(1); } ok(await b.get('pong', m => m.c === 9), '1バイトずつの受信');
  const h = await new Client('H').open(mask(1, Buffer.from('{"t":"hello","name":"H"}'))); ok(await h.get('welcome'), 'ハンドシェイク同梱データの処理'); h.drop();
  const kill = async (name, code, fn) => { const x = await new Client('K').hello(); fn(x); await until(() => x.closed); ok(x.closed && x.code === code, name, x.code); }; await kill('巨大メッセージは1009で切断', 1009, x => x.raw(1, 'x'.repeat(70000))); await kill('断片の合計超過も1009', 1009, x => { for (let i = 0; i < 5; i++) x.raw(i ? 0 : 1, 'x'.repeat(16000), false); });
  await kill('マスクなしは1002', 1002, x => x.s.write(Buffer.from([129, 1, 65]))); await kill('不正UTF-8は1007', 1007, x => x.raw(1, [0xff, 0xfe])); await kill('断片の順序違反は1002', 1002, x => x.raw(0, 'x')); await kill('正常クローズ応答', 1000, x => x.raw(8, [3, 232])); ok((await get('/api/status')).st === 200 && (await new Promise(r => { const s = net.connect(port, '127.0.0.1', () => s.write('GARBAGE\r\n\r\n')); s.on('data', d => r(/400/.test(d))); s.on('error', () => r(false)); })), '不正HTTPは400・サーバーは健在');
  a.clear(); b.send({ t: 'ready', v: true }); await a.get('room', m => m.room.players.find(p => p.id === b.id).ready); a.send({ t: 'start' }); await b.get('start'); a.clear(); for (let i = 0; i < 1200; i++) b.send({ t: 's', d: i }); await a.get('s'); await wait(250); const n = a.all('s').length; ok(n >= 300 && n < 700, `連投を制限(1200通→${n}通)`); await wait(300); b.send({ t: 'ping', c: 77 }); ok(await b.get('pong', m => m.c === 77), '制限後も接続は維持され回復');
  // 受信を止めた相手(電波の悪い端末)がいる部屋で3人が大量送信
  const [q, u, v, w] = await mk('Q', 'U', 'V', 'W'); q.send({ t: 'create' }); const qc = (await q.get('joined')).code; for (const x of [u, v, w]) { x.send({ t: 'join', code: qc }); await x.get('joined'); x.send({ t: 'ready', v: true }); } await q.get('room', m => m.room.players.filter(p => p.ready).length === 3); q.send({ t: 'start' }); await w.get('start');
  q.s.pause(); const big = 'x'.repeat(24000); let sent = 0; for (let i = 0; i < 19; i++) { for (const x of [u, v, w]) { x.send({ t: 's', d: big }); sent++; } await wait(4); } u.send({ t: 'e', d: 'important' }); v.send({ t: 'ping', c: 5 }); ok(await v.get('pong', m => m.c === 5), '遅い受信者がいても他は影響なし'); q.s.resume(); ok(await q.get('e', m => m.d === 'important') && !q.closed, '遅い受信者にも重要イベントは届く'); const got = q.all('s').length; ok(got > 0 && got < sent, `遅い受信者には位置情報だけ間引く(${sent}通中${got}通)`); for (const x of [q, u, v, w]) x.drop();
  const z = await new Client('Z').hello(); z.mute = true; ok(await until(() => z.closed, 4000), '無応答の接続をハートビートで切断'); ok(!b.closed && !a.closed, '応答する接続は維持'); ok(!/\[\w+\]|内部エラー|HTTP:/.test(log), 'サーバー内部エラーなし', log.slice(0, 300)); return [a, b];
}
let S, code = 1; const guard = setTimeout(() => { console.log('NG 時間切れ'); S?.p.kill('SIGKILL'); process.exit(1); }, 25000);
try {
  S = await boot({ PORT: '0', PVP_KILLS: '3', PVP_TIME: '3', HEARTBEAT: '1500' }); port = S.port; console.log(`テスト用サーバー: ポート ${port}`);
  await lobby(); await versus(); await saves(); const [a] = await abuse();
  console.log('\n[起動と終了]'); const e = await boot({ PORT: String(port) }).catch(x => x); ok(e.c === 1 && /使用中/.test(e.o), 'ポート重複を日本語で案内'); const done = new Promise(r => S.p.on('exit', r)); a.clear(); S.p.kill('SIGTERM'); const bye = await a.get('bye'); ok(bye && await until(() => a.code === 1001) && await done === 0, '終了を全員に通知して正常終了');
  code = failed ? 1 : 0;
} catch (e) { console.error('\nテスト中断:', e, log); } finally { clearTimeout(guard); for (const s of live) s.destroy(); if (S && S.p.exitCode === null) S.p.kill('SIGKILL'); fs.rmSync(SAVE_DIR, { recursive: true, force: true }); }
console.log(`\n${code ? '不合格' : '合格'}: ${pass}件成功 / ${failed}件失敗  ${((Date.now() - T0) / 1000).toFixed(1)}秒`); process.exit(code);
