#!/usr/bin/env python3
"""校验 MyDays.xcodeproj/project.pbxproj：引用是否完整、文件是否都在磁盘上、阶段是否齐全。
没有 macOS 也没法 xcodebuild，这是在别处能做到的最接近 Xcode 打开工程时的检查。

    python3 scripts/check-pbxproj.py
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PBXPROJ = os.path.join(ROOT, "MyDays.xcodeproj", "project.pbxproj")
ID_RE = re.compile(r"^[0-9A-F]{24}$")


# ---------------------------------------------------------------- OpenStep plist 解析
def tokenize(text):
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c.isspace():
            i += 1
        elif text.startswith("//", i):
            i = text.find("\n", i)
            i = n if i < 0 else i
        elif text.startswith("/*", i):
            j = text.find("*/", i)
            i = n if j < 0 else j + 2
        elif c == '"':
            j = i + 1
            buf = []
            escapes = {"n": "\n", "t": "\t", '"': '"', "\\": "\\", "r": "\r"}
            while text[j] != '"':
                if text[j] == "\\":
                    buf.append(escapes[text[j + 1]])
                    j += 2
                else:
                    buf.append(text[j])
                    j += 1
            yield ("str", "".join(buf))
            i = j + 1
        elif c in "{}();=,":
            yield (c, c)
            i += 1
        else:
            j = i
            while j < n and not text[j].isspace() and text[j] not in '{}();=,"':
                j += 1
            yield ("tok", text[i:j])
            i = j


class Parser:
    def __init__(self, tokens):
        self.tokens = list(tokens)
        self.i = 0

    def peek(self):
        return self.tokens[self.i] if self.i < len(self.tokens) else (None, None)

    def take(self):
        kind, value = self.peek()
        self.i += 1
        return kind, value

    def expect(self, kind):
        k, v = self.take()
        if k != kind:
            raise SyntaxError(f"期望 {kind}，实际 {k} {v!r}（第 {self.i} 个 token）")
        return v

    def value(self):
        kind = self.peek()[0]
        if kind == "{":
            return self.dictionary()
        if kind == "(":
            return self.array()
        if kind in ("str", "tok"):
            return self.take()[1]
        raise SyntaxError(f"意外的 token {self.peek()}")

    def dictionary(self):
        self.expect("{")
        result = {}
        while self.peek()[0] != "}":
            key = self.value()
            self.expect("=")
            result[key] = self.value()
            self.expect(";")
        self.expect("}")
        return result

    def array(self):
        self.expect("(")
        items = []
        while self.peek()[0] != ")":
            items.append(self.value())
            if self.peek()[0] == ",":
                self.take()
        self.expect(")")
        return items


# ---------------------------------------------------------------- 检查
errors = []
notes = []


def walk(value, path, ids, visit):
    if isinstance(value, dict):
        for k, v in value.items():
            walk(v, path + "." + k, ids, visit)
    elif isinstance(value, list):
        for n, v in enumerate(value):
            walk(v, f"{path}[{n}]", ids, visit)
    else:
        visit(value, path)


with open(PBXPROJ, encoding="utf-8") as f:
    text = f.read()
doc = Parser(tokenize(text)).value()
if not text.startswith("// !$*UTF8*$!"):
    errors.append("缺 UTF8 头")
objects = doc["objects"]
ids = set(objects)
print(f"对象 {len(ids)} 个，objectVersion {doc.get('objectVersion')}，compatibilityVersion {doc['objects'][doc['rootObject']].get('compatibilityVersion')}")


# 1. 引用完整
def check_ref(value, path):
    if isinstance(value, str) and ID_RE.match(value) and value not in ids:
        errors.append(f"悬空引用 {value} 于 {path}")


walk(objects, "objects", ids, check_ref)

# 2. 分组路径 + 文件存在
groups = {k: v for k, v in objects.items() if v["isa"] in ("PBXGroup", "PBXVariantGroup")}
parent = {}
for gid, g in groups.items():
    for child in g.get("children", []):
        parent.setdefault(child, gid)


def group_path(gid):
    parts = []
    while gid is not None:
        g = groups[gid]
        if "path" in g:
            parts.append(g["path"])
        gid = parent.get(gid)
    return os.path.join(*reversed(parts)) if parts else ""


for fid, ref in objects.items():
    if ref["isa"] != "PBXFileReference":
        continue
    if ref.get("sourceTree") in ("SDKROOT", "BUILT_PRODUCTS_DIR"):
        continue  # 系统框架 / 产物，不在磁盘上
    rel = os.path.join(group_path(parent.get(fid)), ref["path"])
    if not os.path.exists(os.path.join(ROOT, rel)):
        errors.append(f"文件不存在：{rel}（{fid}）")
    else:
        notes.append(rel)

# 3. target / 阶段
project = objects[doc["rootObject"]]
targets = project["targets"]
by_name = {objects[t]["name"]: t for t in targets}
if set(by_name) != {"MyDays", "MyDaysWidget"}:
    errors.append(f"应有 MyDays 与 MyDaysWidget 两个 target，实际 {sorted(by_name)}")
target = objects[by_name.get("MyDays", targets[0])]
phases = [objects[p] for p in target["buildPhases"]]
sources = objects[next(p for p in target["buildPhases"] if objects[p]["isa"] == "PBXSourcesBuildPhase")]
resources = objects[next(p for p in target["buildPhases"] if objects[p]["isa"] == "PBXResourcesBuildPhase")]
frameworks = objects[next(p for p in target["buildPhases"] if objects[p]["isa"] == "PBXFrameworksBuildPhase")]

source_paths = {objects[objects[b]["fileRef"]]["path"] for b in sources["files"]}
for name in ["App.swift", "SceneDelegate.swift", "WebViewController.swift", "Bridge.swift"]:
    if name not in source_paths:
        errors.append(f"{name} 没在 Sources 阶段")
resource_refs = [objects[b]["fileRef"] for b in resources["files"]]
resource_paths = {r.get("path") or r.get("name") for r in (objects[x] for x in resource_refs)}
for name in ["Assets.xcassets", "www"]:
    if name not in resource_paths:
        errors.append(f"{name} 没在 Resources 阶段")
if not any(objects[r]["isa"] == "PBXVariantGroup" for r in resource_refs):
    errors.append("InfoPlist.strings 的 PBXVariantGroup 没在 Resources 阶段")
linked = {objects[objects[b]["fileRef"]]["name"] for b in frameworks["files"]}
for fw in ["EventKit.framework", "EventKitUI.framework", "WebKit.framework"]:
    if fw not in linked:
        errors.append(f"{fw} 没在 Frameworks 阶段")

# 4. 构建设置
configs = [objects[c] for c in objects[target["buildConfigurationList"]]["buildConfigurations"]]
for cfg in configs:
    s = cfg["buildSettings"]
    plist = s.get("INFOPLIST_FILE")
    if not plist or not os.path.exists(os.path.join(ROOT, plist)):
        errors.append(f"{cfg['name']}: INFOPLIST_FILE 不存在 {plist}")
    if s.get("GENERATE_INFOPLIST_FILE") == "1":
        errors.append(f"{cfg['name']}: GENERATE_INFOPLIST_FILE 应为 NO（手写了 Info.plist）")
    if cfg["name"] not in ("Debug", "Release"):
        errors.append(f"{cfg['name']}: XCBuildConfiguration 的 name 必须是 Debug 或 Release")
    for key in ["PRODUCT_BUNDLE_IDENTIFIER", "MARKETING_VERSION", "CURRENT_PROJECT_VERSION", "CODE_SIGN_STYLE"]:
        if key not in s:
            errors.append(f"{cfg['name']}: 缺 {key}")
    scope = "target" if "PRODUCT_BUNDLE_IDENTIFIER" in s else "project"
    notes.append(f"{scope} {cfg['name']}: bundle {s.get('PRODUCT_BUNDLE_IDENTIFIER', '—')} v{s.get('MARKETING_VERSION', '—')} ({s.get('CURRENT_PROJECT_VERSION', '—')}) team={s.get('DEVELOPMENT_TEAM') or '(空，待填)'}")

# 5. region 与 variant group 一致
regions = set(project.get("knownRegions", []))
for gid, g in groups.items():
    if g["isa"] == "PBXVariantGroup":
        langs = {objects[c]["name"] for c in g["children"]}
        missing = langs - regions
        if missing:
            errors.append(f"knownRegions 缺少 {sorted(missing)}（InfoPlist.strings 已有这些语言）")

# 5b. Widget extension：类型、plist、源文件、嵌入与依赖
if "MyDaysWidget" in by_name:
    widget = objects[by_name["MyDaysWidget"]]
    if widget["productType"] != "com.apple.product-type.app-extension":
        errors.append("MyDaysWidget 的 productType 应为 app-extension")
    w_phases = [objects[p] for p in widget["buildPhases"]]
    w_sources = next((p for p in w_phases if p["isa"] == "PBXSourcesBuildPhase"), None)
    w_paths = {objects[objects[b]["fileRef"]]["path"] for b in (w_sources or {}).get("files", [])} if w_sources else set()
    for name in ["MyDaysWidget.swift", "CountdownIntent.swift"]:
        if name not in w_paths:
            errors.append(f"{name} 没在 MyDaysWidget 的 Sources 阶段")
    w_cfgs = [objects[c] for c in objects[widget["buildConfigurationList"]]["buildConfigurations"]]
    for cfg in w_cfgs:
        plist = cfg["buildSettings"].get("INFOPLIST_FILE", "")
        if not os.path.exists(os.path.join(ROOT, plist)):
            errors.append(f"MyDaysWidget {cfg['name']}: INFOPLIST_FILE 不存在 {plist}")
        if cfg["buildSettings"].get("SKIP_INSTALL") != "1":
            errors.append(f"MyDaysWidget {cfg['name']}: SKIP_INSTALL 应为 YES")
    import plistlib as _pl
    w_info = _pl.load(open(os.path.join(ROOT, w_cfgs[0]["buildSettings"]["INFOPLIST_FILE"]), "rb"))
    if w_info.get("NSExtension", {}).get("NSExtensionPointIdentifier") != "com.apple.widgetkit-extension":
        errors.append("MyDaysWidget Info.plist 的 NSExtensionPointIdentifier 应为 com.apple.widgetkit-extension")
    # app 侧：Embed App Extensions 阶段包含 .appex，且依赖 widget
    embeds = [p for p in phases if p["isa"] == "PBXCopyFilesBuildPhase" and str(p.get("dstSubfolderSpec")) == "13"]
    if not embeds:
        errors.append("MyDays 缺 Embed App Extensions（PBXCopyFilesBuildPhase, dstSubfolderSpec 13）")
    else:
        embedded = {objects[objects[b]["fileRef"]].get("path") for b in embeds[0]["files"]}
        if "MyDaysWidget.appex" not in embedded:
            errors.append(f"Embed App Extensions 里没有 MyDaysWidget.appex（有 {embedded}）")
    deps = [objects[d] for d in target.get("dependencies", [])]
    if not any(objects[d["target"]]["name"] == "MyDaysWidget" for d in deps if d["isa"] == "PBXTargetDependency"):
        errors.append("MyDays 没有依赖 MyDaysWidget")

# 6. Info.plist 与 Swift 用到的权限键
import plistlib
with open(os.path.join(ROOT, "MyDays", "Info.plist"), "rb") as f:
    info = plistlib.load(f)
for key in ["NSCalendarsFullAccessUsageDescription", "NSCalendarsUsageDescription", "UIApplicationSceneManifest", "UILaunchScreen"]:
    if key not in info:
        errors.append(f"Info.plist 缺 {key}")
if info.get("CADisableMinimumFrameDurationOnPhone") is not True:
    errors.append("Info.plist 缺 CADisableMinimumFrameDurationOnPhone=YES（否则 iPhone 上 WKWebView 被压在 60Hz）")
if info.get("CFBundleDevelopmentRegion") != project.get("developmentRegion"):
    errors.append("developmentRegion 与 Info.plist 的 CFBundleDevelopmentRegion 不一致")

print("\n引用到的磁盘文件：")
for p in sorted(notes):
    if not p.startswith(("target ", "project ")):
        print("  ✓", p)
print()
for n in notes:
    if n.startswith(("target ", "project ")):
        print("ℹ", n)
if errors:
    print("\n✗ 失败：")
    for e in errors:
        print("  -", e)
    sys.exit(1)
print("\n✓ pbxproj 校验通过")
