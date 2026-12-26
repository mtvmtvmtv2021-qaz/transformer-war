// ===== 武器 =====
// kind: bolt=実体弾/ビーム弾, beam=即着弾, missile=誘導, rocket/shell=範囲, melee=格闘   res:-1=無限
const W = (id, name, cat, o) => ({ id, name, cat, rps: 1, n: 1, spread: 0, splash: 0, res: -1, spd: 0, heavy: false, col: 0x66ddff, ...o });
export const CATS = ['ビームライフル', 'レーザーキャノン', 'ガトリングガン', 'ミサイルランチャー', 'ロケットランチャー', 'レールガン', '大型キャノン', 'ビームサーベル', '狙撃ライフル'];
export const WEAPONS = [
  W('br1', 'BR-1 ビームライフル', 0, { kind: 'bolt', dmg: 36, rps: 4, range: 750, mag: 20, rel: 1.5, wt: 8, price: 0, spd: 700, col: 0x55e0ff, desc: '標準のビームライフル。予備弾は無限。' }),
  W('br2', 'BR-7 強襲ビームライフル', 0, { kind: 'bolt', dmg: 38, rps: 5.2, range: 800, mag: 28, rel: 1.6, wt: 11, price: 9000, spd: 760, col: 0x7dffb0, desc: '連射力を高めた改良型。予備弾は無限。' }),
  W('lc1', 'LC-2 レーザーキャノン', 1, { kind: 'beam', dmg: 105, rps: .95, range: 900, mag: 8, res: 64, rel: 2.4, wt: 16, price: 6500, col: 0xff5a7a, desc: '即着弾の高出力レーザー。' }),
  W('lc2', 'LC-9 ヘリオス', 1, { kind: 'beam', dmg: 165, rps: 1.05, range: 1000, mag: 8, res: 64, rel: 2.4, wt: 21, price: 19000, col: 0xffb347, desc: '恒星炉直結の最上位レーザー。' }),
  W('gg1', 'GG-30 ガトリングガン', 2, { kind: 'bolt', dmg: 12, rps: 14, range: 520, mag: 140, res: 1400, rel: 2.8, wt: 14, price: 4500, spd: 620, spread: .016, col: 0xffd060, desc: '弾幕で装甲を削る。' }),
  W('gg2', 'GG-60 サイクロン', 2, { kind: 'bolt', dmg: 13.5, rps: 19, range: 560, mag: 200, res: 2000, rel: 3.2, wt: 20, price: 15000, spd: 660, spread: .02, heavy: true, col: 0xffa030, desc: '重火器。四脚形態で威力上昇。' }),
  W('ml1', 'ML-4 ミサイルランチャー', 3, { kind: 'missile', dmg: 62, rps: .8, range: 1100, mag: 4, res: 36, rel: 3.2, wt: 16, price: 5500, spd: 260, n: 4, splash: 7, col: 0xffffff, desc: '4連装の誘導ミサイル。ロックオン必須。' }),
  W('ml2', 'ML-8 スウォーム', 3, { kind: 'missile', dmg: 48, rps: .7, range: 1200, mag: 4, res: 32, rel: 3.6, wt: 23, price: 18000, spd: 280, n: 8, splash: 7, heavy: true, col: 0xffffff, desc: '8連装。重火器。' }),
  W('rl1', 'RL-6 ロケットランチャー', 4, { kind: 'rocket', dmg: 135, rps: 1.2, range: 700, mag: 6, res: 54, rel: 3, wt: 15, price: 5000, spd: 330, splash: 16, heavy: true, col: 0xffaa55, desc: '無誘導の爆発弾。地上部隊に有効。' }),
  W('rl2', 'RL-12 バラージ', 4, { kind: 'rocket', dmg: 120, rps: 2.4, range: 720, mag: 12, res: 96, rel: 3.6, wt: 21, price: 16000, spd: 360, splash: 16, heavy: true, col: 0xff8844, desc: '12連装の制圧用ロケット。' }),
  W('rg1', 'RG-X レールガン', 5, { kind: 'beam', dmg: 290, rps: .55, range: 1400, mag: 4, res: 36, rel: 3.2, wt: 22, price: 14000, pierce: true, heavy: true, col: 0x9a8cff, desc: '敵を貫通する電磁加速砲。' }),
  W('rg2', 'RG-ZERO 雷神', 5, { kind: 'beam', dmg: 430, rps: .6, range: 1600, mag: 5, res: 40, rel: 3.2, wt: 28, price: 34000, pierce: true, heavy: true, col: 0xc8a0ff, desc: '帝国の技術を奪って完成した切り札。' }),
  W('hc1', 'HC-150 大型キャノン', 6, { kind: 'shell', dmg: 340, rps: .5, range: 900, mag: 3, res: 27, rel: 3.4, wt: 26, price: 12000, spd: 380, splash: 26, heavy: true, col: 0xffcc66, desc: '基地破壊用の大口径砲。' }),
  W('hc2', 'HC-300 メギド', 6, { kind: 'shell', dmg: 560, rps: .5, range: 1000, mag: 3, res: 24, rel: 3.6, wt: 34, price: 36000, spd: 420, splash: 34, heavy: true, col: 0xff6644, desc: '要塞を消し飛ばす超重砲。' }),
  W('sb1', 'SB-1 ビームサーベル', 7, { kind: 'melee', dmg: 185, rps: 1.6, range: 17, mag: 1, rel: 0, wt: 5, price: 0, col: 0xff66cc, desc: '人型形態専用の格闘兵装。踏み込んで斬る。' }),
  W('sb2', 'SB-9 天叢雲', 7, { kind: 'melee', dmg: 235, rps: 1.65, range: 21, mag: 1, rel: 0, wt: 11, price: 17000, col: 0x66ffdd, desc: '長大な刃を持つ最上位サーベル。' }),
  W('sn1', 'SN-90 狙撃ライフル', 8, { kind: 'beam', dmg: 230, rps: .75, range: 1900, mag: 5, res: 45, rel: 2.6, wt: 14, price: 8000, snipe: true, col: 0x9dff6a, desc: '超長距離を撃ち抜く精密ライフル。' }),
  W('sn2', 'SN-200 アルテミス', 8, { kind: 'beam', dmg: 330, rps: .75, range: 2300, mag: 6, res: 48, rel: 2.6, wt: 19, price: 26000, snipe: true, col: 0xd8ff6a, desc: '衛星照準と連動する狙撃砲。' }),
];
// 敵専用武器
export const EWEAPONS = [
  W('e_gun', '機銃', 2, { kind: 'bolt', dmg: 9, rps: 7, range: 480, mag: 24, rel: 2.2, spd: 480, spread: .02, col: 0xff7755, wu: .3, tm: 2 }),
  W('e_rifle', '帝国ビームライフル', 0, { kind: 'bolt', dmg: 24, rps: 2.2, range: 520, mag: 6, rel: 2.2, spd: 420, col: 0xff4466, wu: .4, tm: 0 }),
  W('e_cannon', '戦車砲', 6, { kind: 'shell', dmg: 52, rps: .5, range: 620, mag: 1, rel: 2.6, spd: 340, splash: 10, col: 0xffaa44, wu: .95, tm: 0 }),
  W('e_missile', '誘導弾', 3, { kind: 'missile', dmg: 26, rps: .5, range: 900, mag: 1, rel: 6, spd: 170, n: 2, splash: 6, col: 0xffaaaa, wu: .45, tm: 2 }),
  W('e_salvo', '多連装誘導弾', 3, { kind: 'missile', dmg: 20, rps: .5, range: 900, mag: 1, rel: 7, spd: 165, n: 5, splash: 6, col: 0xffaaaa, wu: 1.1, tm: 2 }),
  W('e_gat', '重ガトリング', 2, { kind: 'bolt', dmg: 11, rps: 10, range: 460, mag: 50, rel: 3, spd: 460, spread: .03, col: 0xff8844, wu: .85, tm: 2 }),
  W('e_rocket', '重ロケット', 4, { kind: 'rocket', dmg: 46, rps: 1.2, range: 560, mag: 3, rel: 5, spd: 240, splash: 11, col: 0xff8844, wu: .8, tm: 0 }),
  W('e_ace', 'エース専用ライフル', 0, { kind: 'bolt', dmg: 34, rps: 4, range: 700, mag: 10, rel: 2, spd: 560, col: 0xff2255, wu: .35, tm: 0 }),
  W('e_saber', '帝国サーベル', 7, { kind: 'melee', dmg: 120, rps: 1.1, range: 19, mag: 1, rel: 0, col: 0xff2244 }),
  W('e_flak', '対空砲', 2, { kind: 'bolt', dmg: 14, rps: 5, range: 750, mag: 12, rel: 2.4, spd: 520, spread: .022, col: 0xffcc44, wu: .7, tm: 0 }),
  W('e_swarm', '群狼誘導弾', 3, { kind: 'missile', dmg: 22, rps: .5, range: 1000, mag: 1, rel: 7, spd: 190, n: 3, splash: 6, trn: 1.5, col: 0xffaaaa }),
  W('e_boss', '主砲', 0, { kind: 'bolt', dmg: 38, rps: 5, range: 1000, mag: 999, rel: 0, spd: 380, col: 0xff3355, size: 2.2 }),
];
export const WMAP = Object.fromEntries([...WEAPONS, ...EWEAPONS].map(w => [w.id, w]));

// ===== パーツ =====
export const SLOTS = [
  { id: 'head', name: '頭部' }, { id: 'torso', name: '胴体' }, { id: 'arms', name: '腕部' },
  { id: 'legs', name: '脚部' }, { id: 'engine', name: 'エンジン' }, { id: 'wings', name: '翼' }];
// m: 性能への乗算補正  load は加算
const P = (slot, style, name, price, m, desc) => ({ id: slot[0] + (slot === 'legs' ? 'g' : '') + style, slot, style, name, price, m, desc });
export const PARTS = [
  P('head', 0, 'バイザーヘッド', 1500, {}, '標準センサー。'),
  P('head', 1, 'Vブレードヘッド', 3200, { lock: 1.12, melee: 1.05 }, '指揮官用の二本角アンテナ。'),
  P('head', 2, 'モノアイヘッド', 2600, { lock: 1.06, hp: 1.04 }, '頑丈な単眼センサー。'),
  P('head', 3, 'スコープヘッド', 5200, { lock: 1.35, snipe: 1.15, armor: .95 }, '狙撃用の望遠センサー。'),
  P('head', 4, 'ドームセンサー', 4200, { lock: 1.22, stealth: .95 }, '全周囲索敵ドーム。'),
  P('head', 5, 'ナイトクレスト', 5600, { melee: 1.15, armor: 1.06 }, '騎士型の装甲兜。'),
  P('head', 6, 'ウルフイヤー', 4800, { turn: 1.06, melee: 1.1 }, '姿勢制御を助ける双耳アンテナ。'),
  P('head', 7, 'スカルフェイス', 6400, { stealth: 1.15, lock: 1.1 }, '特殊部隊用の電子戦ヘッド。'),
  P('head', 8, '鍬形兜', 7200, { melee: 1.2, armor: 1.04 }, '大きな鍬形を立てた武者の兜。'),
  P('head', 9, '複眼ヘッド', 7000, { lock: 1.2, turn: 1.06, stealth: 1.05 }, '死角の少ない複眼センサー。'),
  P('head', 10, 'ホーンヘッド', 7600, { armor: 1.12, melee: 1.1, quad: 1.04 }, '反り返る大角を持つ重装ヘッド。'),
  P('head', 11, 'ウイングヘルム', 7400, { turn: 1.08, lock: 1.12 }, '翼飾りの付いた戦乙女の兜。'),
  P('head', 12, 'ドラゴンヘッド', 9800, { melee: 1.15, hp: 1.08, lock: 1.08 }, '牙と四本角を持つ竜の頭部。'),
  P('head', 13, 'アイスホーン', 9000, { lock: 1.28, snipe: 1.12 }, '氷晶の角が照準を助ける。'),
  P('head', 14, 'オルカヘッド', 8800, { fly: 1.06, lock: 1.1 }, '水の抵抗を受け流す流線形。'),
  P('head', 15, 'フェニックスクレスト', 11000, { boost: 1.12, melee: 1.1, fly: 1.03 }, '炎のような冠羽を立てる。'),
  P('torso', 0, '標準胴体', 3000, {}, 'バランスの取れたフレーム。'),
  P('torso', 1, '軽量胴体', 5200, { fly: 1.08, walk: 1.05, hp: .92, armor: .9 }, '空力重視の細身の胴体。'),
  P('torso', 2, '重装胴体', 7200, { hp: 1.2, armor: 1.25, fly: .92, load: 12 }, '追加装甲と補強骨格。'),
  P('torso', 3, 'ステルス胴体', 8600, { stealth: 1.3, armor: .95 }, '電波吸収材の多面体胴体。'),
  P('torso', 4, '弾庫胴体', 7800, { load: 22, hp: 1.06, turn: .96 }, '大容量弾薬庫を内蔵。'),
  P('torso', 5, 'コア胴体', 12000, { hp: 1.1, boost: 1.2, fly: 1.05 }, '露出式の高出力コア。'),
  P('arms', 0, '標準腕', 2200, {}, '汎用マニピュレーター。'),
  P('arms', 1, 'ブレードアーム', 5000, { melee: 1.25, turn: 1.04 }, '格闘戦用の軽量腕。'),
  P('arms', 2, '重装腕', 5600, { armor: 1.12, load: 10, turn: .97 }, '大型火器を支える腕。'),
  P('arms', 3, 'ステルスアーム', 5400, { stealth: 1.12, fly: 1.02 }, '低反射の折り畳み腕。'),
  P('arms', 4, 'シールドアーム', 6800, { armor: 1.22, fly: .97 }, '左腕に固定盾を装備。'),
  P('arms', 5, 'スパイクアーム', 6200, { melee: 1.18, hp: 1.05 }, '棘付き肩装甲。'),
  P('legs', 0, '標準脚', 2600, {}, '扱いやすい二足・四脚兼用脚。'),
  P('legs', 1, '高速脚', 5400, { walk: 1.18, quad: 1.1, armor: .95 }, '瞬発力に優れた逆関節風の脚。'),
  P('legs', 2, '重装脚', 6200, { armor: 1.12, load: 16, walk: .92 }, '重量級の履帯付き脚。'),
  P('legs', 3, 'ホバー脚', 7600, { walk: 1.12, quad: 1.12, boost: 1.1 }, '接地圧を抑える浮上脚。'),
  P('legs', 4, '四脚強化脚', 8200, { quad: 1.3, load: 14 }, '四脚形態に最適化。'),
  P('legs', 5, 'ジャンプ脚', 6600, { boost: 1.2, walk: 1.06 }, '跳躍力を高めた脚。'),
  P('engine', 0, '双発エンジン', 3000, {}, '信頼性の高い双発。'),
  P('engine', 1, '大推力単発', 6200, { fly: 1.12, boost: 1.05 }, '直線番長の単発エンジン。'),
  P('engine', 2, '四発ブースター', 9800, { fly: 1.08, boost: 1.25, load: 8 }, '四基並列の大出力。'),
  P('engine', 3, '静粛エンジン', 7400, { stealth: 1.25, fly: 1.02 }, '赤外線を抑えた排気口。'),
  P('engine', 4, 'ロングブースター', 8600, { fly: 1.16, turn: .95, boost: 1.1 }, '超高速巡航用。'),
  P('engine', 5, 'リングドライブ', 14000, { fly: 1.12, boost: 1.3, turn: 1.08 }, '重力環を使う試作推進器。'),
  P('wings', 0, '後退翼', 2400, {}, '標準の後退翼。'),
  P('wings', 1, 'デルタ翼', 4800, { fly: 1.06, load: 6 }, '高速安定型の三角翼。'),
  P('wings', 2, '前進翼', 5600, { turn: 1.16, fly: .99 }, '旋回性に優れた前進翼。'),
  P('wings', 3, 'ステルス翼', 6400, { stealth: 1.2 }, '鋸歯状の低反射翼。'),
  P('wings', 4, 'X字翼', 7600, { turn: 1.12, armor: 1.03 }, '四枚の可動翼。'),
  P('wings', 5, '重武装翼', 6800, { load: 20, turn: .94 }, '太いパイロン付きの短翼。'),
  P('wings', 6, '長距離翼', 6000, { fly: 1.05, lock: 1.12, turn: .97 }, '高アスペクト比の長翼。'),
  P('wings', 7, 'フェザー翼', 13000, { turn: 1.15, fly: 1.08, boost: 1.1 }, '羽根状に展開する多重翼。'),
  P('wings', 8, '竜翼', 13500, { fly: 1.08, melee: 1.1, armor: 1.05 }, '骨と膜でできた竜の翼。'),
  P('wings', 9, '晶翼', 14500, { turn: 1.18, boost: 1.12, lock: 1.05 }, '浮遊する結晶の刃が並ぶ翼。'),
];
export const PMAP = Object.fromEntries(PARTS.map(p => [p.id, p]));
export const partId = (slot, style) => slot[0] + (slot === 'legs' ? 'g' : '') + style;

// ===== 機体(34機) =====
// parts: [頭,胴,腕,脚,エンジン,翼]
const F = (id, name, type, price, s, scale, parts, colors, pattern, weapons, desc, o = {}) => ({
  id, name, type, price, scale, colors, pattern, weapons, desc,
  base: { hp: s[0], armor: s[1], fly: s[2], walk: s[3], quad: s[4], turn: s[5], load: s[6], boost: s[7], lock: s[8], stealth: s[9], melee: s[10], snipe: s[11], heavy: s[12] || 1 },
  parts: { head: partId('head', parts[0]), torso: partId('torso', parts[1]), arms: partId('arms', parts[2]), legs: partId('legs', parts[3]), engine: partId('engine', parts[4]), wings: partId('wings', parts[5]) }, ...o });
export const FRAMES = [
  //                                              HP   装甲  飛行 歩行 四脚 旋回  重量 BST  LOCK  隠密 格闘 狙撃 重火
  F('falcon', 'XF-01 ファルコン', '高速型', 0, [1000, 550, 172, 19, 31, 1.35, 62, 105, 900, 1, 1, 1], 1, [0, 1, 0, 0, 0, 0], ['#e8edf2', '#2b5fa8', '#ff9d2e'], 0, ['br1', 'ml1', 'sb1'], '最初に与えられる高速型の戦闘機。癖がなく、あらゆる任務に対応する。'),
  F('guardian', 'MF-07 ガーディアン', 'バランス型', 9000, [1250, 750, 155, 20, 32, 1.25, 78, 110, 900, 1, 1.05, 1], 1.03, [1, 0, 0, 0, 0, 1], ['#dfe4e8', '#b8332f', '#f2c53d'], 0, ['br1', 'rl1', 'sb1'], '攻守に隙のない主力量産機。'),
  F('swallow', 'XF-12 スワロー', '高機動型', 12000, [900, 480, 176, 22, 33, 1.75, 58, 130, 880, 1.05, 1.1, 1], .94, [6, 1, 1, 1, 0, 2], ['#36c3d9', '#f4f7f8', '#ff5f8a'], 1, ['br1', 'gg1', 'sb1'], '前進翼による圧倒的な旋回性能を持つ。'),
  F('lancer', 'CM-03 ランサー', '近接戦闘型', 14000, [1300, 820, 152, 24, 32, 1.45, 64, 125, 800, 1, 1.45, .9], 1.02, [5, 0, 1, 5, 0, 4], ['#6b2fb3', '#e9e2f5', '#ffc93c'], 0, ['br1', 'sb1'], '格闘戦に特化した騎士型。'),
  F('bastion', 'HA-05 バスティオン', '重装甲型', 17000, [1900, 1500, 128, 16, 26, .95, 100, 95, 820, .85, 1.05, .95, 1.05], 1.14, [2, 2, 4, 2, 0, 5], ['#5c6b4f', '#30382b', '#e0a030'], 0, ['gg1', 'rl1', 'sb1'], '分厚い装甲で戦線を支える要塞。'),
  F('hawkeye', 'SR-09 ホークアイ', '狙撃型', 18000, [1050, 600, 158, 19, 30, 1.2, 76, 105, 1500, 1.1, .9, 1.4], 1.02, [3, 0, 0, 0, 0, 6], ['#4b5a44', '#cfc9a5', '#b6f04a'], 2, ['sn1', 'br1', 'sb1'], '長距離狙撃に最適化した機体。'),
  F('phantom', 'ST-13 ファントム', 'ステルス型', 22000, [980, 560, 170, 21, 31, 1.45, 68, 115, 950, 1.7, 1.15, 1.1], .98, [7, 3, 3, 0, 3, 3], ['#23262e', '#3d4352', '#b04cff'], 0, ['br1', 'lc1', 'sb1'], '敵の索敵をすり抜ける漆黒の機体。'),
  F('vulcan', 'HW-08 ヴァルカン', '重武装型', 24000, [1550, 1050, 136, 17, 30, 1.05, 128, 100, 950, .85, .9, 1, 1.2], 1.1, [4, 4, 2, 2, 2, 5], ['#c9541e', '#3b3b3f', '#ffe08a'], 0, ['gg2', 'ml1', 'rl1'], '歩く弾薬庫。重火器の威力が高い。'),
  F('grizzly', 'QD-04 グリズリー', '四脚特化型', 21000, [1700, 1200, 130, 16, 42, 1.1, 115, 105, 900, .9, 1, 1, 1.25], 1.1, [2, 2, 2, 4, 0, 5], ['#7a4a2a', '#d9b98a', '#ff7a2e'], 0, ['hc1', 'gg1'], '四脚形態で真価を発揮する重戦機。'),
  F('protozero', 'PT-00 プロトゼロ', '試作型', 30000, [1200, 700, 185, 23, 35, 1.5, 80, 150, 1050, 1.1, 1.2, 1.1], 1, [1, 5, 0, 3, 5, 7], ['#f5f5f7', '#20242c', '#23e5c4'], 0, ['br2', 'lc1', 'sb1'], '全ての基礎になった伝説の試作機。'),
  F('nightowl', 'SP-21 ナイトオウル', '特殊任務型', 27000, [1200, 760, 165, 20, 32, 1.35, 82, 120, 1300, 1.4, 1.1, 1.2], 1.01, [4, 3, 3, 3, 3, 6], ['#1f3046', '#8798ad', '#f7e14a'], 0, ['sn1', 'ml1', 'sb1'], '偵察と電子戦をこなす特務機。'),
  F('thunder', 'XF-20 サンダーボルト', '高速型', 28000, [1050, 600, 208, 20, 33, 1.3, 70, 135, 950, 1, 1, 1], 1, [0, 1, 0, 1, 4, 1], ['#f2c21f', '#1d1f24', '#ffffff'], 1, ['br2', 'ml1', 'sb1'], '雷の名を持つ最速クラスの機体。'),
  F('saberwolf', 'CM-11 セイバーウルフ', '近接戦闘型', 32000, [1450, 900, 160, 27, 38, 1.6, 66, 145, 850, 1.1, 1.7, .9], 1.03, [6, 0, 5, 1, 0, 4], ['#c8d2dc', '#39506e', '#ff3b3b'], 0, ['gg1', 'sb2'], '獣のように獲物へ飛びかかる。'),
  F('turtle', 'HA-17 アイアンタートル', '重装甲型', 33000, [2500, 2100, 118, 14, 25, .85, 118, 90, 820, .7, 1, .95, 1.1], 1.2, [4, 2, 4, 2, 0, 5], ['#3f6b52', '#1f2d26', '#c4d94a'], 7, ['gg2', 'rl1', 'sb1'], '量産機中最高の耐久力。'),
  F('scorpion', 'QD-15 スコーピオン', '四脚特化型', 34000, [1500, 1000, 146, 18, 48, 1.3, 112, 125, 1050, 1.05, 1.1, 1.15, 1.25], 1.06, [3, 4, 5, 4, 2, 2], ['#b38b4d', '#3a2c1c', '#ff4d2e'], 2, ['rg1', 'gg1'], '砂漠を駆ける高速四脚。'),
  F('orion', 'SR-22 オライオン', '狙撃型', 38000, [1250, 760, 168, 20, 33, 1.3, 94, 120, 1900, 1.2, .95, 1.7], 1.05, [3, 5, 0, 0, 1, 6], ['#dfe9f5', '#39476b', '#6affd1'], 0, ['sn2', 'br1', 'sb1'], '星を射抜く狙撃手。'),
  F('mirage', 'ST-24 ミラージュ', 'ステルス型', 40000, [1150, 680, 186, 23, 34, 1.6, 78, 140, 1050, 2.2, 1.3, 1.2], .98, [7, 3, 3, 3, 3, 3], ['#4a5f7a', '#aab9c9', '#ff7af0'], 3, ['br2', 'lc1', 'sb1'], '光学迷彩の残像だけを残す。'),
  F('atlas', 'HW-26 アトラス', '重武装型', 46000, [2000, 1500, 138, 17, 34, 1, 165, 110, 1050, .75, .9, 1.05, 1.35], 1.18, [2, 4, 2, 2, 2, 5], ['#30343b', '#8d2020', '#ffb52e'], 0, ['hc1', 'ml2', 'gg2'], '最大の積載量を誇る移動砲台。'),
  F('kagerou', 'XF-31 カゲロウ', '高機動型', 48000, [1150, 640, 200, 26, 38, 2, 76, 165, 1000, 1.3, 1.35, 1.1], .95, [6, 1, 1, 5, 5, 2], ['#ff6a3d', '#fff2e6', '#25304a'], 1, ['br2', 'gg1', 'sb2'], '陽炎のように弾幕を抜ける。'),
  F('kerberos', 'SP-33 ケルベロス', '特殊任務型', 52000, [1700, 1150, 170, 22, 40, 1.4, 120, 140, 1300, 1.3, 1.25, 1.25, 1.2], 1.08, [5, 5, 5, 4, 2, 4], ['#5a1420', '#1b1b20', '#ffae00'], 0, ['rg1', 'ml1', 'sb1'], '三つの形態すべてが切り札。'),
  F('paladin', 'MF-40 パラディン', 'バランス型', 56000, [1800, 1300, 178, 23, 37, 1.5, 118, 145, 1200, 1.1, 1.35, 1.2, 1.15], 1.07, [5, 5, 4, 0, 2, 1], ['#f7f3e8', '#c79a2b', '#2d6cff'], 0, ['br2', 'rl2', 'sb2'], '聖騎士の名を継ぐ最高級主力機。'),
  F('raven', 'IX-66 レイヴン改', '試作型', 0, [1600, 1050, 205, 26, 39, 1.75, 102, 165, 1200, 1.4, 1.55, 1.2, 1.1], 1.04, [1, 5, 5, 1, 4, 7], ['#a3101f', '#17171b', '#ffcc33'], 0, ['br2', 'ml1', 'sb2'], '帝国の撃墜王から受け継いだ真紅の機体。', { reward: '紅のエース撃破で入手' }),
  F('omega', 'ΩX オメガブレイカー', '試作型', 0, [2300, 1700, 200, 26, 44, 1.7, 155, 175, 1500, 1.2, 1.6, 1.4, 1.35], 1.12, [7, 5, 5, 4, 5, 7], ['#14161c', '#4a4f5e', '#ff2e63'], 4, ['rg2', 'ml2', 'sb2'], '最終兵器の残骸から生まれた解放の象徴。', { reward: '最終作戦クリアで入手' }),
  F('genesis', 'GX-99 ジェネシス', '特殊任務型', 120000, [2100, 1500, 215, 27, 42, 1.9, 140, 180, 1600, 1.5, 1.5, 1.5, 1.25], 1.05, [1, 5, 1, 3, 5, 7], ['#ffffff', '#8fd3ff', '#ffd34d'], 0, ['lc2', 'rg1', 'sb2'], '人類最後の希望。究極の可変機。'),
  F('mantis', 'CM-29 マンティス', '近接戦闘型', 36000, [1220, 720, 182, 26, 36, 1.8, 72, 150, 950, 1.35, 1.4, 1.1], .98, [9, 1, 1, 1, 0, 2], ['#7fc241', '#23402a', '#ffd23f'], 1, ['br2', 'sb1'], '背中の大鎌を振り上げる暗殺機。敵の背後を取ると強い。', { gim: 'mantis', perk: 'back' }),
  F('valkyrie', 'XF-35 ヴァルキリー', '高機動型', 42000, [1380, 860, 190, 23, 35, 1.65, 92, 150, 1150, 1.2, 1.3, 1.2], 1, [11, 1, 4, 0, 5, 0], ['#f4f1fa', '#6d7fd8', '#f0c14b'], 0, ['br2', 'lc1', 'sb1'], '腰の長い装甲をなびかせる戦乙女。近くの味方を直す。', { gim: 'valk', perk: 'aid' }),
  F('musashi', 'CM-47 ムサシ', '近接戦闘型', 46000, [1600, 1000, 166, 27, 36, 1.7, 76, 150, 880, 1.1, 1.6, .95], 1.05, [8, 0, 5, 0, 1, 1], ['#b3202a', '#1c1d24', '#e8b33a'], 0, ['br2', 'sb2'], '二本の大太刀を背負う武者。斬るたびに装甲が戻る。', { gim: 'samurai', perk: 'iai' }),
  F('hercules', 'QD-41 ヘラクレス', '四脚特化型', 50000, [2100, 1650, 134, 16, 46, 1.15, 150, 120, 950, .85, 1.1, 1.05, 1.3], 1.14, [10, 2, 2, 4, 2, 5], ['#3d5296', '#1d2230', '#e8b040'], 0, ['hc1', 'gg2', 'rl1'], '甲虫の殻をまとう重戦機。四脚の守りは全機体で最も堅い。', { gim: 'beetle', perk: 'shell' }),
  F('bahamut', 'GX-90 バハムート', '特殊任務型', 98000, [2200, 1500, 206, 25, 43, 1.65, 150, 170, 1350, 1, 1.5, 1.3, 1.3], 1.12, [12, 5, 5, 1, 2, 8], ['#4b3a9c', '#1b1830', '#c25cff'], 0, ['lc2', 'ml2', 'sb2'], '竜の姿をした決戦機。弱った獲物を逃さない。', { gim: 'dragon', perk: 'maw' }),
  F('gaia', 'LB-01 ガイアドリル', '重装甲型', 0, [2300, 1750, 134, 18, 35, 1.1, 138, 120, 950, .8, 1.45, .95, 1.2], 1.12, [2, 2, 2, 2, 1, 5], ['#e0672a', '#3a3f48', '#ffd84a'], 0, ['gg2', 'rl1', 'sb1'], 'ルブラの採掘巨人の炉から生まれた掘削機。基地も戦車も貫く。', { gim: 'drill', perk: 'breaker', free: 'rubra', reward: '惑星ルブラを解放すると入手' }),
  F('gracia', 'LB-02 グレイシャ', '狙撃型', 0, [1550, 950, 174, 22, 38, 1.4, 112, 135, 1700, 1.25, 1.15, 1.5, 1.1], 1.05, [13, 3, 0, 5, 3, 6], ['#dcecf7', '#4f7fb0', '#8ff0ff'], 0, ['sn2', 'br2', 'sb1'], '氷の角を持つ白い狩人。冷えた銃身は再装填が速い。', { gim: 'stag', perk: 'frost', free: 'glacies', reward: '惑星グラキエスを解放すると入手' }),
  F('orca', 'LB-03 オルカ', '高速型', 0, [1560, 920, 210, 21, 34, 1.5, 106, 165, 1200, 1.2, 1.15, 1.15], 1.03, [14, 1, 0, 3, 4, 2], ['#1b2733', '#eef4f8', '#2fd0e0'], 0, ['br2', 'ml2', 'sb1'], 'アクアリスの海を支配した黒い高速機。水の上で傷がふさがる。', { gim: 'orca', perk: 'sea', free: 'aquaris', reward: '惑星アクアリスを解放すると入手' }),
  F('selene', 'LB-04 セレネ', '高機動型', 0, [1600, 920, 196, 27, 38, 1.9, 98, 180, 1350, 1.5, 1.3, 1.3], 1, [1, 5, 3, 5, 5, 9], ['#e9e4f5', '#6a55b0', '#ffe08a'], 0, ['lc1', 'br2', 'sb2'], '月の結晶と三日月を背負う機体。しばらく被弾しないと装甲が戻る。', { gim: 'moon', perk: 'moon', free: 'luna', reward: '惑星ルナを解放すると入手' }),
  F('phoenix', 'LB-05 フェニックス', '特殊任務型', 0, [1950, 1300, 212, 26, 42, 1.75, 138, 180, 1450, 1.2, 1.45, 1.35, 1.25], 1.07, [15, 5, 1, 1, 2, 7], ['#d8321f', '#7a1220', '#ffb52e'], 0, ['lc2', 'ml2', 'sb2'], '溶岩の海から飛び立った不死鳥。一度だけ、炎の中からよみがえる。', { gim: 'phoenix', perk: 'rebirth', free: 'ignis', reward: '惑星イグニスを解放すると入手' }),
];
export const FMAP = Object.fromEntries(FRAMES.map(f => [f.id, f]));
// 機体ごとの特技。部品を替えても機体に残る
export const PERKS = {
  back: ['背面強襲', '敵の背後からの攻撃は威力 +30%'], aid: ['戦乙女の加護', '自分と近くの味方の耐久が少しずつ回復'], iai: ['居合', '斬撃が当たるたびに装甲が 4% 回復'], shell: ['甲虫の殻', '四脚形態で受けるダメージ -25%'], maw: ['竜の顎', '耐久が半分以下の敵への威力 +25%'],
  breaker: ['掘削', '基地の施設・車両・砲台への威力 +40%'], frost: ['冷却銃身', 'すべての武器の再装填が 25% 速い'], sea: ['水の民', '水面の近くで耐久と装甲が回復'], moon: ['月光装甲', '被弾が止まると、3秒で装甲が満タンまで戻り始める'], rebirth: ['不死鳥', '出撃ごとに一度だけ、撃墜されても耐久 40% で復活'],
};
export const PATTERNS = ['無地', 'ストライプ', '迷彩', 'デジタル迷彩', 'タイガー', 'ハザード', 'スプラッシュ', 'ヘックス'];
export const EMBLEMS = ['なし', '翼', '星', '剣', '狼', '雷', '盾', '炎', '月'];
export const MARKINGS = ['なし', '01', '07', '13', '77', '99', 'ACE', '警', '零', '鋼'];
export const PALETTE = ['#e8edf2', '#ffffff', '#c8d2dc', '#8798ad', '#4b5563', '#23262e', '#14161c', '#2b5fa8', '#2d6cff', '#36c3d9', '#23e5c4', '#3f6b52', '#5c6b4f', '#7ac74f', '#b6f04a', '#f2c21f', '#ff9d2e', '#ff6a3d', '#c9541e', '#b8332f', '#a3101f', '#5a1420', '#ff5f8a', '#ff7af0', '#b04cff', '#6b2fb3', '#7a4a2a', '#d9b98a'];
export const STAT_INFO = [['hp', 'HP', 2800], ['armor', '装甲', 2600], ['fly', '飛行速度', 260], ['walk', '歩行速度', 34], ['quad', '四脚速度', 58], ['turn', '旋回', 2.4], ['load', '積載量', 210], ['boost', 'ブースト', 240], ['lock', '索敵距離', 2400], ['stealth', '隠密', 3.4], ['melee', '格闘', 2.2], ['snipe', '狙撃', 2]];

// ===== 敵 =====
export const ENEMIES = {
  fighter: { name: '帝国戦闘機 ヴェスパ', hp: 210, armor: 0, reward: 180, weapons: ['e_gun', 'e_missile'], mech: { form: 0, parts: [2, 1, 0, 0, 1, 3], scale: .85, fly: 105, turn: 1.25 } },
  tank: { name: '重戦車 グスタフ', hp: 380, armor: 220, reward: 220, weapons: ['e_cannon'], veh: 'tank', speed: 11 },
  apc: { name: '装甲車 ラット', hp: 320, armor: 100, reward: 160, weapons: ['e_gun'], veh: 'apc', speed: 22 },
  truck: { name: '輸送車両', hp: 1100, armor: 300, reward: 450, weapons: [], veh: 'truck', speed: 14 },
  mech: { name: '量産メカ ゾルダート', hp: 520, armor: 180, reward: 320, weapons: ['e_rifle', 'e_saber'], mech: { form: 1, parts: [2, 0, 0, 0, 0, 5], scale: .95, walk: 16, turn: 1.3, fly: 110 } },
  quad: { name: '四脚メカ タランチュラ', hp: 640, armor: 280, reward: 400, weapons: ['e_salvo', 'e_gun'], mech: { form: 2, parts: [4, 4, 2, 4, 0, 5], scale: 1, quad: 22, turn: 1.1, fly: 90 } },
  heavy: { name: '重装メカ パンツァー', hp: 1200, armor: 800, reward: 700, weapons: ['e_gat', 'e_rocket'], mech: { form: 1, parts: [2, 2, 2, 2, 2, 5], scale: 1.25, walk: 11, turn: .9, fly: 80 } },
  ace: { name: '帝国エース', hp: 1500, armor: 700, reward: 1800, weapons: ['e_ace', 'e_saber', 'e_missile'], ace: true, mech: { form: 0, parts: [1, 5, 5, 1, 4, 2], scale: 1.05, walk: 26, fly: 165, quad: 36, turn: 1.7, boost: 200 } },
  turret: { name: '対空砲台', hp: 420, armor: 180, reward: 150, weapons: ['e_flak'], veh: 'turret', static: true },
  gen: { name: '基地動力炉', hp: 1900, armor: 700, reward: 500, weapons: [], veh: 'gen', static: true, building: true },
  hqcore: { name: '司令部シールド中枢', hp: 3200, armor: 1200, reward: 1500, weapons: [], veh: 'core', static: true, building: true },
  outpost: { name: '友軍前哨基地', hp: 2600, armor: 800, reward: 0, weapons: [], veh: 'outpost', static: true, building: true },
};
export const BOSSES = {
  titan: { name: '巨人兵器 タイタン', sub: 'COLOSSAL HUMANOID WEAPON', hp: 31000, armor: 7000, wp: [
    { name: '左膝関節', b: 'shinL', p: [0, 0, .4], r: 6, hp: .1, k: 1.35, stun: 2.2, g: 'knee' }, { name: '右膝関節', b: 'shinR', p: [0, 0, .4], r: 6, hp: .1, k: 1.35, stun: 2.2, g: 'knee' },
    { name: '胸部リアクター', b: 'torso', p: [0, .4, .9], r: 7, hp: 1, k: 2, shut: true, g: 'core' }], reward: 6000, bgm: 'boss1', mech: { form: 1, parts: [2, 2, 5, 2, 2, 5], scale: 4.6, walk: 17, turn: .55, fly: 90 }, cols: ['#4a5148', '#23271f', '#ff5a1f'], weapons: ['e_boss'] },
  behemoth: { name: '重武装要塞 ベヒモス', sub: 'HEAVY SIEGE FORTRESS', hp: 52000, armor: 14000, wp: [
    { name: '左砲塔', b: 'torso', p: [1.8, .7, -1.3], r: 6.5, hp: .1, k: 1.4, stun: 1.2, g: 'mortar' }, { name: '右砲塔', b: 'torso', p: [-1.8, .7, -1.3], r: 6.5, hp: .1, k: 1.4, stun: 1.2, g: 'mortar' },
    { name: '誘導弾塔', b: 'torso', p: [0, -.7, -1.6], r: 6.5, hp: .1, k: 1.4, stun: 1.2, g: 'missile' }, { name: '排熱炉', b: 'pack', p: [0, 0, -.6], r: 9, hp: 1, k: 2, shut: true, g: 'core' }], reward: 9000, bgm: 'boss2', mech: { form: 2, parts: [4, 4, 2, 4, 2, 5], scale: 5, quad: 15, turn: .45, fly: 60 }, cols: ['#5b2d1c', '#2a1a14', '#ffb300'], weapons: ['e_boss'] },
  leviathan: { name: '空中戦艦 リヴァイアサン', sub: 'AERIAL DREADNOUGHT', hp: 42000, armor: 10000, wp: [
    { name: '左舷エンジン', p: [40, -1, -48], r: 13, hp: .1, k: 1.4, stun: .8, g: 'eng' }, { name: '右舷エンジン', p: [-40, -1, -48], r: 13, hp: .1, k: 1.4, stun: .8, g: 'eng' },
    { name: '艦底主砲', p: [0, -11, 60], r: 12, hp: .12, k: 1.4, stun: 1.5, g: 'gun' }, { name: '艦橋', p: [0, 20, -22], r: 14, hp: 1, k: 2, shut: true, g: 'core' }], reward: 11000, bgm: 'boss3', veh: 'levi', scale: 1, fly: 62, turn: .35, weapons: ['e_boss'] },
  raven1: { name: '紅の撃墜王 レイヴン', sub: 'CRIMSON ACE', hp: 20000, armor: 6000, reward: 7000, bgm: 'boss4', ace: true, retreat: .25, mech: { form: 0, parts: [1, 5, 5, 1, 4, 7], scale: 1.12, walk: 30, fly: 185, quad: 40, turn: 2, boost: 260 }, cols: ['#a3101f', '#17171b', '#ffcc33'], weapons: ['e_ace', 'e_saber', 'e_salvo'] },
  raven2: { name: '帝国最強 レイヴン・ノワール', sub: 'THE STRONGEST ACE', hp: 40000, armor: 12000, reward: 14000, bgm: 'boss4', ace: true, mech: { form: 0, parts: [1, 5, 5, 1, 5, 7], scale: 1.18, walk: 32, fly: 200, quad: 44, turn: 2.2, boost: 320 }, cols: ['#1a0c10', '#b3122a', '#ffd34d'], weapons: ['e_ace', 'e_saber', 'e_salvo'] },
  omega: { name: '最終巨大兵器 オメガ', sub: 'PLANETARY ANNIHILATOR', hp: 90000, armor: 22000, wp: [
    { name: '左障壁発生器', b: 'uarmL', p: [.9, .5, 0], r: 11, hp: .07, k: 1.4, stun: 1.6, g: 'shield', ph: 0 }, { name: '右障壁発生器', b: 'uarmR', p: [-.9, .5, 0], r: 11, hp: .07, k: 1.4, stun: 1.6, g: 'shield', ph: 0 },
    { name: '主推進器', b: 'pack', p: [0, 0, -.9], r: 13, hp: .09, k: 1.5, stun: 5, shut: true, g: 'eng', ph: 1 }, { name: 'オメガ・コア', b: 'torso', p: [0, .3, 1.1], r: 12, hp: 1, k: 1.8, shut: true, g: 'core', ph: 2 }], reward: 40000, bgm: 'boss5', mech: { form: 2, parts: [7, 5, 5, 4, 5, 7], scale: 7, walk: 20, quad: 17, turn: .5, fly: 70 }, cols: ['#15161d', '#3b1030', '#ff2e63'], weapons: ['e_boss'] },
};

// ===== 惑星 =====
export const BIOMES = { plain: '草原', forest: '森林', desert: '砂漠', snow: '雪山', volcano: '火山', crater: '巨大クレーター', canyon: '大渓谷', city: '軍事都市', waste: '荒廃帯' };
export const SEEDS = [
  ['plain', 0, 0], ['desert', 4600, 3600], ['desert', 8600, 7600], ['forest', -4300, 3400], ['forest', 8800, -11500], ['snow', -2600, -7200], ['snow', 3400, -11800],
  ['volcano', 11200, -2600], ['crater', -10600, 1200], ['canyon', 2600, 11200], ['canyon', 14600, 13200], ['city', -7400, 10400], ['waste', -11800, -7400], ['waste', -15200, -13200], ['desert', -14500, 14500], ['forest', 15000, 4300], ['plain', 5600, -4300]];
export const POIS = [
  { id: 'home', name: '解放軍基地 アルタイル', x: 0, z: 0, r: 330, kind: 'home' },
  { id: 'b1', name: '砂漠前哨基地 サンドファング', x: 2300, z: 2700, r: 260, kind: 'ebase', lv: 1 },
  { id: 'b2', name: '氷壁要塞 フロストゲート', x: -2300, z: -6300, r: 300, kind: 'ebase', lv: 2 },
  { id: 'b3', name: '火山精錬基地 ムスペル', x: 8900, z: -900, r: 280, kind: 'ebase', lv: 3 },
  { id: 'b4', name: '渓谷兵站基地 リフト', x: 4600, z: 9300, r: 270, kind: 'ebase', lv: 3 },
  { id: 'b5', name: '密林補給基地 グリーンヘル', x: -5200, z: 4300, r: 260, kind: 'ebase', lv: 2 },
  { id: 'city', name: '軍事都市 ネオ・レギオン', x: -7400, z: 10400, r: 1050, kind: 'city', lv: 4 },
  { id: 'hq', name: '帝国軍総司令部 アイアンスローン', x: -11800, z: -7400, r: 420, kind: 'hq', lv: 5 },
];

// ===== 仲間 =====
export const PILOTS = [
  { id: 'rex', name: 'レックス', frame: 'guardian', skill: { dmg: 1.05, acc: 1, hp: 1.1 }, role: '突撃', price: 0, lines: ['任せろ、道を開ける!', '一機撃墜! どうだ隊長!', 'くそっ、脱出する!', '背中は預けたぜ、隊長。'], desc: '熱血漢の副隊長。前線で敵を引きつける。' },
  { id: 'yui', name: 'ユイ', frame: 'hawkeye', skill: { dmg: 1.2, acc: 1.4, hp: .9 }, role: '狙撃', price: 0, lines: ['照準、合いました。', '目標、沈黙。', '被弾……離脱します。', '風を読んで、撃つだけ。'], desc: '冷静な狙撃手。遠距離から確実に援護する。' },
  { id: 'gald', name: 'ガルド', frame: 'bastion', skill: { dmg: 1.1, acc: .9, hp: 1.6 }, role: '重装', price: 8000, lines: ['壁になってやる。', 'ふん、もろいな。', 'すまん……先に戻る。', '俺より後ろにいろ。'], desc: '元重機乗りの大男。とにかく硬い。' },
  { id: 'shion', name: 'シオン', frame: 'phantom', skill: { dmg: 1.25, acc: 1.2, hp: .9 }, role: '遊撃', price: 14000, lines: ['気づかれる前に終わらせる。', '影から失礼。', '見つかった……退くわ。', '静かに行きましょう。'], desc: '元帝国諜報員。裏の事情に詳しい。' },
  { id: 'kai', name: 'カイ', frame: 'swallow', skill: { dmg: 1.1, acc: 1.1, hp: 1 }, role: '高機動', price: 18000, lines: ['いっけぇぇ!', '見た? 今の見た!?', 'うわっ、ごめん! 離脱!', '僕がいちばん速いんだ!'], desc: '最年少の天才パイロット。' },
  { id: 'nova', name: 'ノヴァ', frame: 'protozero', skill: { dmg: 1.45, acc: 1.4, hp: 1.3 }, role: '万能', price: 45000, lines: ['演算完了。攻撃します。', '敵性反応、消失。', '機体損傷。帰投します。', '私は、あなたを守るために造られた。'], desc: '戦闘用AI。機体と一体化した存在。' },
];
export const PIMAP = Object.fromEntries(PILOTS.map(p => [p.id, p]));
export const SPEAKERS = {
  mira: { name: '管制官 ミラ', col: '#5fe0ff', pitch: 1.35 }, doc: { name: '整備長 ゲンゾウ', col: '#ffc05f', pitch: .7 }, cmd: { name: '司令 ハルバート', col: '#9dffb0', pitch: .8 },
  varg: { name: '帝国総帥 ヴァルガス', col: '#ff4d5e', pitch: .55 }, raven: { name: '撃墜王 レイヴン', col: '#ff8a3d', pitch: .95 }, enemy: { name: '帝国軍兵士', col: '#ff7b7b', pitch: .9 }, sos: { name: '緊急通信', col: '#ffe14d', pitch: 1.1 },
  ...Object.fromEntries(PILOTS.map((p, i) => [p.id, { name: p.name, col: ['#ff9d5f', '#b6f04a', '#d9b98a', '#c58aff', '#6ad8ff', '#ffffff'][i], pitch: [.9, 1.4, .6, 1.2, 1.5, 1.6][i] }])),
};

// ===== ミッション =====
// kind: base=動力炉破壊, hq=司令部, convoy=輸送隊, boss=巨大兵器, ace=エース
export const MISSIONS = [
  { id: 'm1', ch: 1, name: '灰色の砂塵', kind: 'base', poi: 'b1', near: false, count: 3, garrison: { turret: 2, tank: 2, fighter: 2, mech: 1 }, tod: .36, reward: { cr: 4000, parts: ['h1'] },
    brief: ['今夜、砂漠を渡る風は北向きだ。敵の警戒は薄い。', '帝国が惑星ヴェルダを占領して十二年。', '我々「第七特務隊」は、最新鋭の可変戦闘機による反攻作戦を開始する。', '最初の目標は砂漠前哨基地サンドファング。動力炉を三基すべて破壊し、補給線を断て。'],
    start: [['mira', '第七特務隊、作戦空域へ。方位は黄色のマーカーを確認してください。'], ['cmd', '動力炉三基を破壊しろ。Fキーの変形で状況に合わせて戦え。'], ['rex', 'いよいよ反撃開始だな、隊長!']], mid: [['rex', '十二年分の借りだ。利子もつけて返すぜ!'], ['enemy', '敵襲! 可変機だと!? 本部に連絡しろ!'], ['mira', '動力炉の出力低下を確認。その調子です!']], win: [['mira', '基地機能、完全に停止! 作戦成功です!'], ['varg', '……虫けらが一匹、飛び回っているようだな。']] },
  { id: 'm2', ch: 2, name: '鉄の護送隊', kind: 'convoy', at: [5400, 5200], count: 6, garrison: { apc: 2, tank: 1, fighter: 2 }, tod: .66, reward: { cr: 5000, weapons: ['rl1'] },
    brief: ['サンドファングで押収した帳簿に、妙な荷の記録があった。', '敵の輸送隊が新型兵器の部品を運んでいる。', '輸送車両を六台すべて撃破し、中身を確認する。', '地上目標には四脚形態と重火器が有効だ。'],
    start: [['mira', '砂丘地帯に輸送隊を確認。護衛に注意してください。'], ['yui', '車列、見えました。いつでもどうぞ。']], mid: [['gald', '荷台が沈み込んでいる。……重すぎるな、あれは。'], ['enemy', '積荷を守れ! これを失えば首が飛ぶぞ!']], win: [['doc', 'こいつは……巨大メカの関節だ。連中、とんでもねえもんを組み立ててやがる。']] },
  { id: 'm3', ch: 3, name: '巨人、目覚める', kind: 'boss', boss: 'titan', at: [-4300, 3000], garrison: { mech: 2, fighter: 1 }, tod: .3, reward: { cr: 9000, parts: ['t2'] },
    brief: ['護送隊の中身は「脚」だった。残りの部品は、すでに組み上がっていたらしい。', '森林地帯で巨大兵器の起動を確認。', '全高四十メートルの巨人兵器「タイタン」。', '衝撃波は空中か跳躍で回避できる。足を止めるな。'],
    start: [['mira', '巨大な熱源、接近中! これは……大きすぎます!'], ['gald', 'でかけりゃ的も大きいってことだ。']], mid: [['doc', '動きに癖がある。まるで、人が乗ってるみてえだ……。'], ['mira', 'タイタンの出力が上昇! 攻撃が激しくなります!'], ['cmd', '怯むな! 装甲はもう限界だ!']], win: [['rex', 'やった……本当に倒しちまった!'], ['raven', '面白い。タイタンを墜とすとはな。次は俺が相手をしよう。']] },
  { id: 'm4', ch: 4, name: '氷壁の要塞', kind: 'base', poi: 'b2', count: 4, garrison: { turret: 4, mech: 2, quad: 1, fighter: 2, heavy: 1 }, tod: .55, reward: { cr: 9000, parts: ['e1'], weapons: ['sn1'] },
    brief: ['タイタンの炉心には、誰かの操縦の記録が積まれていた。記録の送り元はこの要塞だ。', '雪山の要塞フロストゲートは敵の通信中枢だ。', '動力炉四基を破壊し、帝国の目と耳を奪う。', '対空砲台が多い。地上からの接近も検討せよ。'],
    start: [['mira', '気温マイナス四十度。機体の凍結に注意を。'], ['shion', 'この要塞、昔いたことがあるわ。守りは固いわよ。']], mid: [['shion', '地下の記録庫は、私が焼いてくる。あなたは炉を。'], ['enemy', '第二防衛線、突破されました!']], win: [['mira', '敵通信網の沈黙を確認! これで奇襲が可能になります!']] },
  { id: 'm5', ch: 5, name: '紅の死神', kind: 'ace', boss: 'raven1', at: [5600, -4300], garrison: { fighter: 2 }, tod: .74, reward: { cr: 11000, parts: ['w2'] },
    brief: ['差出人は「空が決める」とだけ記している。', '帝国の撃墜王レイヴンから、一騎打ちの申し込みが届いた。', '罠の可能性もあるが、奴を野放しにはできない。', '相手も変形する。距離と形態を見極めろ。'],
    start: [['raven', '来たか。名乗りは不要だ。空が決めてくれる。'], ['mira', '真紅の機体、高速で接近!']], mid: [['mira', '……今の、左への半回転。まさか。'], ['raven', 'はは……! 久しぶりだ、この震えは!']], win: [['raven', '今日はここまでだ。貴様は、俺が墜とす。必ずだ。'], ['rex', '逃げやがった……だが、勝ちは勝ちだぜ隊長!']] },
  { id: 'm6', ch: 6, name: '灼熱のベヒモス', kind: 'boss', boss: 'behemoth', at: [9300, -2400], garrison: { quad: 2, tank: 2 }, tod: .8, reward: { cr: 14000, parts: ['lg4'], weapons: ['hc1'] },
    brief: ['ミラが過去の戦闘記録を調べている。だが、敵は待ってくれない。', '火山地帯に陸上要塞「ベヒモス」が展開。', '砲撃で周辺の集落が焼かれている。直ちに撃破せよ。', '着弾予告の赤い円から離れること。'],
    start: [['cmd', '民間人の避難は済んでいる。遠慮はいらん、叩き潰せ!'], ['doc', '背中の砲塔が厄介だ。横に回り込め!']], mid: [['gald', '足元が溶岩だ。動き続けろ、止まるな!'], ['mira', 'ベヒモス、全砲門開放! 弾幕に注意してください!']], win: [['kai', 'すっごい爆発! 隊長、最高!']] },
  { id: 'm7', ch: 7, name: '空中戦艦を墜とせ', kind: 'boss', boss: 'leviathan', at: [-9800, 1500], garrison: { fighter: 4 }, tod: .5, reward: { cr: 16000, parts: ['e2'], weapons: ['lc1'] },
    brief: ['基地には四百人が残っている。逃がす時間は無い。', '空中戦艦「リヴァイアサン」が我が基地へ進路を取った。', '巨大クレーター上空で迎え撃つ。', '戦闘機形態での空戦が主体となる。掃射レーザーの予告線に注意。'],
    start: [['mira', '艦影捕捉! 全長百八十メートル!'], ['yui', '墜とせば、制空権はこちらのものです。']], mid: [['doc', '基地から見えるぞ……! 頼む、墜としてくれ!'], ['varg', '小虫一匹に何を手こずっている! 主砲を使え!']], win: [['mira', 'リヴァイアサン、轟沈! 空が……空が戻ってきました!']] },
  { id: 'm8', ch: 8, name: '軍事都市強襲', kind: 'base', poi: 'city', count: 5, garrison: { turret: 4, tank: 2, heavy: 2, mech: 3, fighter: 2, apc: 1 }, tod: .92, reward: { cr: 18000, parts: ['t5'], weapons: ['gg2'] },
    brief: ['シオンが昔使っていた搬入路から、市街へ侵入する。', '帝国最大の工廠、軍事都市ネオ・レギオンに夜襲をかける。', '市街に分散した動力炉四基を破壊し、兵器生産を止める。', '高層ビルを盾にして戦え。'],
    start: [['shion', '街の灯りに紛れて行きましょう。'], ['mira', '都市防衛隊が起動。多数の敵影です!']], mid: [['doc', '地下に、とんでもなく深い空洞がある。……何を造ってやがった?'], ['enemy', '工廠が燃えている! 増援はまだか!']], win: [['doc', '生産ラインは完全停止だ。帝国に新しい兵器はもう作れねえ!']] },
  { id: 'm9', ch: 9, name: '紅の決着', kind: 'ace', boss: 'raven2', at: [2600, 11200], garrison: { ace: 1 }, tod: .72, reward: { cr: 22000, frame: 'raven' },
    brief: ['彼の本名はユーリ・アサギリ。ミラの兄だ。……どう向き合うかは、君に任せる。', 'レイヴンが最後の決闘を望んでいる。場所は大渓谷。', '奴は専用機「ノワール」に乗り換えた。帝国最強の一機だ。', 'これが最後だ。決着をつけてこい。'],
    start: [['raven', '帝国も、解放もどうでもいい。俺と貴様、どちらが上か。それだけだ。']], mid: [['mira', '兄さん! もうやめて!'], ['raven', 'まだだ! もっと俺に、本物の空を見せてみろ!']], win: [['raven', '……見事だ。俺の機体を持っていけ。総帥を……頼む。'], ['mira', '敵エース機、沈黙。……お疲れさまでした、隊長。']] },
  { id: 'm10', ch: 10, name: '帝国司令部陥落', kind: 'hq', poi: 'hq', count: 3, garrison: { turret: 5, heavy: 2, mech: 3, quad: 2, ace: 1, fighter: 3 }, tod: .22, reward: { cr: 28000, parts: ['e5'], weapons: ['rg1'] },
    brief: ['三十二の町から集まった四千人が、君たちの後ろにいる。', '総司令部アイアンスローンへの総攻撃を開始する。', 'シールド中枢を三基破壊すれば、司令部は丸裸になる。', '総帥ヴァルガスを追い詰めろ。'],
    start: [['cmd', '全軍に告ぐ。今日、我々はこの惑星を取り戻す!'], ['varg', '愚かな。この玉座がどれほどの屍の上にあると思う。']], mid: [['raven', '……聞こえるか、隊長。中枢の三基目は、南側の壁が薄い。'], ['mira', 'シールド強度低下! あと少しです!'], ['varg', 'よかろう……ならば、すべてを終わらせてやる。']], win: [['mira', '司令部制圧! ……待ってください、地下から巨大な反応が……!']] },
  { id: 'm11', ch: 11, name: 'THE BATTLE FOR THE PLANET', kind: 'boss', boss: 'omega', at: [-14600, -12200], garrison: { heavy: 1, fighter: 2 }, tod: .7, reward: { cr: 60000, frame: 'omega' }, final: true,
    brief: ['大気が燃えるまで、六時間。', '最終巨大兵器「オメガ」が起動した。惑星そのものを焼き払う力を持つ。', '奴も三つの形態に変形する。戦いながら弱点を見極めろ。', '……全員で帰ってこい。命令だ。'],
    start: [['varg', '見よ! これこそ帝国の、いや、神の御姿だ!'], ['rex', '隊長、最後まで付き合うぜ!'], ['mira', '全戦力、あなたに託します。どうか……!']], mid: [['raven', 'オメガは次に左へ半回転する。……俺の癖だ、間違いない。撃て!'], ['varg', '馬鹿な……オメガが、押されているだと!?'], ['cmd', '今だ! この惑星の未来を撃ち抜け!']], win: [['varg', '我が……帝国が……。'], ['mira', '敵反応、完全に消失。……勝ちました。私たち、勝ったんです!'], ['cmd', 'よくやった。この空は、もう誰のものでもない。自由だ。']] },
];
// 僚機の個人任務。need=解放に必要な作戦 / who=依頼主(雇用済みのとき受けられる)
export const SIDES = [
  { id: 'x1', side: true, who: 'rex', need: 'm2', lv: 3, name: '地図にない町', kind: 'defend', at: [4300, 4200], count: 4, garrison: { mech: 5, tank: 2, fighter: 3, quad: 1 }, tod: .7, reward: { cr: 7000, parts: ['h3'] },
    brief: ['レックスの故郷に、町へ戻った人々がいる。', 'その避難所を狙って、帝国の掃討部隊が動き出した。', '四度の攻撃から避難所を守り抜け。避難所の耐久が尽きると失敗となる。'], start: [['rex', '……ここだ。看板も残っちゃいねえけど、俺の町だ。'], ['sos', '兵隊さん、来てくれたのか……! 地下に、子どもたちがいるんだ!']], mid: [['rex', '一歩も通すな! ここだけは、もう二度と!']], win: [['rex', '守れた……。今度は、守れたんだ。']] },
  { id: 'x2', side: true, who: 'yui', need: 'm4', lv: 4, name: '九回待って、一回撃つ', kind: 'hunt', at: [-3300, -4300], count: 4, garrison: { heavy: 3, mech: 2 }, tod: .44, reward: { cr: 9000, weapons: ['sn1'] },
    brief: ['雪山に、帝国の狙撃部隊が潜んでいる。', '隊を率いるのは、ユイの父を撃った男だという。', '遠くから撃ち合うか、懐へ飛び込むか。狙撃機は背中が弱い。'], start: [['yui', '私情は持ち込みません。……そのつもりです。'], ['mira', '赤い照準線が見えたら、すぐに横へ!']], mid: [['yui', '一人目。……風が、変わりました。']], win: [['yui', '終わりました。父さん、私は笑って撃たなかったよ。']] },
  { id: 'x3', side: true, who: 'gald', need: 'm5', lv: 5, name: '四十七人の道', kind: 'escort', at: [6200, -2600], count: 3, garrison: { mech: 4, fighter: 4, apc: 2, quad: 2 }, tod: .3, reward: { cr: 11000, parts: ['lg3'] },
    brief: ['火山のふもとから、避難民四十七人を乗せた車列が出発する。', '道はガルドが十五年前に造ったものだ。', '三台のうち一台でも到着すれば成功。全車が無事なら追加報酬が出る。'], start: [['gald', 'この道は俺が造った。落石の場所も、全部覚えている。'], ['sos', '運転手です。速くは走れませんが……お願いします!']], mid: [['gald', '半分だ。あと半分、歩ける。いや、走れる。']], win: [['gald', '……四十五、四十六、四十七。よし。']] },
  { id: 'x4', side: true, who: 'shion', need: 'm6', lv: 6, name: '二重の影', kind: 'raid', poi: 'b5', count: 4, garrison: { turret: 4, mech: 2, ace: 1 }, tod: .96, reward: { cr: 13000, parts: ['w4'] },
    brief: ['密林の監視網に、シオンの正体を示す記録が残っている。', '監視塔四基を、警報が鳴る前に破壊せよ。制限時間は百五十秒。', '間に合わなくても作戦は続くが、増援が押し寄せる。'], start: [['shion', '私の後始末よ。付き合わせて、ごめんなさい。'], ['mira', '警報まで百五十秒。静かに、速く!']], mid: [['shion', 'あと少し。……ふふ、あなた、諜報員に向いているわ。']], win: [['shion', '全部消えた。これで私は、ただのシオン。']] },
  { id: 'x5', side: true, who: 'kai', need: 'm7', lv: 7, name: '一番速いやつ', kind: 'race', at: [900, -1500], count: 14, garrison: {}, tod: .34, reward: { cr: 12000, parts: ['e3'] },
    brief: ['山向こうの町で疫病が出た。薬を届けるため、最短の空路を試験する。', '十四の光る輪を、順番にくぐり抜けろ。', '制限時間は八十秒。人型では間に合わない。'], start: [['kai', '隊長、競争しよう! ……って、今日は薬が本物だから真剣にね!']], mid: [['kai', '半分! いい線いってるよ!']], win: [['kai', '着いた! 薬、間に合ったって! やったあ!']] },
  { id: 'x6', side: true, who: 'nova', need: 'm8', lv: 9, name: '心の在処', kind: 'nova', at: [-8200, -2600], count: 1, garrison: { ace: 2, mech: 2 }, tod: .82, reward: { cr: 18000, weapons: ['lc2'] },
    brief: ['ノヴァと同じ設計の無人機群が、単独で活動を始めた。', '命令は「すべてを排除せよ」。止める者は、もういない。', '同型機を破壊し、中枢を積んだタイタンを停止させよ。'], start: [['nova', '同型機を確認。……姉妹、と呼ぶべきでしょうか。'], ['doc', '名前なんざ何でもいい。帰ってこい、ノヴァ。']], mid: [['nova', '彼女たちに、声が届きません。最初の命令が、違ったのです。']], win: [['nova', '停止を確認。……おやすみなさい。']] },
  { id: 'x7', side: true, who: 'cmd', need: 'm11', lv: 13, name: '残り火', kind: 'rush', at: [-9800, 1500], count: 3, garrison: {}, tod: .72, reward: { cr: 50000, weapons: ['rg2'] },
    brief: ['帝国は降伏したが、自動兵器は命令を待たずに動き続けている。', 'タイタン、ベヒモス、リヴァイアサン。三機の巨大兵器が巨大クレーターに集結した。', '三連戦となる。戦いの合間に補給を投下する。これが、本当の最後だ。'], start: [['cmd', '私の図面から生まれた子らだ。……終わらせてやってくれ。'], ['raven', '病室から見ている。無様な飛び方はするなよ。']], mid: [], win: [['mira', 'すべての赤い光が、消えました。……終わったんですね、本当に。']] },
];
export const MMAP = Object.fromEntries([...MISSIONS, ...SIDES].map(m => [m.id, m]));
