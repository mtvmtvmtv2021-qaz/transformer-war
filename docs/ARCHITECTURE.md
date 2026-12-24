# TRANSFORMER WAR — 開発契約書(全担当者必読)

可変メカ(戦闘機⇔人型⇔四脚)の3Dアクション。**1ファイルの index.html**(three.js 0.188 同梱、外部通信・外部素材なし)+ Node製WebSocketサーバー。UIは日本語。操作は**キーボードのみ**。
品質目標: 商用AAAタイトルの映像監督・UIディレクターが見て「本気の作品」と認めること。低ポリを言い訳にしない。造形の密度、光、配色、動き、手触り、読みやすさで勝つ。

## 絶対条件: Chromebookで動く
| | LOW(Chromebook) | MEDIUM | HIGH |
|---|---|---|---|
| ドローコール(戦闘中) | ≤ 90 | ≤ 160 | ≤ 260 |
| 三角形 | ≤ 110k | ≤ 260k | ≤ 600k |
| 後処理 | なし | 軽量のみ | 可 |
| 影 | ブロブのみ | 1024 | 2048 |
| 目標 | 30fps以上(Intel内蔵GPU, 4GB RAM) | 45+ | 60 |
毎フレームのメモリ確保(new/クロージャ/配列)を避ける。index.html 全体で 2.5MB 以下。素材はすべて手続き生成。見た目の改善は「焼き込み・頂点色・小さい共有テクスチャ・安いシェーダー」で行い、LOWでも美しく見せる。LOWで重い処理は必ず G.q で分岐。

## 座標・規約
- +Y上、前方 = (sin yaw, 0, cos yaw)、**左 = +X側** (cos yaw,0,-sin yaw)。yaw増加=左旋回。1unit=1m。人型の身長 約8.5m。
- 惑星は 32768m 四方で周回(core.js wrap/near)。コードは ES modules、`import * as THREE from 'three'`。既存コードは密度の高い書き方。新規分は読みやすくてよい。
- 共有状態は `G`(core.js)。G.q=品質, G.scene, G.camera, G.renderer, G.units, G.player, G.world, G.fx, G.audio, G.hud, G.ui, G.base, G.net, G.mission, G.save, G.settings, G.diff, G.mode('boot'|'title'|'base'|'cine'|'play'), G.paused, G.time, G.dt, G.shake, G.later(秒, fn), G.order(僚機指令 0自由 1集中攻撃 2援護), G.waypoint({x,z,label}|null)

## モジュールと担当(自分のファイル以外は編集禁止。必要な変更は最終報告に書く)
- **A 環境グラフィックス**: world.js, fx.js, post.js(新規)
- **B メカ/モデル**: mech.js, geo.js
- **C HUD/UI**: hud.js, ui.js, style.css(新規)
- **D 基地/シネマ**: base.js(新規)
- **E サウンド**: audio.js
- **F 戦闘/AI**: units.js, combat.js, ai.js, boss.js
- **G オンライン**: net.js(新規), server/
- **統括**: main.js, player.js, mission.js, core.js, data.js, save.js, template.html, build.mjs

## インターフェース
### 既存(コードを読むこと。公開名・引数・意味を維持)
world.js World(init/update/height/floor/solid/los/pushOut/collidersAt/biomeAt/mapCanvas/sky_/timeName/reset/poi), fx.js FX, audio.js Audio(start/play/sfx/engine/say/hush/apply/vol), mech.js MechRig/VehRig/weaponGeometry, units.js, combat.js Combat, save.js(Saves, stats(mech), mech(), weight, ownedParts, addFrame, rigCfg, repairCost, newSave), data.js
### post.js  `class Post { constructor(renderer); setSize(w,h,pixelRatio); render(scene,camera,dt) }`  LOWでは renderer.render をそのまま呼ぶだけ。
### hud.js  `class HUD`
constructor()(#hud にDOM生成) / show(bool) / update(dt)(毎フレーム。重い更新は8Hz、変化時のみDOM更新) / hurt(srcPos,dmg)(被弾方向+赤縁) / hitMark(killed) / notice(text,'info'|'warn'|'good') / pop(text)(撃破・部位破壊の小表示) / radio(who,text)(SPEAKERSのid。キュー、顔ウィンドウ、タイプ表示。G.audio.sfx('radio')とG.audio.say) / clearRadio() / banner(title,sub,'mission'|'boss'|'win'|'fail') / toggleMap() , mapOpen / fade(cssColor,秒,戻す?) / countdown等は自由。
player から読む値: G.player(unit) の hp,maxHp,armor,maxArmor,energy,form(0戦闘機1人型2四脚),pos,vel,yaw,pitch,roll,spd,weapons[{d:武器def,ammo,res,rel,cd}],wi,parts/pmax/pbroken(units.jsのPART_NAME),lock(unit|null),lockT(0..1 ロック完了度),incoming(誘導弾の最短距離 or 1e9),fpv(bool),rig.morphing,rig.mt。僚機は G.units の kind==='ally'、オンライン味方は remote。
### ミッション表示 G.mission = { name, objs:[{text,done}], marks:[{x,y,z,label,type:'target'|'goal'|'ally'|'crate'|'way'}], boss: unit|null, state:'active'|'win'|'fail', time }(null可)
### ui.js  `class UI`
open(name,params) / close() / isOpen / key(e)(keydown時にmain.jsが先に渡す。処理したらtrue) / back()。↑↓・WASDで移動、←→で値変更、Enter/Spaceで決定、Escで戻る。マウスも補助で可。
画面名: title, difficulty, load, settings, keys, help, story, base(施設メニュー), hangar, maint, armory, lab, command, brief, team, save, pause(Tab: ミッション状況/僚機指令/基地へ帰投/セーブ/設定/操作), over(撃墜), result(win/fail,報酬), online, room, ending
UIが呼ぶゲーム操作 `G.game`: newGame(diff) / load(slot) / save(slot)('auto','1','2','3')→bool / sortie(missionId|null) / toBase() / retry() / resume() / quitToTitle() / applySettings()(G.settings変更後に必ず) / rigChanged()(機体・塗装・パーツ変更後) / toggleFullscreen()
G.settings = { quality:'low|medium|high', bgm,sfx,voice(0..1), autoRes, assist(旋回補助), voiceOn, server:'ws://…', name, keys:{action:code} }。キー割当の一覧は player.js の ACTIONS(=[{id,name,def}])。
### base.js  `class Base`
constructor() / scene, camera / enter() / update(dt) / resize(aspect) / focus(id)(hangar|maint|armory|lab|command|catapult|title へカメラを滑らかに移動) / refreshMech(override?)(現在の機体。overrideは {frame} や {part:'h3'} や {weapon:'rg1'} の試着プレビュー、null可) / cycleForm()(3形態変形プレビュー) / playLaunch(full, onDone)(full=true: 仕様の7段階オープニング 約25秒。false: 短縮版 約6秒) / skip() / caption コールバックは G.hud.caption(text) を使用(hud.jsが実装)。
### net.js  `class Net`(詳細は net.js 担当がserver.jsの既存プロトコルに合わせる)
connect(url,name)→Promise / connected / id / room / rooms / err / create(mode,priv) / join(code) / list() / ready(v) / team(v) / setMission(id,diff) / start() / leave() / playing / isHost / count() / ev(e)(戦闘イベント送信) / hit(unit,dmg,part) / update(dt) / onchange(UI再描画用) / cloudSave(key,data) / cloudLoad(key)。
main.js 側で用意: G.game.netStart(info)(出撃), G.game.netOver(info), G.game.netClosed(msg)。

## 開発・確認方法
```
ESBUILD=<esbuildの場所> node build.mjs          # src/ から index.html を作る
ENTRY=src/main.js TPL=src/template.html OUT=dev.html ESBUILD=<esbuildの場所> node build.mjs --dev
CLANG=<clang++> WASMLD=<wasm-ld> sh cpp/build.sh   # 爆発の計算(C++)を変えたときだけ
node server/test.mjs                              # サーバーの自動テスト
```
- `window.TW` に G があり、TW.step(dt,n) で決定論的に進められる。
