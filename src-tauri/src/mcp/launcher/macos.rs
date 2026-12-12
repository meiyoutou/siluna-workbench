use super::{serve_pipe, AppHandle, Duration, MAX_REQUEST_BYTES};
use serde_json::Value;
use std::ffi::{c_void, CStr, OsStr};
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, ErrorKind};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::Child;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{UnixListener, UnixStream};

const APP_EXE: &str = "gpt-image-playground";
pub(super) const LAUNCHER_EXE: &str = "gpt-image-playground-cli";
const PROC_PIDPATHINFO_MAXSIZE: usize = 4096;

pub(super) fn app_executable(launcher: &Path) -> Option<PathBuf> {
    let macos = launcher.parent()?;
    let contents = macos.parent()?;
    if launcher.file_name()? != LAUNCHER_EXE
        || macos.file_name()? != "MacOS"
        || contents.file_name()? != "Contents"
        || contents.parent()?.extension()? != "app"
        || !contents.join("Info.plist").is_file()
    {
        return None;
    }
    let app = macos.join(APP_EXE);
    app.is_file().then_some(app)
}

fn uid() -> u32 {
    unsafe extern "C" {
        fn geteuid() -> u32;
    }
    // SAFETY: geteuid has no arguments or side effects.
    unsafe { geteuid() }
}

fn private_dir() -> PathBuf {
    PathBuf::from(format!("/tmp/siluna-mcp-{}", uid()))
}

fn verify_dir(dir: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(dir)?;
    if !meta.is_dir() || meta.uid() != uid() || meta.mode() & 0o077 != 0 {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "本机 MCP 目录不属于当前用户或权限不安全",
        ));
    }
    Ok(())
}

fn verify_peer(stream: &UnixStream) -> io::Result<i32> {
    let cred = stream.peer_cred()?;
    if cred.uid() != uid() {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "本机 MCP 连接不属于当前用户",
        ));
    }
    cred.pid()
        .filter(|&pid| pid > 0)
        .ok_or_else(|| io::Error::new(ErrorKind::PermissionDenied, "无法验证本机 MCP 进程"))
}

fn verify_app_peer(stream: &UnixStream, app: &Path) -> io::Result<()> {
    #[link(name = "proc")]
    unsafe extern "C" {
        fn proc_pidpath(pid: i32, buffer: *mut c_void, size: u32) -> i32;
    }

    let pid = verify_peer(stream)?;
    let mut path = [0u8; PROC_PIDPATHINFO_MAXSIZE];
    // SAFETY: the buffer is writable for the supplied size.
    if unsafe { proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) } <= 0 {
        return Err(io::Error::last_os_error());
    }
    let path = CStr::from_bytes_until_nul(&path)
        .map_err(|_| io::Error::new(ErrorKind::InvalidData, "无效的月帛进程路径"))?;
    let actual = Path::new(OsStr::from_bytes(path.to_bytes())).canonicalize()?;
    if actual != app.canonicalize()? {
        return Err(io::Error::new(
            ErrorKind::PermissionDenied,
            "本机 MCP 连接并非来自此安装位置的月帛",
        ));
    }
    Ok(())
}

pub(super) async fn connect(app: &Path) -> io::Result<UnixStream> {
    let dir = private_dir();
    verify_dir(&dir)?;
    let stream = UnixStream::connect(dir.join("workbench.sock"))
        .await
        .map_err(|error| {
            if error.kind() == ErrorKind::ConnectionRefused {
                io::Error::new(ErrorKind::NotFound, "月帛尚未运行")
            } else {
                error
            }
        })?;
    // A process under the same UID must not impersonate the app and receive the token.
    verify_app_peer(&stream, app)
        .map_err(|error| io::Error::new(ErrorKind::PermissionDenied, error))?;
    Ok(stream)
}

fn listen(dir: &Path) -> io::Result<(UnixListener, File)> {
    match DirBuilder::new().mode(0o700).create(dir) {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    verify_dir(dir)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .open(dir.join("listener.lock"))?;
    lock.try_lock().map_err(io::Error::from)?;

    let socket = dir.join("workbench.sock");
    match fs::symlink_metadata(&socket) {
        Ok(meta) if meta.file_type().is_socket() && meta.uid() == uid() => {
            fs::remove_file(&socket)?;
        }
        Ok(_) => {
            return Err(io::Error::new(
                ErrorKind::PermissionDenied,
                "本机 MCP 套接字路径已被其他文件占用",
            ));
        }
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok((UnixListener::bind(socket)?, lock))
}

async fn serve(app: AppHandle, mut stream: UnixStream) -> io::Result<()> {
    let mut line = Vec::new();
    let mut reader = BufReader::new(&mut stream).take(MAX_REQUEST_BYTES as u64 + 1);
    tokio::time::timeout(Duration::from_secs(5), reader.read_until(b'\n', &mut line)).await??;
    if line.len() > MAX_REQUEST_BYTES || !line.ends_with(b"\n") {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "无效的 MCP 请求长度",
        ));
    }
    let request: Value = serde_json::from_slice(&line)?;
    let result = serve_pipe(&app, request.get("mcp").cloned().unwrap_or(Value::Null)).await;
    let mut bytes = serde_json::to_vec(&result)?;
    bytes.push(b'\n');
    tokio::time::timeout(Duration::from_secs(10), stream.write_all(&bytes)).await??;
    Ok(())
}

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let (listener, _lock) = match listen(&private_dir()) {
            Ok(listener) => listener,
            Err(error) => {
                log::warn!("无法启动 macOS 本机 MCP：{error}");
                return;
            }
        };
        loop {
            match listener.accept().await {
                Ok((stream, _)) if verify_peer(&stream).is_ok() => {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        if let Err(error) = serve(app, stream).await {
                            log::debug!("本机 MCP 连接已关闭：{}", error.kind());
                        }
                    });
                }
                Ok(_) => log::warn!("拒绝非当前用户的本机 MCP 连接"),
                Err(error) => {
                    log::warn!("macOS 本机 MCP 无法接受连接：{error}");
                    return;
                }
            }
        }
    });
}

pub(super) fn reap_child(mut child: Child) {
    std::thread::spawn(move || {
        if let Err(error) = child.wait() {
            eprintln!("无法等待月帛进程退出：{error}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_launcher_requires_the_packaged_app_layout() {
        let temp = tempfile::tempdir().unwrap();
        let contents = temp.path().join("Siluna.app").join("Contents");
        let macos = contents.join("MacOS");
        fs::create_dir_all(&macos).unwrap();
        let app = macos.join(APP_EXE);
        fs::write(&app, b"").unwrap();
        let launcher = macos.join(LAUNCHER_EXE);
        assert!(app_executable(&launcher).is_none());
        fs::write(contents.join("Info.plist"), b"").unwrap();
        assert_eq!(app_executable(&launcher), Some(app.clone()));
        assert!(app_executable(&app).is_none());
    }

    #[tokio::test]
    async fn listener_reuses_an_inactive_socket_but_does_not_replace_a_live_one() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("ipc");
        let (listener, lock) = listen(&dir).unwrap();
        assert!(listen(&dir).is_err());
        let client = UnixStream::connect(dir.join("workbench.sock"))
            .await
            .unwrap();
        let (server, _) = listener.accept().await.unwrap();
        assert!(verify_peer(&client).is_ok() && verify_peer(&server).is_ok());
        assert!(verify_app_peer(&client, &std::env::current_exe().unwrap()).is_ok());
        assert_eq!(
            verify_app_peer(&client, Path::new("/bin/sh"))
                .unwrap_err()
                .kind(),
            ErrorKind::PermissionDenied
        );
        drop(listener);
        drop(lock);
        assert!(listen(&dir).is_ok());
    }
}
