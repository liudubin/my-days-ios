#!/usr/bin/env python3
"""把私有源码仓库（my-days-ios）Release 里的产物同步到公开的下载仓库（my-days-releases），
这样任何人不用登录 GitHub 就能下载 APK / IPA / 截图，而源码和签名密钥仍然私有。

    python3 scripts/publish.py                 # 同步 ci-latest → 公开仓库的 latest
    GH_TOKEN=xxx python3 scripts/publish.py    # 没装 git credential 时用这个给 token

token 需要 repo 权限（两个仓库都在同一账号下）；默认从 ~/.git-credentials 里取。
"""
import hashlib
import io
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

SOURCE = os.environ.get("SOURCE_REPO", "liudubin/my-days-ios")
PUBLIC = os.environ.get("PUBLIC_REPO", "liudubin/my-days-releases")
SOURCE_TAG = os.environ.get("SOURCE_TAG", "ci-latest")
PUBLIC_TAG = os.environ.get("PUBLIC_TAG", "latest")
API = "https://api.github.com"


def token():
    t = os.environ.get("GH_TOKEN")
    if t:
        return t
    path = os.path.expanduser("~/.git-credentials")
    if not os.path.exists(path):
        if os.environ.get("ALLOW_SKIP"):
            print("没有 RELEASE_TOKEN，跳过同步到公开仓库")
            sys.exit(0)
        sys.exit("找不到 ~/.git-credentials：设 GH_TOKEN")
    cred = open(path).read()
    m = re.search(r"https://[^:]+:([^@]+)@github\.com", cred)
    if not m:
        if os.environ.get("ALLOW_SKIP"):
            print("没有 RELEASE_TOKEN，跳过同步到公开仓库（在仓库 Secrets 配一个带 repo 权限的 token 即可自动同步）")
            sys.exit(0)
        sys.exit("找不到 GitHub token：设 GH_TOKEN 或检查 ~/.git-credentials")
    return m.group(1)


T = token()
if T is None:
    sys.exit(0)
H = {"Authorization": f"token {T}", "Accept": "application/vnd.github+json", "User-Agent": "my-days-publish"}


def api(path, data=None, method=None, raw=False, content_type="application/json"):
    body = None
    if data is not None:
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
    # 上传资产要走 uploads.github.com，其余走 api.github.com
    base = "https://uploads.github.com" if "/assets?name=" in path else API
    for attempt in range(1, 5):
        req = urllib.request.Request(base + path, data=body, method=method or ("POST" if body else "GET"), headers={**H, "Content-Type": content_type})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                payload = r.read()
                return payload if raw else (json.loads(payload) if payload else None)
        except urllib.error.HTTPError as e:
            detail = e.read().decode()[:300]
            if e.code in (502, 503, 504) and attempt < 4:
                time.sleep(3 * attempt)
                continue
            sys.exit(f"GitHub API {e.code} {path}: {detail}")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            # 国内到 GitHub 的连接常被中途掐断，退避后重来
            if attempt == 4:
                sys.exit(f"连接 GitHub 失败 {path}: {e}")
            print(f"  …重试 {attempt}/3（{getattr(e, 'reason', e)}）", file=sys.stderr)
            time.sleep(4 * attempt)


def download(asset):
    for attempt in range(1, 5):
        req = urllib.request.Request(asset["url"], headers={**H, "Accept": "application/octet-stream"})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                return r.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt == 4:
                sys.exit(f"下载 {asset['name']} 失败: {e}")
            print(f"  …重试 {attempt}/3 下载 {asset['name']}", file=sys.stderr)
            time.sleep(4 * attempt)


def main():
    # 公开仓库不存在就建一个（公开、只放产物）
    try:
        api(f"/repos/{PUBLIC}")
    except SystemExit:
        api("/user/repos", {"name": PUBLIC.split("/")[1], "private": False, "auto_init": True,
                            "description": "「我的倒数日」iOS / Android 安装包下载（源码在私有仓库）"}, content_type="application/json")

    src = api(f"/repos/{SOURCE}/releases/tags/{SOURCE_TAG}")
    assets = src["assets"]
    if not assets:
        sys.exit("源仓库 Release 里没有资产")

    body = ["**「我的倒数日」安装包**——每次构建自动更新，不用登录直接下载。", "",
            f"构建 #{src['body'].split('#')[1].split('）')[0] if '#' in src['body'] else '?'} · 源码仓库私有。", "",
            "| 文件 | 大小 | SHA-256 | 用途 |", "|---|---|---|---|"]
    files = []
    for a in assets:
        data = download(a)
        digest = hashlib.sha256(data).hexdigest()
        use = {"apk": "Android 安装包", "ipa": "iOS 安装包（未签名，用 Sideloadly / AltStore 重签）", "png": "截图"}.get(a["name"].rsplit(".", 1)[-1], "")
        body.append(f"| `{a['name']}` | {len(data):,} 字节 | `{digest[:16]}…` | {use} |")
        files.append((a["name"], data))
    body += ["", "**Android**：下载 `MyDays-android.apk` 直接安装；第一次按提示给浏览器开「允许安装未知应用」。签名固定，新版覆盖安装。",
             "提示「安装包无效」多半是没下完整，核对上面的字节数后重下。", "",
             "**iOS**：`MyDays-unsigned.ipa` 未签名，电脑上用 [Sideloadly](https://sideloadly.io) 或 AltStore 登录自己的 Apple ID 重签安装（免费账号 7 天）。"]

    # 公开仓库的 release：有就更新，没有就建
    try:
        rel = api(f"/repos/{PUBLIC}/releases/tags/{PUBLIC_TAG}")
        rel = api(f"/repos/{PUBLIC}/releases/{rel['id']}", {"body": "\n".join(body), "name": "我的倒数日 · 最新构建"}, method="PATCH")
    except SystemExit:
        rel = api(f"/repos/{PUBLIC}/releases", {"tag_name": PUBLIC_TAG, "name": "我的倒数日 · 最新构建", "body": "\n".join(body)})

    existing = {a["name"]: a["id"] for a in rel["assets"]}
    for name, data in files:
        if name in existing:
            api(f"/repos/{PUBLIC}/releases/assets/{existing[name]}", method="DELETE")
        api(f"/repos/{PUBLIC}/releases/{rel['id']}/assets?name={name}", data, content_type="application/octet-stream")
        print(f"  ✓ {name}  {len(data)//1024} KB")

    # 公开仓库的 README 指向 release
    readme = f"""# 我的倒数日 · 下载

iOS / Android 安装包都在 [Releases → latest]({rel['html_url']})，不用登录。

- **Android**：`MyDays-android.apk` 直接安装（签名固定，新版覆盖安装）
- **iOS**：`MyDays-unsigned.ipa` 未签名，用 [Sideloadly](https://sideloadly.io) / AltStore 重签安装

源码在私有仓库，这里只放产物。
"""
    try:
        r = api(f"/repos/{PUBLIC}/readme")
        api(f"/repos/{PUBLIC}/contents/README.md", {"message": "download page", "content": __import__("base64").b64encode(readme.encode()).decode(), "sha": r["sha"]}, method="PUT")
    except SystemExit:
        api(f"/repos/{PUBLIC}/contents/README.md", {"message": "download page", "content": __import__("base64").b64encode(readme.encode()).decode()})
    print(f"✓ 公开下载页：{rel['html_url']}")


if __name__ == "__main__":
    main()
