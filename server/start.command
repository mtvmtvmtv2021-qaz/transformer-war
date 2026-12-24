#!/bin/bash
# TRANSFORMER WAR 起動(Mac: ダブルクリック)
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.volta/bin"
for d in "$HOME"/.nvm/versions/node/*/bin; do [ -d "$d" ] && PATH="$d:$PATH"; done
pause() { echo; read -r -p "  Enterキーで閉じます " _; }
if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js が見つかりません。サーバーの起動には Node.js 18 以上が必要です。"
  echo
  echo "   1. https://nodejs.org/ja を開き「LTS」版をダウンロードしてインストール"
  echo "   2. もう一度 start.command をダブルクリック"
  echo
  echo "  ※ 一人で遊ぶだけなら、サーバーなしで index.html を Chrome で開けば遊べます。"
  echo
  read -r -p "  Enterキーでダウンロードページを開きます(閉じるだけなら Ctrl+C) " _ && open "https://nodejs.org/ja/download"
  exit 1
fi
if [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo; echo "  Node.js が古いため起動できません(現在 $(node -v) / 必要 v18 以上)。"; echo "  https://nodejs.org/ja から LTS 版を入れてください。"; pause; exit 1
fi
node server.js --open || pause
