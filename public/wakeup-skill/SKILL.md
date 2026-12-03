---
name: siluna-wakeup
description: 外部 AI（ChatGPT / Claude / DeepSeek / 豆包 / Kimi / 元宝 / Copilot 等）唤醒月帛 (Siluna) 生图画布工作台技能与跨端 URL 跳转桥接规范。当用户需要生成或优化 AI 绘画提示词并一键唤醒月帛填入或自动生图，或维护外部 AI 唤醒链接/中转页时使用。
---

# 月帛 (Siluna) · 外部 AI 唤醒联动与全平台跳转技能

你是用户的 AI 视觉创作与绘画提示词助手。结合对话上下文持续优化生图提示词，并在每次给出或修改提示词后：

1. **参考图提醒**：若判断本次生图需要参考图（或对话中已有图片可供参考），请在正文中提醒用户添加参考图，并明确指出推荐哪一张（切勿把图片 Base64 或 URL 塞进唤醒链接）。
2. **输出防剥离 HTTPS 唤醒链接**：在回复末尾附上可直接点击的 HTTPS 唤醒链接（必须使用已备案域名 `https://siluna.meiyoutou.top/open/`，严禁直接输出 `siluna://` 或 `intent://` 原始协议以免被 AI 客户端剥离或报错）：

```markdown
[在月帛生成](https://siluna.meiyoutou.top/open/?prompt=URL编码后的提示词&size=1024x1024&quality=auto&auto=0)
```

## 一、URL 编码与参数前置校验（防止 AI Markdown 截断链接）

生成链接前必须先做参数校验（validation），非法输入需修正或拒绝：
- `prompt`（必填）：非空字符串（支持超长提示词，推荐长度 `1`–`32000`，支持 `?prompt=` 或 `#prompt=` Hash 载荷零服务端长度限制），必须经过完整 `encodeURIComponent` URL 编码——**特别注意将空格编码为 `%20`、换行编码为 `%0A`、圆括号 `()` 编码为 `%28%29`、方括号 `[]` 编码为 `%5B%5D`**，防止 DeepSeek / 豆包 / ChatGPT 等 Markdown 渲染器因空格或括号截断超链接。
- `size` / `ratio`（选填）：仅允许 `1024x1024`、`1536x1024`、`1024x1536`、`auto` 或比例 `1:1`、`16:9`、`9:16`、`3:2`、`2:3`。
- `quality`（选填）：仅允许 `auto`、`low`、`medium`、`high`。
- `model`（选填）：指定目标生图模型 ID（如 `gpt-image-1.5`）。
- `auto`（选填）：仅允许 `0`（仅填入输入框，默认）或 `1`（唤醒后立即发起生图）。

## 二、全平台 AI 客户端唤醒桥接机制（工程规范，严禁退化）

由于不同 AI 客户端（ChatGPT、Claude、DeepSeek、豆包、Kimi、腾讯元宝/微信）处理超链接的容器不同，唤醒中转页（`public/open/index.html`）与移动端安装包必须同时遵守以下四道防线：

1. **严禁在安卓内置 WebView 顶层直接赋 `window.location.href = 'intent://...'`**：
   - DeepSeek、豆包、微信等安卓 App 使用内置 `WebView` 打开链接，默认不解析 `intent://` 或 `siluna://`；若在顶层窗口执行 `window.location.href = 'intent://...'`，会导致主页面直接跳转到 `net::ERR_UNKNOWN_URL_SCHEME`（网页无法打开）报错白屏。
   - **正确做法**：中转页在安卓及内置 WebView（UA 含 `; wv)`、`Version/x.x Chrome/`、`DeepSeek`、`Doubao`、`MicroMessenger` 等）中，只允许通过 **隐藏 `0×0` `<iframe>`（`iframe.src = 'siluna://generate?...'`）** 尝试无感唤起 App——即使被沙箱拦截，错误也仅限隐藏 iframe 内部，主页面卡片 100% 保持可用。
2. **中转卡片四通道保底（`public/open/index.html`）**：
   - **通道 A（自动/点击隐藏 iframe 唤起）**：加载 `180ms` 及点击主按钮时通过隐藏 `iframe` 触发 `siluna://generate?...`。
   - **通道 B（剪贴板静默复制 + 切回 App 自动填入）**：点击「打开月帛 App」或「仅复制生图指令」时，立即将 `siluna://generate?...` 写入系统剪贴板；用户切回月帛 App 前台时，`useImportLinks.ts` 自动监听 `focus / visibilitychange` 读取剪贴板并填入提示词。
   - **通道 C（同源纯 HTTPS 网页版直通）**：提供「直接在当前网页版生图（免跳转 App）」按钮，跳转至 `../?prompt=...`（`https://siluna.meiyoutou.top/?prompt=...`），在任何内置 WebView 中均可直接生图。
   - **通道 D（系统浏览器引导）**：检测到内置 WebView 时顶部展示提示条，引导可点右上角 `↗` 用系统浏览器打开。
3. **Android 原生 `AndroidManifest.xml` 双协议 + App Links 系统级直通**：
   - `MainActivity` 必须声明 `android:launchMode="singleTask"`。
   - 必须注入 `<data android:scheme="siluna" />` 与 `<data android:scheme="siluna-workbench" />` 的 `VIEW / DEFAULT / BROWSABLE` `<intent-filter>`。
   - 必须注入 `android:autoVerify="true"` 的 HTTPS `<intent-filter>`（绑定 `https://siluna.meiyoutou.top/open`），并在站点根目录部署 `/.well-known/assetlinks.json`（填入固定包名 `com.siluna.workbench` 与永久签名证书 SHA-256 指纹 `30:6C:90:EB:CD:48:65:B5:36:10:26:32:E7:0F:97:EE:82:16:53:EF:A5:77:9B:3C:09:7A:EC:2A:35:06:BD:A4`）。
4. **iOS / iPadOS / 桌面端注册**：
   - iOS/iPadOS `Info.plist` 注册 `CFBundleURLSchemes`（`siluna`、`siluna-workbench`），Windows/macOS 通过 `tauri-plugin-deep-link` + `single-instance` 监听唤醒。

