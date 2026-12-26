// ============================================================
// TRANSFORMER WAR — 戦闘HUD / 通信 / 全体マップ / 映画字幕
//   画面全体の動的シンボルは1枚の Canvas、計器盤は DOM(変化時のみ更新)
//   座標は「1280x720 相当の仮想px」。html の font-size が拡縮の基準(1rem = 16仮想px)
// ============================================================
import { G, clamp, damp, near, wrap, dist2, esc, WORLD, FORM_NAME } from './core.js';
import { BIOMES, SPEAKERS, FMAP } from './data.js';
import { LANDS } from './planets.js';
import { mapXY } from './world.js';
import { PART_NAME, center } from './units.js';
import { Combat } from './combat.js';

export const JP = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",sans-serif';
export const NUM = 'ui-monospace,"SF Mono","Roboto Mono",Cousine,Menlo,Consolas,"DejaVu Sans Mono",monospace';
const COL = { form: ['#8fe3ea', '#a4e59a', '#f3b94e'], enemy: '#ff5f4a', ally: '#7db8ff', goal: '#ffd964', white: '#eef3f0', warn: '#ffb02e', red: '#ff4a3a', dark: 'rgba(3,9,11,.74)' };
const D2R = Math.PI / 180, TAU = Math.PI * 2;
const pad = (n, l) => String(Math.max(0, Math.round(n))).padStart(l, '0');
const km = d => d >= 10000 ? (d / 1000).toFixed(0) + 'km' : d >= 1000 ? (d / 1000).toFixed(1) + 'km' : Math.round(d) + 'm';
export const heading = yaw => ((-yaw / D2R) % 360 + 360) % 360; // 北=+Z、東=-X
const bearing = (dx, dz) => heading(Math.atan2(dx, dz));

// ---------- 共通アイコン(UIと共用) ----------
/** 部位別シルエット。左右は機体の左右(後方視点) */
const mir = s => s + ' ' + s.replace(/([ML])(-?[\d.]+) (-?[\d.]+)/g, (_, c, x, y) => `${c}${+(120 - x).toFixed(1)} ${y}`);
const flip = s => s.replace(/([ML])(-?[\d.]+) (-?[\d.]+)/g, (_, c, x, y) => `${c}${+(120 - x).toFixed(1)} ${y}`);
const armF = 'M50 48L38 53L35 66L49 68Z M37 50L39 50L39 40L37 40Z', armM = 'M39 35L22 34L18 50L36 53Z M22 55L34 56L33 70L21 69Z M20 72L34 72L32 90L22 90Z', armQ = 'M47 50L32 41L28 47L45 60Z M30 38L18 14L10 18L24 45Z M9 14L17 10L15 4L8 7Z';
export const SIL = [
  { torso: 'M53 40L67 40L71 60L70 88L50 88L49 60Z', head: 'M60 2L65 38L55 38Z', armL: armF, armR: flip(armF), wings: mir('M48 70L6 90L6 99L20 99L48 93Z'), legs: mir('M47 94L57 94L56 126L45 126Z'), engine: 'M58 92L62 92L63 112L57 112Z' },
  { torso: 'M43 35L77 35L80 45L72 65L48 65L40 45Z M49 68L71 68L75 80L60 84L45 80Z', head: 'M54 15L66 15L70 23L66 32L54 32L50 23Z M51 14L53 14L53 4L51 4Z M67 14L69 14L69 4L67 4Z', armL: armM, armR: flip(armM), wings: mir('M37 31L19 5L14 7L25 32Z'), legs: mir('M44 85L57 87L56 101L42 101Z M41 104L57 104L58 122L39 122Z M37 124L58 124L58 129L35 129Z'), engine: mir('M39 32L48 32L48 20L41 20Z') },
  { torso: 'M49 38L71 38L75 58L70 80L50 80L45 58Z M58 34L62 34L62 6L58 6Z', head: 'M54 24L57 24L57 36L51 36Z M63 24L66 24L69 36L63 36Z', armL: armQ, armR: flip(armQ), wings: mir('M50 83L36 112L43 114L56 84Z'), legs: mir('M47 66L30 76L34 83L49 76Z M31 79L14 108L22 113L38 84Z M12 112L21 116L18 123L10 119Z'), engine: 'M57 83L63 83L64 104L56 104Z' },
];
const SILP = SIL.map(s => Object.fromEntries(Object.entries(s).map(([k, d]) => [k, new Path2D(d)])));
export const formSVG = (f, cls = '') => `<svg class="ico-form ${cls}" viewBox="0 0 120 132" aria-hidden="true">${Object.entries(SIL[f]).map(([k, d]) => `<path data-p="${k}" d="${d}"/>`).join('')}</svg>`;
const WICON = [
  'M4 15H60V11H76V14H112V18H76V21H58L54 29H45L47 21H30L24 28H8L4 22Z M34 7H52V11H34Z',
  'M6 11H40V8H88V11H96V9H114V22H96V20H88V23H52L47 31H39L41 23H6Z M46 12H84V14H46Z',
  'M6 12H34V7H52V11H112V13H56V15H114V17H56V19H112V21H52V25H38L33 32H25L27 25H6Z',
  'M22 5H96V31H22Z M30 9V15H40V9Z M46 9V15H56V9Z M62 9V15H72V9Z M78 9V15H88V9Z M30 20V26H40V20Z M46 20V26H56V20Z M62 20V26H72V20Z M78 20V26H88V20Z',
  'M8 11H92L98 7H112V26H98L92 22H56L52 31H44L46 22H8Z M62 14V19H84V14Z',
  'M4 13H38V8H50V12H116V15H50V19H116V22H48L44 30H36L38 22H18L14 27H4Z M60 9H64V12H60Z M76 9H80V12H76Z M92 9H96V12H92Z',
  'M4 8H44V11H100V8H114V24H100V21H46V26H34L30 33H20L22 26H4Z',
  'M4 16H24V13H29V16L114 14L118 17L114 20L29 19V22H24V19H4Z',
  'M4 16H42V13H116V16H60V20H50L46 28H38L40 20H24L18 27H4Z M44 4H70V9H44Z M52 9H56V13H52Z',
];
export const weaponSVG = (cat, cls = '') => `<svg class="ico-wpn ${cls}" viewBox="0 0 120 36" aria-hidden="true"><path fill-rule="evenodd" d="${WICON[cat]}"/></svg>`;
export const keyName = c => !c ? '—' : ({ Space: 'SPACE', Enter: 'ENTER', Escape: 'ESC', ShiftLeft: '左SHIFT', ShiftRight: '右SHIFT', ControlLeft: '左CTRL', ControlRight: '右CTRL', AltLeft: '左ALT', AltRight: '右ALT', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Tab: 'TAB', Backspace: 'BKSP', Semicolon: ';', Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Quote: "'", Backquote: '`', CapsLock: 'CAPS', IntlRo: '_', IntlYen: '¥' })[c] || c.replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'NUM');

// ============================================================
// 通信ポートレート: 200x240 の仮想座標に、話者ごとの顔をベクターで描く
// ============================================================
const PW = 200, PH = 240;
const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
/** 色を暗く(k<1)/明るく(k>1)する。暗部はわずかに青紫へ寄せて絵の具らしさを出す */
const tone = (h, k) => { const [r, g, b] = rgb(h), f = v => Math.max(0, Math.min(255, v | 0)); return k <= 1 ? `rgb(${f(r * k)},${f(g * k * .985)},${f(b * k + (1 - k) * 14)})` : `rgb(${f(r + (255 - r) * (k - 1))},${f(g + (255 - g) * (k - 1))},${f(b + (255 - b) * (k - 1))})`; };
const rgba = (h, a) => { const [r, g, b] = rgb(h); return `rgba(${r},${g},${b},${a})`; };
const headPath = ({ w = 0, j = 0, q = 0, c = 157 }) => `M${63 - w} 92C${62 - w} 58 80 42 101 42C124 42 ${139 + w} 58 ${138 + w} 93C${138 + w} 112 ${134 + j} 124 ${127 + j} 136C${121 + j * .6} 146 ${109 + q} ${c} 97 ${c}C${86 - q} ${c} ${74 - j * .6} 146 ${69 - j} 133C${65 - j} 122 ${63 - w} 108 ${63 - w} 92Z`;

const FACES = {
  mira: { skin: '#f0c9ac', hair: '#6e3f2b', eye: '#3fb4cf', suit: '#24384f', trim: '#e9eef2', fem: 1, mood: 'smile', bg: 'ops',
    back: 'M54 100C48 58 70 28 104 28C140 28 156 58 150 104C152 128 150 146 142 158C134 164 120 160 116 150L80 150C76 160 66 164 58 156C52 142 56 122 54 100Z',
    front: 'M59 104C54 74 66 46 96 40C126 38 146 58 145 98C146 122 144 140 138 152C132 146 132 128 131 108C130 92 124 80 112 70C116 80 116 86 114 92C104 88 96 78 92 68C90 80 80 92 68 98C66 116 68 134 62 150C56 138 58 120 59 104Z',
    strands: ['M96 41C84 50 72 68 67 96', 'M112 70C104 58 100 50 98 42', 'M133 66C140 84 141 110 138 138'], shine: 'M74 62C86 52 104 50 122 58', gear: 'headset' },
  doc: { skin: '#c98f68', hair: '#c9c5ba', eye: '#5b4a35', suit: '#8a5a22', trim: '#2c2a26', w: 3, j: 6, q: 8, c: 158, old: 1, mood: 'stern', bg: 'bay', brow: 1.7,
    beard: 'M66 122C66 142 74 164 96 170C118 170 132 146 135 118C130 126 124 130 116 128C108 124 100 124 94 127C86 124 78 126 74 130C70 128 68 126 66 122Z', stache: 'M93 129C84 124 72 130 68 140C78 142 88 140 94 136C102 142 114 142 124 138C118 128 104 124 93 129Z', gear: 'cap' },
  cmd: { skin: '#d8a680', hair: '#8f9599', eye: '#6b7f86', suit: '#36442f', trim: '#c9a24a', w: 1, j: 5, q: 6, c: 158, old: 1, mood: 'stern', bg: 'ops', brow: 1.4,
    stache: 'M94 131C86 126 77 129 73 137C82 138 88 137 94 135C102 138 110 138 118 135C112 127 102 126 94 131Z', side: 'M134 84C140 92 140 108 135 122L130 106Z', gear: 'officer', scar: 'M108 88L116 122', patch: 1 },
  varg: { skin: '#dcc3b4', hair: '#1d1a22', eye: '#e0322f', suit: '#2a1216', trim: '#c79a3a', w: -1, j: 1, q: 2, c: 163, old: 1, mood: 'sneer', bg: 'throne', brow: 1.5, angry: 1,
    back: 'M56 96C48 52 72 24 104 24C142 24 156 56 148 98C152 130 156 150 160 176L128 180L74 180L44 176C52 150 56 130 56 96Z',
    front: 'M60 98C58 62 72 36 102 35C132 36 146 62 142 100C138 88 134 76 126 66C116 60 108 58 98 72C92 60 84 60 76 68C68 76 64 86 60 98Z',
    strands: ['M98 71C96 56 98 46 102 36', 'M110 60C112 50 112 44 110 37', 'M84 62C86 52 90 44 94 38', 'M126 66C126 54 124 46 120 41'], shine: 'M76 54C88 44 112 42 128 54', goatee: 'M90 149C92 152 100 152 104 149C106 158 102 170 97 176C92 170 88 158 90 149Z', gear: 'plate' },
  raven: { skin: '#cf9d7c', hair: '#d9dbe0', eye: '#e8a02c', suit: '#7d1420', trim: '#1a191d', j: 1, mood: 'smirk', bg: 'cockpitR', brow: 1.2, angry: 1, scar: 'M80 114L108 118',
    back: 'M52 96C44 52 72 22 106 26C146 26 158 60 150 100C156 124 164 140 158 172C150 160 146 152 142 160L60 160C54 150 50 162 40 170C40 142 52 124 52 96Z',
    front: 'M58 106C50 70 64 38 98 32C132 30 150 58 144 108C140 98 138 88 132 80C132 92 128 98 124 104C122 88 116 76 106 68C108 82 104 92 98 102C96 86 92 76 86 70C82 84 74 92 68 96C66 104 64 112 60 124C58 118 58 112 58 106Z',
    strands: ['M98 33C88 46 78 62 72 88', 'M106 68C102 56 102 46 106 34', 'M132 80C128 62 122 48 114 36', 'M86 70C86 60 90 48 96 38'], shine: 'M72 60C84 46 112 42 132 58' },
  enemy: { suit: '#3b3f36', trim: '#8f2a20', helm: 1, bg: 'cockpitR' },
  sos: { sos: 1, suit: '#3b3f44', trim: '#8a8f94', bg: 'static' },
  rex: { skin: '#dca27a', hair: '#c4481d', eye: '#7a4a22', suit: '#c65b1d', trim: '#22262b', w: 1, j: 3, q: 2, mood: 'grin', bg: 'cockpit', brow: 1.5, plaster: 1,
    back: 'M56 96C46 66 58 34 84 30L78 16L102 26L118 10L122 28L148 24L142 44L160 58L148 72C152 90 146 104 140 112L62 112C58 108 56 102 56 96Z',
    front: 'M60 100C56 78 62 60 74 50L58 48L80 38L76 22L98 32L112 16L118 34L140 30L134 48L152 62L142 72C144 84 142 94 139 104C136 94 134 88 130 82L126 94L116 76L108 92L98 74L90 92L80 78L70 92C66 92 62 96 60 100Z',
    strands: ['M98 32C94 46 94 58 98 72', 'M118 35C116 48 114 60 116 74', 'M80 39C78 52 78 64 80 76', 'M134 49C130 58 128 68 130 80'], shine: 'M76 56C90 46 112 46 130 58', gear: 'band' },
  yui: { skin: '#f3d2bd', hair: '#22262f', eye: '#6f9a3a', suit: '#44543c', trim: '#d8d3b4', fem: 1, mood: 'calm', bg: 'cockpit',
    back: 'M52 98C46 54 70 26 104 26C142 26 158 56 150 100C152 140 154 176 150 214L118 200L80 200L50 212C48 176 54 140 52 98Z',
    front: 'M58 100C54 66 70 38 102 37C134 38 148 66 143 102C144 124 144 140 142 156L130 154C132 134 132 112 130 96C116 92 86 90 70 94C70 112 70 134 72 152L58 154C56 136 58 118 58 100Z',
    strands: ['M86 91C86 74 92 54 100 40', 'M102 91C102 74 104 54 104 40', 'M118 93C120 76 114 54 108 40', 'M136 110C138 126 138 140 136 152', 'M64 108C63 124 64 140 65 152'], shine: 'M68 66C84 56 118 56 138 68', gear: 'scope' },
  gald: { skin: '#a56b47', hair: '#2e2621', eye: '#3a2c20', suit: '#6b5a3d', trim: '#2a2823', w: 6, j: 14, q: 12, c: 160, mood: 'stern', bg: 'cockpit', brow: 2.1, angry: .6, scar: 'M72 88L82 112',
    beard: 'M60 116C62 140 76 164 97 167C120 166 136 142 140 114C134 128 126 134 118 132C108 126 86 126 78 132C70 132 64 126 60 116Z', stache: 'M94 129C86 125 76 128 74 136C84 137 90 136 94 134C102 137 110 137 118 135C114 127 104 125 94 129Z', gear: 'tank' },
  shion: { skin: '#eec7b4', hair: '#5a3a86', eye: '#a86ad8', suit: '#24222c', trim: '#8b63c9', fem: 1, mood: 'smirk', bg: 'cockpit', lips: '#a8364f', mole: 1,
    back: 'M50 98C42 50 74 22 108 24C146 26 160 58 152 102C156 136 170 166 158 210C146 206 142 198 138 190L64 190C58 204 46 208 38 204C34 166 52 136 50 98Z',
    front: 'M57 102C52 66 66 36 98 32C134 30 150 60 145 104C152 132 156 156 148 182C140 168 138 144 134 116C132 92 124 72 100 58C92 70 82 84 70 90C64 102 66 128 60 152C52 138 58 120 57 102Z',
    over: 'M100 58C116 64 132 82 135 112C137 130 134 142 128 150C122 136 122 116 116 100C112 86 106 72 100 58Z',
    strands: ['M100 58C88 52 82 44 88 36', 'M108 66C122 80 128 98 128 134', 'M104 58C122 62 138 82 142 120', 'M84 74C72 82 64 92 62 116'], shine: 'M70 58C84 46 112 44 134 60' },
  kai: { skin: '#f2cba6', hair: '#d9b45c', eye: '#3a8fd0', suit: '#2f86a3', trim: '#f0f4f5', w: 1, j: -3, c: 153, boy: 1, mood: 'grin', bg: 'cockpit', freckles: 1,
    back: 'M56 100C46 66 62 32 100 28C138 26 156 56 148 100L140 120L62 118Z',
    front: 'M58 108C50 84 54 64 66 52L52 58L64 40L84 34L92 24L108 32L130 30L142 46L152 66L148 84L144 110C140 98 138 92 134 86L128 98L122 80L110 96L100 78L88 96L82 82L70 100C64 98 60 102 58 108Z',
    strands: ['M92 25C88 42 92 60 100 77', 'M108 33C110 50 116 66 122 79', 'M84 35C78 50 78 66 82 80', 'M130 31C132 50 134 68 134 85'], shine: 'M70 62C86 50 114 50 134 62', gear: 'goggles' },
  nova: { skin: '#e6e4e6', hair: '#eef3f6', eye: '#2fd6e6', suit: '#d6dce0', trim: '#2a6f86', fem: 1, mood: 'calm', bg: 'cockpit', droid: 1,
    back: 'M54 100C48 56 70 30 104 30C140 30 154 58 149 100C151 122 152 136 150 148L134 150L68 150L52 148C52 134 56 122 54 100Z',
    front: 'M59 102C55 68 70 41 102 40C133 41 147 68 142 102L145 142L131 146L130 100L118 98L112 84L104 97L88 96L82 84L72 98L71 144L57 142Z',
    strands: ['M82 84C84 68 92 54 100 42', 'M112 84C114 68 110 54 104 42', 'M137 104L138 140', 'M65 104L64 138'], shine: 'M70 66C86 56 116 56 136 66', gear: 'fins' },
};
const FACE_COL = id => (SPEAKERS[id] || SPEAKERS.sos).col;

/** 顔1枚。静的レイヤー(下/上)をキャッシュし、目・口・ノイズだけを毎回描く */
export class Portrait {
  constructor(id, w, h) { this.id = FACES[id] ? id : 'sos'; this.f = FACES[this.id]; this.w = w; this.h = h; this.k = Math.max(w / PW, h / PH); this.lo = this._layer(c => this._base(c)); this.hi = this._layer(c => this._front(c)); this.nextBlink = 1.5; this.t = 0; this.m = 0; }
  _layer(fn) { const c = document.createElement('canvas'); c.width = this.w; c.height = this.h; const x = c.getContext('2d'); this._fit(x); fn(x); return c; }
  _fit(x) { x.setTransform(this.k, 0, 0, this.k, (this.w - PW * this.k) / 2, (this.h - PH * this.k) * .35); x.lineCap = x.lineJoin = 'round'; }
  _bg(x) {
    const f = this.f, col = FACE_COL(this.id), g = x.createLinearGradient(0, 0, 0, PH), b = f.bg; const [a, z] = { ops: ['#16303c', '#0b1a22'], bay: ['#3a2f22', '#17130f'], throne: ['#3a1014', '#120608'], cockpit: ['#1c2a33', '#0c1318'], cockpitR: ['#33181a', '#120a0b'], static: ['#24282b', '#0e1011'] }[b];
    g.addColorStop(0, a); g.addColorStop(1, z); x.fillStyle = g; x.fillRect(-60, -20, PW + 120, PH + 60);
    x.fillStyle = rgba(col, .1); x.strokeStyle = rgba(col, .2); x.lineWidth = 1;
    if (b === 'ops') { for (let i = 0; i < 4; i++) { x.fillRect(-10 + i * 58, 18 + (i % 2) * 16, 48, 34); x.strokeRect(-10 + i * 58, 18 + (i % 2) * 16, 48, 34); for (let j = 0; j < 4; j++) { x.fillStyle = rgba(col, .16); x.fillRect(-5 + i * 58, 25 + (i % 2) * 16 + j * 6, 12 + ((i * 7 + j * 13) % 24), 2); } x.fillStyle = rgba(col, .1); } }
    else if (b === 'bay') { for (let i = 0; i < 6; i++) { x.fillRect(-10 + i * 42, -20, 10, 280); } x.fillStyle = 'rgba(255,190,90,.16)'; x.fillRect(-10, 34, 240, 9); }
    else if (b === 'throne') { x.fillStyle = 'rgba(200,40,40,.16)'; for (let i = -3; i <= 3; i++) { x.beginPath(); x.moveTo(100 + i * 8, 40); x.lineTo(100 + i * 46 - 12, 250); x.lineTo(100 + i * 46 + 12, 250); x.fill(); } }
    else if (b !== 'static') { x.beginPath(); x.moveTo(-20, 60); x.lineTo(30, 6); x.lineTo(170, 6); x.lineTo(220, 60); x.moveTo(30, 6); x.lineTo(18, 250); x.moveTo(170, 6); x.lineTo(182, 250); x.lineWidth = 5; x.strokeStyle = 'rgba(0,0,0,.42)'; x.stroke(); x.lineWidth = 1; x.strokeStyle = rgba(col, .3); x.stroke(); x.fillStyle = rgba(col, .22); for (let i = 0; i < 7; i++) { x.fillRect(4, 84 + i * 15, 8 + (i * 5) % 7, 4); x.fillRect(188 - (i * 3) % 6, 90 + i * 15, 10, 4); } }
  }
  _base(x) {
    const f = this.f, F = (p, c) => { x.fillStyle = c; x.fill(new Path2D(p)); }, L = (p, c, w = 1.4) => { x.strokeStyle = c; x.lineWidth = w; x.stroke(new Path2D(p)); }, col = FACE_COL(this.id); this._bg(x); if (f.sos) return this._sos(x, F, L); if (f.helm) return this._helm(x, F, L);
    const sk = f.skin, sh = tone(sk, .72), sd = tone(sk, .54), ln = tone(sk, .3), wd = (f.fem ? -4 : f.boy ? -2 : 0) + (f.w || 0) * 1.5;
    if (f.back) { F(f.back, tone(f.hair, .52)); }
    // 首と肩
    F(`M${78 - wd * .6} 130L${76 - wd} 186L${126 + wd} 186L${122 + wd * .6} 130Z`, sh); F(`M${80 - wd * .6} 142C92 164 108 164 ${122 + wd * .6} 140L${123 + wd * .6} 158C110 176 92 174 ${79 - wd * .6} 160Z`, sd);
    this._suit(x, F, L, wd);
    // 耳
    if (!f.fem) { F(`M${137 + (f.w || 0)} 96C146 92 148 104 143 114C141 120 137 122 ${135 + (f.w || 0)} 118Z`, sh); L(`M${139 + (f.w || 0)} 101C143 101 143 108 140 113`, sd, 1.6); }
    // 顔: 光は左上。右側の面と前髪の下を落とす
    const hp = new Path2D(headPath(f)); x.fillStyle = sk; x.fill(hp); x.save(); x.clip(hp);
    F('M126 36C116 66 128 88 125 108C124 128 112 146 96 160L160 172L160 36Z', sh); F('M137 60C131 84 137 100 133 122C128 138 118 150 108 160L160 172L160 50Z', tone(sk, .6));
    if (f.front || f.gear) F('M50 30L150 30L150 92C136 98 130 84 118 88C104 96 92 84 80 94C70 100 62 98 50 106Z', sh); x.globalAlpha = .5; F('M66 114C74 110 82 114 84 120C80 128 70 128 66 122Z', f.fem || f.boy ? '#e58a78' : tone(sk, .86)); x.globalAlpha = 1;
    F('M69 97C74 92 86 92 90 99C86 103 74 104 69 97Z', tone(sk, .84)); F('M103 97C108 91 121 91 126 98C120 104 108 104 103 97Z', tone(sk, .66));
    L(new Array(1).fill(headPath(f)).join(), rgba(col, .0), 1); x.restore();
    // 鼻: 影の面と、鼻筋のハイライト
    F(f.fem ? 'M94 104C96 112 95 118 91 123C94 126 99 126 102 123C100 116 98 110 94 104Z' : 'M94 98C99 108 100 116 105 122C104 128 96 128 90 126C96 124 97 116 94 98Z', sh); L(f.fem ? 'M90 122C91 124 93 125 95 125' : 'M88 122C87 126 91 128 94 127M103 121C106 123 105 127 101 127', sd, 1.5); L('M91 104C91 110 90 115 89 119', tone(sk, 1.45), 1.6);
    if (f.old) { L('M83 124C79 130 77 135 77 140M108 124C113 129 116 135 116 141', tone(sk, .62), 1.7); L('M71 110C74 113 80 114 85 112M105 112C111 114 118 113 122 110', tone(sk, .66), 1.4); L('M80 76C90 73 104 73 116 77M84 69C94 67 104 67 112 70', tone(sk, .7), 1.3); L('M92 86L94 93M98 86L98 92', tone(sk, .62), 1.4); }
    if (f.freckles) { x.fillStyle = tone(sk, .72); for (const [a, b] of [[74, 117], [79, 120], [72, 122], [83, 116], [108, 117], [114, 119], [119, 116]]) x.fillRect(a, b, 1.6, 1.6); }
    if (f.scar) { L(f.scar, tone(sk, .62), 3); L(f.scar, tone(sk, 1.3), 1.3); } if (f.mole) { x.fillStyle = '#4a2a2a'; x.beginPath(); x.arc(76, 131, 1.5, 0, 7); x.fill(); }
    if (f.droid) { L('M70 112L82 126L82 146M124 112L114 126L113 148M97 44L97 62', 'rgba(60,90,105,.6)', 1.1); }
    if (f.beard) { F(f.beard, tone(f.hair, .7)); x.save(); x.clip(new Path2D(f.beard)); for (let i = 0; i < 26; i++) { const a = 62 + i * 3.1; L(`M${a} 118C${a + 1} 134 ${97 + (a - 97) * .7} 150 ${97 + (a - 97) * .45} 170`, tone(f.hair, i % 3 ? .56 : .95), 1.3); } x.restore(); } if (f.goatee) F(f.goatee, tone(f.hair, 1.05));
    if (f.side) F(f.side, tone(f.hair, .8)); if (f.gear === 'cap' || f.gear === 'officer') { F('M133 84C141 88 141 106 137 118L131 104Z', tone(f.hair, .8)); }
    // 輪郭
    L(headPath(f), rgba('#1a0f10', .55), 1.5);
  }
  _suit(x, F, L, wd) {
    const f = this.f, s = f.suit, t = f.trim, b = wd + (f.fem ? -8 : f.j > 8 ? 14 : 0);
    if (f.bg === 'ops' || f.bg === 'throne' || f.bg === 'bay') {
      F(`M${70 - b} 170C${50 - b} 184 ${14 - b} 190 ${2 - b} 212L-6 262L206 262L${198 + b} 212C${186 + b} 190 ${150 + b} 184 ${130 + b} 170L100 206Z`, s); F(`M100 206L${130 + b} 170C${150 + b} 184 ${186 + b} 190 ${198 + b} 212L206 262L112 262Z`, tone(s, .68));
      if (this.id === 'varg') { F('M70 158L134 158L128 214L100 224L74 214Z', '#120709'); F('M84 168L120 168L112 206L100 212L90 206Z', tone(s, .8)); L('M84 168L90 206L100 212L112 206L120 168', t, 1.8); F('M66 150L44 118L30 196L96 226Z', tone(s, 1.12)); F('M134 150L158 116L174 196L104 226Z', tone(s, .8)); L('M45 119L31 196L96 226L104 226L174 196L158 117', t, 3); F('M92 214L100 206L108 214L100 226Z', t); L('M60 232L88 240M140 232L112 240', t, 2); for (const [a, k] of [[8, -1], [192, 1]]) { F(`M${a} 214L${a + k * -34} 200L${a + k * -44} 220L${a + k * -8} 238Z`, tone(t, .7)); L(`M${a} 214L${a + k * -34} 200`, t, 2.4); } }
      else if (this.id === 'cmd') { F('M72 166L66 182L98 208L102 208L136 182L128 166L100 190Z', tone(s, .8)); L('M66 182L98 208L98 260M136 182L102 208', t, 2.2); F('M72 178L84 188L80 196L70 187Z', t); F('M130 178L118 188L122 196L132 187Z', t); for (let i = 0; i < 3; i++) { x.fillStyle = ['#b8432f', '#d9c65a', '#4a7fa8'][i]; x.fillRect(136 + i * 12, 216, 10, 6); } L('M18 198L52 184M182 198L150 184', t, 3); }
      else if (this.id === 'doc') { F('M74 168L58 184L86 262L114 262L142 184L126 168L100 196Z', '#4b4d4c'); F('M86 184L100 198L114 184L108 262L92 262Z', '#d8d2c2'); L('M58 184L86 262M142 184L114 262', tone(s, .45), 2); x.fillStyle = '#d9b13a'; x.fillRect(146, 210, 26, 9); L('M40 196L46 262M160 196L154 262', tone(s, .5), 2); }
      else { F('M76 168L66 178L92 212L100 200L110 212L134 178L126 168L100 192Z', t); F('M100 200L134 178L126 168L100 192Z', tone(t, .74)); F('M94 206L100 200L106 206L104 246L96 246Z', '#c8463a'); L('M18 200L52 185M182 200L150 185', '#3fb4cf', 3); x.fillStyle = '#3fb4cf'; x.fillRect(140, 218, 18, 5); }
    } else { // パイロットスーツ: 首リング+ハーネス
      F(`M${68 - b} 176C${46 - b} 184 ${12 - b} 192 ${0 - b} 214L-8 262L208 262L${200 + b} 214C${188 + b} 192 ${154 + b} 184 ${132 + b} 176Z`, s); F(`M112 184L${132 + b} 176C${154 + b} 184 ${188 + b} 192 ${200 + b} 214L208 262L124 262Z`, tone(s, .66));
      F(`M${66 - b * .6} 164C${80} 184 ${120} 184 ${134 + b * .6} 164L${140 + b * .6} 180C${124} 204 ${76} 204 ${60 - b * .6} 180Z`, tone(t, 1.15)); F(`M${108} 180C120 178 128 172 ${134 + b * .6} 164L${140 + b * .6} 180C132 192 122 196 112 197Z`, tone(t, .7)); L(`M${66 - b * .6} 165C80 185 120 185 ${134 + b * .6} 165`, tone(t, 1.5), 1.6);
      F('M44 190L62 184L78 262L56 262Z', tone(t, 1)); F('M156 190L138 184L122 262L144 262Z', tone(t, .8)); x.fillStyle = tone('#b9bdbf', .9); x.fillRect(58, 220, 15, 9); x.fillStyle = tone('#b9bdbf', .6); x.fillRect(128, 220, 15, 9);
      F(`M${14 - b} 208L${40 - b} 194L${36 - b} 222L${10 - b} 236Z`, tone(s, 1.25)); L(`M${14 - b} 208L${40 - b} 194`, tone(s, 1.6), 1.6); x.fillStyle = FACE_COL(this.id); x.fillRect(92, 214, 16, 3);
    }
  }
  _helm(x, F, L) { // 帝国兵: 顔の見えないフルフェイス
    this._suit(x, F, L, 4); F('M62 168L56 120C46 62 70 28 102 28C138 28 156 62 146 122L140 168L122 184L80 184Z', '#4c5146'); F('M112 28C142 32 156 64 146 122L140 168L122 184L108 184C122 140 128 80 112 28Z', '#30342c'); F('M90 28L112 28L108 74L94 74Z', '#8f2a20'); L('M90 28L94 74M112 28L108 74', '#1d1f1a', 2);
    F('M56 92L96 84L146 94L142 118L98 112L60 116Z', '#0c0c0d'); F('M60 97L96 90L142 98L140 104L97 98L61 104Z', '#ff3a2c'); F('M62 98L90 92L88 97L62 102Z', '#ffd2c4'); F('M80 126L98 122L120 126L118 160L98 172L82 160Z', '#262923'); for (let i = 0; i < 4; i++) L(`M86 ${134 + i * 7}L114 ${134 + i * 7}`, '#565b4e', 2);
    F('M56 126L74 130L72 152L60 150Z', '#22251f'); F('M144 126L126 130L128 152L140 150Z', '#1a1c17'); L('M66 152C58 176 70 196 88 210M134 152C146 178 134 198 116 212', '#17181a', 8); L('M66 152C58 176 70 196 88 210M134 152C146 178 134 198 116 212', '#3b3e3c', 3); L('M62 60C68 44 80 34 92 31', '#8a917e', 2.4); L('M56 120C46 62 70 28 102 28C138 28 156 62 146 122L140 168L122 184L80 184L62 168Z', '#0d0e0c', 1.8);
  }
  _sos(x, F) { F('M100 58C126 58 138 80 134 108C132 126 124 138 118 146L122 168C150 178 180 184 190 214L196 262L4 262L10 214C20 184 50 178 78 168L82 146C74 138 68 126 66 108C62 80 74 58 100 58Z', '#0a0c0d'); }
  _front(x) {
    const f = this.f; if (f.sos || f.helm) return; const F = (p, c) => { x.fillStyle = c; x.fill(new Path2D(p)); }, L = (p, c, w = 1.4) => { x.strokeStyle = c; x.lineWidth = w; x.stroke(new Path2D(p)); }, col = FACE_COL(this.id);
    // 眉
    const bw = (f.brow || 1) * (f.fem ? 2.3 : 3.4), a = (f.angry || 0) * 5 + (f.mood === 'grin' ? -1 : 0), bc = f.hair ? tone(f.hair, this.id === 'nova' ? .6 : .55) : '#333'; F(`M67 ${92 - a * .4}C73 ${86 - a * .2} 82 ${85 + a * .5} 90 ${90 + a}L89 ${90 + a + bw}C82 ${86 + a * .5 + bw * .9} 74 ${88 + bw * .6} 67 ${92 - a * .4}Z`, bc); if (!f.patch) F(`M102 ${90 + a}C110 ${85 + a * .5} 120 ${85 - a * .2} 128 ${92 - a * .4}C120 ${88 + bw * .6} 111 ${86 + a * .5 + bw * .9} 103 ${90 + a + bw}Z`, bc);
    if (f.patch) { L('M62 74L140 112M124 88L140 84', '#17181a', 3.2); F('M101 92C108 86 122 88 127 94C126 106 120 114 112 114C104 112 100 102 101 92Z', '#1d1e20'); L('M103 94C109 89 120 90 125 95', '#4d5054', 1.4); }
    if (f.stache) { F(f.stache, tone(f.hair, .92)); x.save(); x.clip(new Path2D(f.stache)); for (let i = -7; i < 8; i++) L(`M${95 + i * 1.5} 127L${95 + i * 4} 143`, tone(f.hair, .62), 1.1); x.restore(); }
    if (f.front) { // 前髪: 影→本体→房の線→天使の輪
      x.save(); x.translate(2, 4); x.globalAlpha = .28; F(f.front, '#2a1216'); x.restore(); F(f.front, f.hair); x.save(); x.clip(new Path2D(f.front)); F('M118 20C126 60 136 90 128 180L180 180L180 20Z', tone(f.hair, .7)); if (f.shine) { x.globalAlpha = .32; L(f.shine, tone(f.hair, 1.4), 8); x.globalAlpha = .5; L(f.shine, tone(f.hair, 1.62), 2.2); x.globalAlpha = 1; } x.restore(); for (const s of f.strands || []) L(s, tone(f.hair, .5), 1.5); L(f.front, tone(f.hair, .34), 1.3); if (f.over) { F(f.over, f.hair); L(f.over, tone(f.hair, .4), 1.3); }
    }
    this._gear(x, F, L, col);
    if (f.plaster) { x.save(); x.translate(73, 122); x.rotate(-.25); x.fillStyle = '#e8dcc6'; x.fillRect(-8, -3.2, 16, 6.4); x.fillStyle = '#cdbb9c'; x.fillRect(-3, -3.2, 6, 6.4); x.restore(); }
  }
  _gear(x, F, L, col) {
    const f = this.f, g = f.gear;
    if (g === 'headset') { L('M61 100C54 50 78 26 104 26C136 26 154 54 146 100', '#d9dfe3', 5); L('M61 98C55 52 78 28 104 28C132 28 151 52 146 98', '#7f8a92', 1.4); F('M136 92C150 88 156 100 154 114C152 126 142 128 136 122Z', '#c3cbd1'); F('M142 98C150 98 151 116 143 118Z', '#2b3a44'); L('M144 122C140 142 124 150 108 147', '#aeb7bd', 2.4); F('M112 143L100 142L99 150L111 151Z', '#2b3338'); x.fillStyle = col; x.fillRect(146, 105, 4, 4); }
    else if (g === 'cap') { F('M58 82C54 44 74 24 104 24C136 24 148 48 142 84C120 74 82 74 58 82Z', '#c98a1e'); F('M112 25C138 28 148 50 142 84C136 80 130 78 124 77C128 56 124 38 112 25Z', '#8a5c12'); F('M52 88C64 70 116 66 134 78C122 82 78 84 52 88Z', '#6b480f'); L('M52 88C64 70 116 66 134 78', '#e6b050', 1.6); L('M102 24C94 40 92 56 92 72', '#8a5c12', 1.5); F('M62 62L92 56L116 56L142 60L142 72L116 68L92 68L62 74Z', '#2a2a2a'); for (const [a, w] of [[64, 27], [99, 31]]) { F(`M${a} 56L${a + w - 5} 52L${a + w} 60L${a + w - 3} 72L${a + 5} 74L${a - 2} 66Z`, '#8d8f8c'); F(`M${a + 4} 59L${a + w - 7} 56L${a + w - 4} 62L${a + w - 6} 69L${a + 7} 70L${a + 3} 65Z`, '#27434c'); L(`M${a + 7} 61L${a + w - 11} 58`, '#a9dbe6', 1.8); } }
    else if (g === 'officer') { F('M54 80C50 66 52 58 46 48C66 24 136 22 156 46C150 58 148 68 146 82C122 70 80 70 54 80Z', '#36442f'); F('M118 26C138 28 150 36 156 46C150 58 148 68 146 82C138 78 130 75 124 74C130 56 128 40 118 26Z', '#232d1f'); F('M54 80C52 74 53 70 53 66C78 54 124 54 147 66L146 82C122 70 80 70 54 80Z', '#1c211b'); L('M54 67C80 56 122 56 146 67', '#c9a24a', 2); F('M48 90C58 72 112 66 132 78C118 84 74 84 48 90Z', '#0f1110'); L('M50 88C62 74 110 69 129 78', '#5d645c', 1.6); F('M92 34L98 44L108 36L104 54L98 58L92 54L86 36Z', '#c9a24a'); L('M86 40L78 36M110 40L118 37', '#c9a24a', 2); }
    else if (g === 'plate') { F('M100 60C122 58 142 74 141 100C140 122 132 134 124 142C116 136 112 124 104 118C100 100 98 80 100 60Z', '#6d6a70'); F('M122 62C140 74 142 96 138 118C134 130 128 138 124 142C120 138 118 132 114 126C126 108 128 84 122 62Z', '#45434a'); L('M100 60C98 80 100 100 104 118C112 124 116 136 124 142', '#2a2528', 1.8); L('M103 72C114 70 124 74 132 82M106 110L122 118', '#a9a5a8', 1.4); F('M103 100L112 93L126 97L128 103L114 107Z', '#140708'); F('M107 100L113 96L123 99L124 102L114 104Z', '#ff2b22'); x.fillStyle = '#fff0e4'; x.fillRect(113, 98.5, 5, 2.4); for (const [a, b] of [[107, 66], [130, 84], [134, 110], [124, 134]]) { x.fillStyle = '#c79a3a'; x.beginPath(); x.arc(a, b, 1.8, 0, 7); x.fill(); } }
    else if (g === 'band') { F('M61 84C80 72 118 70 141 82L140 93C118 82 82 84 61 96Z', '#22262b'); L('M61 84C80 72 118 70 141 82', '#5d656c', 1.4); F('M90 75L104 74L104 86L91 86Z', '#b9c0c4'); F('M94 77L100 77L97 84Z', '#c4481d'); F(f.front.slice(0, 0) + 'M80 78L88 62L92 80ZM106 80L114 60L120 82ZM126 86L132 66L138 90ZM66 90L72 68L78 86Z', f.hair); }
    else if (g === 'scope') { L('M145 88C132 80 120 82 116 90', '#8c958a', 3); F('M102 92L126 90L130 106L124 114L106 114L100 106Z', 'rgba(130,190,80,.34)'); L('M102 92L126 90L130 106L124 114L106 114L100 106Z', '#c9d6b0', 1.6); L('M115 94L115 110M106 102L124 102', 'rgba(214,255,160,.85)', 1); F('M138 82L152 84L154 112L142 118L136 108Z', '#3a4238'); x.fillStyle = col; x.fillRect(144, 92, 4, 8); }
    else if (g === 'tank') { F('M52 96C46 46 74 24 104 24C140 24 158 48 150 98L150 128L138 134L140 92C130 78 74 76 62 92L62 132L52 126Z', '#5b5140'); F('M118 25C146 30 158 54 150 98L150 128L138 134L140 92C136 86 132 84 128 82C134 62 130 42 118 25Z', '#3a3327'); F('M60 90C74 72 130 74 142 90L142 82C130 66 72 64 59 82Z', '#23201a'); L('M59 82C72 64 130 66 142 82', '#8f8468', 1.6); F('M86 24L118 24L114 62L90 62Z', '#c98a3a'); L('M90 62L86 24M114 62L118 24', '#2a2620', 1.6); F('M144 88L160 92L160 118L146 122Z', '#262420'); L('M62 128C66 150 78 168 92 172M138 130C132 152 124 164 110 172', '#1d1b17', 4); x.fillStyle = '#e8e0c8'; x.font = '700 13px sans-serif'; x.fillText('05', 94, 48); }
    else if (g === 'goggles') { F('M60 58L82 46L122 46L142 56L143 68L122 60L82 60L60 72Z', '#1d2a30'); for (const [a, w] of [[66, 32], [103, 34]]) { F(`M${a} 48L${a + w - 6} 42L${a + w} 50L${a + w - 3} 64L${a + 6} 67L${a - 2} 60Z`, '#e9eef0'); F(`M${a + 4} 51L${a + w - 8} 46L${a + w - 5} 52L${a + w - 7} 60L${a + 8} 62L${a + 3} 58Z`, '#e07a2a'); L(`M${a + 8} 54L${a + w - 12} 49`, '#ffe2bd', 2); } }
    else if (g === 'fins') { F('M140 86L156 62L160 70L152 122L142 126L137 112Z', '#cfd8dd'); F('M146 90L154 74L149 116L144 118Z', '#2a6f86'); F('M58 88L44 68L42 76L48 118L58 122Z', '#eef3f6'); x.fillStyle = '#2fd6e6'; x.fillRect(145, 98, 3, 12); x.fillRect(49, 98, 3, 10); F('M92 62L97 56L102 62L97 68Z', '#2fd6e6'); }
  }
  _eyes(x, open) {
    const f = this.f; if (f.sos || f.helm) return; const big = f.fem ? 1.22 : f.boy ? 1.25 : f.old ? .74 : .92, dk = f.fem ? '#1c1418' : tone(f.skin, .22);
    const eye = (cx, w, side) => { const cy = 102, h = 7.4 * big, o = open, tl = f.fem ? 1.5 : f.angry ? 2.2 * f.angry : .4, xi = cx - w / 2, xo = cx + w / 2, a = side < 0 ? xo : xi, b = side < 0 ? xi : xo, ya = cy + tl * .8, yb = cy - tl;
      if (o < .25) { x.strokeStyle = dk; x.lineWidth = 2.2; x.beginPath(); x.moveTo(a, ya + 2); x.quadraticCurveTo(cx, cy + h * .75, b, yb + 3); x.stroke(); return; }
      const p = new Path2D(`M${a} ${ya}C${a + (b - a) * .25} ${cy - h * o} ${a + (b - a) * .7} ${cy - h * 1.05 * o} ${b} ${yb}C${a + (b - a) * .8} ${cy + h * .62} ${a + (b - a) * .3} ${cy + h * .72} ${a} ${ya}Z`); x.fillStyle = f.droid ? '#dfeef2' : '#eceae4'; x.fill(p); x.save(); x.clip(p); const r = h * (f.fem || f.boy ? .84 : .74), ix = cx - w * .06, iy = cy - h * .08; x.fillStyle = tone(f.eye, .5); x.beginPath(); x.arc(ix, iy, r, 0, 7); x.fill(); x.fillStyle = f.eye; x.beginPath(); x.arc(ix, iy + r * .28, r * .72, 0, 7); x.fill(); if (f.droid) { x.strokeStyle = '#eaffff'; x.lineWidth = 1; x.beginPath(); x.arc(ix, iy, r * .55, 0, 7); x.stroke(); } x.fillStyle = '#0d0a0c'; x.beginPath(); x.arc(ix, iy, r * .36, 0, 7); x.fill(); x.fillStyle = 'rgba(20,10,20,.38)'; x.fillRect(cx - w, cy - h * 1.3, w * 2, h * .72); x.fillStyle = '#fff'; x.beginPath(); x.arc(ix - r * .36, iy - r * .38, r * .25, 0, 7); x.fill(); x.restore();
      x.strokeStyle = dk; x.lineWidth = f.fem ? 2.7 : 2.2; x.beginPath(); x.moveTo(a, ya); x.bezierCurveTo(a + (b - a) * .25, cy - h * o, a + (b - a) * .7, cy - h * 1.05 * o, b, yb); if (f.fem) x.lineTo(b + (b - a) * .13, yb - 2.2); x.stroke(); x.lineWidth = 1; x.strokeStyle = tone(f.skin, .5); x.beginPath(); x.moveTo(a + (b - a) * .3, cy + h * .74); x.lineTo(a + (b - a) * .8, cy + h * .62); x.moveTo(a + (b - a) * .1, cy - h * .95); x.quadraticCurveTo(cx, cy - h * 1.42, b, cy - h * .86); x.stroke(); };
    eye(79, 16 * (f.fem || f.boy ? 1.06 : 1), -1); if (!f.patch && f.gear !== 'plate') eye(113.5, 19 * (f.fem || f.boy ? 1.06 : 1), 1);
  }
  _mouth(x, m) {
    const f = this.f; if (f.sos || f.helm) return; const cx = 94, cy = 139.5 + (f.boy ? -3 : f.id === 'varg' ? 2 : 0), w = f.fem ? 8.5 : f.boy ? 10 : 11.5, k = { smile: -2.4, calm: 0, stern: 1.8, sneer: 1.2, smirk: -.6, grin: -3.6 }[f.mood] || 0, lift = f.mood === 'smirk' || f.mood === 'sneer' ? -2.6 : 0, lip = f.lips || tone(f.skin, f.fem ? .66 : .56), dk = '#3a1518';
    const yl = cy + k, yr = cy + k + lift; if (m < .12 && f.mood !== 'grin') { x.strokeStyle = f.fem ? '#5c2426' : tone(f.skin, .28); x.lineWidth = 2; x.beginPath(); x.moveTo(cx - w, yl); x.quadraticCurveTo(cx, cy - k * .9 + .5, cx + w, yr); x.stroke(); if (f.fem) { x.strokeStyle = lip; x.lineWidth = 2.6; x.beginPath(); x.moveTo(cx - w * .5, cy + 3.4); x.quadraticCurveTo(cx, cy + 5, cx + w * .5, cy + 3); x.stroke(); } else { x.strokeStyle = tone(f.skin, .66); x.lineWidth = 1.6; x.beginPath(); x.moveTo(cx - w * .4, cy + 6); x.lineTo(cx + w * .4, cy + 5.6); x.stroke(); } return; }
    const o = Math.max(m, f.mood === 'grin' ? .32 : 0) * (f.fem ? 9 : 11), p = new Path2D(`M${cx - w} ${yl}Q${cx} ${cy - 2 - k * .3 - o * .12} ${cx + w} ${yr}Q${cx + w * .5} ${cy + o * 1.15} ${cx} ${cy + o * 1.2}Q${cx - w * .5} ${cy + o * 1.15} ${cx - w} ${yl}Z`); x.fillStyle = dk; x.fill(p); x.save(); x.clip(p); x.fillStyle = '#efe9df'; x.fillRect(cx - w, cy - 6, w * 2, 6 + Math.min(4, o * .42) - 1); if (o > 5) { x.fillStyle = '#b4544f'; x.beginPath(); x.ellipse(cx, cy + o * 1.15, w * .55, o * .42, 0, 0, 7); x.fill(); } x.restore(); x.strokeStyle = f.fem ? lip : tone(f.skin, .34); x.lineWidth = f.fem ? 2.2 : 1.6; x.stroke(p);
  }
  /** talk: 0..1 の口の開き目標 / noise: 0..1 の通信乱れ */
  draw(x, dt, talk, noise = 0, clean = false) {
    this.t += dt; const t = this.t; this.m += (talk - this.m) * Math.min(1, dt * 26); let o = 1; if (t > this.nextBlink) { const b = (t - this.nextBlink) / .16; o = b > 1 ? 1 : Math.abs(b * 2 - 1); if (b > 1) this.nextBlink = t + 1.8 + Math.random() * 3.6; } const { w, h } = this;
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.lo, 0, 0); this._fit(x); this._eyes(x, o); this._mouth(x, this.m); x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.hi, 0, 0); if (clean) return;
    const col = FACE_COL(this.id);
    if (this.f.sos) { x.strokeStyle = col; x.lineWidth = Math.max(1, w / 90); x.beginPath(); for (let i = 0; i <= 48; i++) { const u = i / 48, e = Math.sin(u * Math.PI), a = (Math.sin(u * 40 + t * 23) * .6 + Math.sin(u * 91 - t * 31) * .4) * e * (.06 + this.m * .22) * h; x[i ? 'lineTo' : 'moveTo'](u * w, h * .6 + a); } x.stroke(); noise = Math.max(noise, .34); }
    // 走査線・同期ズレ・砂嵐
    x.fillStyle = 'rgba(0,0,0,.17)'; for (let y = 0; y < h; y += 3) x.fillRect(0, y, w, 1); x.fillStyle = rgba(col, .07); x.fillRect(0, 0, w, h); const sy = (t * .22 % 1) * (h + 40) - 40; x.fillStyle = 'rgba(255,255,255,.05)'; x.fillRect(0, sy, w, 26);
    if (noise > .02) { const n = Math.ceil(noise * 7); for (let i = 0; i < n; i++) { const y = Math.random() * h | 0, s = 3 + Math.random() * h * .1 | 0, d = (Math.random() - .5) * w * .3 * noise; x.drawImage(x.canvas, 0, y, w, s, d, y, w, s); } for (let i = 0; i < noise * 150; i++) { x.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '10,12,14'},${.15 + Math.random() * .5})`; x.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 10 * noise, 1 + (Math.random() * 2 | 0)); } }
  }
}

// ============================================================
// HUD
// ============================================================
const $ = (cls, html = '', tag = 'div') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const actKey = (id, def) => (G.settings && G.settings.keys && G.settings.keys[id]) || def;
const ORDERS = ['自由戦闘', '集中攻撃', '隊長機援護'];
const RANGE = [1600, 700, 1000]; // レーダー半径(形態ごと)
const PKEYS = ['head', 'armL', 'armR', 'legs', 'wings', 'engine'];
const _o = { x: 0, y: 0, z: 0 }, _a = { x: 0, y: 0, z: 0 }, _c = { x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };

export class HUD {
  constructor() {
    const root = this.root = document.getElementById('hud') || document.body.appendChild(Object.assign($(), { id: 'hud' }));
    root.innerHTML = `<div class="h-combat" hidden>
  <div class="h-vig h-low"></div><div class="h-vig h-hurt"></div>
  <canvas class="h-cv"></canvas>
  <section class="h-obj"><header><b></b><time></time></header><ol></ol></section>
  <section class="h-boss"><div class="bn"><b></b><i></i><em></em></div><div class="bar hp"><u></u><s></s><span></span></div><div class="bar ar"><s></s></div></section>
  <section class="h-score"><b class="a">0</b><time>7:00</time><b class="b">0</b></section>
  <div class="h-notes"></div><div class="h-pops"></div>
  <section class="h-radar"><canvas></canvas><div class="rl"><span></span><span></span></div></section>
  <section class="h-wing"><header>僚機<em></em></header><ul></ul></section>
  <section class="h-stat"><div class="sil"></div><div class="g">
    <div class="nm"><b></b><em></em></div>
    <div class="row hp"><label>HP</label><strong></strong><small></small></div><div class="bar hp"><u></u><s></s></div>
    <div class="row ar"><label>装甲</label><strong></strong></div><div class="bar ar"><s></s></div>
    <div class="row en"><label>EN</label><strong></strong></div><div class="bar en"><s></s></div></div></section>
  <section class="h-form"><div class="fi">${[0, 1, 2].map(f => `<span>${formSVG(f)}</span>`).join('')}</div><div class="fl"><kbd></kbd><b></b></div><div class="bar"><s></s></div></section>
  <section class="h-wpn"></section>
</div>
<section class="h-radio" hidden><div class="pt"><canvas></canvas></div><div class="tx"><header><b></b><i></i></header><p></p></div></section>
<div class="h-bars"><i></i><i></i></div><div class="h-cap"><p></p></div><div class="h-banner"></div>
<section class="h-map" hidden></section>`;
    this.fadeEl = document.body.appendChild($('h-fade'));
    const q = s => root.querySelector(s); this.el = { combat: q('.h-combat'), cv: q('.h-cv'), low: q('.h-low'), hurt: q('.h-hurt'), obj: q('.h-obj'), boss: q('.h-boss'), score: q('.h-score'), notes: q('.h-notes'), pops: q('.h-pops'), radar: q('.h-radar canvas'), rl: root.querySelectorAll('.rl span'), wing: q('.h-wing'), stat: q('.h-stat'), form: q('.h-form'), wpn: q('.h-wpn'), radio: q('.h-radio'), cap: q('.h-cap'), bars: q('.h-bars'), banner: q('.h-banner'), map: q('.h-map') };
    this.x = this.el.cv.getContext('2d'); this.rx = this.el.radar.getContext('2d'); this.px = q('.h-radio canvas').getContext('2d');
    this.cache = new Map(); this.shown = false; this.t = 0; this.tick = 0; this.form = -1; this.fr = 0; this.dirs = []; this.hm = 0; this.hk = 0; this.ret = { x: 640, y: 360 }; this.queue = []; this.cur = null; this.faces = {}; this.seen = new Map(); this.rng = 0; this.agl = 0; this.gone = 0; this.lockP = 0; this.lockedAt = 9; this.mapOpen = false; this.capT = 0; this.bigT = 0; this.tile = { cv: Object.assign(document.createElement('canvas'), { width: 1, height: 1 }), n: 0, row: 1e9 };
    this.resize(); addEventListener('resize', () => this.resize()); this._wrows();
  }
  resize() {
    this.w = innerWidth; this.h = innerHeight; const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16; this.k = rem / 16; const low = !G.q || G.q.name === 'LOW'; this.dpr = low ? 1 : Math.min(devicePixelRatio || 1, 1.5); this.qn = G.q && G.q.name;
    const c = this.el.cv; c.width = this.w * this.dpr | 0; c.height = this.h * this.dpr | 0; this.VW = this.w / this.k; this.VH = this.h / this.k; this.s = this.k * this.dpr;
    const R = this.el.radar, n = Math.round(172 * this.k * this.dpr); R.width = R.height = n; const p = this.px.canvas, z = Math.max(1, this.dpr); p.width = Math.round(108 * this.k * z); p.height = Math.round(122 * this.k * z); this.faces = {}; if (this.mapOpen) this._mapBuild();
  }
  /** 値が変わった時だけDOMへ書く */
  set(el, prop, v) { let m = this.cache.get(el); if (!m) this.cache.set(el, m = {}); if (m[prop] === v) return false; m[prop] = v; if (prop === 'text') el.textContent = v; else if (prop === 'sx') el.style.transform = `scaleX(${v})`; else if (prop === 'html') el.innerHTML = v; else if (prop[0] === '.') el.classList.toggle(prop.slice(1), !!v); else el.style[prop] = v; return true; }
  show(v) {
    v = !!v; this.el.combat.hidden = !v; if (v && !this.shown) { this.seen.clear(); this.dirs.length = 0; this.tile.n = 0; this.el.notes.innerHTML = this.el.pops.innerHTML = ''; this.form = -1; this.tick = 0; this.resize(); } if (!v && this.mapOpen) this.toggleMap(false); this.shown = v;
  }

  // ---------------- イベント ----------------
  hurt(src, dmg = 20) { const P = G.player; if (P && src) { const a = Math.atan2(near(src.x, P.pos.x) - P.pos.x, near(src.z, P.pos.z) - P.pos.z); const o = this.dirs.find(d => Math.abs(Math.atan2(Math.sin(d.a - a), Math.cos(d.a - a))) < .3); if (o) { o.t = 1.1; o.p = Math.min(1, o.p + .3); } else { if (this.dirs.length > 5) this.dirs.shift(); this.dirs.push({ a, t: 1.1, p: clamp(dmg / 90, .35, 1) }); } } this.pulse(this.el.hurt, clamp(dmg / 120, .3, .95)); }
  pulse(el, a) { if (el.animate) el.animate([{ opacity: a }, { opacity: 0 }], { duration: 480, easing: 'ease-out' }); }
  hitMark(killed) { this.hm = killed ? .42 : .16; this.hk = !!killed; }
  notice(text, type = 'info') {
    const box = this.el.notes; for (const c of box.children) if (c.dataset.t === text && c.isConnected) { c.remove(); break; } const e = $('n ' + type, `<i></i><span>${esc(text)}</span>`); e.dataset.t = text; box.append(e); while (box.children.length > 3) box.firstChild.remove(); setTimeout(() => e.classList.add('out'), type === 'warn' ? 3200 : 2600); setTimeout(() => e.remove(), type === 'warn' ? 3500 : 2900);
  }
  pop(text) { const box = this.el.pops, e = $('p', `<span>${esc(text)}</span>`); box.prepend(e); while (box.children.length > 4) box.lastChild.remove(); setTimeout(() => e.classList.add('out'), 1900); setTimeout(() => e.remove(), 2200); }
  /** 対戦スコア {a,b,left} / null で消す。a=自チーム */
  score(o) { const e = this.el.score; this.set(e, '.on', !!o); if (!o) return; this.set(e.children[0], 'text', String(o.a)); this.set(e.children[2], 'text', String(o.b)); this.set(e.children[1], 'text', `${o.left / 60 | 0}:${pad(o.left % 60, 2)}`); }
  /** 惑星間ワープ: 星が流れる画面を出し、暗くなった所で cb(地形の作り直し)を呼ぶ。cb なしなら到着側だけを見せる */
  warp(pl, cb) {
    if (this.wEl) this.wEl.remove(); const e = this.wEl = document.createElement('div'), c = document.createElement('canvas'), x = c.getContext('2d'), W = c.width = 480, H = c.height = Math.round(480 * innerHeight / innerWidth), n = 170, P = Array.from({ length: n }, () => [Math.random() * 6.283, Math.random(), .3 + Math.random() * .7]), t0 = performance.now(), A = cb ? 1100 : 0; e.className = 'warp'; e.innerHTML = `<p><small>${pl.en}</small><b>惑星 ${pl.name}</b><span>${pl.type}</span></p>`; e.prepend(c); document.body.appendChild(e); G.audio.sfx('launch', null, .8); let went = !cb, t1 = cb ? 0 : t0, last = t0;
    const f = now => { if (this.wEl !== e) return; if (!went && now - t0 > A) { went = true; x.fillStyle = '#eaf6ff'; x.fillRect(0, 0, W, H); requestAnimationFrame(() => { try { cb(); } catch (q) { console.error(q); } t1 = performance.now(); }); requestAnimationFrame(f); return; } const dt = Math.min(.05, (now - last) / 1000); last = now; if (went && !t1) { requestAnimationFrame(f); return; } const k = went ? Math.max(0, 1 - (now - t1) / 900) : Math.min(1, (now - t0) / A); if (went && k <= 0) { e.remove(); this.wEl = null; return; } if (went) e.style.opacity = Math.min(1, k * 1.6); x.fillStyle = `rgba(3,8,20,${went ? .5 : .32})`; x.fillRect(0, 0, W, H); x.lineCap = 'round'; for (const s of P) { const v = .15 + k * 2.6; s[1] += dt * v * (s[1] + .08); if (s[1] > 1) { s[1] = .02 + Math.random() * .1; s[0] = Math.random() * 6.283; } const R = W * .75, a = s[1] * R, b = Math.max(0, s[1] - .02 - k * .22 * s[1]) * R, C = Math.cos(s[0]), Q = Math.sin(s[0]); x.strokeStyle = `rgba(${170 + 80 * s[2] | 0},${215 + 30 * s[2] | 0},255,${s[2]})`; x.lineWidth = .6 + s[1] * 2.2; x.beginPath(); x.moveTo(W / 2 + C * b, H / 2 + Q * b); x.lineTo(W / 2 + C * a, H / 2 + Q * a); x.stroke(); } requestAnimationFrame(f); };
    requestAnimationFrame(f);
  }
  fade(col = '#000', sec = .5, back = false) { const e = this.fadeEl; e.style.background = col; const on = !back && +getComputedStyle(e).opacity < .5 || back; clearTimeout(this.fT); if (e._a) e._a.cancel(); const to = back ? 0 : on ? 1 : 0; e.style.opacity = to; e._a = e.animate(back ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1 - to }, { opacity: to }], { duration: sec * 1000, easing: 'ease-in-out' }); return new Promise(r => { this.fT = setTimeout(r, sec * 1000); }); }
  /** 映画字幕。空文字で消す。シネマ中は上下の黒帯も出す */
  caption(text) { const e = this.el.cap, p = e.firstChild; clearTimeout(this.cT); if (!text) { e.classList.remove('on'); return; } p.textContent = text; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); this.cT = setTimeout(() => e.classList.remove('on'), 2200 + text.length * 130); }
  letterbox(v) { this.el.bars.classList.toggle('on', !!v); }
  hideBanner() { const e = this.el.banner; if (e) e.className = 'h-banner'; }
  banner(title, sub = '', type = 'mission') { if (G.cut && G.cut.k === 3) { G.cut.bn = [title, sub, type]; return; } this.lastB = [title, sub, type];
    const e = this.el.banner; clearTimeout(this.bT); const lab = { mission: 'OPERATION', boss: 'WARNING', win: 'MISSION COMPLETE', fail: 'MISSION FAILED' }[type]; e.className = 'h-banner'; void e.offsetWidth; const chars = [...String(title)].map((c, i) => `<span style="--i:${i}">${c === ' ' ? '&nbsp;' : esc(c)}</span>`).join('');
    e.innerHTML = `<div class="bd"></div><div class="bt"><small>${lab}</small><h1 class="${[...String(title)].length > 14 ? 'long' : ''}">${chars}</h1><hr><p>${esc(sub)}</p></div>`; e.className = `h-banner on ${type}`; this.bT = setTimeout(() => { e.classList.add('out'); this.bT = setTimeout(() => { e.className = 'h-banner'; e.innerHTML = ''; }, 420); }, { mission: 3600, boss: 4000, win: 4600, fail: 4200 }[type] || 3600);
    if (G.audio && type === 'boss') G.audio.sfx('alarm');
  }

  // ---------------- 無線 ----------------
  radio(who, text) { if (this.queue.length > 6) this.queue.shift(); this.queue.push({ who, text: String(text) }); }
  clearRadio() { this.queue.length = 0; this.cur = null; this.gone = 0; this.el.radio.hidden = true; this.el.radio.className = 'h-radio'; if (G.audio && G.audio.hush) G.audio.hush(); }
  _radio(dt) {
    if (G.cut && G.cut.k === 3) return;
    const e = this.el.radio; if ((this.rT = (this.rT || 0) - dt) <= 0) { this.rT = .25; const o = this.el.obj, y = Math.round(Math.max(122, o.classList.contains('on') ? o.offsetTop + o.offsetHeight + 14 : 0)); if (y !== this.rY) { this.rY = y; e.style.top = y + 'px'; } } if (this.gone > 0) { this.gone -= dt; if (this.gone <= 0 && !this.cur) { e.hidden = true; e.className = 'h-radio'; } }
    if (!this.cur) { if (!this.queue.length || this.gone > .12) return; const m = this.cur = this.queue.shift(), sp = SPEAKERS[m.who] || SPEAKERS.sos, foe = ['varg', 'raven', 'enemy'].includes(m.who); m.t = 0; m.n = 0; m.len = m.text.length; m.foe = foe; m.dur = m.len / 24 + 1.5 + m.len * .045; m.next = 0; m.talk = 0; m.pt = 9;
      const [ttl, ...nm] = sp.name.split(' '); e.querySelector('header b').textContent = nm.length ? nm.join(' ') : ttl; e.querySelector('header i').textContent = nm.length ? ttl : m.who === 'sos' ? '発信者不明' : m.who === 'enemy' ? '敵回線 傍受' : '第七特務隊'; e.querySelector('p').textContent = ''; e.style.setProperty('--sp', sp.col); e.hidden = false; e.className = 'h-radio'; void e.offsetWidth; e.className = `h-radio on${foe ? ' foe' : ''}${m.who === 'sos' ? ' sos' : ''}`; if (G.audio) { G.audio.sfx('radio'); if (G.audio.say) G.audio.say(m.who, m.text); }
      m.face = this.faces[m.who] || (this.faces[m.who] = new Portrait(m.who, this.px.canvas.width, this.px.canvas.height)); }
    const m = this.cur; m.t += dt; const n = Math.min(m.len, Math.floor(Math.max(0, m.t - .18) * 24)); if (n !== m.n) { m.n = n; e.querySelector('p').textContent = m.text.slice(0, n); if (!/[、。…!?\s]/.test(m.text[n - 1] || '。')) m.talk = .35 + Math.random() * .65; else m.talk = 0; }
    m.pt += dt; if (m.pt > (this.qn === 'LOW' ? .083 : .05)) { const st = m.t < .32 ? 1 - m.t / .32 : 0, gl = m.foe && Math.random() < .07 ? .4 : Math.random() < .012 ? .3 : 0, sp = n < m.len ? m.talk * (.45 + .55 * Math.abs(Math.sin(m.t * 15))) : 0; m.face.draw(this.px, m.pt, sp, Math.max(st, gl)); m.pt = 0; }
    if (m.t > m.dur) { this.cur = null; if (this.queue.length) this.gone = .14; else { e.classList.add('out'); this.gone = .3; } }
  }

  // ---------------- 毎フレーム ----------------
  update(dt) {
    this.t += dt; const ov = !!(G.ui && G.ui.isOpen); const cu = !!G.cut, fv = !!G.fpvOn; if (cu !== this.cu) { this.cu = cu; this.root.classList.toggle('cut', cu); } if (fv !== this.fv) { this.fv = fv; this.root.classList.toggle('fpv', fv); } if (ov !== this.ov) { this.ov = ov; this.root.classList.toggle('under', ov); } this._radio(dt); if (G.q && G.q.name !== this.qn) this.resize(); if (!this.shown) return; const P = G.player; if (!P) return;
    if (P.form !== this.form && P.form < 3) { this.form = P.form; this.col = COL.form[P.form]; this.el.combat.dataset.f = P.form; this.root.style.setProperty('--c', this.col); this.tick = 0; this.tile.n = 0; }
    this.tick -= dt; if (this.tick <= 0) { this.tick = .125; this._slow(P); if (this.mapOpen) this._mapDraw(); }
    this._fast(P, dt); this.fr++; this.acc = (this.acc || 0) + dt; if (this.qn === 'LOW' && this.fr % (G.fps < 38 ? 3 : 2)) return; const d = this.acc; this.acc = 0; if (!this.mapOpen) this._draw(P, d);
  }
  _fast(P) { // 滑らかさが要る計器だけ
    const w = P.weapons[P.wi], rows = this.wr; for (let i = 0; i < 5; i++) { const s = P.weapons[i], r = rows[i]; if (!s) continue; this.set(r.bar, 'sx', (s.rel > 0 ? clamp(1 - s.rel / Math.max(.05, s.d.rel), 0, 1) : s.d.kind === 'melee' ? clamp(1 - s.cd * s.d.rps, 0, 1) : s.ammo / s.d.mag).toFixed(2)); }
    const mt = P.rig && P.rig.morphing ? P.rig.mt : 1; this.set(this.el.form.lastElementChild.firstChild, 'sx', mt.toFixed(2)); this.set(this.el.form, '.morph', mt < 1); this.set(this.gEN || (this.gEN = this.el.stat.querySelector('.bar.en s')), 'sx', (P.energy / 100).toFixed(2)); return w;
  }
  _wrows() { this.el.wpn.innerHTML = '<ol>' + [1, 2, 3, 4, 5].map(i => `<li><i>${i}</i><div class="ic"></div><div class="nm"><small></small><b></b></div><div class="am"><strong></strong><em></em></div><div class="bar"><s></s></div></li>`).join('') + '</ol>'; this.wr = [...this.el.wpn.querySelectorAll('li')].map(li => ({ li, ic: li.querySelector('.ic'), code: li.querySelector('small'), nm: li.querySelector('b'), am: li.querySelector('strong'), rs: li.querySelector('em'), bar: li.querySelector('s') })); }
  _slow(P) { // 8Hz
    const E = this.el, S = E.stat, q = this.sq || (this.sq = { sil: S.querySelector('.sil'), nm: S.querySelector('.nm b'), st: S.querySelector('.nm em'), hp: S.querySelector('.row.hp strong'), mx: S.querySelector('.row.hp small'), hb: S.querySelector('.bar.hp s'), hu: S.querySelector('.bar.hp u'), ar: S.querySelector('.row.ar strong'), ab: S.querySelector('.bar.ar s'), en: S.querySelector('.row.en strong') }), hk = clamp(P.hp / P.maxHp, 0, 1);
    this.agl = P.pos.y - (G.world ? G.world.height(P.pos.x, P.pos.z) : 0) - (P.foot || 0); this.rng = this._range(P);
    // 機体状態
    if (this.set(q.sil, 'html', formSVG(this.form < 0 ? 0 : this.form))) { this.sp = {}; for (const e of q.sil.querySelectorAll('path')) this.sp[e.dataset.p] = e; }
    const fr = G.save && FMAP[G.save.cur]; this.set(q.nm, 'text', fr ? fr.name : P.name || ''); this.set(q.st, 'text', P.boosting ? 'BOOST' : P.form === 0 ? 'AIR' : P.ground ? 'GROUND' : 'HOVER');
    this.set(q.hp, 'text', String(Math.max(0, Math.ceil(P.hp)))); this.set(q.mx, 'text', '/' + Math.round(P.maxHp)); this.set(q.hb, 'sx', hk.toFixed(3)); this.set(q.hu, 'sx', hk.toFixed(3)); this.set(q.ar, 'text', String(Math.ceil(P.armor))); this.set(q.ab, 'sx', (P.maxArmor ? clamp(P.armor / P.maxArmor, 0, 1) : 0).toFixed(3)); this.set(q.en, 'text', String(Math.round(P.energy))); this.set(S, '.low', hk < .3); this.set(S, '.mid', hk >= .3 && hk < .55); this.set(S, '.enlow', P.energy < 18); this.set(S, '.arout', P.armor <= 0); this.set(E.low, '.on', hk < .3 && !P.dead);
    for (const k of PKEYS) { const v = P.pbroken[k] ? 0 : P.pmax[k] ? P.parts[k] / P.pmax[k] : 1; const c = v <= 0 ? 'x' : v < .35 ? 'r' : v < .7 ? 'y' : ''; if (this.sp[k]._c !== c) { this.sp[k]._c = c; this.sp[k].setAttribute('class', c); } } { const c = hk < .3 ? 'r' : hk < .55 ? 'y' : ''; if (this.sp.torso._c !== c) { this.sp.torso._c = c; this.sp.torso.setAttribute('class', c); } }
    // 形態
    [...E.form.firstElementChild.children].forEach((e, i) => this.set(e, '.on', i === this.form)); const fl = E.form.children[1]; this.set(fl.firstChild, 'text', keyName(actKey('form', 'KeyF'))); this.set(fl.lastChild, 'text', P.rig && P.rig.morphing ? '変形中' : FORM_NAME[this.form]);
    // 武器
    for (let i = 0; i < 5; i++) { const s = P.weapons[i], r = this.wr[i]; this.set(r.li, '.none', !s); this.set(r.li, '.on', i === P.wi); if (!s) { this.set(r.nm, 'text', '—'); this.set(r.code, 'text', ''); this.set(r.am, 'text', ''); this.set(r.rs, 'text', ''); this.set(r.ic, 'html', ''); continue; } const d = s.d, sp = d.name.indexOf(' '), ml = d.kind === 'melee'; this.set(r.code, 'text', d.name.slice(0, sp)); this.set(r.nm, 'text', d.name.slice(sp + 1)); this.set(r.ic, 'html', weaponSVG(d.cat)); this.set(r.am, 'text', ml ? (this.form === 1 ? '∞' : '—') : s.rel > 0 ? 'RLD' : String(s.ammo)); this.set(r.rs, 'text', ml ? (this.form === 1 ? '格闘' : '人型専用') : s.res < 0 ? '予備 ∞' : '予備 ' + s.res); this.set(r.li, '.rel', s.rel > 0); this.set(r.li, '.out', !ml && s.ammo <= 0 && s.res === 0); this.set(r.li, '.lock', ml && this.form !== 1); this.set(r.li, '.few', !ml && s.rel <= 0 && s.ammo <= Math.ceil(d.mag * .25)); this.set(r.li, '.up', d.heavy && this.form === 2); }
    // 目標
    const M = G.mission; this.set(E.obj, '.on', !!M); if (M) { this.set(E.obj.querySelector('b'), 'text', M.name || '自由出撃'); const s = Math.floor(M.time || 0); this.set(E.obj.querySelector('time'), 'text', pad(s / 60 | 0, 2) + ':' + pad(s % 60, 2)); this.set(E.obj.querySelector('ol'), 'html', (M.objs || []).filter(o => !o.hide && !M.pvp).map(o => `<li class="${o.done ? 'done' : ''}"><i></i>${esc(o.text)}</li>`).join('')); }
    if (M && M.pvp) { const t = P.team || 0; this.score({ a: M.score[t], b: M.score[1 - t], left: Math.max(0, M.left) }); } else this.score(null);
    // ボス
    const B = M && M.boss && !M.boss.dead ? M.boss : null; this.set(E.boss, '.on', !!B); if (B) { const k = clamp(B.hp / B.maxHp, 0, 1), om = B.boss === 'omega', ph = om ? (k > .66 ? 1 : k > .33 ? 2 : 3) : k > .5 ? 1 : 2; this.set(E.boss.querySelector('b'), 'text', B.name); this.set(E.boss.querySelector('i'), 'text', B.bd ? B.bd.sub : ''); this.set(E.boss.querySelector('em'), 'text', `PHASE ${ph}/${om ? 3 : 2}`); this.set(E.boss.querySelector('.hp s'), 'sx', k.toFixed(3)); this.set(E.boss.querySelector('.hp u'), 'sx', k.toFixed(3)); this.set(E.boss.querySelector('.ar s'), 'sx', (B.maxArmor ? clamp(B.armor / B.maxArmor, 0, 1) : 0).toFixed(3)); this.set(E.boss.querySelector('.hp span'), 'html', om ? '<q style="left:33%"></q><q style="left:66%"></q>' : '<q style="left:50%"></q>'); this.set(E.boss, '.rage', ph > 1); }
    this._wing(P); this._radar(P);
  }
  _wing(P) {
    for (const u of G.units) if (u !== P && u.team === P.team && (u.kind === 'ally' || u.remote)) { let o = this.seen.get(u.name); if (!o) this.seen.set(u.name, o = {}); o.u = u; } const W = this.el.wing; this.set(W, '.on', this.seen.size > 0); if (!this.seen.size) return; let h = ''; for (const [n, o] of this.seen) { const u = o.u, dead = u.dead || u.gone, k = dead ? 0 : clamp(u.hp / u.maxHp, 0, 1); h += `<li class="${dead ? 'x' : k < .35 ? 'r' : ''}"><b>${esc(n)}</b><em>${dead ? '離脱' : u.tgt && !u.tgt.dead ? '交戦' : '追従'}</em><span>${dead ? '——' : km(Math.round(dist2({ x: near(u.pos.x, P.pos.x), z: near(u.pos.z, P.pos.z) }, P.pos) / 10) * 10)}</span><div class="bar"><s style="transform:scaleX(${k.toFixed(2)})"></s></div></li>`; } this.set(W.querySelector('ul'), 'html', h); this.set(W.querySelector('em'), 'text', G.net && G.net.playing ? 'ONLINE' : ORDERS[G.order || 0]);
  }
  /** 照準方向の実測距離(ロック中は目標まで) */
  _range(P) { if (P.lock && !P.lock.dead) return P.pos.distanceTo(P.lock.pos); const W = G.world; if (!W) return 0; const pi = P.form === 0 ? P.pitch : P.aim, sx = Math.sin(P.yaw) * Math.cos(pi), sy = Math.sin(pi), sz = Math.cos(P.yaw) * Math.cos(pi); for (let d = 12; d < 1500; d *= 1.09) if (P.pos.y + 2 + sy * d < W.height(P.pos.x + sx * d, P.pos.z + sz * d)) return d; return 0; }

  // ============================================================
  // Canvas: 照準・計器・マーカー
  // ============================================================
  /** ワールド座標 → 仮想px。z = 視線方向の距離(負なら背後) */
  proj(x, y, z, o) { const e = this.me, p = this.mp, X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = -(e[2] * x + e[6] * y + e[10] * z + e[14]), w = Math.abs(Z) < .01 ? .01 : Z; o.z = Z; o.x = this.VW / 2 + p[0] * X / Math.abs(w) * this.VW / 2; o.y = this.VH / 2 - p[5] * Y / Math.abs(w) * this.VH / 2; o.s = p[5] * this.VH / 2 / Math.abs(w); return o; }
  /** 暗い縁取り+本線。明るい空や雪原でも読める */
  st(c, w = 1.5) { const x = this.x; x.lineWidth = w + 2.2; x.strokeStyle = COL.dark; x.stroke(); x.lineWidth = w; x.strokeStyle = c; x.stroke(); }
  tx(s, X, Y, c, size = 11, al = 'left', wt = 600, jp = false) { const x = this.x, f = `${wt} ${size}px ${jp ? JP : NUM}`; if (this._f !== f) { x.font = f; this._f = f; } if (this._al !== al) { x.textAlign = al; this._al = al; } if (this.qn === 'LOW') { x.fillStyle = 'rgba(2,7,9,.92)'; x.fillText(s, X + 1, Y + 1); x.fillText(s, X - 1, Y); } else { x.lineWidth = 3; x.lineJoin = 'round'; x.strokeStyle = 'rgba(2,7,9,.78)'; x.strokeText(s, X, Y); x.lineJoin = 'miter'; } x.fillStyle = c; x.fillText(s, X, Y); }
  /** 計器の下敷き。雪原や空の上でも数字が沈まない */
  pl(X, Y, w, h, a = .4) { this.x.fillStyle = `rgba(5,12,15,${a})`; this.x.fillRect(X, Y, w, h); }
  /** DOMパネルが占める領域か(仮想px) */
  _zone(a, b) { const W = this.VW, H = this.VH; return a > W - 215 && b < 312 || a < 392 && b > H - 200 || a > W - 300 && b > H - 200 || a < 345 && b < 112 || this.cur && a < 460 && b < (this.rY || 122) + 150 && b > 105 || Math.abs(a - W / 2) < 215 && b < 74; }
  /** 文字の重なりを避ける。空いていれば場所を取って true */
  /** 照準環と左右の数字(EN・残弾)の帯。ここへ距離や名前は書かない */
  // 名札を置けない所: 自機の上・右の僚機欄・上の方位計
  _nb(a, b) { const m = this.slf, W = this.VW, H = this.VH; return !!m && Math.abs(a - m[0]) < m[2] + 24 && Math.abs(b - m[1]) < m[3] + 16 || a > W - 215 && b < 325 || b < 72 && Math.abs(a - W / 2) < 235 || a > W - 300 && b > H - 200 || a < 385 && b > H - 160; }
  _rz(a, b) { return !!this.ret && Math.abs(a - this.ret.x) < 158 && Math.abs(b - this.ret.y) < 88; }
  _free(a, b, w, h) { const L = this.occ; for (const o of L) if (Math.abs(o[0] - a) < (o[2] + w) / 2 && Math.abs(o[1] - b) < (o[3] + h) / 2) return false; L.push([a, b, w, h]); return true; }
  ln(...a) { const x = this.x; for (let i = 0; i < a.length; i += 4) { x.moveTo(a[i], a[i + 1]); x.lineTo(a[i + 2], a[i + 3]); } }
  _draw(P, dt) {
    const x = this.x, C = G.camera, W = this.VW, H = this.VH, c = this.col, mx = W / 2, my = H / 2; x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, this.el.cv.width, this.el.cv.height); x.setTransform(this.s, 0, 0, this.s, 0, 0); x.lineCap = 'butt'; x.lineJoin = 'miter'; x.textBaseline = 'middle'; this._f = this._al = ''; if (P.dead || !C) return;
    C.updateMatrixWorld(); this.me = C.matrixWorldInverse.elements; this.mp = C.projectionMatrix.elements; const w = P.weapons[P.wi], f = this.form;
    // 照準点: player.js の aimPt(偏差込み)。無ければ機首方向
    if (P.aimPt) this.proj(P.aimPt.x, P.aimPt.y, P.aimPt.z, _a); else { const p = f === 0 ? P.pitch : P.aim, k = Math.cos(p) * 500; this.proj(P.pos.x + Math.sin(P.yaw) * k, P.pos.y + 3 + Math.sin(p) * 500, P.pos.z + Math.cos(P.yaw) * k, _a); } if (_a.z < 1) { _a.x = mx; _a.y = my; } const r = this.ret; r.x = damp(r.x, clamp(_a.x, 60, W - 60), 24, dt); r.y = damp(r.y, clamp(_a.y, 60, H - 60), 24, dt);
    this.lockedAt = P.lock && P.lockT >= 1 ? this.lockedAt + dt : 0; this.hm = Math.max(0, this.hm - dt); this.pw = w;
    this._compass(P, c, mx);
    if (f === 0) this._fighter(P, c, mx, my, w); else if (f === 1) this._mech(P, c, w); else this._quad(P, c, w);
    this.occ = []; { this.proj(P.pos.x, P.pos.y + 1, P.pos.z, _o); this.slf = _o.z > 1 && !P.fpv ? [_o.x, _o.y, clamp(5.2 * _o.s, 26, 150), clamp(6.4 * _o.s, 26, 210)] : null; } if (P.lock && !P.lock.dead) { this.proj(near(P.lock.pos.x, P.pos.x), P.lock.pos.y, near(P.lock.pos.z, P.pos.z), _o); if (_o.z > 1) this.occ.push([_o.x + 80, _o.y, 230, 60]); } this._marks(P, W, H); this._units(P, W, H); if (P.lock && !P.lock.dead) this._lock(P, W, H, w); this._warn(P, mx, my, dt); this._hit(r);
  }
  // ---------- 方位テープ ----------
  _compass(P, c, mx) {
    const x = this.x, h = heading(P.yaw), y = 30, HW = 190, px = HW / 48; x.beginPath(); for (let d = Math.ceil((h - 48) / 5) * 5; d <= h + 48; d += 5) { const X = mx + (d - h) * px, m = d % 15 === 0, a = Math.abs(d - h); if (a > 46) continue; if (a > 5 || true) this.ln(X, y, X, y + (m ? 8 : 4)); } this.pl(mx - 198, 17, 396, 41, .46); this.st(c, 1.2); for (let d = Math.ceil((h - 46) / 15) * 15; d <= h + 46; d += 15) { const n = ((d % 360) + 360) % 360, X = mx + (d - h) * px; if (n % 30 === 0 || n % 45 === 0) { const L = { 0: '北', 45: '北東', 90: '東', 135: '南東', 180: '南', 225: '南西', 270: '西', 315: '北西' }[n]; if (Math.abs(X - mx) > 26) this.tx(L || pad(n, 3), X, y + 17, L ? COL.white : c, L ? 11 : 10, 'center', 600, !!L); } }
    x.fillStyle = 'rgba(3,9,11,.6)'; x.fillRect(mx - 21, y + 10, 42, 17); x.beginPath(); x.rect(mx - 21, y + 10, 42, 17); x.moveTo(mx - 5, y - 6); x.lineTo(mx, y - 1); x.lineTo(mx + 5, y - 6); this.st(c, 1.2); this.tx(pad(h % 360, 3), mx, y + 19, COL.white, 12, 'center', 700);
    const mk = (p, col, up) => { const b = bearing(near(p.x, P.pos.x) - P.pos.x, near(p.z, P.pos.z) - P.pos.z); let d = b - h; d = ((d + 540) % 360) - 180; const X = mx + clamp(d * px, -HW - 6, HW + 6), s = Math.abs(d * px) > HW ? Math.sign(d) : 0; x.beginPath(); if (s) { x.moveTo(X, y); x.lineTo(X + s * 7, y + 4); x.lineTo(X, y + 8); } else if (up) { x.moveTo(X, y - 1); x.lineTo(X - 4, y - 8); x.lineTo(X + 4, y - 8); } else { x.moveTo(X, y - 2); x.lineTo(X - 4, y - 6); x.lineTo(X, y - 10); x.lineTo(X + 4, y - 6); } x.closePath(); x.fillStyle = col; x.strokeStyle = COL.dark; x.lineWidth = 1.5; x.stroke(); x.fill(); };
    if (G.mission) for (const m of G.mission.marks) mk(m, m.type === 'target' ? COL.enemy : m.type === 'ally' ? COL.ally : COL.goal, true); if (G.waypoint) mk(G.waypoint, COL.goal, true); if (P.lock && !P.lock.dead) mk(P.lock.pos, COL.white, false);
  }
  // ---------- 戦闘機: ピッチラダー+テープ ----------
  _fighter(P, c, mx, my, w) {
    const x = this.x, r = this.ret, fp = P.fpv; const ph = this.mp[5] * this.VH / 2, py = fp ? my : r.y * .0 + my - 6; // 1rad あたりの画素
    x.save(); x.beginPath(); x.rect(mx - 250, my - 150, 500, 300); x.clip(); x.translate(mx, py); x.rotate(P.roll * (fp ? .85 : .55)); const HWL = fp ? 150 : 118; x.globalAlpha = fp ? .95 : .62;
    for (let d = -60; d <= 60; d += 10) { const Y = Math.tan((P.pitch - d * D2R)) * ph * (fp ? 1 : .8); if (Math.abs(Y) > 142) continue; x.beginPath(); const g = 66, l = d === 0 ? HWL + 30 : HWL; if (d >= 0) this.ln(-l, Y, -g, Y, g, Y, l, Y); else for (let i = 0; i < 4; i++) { const a = g + (l - g) * i / 4; this.ln(-a - (l - g) * .15, Y, -a, Y, a, Y, a + (l - g) * .15, Y); } if (d) { const k = d > 0 ? 6 : -6; this.ln(-l, Y, -l, Y + k, l, Y, l, Y + k); } this.st(c, d === 0 ? 1.6 : 1.2); if (d) { this.tx(String(Math.abs(d)), -l - 6, Y, c, 10, 'right'); this.tx(String(Math.abs(d)), l + 6, Y, c, 10, 'left'); } }
    x.restore(); this._f = this._al = '';
    // ロール目盛
    x.beginPath(); for (const a of [-60, -45, -30, -15, 0, 15, 30, 45, 60]) { const q = (a - 90) * D2R, R = 176, l = a % 30 ? 5 : 9; this.ln(mx + Math.cos(q) * R, my + Math.sin(q) * R, mx + Math.cos(q) * (R + l), my + Math.sin(q) * (R + l)); } this.st(c, 1.1); { const q = -Math.PI / 2 + clamp(P.roll, -1.05, 1.05), R = 173; x.beginPath(); x.moveTo(mx + Math.cos(q) * R, my + Math.sin(q) * R); x.lineTo(mx + Math.cos(q - .035) * (R - 9), my + Math.sin(q - .035) * (R - 9)); x.lineTo(mx + Math.cos(q + .035) * (R - 9), my + Math.sin(q + .035) * (R - 9)); x.closePath(); x.fillStyle = c; x.fill(); }
    // 速度ベクトル
    const v = P.vel, L = Math.hypot(v.x, v.y, v.z) || 1; this.proj(P.pos.x + v.x / L * 800, P.pos.y + v.y / L * 800, P.pos.z + v.z / L * 800, _o); if (_o.z > 0 && L > 8) { const a = clamp(_o.x, mx - 220, mx + 220), b = clamp(_o.y, my - 140, my + 140); x.beginPath(); x.arc(a, b, 5, 0, TAU); this.ln(a - 14, b, a - 5, b, a + 5, b, a + 14, b, a, b - 11, a, b - 5); this.st(c, 1.4); }
    this._tape(mx - 288, my, P.spd * 3.6, 20, 100, -1, 'km/h', c, P.st.fly * 3.6); this._tape(mx + 288, my, P.pos.y, 10, 50, 1, 'm', c); const low = this.agl < 45; this.tx('対地', mx + 292, my + 128, low ? COL.warn : c, 10, 'left', 600, true); this.tx(pad(this.agl, 3), mx + 320, my + 128, low ? COL.warn : COL.white, 13, 'left', 700); this.tx((v.y >= 0 ? '▲' : '▼') + pad(Math.abs(v.y), 2), mx + 292, my - 128, c, 11);
    this.tx('M ' + (Math.max(0, P.spd) / 340).toFixed(2), mx - 292, my + 128, c, 11, 'right'); if (P.boosting) this.tx('A/B', mx - 292, my + 145, COL.warn, 12, 'right', 700);
    this._gun(r, c, w, P); if (low && v.y < -9 && this.t % .4 < .26) { this.tx('PULL UP', mx, my + 96, COL.red, 19, 'center', 800); }
  }
  _tape(X, Y, v, st, mj, side, unit, c, lim) {
    const x = this.x, HH = 108, k = 34 / mj * (mj / 50 > 1 ? 1.35 : 1); this.pl(side < 0 ? X - 62 : X, Y - HH, 62, HH * 2, .36); x.save(); x.beginPath(); x.rect(side < 0 ? X - 66 : X - 8, Y - HH, 74, HH * 2); x.clip(); x.beginPath(); for (let a = Math.ceil((v - HH / k) / st) * st; a <= v + HH / k; a += st) { if (a < 0) continue; const y = Y - (a - v) * k, m = a % mj === 0; this.ln(X, y, X + side * (m ? 11 : 6), y); } this.ln(X, Y - HH, X, Y + HH); this.st(c, 1.2); for (let a = Math.ceil((v - HH / k) / mj) * mj; a <= v + HH / k; a += mj) { const y = Y - (a - v) * k; if (a < 0 || Math.abs(y - Y) < 15) continue; this.tx(String(Math.round(a)), X + side * 15, y, c, 10, side < 0 ? 'right' : 'left'); } if (lim) { const y = Y - (lim - v) * k; if (Math.abs(y - Y) < HH) { x.fillStyle = COL.warn; x.fillRect(X - 5, y - 1, 5, 2); } } x.restore(); this._f = this._al = '';
    x.beginPath(); if (side < 0) { x.moveTo(X, Y); x.lineTo(X - 8, Y - 11); x.lineTo(X - 62, Y - 11); x.lineTo(X - 62, Y + 11); x.lineTo(X - 8, Y + 11); } else { x.moveTo(X, Y); x.lineTo(X + 8, Y - 11); x.lineTo(X + 62, Y - 11); x.lineTo(X + 62, Y + 11); x.lineTo(X + 8, Y + 11); } x.closePath(); x.fillStyle = 'rgba(3,10,12,.78)'; x.fill(); this.st(c, 1.3); this.tx(String(Math.max(0, Math.round(v))), X + side * 13, Y + .5, COL.white, 15, side < 0 ? 'right' : 'left', 700); this.tx(unit, X + side * 66, Y + 21, c, 9, side < 0 ? 'left' : 'right');
  }
  // ---------- 照準(武器ごと) ----------
  _gun(r, c, w, P) {
    const x = this.x, d = w && w.d, k = d ? d.kind : 'bolt', X = r.x, Y = r.y, hot = P.lock && P.lockT >= 1, cc = hot ? COL.white : c; x.beginPath(); x.arc(X, Y, 1.6, 0, TAU); x.fillStyle = COL.dark; x.lineWidth = 2; x.strokeStyle = COL.dark; x.stroke(); x.fillStyle = cc; x.fill(); x.beginPath();
    if (k === 'missile') { x.arc(X, Y, 46, 0, TAU); this.st(c, 1.1); x.beginPath(); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; this.ln(X + Math.cos(a) * 46, Y + Math.sin(a) * 46, X + Math.cos(a) * 54, Y + Math.sin(a) * 54); } this.st(c, 1.6); if (P.lock) { x.beginPath(); x.arc(X, Y, 50, -Math.PI / 2, -Math.PI / 2 + TAU * P.lockT); this.st(hot ? COL.red : COL.warn, 2.4); } }
    else if (d && d.snipe) { this.ln(X - 90, Y, X - 8, Y, X + 8, Y, X + 90, Y, X, Y + 8, X, Y + 78); for (let i = 1; i < 6; i++) this.ln(X - 5 + i * .5, Y + i * 13, X + 5 - i * .5, Y + i * 13, X - i * 15, Y - 3, X - i * 15, Y + 3, X + i * 15, Y - 3, X + i * 15, Y + 3); this.st(cc, 1.1); }
    else if (k === 'melee') { for (const s of [-1, 1]) { x.moveTo(X + s * 30, Y - 26); x.quadraticCurveTo(X + s * 46, Y, X + s * 30, Y + 26); } this.st(cc, 2); }
    else if (k === 'rocket' || k === 'shell') { x.arc(X, Y, 20, 0, TAU); this.ln(X - 30, Y, X - 20, Y, X + 20, Y, X + 30, Y, X, Y + 20, X, Y + 40, X - 7, Y + 30, X + 7, Y + 30, X - 4, Y + 40, X + 4, Y + 40); this.st(cc, 1.5); }
    else { const g = 9 + (P.boosting ? 7 : 0) + (d ? d.spread * 320 : 0) + (P.rig ? (P.rig.fire || 0) * 5 : 0); this.ln(X - g - 11, Y, X - g, Y, X + g, Y, X + g + 11, Y, X, Y - g - 9, X, Y - g, X, Y + g, X, Y + g + 9); this.st(cc, 1.7); }
    if (w && w.rel > 0) { const p = clamp(1 - w.rel / Math.max(.05, d.rel), 0, 1); x.beginPath(); x.arc(X, Y, 27, -Math.PI / 2, -Math.PI / 2 + TAU * p); this.st(COL.warn, 2.4); this.tx('RELOAD', X, Y + 43, COL.warn, 10, 'center', 700); } else if (w && k !== 'melee' && w.ammo <= 0 && w.res === 0) this.tx('弾切れ', X, Y + 43, COL.red, 12, 'center', 700, true);
  }
  // ---------- 人型: 近接・射撃レティクル ----------
  _mech(P, c, w) {
    const x = this.x, { x: X, y: Y } = this.ret, R = 74, en = P.energy / 100, A = (a, b, r) => { x.beginPath(); x.arc(X, Y, r, a, b); }; // 左弧=EN 右弧=残弾
    A(Math.PI * .75, Math.PI * 1.25, R); this.st('rgba(164,229,154,.28)', 4); A(Math.PI * 1.25 - Math.PI * .5 * en, Math.PI * 1.25, R); x.lineWidth = 4; x.strokeStyle = en < .18 ? COL.warn : c; x.stroke(); A(-Math.PI * .25, Math.PI * .25, R); this.st('rgba(164,229,154,.28)', 4); if (w) { const m = w.d.kind === 'melee', a = m ? clamp(1 - w.cd * w.d.rps, 0, 1) : w.rel > 0 ? clamp(1 - w.rel / w.d.rel, 0, 1) : w.ammo / w.d.mag; A(Math.PI * .25 - Math.PI * .5 * a, Math.PI * .25, R); x.lineWidth = 4; x.strokeStyle = w.rel > 0 ? COL.warn : a < .26 ? COL.red : COL.white; x.stroke(); if (!m) this.tx(w.rel > 0 ? '--' : String(w.ammo), X + R + 47, Y, w.rel > 0 ? COL.warn : COL.white, 17, 'left', 700); }
    this.tx(String(Math.round(P.energy)), X + R + 47, Y + 34, en < .18 ? COL.warn : COL.white, 17, 'left', 700); this.tx('EN', X + R + 47, Y + 48, c, 9, 'left'); this.tx(w && w.d.kind === 'melee' ? '斬' : '弾', X + R + 47, Y + 14, c, 9, 'left', 600, true);
    x.beginPath(); for (const s of [-1, 1]) { this.ln(X + s * 46, Y - 58, X + s * 34, Y - 66, X + s * 46, Y + 58, X + s * 34, Y + 66); } this.st(c, 1.3); this._gun(this.ret, c, w, P);
    // 格闘圏
    const l = P.lock, bl = P.weapons.find(q => q && q.d.kind === 'melee'); if (l && !l.dead && bl) { const d = Math.max(0, P.pos.distanceTo(l.pos) - l.r); if (d < 75) { const on = d < bl.d.range * 1.2, cc = on ? COL.red : COL.warn; x.beginPath(); for (const s of [-1, 1]) { x.moveTo(X + s * 104, Y - 34); x.lineTo(X + s * 114, Y); x.lineTo(X + s * 104, Y + 34); } this.st(cc, on ? 3 : 1.8); this.tx(on ? '格闘圏内' : '踏込可能', X, Y - 92, cc, 13, 'center', 700, true); } }
    this._gnd(P, c);
  }
  /** 地上形態の速度・高度: 画面中央下の小計器 */
  _gnd(P, c) { const X = this.VW / 2, Y = this.VH - 118, sp = Math.hypot(P.vel.x, P.vel.z) * 3.6; this.pl(X - 106, Y - 14, 212, 34, .5); this.tx(pad(sp, 3), X - 58, Y, COL.white, 19, 'right', 700); this.tx('km/h', X - 54, Y + 2, c, 9); this.tx(pad(this.agl, 3), X + 48, Y, COL.white, 19, 'right', 700); this.tx('m 対地', X + 52, Y + 2, c, 9, 'left', 600, true); const x = this.x; x.beginPath(); this.ln(X - 96, Y + 14, X - 24, Y + 14, X + 14, Y + 14, X + 92, Y + 14); this.st('rgba(255,255,255,.35)', 1); x.fillStyle = c; const m = Math.max(1, (P.st[P.form === 2 ? 'quad' : 'walk'] + 40) * 3.6); x.fillRect(X - 96, Y + 13, 72 * clamp(sp / m, 0, 1), 3); x.fillRect(X + 14, Y + 13, 78 * clamp(this.agl / 80, 0, 1), 3); }
  // ---------- 四脚: 砲撃レンジスケール ----------
  _quad(P, c, w) {
    const x = this.x, { x: X, y: Y } = this.ret, mxr = w ? Math.max(200, w.d.range) : 900, R = this.rng; x.beginPath(); // 砲撃枠
    for (const s of [-1, 1]) for (const t of [-1, 1]) { x.moveTo(X + s * 128, Y + t * 44); x.lineTo(X + s * 128, Y + t * 62); x.lineTo(X + s * 106, Y + t * 62); } this.ln(X - 128, Y, X - 54, Y, X + 54, Y, X + 128, Y); for (let i = 1; i <= 4; i++) this.ln(X - 54 - i * 15, Y - 4, X - 54 - i * 15, Y + 4, X + 54 + i * 15, Y - 4, X + 54 + i * 15, Y + 4); this.st(c, 1.4);
    const SX = X + 164, H = 150, T = Y - H / 2; this.pl(X - 236, Y - 40, 78, 74 + (w && w.d.heavy ? 18 : 0), .5); this.pl(SX - 14, T - 22, 62, H + 32, .4); x.beginPath(); this.ln(SX, T, SX, T + H); for (let i = 0; i <= 10; i++) this.ln(SX, T + H * i / 10, SX + (i % 5 ? 5 : 11), T + H * i / 10); this.st(c, 1.3); for (let i = 0; i <= 2; i++) this.tx(String(Math.round(mxr * (1 - i / 2))), SX + 16, T + H * i / 2, c, 10); this.tx('射程', SX, T - 13, c, 10, 'center', 600, true);
    if (R > 0) { const k = clamp(R / mxr, 0, 1), y = T + H * (1 - k), ok = R <= mxr, cc = ok ? COL.white : COL.red; x.beginPath(); x.moveTo(SX - 2, y); x.lineTo(SX - 11, y - 5); x.lineTo(SX - 11, y + 5); x.closePath(); x.fillStyle = cc; x.strokeStyle = COL.dark; x.stroke(); x.fill(); }
    this.tx('RNG', X - 164, Y - 12, c, 10, 'right'); this.tx(R > 0 ? pad(R, 4) : '----', X - 164, Y + 4, R > mxr ? COL.red : COL.white, 19, 'right', 700); this.tx(R > mxr ? '射程外' : P.lock && P.lockT >= 1 ? '射撃諸元 良' : '測距中', X - 164, Y + 22, R > mxr ? COL.red : c, 10, 'right', 600, true); const el = (P.aim || 0) / D2R; this.tx('仰角 ' + (el >= 0 ? '+' : '−') + Math.abs(el).toFixed(1), X - 164, Y - 30, c, 10, 'right', 600, true);
    if (w && w.d.heavy) this.tx('威力 +30%', X - 164, Y + 40, COL.warn, 11, 'right', 700, true); this._gun(this.ret, c, w, P); this._gnd(P, c);
  }
  // ---------- 敵・味方 ----------
  _units(P, W, H) {
    const x = this.x; let arrows = 0; for (const u of G.units) {
      if (u === P || u.dead || u.hidden || u === P.lock) continue; const X = near(u.pos.x, P.pos.x), Z = near(u.pos.z, P.pos.z), d = Math.hypot(X - P.pos.x, u.pos.y - P.pos.y, Z - P.pos.z), foe = u.team !== P.team; if (d > (foe ? 1700 : 2600)) continue; if (foe && u.building && !u.boss) continue; center(u, _c); this.proj(X, _c.y, Z, _o); const on = _o.z > 1 && _o.x > 20 && _o.x < W - 20 && _o.y > 50 && _o.y < H - 20;
      if (!on) { if (foe && d < 420 && arrows < 6 && !u.isStatic) { arrows++; let ax = _o.x - W / 2, ay = _o.y - H / 2; if (_o.z < 0) { ax = _o.x - W / 2; ay = Math.abs(ay) + 60; } const a = Math.atan2(ay, ax), R = 216, px = W / 2 + Math.cos(a) * R * 1.12, py = H / 2 + Math.sin(a) * R * .86; x.save(); x.translate(px, py); x.rotate(a); x.beginPath(); x.moveTo(9, 0); x.lineTo(-4, -6); x.lineTo(-1, 0); x.lineTo(-4, 6); x.closePath(); x.fillStyle = COL.enemy; x.globalAlpha = u.tgt === P ? 1 : .55; x.strokeStyle = COL.dark; x.lineWidth = 2; x.stroke(); x.fill(); x.restore(); } continue; }
      const s = clamp(u.r * 1.35 * _o.s, 7, 130), a = _o.x, b = _o.y; if (this._zone(a, b)) continue;
      if (foe) { const near_ = d < 900; x.globalAlpha = near_ ? .95 : .7; if (near_ && s > 9) { const g = Math.min(9, s * .5); x.beginPath(); for (const p of [-1, 1]) for (const q of [-1, 1]) { x.moveTo(a + p * s, b + q * (s - g)); x.lineTo(a + p * s, b + q * s); x.lineTo(a + p * (s - g), b + q * s); } this.st(COL.enemy, 1.5); } else { x.beginPath(); x.moveTo(a, b - 6); x.lineTo(a + 5, b); x.lineTo(a, b + 6); x.lineTo(a - 5, b); x.closePath(); this.st(COL.enemy, 1.4); } if (u.hitT < 3.5 || u.ace) { const w = Math.max(30, Math.min(70, s * 1.6)); this._mini(a - w / 2, b - s - 8, w, u); } if (d < 1200 && !this._nb(a, b + s + 9) && !this._rz(a, b + s + 9) && this._free(a, b + s + 9, 30, 14)) this.tx(Math.round(d), a, b + s + 9, '#ff8a78', 10, 'center'); if (u.ace) this.tx(u.name, a, b - s - 19, COL.enemy, 11, 'center', 700, true); x.globalAlpha = 1; }
      else { const y = b - s - 6; x.beginPath(); x.moveTo(a - 6, y - 5); x.lineTo(a, y); x.lineTo(a + 6, y - 5); this.st(COL.ally, 2); if (d < 1400 && this._free(a, y - 13, 60, 14)) this.tx(u.name, a, y - 13, COL.ally, 11, 'center', 600, true); }
    }
  }
  _mini(X, Y, w, u) { const x = this.x, k = clamp(u.hp / u.maxHp, 0, 1); x.fillStyle = 'rgba(3,8,10,.7)'; x.fillRect(X - 1, Y - 1, w + 2, 5); x.fillStyle = k < .3 ? COL.red : COL.white; x.fillRect(X, Y, w * k, 3); if (u.maxArmor && u.armor > 0) { x.fillStyle = '#8fb4c9'; x.fillRect(X, Y - 3, w * clamp(u.armor / u.maxArmor, 0, 1), 1.6); } }
  /** 画面外なら縁に固定し、向きの角度を返す */
  _edge(o, W, H, mx = 150, my = 96) { const L = mx, R = W - mx, T = my, B = H - my - 60; if (o.z > 1 && o.x > L && o.x < R && o.y > T && o.y < B) return null; const cx = W / 2, cy = (T + B) / 2; let dx = o.x - cx, dy = o.y - cy; if (o.z < 0) dy = Math.abs(dy) + H * .4; const k = Math.min((R - cx) / Math.max(1, Math.abs(dx)), (B - cy) / Math.max(1, Math.abs(dy))); o.x = cx + dx * k; o.y = cy + dy * k; return Math.atan2(dy, dx); }
  _marks(P, W, H) {
    const x = this.x, L = G.mission ? G.mission.marks : [], n = L.length, gw = G.waypoint, isW = m => gw && Math.hypot(near(m.x, gw.x) - gw.x, near(m.z, gw.z) - gw.z) < 40, wp = gw && !L.some(m => m.type === 'way' || isW(m)) ? gw : null, dd = m => Math.hypot(near(m.x, P.pos.x) - P.pos.x, near(m.z, P.pos.z) - P.pos.z), A = L.slice().sort((p, q) => (isW(q) ? 1 : 0) - (isW(p) ? 1 : 0) || dd(p) - dd(q)); if (wp) A.unshift(wp); for (let i = 0; i < A.length; i++) {
      const m = A[i]; if (m.u && m.u === P.lock) continue; const X = near(m.x, P.pos.x), Z = near(m.z, P.pos.z), d = Math.hypot(X - P.pos.x, Z - P.pos.z), ty = m.type || 'way', c = isW(m) ? COL.goal : ty === 'target' ? COL.enemy : ty === 'ally' ? COL.ally : ty === 'crate' ? '#8ff0b4' : COL.goal; this.proj(X, m.y ?? (G.world ? G.world.height(m.x, m.z) + 40 : 60), Z, _o); const e = this._edge(_o, W, H), a = _o.x; let b = _o.y; if (this._zone(a, b)) { if (e === null || i > 1) continue; b = b < H / 2 ? 330 : H - 226; } if (e !== null && !this._free(a, b, 30, 30)) continue;
      if (e !== null) { x.save(); x.translate(a, b); x.rotate(e); x.beginPath(); x.moveTo(15, 0); x.lineTo(7, -7); x.lineTo(7, 7); x.closePath(); x.fillStyle = c; x.strokeStyle = COL.dark; x.lineWidth = 2; x.stroke(); x.fill(); x.restore(); }
      x.beginPath(); if (ty === 'target') { x.moveTo(a, b - 8); x.lineTo(a + 7, b); x.lineTo(a, b + 8); x.lineTo(a - 7, b); x.closePath(); } else if (ty === 'crate') x.rect(a - 6, b - 6, 12, 12); else if (ty === 'ally') { x.moveTo(a - 7, b - 5); x.lineTo(a + 7, b - 5); x.lineTo(a, b + 7); x.closePath(); } else { x.moveTo(a - 7, b - 7); x.lineTo(a + 7, b - 7); x.lineTo(a + 7, b + 2); x.lineTo(a, b + 9); x.lineTo(a - 7, b + 2); x.closePath(); } x.fillStyle = 'rgba(3,9,11,.6)'; x.fill(); this.st(c, 1.8); x.fillStyle = c; x.fillRect(a - 1.5, b - 1.5, 3, 3); if (!this._rz(a, b + 19) && !this._nb(a, b + 19) && !this._nb(a, b - 18) && (e !== null || this._free(a, b, 58, 52))) { if (m.label && (i < 3 || d < 900)) this.tx(m.label, a, b - 18, c, 11, 'center', 700, true); this.tx(km(d), a, b + 19, COL.white, 11, 'center', 700); }
    }
  }
  // ---------- ロックオン ----------
  _lock(P, W, H, w) {
    const x = this.x, u = P.lock, X = near(u.pos.x, P.pos.x), Z = near(u.pos.z, P.pos.z), d = P.pos.distanceTo(u.pos), t = clamp(P.lockT || 0, 0, 1), hot = t >= 1, c = hot ? COL.red : COL.warn; center(u, _c); this.proj(X, _c.y, Z, _o); const e = this._edge(_o, W, H, 110, 70), a = _o.x, b = _o.y;
    if (e !== null) { x.save(); x.translate(a, b); x.rotate(e); x.beginPath(); x.moveTo(20, 0); x.lineTo(6, -11); x.lineTo(10, 0); x.lineTo(6, 11); x.closePath(); x.fillStyle = c; x.strokeStyle = COL.dark; x.lineWidth = 2.5; x.stroke(); x.fill(); x.restore(); this.tx(Math.round(d) + 'm', a - Math.cos(e) * 14, b - Math.sin(e) * 14 - 1, COL.white, 11, 'center', 700); return; }
    const s = clamp((u.box ? 34 : u.r) * 1.35 * _o.s, 15, 190), q = 1 - (1 - t) * (1 - t), sz = s + (1 - q) * 74, pop = this.lockedAt < .22 && hot ? (1 - this.lockedAt / .22) : 0;
    x.save(); x.translate(a, b); if (!hot) x.rotate((1 - q) * 1.1); const g = Math.min(18, sz * .45); x.beginPath(); for (const p of [-1, 1]) for (const r of [-1, 1]) { x.moveTo(p * sz, r * (sz - g)); x.lineTo(p * sz, r * sz); x.lineTo(p * (sz - g), r * sz); } this.st(c, hot ? 2.4 : 1.7); if (!hot) { x.beginPath(); x.arc(0, 0, sz * .72, -Math.PI / 2, -Math.PI / 2 + TAU * t); this.st(c, 1.6); } x.restore();
    if (hot) { x.beginPath(); x.moveTo(a, b - sz - 3); x.lineTo(a - 5, b - sz - 10); x.lineTo(a + 5, b - sz - 10); x.closePath(); x.fillStyle = c; x.fill(); if (pop) { x.globalAlpha = pop; x.beginPath(); x.rect(a - sz - 26 * (1 - pop) - 2, b - sz - 26 * (1 - pop) - 2, (sz + 26 * (1 - pop) + 2) * 2, (sz + 26 * (1 - pop) + 2) * 2); this.st(COL.white, 2); x.globalAlpha = 1; } }
    // 偏差: 目標→照準点
    const dx = this.ret.x - a, dy = this.ret.y - b, L = Math.hypot(dx, dy); if (hot && w && w.d.spd && w.d.kind !== 'missile' && L > 16) { x.beginPath(); x.setLineDash([4, 4]); x.moveTo(a + dx / L * 8, b + dy / L * 8); x.lineTo(this.ret.x - dx / L * 12, this.ret.y - dy / L * 12); x.lineWidth = 1.3; x.strokeStyle = COL.white; x.stroke(); x.setLineDash([]); x.beginPath(); x.arc(this.ret.x, this.ret.y, 13, 0, TAU); this.st(COL.white, 1.3); }
    // 諸元プレート
    const rt = a + sz + 178 < W - 190, pu = P.form === 0 ? 0 : 1, qx = rt ? a + sz + 20 : a - sz - 20 - 158, hit = pu && qx < this.ret.x + 170 && qx + 158 > this.ret.x - 140 && Math.abs(b - this.ret.y) < 120, px = hit ? (rt ? Math.max(qx, this.ret.x + 172) : Math.min(qx, this.ret.x - 144 - 158)) : qx, py = clamp(b - sz, 80, H - 150), mech = u.rig && u.rig.isMech && !u.boss, ph = mech ? 62 : 44; x.beginPath(); if (rt) { x.moveTo(a + sz, b - sz); x.lineTo(px - 8, py + 8); x.lineTo(px, py + 8); } else { x.moveTo(a - sz, b - sz); x.lineTo(px + 166, py + 8); x.lineTo(px + 158, py + 8); } this.st(c, 1.1); x.fillStyle = 'rgba(4,10,13,.68)'; x.fillRect(px, py, 158, ph); x.fillStyle = c; x.fillRect(rt ? px : px + 156, py, 2, ph);
    const nm = u.name.split(' '); this.tx(nm.length > 1 ? nm.slice(1).join(' ') : nm[0], px + 9, py + 11, COL.white, 12, 'left', 700, true); this.tx(hot ? 'LOCK' : `${Math.round(t * 100)}%`, px + 150, py + 11, c, 10, 'right', 700); const oor = w && d > w.d.range; this.tx(Math.round(d) + 'm', px + 150, py + 25, oor ? COL.warn : COL.white, 12, 'right', 700); if (nm.length > 1) this.tx(oor ? '射程外' : nm[0], px + 9, py + 25, oor ? COL.warn : '#a9b6b8', 10, 'left', 600, true); const bw = 141, hk = clamp(u.hp / u.maxHp, 0, 1); x.fillStyle = 'rgba(255,255,255,.16)'; x.fillRect(px + 9, py + 34, bw, 2); x.fillRect(px + 9, py + 38, bw, 3); if (u.maxArmor) { x.fillStyle = '#8fb4c9'; x.fillRect(px + 9, py + 34, bw * clamp(u.armor / u.maxArmor, 0, 1), 2); } x.fillStyle = hk < .3 ? COL.red : COL.white; x.fillRect(px + 9, py + 38, bw * hk, 3);
    if (mech) { let i = 0; for (const k of PKEYS) { const v = u.pbroken[k] ? 0 : u.pmax[k] ? u.parts[k] / u.pmax[k] : 1, X0 = px + 9 + i * 23.6; x.fillStyle = v <= 0 ? 'rgba(255,74,58,.9)' : 'rgba(255,255,255,.14)'; x.fillRect(X0, py + 46, 21, 11); if (v > 0) { x.fillStyle = v < .35 ? COL.red : v < .7 ? COL.warn : 'rgba(190,206,206,.55)'; x.fillRect(X0, py + 55, 21 * v, 2); } const f = `700 9px ${JP}`; if (this._f !== f) { x.font = f; this._f = f; } x.textAlign = this._al = 'center'; x.fillStyle = v <= 0 ? '#1b0503' : '#dfe6e4'; x.fillText({ head: '頭', armL: '左', armR: '右', legs: '脚', wings: '翼', engine: '推' }[k], X0 + 10.5, py + 51); i++; } }
  }
  // ---------- 警報 ----------
  _warn(P, mx, my, dt) {
    const x = this.x, cy = Math.atan2(-this.me[2], -this.me[10]); // カメラの方位
    for (let i = this.dirs.length - 1; i >= 0; i--) { const o = this.dirs[i]; o.t -= dt; if (o.t <= 0) { this.dirs.splice(i, 1); continue; } const a = -(o.a - cy) - Math.PI / 2, w = .2 + o.p * .16, k = Math.min(1, o.t * 1.6); x.globalAlpha = k; x.beginPath(); x.arc(mx, my, 142, a - w, a + w); x.arc(mx, my, 142 - 9 - o.p * 8, a + w * .7, a - w * .7, true); x.closePath(); x.fillStyle = COL.red; x.strokeStyle = COL.dark; x.lineWidth = 2; x.stroke(); x.fill(); x.globalAlpha = 1; }
    const n = P.incoming; if (n < 700) { const bl = this.t % clamp(n / 900, .12, .5) < clamp(n / 1800, .06, .25); let has = 0; for (const p of Combat.list) if (p.tgt === P && p.tm !== P.team) { const a = -(Math.atan2(near(p.p.x, P.pos.x) - P.pos.x, near(p.p.z, P.pos.z) - P.pos.z) - cy) - Math.PI / 2, X = mx + Math.cos(a) * 188, Y = my + Math.sin(a) * 188 * .86; x.save(); x.translate(X, Y); x.rotate(a); x.beginPath(); x.moveTo(-10, 0); x.lineTo(4, -7); x.lineTo(1, 0); x.lineTo(4, 7); x.closePath(); x.fillStyle = COL.red; x.strokeStyle = COL.dark; x.lineWidth = 2; x.stroke(); x.fill(); x.restore(); this.proj(p.p.x, p.p.y, p.p.z, _o); if (_o.z > 1) { x.beginPath(); x.moveTo(_o.x, _o.y - 7); x.lineTo(_o.x + 7, _o.y + 5); x.lineTo(_o.x - 7, _o.y + 5); x.closePath(); this.st(COL.red, 1.5); } if (++has > 5) break; } const Y = my + 164; x.fillStyle = bl ? 'rgba(255,74,58,.94)' : 'rgba(40,8,6,.8)'; x.fillRect(mx - 88, Y - 12, 176, 24); x.beginPath(); x.rect(mx - 88, Y - 12, 176, 24); this.st(COL.red, 1.4); const f = `800 13px ${JP}`; x.font = this._f = f; x.textAlign = this._al = 'left'; x.fillStyle = bl ? '#1a0402' : '#ffd6cf'; x.fillText('ミサイル接近', mx - 78, Y + .5); x.font = this._f = `800 14px ${NUM}`; x.textAlign = this._al = 'right'; x.fillText(Math.round(n) + 'm', mx + 78, Y + .5); }
  }
  _hit(r) { if (this.hm <= 0) return; const x = this.x, k = this.hm / (this.hk ? .42 : .16), a = this.hk ? 15 + (1 - k) * 9 : 9 + (1 - k) * 3, b = this.hk ? 27 + (1 - k) * 12 : 17; x.beginPath(); for (const p of [-1, 1]) for (const q of [-1, 1]) this.ln(r.x + p * a * .72, r.y + q * a * .72, r.x + p * b * .72, r.y + q * b * .72); x.globalAlpha = Math.min(1, k * 1.8); this.st(this.hk ? COL.red : COL.white, this.hk ? 3.4 : 2.2); x.globalAlpha = 1; }

  // ============================================================
  // レーダー兼ミニマップ(8Hz、自機の向きが上)
  // ============================================================
  _tile(P, R) { // 等高線つき地形。数フレームに分けて生成
    const T = this.tile, N = this.qn === 'LOW' ? 44 : 72, W = G.world; if (!W) return; if (T.pl !== W.pl) { T.pl = W.pl; T.n = 0; } if (T.n !== N || Math.hypot(near(T.x, P.pos.x) - P.pos.x, near(T.z, P.pos.z) - P.pos.z) > R * .28 && T.row >= N) { T.nx = P.pos.x; T.nz = P.pos.z; T.row = T.n === N ? 0 : 0; T.im = this.rx.createImageData(N, N); T.H = new Float32Array(N * N); T.N = N; const first = T.n !== N; T.n = N; T.R = R * 1.62; if (first) { while (T.row < N) this._tileRow(T, W, P); } }
    for (let i = 0; i < 10 && T.row < T.N; i++) this._tileRow(T, W, P);
  }
  _tileRow(T, W, P) {
    const N = T.N, j = T.row++, st = T.R * 2 / N, H = T.H, im = T.im.data; for (let i = 0; i < N; i++) { const X = T.nx + (N / 2 - i - .5) * st, Z = T.nz + (N / 2 - j - .5) * st, h = H[j * N + i] = W.height(X, Z), up = j ? H[(j - 1) * N + i] : h, lf = i ? H[j * N + i - 1] : h, sl = clamp((h - up) * .014 + (h - lf) * .01, -.5, .5), ct = Math.floor(h / 40) !== Math.floor(up / 40) || Math.floor(h / 40) !== Math.floor(lf / 40), b = clamp(26 + h * .11 + sl * 60, 10, 88), o = (j * N + i) * 4, k = ct ? 26 : 0; im[o] = b * .74 + k; im[o + 1] = b * .95 + k; im[o + 2] = b + k; im[o + 3] = 255; }
    if (T.row >= N) { T.cv.width = T.cv.height = N; T.cv.getContext('2d').putImageData(T.im, 0, 0); T.x = T.nx; T.z = T.nz; T.Rd = T.R; }
  }
  _radar(P) {
    const x = this.rx, n = this.el.radar.width, S = n / 172, R = RANGE[this.form < 0 ? 0 : this.form], c = this.col, k = 78 / R; this._tile(P, R); x.setTransform(S, 0, 0, S, 0, 0); x.clearRect(0, 0, 172, 172); x.save(); x.translate(86, 86); x.beginPath(); x.arc(0, 0, 79, 0, TAU); x.fillStyle = 'rgba(6,13,16,.86)'; x.fill(); x.clip();
    // 地形: ワールドを自機の向きに回す。画像は北上・西(+X)が左
    const T = this.tile, sy = Math.sin(P.yaw), cy = Math.cos(P.yaw), pt = (wx, wz) => { const dx = near(wx, P.pos.x) - P.pos.x, dz = near(wz, P.pos.z) - P.pos.z; _o.x = -(dx * cy - dz * sy) * k; _o.y = -(dx * sy + dz * cy) * k; return _o; };
    if (T.Rd) { x.save(); x.rotate(P.yaw); const ox = -(near(T.x, P.pos.x) - P.pos.x) * k, oy = -(near(T.z, P.pos.z) - P.pos.z) * k, r = T.Rd * k; x.imageSmoothingEnabled = true; x.drawImage(T.cv, ox - r, oy - r, r * 2, r * 2); for (const o of G.world.poi || []) { if (!o.p) continue; const dx = near(o.p.x, P.pos.x) - P.pos.x, dz = near(o.p.z, P.pos.z) - P.pos.z; if (Math.hypot(dx, dz) - o.p.r > R) continue; x.fillStyle = o.p.kind === 'home' ? 'rgba(125,184,255,.5)' : 'rgba(205,190,176,.42)'; for (const l of [o.boxes, o.blds]) if (Array.isArray(l)) for (const b of l) { if (b[3] < 5 || b[5] < 5) continue; x.fillRect(-(dx + b[0]) * k - b[3] * k / 2, -(dz + b[2]) * k - b[5] * k / 2, Math.max(1, b[3] * k), Math.max(1, b[5] * k)); } } x.restore(); }
    x.strokeStyle = 'rgba(220,240,238,.2)'; x.lineWidth = 1; x.beginPath(); x.arc(0, 0, 39, 0, TAU); x.moveTo(0, -79); x.lineTo(0, -8); x.moveTo(-79, 0); x.lineTo(-8, 0); x.moveTo(8, 0); x.lineTo(79, 0); x.moveTo(0, 8); x.lineTo(0, 79); x.stroke(); x.fillStyle = 'rgba(230,245,240,.1)'; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 79, -Math.PI / 2 - .56, -Math.PI / 2 + .56); x.closePath(); x.fill();
    // 目標・施設
    const M = G.mission ? G.mission.marks : []; for (const m of M) { pt(m.x, m.z); const l = Math.hypot(_o.x, _o.y), q = l > 72 ? 72 / l : 1; x.save(); x.translate(_o.x * q, _o.y * q); x.fillStyle = m.type === 'target' ? COL.enemy : m.type === 'ally' ? COL.ally : COL.goal; x.strokeStyle = '#071012'; x.lineWidth = 1.5; x.beginPath(); if (l > 72) { x.rotate(Math.atan2(_o.y, _o.x)); x.moveTo(6, 0); x.lineTo(-3, -5); x.lineTo(-3, 5); } else { x.moveTo(0, -5.5); x.lineTo(5.5, 0); x.lineTo(0, 5.5); x.lineTo(-5.5, 0); } x.closePath(); x.stroke(); x.fill(); x.restore(); }
    if (G.waypoint) { pt(G.waypoint.x, G.waypoint.z); const l = Math.hypot(_o.x, _o.y), q = l > 72 ? 72 / l : 1; x.strokeStyle = COL.goal; x.lineWidth = 1.6; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(0, 0); x.lineTo(_o.x * q, _o.y * q); x.stroke(); x.setLineDash([]); }
    // 誘導弾
    for (const p of Combat.list) { if (p.d.kind !== 'missile') continue; pt(p.p.x, p.p.z); if (Math.hypot(_o.x, _o.y) > 77) continue; x.fillStyle = p.tm === P.team ? '#dfe9ea' : this.t % .25 < .15 ? '#fff' : COL.red; x.fillRect(_o.x - 1.4, _o.y - 1.4, 2.8, 2.8); }
    // 機影
    for (const u of G.units) { if (u === P || u.dead || u.hidden) continue; pt(u.pos.x, u.pos.z); const l = Math.hypot(_o.x, _o.y); if (l > 76) continue; const foe = u.team !== P.team, st = foe && u.st ? 1 : 1, X = _o.x, Y = _o.y, a = P.yaw - u.yaw, sz = u.boss ? 8 : u.building ? 4 : u.scale > 1.2 ? 5 : 4.2; x.fillStyle = foe ? COL.enemy : COL.ally; x.strokeStyle = '#071012'; x.lineWidth = 1.2; x.beginPath(); if (u.building || u.isStatic) x.rect(X - sz * .7, Y - sz * .7, sz * 1.4, sz * 1.4); else { x.save(); x.translate(X, Y); x.rotate(a); x.moveTo(0, -sz * 1.25); x.lineTo(sz * .85, sz * .9); x.lineTo(0, sz * .4); x.lineTo(-sz * .85, sz * .9); x.closePath(); x.restore(); } x.stroke(); x.fill(); const dy = u.pos.y - P.pos.y; if (foe && Math.abs(dy) > 45 && !u.building) { x.strokeStyle = COL.enemy; x.beginPath(); const q = dy > 0 ? -1 : 1; x.moveTo(X + 6, Y + q * -1); x.lineTo(X + 8.5, Y + q * 3); x.lineTo(X + 11, Y + q * -1); x.stroke(); } if (u === P.lock) { x.strokeStyle = COL.white; x.lineWidth = 1.4; x.beginPath(); x.arc(X, Y, sz + 4, 0, TAU); x.stroke(); } }
    x.fillStyle = c; x.strokeStyle = '#071012'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(0, -7); x.lineTo(5, 5); x.lineTo(0, 2); x.lineTo(-5, 5); x.closePath(); x.stroke(); x.fill(); x.restore();
    // 外周: 方位目盛
    x.save(); x.translate(86, 86); x.strokeStyle = c; x.lineWidth = 1.4; x.beginPath(); x.arc(0, 0, 79.5, 0, TAU); x.stroke(); x.rotate(P.yaw); x.beginPath(); for (let i = 0; i < 24; i++) { const a = i * TAU / 24, l = i % 6 ? 3 : 6; x.moveTo(Math.cos(a) * 80, Math.sin(a) * 80); x.lineTo(Math.cos(a) * (80 + l), Math.sin(a) * (80 + l)); } x.stroke(); x.fillStyle = '#071012'; x.beginPath(); x.arc(0, -78, 7.5, 0, TAU); x.fill(); x.translate(0, -78); x.rotate(-P.yaw); x.fillStyle = COL.white; x.font = `700 10px ${NUM}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('N', 0, .5); x.restore(); this.set(this.el.rl[0], 'text', 'RNG ' + km(R)); const wn = G.world && G.world.timeName ? G.world.timeName() : ''; this.set(this.el.rl[1], 'text', wn);
  }

  // ============================================================
  // 全体マップ(M)
  // ============================================================
  toggleMap(v = !this.mapOpen) { v = !!v; if (v === this.mapOpen) return; this.mapOpen = v; this.el.map.hidden = !v; this.el.combat.classList.toggle('mapon', v); if (G.audio) G.audio.sfx(v ? 'ui' : 'back'); if (v) { this.mi = -1; this._mapBuild(); } }
  _dests() {
    const P = G.player, L = []; if (G.mission) for (const m of G.mission.marks) if (m.type !== 'way') L.push({ x: m.x, z: m.z, label: m.label || (G.mission.boss ? G.mission.boss.name : '目標'), k: m.type === 'target' ? 'target' : m.type, sub: '作戦目標' }); if (!L.length && G.mission && G.mission.c && G.mission.def) L.push({ x: G.mission.c[0], z: G.mission.c[1], label: '作戦空域', k: 'goal', sub: '作戦目標' });
    for (const p of G.world.pois) { const cap = G.save && G.save.captured && Date.now() - (G.save.captured[p.id] || 0) < 9e5; L.push({ x: p.x, z: p.z, label: p.name, k: p.kind === 'home' ? 'home' : cap ? 'cap' : 'base', lv: p.lv, sub: p.kind === 'home' ? '友軍拠点・帰投可能' : cap ? '制圧済み' : `帝国施設・脅威度 ${p.lv}` }); } for (const o of L) { o.d = Math.hypot(wrap(o.x - P.pos.x), wrap(o.z - P.pos.z)); o.b = bearing(wrap(o.x - P.pos.x), wrap(o.z - P.pos.z)); } const cn = {}; for (const o of L) cn[o.label] = (cn[o.label] || 0) + 1; const ix = {}; for (const o of L) if (cn[o.label] > 1) { const b = o.label; ix[b] = (ix[b] || 0) + 1; o.label = `${b} ${ix[b]}`; } return L;
  }
  _mapBuild() {
    if (!G.player) return; const e = this.el.map, D = this.dest = this._dests(); if (this.mi < 0) { this.mi = G.waypoint ? D.findIndex(d => d.label === G.waypoint.label) : 0; if (this.mi < 0) this.mi = 0; } this.mi = clamp(this.mi, 0, D.length - 1);
    e.innerHTML = `<div class="mc"><canvas></canvas></div><aside><header><small>惑星${G.world.pl.name}</small><h2>全体マップ</h2></header><ul class="ml">${D.map((d, i) => `<li data-i="${i}"><i class="k-${d.k}"></i><b>${esc(d.label)}</b><small>${esc(d.sub)}</small><span>${km(d.d)}<em>${pad(d.b, 3)}°</em></span></li>`).join('')}</ul><div class="lg"><span><i class="k-me"></i>自機</span><span><i class="k-ally"></i>友軍機</span><span><i class="k-foe"></i>敵機</span><span><i class="k-home"></i>友軍基地</span><span><i class="k-base"></i>帝国施設</span><span><i class="k-cap"></i>制圧済み</span><span><i class="k-target"></i>作戦目標</span><span><i class="k-way"></i>目的地</span></div></aside><footer><span><kbd>↑</kbd><kbd>↓</kbd>目的地を選択</span><span><kbd>ENTER</kbd>目的地に設定 / 解除</span><span><kbd>${keyName(actKey('map', 'KeyM'))}</kbd>閉じる</span></footer>`;
    const c = this.mcv = e.querySelector('canvas'), r = c.parentNode.getBoundingClientRect(), z = this.dpr; c.width = Math.round(r.width * z); c.height = Math.round(r.height * z); this.mx = c.getContext('2d'); for (const li of e.querySelectorAll('.ml li')) li.onclick = () => { this.mi = +li.dataset.i; this._mapSel(); this._wp(); }; this.mbg = null; this._mapSel();
  }
  _mapSel() { const L = this.el.map.querySelectorAll('.ml li'), cur = G.waypoint; L.forEach((l, i) => { l.classList.toggle('on', i === this.mi); l.classList.toggle('wp', !!cur && cur.label === this.dest[i].label); }); if (L[this.mi]) L[this.mi].scrollIntoView({ block: 'nearest' }); this._mapDraw(); }
  _wp() { const d = this.dest[this.mi]; if (!d) return; if (G.waypoint && G.waypoint.label === d.label) { G.waypoint = null; if (G.audio) G.audio.sfx('back'); } else { G.waypoint = { x: wrap(d.x), z: wrap(d.z), label: d.label }; if (G.audio) G.audio.sfx('ok'); } this._mapSel(); }
  /** 地図表示中のキー。閉じる操作(M/Esc)は main.js 側に委ねるため false を返す */
  mapKey(e) { if (!this.mapOpen) return false; const c = e.code, n = this.dest.length; if (c === 'ArrowUp' || c === 'KeyW') this.mi = (this.mi + n - 1) % n; else if (c === 'ArrowDown' || c === 'KeyS') this.mi = (this.mi + 1) % n; else if (c === 'Enter' || c === 'Space') { if (!e.repeat) this._wp(); return true; } else return false; if (G.audio) G.audio.sfx('ui', null, .6); this._mapSel(); return true; }
  _mapDraw() {
    const x = this.mx, P = G.player; if (!x || !P) return; const c = this.mcv, W = c.width, H = c.height, k = W / 640, n = 640, q = H / k; if (!this.mbg) { const b = this.mbg = document.createElement('canvas'); b.width = W; b.height = H; const g = b.getContext('2d'); g.scale(k, k); let m = null; try { m = G.world && G.world.mapCanvas && G.world.mapCanvas(this.qn === 'LOW' ? 192 : 320); } catch (e) { } if (m) { g.imageSmoothingQuality = 'high'; g.drawImage(m, 0, 0, n, q); } g.fillStyle = 'rgba(8,16,20,.36)'; g.fillRect(0, 0, n, q); g.strokeStyle = 'rgba(226,240,238,.13)'; g.lineWidth = 1; g.beginPath(); for (let i = 1; i < 8; i++) { g.moveTo(n * i / 8, 0); g.lineTo(n * i / 8, q); g.moveTo(0, q * i / 8); g.lineTo(n, q * i / 8); } g.stroke(); g.fillStyle = 'rgba(226,240,238,.55)'; g.font = `600 9px ${NUM}`; for (let i = 0; i < 8; i++) { g.fillText('ABCDEFGH'[i], n * i / 8 + 4, 11); g.fillText(i + 1, 4, q * i / 8 + (i ? 12 : 23)); } g.textAlign = 'center'; g.font = `600 11px ${JP}`; const seen = new Set(); for (const [b, X, Z] of G.world.pl.seeds) { if (b === 'city' || seen.has(b)) continue; seen.add(b); const [a, d] = mapXY(X, Z, n); g.fillStyle = 'rgba(4,10,12,.6)'; g.fillText((LANDS[b] ? LANDS[b][0] : BIOMES[b]), a + 1, d * q / n + 33); g.fillStyle = 'rgba(236,240,226,.72)'; g.fillText((LANDS[b] ? LANDS[b][0] : BIOMES[b]), a, d * q / n + 32); } }
    x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(this.mbg, 0, 0); x.setTransform(k, 0, 0, k, 0, 0); const at = (X, Z) => { const [a, b] = mapXY(X, Z, n); return [a, b * q / n]; }, [px, py] = at(P.pos.x, P.pos.z), D = this.dest, ic = (a, b, t, s = 1, on) => { const col = { home: COL.ally, base: '#ff8a70', cap: '#9fe0a4', target: COL.enemy, goal: COL.goal, ally: COL.ally, crate: '#8ff0b4' }[t]; x.beginPath(); if (t === 'home' || t === 'base' || t === 'cap') { x.moveTo(a - 6 * s, b + 5 * s); x.lineTo(a - 6 * s, b - 1 * s); x.lineTo(a, b - 6 * s); x.lineTo(a + 6 * s, b - 1 * s); x.lineTo(a + 6 * s, b + 5 * s); } else { x.moveTo(a, b - 7 * s); x.lineTo(a + 6 * s, b); x.lineTo(a, b + 7 * s); x.lineTo(a - 6 * s, b); } x.closePath(); x.lineWidth = 3; x.strokeStyle = 'rgba(4,9,11,.85)'; x.stroke(); x.fillStyle = col; x.fill(); if (on) { x.strokeStyle = COL.white; x.lineWidth = 1.6; const r = 12 + Math.sin(this.t * 5) * 1.5; x.beginPath(); for (const u of [-1, 1]) for (const v of [-1, 1]) { x.moveTo(a + u * r, b + v * (r - 5)); x.lineTo(a + u * r, b + v * r); x.lineTo(a + u * (r - 5), b + v * r); } x.stroke(); } };
    const line = (o, col, dash) => { const dx = -wrap(o.x - P.pos.x) / WORLD * n, dz = -wrap(o.z - P.pos.z) / WORLD * q; x.strokeStyle = col; x.lineWidth = 1.6; x.setLineDash(dash); x.lineDashOffset = -this.t * 14; for (const ox of [-n, 0, n]) for (const oz of [-q, 0, q]) { x.beginPath(); x.moveTo(px + ox, py + oz); x.lineTo(px + dx + ox, py + dz + oz); x.stroke(); } x.setLineDash([]); }; const s = D[this.mi]; if (s) line(s, 'rgba(240,244,238,.5)', [3, 5]); if (G.waypoint) line(G.waypoint, COL.goal, [8, 5]);
    D.forEach((d, i) => { const [a, b] = at(d.x, d.z); if (i !== this.mi) ic(a, b, d.k); }); for (const u of G.units) { if (u === P || u.dead || u.building) continue; const [a, b] = at(u.pos.x, u.pos.z); x.fillStyle = u.team === P.team ? COL.ally : COL.enemy; x.fillRect(a - 1.8, b - 1.8, 3.6, 3.6); } if (s) { const [a, b] = at(s.x, s.z); ic(a, b, s.k, 1.15, true); x.font = `700 12px ${JP}`; const tw = x.measureText(s.label).width, lx = clamp(a - tw / 2, 6, n - tw - 6), ly = b > q - 44 ? b - 26 : b + 26; x.fillStyle = 'rgba(4,10,12,.8)'; x.fillRect(lx - 6, ly - 10, tw + 12, 19); x.fillStyle = COL.white; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText(s.label, lx, ly); x.textBaseline = 'alphabetic'; } if (G.waypoint) { const [a, b] = at(G.waypoint.x, G.waypoint.z); x.strokeStyle = COL.goal; x.lineWidth = 2; x.beginPath(); x.arc(a, b, 16, 0, TAU); x.stroke(); }
    x.save(); x.translate(px, py); x.fillStyle = 'rgba(255,255,255,.14)'; x.rotate(-P.yaw); x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 34, -Math.PI / 2 - .5, -Math.PI / 2 + .5); x.fill(); x.beginPath(); x.moveTo(0, -10); x.lineTo(7, 7); x.lineTo(0, 3); x.lineTo(-7, 7); x.closePath(); x.lineWidth = 3; x.strokeStyle = '#04090b'; x.stroke(); x.fillStyle = '#fff'; x.fill(); x.restore();
  }
}
