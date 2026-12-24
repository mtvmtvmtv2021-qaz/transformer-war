#!/bin/sh
# TRANSFORMER WAR 起動(Linux / Chromebook の Linux 環境)   使い方: sh start.sh   ポート変更: PORT=8090 sh start.sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1 && ! command -v nodejs >/dev/null 2>&1; then
  echo
  echo "  Node.js が見つかりません。サーバーの起動には Node.js 18 以上が必要です。"
  echo
  echo "  [Chromebook / Debian / Ubuntu] 次の1行を実行してから、もう一度起動してください:"
  echo "      sudo apt update && sudo apt install -y nodejs"
  echo
  echo "  [その他の Linux] https://nodejs.org/ja から LTS 版を入れてください。"
  echo "  ※ 一人で遊ぶだけなら、サーバーなしで index.html を Chrome で開けば遊べます。"
  echo
  exit 1
fi
NODE=$(command -v node || command -v nodejs)
if [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo
  echo "  Node.js が古いため起動できません(現在 $("$NODE" -v) / 必要 v18 以上)。"
  echo "  https://nodejs.org/ja から LTS 版を入れてください。"
  echo
  exit 1
fi
if [ -d /mnt/chromeos ] || [ -e /dev/.cros_milestone ]; then
  echo
  echo "  [Chromebook] このChromebook自身は http://localhost:8080 で遊べます。"
  echo "  他の端末から参加してもらうには、設定 → デベロッパー → Linux開発環境 →"
  echo "  ポート転送 で 8080 (TCP) を追加し、Chromebook本体のIPアドレスを伝えてください。"
fi
exec "$NODE" server.js --open
