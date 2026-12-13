#!/bin/bash
# 把 Mini App 源目录（默认 ~/apps/my-days，也就是你在 Fish Pocket 里改的那一份）同步进工程并重新打 web bundle。
#   ./sync-app.sh                     同步 + 打包
#   APP_DIR=~/apps/other ./sync-app.sh 换一个源目录
set -euo pipefail
cd "$(dirname "$0")"

SRC="${APP_DIR:-$HOME/apps/my-days}"
FILES=(App.jsx i18n.js saved.js sound.js style.css)

for f in "${FILES[@]}"; do
  if [ ! -f "$SRC/$f" ]; then
    echo "✗ $SRC 里没有 $f"
    exit 1
  fi
done

mkdir -p app
for f in "${FILES[@]}"; do
  cp "$SRC/$f" "app/$f"
done
echo "✓ 已同步 ${#FILES[@]} 个文件：$SRC → app/"

if [ ! -d web/node_modules/esbuild ] && [ ! -d web/node_modules/typescript ]; then
  ( cd web && npm install )
fi
( cd web && node build.mjs && node test-bundle.mjs )
