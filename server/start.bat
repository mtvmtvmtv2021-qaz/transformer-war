@echo off
chcp 65001 >nul
title TRANSFORMER WAR サーバー
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node -e "process.exit(+process.versions.node.split('.')[0] < 18 ? 1 : 0)"
if errorlevel 1 goto oldnode
echo.
echo   初回に「Windows セキュリティ」の確認が出たら「アクセスを許可する」を選んでください。
echo   (同じWi-Fiの友達が参加するために必要です)
node server.js --open
if errorlevel 1 pause
exit /b

:nonode
echo.
echo   Node.js が見つかりません。サーバーの起動には Node.js 18 以上が必要です。
echo.
echo    1. https://nodejs.org/ja を開き「LTS」版をダウンロードしてインストール
echo    2. もう一度 start.bat をダブルクリック
echo.
echo   ※ 一人で遊ぶだけなら、サーバーなしで index.html を Chrome で開けば遊べます。
echo.
echo   何かキーを押すとダウンロードページを開きます(閉じるだけなら右上の×)。
pause >nul
start "" "https://nodejs.org/ja/download"
exit /b 1

:oldnode
echo.
echo   Node.js が古いため起動できません(v18 以上が必要)。現在のバージョン:
node -v
echo   https://nodejs.org/ja から LTS 版を入れてください。
pause
exit /b 1
