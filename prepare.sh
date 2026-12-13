#!/bin/bash
# 从 GitHub 克隆后、第一次打开 Xcode / Android Studio 之前跑一次：生成图标 PNG 和网页 bundle（这两样不进仓库）。
#   ./prepare.sh
# 之后改了 app/ 里的 Mini App 源码：./sync-app.sh 会重打 bundle；改了图标：node scripts/make-icons.mjs
set -euo pipefail
cd "$(dirname "$0")"

command -v node >/dev/null 2>&1 || { echo "✗ 需要 Node 18+：https://nodejs.org"; exit 1; }

echo "→ 图标"
node scripts/make-icons.mjs

echo "→ 网页 bundle"
( cd web
  if [ ! -d node_modules/esbuild ] && [ ! -d node_modules/typescript ]; then npm install; fi
  node build.mjs
  node test-bundle.mjs )

echo "→ Android assets"
mkdir -p android/app/src/main/assets
rm -rf android/app/src/main/assets/www
cp -r MyDays/www android/app/src/main/assets/www

echo "✓ 准备好了：iOS 打开 MyDays.xcodeproj 或 ./build.sh；Android 在 Android Studio 打开 android/ 或 cd android && ./gradlew assembleDebug"
