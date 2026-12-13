# 我的倒数日 · iOS / Android 独立版

把 Fish Pocket 里的 Mini App「我的倒数日」（`~/apps/my-days`，由示例「倒数日」复制而来）包成能装到 iPhone / iPad / Android 手机上的独立 App。
界面就是 Mini App 自己的 React 代码（打成一个离线 bundle），外面套一层原生壳；原来由 Fish Pocket 宿主提供的 `window.fishpocket`（存储、日历）换成原生实现，又加了系统通知、120Hz、自定义颜色等独立版才有的东西。

| 亮色 | 深色 | iPad（宽屏两列） |
|---|---|---|
| ![](https://github.com/liudubin/my-days-releases/releases/download/latest/light.png) | ![](https://github.com/liudubin/my-days-releases/releases/download/latest/dark.png) | ![](https://github.com/liudubin/my-days-releases/releases/download/latest/ipad-light.png) |

## 下载安装

安装包和截图都在**公开**的下载仓库 [liudubin/my-days-releases](https://github.com/liudubin/my-days-releases/releases)，不用登录 GitHub。源码和签名密钥留在本仓库（私有）。

### Android（Android 8.0+）

1. 下载 `MyDays-android.apk`，点开安装。
2. 系统会拦一次「不允许安装未知应用」→ 按提示给**浏览器**开「允许安装未知应用」→ 再点一次就装上了。只需开一次。
3. 签名是固定的，以后新版直接覆盖安装，数据不丢。

装不上时：提示「安装包无效 / 未签名」多半是文件没下完整（GitHub 在国内不稳）——Release 页面写着每个文件的字节数和 SHA-256，核对后换个网络重下。小米/华为的「纯净模式」要先关。

### iOS（iOS 17+）

iOS 不允许装未签名的 App，所以 IPA 要用你自己的 Apple ID 重签一次，三选一：

- **[Sideloadly](https://sideloadly.io)**（Windows / Mac）：手机连电脑，把 `MyDays-unsigned.ipa` 拖进去，填 Apple ID，点 Start。免费账号 7 天过期，到期连电脑再签一次。
- **[AltStore](https://altstore.io)**：同样用 Apple ID 签，装好后可在手机上刷新。
- **付费开发者账号 → TestFlight**：手机上点链接直接装、不过期。要走这条看下面的 [TestFlight](#ios-正式签名--testflight)。

首次打开要在「设置 → 通用 → VPN 与设备管理」里信任你的 Apple ID。

## 功能

- **一屏看清离重要日子还有几天**：最前面的日子是一张大卡，数字跳动着数上去；下面的日子一行一张，点一下换到前面。
- **自定义卡片**：编辑器里六种快捷色，或者用取色器任意调；生日、纪念日可以打开「每年重复」，过了自动滚到明年。
- **和系统日历互通**：新建时能从日历里挑未来一年的日程；已有的日子能一键加到系统日历。
- **到日子提醒**：当天早上 9:00 弹一条「〈日子名〉— 就是今天」。iOS 本地通知 / Android 闹钟 + 通知，重启后自动重排；权限在第一次点屏幕时才弹。
- **液态玻璃风格**：半透明磨砂卡片随自己的日子染色，顶部有冠部高光，背景的环境光跟着当前日子变色；深色模式单独调过。
- **6 种语言**跟随系统（简中、繁中、英、日、韩、西），**120Hz**（ProMotion），**自适应屏幕**（手机竖屏 / 窄屏 / 平板与横屏两列）。
- 音效是 Web Audio 现场合成的，没有音频文件；跟随静音开关。

## 它是怎么做的

```
Mini App（React，~/apps/my-days/）
   │  web/build.mjs 打包（esbuild，或 TypeScript 转译兜底）
   ▼
www/ ── index.html · app.js · app.css · fishpocket.js（页面侧桥接）· shell.css（安全区等壳样式）
   │                      │
   │ iOS: WKWebView       │ Android: WebView
   ▼                      ▼
Bridge.swift         Bridge.kt
storage → UserDefaults   calendar → EventKit   notifications → UNUserNotificationCenter
storage → SharedPreferences   calendar → CalendarContract / Intent   notifications → AlarmManager
```

两端的桥接用同一套回执协议（`window.__fp.resolve / reject`），所以页面代码一行都不用分平台。

## 工程结构

```
my-days-ios/
├── .github/workflows/ipa.yml   CI：macOS 打 IPA + 模拟器截图，Ubuntu 打 APK，发布到 Release
├── MyDays.xcodeproj/           Xcode 工程（共享 scheme：xcodebuild -scheme MyDays）
├── MyDays/                     iOS 壳
│   ├── App.swift · SceneDelegate.swift
│   ├── WebViewController.swift 一屏一个 WKWebView
│   ├── Bridge.swift            fishpocket 的原生侧：存储 / 日历 / 通知
│   ├── Info.plist · *.lproj/   显示名、权限文案（6 语言）、启动色、120Hz
│   ├── Assets.xcassets/        图标（PNG 由脚本生成）· AccentColor · PaperBackground
│   └── www/                    ← 生成物，不进仓库
├── android/                    Android 壳（Gradle KTS + Kotlin）
│   └── app/src/main/
│       ├── java/…/MainActivity.kt · Bridge.kt · AlarmReceiver.kt · BootReceiver.kt
│       ├── AndroidManifest.xml · res/（图标、主题、6 语言）
│       └── assets/www/         ← 生成物，不进仓库
├── app/                        Mini App 源码副本（App.jsx · i18n.js · saved.js · sound.js · style.css）
├── web/                        打包工具：build.mjs · bundle-ts.mjs · fishpocket.js · shell.css · test-bundle.mjs
├── scripts/
│   ├── make-icons.mjs          从 icon.svg 光栅化出 iOS 与 Android 全套图标（纯 JS）
│   ├── publish.py              把本仓库 Release 的产物同步到公开下载仓库
│   ├── gen-pbxproj.py          重新生成 project.pbxproj / scheme（一般不用跑）
│   └── check-pbxproj.py        校验工程文件引用完整
├── prepare.sh                  克隆后先跑：生成图标 + 网页 bundle，放进两端工程
├── sync-app.sh                 把 ~/apps/my-days 改过的源码同步进 app/ 并重新打包、测试
└── build.sh                    macOS 上一键 archive + export
```

## 构建

### 用 GitHub Actions（不需要 Mac，推荐）

**Actions → Build IPA & APK → Run workflow**，几分钟后到下载仓库的 [Releases](https://github.com/liudubin/my-days-releases/releases) 拿。
可选项：`method` 选 `signed` 用自己的 Apple 证书直装；`screenshots` 关掉省时间。

**打版本**：`git tag v1.0.1 && git push origin v1.0.1`，自动构建并发布成同名 Release。普通 push 不触发（macOS runner 按 10 倍计分钟）。

**产物**：`MyDays-unsigned.ipa`、`MyDays-android.apk`（debug key 或你自己的 keystore 签）、`light.png` / `dark.png` / `ipad-light.png`。

### 在 Mac 上出 IPA

```bash
./prepare.sh            # 生成图标与 www/（需要 Node 18+）
./build.sh              # → build/ipa/MyDays.ipa（第一次先在 Xcode 里选好 Team，见下）
```

第一次：双击 `MyDays.xcodeproj` → *Signing & Capabilities* 选 Team（免费 Apple ID 即可），顺手把 Bundle ID 改成自己的。
装到手机：Xcode → *Window → Devices and Simulators* 把 ipa 拖进去。`METHOD=ad-hoc ./build.sh` 换分发方式，`CONFIG=Debug` 打调试版。

### 在本机出 APK

```bash
./prepare.sh
cd android && gradle wrapper && ./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

或者用 Android Studio 打开 `android/`。

### 改了 Mini App 之后

在 Fish Pocket 里改的是 `~/apps/my-days/`（示例 `~/apps/days` 不用动）：

```bash
./sync-app.sh           # 同步源码 → app/，重新打包，跑冒烟测试
./build.sh              # 再出 IPA（或 push 后在 Actions 里 Run workflow）
```

## 配置

### iOS 正式签名 / TestFlight

在 **Settings → Secrets and variables → Actions** 配 5 个 secret，运行 workflow 时 `method` 选 `signed`：

| Secret | 内容 |
|---|---|
| `BUILD_CERTIFICATE_BASE64` | 开发者证书 .p12（钥匙串访问里导出），`base64 -i cert.p12 \| pbcopy` |
| `P12_PASSWORD` | 导出 .p12 时设的口令 |
| `BUILD_PROVISION_PROFILE_BASE64` | 描述文件 .mobileprovision，同样 base64 |
| `KEYCHAIN_PASSWORD` | CI 临时钥匙串的口令，随便 |
| `DEVELOPMENT_TEAM` | Team ID（10 位） |

运行时 `bundle_id` 改成描述文件对应的，`export_method` 与描述文件类型一致（development / ad-hoc / app-store）。

### Android 正式签名

默认用仓库里固定的 keystore（私有仓库内，CI 第一次自动生成）。上架前换成自己的：配 4 个 secret `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`，自动改用。

### 自动同步到公开下载仓库

下载仓库 [my-days-releases](https://github.com/liudubin/my-days-releases) 只放产物。CI 的 `Sync to public downloads` 需要本仓库 Secret 里有一个带 `repo` 权限的 `RELEASE_TOKEN` 才会跑；没配就手动：

```bash
python3 scripts/publish.py                                   # ci-latest → latest
SOURCE_TAG=v1.0.1 PUBLIC_TAG=v1.0.1 python3 scripts/publish.py   # 发版本
```

## 和 Fish Pocket 宿主的差异

| 项目 | Fish Pocket 里 | 独立版 |
|---|---|---|
| 数据存储 | `fishpocket.storage`，agent 可读写 | 同一个 API，存 UserDefaults / SharedPreferences，只有本 App 能读写 |
| 从日历挑 | `calendar.getEvents` | EventKit / CalendarContract，读未来一年；首次弹权限 |
| 加到日历 | 系统编辑器 | iOS `EKEventEditViewController` / Android 新建日程 Intent |
| 到日子提醒 | 宿主负责 | 系统通知，当天 09:00 |
| 顶部导航 | 宿主的导航栏 | 无，页面自己处理安全区 |
| 帧率 | 宿主决定 | iOS 放开到屏幕最高刷新率（120Hz）；Android 跟随系统 |

## 常见问题

- **Android 装不上**：看提示是哪种——「未知应用」→ 给浏览器开权限；「安装包无效」→ 没下完整，核对字节数重下；「签名不一致」→ 卸载旧版再装（早期构建的 key 每次不同，现已固定）。
- **iOS 免费账号 7 天过期**：重新签一次；想不过期走 TestFlight。
- **`xcodebuild: Signing for "MyDays" requires a development team`**：Xcode 里选 Team，或 `TEAM=xxx ./build.sh`。
- **Bundle ID 被占用**：Xcode 里改成独一无二的，或 `BUNDLE_ID=com.你的名字.mydays ./build.sh`。
- **旧 Android 机上玻璃效果缺一块**：系统 WebView 太旧（Chrome 111 以前没有 `color-mix()`），更新 Android System WebView 即可。
- **想换图标**：替换 `~/apps/my-days/icon.svg`，`node scripts/make-icons.mjs`，再构建。
- **调试页面**：iPhone「设置 → Safari → 高级 → Web 检查器」打开，Mac 上 Safari「开发」菜单连这个 WebView；Android 用 Chrome 的 `chrome://inspect`。

## 说明

「倒数日」Mini App 随 Fish Pocket 附带，本仓库是它的个人改造版，供自己使用；示例本身没有改动。
