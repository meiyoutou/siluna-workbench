use super::*;
#[cfg(windows)]
use crate::cli::pipe;
use serde::Deserialize;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use tauri::Manager;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(crate) use macos::start as start_macos_ipc;

#[cfg(windows)]
const APP_EXE: &str = "gpt-image-playground.exe";
const TOKEN_ENV: &str = "SILUNA_MCP_TOKEN";
const LAUNCH_TOOL: &str = "app.launch";
const START_TIMEOUT: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(90);
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_REQUEST_BYTES: usize = 512 * 1024;

pub(super) fn installed_launcher() -> Option<PathBuf> {
    let app = std::env::current_exe().ok()?;
    #[cfg(windows)]
    let launcher = app.parent()?.join("bin").join(APP_EXE);
    #[cfg(target_os = "macos")]
    let launcher = app.parent()?.join(macos::LAUNCHER_EXE);
    (launcher.is_file() && app_executable(&launcher).is_some()).then_some(launcher)
}

#[cfg(windows)]
fn app_executable(launcher: &Path) -> Option<PathBuf> {
    let bin = launcher.parent()?;
    if bin.file_name()? != "bin" || launcher.file_name()? != APP_EXE {
        return None;
    }
    let app = bin.parent()?.join(APP_EXE);
    app.is_file().then_some(app)
}

#[cfg(target_os = "macos")]
use macos::app_executable;

#[cfg(windows)]
async fn connect(app: &Path) -> io::Result<impl AsyncRead + AsyncWrite + Unpin> {
    pipe::open_verified(app).await
}

#[cfg(target_os = "macos")]
async fn connect(app: &Path) -> io::Result<impl AsyncRead + AsyncWrite + Unpin> {
    macos::connect(app).await
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Reply {
    Ready,
    Starting,
    Rejected { message: String },
    Tool { result: CallToolResult },
}

impl Reply {
    fn rejected(message: &str) -> Self {
        Self::Rejected {
            message: message.to_owned(),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
enum Action {
    Probe,
    Call { tool: CallToolRequestParams },
}

#[derive(Deserialize, Serialize)]
struct PipeRequest {
    token: String,
    #[serde(flatten)]
    action: Action,
}

fn verify_grant(config: &McpConfig, expected: &str, token: &str) -> Result<(), &'static str> {
    if !config.enabled || !config.local_launch_enabled {
        return Err("请先在月帛的 AI 工具集成中开启「允许本机 MCP 启动月帛」");
    }
    if expected.is_empty() || !token_matches(expected, token) {
        return Err("MCP 令牌无效，请在月帛中重新复制启动配置");
    }
    Ok(())
}

async fn dispatch_pipe(app: &AppHandle, request: PipeRequest) -> Reply {
    let state = app.state::<McpRuntimeState>();
    let grant = verify_grant(
        &state.config.lock().unwrap(),
        &state.shared.token.lock().unwrap(),
        &request.token,
    );
    if let Err(message) = grant {
        return Reply::rejected(message);
    }
    if !state.shared.frontend_ready.load(Ordering::Acquire) {
        return Reply::Starting;
    }
    let Action::Call { tool } = request.action else {
        return Reply::Ready;
    };
    if !state.shared.take_rate_slot() {
        return Reply::rejected("MCP 调用过于频繁，请稍后重试");
    }
    if tool.name == LAUNCH_TOOL {
        return Reply::rejected("app.launch 只能由启动器处理");
    }
    let Some(storage) = state.storage.clone() else {
        return Reply::rejected("月帛存储未就绪");
    };
    let server = McpServer {
        storage,
        shared: state.shared.clone(),
    };
    match server.dispatch(tool).await {
        Ok(CallToolResponse::Complete(result)) => Reply::Tool { result },
        _ => Reply::rejected("月帛未返回完整结果；如果是写入操作，请先检查结果再重试"),
    }
}

pub(crate) async fn serve_pipe(app: &AppHandle, request: Value) -> Value {
    let reply = match serde_json::from_value(request) {
        Ok(request) => dispatch_pipe(app, request).await,
        Err(_) => Reply::rejected("无效的本机 MCP 请求"),
    };
    serde_json::to_value(reply).unwrap_or_else(|_| {
        json!({
            "status": "rejected", "message": "无法编码 MCP 结果；请勿直接重复提交"
        })
    })
}

async fn exchange(
    conn: impl AsyncRead + AsyncWrite + Unpin,
    token: &str,
    action: Action,
) -> Result<Reply, String> {
    let (read, mut write) = tokio::io::split(conn);
    let mut request = serde_json::to_vec(&json!({
        "mcp": PipeRequest { token: token.to_owned(), action }
    }))
    .map_err(|_| "无法编码 MCP 请求")?;
    if request.len() >= MAX_REQUEST_BYTES {
        return Err("MCP 请求超过 512 KiB，请改用图片 ID 或缩短文本".into());
    }
    request.push(b'\n');
    write
        .write_all(&request)
        .await
        .map_err(|_| "无法发送 MCP 请求")?;
    let mut response = Vec::new();
    BufReader::new(read)
        .read_until(b'\n', &mut response)
        .await
        .map_err(|_| "无法读取月帛的 MCP 回执")?;
    serde_json::from_slice(&response)
        .map_err(|_| "未收到有效回执，请先检查月帛中的结果，不要直接重试".into())
}

fn launch(app: &Path, token: &str) -> Result<(), String> {
    let root =
        crate::data_dir::current_for_read_from_app(app).map_err(|_| "无法定位月帛数据目录")?;
    let storage = Storage::open_read_only(&root)
        .map_err(|_| "请先手动打开月帛并在设置中启用本机 MCP 启动")?;
    let expected = read_token(&storage).map_err(|_| "无法读取本机 MCP 授权")?;
    verify_grant(&read_config(&storage), &expected, token)?;
    let mut command = Command::new(app);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;
        // Closing the MCP client must not terminate the GUI with the launcher's process group.
        command.process_group(0);
    }
    let child = command
        .current_dir(app.parent().ok_or("无效的月帛安装位置")?)
        .env_remove(TOKEN_ENV)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("无法启动月帛：{err}"))?;
    #[cfg(target_os = "macos")]
    macos::reap_child(child);
    #[cfg(windows)]
    drop(child);
    Ok(())
}

struct Launcher {
    app: Option<PathBuf>,
    token: String,
    starting: AsyncMutex<()>,
}

impl Launcher {
    async fn ensure_ready(&self, app: &Path) -> Result<(), String> {
        // One launch attempt per connection group; concurrent tool requests wait for the same GUI.
        let _start = self.starting.lock().await;
        let mut launched = false;
        let mut saw_app = false;
        loop {
            match connect(app).await {
                Ok(conn) => {
                    saw_app = true;
                    match tokio::time::timeout(
                        PROBE_TIMEOUT,
                        exchange(conn, &self.token, Action::Probe),
                    )
                    .await
                    {
                        Ok(Ok(Reply::Ready)) => return Ok(()),
                        Ok(Ok(Reply::Starting)) => {}
                        Ok(Ok(Reply::Rejected { message })) => return Err(message),
                        _ => {
                            return Err(
                                "月帛未响应本机 MCP 就绪检查；请确认已更新到支持启动器的版本"
                                    .into(),
                            )
                        }
                    }
                }
                Err(err) if err.kind() == ErrorKind::NotFound => {
                    if !launched && !saw_app {
                        launch(app, &self.token)?;
                        launched = true;
                    }
                }
                Err(err) => return Err(format!("无法连接月帛本机 MCP：{err}")),
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    async fn call(&self, request: CallToolRequestParams) -> Result<CallToolResponse, String> {
        if self.token.is_empty() {
            return Err("未配置 MCP 令牌，请在月帛中复制本机启动配置".into());
        }
        if request.name == LAUNCH_TOOL {
            if request
                .arguments
                .as_ref()
                .is_some_and(|args| !args.is_empty())
            {
                return Err("app.launch 不接受参数".into());
            }
        } else if !tools().iter().any(|tool| tool.name == request.name) {
            return Err("未知工具".into());
        }
        let app = self
            .app
            .as_deref()
            .ok_or("请使用月帛安装包随附的本机启动器")?;
        tokio::time::timeout(START_TIMEOUT, self.ensure_ready(app))
            .await
            .map_err(|_| "等待月帛就绪超时，未提交工具请求；请检查应用窗口")??;
        if request.name == LAUNCH_TOOL {
            return Ok(text_result(json!({"ready": true})));
        }
        let conn = connect(app)
            .await
            .map_err(|err| format!("连接已断开，未提交工具调用：{err}"))?;
        let action = Action::Call { tool: request };
        match tokio::time::timeout(CALL_TIMEOUT, exchange(conn, &self.token, action)).await {
            Ok(Ok(Reply::Tool { result })) => Ok(result.into()),
            Ok(Ok(Reply::Starting)) => Err("月帛正在重新加载，未提交工具调用".into()),
            Ok(Ok(Reply::Rejected { message })) | Ok(Err(message)) => Err(message),
            _ => Err("未收到工具回执；如果是写入操作，请先检查月帛中的结果，不要直接重试".into()),
        }
    }
}

impl ServerHandler for Launcher {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("siluna-workbench", env!("CARGO_PKG_VERSION")))
            .with_instructions("桌面本机 MCP。首次调用按需启动月帛并等待就绪；写入另需开启权限。生图未完成时，用同一编号调用 task.get（includeImages: true）。")
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        let mut list = tools();
        list.insert(
            0,
            Tool::new(
                LAUNCH_TOOL,
                "启动本机月帛并等待就绪，已运行则复用",
                schema(json!({"type":"object", "properties":{}, "additionalProperties":false})),
            ),
        );
        Ok(ListToolsResult::with_all_items(list))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        Ok(self
            .call(request)
            .await
            .unwrap_or_else(|err| error_result(&err)))
    }
}

pub(crate) fn run() -> ExitCode {
    let server = Launcher {
        app: std::env::current_exe()
            .ok()
            .as_deref()
            .and_then(app_executable),
        token: std::env::var(TOKEN_ENV).unwrap_or_default(),
        starting: AsyncMutex::new(()),
    };
    tauri::async_runtime::block_on(async {
        match server.serve(stdio()).await {
            Ok(service) => {
                let _ = service.waiting().await;
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("本机 MCP 启动器初始化失败：{err}");
                ExitCode::FAILURE
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_grant_requires_opt_in_and_a_nonempty_matching_token() {
        let mut config = McpConfig {
            enabled: true,
            ..Default::default()
        };
        assert!(verify_grant(&config, "test-token", "test-token").is_err());
        config.local_launch_enabled = true;
        assert!(verify_grant(&config, "", "").is_err());
        assert!(verify_grant(&config, "test-token", "old-token").is_err());
        assert!(verify_grant(&config, "test-token", "test-token").is_ok());
        config.enabled = false;
        assert!(verify_grant(&config, "test-token", "test-token").is_err());
    }

    #[test]
    #[cfg(windows)]
    fn launcher_accepts_only_the_packaged_sibling_layout() {
        let root = tempfile::tempdir().unwrap();
        let bin = root.path().join("bin");
        std::fs::create_dir(&bin).unwrap();
        let launcher = bin.join(APP_EXE);
        assert!(app_executable(&launcher).is_none());
        let app = root.path().join(APP_EXE);
        std::fs::write(&app, b"").unwrap();
        assert_eq!(app_executable(&launcher), Some(app.clone()));
        assert!(app_executable(&app).is_none());
        assert!(app_executable(&bin.join("other.exe")).is_none());
    }

    #[test]
    fn pipe_dispatch_accepts_a_typed_request_not_a_legacy_cli_tool() {
        let request: PipeRequest = serde_json::from_value(json!({
            "token": "test-token",
            "action": "call",
            "tool": { "name": "canvas.create", "arguments": { "projectId": "project-1" } }
        }))
        .unwrap();
        let Action::Call { tool } = request.action else {
            panic!("missing tool call")
        };
        assert_eq!(tool.name, "canvas.create");
        assert_eq!(tool.arguments.unwrap()["projectId"], "project-1");
        assert!(serde_json::from_value::<PipeRequest>(json!({
            "tool": "settings.set", "arguments": {}
        }))
        .is_err());
    }

    #[test]
    fn image_content_survives_the_pipe_round_trip() {
        let reply = Reply::Tool {
            result: CallToolResult::success(vec![ContentBlock::image("YWJj", "image/png")]),
        };
        let wire = serde_json::to_value(reply).unwrap();
        assert_eq!(wire["result"]["content"][0]["type"], "image");
        let Reply::Tool { result } = serde_json::from_value(wire).unwrap() else {
            panic!("missing tool result")
        };
        let value = serde_json::to_value(result).unwrap();
        assert_eq!(value["content"][0]["mimeType"], "image/png");
        assert_eq!(value["content"][0]["data"], "YWJj");
    }
}
