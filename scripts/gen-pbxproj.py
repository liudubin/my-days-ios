#!/usr/bin/env python3
"""生成 MyDays.xcodeproj/project.pbxproj。

一般是首次搭工程时跑一次（`python3 scripts/gen-pbxproj.py`），之后在 Xcode 里改工程即可。
Xcode 14+ 格式（objectVersion 56）。ID 由名字的 sha1 得到，重复生成结果稳定。
"""
import hashlib
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PBXPROJ = os.path.join(ROOT, "MyDays.xcodeproj", "project.pbxproj")


def uid(name):
    return hashlib.sha1(name.encode()).hexdigest()[:24].upper()


def q(s):
    """OpenStep plist 字符串字面量。"""
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


BARE = re.compile(r"^[A-Za-z0-9_./][A-Za-z0-9_./-]*$")


def bare(value):
    """跟 Xcode 自己写的一样：只含字母数字 _./- 的裸写，其余（$(…)、<group>、带空格）加引号。"""
    return value if BARE.match(value) else q(value)


def fmt(value, indent=0):
    """Python 值 → OpenStep plist 文本（含换行与缩进）。"""
    pad = "\t" * indent
    inner = "\t" * (indent + 1)
    if isinstance(value, dict):
        if not value:
            return "{\n" + pad + "}"
        lines = ["{"]
        for k, v in value.items():
            lines.append(f"{inner}{bare(k)} = {fmt(v, indent + 1)};")
        lines.append(pad + "}")
        return "\n".join(lines)
    if isinstance(value, list):
        if not value:
            return "(\n" + pad + ")"
        lines = ["("]
        for v in value:
            lines.append(f"{inner}{fmt(v, indent + 1)},")
        lines.append(pad + ")")
        return "\n".join(lines)
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int):
        return str(value)
    return bare(value)


# ---------------------------------------------------------------- 对象表
SWIFT_FILES = ["App.swift", "SceneDelegate.swift", "WebViewController.swift", "Bridge.swift"]
FRAMEWORKS = ["EventKit.framework", "EventKitUI.framework", "WebKit.framework"]
LANGUAGES = ["zh-Hans", "zh-Hant", "en", "ja", "ko", "es"]

objects = {}

# 文件引用
def file_ref(name, path, kind, extra=None):
    ref = {"isa": "PBXFileReference", "lastKnownFileType": kind, "path": path, "sourceTree": "<group>"}
    if extra:
        ref.update(extra)
    objects[uid("ref:" + name)] = ref
    return uid("ref:" + name)

ref_swift = {f: file_ref("swift:" + f, f, "sourcecode.swift") for f in SWIFT_FILES}
ref_plist = file_ref("plist", "Info.plist", "text.plist.xml")
ref_assets = file_ref("assets", "Assets.xcassets", "folder.assetcatalog")
ref_www = file_ref("www", "www", "folder")
ref_strings = {
    lang: file_ref("strings:" + lang, f"{lang}.lproj/InfoPlist.strings", "text.plist.strings", {"name": lang})
    for lang in LANGUAGES
}
ref_product = uid("product")
objects[ref_product] = {
    "isa": "PBXFileReference",
    "explicitFileType": "wrapper.application",
    "includeInIndex": 0,
    "path": "MyDays.app",
    "sourceTree": "BUILT_PRODUCTS_DIR",
}
ref_framework = {}
for fw in FRAMEWORKS:
    ref_framework[fw] = uid("framework:" + fw)
    objects[ref_framework[fw]] = {
        "isa": "PBXFileReference",
        "lastKnownFileType": "wrapper.framework",
        "name": fw,
        "path": f"System/Library/Frameworks/{fw}",
        "sourceTree": "SDKROOT",
    }

# 构建文件
def build_file(name, ref, phase_extra=None):
    entry = {"isa": "PBXBuildFile", "fileRef": ref}
    if phase_extra:
        entry.update(phase_extra)
    objects[uid("build:" + name)] = entry
    return uid("build:" + name)

bf_swift = {f: build_file("swift:" + f, ref_swift[f]) for f in SWIFT_FILES}
bf_assets = build_file("assets", ref_assets)
bf_www = build_file("www", ref_www)
bf_strings = build_file("strings", uid("variant:strings"))
bf_framework = {fw: build_file("framework:" + fw, ref_framework[fw]) for fw in FRAMEWORKS}

# InfoPlist.strings 的本地化组
objects[uid("variant:strings")] = {
    "isa": "PBXVariantGroup",
    "children": [ref_strings[lang] for lang in LANGUAGES],
    "name": "InfoPlist.strings",
    "sourceTree": "<group>",
}

# 组
group_frameworks = uid("group:frameworks")
objects[group_frameworks] = {
    "isa": "PBXGroup",
    "children": [ref_framework[fw] for fw in FRAMEWORKS],
    "name": "Frameworks",
    "sourceTree": "<group>",
}
group_products = uid("group:products")
objects[group_products] = {
    "isa": "PBXGroup",
    "children": [ref_product, uid("widget-product")],
    "name": "Products",
    "sourceTree": "<group>",
}
group_main = uid("group:main")
objects[group_main] = {
    "isa": "PBXGroup",
    "children": (
        [ref_swift[f] for f in SWIFT_FILES]
        + [ref_assets, ref_www, uid("variant:strings"), ref_plist, group_products, group_frameworks]
    ),
    "path": "MyDays",
    "sourceTree": "<group>",
}
group_root = uid("group:root")
objects[group_root] = {
    "isa": "PBXGroup",
    "children": [group_main, uid("group:widget")],
    "sourceTree": "<group>",
}

# 构建阶段
phase_sources = uid("phase:sources")
objects[phase_sources] = {"isa": "PBXSourcesBuildPhase", "buildActionMask": 2147483647, "files": list(bf_swift.values()), "runOnlyForDeploymentPostprocessing": 0}
phase_frameworks = uid("phase:frameworks")
objects[phase_frameworks] = {"isa": "PBXFrameworksBuildPhase", "buildActionMask": 2147483647, "files": list(bf_framework.values()), "runOnlyForDeploymentPostprocessing": 0}
phase_resources = uid("phase:resources")
objects[phase_resources] = {"isa": "PBXResourcesBuildPhase", "buildActionMask": 2147483647, "files": [bf_assets, bf_www, bf_strings], "runOnlyForDeploymentPostprocessing": 0}

# 构建设置
common = {
    "ALWAYS_SEARCH_USER_PATHS": False,
    "ASSETCATALOG_COMPILER_GENERATE_SWIFT_ASSET_SYMBOL_EXTENSIONS": True,
    "CLANG_ANALYZER_NONNULL": True,
    "CLANG_ENABLE_MODULES": True,
    "CLANG_ENABLE_OBJC_ARC": True,
    "COPY_PHASE_STRIP": False,
    "ENABLE_STRICT_OBJC_MSGSEND": True,
    "ENABLE_USER_SCRIPT_SANDBOXING": True,
    "GCC_DYNAMIC_NO_PIC": False,
    "IPHONEOS_DEPLOYMENT_TARGET": "17.0",  # style.css 用了 color-mix()（iOS 16.2+），且 EventKit 新 API 从 17 起
    "MTL_FAST_MATH": True,
    "SDKROOT": "iphoneos",
}
project_debug = dict(common, **{
    "DEBUG_INFORMATION_FORMAT": "dwarf",
    "ENABLE_TESTABILITY": True,
    "GCC_OPTIMIZATION_LEVEL": 0,
    "GCC_PREPROCESSOR_DEFINITIONS": ["DEBUG=1", "$(inherited)"],
    "MTL_ENABLE_DEBUG_INFO": "INCLUDE_SOURCE",
    "ONLY_ACTIVE_ARCH": True,
})
project_release = dict(common, **{
    "DEBUG_INFORMATION_FORMAT": "dwarf-with-dsym",
    "ENABLE_NS_ASSERTIONS": False,
    "MTL_ENABLE_DEBUG_INFO": False,
    "VALIDATE_PRODUCT": True,
})
target_common = {
    "ASSETCATALOG_COMPILER_APPICON_NAME": "AppIcon",
    "ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME": "AccentColor",
    "CODE_SIGN_STYLE": "Automatic",
    "CURRENT_PROJECT_VERSION": 1,
    "DEVELOPMENT_TEAM": "",
    "ENABLE_PREVIEWS": True,
    "GENERATE_INFOPLIST_FILE": False,
    "INFOPLIST_FILE": "MyDays/Info.plist",
    "INFOPLIST_KEY_UIApplicationSupportsIndirectInputEvents": True,
    "LD_RUNPATH_SEARCH_PATHS": ["$(inherited)", "@executable_path/Frameworks"],
    "MARKETING_VERSION": "1.0.0",
    "PRODUCT_BUNDLE_IDENTIFIER": "com.example.mydays",
    "PRODUCT_NAME": "$(TARGET_NAME)",
    "SWIFT_EMIT_LOC_STRINGS": True,
    "SWIFT_VERSION": "5.0",
    "TARGETED_DEVICE_FAMILY": "1,2",
}
target_debug = dict(target_common, **{
    "SWIFT_ACTIVE_COMPILATION_CONDITIONS": "DEBUG $(inherited)",
    "SWIFT_OPTIMIZATION_LEVEL": "-Onone",
})
target_release = dict(target_common, **{
    "SWIFT_COMPILATION_MODE": "wholemodule",
    "SWIFT_OPTIMIZATION_LEVEL": "-O",
})

def config(key, name, settings):
    # key 只用来生成稳定 ID；name 必须是 Debug / Release，Xcode 靠它对上 configuration。
    objects[uid("config:" + key)] = {"isa": "XCBuildConfiguration", "buildSettings": settings, "name": name}
    return uid("config:" + key)

cfg_project_debug = config("project:Debug", "Debug", project_debug)
cfg_project_release = config("project:Release", "Release", project_release)
cfg_target_debug = config("target:Debug", "Debug", target_debug)
cfg_target_release = config("target:Release", "Release", target_release)

objects[uid("list:project")] = {"isa": "XCConfigurationList", "buildConfigurations": [cfg_project_debug, cfg_project_release], "defaultConfigurationIsVisible": 0, "defaultConfigurationName": "Release"}
objects[uid("list:target")] = {"isa": "XCConfigurationList", "buildConfigurations": [cfg_target_debug, cfg_target_release], "defaultConfigurationIsVisible": 0, "defaultConfigurationName": "Release"}

# ---- widget extension（桌面小组件），作为 app 的 PlugIns 嵌进去
WIDGET_SWIFT = ["MyDaysWidget.swift", "CountdownIntent.swift"]
# 文件 path 相对于 MyDaysWidget 组；INFOPLIST_FILE 相对于工程根，两者写法不同
ref_widget_swift = {f: file_ref("widget-swift:" + f, f, "sourcecode.swift") for f in WIDGET_SWIFT}
ref_widget_plist = file_ref("widget-plist", "Info.plist", "text.plist.xml")
ref_widget_product = uid("widget-product")
objects[ref_widget_product] = {
    "isa": "PBXFileReference",
    "explicitFileType": "wrapper.app-extension",
    "includeInIndex": 0,
    "path": "MyDaysWidget.appex",
    "sourceTree": "BUILT_PRODUCTS_DIR",
}
bf_widget_swift = {f: build_file("widget-swift:" + f, ref_widget_swift[f]) for f in WIDGET_SWIFT}
bf_widget_embed = build_file("widget-embed", ref_widget_product)
objects[uid("group:widget")] = {
    "isa": "PBXGroup",
    "children": [ref_widget_swift[f] for f in WIDGET_SWIFT] + [ref_widget_plist],
    "path": "MyDaysWidget",
    "sourceTree": "<group>",
}
objects[uid("phase:widget-sources")] = {"isa": "PBXSourcesBuildPhase", "buildActionMask": 2147483647, "files": list(bf_widget_swift.values()), "runOnlyForDeploymentPostprocessing": 0}
objects[uid("phase:widget-frameworks")] = {"isa": "PBXFrameworksBuildPhase", "buildActionMask": 2147483647, "files": [], "runOnlyForDeploymentPostprocessing": 0}
objects[uid("phase:widget-resources")] = {"isa": "PBXResourcesBuildPhase", "buildActionMask": 2147483647, "files": [], "runOnlyForDeploymentPostprocessing": 0}
widget_common = {
    "SKIP_INSTALL": True,
    "PRODUCT_BUNDLE_IDENTIFIER": "com.example.mydays.widget",
    "PRODUCT_NAME": "$(TARGET_NAME)",
    "INFOPLIST_FILE": "MyDaysWidget/Info.plist",
    "GENERATE_INFOPLIST_FILE": False,
    "CODE_SIGN_STYLE": "Automatic",
    "CURRENT_PROJECT_VERSION": 1,
    "MARKETING_VERSION": "1.0.0",
    "IPHONEOS_DEPLOYMENT_TARGET": "17.0",
    "TARGETED_DEVICE_FAMILY": "1,2",
    "LD_RUNPATH_SEARCH_PATHS": ["$(inherited)", "@executable_path/Frameworks", "@executable_path/../../Frameworks"],
    "SWIFT_EMIT_LOC_STRINGS": True,
    "SWIFT_VERSION": "5.0",
}
cfg_widget_debug = config("widget:Debug", "Debug", dict(widget_common, **{
    "SWIFT_ACTIVE_COMPILATION_CONDITIONS": "DEBUG $(inherited)",
    "SWIFT_OPTIMIZATION_LEVEL": "-Onone",
}))
cfg_widget_release = config("widget:Release", "Release", dict(widget_common, **{
    "SWIFT_COMPILATION_MODE": "wholemodule",
    "SWIFT_OPTIMIZATION_LEVEL": "-O",
}))
objects[uid("list:widget")] = {"isa": "XCConfigurationList", "buildConfigurations": [cfg_widget_debug, cfg_widget_release], "defaultConfigurationIsVisible": 0, "defaultConfigurationName": "Release"}
widget_target = uid("widget-target")
objects[widget_target] = {
    "isa": "PBXNativeTarget",
    "buildConfigurationList": uid("list:widget"),
    "buildPhases": [uid("phase:widget-sources"), uid("phase:widget-frameworks"), uid("phase:widget-resources")],
    "buildRules": [],
    "dependencies": [],
    "name": "MyDaysWidget",
    "productName": "MyDaysWidget",
    "productReference": ref_widget_product,
    "productType": "com.apple.product-type.app-extension",
}
# app 侧：把 .appex 拷进 PlugIns，并依赖 widget target
objects[uid("phase:embed")] = {
    "isa": "PBXCopyFilesBuildPhase",
    "buildActionMask": 2147483647,
    "dstPath": "",
    "dstSubfolderSpec": 13,
    "files": [bf_widget_embed],
    "name": "Embed App Extensions",
    "runOnlyForDeploymentPostprocessing": 0,
}
project_id = uid("project")
objects[uid("proxy:widget")] = {
    "isa": "PBXContainerItemProxy",
    "containerPortal": project_id,
    "proxyType": 1,
    "remoteGlobalIDString": widget_target,
    "remoteInfo": "MyDaysWidget",
}
objects[uid("dep:widget")] = {"isa": "PBXTargetDependency", "target": widget_target, "targetProxy": uid("proxy:widget")}

# target
target_id = uid("target")
objects[target_id] = {
    "isa": "PBXNativeTarget",
    "buildConfigurationList": uid("list:target"),
    "buildPhases": [phase_sources, phase_frameworks, phase_resources, uid("phase:embed")],
    "buildRules": [],
    "dependencies": [uid("dep:widget")],
    "name": "MyDays",
    "productName": "MyDays",
    "productReference": ref_product,
    "productType": "com.apple.product-type.application",
}

# project
objects[project_id] = {
    "isa": "PBXProject",
    "attributes": {
        "BuildIndependentTargetsInParallel": True,
        "LastUpgradeCheck": 1500,
        "TargetAttributes": {target_id: {"CreatedOnToolsVersion": "15.0"}, widget_target: {"CreatedOnToolsVersion": "15.0"}},
    },
    "buildConfigurationList": uid("list:project"),
    "compatibilityVersion": "Xcode 14.0",
    "developmentRegion": "zh-Hans",
    "hasScannedForEncodings": False,
    "knownRegions": ["en", "zh-Hans", "zh-Hant", "ja", "ko", "es", "base"],
    "mainGroup": group_root,
    "productRefGroup": group_products,
    "projectDirPath": "",
    "projectRoot": "",
    "targets": [target_id, widget_target],
}

# ---------------------------------------------------------------- 输出
lines = ["// !$*UTF8*$!", "{", "\tarchiveVersion = 1;", "\tclasses = {", "\t};", "\tobjectVersion = 56;", "\tobjects = {"]
for key in sorted(objects):
    lines.append(f"\t\t{key} = {fmt(objects[key], 2)};")
lines += ["\t};", f"\trootObject = {project_id};", "}", ""]
os.makedirs(os.path.dirname(PBXPROJ), exist_ok=True)
with open(PBXPROJ, "w", encoding="utf-8") as f:
    f.write("\n".join(lines))
print(f"✓ 写入 {PBXPROJ}（{len(objects)} 个对象）")

# ---------------------------------------------------------------- 共享 scheme（xcodebuild -scheme MyDays 靠它）
SCHEME = os.path.join(ROOT, "MyDays.xcodeproj", "xcshareddata", "xcschemes", "MyDays.xcscheme")
buildable = f"""            <BuildableReference
               BuildableIdentifier = "primary"
               BlueprintIdentifier = "{target_id}"
               BuildableName = "MyDays.app"
               BlueprintName = "MyDays"
               ReferencedContainer = "container:MyDays.xcodeproj">
            </BuildableReference>"""
scheme = f"""<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1500"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
{buildable}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
      <Testables>
      </Testables>
   </TestAction>
   <LaunchAction
      buildConfiguration = "Debug"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
{buildable}
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "Release"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
{buildable}
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "Release"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
"""
os.makedirs(os.path.dirname(SCHEME), exist_ok=True)
with open(SCHEME, "w", encoding="utf-8") as f:
    f.write(scheme)
print(f"✓ 写入 {SCHEME}")
