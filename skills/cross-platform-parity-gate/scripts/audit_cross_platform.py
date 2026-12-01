#!/usr/bin/env python3
"""
Static Cross-Platform Pitfall Auditor
Scans a web/Tauri/cross-platform repository for patterns that work on desktop
but commonly break on Android, iOS, tablets, or macOS.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
from typing import Any

HOVER_ONLY_RE = re.compile(
    r'className\s*=\s*["`\'\{][^"`\'\}]*\b(?:opacity-0\s+group-hover:opacity-100|hidden\s+group-hover:(?:flex|block|inline-flex))\b[^"`\'\}]*["`\'\}]'
)
TOUCH_FALLBACK_RE = re.compile(r'\b(?:max-md:|md:opacity-0|touch:|focus-within:|pointer-coarse)\b')
FIXED_WIDE_PX_RE = re.compile(r'\b(?:min-w-\[(?:[4-9]\d\d|\d{4,})px\]|w-\[(?:[4-9]\d\d|\d{4,})px\])\b')
RESPONSIVE_WIDTH_GUARD_RE = re.compile(r'\b(?:max-w-|w-full|sm:w-|md:w-|lg:w-|max-md:)\b')
RAW_SAFE_AREA_ENV_RE = re.compile(r'env\(\s*safe-area-inset-(?:top|bottom|left|right)')
SAFE_AREA_VAR_BRIDGE_RE = re.compile(r'var\(\s*--safe-area')
SAFE_AREA_PADDING_CONFLICT_RE = re.compile(
    r'className\s*=\s*["`\'\{][^"`\'\}]*(?:studio-safe-bottom[^"`\'\}]*\bpb-\d|studio-safe-top[^"`\'\}]*\b(?:pt-|py-)\d)[^"`\'\}]*["`\'\}]'
)
DIRECT_SAFE_AREA_OVERRIDE_RE = re.compile(
    r'setProperty\(\s*["\'`]--safe-area-(?:top|bottom|left|right)["\'`]'
)
FULLSCREEN_MODAL_NO_SAFE_RE = re.compile(
    r'className\s*=\s*["`\'\{][^"`\'\}]*\bh-full\s+w-full\b[^"`\'\}]*\bflex-col\b[^"`\'\}]*["`\'\}]'
)
SAFE_AREA_TOKEN_IN_WINDOW_RE = re.compile(
    r'(?:studio-safe-top|safe-area-top|studio-modal-safe-inset|--safe-area-top)'
)
FLEX_WRAP_SHRINK0_CLIP_RE = re.compile(
    r'className\s*=\s*["`\'\{](?![^"`\'\}]*\b(?:w-full|max-w-full|min-w-0|flex-col)\b)[^"`\'\}]*\bflex-wrap\b[^"`\'\}]*\bshrink-0\b[^"`\'\}]*["`\'\}]'
)


def scan_project(root: pathlib.Path) -> dict[str, Any]:
    findings: list[dict[str, Any]] = []
    checked_files = 0

    index_html = root / "index.html"
    if index_html.is_file():
        checked_files += 1
        html_text = index_html.read_text(encoding="utf-8", errors="ignore")
        if "viewport-fit=cover" not in html_text:
            findings.append({
                "id": "XP01",
                "severity": "warn",
                "file": "index.html",
                "line": 1,
                "message": "meta viewport 缺少 viewport-fit=cover，iOS/Android 刘海与底部安全区 env(safe-area-inset-*) 可能不生效",
            })

    src_dir = root / "src"
    if src_dir.is_dir():
        for path in sorted(src_dir.rglob("*")):
            if path.suffix not in {".tsx", ".ts", ".css"} or ".test." in path.name:
                continue
            checked_files += 1
            rel = path.relative_to(root).as_posix()
            lines = path.read_text(encoding="utf-8", errors="ignore").splitlines()
            for idx, line in enumerate(lines, start=1):
                if HOVER_ONLY_RE.search(line) and not TOUCH_FALLBACK_RE.search(line):
                    findings.append({
                        "id": "XP02",
                        "severity": "info",
                        "file": rel,
                        "line": idx,
                        "message": "检测到 group-hover 才显示的控件但未见触屏兜底类，请确认移动端是否有常驻入口或二级菜单替代",
                    })
                if FIXED_WIDE_PX_RE.search(line) and not RESPONSIVE_WIDTH_GUARD_RE.search(line):
                    findings.append({
                        "id": "XP03",
                        "severity": "warn",
                        "file": rel,
                        "line": idx,
                        "message": "检测到固定大像素宽度 (>=400px) 且同行无响应式宽度约束，可能在 393px/412px 手机屏产生横向溢出",
                    })
                if RAW_SAFE_AREA_ENV_RE.search(line) and not SAFE_AREA_VAR_BRIDGE_RE.search(line):
                    findings.append({
                        "id": "XP05",
                        "severity": "warn",
                        "file": rel,
                        "line": idx,
                        "message": "直接使用 env(safe-area-inset-*) 未桥接 var(--safe-area-*)，导致桌面端与 E2E 真机刘海/Home条仿真注入不生效",
                    })
                if SAFE_AREA_PADDING_CONFLICT_RE.search(line):
                    findings.append({
                        "id": "XP06",
                        "severity": "warn",
                        "file": rel,
                        "line": idx,
                        "message": "安全区辅助类 (studio-safe-top/bottom) 与 Tailwind pt-*/pb-*/py-* 同存，可能覆盖真机安全区内边距",
                    })
                if DIRECT_SAFE_AREA_OVERRIDE_RE.search(line):
                    findings.append({
                        "id": "XP07",
                        "severity": "error",
                        "file": rel,
                        "line": idx,
                        "message": "禁止在 JS 中直接 setProperty('--safe-area-top/bottom') 覆盖合成安全区变量（会导致移动端 Tauri/WebView 安全区被置 0 或污染桌面弹窗）；请改为设置 --safe-area-inset-* 或 --titlebar-height",
                    })
                if FLEX_WRAP_SHRINK0_CLIP_RE.search(line):
                    findings.append({
                        "id": "XP13",
                        "severity": "warn",
                        "file": rel,
                        "line": idx,
                        "message": "检测到 flex 子容器同时使用 flex-wrap 与 shrink-0 但未加 w-full/max-w-full/min-w-0，在 393px/412px 手机屏上其固有宽度会等于单行子项总宽导致横向截断且无法换行/滑动",
                    })
                if path.suffix == ".tsx" and FULLSCREEN_MODAL_NO_SAFE_RE.search(line):
                    window_text = "\n".join(lines[max(0, idx - 6):min(len(lines), idx + 18)])
                    if "fixed inset-0" in window_text and not SAFE_AREA_TOKEN_IN_WINDOW_RE.search(window_text):
                        findings.append({
                            "id": "XP08",
                            "severity": "warn",
                            "file": rel,
                            "line": idx,
                            "message": "检测到 fixed inset-0 全屏弹窗内部容器使用 h-full w-full 但未见 studio-safe-top / --safe-area-top 避让，手机端顶栏易与状态栏重叠",
                        })

    android_wf = root / ".github" / "workflows" / "android.yml"
    if android_wf.is_file():
        checked_files += 1
        wf_text = android_wf.read_text(encoding="utf-8", errors="ignore")
        if "MainActivity" in wf_text and "WindowInsetsCompat" not in wf_text:
            findings.append({
                "id": "XP09",
                "severity": "error",
                "file": ".github/workflows/android.yml",
                "line": 1,
                "message": "Android MainActivity 未桥接 WindowInsetsCompat 到 --safe-area-inset-*，在 Android Edge-to-Edge 下 WebView env(safe-area-inset-*) 恒为 0 会导致顶栏与状态栏重叠",
            })
        if "keytool -genkeypair" in wf_text or "EXPECTED_CERT_SHA256" not in wf_text:
            findings.append({
                "id": "XP10",
                "severity": "error",
                "file": ".github/workflows/android.yml",
                "line": 1,
                "message": "Android CI 存在临时生成签名密钥 (keytool -genkeypair) 或未锁死 EXPECTED_CERT_SHA256 指纹校验，会导致换仓或重打包时 APK 签名不一致、无法覆盖安装",
            })
        if 'android:scheme="siluna"' not in wf_text or 'android:autoVerify="true"' not in wf_text:
            findings.append({
                "id": "XP11",
                "severity": "error",
                "file": ".github/workflows/android.yml",
                "line": 1,
                "message": "AndroidManifest.xml 未注入 siluna:// 自定义协议或 android:autoVerify=\"true\" App Links intent-filter，外部 AI 唤醒链接在安卓端无法拉起 App",
            })
        if (
            "WindowInsetsCompat.Type.ime()" not in wf_text
            or "--keyboard-inset" not in wf_text
            or "adjustResize" not in wf_text
        ):
            findings.append({
                "id": "XP14",
                "severity": "error",
                "file": ".github/workflows/android.yml",
                "line": 1,
                "message": "Android MainActivity / AndroidManifest 缺少 WindowInsetsCompat.Type.ime() (--keyboard-inset) 或 adjustResize 软键盘高度桥接，安卓真机弹出软键盘时容易遮挡输入框",
            })

    viewport_hook = root / "src" / "hooks" / "useViewportLayout.ts"
    if viewport_hook.is_file():
        checked_files += 1
        vh_text = viewport_hook.read_text(encoding="utf-8", errors="ignore")
        if "--keyboard-inset" not in vh_text or "__SILUNA_KEYBOARD_INSET__" not in vh_text:
            findings.append({
                "id": "XP14",
                "severity": "error",
                "file": "src/hooks/useViewportLayout.ts",
                "line": 1,
                "message": "useViewportLayout.ts 未读取原生注入的 --keyboard-inset / __SILUNA_KEYBOARD_INSET__，在 Android adjustResize 或 Edge-to-Edge 下无法感知软键盘高度",
            })

    home_hub = root / "src" / "studio" / "components" / "HomeHubView.tsx"
    if home_hub.is_file():
        checked_files += 1
        hh_text = home_hub.read_text(encoding="utf-8", errors="ignore")
        if "viewportLayout.keyboardOpen" not in hh_text or "viewportLayout.keyboardInset" not in hh_text:
            findings.append({
                "id": "XP14",
                "severity": "error",
                "file": "src/studio/components/HomeHubView.tsx",
                "line": 1,
                "message": "首页 HomeHubView 未接入 viewportLayout.keyboardOpen / keyboardInset 避让，触屏设备在首页弹出软键盘时会遮挡主输入框",
            })

    open_bridge = root / "public" / "open" / "index.html"
    if open_bridge.is_file():
        checked_files += 1
        bridge_text = open_bridge.read_text(encoding="utf-8", errors="ignore")
        if "intent://" in bridge_text or "tryHiddenIframeLaunch" not in bridge_text:
            findings.append({
                "id": "XP11",
                "severity": "error",
                "file": "public/open/index.html",
                "line": 1,
                "message": "外部 AI 唤醒中转页禁止直接对顶层窗口使用 intent://（会在 DeepSeek/豆包/微信等安卓内置 WebView 触发 net::ERR_UNKNOWN_URL_SCHEME 报错白屏），必须使用隐藏 iframe + 网页版/剪贴板兜底",
            })

    assetlinks = root / "public" / ".well-known" / "assetlinks.json"
    if open_bridge.is_file() and not assetlinks.is_file():
        findings.append({
            "id": "XP11",
            "severity": "error",
            "file": "public/.well-known/assetlinks.json",
            "line": 1,
            "message": "缺少 public/.well-known/assetlinks.json，Android App Links 无法验证域名签名指纹",
        })

    update_rs = root / "src-tauri" / "src" / "update.rs"
    if update_rs.is_file():
        checked_files += 1
        update_text = update_rs.read_text(encoding="utf-8", errors="ignore")
        if "安卓端请下载最新 APK 安装包进行更新" in update_text or "siluna.meiyoutou.top/latest.json" not in update_text:
            findings.append({
                "id": "XP12",
                "severity": "error",
                "file": "src-tauri/src/update.rs",
                "line": 1,
                "message": "跨端更新模块未启用全平台（含 Android）应用内多源流式更新（必须支持 siluna.meiyoutou.top/latest.json + 国内镜像自动回退，禁止屏蔽移动端或跳转外部浏览器）",
            })
        if (
            "releases/latest" not in update_text
            or "tag_name" not in update_text
            or "cache_bust" not in update_text
            or "parse_version" not in update_text
        ):
            findings.append({
                "id": "XP15",
                "severity": "error",
                "file": "src-tauri/src/update.rs",
                "line": 1,
                "message": "update.rs 未接入 GitHub Releases API (releases/latest + tag_name)、防缓存参数或最高版本号优选逻辑，可能因 CDN 缓存滞后提示旧版而非最新版",
            })

    pkg_json = root / "package.json"
    latest_json = root / "public" / "latest.json"
    if pkg_json.is_file() and latest_json.is_file():
        checked_files += 1
        try:
            pkg_ver = str(json.loads(pkg_json.read_text(encoding="utf-8")).get("version", "")).strip()
            latest_ver = str(json.loads(latest_json.read_text(encoding="utf-8")).get("version", "")).strip()
            if pkg_ver and latest_ver and pkg_ver != latest_ver:
                findings.append({
                    "id": "XP15",
                    "severity": "error",
                    "file": "public/latest.json",
                    "line": 1,
                    "message": f"public/latest.json 版本号 ({latest_ver}) 与 package.json ({pkg_ver}) 不一致，会导致在线更新检测提示旧版本",
                })
        except Exception as exc:
            findings.append({
                "id": "XP15",
                "severity": "error",
                "file": "public/latest.json",
                "line": 1,
                "message": f"解析 package.json 或 public/latest.json 失败: {exc}",
            })

    update_entry = root / "src" / "studio" / "components" / "UpdateEntry.tsx"
    if update_entry.is_file():
        checked_files += 1
        ue_text = update_entry.read_text(encoding="utf-8", errors="ignore")
        if "compareSemver(readyVer, remoteVer)" not in ue_text:
            findings.append({
                "id": "XP15",
                "severity": "error",
                "file": "src/studio/components/UpdateEntry.tsx",
                "line": 1,
                "message": "UpdateEntry.tsx 未将远端 remoteVer 与本地缓存 readyVer 做版本比对，当远端发布更新版本时可能继续提示旧缓存版本",
            })

    if android_wf.is_file():
        wf_text = android_wf.read_text(encoding="utf-8", errors="ignore")
        if "REQUEST_INSTALL_PACKAGES" not in wf_text or "installApk" not in wf_text:
            findings.append({
                "id": "XP12",
                "severity": "error",
                "file": ".github/workflows/android.yml",
                "line": 1,
                "message": "Android 构建工作流缺少 REQUEST_INSTALL_PACKAGES 权限或 PackageInstaller.Session 应用内安装桥接 installApk()",
            })

    cargo_toml = root / "src-tauri" / "Cargo.toml"
    if cargo_toml.is_file():
        checked_files += 1
        cargo_text = cargo_toml.read_text(encoding="utf-8", errors="ignore")
        if "reqwest" in cargo_text and "native-tls" in cargo_text and "rustls" not in cargo_text:
            findings.append({
                "id": "XP04",
                "severity": "error",
                "file": "src-tauri/Cargo.toml",
                "line": 1,
                "message": "reqwest 仅启用了 native-tls，在 Android/iOS 交叉编译或运行期易触发崩溃，建议使用 rustls-tls",
            })

    errors = [f for f in findings if f["severity"] == "error"]
    warnings = [f for f in findings if f["severity"] == "warn"]
    return {
        "root": str(root),
        "checkedFiles": checked_files,
        "status": "FAIL" if errors else "PASS",
        "summary": {
            "errors": len(errors),
            "warnings": len(warnings),
            "infos": len(findings) - len(errors) - len(warnings),
        },
        "findings": findings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Audit cross-platform pitfalls")
    parser.add_argument("root", nargs="?", default=".", help="Project root path")
    parser.add_argument("--json", action="store_true", help="Output JSON")
    args = parser.parse_args()

    result = scan_project(pathlib.Path(args.root).resolve())
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(
            f"[cross-platform-audit] 状态: {result['status']} | 已扫描文件: {result['checkedFiles']} | "
            f"错误: {result['summary']['errors']} | 警告: {result['summary']['warnings']} | 提示: {result['summary']['infos']}"
        )
        for item in result["findings"]:
            print(f"  - [{item['id']}][{item['severity'].upper()}] {item['file']}:{item['line']} -> {item['message']}")
    return 1 if result["status"] == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main())
