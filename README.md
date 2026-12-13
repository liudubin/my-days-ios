# 我的倒数日 · iOS 独立版（IPA 工程）

把 Fish Pocket 里的 Mini App「我的倒数日」（`~/apps/my-days`）包成一个能装到 iPhone/iPad 上的独立 App。
壳是 Swift + WKWebView，里面跑的就是 Mini App 自己的 React 代码（打包成一个离线 `app.js`），
`window.fishpocket` 的几个方法换成原生实现：存储走 UserDefaults，日历走 EventKit。

> 这台机器打不出 IPA（IPA 只能在 macOS + Xcode 上签出来）。这里准备好的是一个完整、校验过的 Xcode 工程，
> 拷到 Mac 上跑一条命令就能出包。装机的 iPhone/iPad 需要 **iOS 17.0+**（Mini App 的样式用了 `color-mix()`，16.2 以前不支持）。

## 目录

```
my-days-ios/
├── .github/workflows/ipa.yml   GitHub Actions：云端 macOS 打 IPA + 截图，Ubuntu 打 APK（见下文）
├── android/                    Android 工程（Gradle KTS + Kotlin；www 与图标不进仓库，由 prepare.sh / CI 生成）
├── MyDays.xcodeproj/           Xcode 工程（含共享 scheme，命令行 -scheme MyDays 可用）
├── MyDays/
│   ├── App.swift               入口
│   ├── SceneDelegate.swift     创建窗口
│   ├── WebViewController.swift 一屏一个 WKWebView，加载 www/index.html
│   ├── Bridge.swift            window.fishpocket 的原生侧（storage / calendar）
│   ├── Info.plist              显示名、日历权限文案、启动屏颜色、支持方向
│   ├── *.lproj/InfoPlist.strings  6 种语言的显示名与权限文案（取自 Mini App 的 app.json）
│   ├── Assets.xcassets/        AppIcon 全尺寸 + AccentColor + PaperBackground（深浅色；图标 PNG 由脚本生成，不进仓库）
│   └── www/                    ← 打包进 bundle 的网页（生成物，不进仓库；prepare.sh / CI 生成）
├── app/                        Mini App 源码副本（App.jsx、i18n.js、saved.js、sound.js、style.css）
├── web/                        把 app/ + React 打成 www/ 的工具
│   ├── build.mjs               打包入口（有 esbuild 用 esbuild，没有就用 TypeScript 转译 + 内置打包器）
│   ├── bundle-ts.mjs           后备打包路径
│   ├── fishpocket.js           页面侧桥接：Promise ↔ WKScriptMessageHandler
│   ├── shell.css               壳的补充样式（安全区、背景色），其余全部沿用 Mini App 的 style.css
│   ├── test-bundle.mjs         在 Node 里给 bundle 做冒烟测试
│   └── node_modules/           预装 react / react-dom / scheduler 18.3.1
├── scripts/
│   ├── make-icons.mjs          从 icon.svg 光栅化出 AppIcon 全尺寸（纯 JS，不依赖 ImageMagick）
│   ├── gen-pbxproj.py          生成 project.pbxproj 与 scheme（一般不用再跑）
│   └── check-pbxproj.py        校验工程文件引用完整（在没 Mac 的机器上用）
├── prepare.sh                  克隆后第一次跑：生成图标 PNG 与网页 bundle（这两样不进仓库）
├── build.sh                    macOS 上一键 archive + export → build/ipa/MyDays.ipa
├── sync-app.sh                 把 ~/apps/my-days 里改过的源码同步进 app/ 并重新打包
├── ExportOptions.plist         导出设置（默认 development 签名）
└── icons/icon-1024.png         图标预览
```

## 用 GitHub Actions 出 IPA（不需要 Mac）

工程自带 [.github/workflows/ipa.yml](.github/workflows/ipa.yml)，在 GitHub 的 macOS 机器上打包：

1. 打开仓库的 **Actions → Build IPA → Run workflow**（`method` 保持 `unsigned`），等 1–2 分钟。
2. 到 **Releases → CI 最新构建** 下载 `MyDays-unsigned.ipa`（直接链接：`releases/download/ci-latest/MyDays-unsigned.ipa`）。
   Actions 页面底部的 Artifacts 是备用入口，账号 artifact 配额满时会跳过，不影响 Release。
3. 未签名的 IPA 用 [Sideloadly](https://sideloadly.io) / [AltStore](https://altstore.io)（登录自己的 Apple ID 自动重签，免费账号 7 天）或 [TrollStore](https://github.com/opa334/TrollStore) 装到手机。

打 tag（`v1.0.0` 这种）也会自动跑一次并发布成对应版本的 Release。普通 push 不触发，省 macOS 分钟数（免费账号每月约够跑 20–30 次）。

要用自己的证书直装（`signed`）：先在 **Settings → Secrets and variables → Actions** 配 5 个 secret——
`BUILD_CERTIFICATE_BASE64`（钥匙串里导出的 .p12，`base64 -i cert.p12 | pbcopy`）、`P12_PASSWORD`、
`BUILD_PROVISION_PROFILE_BASE64`（.mobileprovision 同样 base64）、`KEYCHAIN_PASSWORD`（随便一个口令）、
`DEVELOPMENT_TEAM`（Team ID）；运行时把 `bundle_id` 改成描述文件对应的那个，`export_method` 与描述文件类型一致。

## 在 Mac 上出 IPA（4 步）

> 从 GitHub 克隆后先跑一次 `./prepare.sh`（需要 Node 18+）：图标 PNG 和 `MyDays/www/` 是生成物，不在仓库里。

1. **装 Xcode**（App Store，免费），装完在终端跑一次 `xcode-select -p` 确认指向 Xcode。
2. **打开一次工程签名**：双击 `MyDays.xcodeproj` → 左侧点蓝色 MyDays → *Signing & Capabilities* →
   勾 *Automatically manage signing* → *Team* 里选你的 Apple ID（没有就点 *Add an Account…* 登录，免费账号即可）。
   顺手把 *Bundle Identifier* 改成你自己的（默认 `com.example.mydays`，自动签名要求全局唯一，否则会报错）。
3. **关掉 Xcode，跑脚本**：
   ```bash
   chmod +x build.sh sync-app.sh
   ./build.sh                 # 用 Xcode 里选好的 Team；产物在 build/ipa/MyDays.ipa
   TEAM=ABCDE12345 ./build.sh # 或者命令行指定 Team ID
   ```
4. **装到手机**：Xcode → *Window → Devices and Simulators* → 选中 iPhone → 把 `MyDays.ipa` 拖进去；
   或者用 Apple Configurator 2 / `ideviceinstaller`。首次打开要在手机 *设置 → 通用 → VPN与设备管理* 里信任开发者。

`METHOD` 可换分发方式：`development`（装自己手机，默认）/ `ad-hoc`（登记过 UDID 的设备）/
`enterprise`（企业证书）/ `app-store`（上架）。`CONFIG=Debug ./build.sh` 打调试版。

## 改了 Mini App 之后

在 Fish Pocket 里改的是 `~/apps/my-days/`，示例 `~/apps/days` 不用动。改完：

```bash
./sync-app.sh        # 复制 5 个源码文件到 app/，重新打 www/，跑一遍冒烟测试
./build.sh           # 再出 IPA
```

第一次跑 `sync-app.sh` 会 `npm install`（装 esbuild/typescript，需要 Node 18+ 和网络）。之后离线即可。
`APP_DIR=~/apps/其它目录 ./sync-app.sh` 可以换源目录。

只想重打 bundle 不出 IPA：`cd web && node build.mjs`（然后 `node test-bundle.mjs` 看测试）。

## 和 Fish Pocket 宿主的差异

| 项目 | Fish Pocket 里 | 这个独立版 |
|---|---|---|
| 数据存储 | `fishpocket.storage`，存 `.data/`，agent 可读写 | 同一个 API，存 UserDefaults（`fp.storage.days.v1`），只有本 App 能读写 |
| 从日历挑 | `calendar.getEvents` | EventKit 读未来一年日程；首次会弹权限 |
| 加到日历 | 系统编辑器 | `EKEventEditViewController` 预填好，点「添加」才成功 |
| 顶部导航 | 宿主的导航栏 | 无，页面从状态栏下开始（`shell.css` 处理安全区） |
| 声音 | Web Audio 合成 | 同（跟随静音开关，`navigator.audioSession = ambient`） |
| 到日子提醒 | 宿主负责 | iOS 本地通知 / Android AlarmManager，到日子当天早上 9 点弹「就是今天」；第一次点屏幕时弹权限 |
| 帧率 | 宿主决定 | iPhone 上放开到屏幕最高刷新率（ProMotion 120Hz），见下 |
| `canUse()` | 宿主决定 | 四个方法都返回 true |

## Android 版

同一个壳思路换到 Android：Kotlin + `WebView`，加载打进 assets 的同一份 `www/`；`window.fishpocket` 由
`android/app/src/main/java/com/example/mydays/Bridge.kt` 用 `addJavascriptInterface` 实现（存储 → SharedPreferences，
日历 → `CalendarContract` 查询 / 系统「新建日程」Intent），回执协议与 iOS 完全一致，页面代码一行不改。

- **拿 APK**：和 IPA 同一个 Release（`ci-latest`）里的 `MyDays-android.apk`。手机浏览器打开链接下载，
  点开安装时系统会拦一次「不允许安装未知应用」→ 按提示给浏览器开「允许安装未知应用」→ 再点一次就装上了（Android 8 起的标准流程，只需开一次）。
  下载完若提示「解析包出现问题」，多半是文件没下完整（GitHub 在国内网络不稳），重新下一遍。
- **签名是固定的**：第一次构建时 CI 自动生成 `android/keystore/release.jks` 并提交进仓库，之后每次都用它签——
  所以新版直接覆盖安装，不会提示「与现有软件包冲突」。要换成自己的 keystore（上架前）：仓库 Settings → Secrets 配
  `ANDROID_KEYSTORE_BASE64`（`base64 -i release.jks`）、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`，自动改用。
- **本地构建**：装 Android Studio，打开 `android/` 目录（先跑过 `./prepare.sh`），或命令行 `cd android && gradle wrapper && ./gradlew assembleDebug`。
- **要求**：Android 8.0+（minSdk 26）；系统 WebView 要比较新（Chrome 111 以后，2023 年起自动更新）才有 `color-mix()` 和 View Transition，旧 WebView 会缺玻璃染色但不影响使用。
- **自适应屏幕**（iOS 同样生效）：手机竖屏是原本的上下布局；宽 ≥ 700px（平板、折叠屏展开、横屏）改成两列——主卡固定在左、
  列表在右滚、按钮挪到右下角；≤ 380px 的窄屏数字略小、边距收紧；横屏矮屏时数字按高度收缩。Android 上把 WebView 的
  字体缩放固定为 100%，避免系统「字体大小」把大数字撑出卡片。

## 自定义卡片

点「···」或加号进编辑器：

- **颜色**：六种色里自己挑一个，预览卡和开关即时跟着变；新建时默认给一个还没用过的颜色。
- **每年重复**：生日、纪念日这类打开后，日子过了自动滚到下一年，倒数/已过天数按下一次算；通知也按下一次排。
- 两端用的是同一份网页 bundle，所以 iOS / Android 功能一致。

## 到日子的提醒

列表一变（增删改、换设备时间），App 就把今天和以后的日子交给系统排提醒，当天 **早上 9:00** 弹一条「〈日子名〉— 就是今天」：

- **iOS**：`UNUserNotificationCenter` 本地通知（最多 64 条待处理，这里用不满）。
- **Android**：`AlarmManager.setAndAllowWhileIdle`（非精确，免 Android 12+ 的精确闹钟权限，9 点前后差几分钟）→ `AlarmReceiver` 发通知；重启后 `BootReceiver` 重排。Android 13+ 要通知权限。
- 权限**第一次点屏幕时**才弹（系统要求权限请求来自用户手势；冷启动不弹，截图也干净）。拒绝就静默不排，去系统设置里开通知后下次同步自动生效。
- 过去的日子不排；今天 9 点已过的也不排。

## 120Hz（ProMotion）

Info.plist 里的 `CADisableMinimumFrameDurationOnPhone = YES` 去掉了 iOS 对 iPhone 默认的 60Hz 上限，
在 ProMotion 机型（iPhone 13 Pro 起的 Pro 系列、iPad Pro）上，页面里的滚动、CSS 动画、`requestAnimationFrame`
（数字跳动那种）都会跑到 120Hz；Mini App 的动画本来就是帧率无关的写法（rAF + transform/opacity 关键帧），不用改。
静止时系统照旧自动降刷新率省电。

真机验证：设置 → 辅助功能 → 动态效果 → 确认「限制帧速率」是关的；Xcode 跑 Debug 版，控制台会打印
`[MyDays] 屏幕最高 120Hz`。

## 常见问题

- **`xcodebuild: error: Signing for "MyDays" requires a development team`**
  没做第 2 步。打开 Xcode 选 Team，或 `TEAM=xxx ./build.sh`。
- **自动签名报 Bundle ID 已被占用**
  Xcode 里改成独一无二的，或 `BUNDLE_ID=com.你的名字.mydays ./build.sh`。
- **免费账号装的 App 7 天后打不开**
  Apple 对免费开发证书的限制，重新 `./build.sh` 装一次即可；付费开发者账号一年。
- **图标想换**
  替换 `~/apps/my-days/icon.svg`，然后 `node scripts/make-icons.mjs`（在 `web/` 里跑 `npm run icons` 也行），再 `./build.sh`。
- **页面白屏 / 提示 "www/index.html 不在 bundle 里"**
  Xcode 里确认 `MyDays/www` 是蓝色 folder reference 且在 *Build Phases → Copy Bundle Resources* 里。
- **想在 Safari 里调试页面**
  iPhone「设置 → Safari → 高级 → Web 检查器」打开，Mac 上 Safari「开发」菜单连这个 App 的 WebView。
