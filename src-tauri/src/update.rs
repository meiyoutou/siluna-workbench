//! 跨端应用内与后台更新（支持 Windows / macOS / Android）：
//! 1. 多源更新清单检查（优先国内备案域名 `https://siluna.meiyoutou.top/latest.json`，自动回退国内高速镜像与 GitHub Release），
//!    无需跳转浏览器或打开 GitHub 网页。
//! 2. 流式后台下载（复用 `crate::http::build_client`，支持系统/自定义代理与 Android 根证书信任链），
//!    实时推送 `Channel<Progress>`，边下载边计算 SHA-256，校验通过后落盘到 `<数据目录>/updates/`。
//! 3. 应用内安装：
//!    - Windows：将校验通过的安装程序复制到系统临时目录并以 `/P /UPDATE /R` 被动更新模式启动，自动完成覆盖安装并重启月帛。
//!    - macOS：直接在本地挂载/打开校验通过的更新包。
//!    - Android：返回校验通过的本地 APK 沙盒路径，由原生 `PackageInstaller.Session` 在应用内直接拉起系统更新确认弹窗。
use std::collections::HashMap;
use std::fs;
use std::io::{self, BufWriter, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri::{AppHandle, Runtime};
use tokio::task::JoinSet;

use crate::proxy::Proxy;
use crate::{files, http, storage};

const META_FILE: &str = "update.json";

#[cfg(target_os = "android")]
const PACKAGE_FILE: &str = "update.apk";
#[cfg(target_os = "windows")]
const PACKAGE_FILE: &str = "update-setup.exe";
#[cfg(target_os = "macos")]
const PACKAGE_FILE: &str = "update.dmg";
#[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
const PACKAGE_FILE: &str = "update.bin";

/// 默认多源更新清单地址（并发竞速拉取，自动选最快且版本最高的源）
const DEFAULT_MANIFEST_URLS: &[&str] = &[
    "https://siluna.meiyoutou.top/latest.json",
    "https://ghfast.top/https://raw.githubusercontent.com/meiyoutou/siluna-workbench/main/public/latest.json",
    "https://gh-proxy.com/https://raw.githubusercontent.com/meiyoutou/siluna-workbench/main/public/latest.json",
    "https://raw.githubusercontent.com/meiyoutou/siluna-workbench/main/public/latest.json",
    "https://ghfast.top/https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json",
    "https://gh-proxy.com/https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json",
    "https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json",
    "https://api.github.com/repos/meiyoutou/siluna-workbench/releases/latest",
];

/// GitHub Release 加速镜像前缀列表（用于并发竞速下载安装包）
const GITHUB_MIRROR_PREFIXES: &[&str] = &[
    "https://ghfast.top/",
    "https://gh-proxy.com/",
    "https://ghproxy.net/",
];

/// 缓存最近一次拉取到的更新清单，避免点击“立即下载”时重复等待网络请求
static MANIFEST_CACHE: OnceLock<Mutex<Option<(Instant, RemoteManifest)>>> = OnceLock::new();

fn manifest_cache() -> &'static Mutex<Option<(Instant, RemoteManifest)>> {
    MANIFEST_CACHE.get_or_init(|| Mutex::new(None))
}

/// 下载或安装进行中；重复调用直接报错，校验命令也不触碰正在写入的文件
static BUSY: AtomicBool = AtomicBool::new(false);

struct BusyGuard;

impl Drop for BusyGuard {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}

fn acquire() -> Result<BusyGuard, String> {
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("已有更新任务在进行中".into());
    }
    Ok(BusyGuard)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Meta {
    version: String,
    sha256: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct RemotePlatform {
    #[serde(default)]
    url: String,
    #[serde(default, alias = "fallbackUrls")]
    fallback_urls: Vec<String>,
    #[serde(default)]
    sha256: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct RemoteManifest {
    #[serde(alias = "tag_name")]
    version: String,
    #[serde(default, alias = "body")]
    notes: Option<String>,
    #[serde(default)]
    platforms: HashMap<String, RemotePlatform>,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
}

fn updates_dir() -> Result<PathBuf, String> {
    storage::data_dir()
        .map(|dir| dir.join("updates"))
        .map_err(|err| format!("无法定位数据目录：{err}"))
}

fn parse_version(raw: &str) -> Option<Version> {
    Version::parse(raw.trim().trim_start_matches('v')).ok()
}

fn read_meta(dir: &Path) -> Option<Meta> {
    serde_json::from_slice(&fs::read(dir.join(META_FILE)).ok()?).ok()
}

fn hash_file_sha256(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = io::Read::read(&mut file, &mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// 读取版本高于当前运行版本且通过 sha256 校验的安装包路径；
/// 版本不高于当前版本时只返回 None（交给启动清理），sha256 校验失败时删除
fn read_saved_path(dir: &Path, current: &Version) -> Option<(Meta, PathBuf)> {
    let meta =
        read_meta(dir).filter(|meta| parse_version(&meta.version).is_some_and(|v| v > *current))?;
    let pkg_path = dir.join(PACKAGE_FILE);
    let valid = pkg_path.is_file()
        && hash_file_sha256(&pkg_path)
            .ok()
            .is_some_and(|digest| digest.eq_ignore_ascii_case(&meta.sha256));
    if !valid {
        if let Err(err) = fs::remove_dir_all(dir) {
            log::warn!("删除校验失败的更新包失败：{err}");
        }
        return None;
    }
    Some((meta, pkg_path))
}

/// Windows 上文件被其他进程占用（ERROR_SHARING_VIOLATION / ERROR_LOCK_VIOLATION）
fn is_locked(err: &io::Error) -> bool {
    cfg!(windows) && matches!(err.raw_os_error(), Some(32 | 33))
}

/// 保存失败中用户能自行处理的原因给出不带冒号的整句，前端提示会把“标题：详情”截成只剩标题
fn save_error(err: io::Error) -> String {
    if is_locked(&err) {
        return "更新包文件被占用，请稍后重试".into();
    }
    match err.kind() {
        ErrorKind::StorageFull => "磁盘空间不足，无法保存更新包".into(),
        ErrorKind::PermissionDenied => "没有写入权限，无法保存更新包".into(),
        _ => format!("保存更新包失败：{err}"),
    }
}

/// 安装失败的常见原因：写入临时安装程序失败，或启动安装程序失败
fn install_io_error(err: io::Error) -> String {
    if is_locked(&err) {
        return "安装程序文件被占用，请稍后重试".into();
    }
    match err.kind() {
        ErrorKind::StorageFull => "磁盘空间不足，无法写入安装程序".into(),
        ErrorKind::PermissionDenied => "没有权限写入或启动安装程序，可能被安全软件拦截".into(),
        ErrorKind::NotFound => "找不到安装程序，可能被安全软件删除，请重新下载".into(),
        _ => format!("安装更新失败：{err}"),
    }
}

/// 启动时清理：删除已安装（版本不高于当前版本）或无法识别的更新包；
/// 以及桌面端安装时写到系统临时目录的安装程序（目录名为 “<应用名>-<版本>-updater-<6 位字符>”）
pub fn cleanup(app_name: &str, current: &Version) {
    if let Ok(dir) = updates_dir() {
        let stale = dir.exists()
            && read_meta(&dir)
                .and_then(|meta| parse_version(&meta.version))
                .is_none_or(|v| v <= *current);
        if stale {
            if let Err(err) = fs::remove_dir_all(&dir) {
                log::warn!("清理旧的更新包失败：{err}");
            }
        }
    }
    #[cfg(desktop)]
    {
        let Ok(entries) = fs::read_dir(std::env::temp_dir()) else {
            return;
        };
        let prefix = format!("{app_name}-");
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some((version, suffix)) = name
                .to_str()
                .and_then(|name| name.strip_prefix(&prefix))
                .and_then(|rest| rest.rsplit_once("-updater-"))
            else {
                continue;
            };
            let installed = parse_version(version).is_some_and(|v| v <= *current);
            let random = suffix.len() == 6 && suffix.chars().all(|c| c.is_ascii_alphanumeric());
            if !installed || !random || !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            if let Err(err) = fs::remove_dir_all(entry.path()) {
                log::warn!("清理临时安装程序失败：{err}");
            }
        }
    }
    #[cfg(mobile)]
    let _ = app_name;
}

fn manifest_endpoints() -> Vec<String> {
    #[cfg(debug_assertions)]
    if let Ok(custom) = std::env::var("GIP_UPDATER_ENDPOINT") {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return vec![trimmed.to_string()];
        }
    }
    DEFAULT_MANIFEST_URLS
        .iter()
        .map(|s| (*s).to_string())
        .collect()
}

fn current_platform_keys() -> &'static [&'static str] {
    #[cfg(target_os = "android")]
    {
        &["android-aarch64", "android-arm64", "android"]
    }
    #[cfg(target_os = "windows")]
    {
        &["windows-x86_64", "windows-x86_64-nsis", "windows"]
    }
    #[cfg(target_os = "macos")]
    {
        &[
            "darwin-universal",
            "darwin-aarch64",
            "darwin-x86_64",
            "macos",
        ]
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        &["linux-x86_64", "linux"]
    }
}

fn default_asset_name(version: &str) -> String {
    let clean = version.trim().trim_start_matches('v');
    #[cfg(target_os = "android")]
    {
        format!("Siluna-v{clean}-Android-arm64.apk")
    }
    #[cfg(target_os = "windows")]
    {
        format!("Siluna-v{clean}-Windows-x64-setup.exe")
    }
    #[cfg(target_os = "macos")]
    {
        format!("Siluna-v{clean}-macOS-Universal.dmg")
    }
    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        format!("Siluna-v{clean}-Linux-x64.bin")
    }
}

/// 判断是否为未托管二进制安装包的静态站点 404 链接
fn is_dead_static_release_url(url: &str) -> bool {
    url.starts_with("https://siluna.meiyoutou.top/releases/")
}

/// 从任意镜像或直连 URL 中提取原始 `https://github.com/...` 地址
fn extract_raw_github_url(url: &str) -> Option<String> {
    if let Some(idx) = url.find("https://github.com/") {
        return Some(url[idx..].to_string());
    }
    None
}

fn push_unique_url(urls: &mut Vec<String>, candidate: String) {
    let trimmed = candidate.trim();
    if trimmed.is_empty() || is_dead_static_release_url(trimmed) {
        return;
    }
    if !urls.iter().any(|u| u == trimmed) {
        urls.push(trimmed.to_string());
    }
}

/// 解析当前平台可用的安装包下载地址列表（自动剔除静态页 404 链接并展开多镜像加速源）及可选 sha256
fn resolve_platform_download(manifest: &RemoteManifest) -> (Vec<String>, Option<String>) {
    let mut raw_urls = Vec::new();
    let mut expected_sha256 = None;

    for key in current_platform_keys() {
        if let Some(plat) = manifest.platforms.get(*key) {
            push_unique_url(&mut raw_urls, plat.url.clone());
            for fallback in &plat.fallback_urls {
                push_unique_url(&mut raw_urls, fallback.clone());
            }
            if let Some(sha) = &plat.sha256 {
                let trimmed = sha.trim();
                if !trimmed.is_empty() {
                    expected_sha256 = Some(trimmed.to_ascii_lowercase());
                }
            }
            break;
        }
    }

    let clean_ver = manifest.version.trim().trim_start_matches('v');
    let asset = default_asset_name(clean_ver);
    let default_github_url = format!(
        "https://github.com/meiyoutou/siluna-workbench/releases/download/v{clean_ver}/{asset}"
    );

    // 收集所有已知的原始 GitHub Release 地址并展开为多镜像候选列表
    let mut github_targets = Vec::new();
    for u in &raw_urls {
        if let Some(gh) = extract_raw_github_url(u) {
            if !github_targets.iter().any(|existing| existing == &gh) {
                github_targets.push(gh);
            }
        }
    }
    if !github_targets.iter().any(|existing| existing == &default_github_url) {
        github_targets.push(default_github_url);
    }

    let mut urls = Vec::new();
    // 保留非 GitHub 的自定义直连源（如自建對象存储 CDN）
    for u in &raw_urls {
        if extract_raw_github_url(u).is_none() {
            push_unique_url(&mut urls, u.clone());
        }
    }
    // 为每个 GitHub Release 产物展开多镜像加速与直连源
    for gh in &github_targets {
        for prefix in GITHUB_MIRROR_PREFIXES {
            push_unique_url(&mut urls, format!("{prefix}{gh}"));
        }
        push_unique_url(&mut urls, gh.clone());
    }
    for u in raw_urls {
        push_unique_url(&mut urls, u);
    }

    (urls, expected_sha256)
}

/// 从多源端点并发竞速拉取更新清单：首个成功响应后仅额外等待 400ms 收集可能更高版本的源，避免慢节点拖慢检查
async fn fetch_latest_manifest<R: Runtime>(
    app: &AppHandle<R>,
    prefer_cache_for_version: Option<&Version>,
) -> Result<RemoteManifest, String> {
    if let Some(target_ver) = prefer_cache_for_version {
        if let Ok(guard) = manifest_cache().lock() {
            if let Some((cached_at, cached_manifest)) = guard.as_ref() {
                if cached_at.elapsed() < Duration::from_secs(600)
                    && parse_version(&cached_manifest.version).as_ref() == Some(target_ver)
                {
                    return Ok(cached_manifest.clone());
                }
            }
        }
    }

    let route = app.state::<Proxy>().route();
    let client = http::build_client(&route, Duration::from_secs(6))?;
    let endpoints = manifest_endpoints();
    let cache_bust = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    let mut set = JoinSet::new();
    for url in endpoints {
        let client = client.clone();
        set.spawn(async move {
            let request_url = if url.starts_with("https://") && !url.contains("api.github.com") {
                if url.contains('?') {
                    format!("{url}&t={cache_bust}")
                } else {
                    format!("{url}?t={cache_bust}")
                }
            } else {
                url.clone()
            };
            let req = client
                .get(&request_url)
                .timeout(Duration::from_secs(8))
                .header("Cache-Control", "no-cache, no-store, must-revalidate")
                .header("Pragma", "no-cache")
                .header("Accept", "application/json");
            match req.send().await {
                Ok(res) if res.status().is_success() => match res.json::<RemoteManifest>().await {
                    Ok(mut manifest) => {
                        if let Some(ver) = parse_version(&manifest.version) {
                            manifest.version = ver.to_string();
                            Ok((ver, manifest))
                        } else {
                            Err("更新清单中的版本号格式无效".to_string())
                        }
                    }
                    Err(err) => {
                        log::warn!("解析更新清单失败 ({url})：{err}");
                        Err("更新包信息格式无效".to_string())
                    }
                },
                Ok(res) => {
                    log::warn!("拉取更新清单状态码异常 ({url})：{}", res.status());
                    Err(format!("更新源暂时不可用（HTTP {}）", res.status().as_u16()))
                }
                Err(err) => {
                    log::warn!("连接更新源失败 ({url})：{err}");
                    Err("网络连接失败，请检查网络设置后重试".to_string())
                }
            }
        });
    }

    let mut best: Option<(Version, RemoteManifest)> = None;
    let mut last_err = String::new();

    let should_replace = |current: &Option<(Version, RemoteManifest)>,
                          candidate_ver: &Version,
                          candidate_manifest: &RemoteManifest| {
        match current {
            None => true,
            Some((best_ver, best_manifest)) => {
                if candidate_ver > best_ver {
                    true
                } else if candidate_ver == best_ver {
                    best_manifest.platforms.is_empty() && !candidate_manifest.platforms.is_empty()
                } else {
                    false
                }
            }
        }
    };

    while let Some(joined) = set.join_next().await {
        if let Ok(result) = joined {
            match result {
                Ok((ver, manifest)) => {
                    if should_replace(&best, &ver, &manifest) {
                        best = Some((ver, manifest));
                    }
                    break;
                }
                Err(err) => last_err = err,
            }
        }
    }

    // 首个源成功后，再给其余并发请求最多 1200ms 窗口收集所有镜像与 GitHub 最新 Release，确保始终选中最高版本号
    if best.is_some() {
        let grace_deadline = tokio::time::Instant::now() + Duration::from_millis(1200);
        while !set.is_empty() {
            match tokio::time::timeout_at(grace_deadline, set.join_next()).await {
                Ok(Some(Ok(Ok((ver, manifest))))) => {
                    if should_replace(&best, &ver, &manifest) {
                        best = Some((ver, manifest));
                    }
                }
                Ok(Some(_)) => continue,
                _ => break,
            }
        }
        set.abort_all();
    }

    if let Some((_, ref manifest)) = best {
        if let Ok(mut guard) = manifest_cache().lock() {
            *guard = Some((Instant::now(), manifest.clone()));
        }
    }

    best.map(|(_, manifest)| manifest).ok_or_else(|| {
        if last_err.is_empty() {
            "未找到客户端更新包信息".into()
        } else {
            last_err
        }
    })
}

/// 只检查是否有新版本，不下载；没有新版本时返回 None
#[tauri::command]
pub async fn update_check<R: Runtime>(app: AppHandle<R>) -> Result<Option<UpdateInfo>, String> {
    let current = app.package_info().version.clone();
    let current_version = current.to_string();
    let manifest = fetch_latest_manifest(&app, None).await?;
    let Some(remote_ver) = parse_version(&manifest.version) else {
        return Ok(None);
    };
    if remote_ver <= current {
        return Ok(None);
    }
    Ok(Some(UpdateInfo {
        version: remote_ver.to_string(),
        current_version,
        notes: manifest.notes,
    }))
}

/// 本地有效安装包的版本（高于当前运行版本且通过 sha256 校验），没有时返回 None
#[tauri::command]
pub async fn update_ready<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    if BUSY.load(Ordering::Acquire) {
        return Ok(None);
    }
    let dir = updates_dir()?;
    let current = app.package_info().version.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_saved_path(&dir, &current).map(|(meta, _)| meta.version)
    })
    .await
    .map_err(|err| format!("校验更新包异常结束：{err}"))
}

/// 流式下载 version 对应的更新包并保存（覆盖旧包），下载进度经 on_progress 传给前端
#[tauri::command]
pub async fn update_download<R: Runtime>(
    app: AppHandle<R>,
    version: String,
    on_progress: Channel<Progress>,
) -> Result<(), String> {
    let _busy = acquire()?;
    let current = app.package_info().version.clone();
    let dir = updates_dir()?;

    // 若本地已经有同一版本且校验通过的安装包，直接复用，瞬间完成
    let target_ver = parse_version(&version).ok_or("目标版本号格式无效")?;
    let dir_check = dir.clone();
    let current_check = current.clone();
    let target_check = target_ver.clone();
    if let Ok(Some((meta, path))) = tauri::async_runtime::spawn_blocking(move || {
        read_saved_path(&dir_check, &current_check)
    })
    .await
    {
        if parse_version(&meta.version) == Some(target_check) {
            let size = fs::metadata(&path).map(|m| m.len()).ok();
            let _ = on_progress.send(Progress {
                downloaded: size.unwrap_or(1),
                total: size,
            });
            return Ok(());
        }
    }

    let manifest = fetch_latest_manifest(&app, Some(&target_ver)).await?;
    let remote_ver = parse_version(&manifest.version).ok_or("远端版本号格式无效")?;
    if remote_ver != target_ver {
        return Err("更新包信息尚未同步到最新版本，请稍后重试".into());
    }

    let (candidate_urls, expected_sha256) = resolve_platform_download(&manifest);
    if candidate_urls.is_empty() {
        return Err("更新包信息中没有适用于当前系统的安装包".into());
    }

    let route = app.state::<Proxy>().route();
    let client = http::build_client(&route, Duration::from_secs(12))?;

    if dir.exists() {
        let _ = fs::remove_dir_all(&dir);
    }
    fs::create_dir_all(&dir).map_err(save_error)?;
    let part_path = dir.join(format!("{PACKAGE_FILE}.part"));
    let final_path = dir.join(PACKAGE_FILE);

    let mut last_err = String::new();
    let mut downloaded_sha256: Option<String> = None;

    // 第一阶段：对前 4 个候选镜像发起并发连接竞速，谁最先返回 200 OK 且具备有效包体就优先使用谁
    let mut ordered_candidates = candidate_urls.clone();
    let mut initial_stream: Option<(String, reqwest::Response)> = None;
    let race_count = ordered_candidates.len().min(4);
    if race_count > 1 {
        let mut race_set = JoinSet::new();
        for url in ordered_candidates.iter().take(race_count).cloned() {
            let client = client.clone();
            race_set.spawn(async move {
                let res = client
                    .get(&url)
                    .timeout(Duration::from_secs(600))
                    .send()
                    .await;
                (url, res)
            });
        }
        while let Some(joined) = race_set.join_next().await {
            if let Ok((url, Ok(res))) = joined {
                if res.status().is_success() && res.content_length().unwrap_or(1) > 0 {
                    initial_stream = Some((url.clone(), res));
                    // 将胜出的镜像移到首位，其余候选保持在后方作为断流兜底
                    ordered_candidates.retain(|u| u != &url);
                    ordered_candidates.insert(0, url);
                    race_set.abort_all();
                    break;
                }
            }
        }
    }

    for (idx, url) in ordered_candidates.iter().enumerate() {
        let _ = fs::remove_file(&part_path);
        let res = if idx == 0 {
            if let Some((_, pre_res)) = initial_stream.take() {
                pre_res
            } else {
                match client
                    .get(url)
                    .timeout(Duration::from_secs(600))
                    .send()
                    .await
                {
                    Ok(res) if res.status().is_success() => res,
                    Ok(res) => {
                        log::warn!("下载更新包状态码异常 ({url})：{}", res.status());
                        last_err = format!("下载源暂不可用（HTTP {}）", res.status().as_u16());
                        continue;
                    }
                    Err(err) => {
                        log::warn!("连接更新包下载源失败 ({url})：{err}");
                        last_err = if err.is_timeout() {
                            "下载更新包超时，请重试".into()
                        } else {
                            "网络连接失败，请检查网络后重试".into()
                        };
                        continue;
                    }
                }
            }
        } else {
            match client
                .get(url)
                .timeout(Duration::from_secs(600))
                .send()
                .await
            {
                Ok(res) if res.status().is_success() => res,
                Ok(res) => {
                    log::warn!("下载更新包状态码异常 ({url})：{}", res.status());
                    last_err = format!("下载源暂不可用（HTTP {}）", res.status().as_u16());
                    continue;
                }
                Err(err) => {
                    log::warn!("连接更新包下载源失败 ({url})：{err}");
                    last_err = if err.is_timeout() {
                        "下载更新包超时，请重试".into()
                    } else {
                        "网络连接失败，请检查网络后重试".into()
                    };
                    continue;
                }
            }
        };

        let total = res.content_length();
        let raw_file = fs::File::create(&part_path).map_err(save_error)?;
        let mut writer = BufWriter::with_capacity(256 * 1024, raw_file);
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut last_tick = Instant::now();
        let mut stream_res = res;
        let mut chunk_failed = false;

        loop {
            match tokio::time::timeout(Duration::from_secs(15), stream_res.chunk()).await {
                Ok(Ok(Some(chunk))) => {
                    if let Err(err) = writer.write_all(&chunk) {
                        return Err(save_error(err));
                    }
                    hasher.update(&chunk);
                    downloaded += chunk.len() as u64;
                    if last_tick.elapsed() >= Duration::from_millis(80)
                        || total == Some(downloaded)
                    {
                        last_tick = Instant::now();
                        let _ = on_progress.send(Progress { downloaded, total });
                    }
                }
                Ok(Ok(None)) => break,
                Ok(Err(err)) => {
                    log::warn!("读取更新包数据流中断 ({url})：{err}");
                    last_err = if err.is_timeout() {
                        "下载更新包超时，请重试".into()
                    } else {
                        "下载连接中断，正在尝试备用线路".into()
                    };
                    chunk_failed = true;
                    break;
                }
                Err(_) => {
                    log::warn!("读取更新包数据流单分片超过 15s 无响应 ({url})，切换备用镜像");
                    last_err = "当前下载线路响应缓慢，正在切换备用镜像".into();
                    chunk_failed = true;
                    break;
                }
            }
        }

        if chunk_failed || downloaded == 0 {
            continue;
        }
        if let Err(err) = writer.flush() {
            return Err(save_error(err));
        }
        let file = writer.into_inner().map_err(|e| save_error(e.into_error()))?;
        if let Err(err) = file.sync_all() {
            return Err(save_error(err));
        }
        drop(file);

        let actual_sha256 = format!("{:x}", hasher.finalize());
        if let Some(expected) = &expected_sha256 {
            if !actual_sha256.eq_ignore_ascii_case(expected) {
                log::warn!(
                    "更新包 SHA-256 不匹配 ({url})：expected={expected}, actual={actual_sha256}"
                );
                let _ = fs::remove_file(&part_path);
                last_err = "更新包完整性校验失败，请稍后重试".into();
                continue;
            }
        }

        downloaded_sha256 = Some(actual_sha256);
        break;
    }

    let Some(sha256) = downloaded_sha256 else {
        let _ = fs::remove_file(&part_path);
        return Err(if last_err.is_empty() {
            "下载更新包失败，请稍后重试".into()
        } else {
            last_err
        });
    };

    fs::rename(&part_path, &final_path).map_err(save_error)?;
    let meta = Meta {
        version: remote_ver.to_string(),
        sha256,
    };
    let meta_bytes =
        serde_json::to_vec(&meta).map_err(|err| format!("序列化更新元数据失败：{err}"))?;
    fs::write(dir.join(META_FILE), meta_bytes).map_err(save_error)?;
    Ok(())
}

/// 校验本地安装包后触发应用内安装：
/// - Android：返回校验通过的本地 APK 路径（供前端通过 `window.__SILUNA_ANDROID__.installApk` 调起系统内嵌安装器）
/// - Windows：将安装程序复制到临时目录并以 `/P /UPDATE /R` 启动被动覆盖安装，自动重启应用
/// - macOS：直接打开本地 `.dmg` 安装包
#[tauri::command]
pub async fn update_install<R: Runtime>(app: AppHandle<R>) -> Result<Option<String>, String> {
    let _busy = acquire()?;
    let dir = updates_dir()?;
    let current = app.package_info().version.clone();
    let (meta, pkg_path) =
        tauri::async_runtime::spawn_blocking(move || read_saved_path(&dir, &current))
            .await
            .map_err(|err| format!("校验更新包异常结束：{err}"))?
            .ok_or("本地安装包已失效，请重新下载")?;

    #[cfg(target_os = "android")]
    {
        let _ = (app, meta);
        return Ok(Some(pkg_path.display().to_string()));
    }

    #[cfg(target_os = "windows")]
    {
        let app_name = &app.package_info().name;
        let temp_dir = std::env::temp_dir().join(format!("{app_name}-{}-updater-siluna", meta.version));
        fs::create_dir_all(&temp_dir).map_err(install_io_error)?;
        let temp_installer = temp_dir.join(PACKAGE_FILE);
        fs::copy(&pkg_path, &temp_installer).map_err(install_io_error)?;

        app.state::<files::Writes>().clear();
        std::process::Command::new(&temp_installer)
            .args(["/P", "/UPDATE", "/R"])
            .spawn()
            .map_err(install_io_error)?;
        app.exit(0);
        return Ok(None);
    }

    #[cfg(target_os = "macos")]
    {
        let _ = meta;
        app.state::<files::Writes>().clear();
        std::process::Command::new("open")
            .arg(&pkg_path)
            .spawn()
            .map_err(install_io_error)?;
        return Ok(None);
    }

    #[cfg(not(any(target_os = "android", target_os = "windows", target_os = "macos")))]
    {
        let _ = (app, meta);
        Ok(Some(pkg_path.display().to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_errors_explain_fixable_causes() {
        assert_eq!(
            save_error(ErrorKind::StorageFull.into()),
            "磁盘空间不足，无法保存更新包"
        );
        assert_eq!(
            save_error(ErrorKind::PermissionDenied.into()),
            "没有写入权限，无法保存更新包"
        );
        assert!(save_error(io::Error::other("x")).starts_with("保存更新包失败："));
    }

    #[cfg(windows)]
    #[test]
    fn save_and_install_errors_detect_locked_files() {
        assert_eq!(
            save_error(io::Error::from_raw_os_error(32)),
            "更新包文件被占用，请稍后重试"
        );
        assert_eq!(
            save_error(io::Error::from_raw_os_error(33)),
            "更新包文件被占用，请稍后重试"
        );
        assert_eq!(
            install_io_error(io::Error::from_raw_os_error(32)),
            "安装程序文件被占用，请稍后重试"
        );
        assert_eq!(
            install_io_error(io::Error::from_raw_os_error(5)),
            "没有权限写入或启动安装程序，可能被安全软件拦截"
        );
        assert_eq!(
            install_io_error(io::Error::from_raw_os_error(2)),
            "找不到安装程序，可能被安全软件删除，请重新下载"
        );
    }

    #[test]
    fn install_errors_explain_fixable_causes() {
        assert_eq!(
            install_io_error(ErrorKind::StorageFull.into()),
            "磁盘空间不足，无法写入安装程序"
        );
    }

    #[test]
    fn resolve_platform_download_includes_multi_source_fallbacks() {
        let static_url = "https://siluna.meiyoutou.top/releases/unavailable-installer";
        let manifest = RemoteManifest {
            version: "1.9.0".into(),
            notes: Some("后台更新测试".into()),
            platforms: HashMap::from([(
                current_platform_keys()[0].into(),
                RemotePlatform {
                    url: static_url.into(),
                    ..Default::default()
                },
            )]),
        };
        let (urls, sha) = resolve_platform_download(&manifest);
        assert!(sha.is_none());
        assert!(!urls.iter().any(|url| url == static_url));
        let (direct_url, mirrors) = urls.split_last().expect("missing release download");
        assert!(direct_url.starts_with(
            "https://github.com/meiyoutou/siluna-workbench/releases/download/v1.9.0/"
        ));
        assert_eq!(mirrors.len(), 3);
        assert_eq!(
            mirrors[0].strip_prefix("https://ghfast.top/"),
            Some(direct_url.as_str())
        );
    }
}

