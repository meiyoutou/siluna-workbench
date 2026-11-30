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
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::Manager;
use tauri::{AppHandle, Runtime};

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

/// 默认多源更新清单地址（按优先级排列，同时比较可达源的最高版本）
const DEFAULT_MANIFEST_URLS: &[&str] = &[
    "https://siluna.meiyoutou.top/latest.json",
    "https://ghfast.top/https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json",
    "https://github.com/meiyoutou/siluna-workbench/releases/latest/download/latest.json",
];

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

/// 解析当前平台可用的安装包下载地址列表（按国内自有服务器 → 国内镜像 → GitHub Release 顺序）及可选 sha256
fn resolve_platform_download(manifest: &RemoteManifest) -> (Vec<String>, Option<String>) {
    let mut urls = Vec::new();
    let mut expected_sha256 = None;

    for key in current_platform_keys() {
        if let Some(plat) = manifest.platforms.get(*key) {
            if !plat.url.trim().is_empty() {
                urls.push(plat.url.trim().to_string());
            }
            for fallback in &plat.fallback_urls {
                let trimmed = fallback.trim();
                if !trimmed.is_empty() && !urls.iter().any(|u| u == trimmed) {
                    urls.push(trimmed.to_string());
                }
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
    let default_urls = [
        format!("https://siluna.meiyoutou.top/releases/{asset}"),
        format!(
            "https://ghfast.top/https://github.com/meiyoutou/siluna-workbench/releases/download/v{clean_ver}/{asset}"
        ),
        format!(
            "https://github.com/meiyoutou/siluna-workbench/releases/download/v{clean_ver}/{asset}"
        ),
    ];
    for candidate in default_urls {
        if !urls.iter().any(|u| u == &candidate) {
            urls.push(candidate);
        }
    }

    (urls, expected_sha256)
}

/// 从多源端点拉取更新清单，取可达源中版本号最高的一份
async fn fetch_latest_manifest<R: Runtime>(app: &AppHandle<R>) -> Result<RemoteManifest, String> {
    let route = app.state::<Proxy>().route();
    let client = http::build_client(&route, Duration::from_secs(10))?;
    let endpoints = manifest_endpoints();

    let mut best: Option<(Version, RemoteManifest)> = None;
    let mut last_err = String::new();

    for url in endpoints {
        let req = client
            .get(&url)
            .timeout(Duration::from_secs(15))
            .header("Cache-Control", "no-cache");
        match req.send().await {
            Ok(res) if res.status().is_success() => match res.json::<RemoteManifest>().await {
                Ok(manifest) => {
                    if let Some(ver) = parse_version(&manifest.version) {
                        let replace = best
                            .as_ref()
                            .is_none_or(|(best_ver, _)| ver > *best_ver);
                        if replace {
                            best = Some((ver, manifest));
                        }
                    } else {
                        last_err = "更新清单中的版本号格式无效".into();
                    }
                }
                Err(err) => {
                    log::warn!("解析更新清单失败 ({url})：{err}");
                    last_err = "更新包信息格式无效".into();
                }
            },
            Ok(res) => {
                log::warn!("拉取更新清单状态码异常 ({url})：{}", res.status());
                last_err = format!("更新源暂时不可用（HTTP {}）", res.status().as_u16());
            }
            Err(err) => {
                log::warn!("连接更新源失败 ({url})：{err}");
                last_err = "网络连接失败，请检查网络设置后重试".into();
            }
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
    let manifest = fetch_latest_manifest(&app).await?;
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

    let manifest = fetch_latest_manifest(&app).await?;
    let remote_ver = parse_version(&manifest.version).ok_or("远端版本号格式无效")?;
    if remote_ver != target_ver {
        return Err("更新包信息尚未同步到最新版本，请稍后重试".into());
    }

    let (candidate_urls, expected_sha256) = resolve_platform_download(&manifest);
    if candidate_urls.is_empty() {
        return Err("更新包信息中没有适用于当前系统的安装包".into());
    }

    let route = app.state::<Proxy>().route();
    let client = http::build_client(&route, Duration::from_secs(20))?;

    if dir.exists() {
        let _ = fs::remove_dir_all(&dir);
    }
    fs::create_dir_all(&dir).map_err(save_error)?;
    let part_path = dir.join(format!("{PACKAGE_FILE}.part"));
    let final_path = dir.join(PACKAGE_FILE);

    let mut last_err = String::new();
    let mut downloaded_sha256: Option<String> = None;

    for url in &candidate_urls {
        let _ = fs::remove_file(&part_path);
        let res = match client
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
        };

        let total = res.content_length();
        let mut file = fs::File::create(&part_path).map_err(save_error)?;
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut last_tick = Instant::now();
        let mut stream_res = res;
        let mut chunk_failed = false;

        loop {
            match stream_res.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(err) = file.write_all(&chunk) {
                        return Err(save_error(err));
                    }
                    hasher.update(&chunk);
                    downloaded += chunk.len() as u64;
                    if last_tick.elapsed() >= Duration::from_millis(100)
                        || total == Some(downloaded)
                    {
                        last_tick = Instant::now();
                        let _ = on_progress.send(Progress { downloaded, total });
                    }
                }
                Ok(None) => break,
                Err(err) => {
                    log::warn!("读取更新包数据流中断 ({url})：{err}");
                    last_err = if err.is_timeout() {
                        "下载更新包超时，请重试".into()
                    } else {
                        "下载连接中断，正在尝试备用线路".into()
                    };
                    chunk_failed = true;
                    break;
                }
            }
        }

        if chunk_failed || downloaded == 0 {
            continue;
        }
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
        let manifest = RemoteManifest {
            version: "1.9.0".into(),
            notes: Some("后台更新测试".into()),
            platforms: HashMap::new(),
        };
        let (urls, sha) = resolve_platform_download(&manifest);
        assert!(sha.is_none());
        assert!(urls.len() >= 3);
        assert!(urls[0].starts_with("https://siluna.meiyoutou.top/releases/"));
        assert!(urls[1].starts_with("https://ghfast.top/https://github.com/meiyoutou/siluna-workbench/releases/download/v1.9.0/"));
        assert!(urls[2].starts_with("https://github.com/meiyoutou/siluna-workbench/releases/download/v1.9.0/"));
    }
}

