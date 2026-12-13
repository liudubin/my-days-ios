#!/bin/bash
# 在 macOS 上把「我的倒数日」打成 .ipa。
#
#   ./build.sh                     用 Xcode 里配置的签名团队，打 development 包
#   TEAM=ABCDE12345 ./build.sh     指定 Team ID（Apple Developer 里的 10 位 ID）
#   METHOD=ad-hoc ./build.sh       换分发方式：development | ad-hoc | enterprise | app-store
#   ./build.sh --web               先重新打 web bundle（改了 app/ 里的 Mini App 源码后）
#   CONFIG=Debug ./build.sh        打 Debug 配置（默认 Release）
#
# 产物：build/ipa/MyDays.ipa。第一次跑请在 Xcode 里打开一次 MyDays.xcodeproj，
# Signing & Capabilities 里选好 Team 并登录 Apple ID，否则自动签名拿不到证书。
set -euo pipefail
cd "$(dirname "$0")"

METHOD="${METHOD:-development}"
TEAM="${TEAM:-}"
CONFIG="${CONFIG:-Release}"
BUNDLE_ID="${BUNDLE_ID:-}"
OUT="build"

command -v xcodebuild >/dev/null 2>&1 || {
  echo "✗ 需要 macOS + Xcode：找不到 xcodebuild（先装 Xcode，并在 Terminal 里跑一次 xcode-select -p 确认）"
  exit 1
}

if [[ "${1:-}" == "--web" ]]; then
  echo "→ 重新打 web bundle"
  ( cd web
    # 预装的 node_modules 只有 react 系；esbuild / typescript 要 npm install 一次
    if [ ! -d node_modules/esbuild ] && [ ! -d node_modules/typescript ]; then npm install; fi
    node build.mjs )
fi

OVERRIDES=()
[[ -n "$TEAM" ]] && OVERRIDES+=("DEVELOPMENT_TEAM=$TEAM")
[[ -n "$BUNDLE_ID" ]] && OVERRIDES+=("PRODUCT_BUNDLE_IDENTIFIER=$BUNDLE_ID")

mkdir -p "$OUT"
rm -rf "$OUT/MyDays.xcarchive" "$OUT/ipa" "$OUT/ExportOptions.plist"

echo "→ archive（$CONFIG）"
xcodebuild \
  -project MyDays.xcodeproj \
  -scheme MyDays \
  -configuration "$CONFIG" \
  -destination "generic/platform=iOS" \
  -archivePath "$OUT/MyDays.xcarchive" \
  -allowProvisioningUpdates \
  ${OVERRIDES[@]+"${OVERRIDES[@]}"} \
  archive

echo "→ export（$METHOD）"
cp ExportOptions.plist "$OUT/ExportOptions.plist"
/usr/libexec/PlistBuddy -c "Set :method $METHOD" "$OUT/ExportOptions.plist"
[[ -n "$TEAM" ]] && /usr/libexec/PlistBuddy -c "Add :teamID string $TEAM" "$OUT/ExportOptions.plist"

xcodebuild \
  -exportArchive \
  -archivePath "$OUT/MyDays.xcarchive" \
  -exportOptionsPlist "$OUT/ExportOptions.plist" \
  -exportPath "$OUT/ipa" \
  -allowProvisioningUpdates

echo
ls -la "$OUT"/ipa/*.ipa
echo "✓ 完成。装到手机：Xcode → Window → Devices and Simulators → 把 .ipa 拖到设备上；或用 Apple Configurator / ideviceinstaller。"
