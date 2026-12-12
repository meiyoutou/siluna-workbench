//! 本机 MCP：HTTP、桌面本地启动器，以及独立只读 stdio。
#[cfg(any(windows, target_os = "macos"))]
pub(crate) mod launcher;

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use rmcp::handler::server::ServerHandler;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    JsonObject, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::transport::stdio;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::tower::{
    StreamableHttpServerConfig, StreamableHttpService,
};
use rmcp::{ErrorData as McpError, RoleServer, ServiceExt};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

use crate::storage::{FileMeta, Storage, StorageState, CONVERSATIONS, SAVED_WORKFLOWS, TASKS};

pub const DEFAULT_PORT: u16 = 7331;
const MAX_REQUESTS_PER_MINUTE: usize = 60;
const WRITE_TIMEOUT: Duration = Duration::from_secs(60);
const DEFAULT_GENERATION_WAIT_SECONDS: u64 = 20;
const MAX_TASK_WAIT_SECONDS: u64 = 25;
const CONFIG_KEY: &str = "mcp-config";
const TOKEN_KEY: &str = "mcp-token";
const AUDIT_LIMIT: usize = 50;

#[derive(Debug, Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub write_enabled: bool,
    #[serde(default)]
    pub local_launch_enabled: bool,
}

fn default_port() -> u16 {
    DEFAULT_PORT
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_PORT,
            write_enabled: false,
            local_launch_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAuditEntry {
    pub tool: String,
    pub at: i64,
    pub elapsed_ms: u128,
    pub ok: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub write_enabled: bool,
    pub local_launch_enabled: bool,
    pub launcher_command: Option<String>,
    pub token: String,
    pub error: Option<String>,
}

struct PendingWrite {
    sender: oneshot::Sender<WriteDecision>,
}

struct WriteDecision {
    approved: bool,
    result: Option<Value>,
    error: Option<String>,
}

struct Shared {
    token: Mutex<String>,
    write_enabled: AtomicBool,
    frontend_ready: AtomicBool,
    audit: Mutex<VecDeque<McpAuditEntry>>,
    pending: Mutex<HashMap<String, PendingWrite>>,
    rate: Mutex<VecDeque<Instant>>,
    app: Option<AppHandle>,
}

impl Shared {
    fn take_rate_slot(&self) -> bool {
        let mut rate = self.rate.lock().unwrap();
        let now = Instant::now();
        while rate
            .front()
            .is_some_and(|entry| now.duration_since(*entry) > Duration::from_secs(60))
        {
            rate.pop_front();
        }
        if rate.len() >= MAX_REQUESTS_PER_MINUTE {
            return false;
        }
        rate.push_back(now);
        true
    }

    fn push_audit(&self, tool: &str, at: i64, started: Instant, ok: bool, detail: &str) {
        let entry = McpAuditEntry {
            tool: tool.to_string(),
            at,
            elapsed_ms: started.elapsed().as_millis(),
            ok,
            detail: detail.to_string(),
        };
        let mut audit = self.audit.lock().unwrap();
        audit.push_front(entry);
        audit.truncate(AUDIT_LIMIT);
    }
}

struct RunningServer {
    shutdown: Option<oneshot::Sender<()>>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
    port: Option<u16>,
    error: Option<String>,
}

pub struct McpRuntimeState {
    shared: Arc<Shared>,
    running: AsyncMutex<RunningServer>,
    config: Mutex<McpConfig>,
    storage: Option<Arc<Storage>>,
}

impl McpRuntimeState {
    pub fn reset_frontend(&self) {
        self.shared.frontend_ready.store(false, Ordering::Release);
        self.shared.pending.lock().unwrap().clear();
    }
}

#[derive(Clone)]
struct McpServer {
    storage: Arc<Storage>,
    shared: Arc<Shared>,
}

fn is_write_tool(tool: &str) -> bool {
    matches!(
        tool,
        "task.create" | "image.attach" | "canvas.create" | "workflow.create"
    )
}

fn needs_frontend(tool: &str) -> bool {
    is_write_tool(tool) || matches!(tool, "skill.optimize" | "workflow.presets")
}

impl McpServer {
    fn kv_value(&self, key: &str) -> Option<Value> {
        let kv = self.storage.kv_get_all().ok()?;
        serde_json::from_str(kv.get(key)?).ok()
    }

    fn settings_value(&self) -> Option<Value> {
        let root = self.kv_value("gpt-image-playground")?;
        root.get("state")
            .and_then(|state| state.get("settings"))
            .cloned()
    }

    fn workspace_value(&self) -> Option<Value> {
        let root = self.kv_value("siluna-workspace-v1")?;
        root.get("state").cloned()
    }

    fn tasks(&self) -> Vec<Value> {
        let raw = match self.storage.docs_get_all(TASKS) {
            Ok(raw) => raw,
            Err(_) => return Vec::new(),
        };
        let mut tasks: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
        tasks.sort_by(|a, b| {
            b.get("createdAt")
                .and_then(Value::as_i64)
                .unwrap_or(0)
                .cmp(&a.get("createdAt").and_then(Value::as_i64).unwrap_or(0))
        });
        tasks.into_iter().map(sanitize_task).collect()
    }

    async fn wait_for_task(&self, id: &str, wait: Duration) -> Result<Option<Value>, &'static str> {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let Some(raw) = self.storage.task_get(id).map_err(|_| "任务数据不可用")? else {
                return Ok(None);
            };
            let task = sanitize_task(serde_json::from_str(&raw).map_err(|_| "任务数据无效")?);
            let now = tokio::time::Instant::now();
            if task["status"] != "running" || now >= deadline {
                return Ok(Some(task));
            }
            tokio::time::sleep_until(deadline.min(now + Duration::from_secs(1))).await;
        }
    }

    async fn create_task(&self, args: &JsonObject) -> CallToolResponse {
        let wait = match task_wait(args, DEFAULT_GENERATION_WAIT_SECONDS) {
            Ok(wait) => wait,
            Err(message) => return error_result(message),
        };
        let accepted = match self.write_request("task.create", args).await {
            Ok(value) => value,
            Err(error) => return error_result(&error),
        };
        let Some(id) = accepted.pointer("/taskIds/0").and_then(Value::as_str) else {
            return error_result("未收到任务编号；请先查询任务列表，不要直接重提");
        };
        match self.wait_for_task(id, wait).await {
            Ok(Some(task)) => {
                let mut response = json!({"taskIds": accepted["taskIds"], "task": task});
                if task["status"] == "running" {
                    response["nextAction"] = json!("任务仍在运行；请用 task.get 查询同一编号并设置 includeImages: true，不要重新提交");
                }
                task_result(&self.storage, &task, response, true)
            }
            _ => text_result(json!({
                "taskIds": accepted["taskIds"],
                "resultError": "任务已提交，但结果暂不可读；请用 task.get 查询同一编号，不要重新提交"
            })),
        }
    }

    async fn write_request(&self, tool: &str, args: &JsonObject) -> Result<Value, String> {
        let Some(app) = self.shared.app.as_ref() else {
            return Err(if is_write_tool(tool) {
                "stdio 不支持写入"
            } else {
                "此工具需要运行中的月帛"
            }
            .to_string());
        };
        if is_write_tool(tool) && !self.shared.write_enabled.load(Ordering::Relaxed) {
            return Err("写入工具未开启".to_string());
        }
        if !self.shared.frontend_ready.load(Ordering::Acquire) {
            return Err("月帛尚未就绪，未提交写入操作".to_string());
        }
        let id = random_id()?;
        let (sender, receiver) = oneshot::channel();
        self.shared
            .pending
            .lock()
            .unwrap()
            .insert(id.clone(), PendingWrite { sender });
        let payload = write_request_payload(&id, tool, args);
        if app.emit_to("main", "mcp-write-request", payload).is_err() {
            self.shared.pending.lock().unwrap().remove(&id);
            return Err("无法通知主窗口处理写入".to_string());
        }
        match tokio::time::timeout(WRITE_TIMEOUT, receiver).await {
            Ok(Ok(decision)) if decision.approved => decision
                .result
                .ok_or_else(|| "写入没有返回结果".to_string()),
            Ok(Ok(decision)) => Err(decision.error.unwrap_or_else(|| "写入请求未完成".to_string())),
            Ok(Err(_)) => Err("写入回传通道已关闭".to_string()),
            Err(_) => {
                self.shared.pending.lock().unwrap().remove(&id);
                Err("未收到写入结果，请先检查月帛中是否已执行，不要直接重试".to_string())
            }
        }
    }
}

fn random_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "无法生成 MCP 请求编号")?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn write_request_payload(id: &str, tool: &str, args: &JsonObject) -> Value {
    json!({
        "id": id,
        "tool": tool,
        "prompt": args.get("prompt").and_then(Value::as_str).unwrap_or(""),
        "imageIds": args.get("imageIds").cloned().unwrap_or(Value::Array(vec![])),
        "canvasId": args.get("canvasId").and_then(Value::as_str),
        "projectId": args.get("projectId").and_then(Value::as_str),
        "arguments": args,
    })
}

fn sanitize_task(task: Value) -> Value {
    let Some(obj) = task.as_object() else {
        return Value::Null;
    };
    let failed = obj.get("status").and_then(Value::as_str) == Some("error");
    json!({
        "id": obj.get("id").cloned().unwrap_or(Value::Null),
        "prompt": obj.get("prompt").cloned().unwrap_or(Value::Null),
        "status": obj.get("status").cloned().unwrap_or(Value::Null),
        "createdAt": obj.get("createdAt").cloned().unwrap_or(Value::Null),
        "finishedAt": obj.get("finishedAt").cloned().unwrap_or(Value::Null),
        "elapsed": obj.get("elapsed").cloned().unwrap_or(Value::Null),
        "projectId": obj.get("projectId").cloned().unwrap_or(Value::Null),
        "canvasId": obj.get("canvasId").cloned().unwrap_or(Value::Null),
        "inputImageIds": obj.get("inputImageIds").cloned().unwrap_or(Value::Array(vec![])),
        "outputImages": obj.get("outputImages").cloned().unwrap_or(Value::Array(vec![])),
        "params": obj.get("params").cloned().unwrap_or(Value::Null),
        "apiModel": obj.get("apiModel").cloned().unwrap_or(Value::Null),
        "error": if failed { Value::String("生成失败".into()) } else { Value::Null },
    })
}

fn structured_error_result(code: &str, summary: &str) -> CallToolResponse {
    CallToolResult::error(vec![ContentBlock::json(json!({
        "ok": false,
        "error": { "code": code, "summary": summary }
    }))
    .unwrap_or_else(|_| ContentBlock::text(code))])
    .into()
}

fn json_documents(storage: &Storage, table: &str) -> Result<Vec<Value>, &'static str> {
    let raw = storage.docs_get_all(table).map_err(|_| "unavailable")?;
    serde_json::from_str::<Vec<Value>>(&raw).map_err(|_| "unavailable")
}

fn kv_root(storage: &Storage, key: &str) -> Result<Option<Value>, &'static str> {
    let kv = storage.kv_get_all().map_err(|_| "unavailable")?;
    Ok(kv.get(key).and_then(|raw| serde_json::from_str(raw).ok()))
}

fn page(args: &JsonObject) -> Result<(usize, usize), &'static str> {
    let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0);
    let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20);
    if limit == 0 || limit > 200 {
        return Err("invalid_argument");
    }
    Ok((offset as usize, limit as usize))
}

fn canonical_skill_id(kind: &str, id: &str) -> String {
    if kind == "capability" && id.starts_with("builtin:") {
        return id.to_string();
    }
    let prefix = if kind == "prompt" {
        "prompt:"
    } else {
        "capability:"
    };
    if id.starts_with(prefix) {
        id.to_string()
    } else {
        format!("{prefix}{id}")
    }
}

fn skill_items(storage: &Storage) -> Result<Vec<Value>, &'static str> {
    let mut items = Vec::new();
    let prompt_root = kv_root(storage, "siluna-prompt-skills-v1")?;
    let capability_root = kv_root(storage, "siluna-capability-skills-v1")?;
    let prompts = prompt_root
        .as_ref()
        .and_then(|root| root.pointer("/state/skills"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let capabilities = capability_root
        .as_ref()
        .and_then(|root| root.pointer("/state/mine"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for item in prompts {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        items.push(json!({
            "id": canonical_skill_id("prompt", id),
            "kind": "prompt",
            "name": safe_text(item.get("title").and_then(Value::as_str).unwrap_or("未命名技能")),
            "description": "",
            "category": safe_text(item.get("category").and_then(Value::as_str).unwrap_or("我的技能")),
            "tags": [],
            "favorite": item.get("favorite").and_then(Value::as_bool).unwrap_or(false),
            "source": "mine",
            "version": 1,
            "updatedAt": item.get("updatedAt").and_then(Value::as_i64).unwrap_or(0),
            "slotCount": item.get("variables").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
            "promptLength": item.get("prompt").and_then(Value::as_str).map(|value| value.chars().count()).unwrap_or(0),
        }));
    }
    for item in capabilities {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        if id.starts_with("prompt:") {
            continue;
        }
        items.push(json!({
            "id": canonical_skill_id("capability", id),
            "kind": "capability",
            "name": safe_text(item.get("name").and_then(Value::as_str).unwrap_or("未命名技能")),
            "description": "",
            "category": safe_text(item.get("category").and_then(Value::as_str).unwrap_or("我的")),
            "tags": [],
            "favorite": item.get("favorite").and_then(Value::as_bool).unwrap_or(false),
            "source": item.get("source").and_then(Value::as_str).unwrap_or("mine"),
            "version": item.get("version").and_then(Value::as_i64).unwrap_or(1),
            "updatedAt": item.get("updatedAt").and_then(Value::as_i64).unwrap_or(0),
            "slotCount": item.get("slots").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
            "promptLength": item.get("basePrompt").and_then(Value::as_str).map(|value| value.chars().count()).unwrap_or(0),
        }));
    }
    items.sort_by(|a, b| {
        b.get("updatedAt")
            .and_then(Value::as_i64)
            .unwrap_or(0)
            .cmp(&a.get("updatedAt").and_then(Value::as_i64).unwrap_or(0))
            .then_with(|| {
                a.get("id")
                    .and_then(Value::as_str)
                    .cmp(&b.get("id").and_then(Value::as_str))
            })
    });
    Ok(items)
}

fn workflow_items(storage: &Storage) -> Result<Vec<Value>, &'static str> {
    let mut items = json_documents(storage, SAVED_WORKFLOWS)?;
    items.sort_by(|a, b| {
        b.get("updatedAt")
            .and_then(Value::as_i64)
            .unwrap_or(0)
            .cmp(&a.get("updatedAt").and_then(Value::as_i64).unwrap_or(0))
    });
    Ok(items)
}

fn safe_workflow_record(record: &Value) -> Value {
    json!({
        "id": record.get("id").cloned().unwrap_or(Value::Null),
        "presetId": record.get("presetId").map(|value| Value::String(safe_text(value.as_str().unwrap_or("")))).unwrap_or(Value::Null),
        "toolId": record.get("toolId").map(|value| Value::String(safe_text(value.as_str().unwrap_or("")))).unwrap_or(Value::Null),
        "createdAt": record.get("createdAt").cloned().unwrap_or(Value::Null),
        "duration": record.get("duration").map(|value| Value::String(safe_text(value.as_str().unwrap_or("")))).unwrap_or(Value::Null),
        "resolution": record.get("resolution").map(|value| Value::String(safe_text(value.as_str().unwrap_or("")))).unwrap_or(Value::Null),
    })
}

fn safe_workflow_values(values: &Value) -> Value {
    const ALLOWED: &[&str] = &[
        "flow",
        "denoise",
        "steps",
        "seed",
        "scale",
        "model",
        "aspectRatio",
    ];
    let mut safe = serde_json::Map::new();
    if let Some(values) = values.as_object() {
        for key in ALLOWED {
            let Some(value) = values.get(*key) else {
                continue;
            };
            let value = match value {
                Value::String(text) => Value::String(safe_text(text)),
                Value::Number(_) | Value::Bool(_) => value.clone(),
                _ => continue,
            };
            safe.insert((*key).to_string(), value);
        }
    }
    Value::Object(safe)
}

fn safe_text(input: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = input.as_bytes();
    let has_drive_path = bytes.windows(3).enumerate().any(|(index, window)| {
        window[0].is_ascii_alphabetic()
            && window[1] == b':'
            && matches!(window[2], b'/' | b'\\')
            && (index == 0 || !bytes[index - 1].is_ascii_alphanumeric())
    });
    let posix_prefixes = [
        "/users/",
        "/home/",
        "/root/",
        "/var/",
        "/tmp/",
        "/mnt/",
        "/opt/",
        "/private/",
        "/volumes/",
        "/etc/",
        "/usr/",
        "/library/",
        "/workspace/",
        "/data/",
        "/srv/",
        "/app/",
    ];
    let sensitive = has_drive_path
        || input.contains("//")
        || input.contains("\\\\")
        || input.trim_start().starts_with('/')
        || lower.contains("file://")
        || posix_prefixes.iter().any(|prefix| lower.contains(prefix))
        || lower.contains("bearer")
        || lower.contains("sk-")
        || lower.contains("token=")
        || lower.contains("api_key=")
        || lower.contains("apikey=")
        || lower.contains("?key=")
        || lower.contains("&key=")
        || lower.contains("password")
        || lower.contains("secret")
        || lower.contains("authorization")
        || lower.contains("cookie");
    if sensitive {
        "[redacted]".to_string()
    } else {
        input.chars().take(240).collect()
    }
}

fn schema(value: Value) -> Arc<JsonObject> {
    Arc::new(value.as_object().cloned().unwrap_or_default())
}

fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "project.list",
            "列出项目",
            schema(json!({"type":"object","properties":{}})),
        ),
        Tool::new(
            "canvas.list",
            "列出画布",
            schema(json!({"type":"object","properties":{"projectId":{"type":"string"}}})),
        ),
        Tool::new(
            "task.list",
            "分页列出任务",
            schema(
                json!({"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":200},"offset":{"type":"integer","minimum":0},"projectId":{"type":"string"},"canvasId":{"type":"string"}}}),
            ),
        ),
        Tool::new(
            "task.get",
            "按编号查询任务。需要查看生成图片时设 includeImages=true；可按 waitSeconds 等待任务完成，不会再次生图。",
            schema(
                json!({"type":"object","required":["id"],"properties":{"id":{"type":"string"},"includeImages":{"type":"boolean","default":false},"waitSeconds":{"type":"integer","minimum":0,"maximum":MAX_TASK_WAIT_SECONDS,"default":0}}}),
            ),
        ),
        Tool::new(
            "image.get",
            "读取图片内容",
            schema(
                json!({"type":"object","required":["id"],"properties":{"id":{"type":"string"}}}),
            ),
        ),
        Tool::new(
            "settings.get",
            "读取脱敏设置",
            schema(json!({"type":"object","properties":{}})),
        ),
        Tool::new(
            "skill.list",
            "分页列出脱敏技能元数据",
            schema(
                json!({"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":200},"offset":{"type":"integer","minimum":0},"kind":{"type":"string","enum":["prompt","capability"]}}}),
            ),
        ),
        Tool::new(
            "workflow.list",
            "分页列出保存的工作流",
            schema(
                json!({"type":"object","properties":{"limit":{"type":"integer","minimum":1,"maximum":200},"offset":{"type":"integer","minimum":0},"workspaceProjectId":{"type":"string"}}}),
            ),
        ),
        Tool::new(
            "workflow.get",
            "读取保存的工作流",
            schema(
                json!({"type":"object","required":["id"],"properties":{"id":{"type":"string"}}}),
            ),
        ),
        Tool::new(
            "diagnostics.get",
            "读取脱敏诊断摘要",
            schema(json!({"type":"object","properties":{}})),
        ),
        Tool::new(
            "backup.verify",
            "检查本地数据类别完整性",
            schema(json!({"type":"object","properties":{}})),
        ),
        Tool::new(
            "task.create",
            "开启 MCP 写入后直接提交生图，无需弹窗。默认等待 20 秒并返回已生成的图片；任务仍未完成时，使用返回的编号调用 task.get（includeImages=true），不要再次提交。",
            schema(
                json!({"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string"},"imageIds":{"type":"array","items":{"type":"string"}},"projectId":{"type":"string"},"canvasId":{"type":"string"},"waitSeconds":{"type":"integer","minimum":0,"maximum":MAX_TASK_WAIT_SECONDS,"default":DEFAULT_GENERATION_WAIT_SECONDS}}}),
            ),
        ),
        Tool::new(
            "image.attach",
            "把图库图片加入当前参考图（默认关闭，需 UI 确认）",
            schema(
                json!({"type":"object","required":["imageIds"],"properties":{"imageIds":{"type":"array","items":{"type":"string"}}}}),
            ),
        ),
        Tool::new(
            "canvas.create",
            "在指定项目中新建画布，不切换当前画布。需要写入权限。",
            schema(json!({"type":"object","required":["projectId"],"properties":{"projectId":{"type":"string","maxLength":256},"name":{"type":"string","maxLength":120}},"additionalProperties":false})),
        ),
        Tool::new(
            "skill.optimize",
            "使用月帛的一键优化生成提示词，不修改草稿或发起生图。可用 skill.list 提供的 ID 指定技能。",
            schema(json!({"type":"object","required":["prompt"],"properties":{"prompt":{"type":"string","maxLength":32000},"skillId":{"type":"string","maxLength":256}},"additionalProperties":false})),
        ),
        Tool::new(
            "workflow.presets",
            "列出应用工作流预设及其可配置参数，不运行工作流。",
            schema(json!({"type":"object","properties":{},"additionalProperties":false})),
        ),
        Tool::new(
            "workflow.create",
            "从已有预设新建保存的工作流，不执行或覆盖已有工作流。需要写入权限。",
            schema(json!({"type":"object","required":["presetId"],"properties":{"presetId":{"type":"string","maxLength":120},"name":{"type":"string","maxLength":120},"projectId":{"type":"string","maxLength":256},"values":{"type":"object","additionalProperties":{"type":["string","number","boolean"]}}},"additionalProperties":false})),
        ),
    ]
}

fn text_result(value: Value) -> CallToolResponse {
    CallToolResult::success(vec![
        ContentBlock::json(value).unwrap_or_else(|_| ContentBlock::text("{}"))
    ])
    .into()
}

fn error_result(message: &str) -> CallToolResponse {
    CallToolResult::error(vec![ContentBlock::text(message)]).into()
}

fn task_wait(args: &JsonObject, default_seconds: u64) -> Result<Duration, &'static str> {
    let seconds = match args.get("waitSeconds") {
        Some(value) => value
            .as_u64()
            .filter(|seconds| *seconds <= MAX_TASK_WAIT_SECONDS)
            .ok_or("waitSeconds 必须是 0 到 25 之间的整数")?,
        None => default_seconds,
    };
    Ok(Duration::from_secs(seconds))
}

fn task_result(
    storage: &Storage,
    task: &Value,
    mut metadata: Value,
    include_images: bool,
) -> CallToolResponse {
    if !include_images {
        return text_result(metadata);
    }
    let mut content = Vec::new();
    let mut unavailable = Vec::new();
    for id in task["outputImages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        match storage.get_file(crate::storage::Kind::Image, id) {
            Ok(Some((meta, bytes))) => {
                content.push(ContentBlock::image(BASE64.encode(bytes), meta.mime));
            }
            Ok(None) | Err(_) => unavailable.push(id),
        }
    }
    if !unavailable.is_empty() {
        metadata["unavailableImageIds"] = json!(unavailable);
    }
    content.insert(
        0,
        ContentBlock::json(metadata).unwrap_or_else(|_| ContentBlock::text("{}")),
    );
    CallToolResult::success(content).into()
}

fn host_only(base_url: &str) -> String {
    url::Url::parse(base_url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
        .unwrap_or_default()
}

impl ServerHandler for McpServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                "siluna-workbench",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(
                "月帛本机 MCP。写入默认关闭；开启后可提交生图、新建画布或保存工作流。修改输入台参考图需要主窗口确认。生图未返回图片时，按同一编号查询并打开 includeImages，不要重复提交。",
            )
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, McpError> {
        let mut list = tools();
        if self.shared.app.is_none() {
            list.retain(|tool| !needs_frontend(&tool.name));
        }
        Ok(ListToolsResult::with_all_items(list))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, McpError> {
        self.dispatch(request).await
    }
}

impl McpServer {
    async fn dispatch(&self, request: CallToolRequestParams) -> Result<CallToolResponse, McpError> {
        let started = Instant::now();
        let at = crate::storage::now_ms();
        let name = request.name.to_string();
        let args = request.arguments.unwrap_or_default();
        let result = match name.as_str() {
            "project.list" => self
                .workspace_value()
                .and_then(|state| state.get("projects").cloned())
                .map(text_result)
                .unwrap_or_else(|| error_result("没有项目数据")),
            "canvas.list" => {
                let project = args.get("projectId").and_then(Value::as_str);
                let canvases = self
                    .workspace_value()
                    .and_then(|state| state.get("canvases").cloned())
                    .and_then(|value| value.as_array().cloned())
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|canvas| {
                        project.is_none_or(|project| {
                            canvas.get("projectId").and_then(Value::as_str) == Some(project)
                        })
                    })
                    .map(|canvas| {
                        let nodes = canvas
                            .get("imageNodes")
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        let node_ids = nodes
                            .iter()
                            .filter_map(|node| node.get("id").and_then(Value::as_str))
                            .collect::<Vec<_>>();
                        let image_ids = nodes
                            .iter()
                            .filter_map(|node| node.get("imageId").and_then(Value::as_str))
                            .collect::<Vec<_>>();
                        json!({
                            "id": canvas.get("id"),
                            "projectId": canvas.get("projectId"),
                            "name": canvas.get("name"),
                            "order": canvas.get("order"),
                            "imageNodeCount": node_ids.len(),
                            "imageNodeIds": node_ids,
                            "imageIds": image_ids,
                        })
                    })
                    .collect::<Vec<_>>();
                text_result(Value::Array(canvases))
            }
            "task.list" => {
                let offset = args.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
                let limit = args
                    .get("limit")
                    .and_then(Value::as_u64)
                    .unwrap_or(20)
                    .clamp(1, 200) as usize;
                let project = args.get("projectId").and_then(Value::as_str);
                let canvas = args.get("canvasId").and_then(Value::as_str);
                let filtered = self
                    .tasks()
                    .into_iter()
                    .filter(|task| {
                        project.is_none_or(|project| {
                            task.get("projectId").and_then(Value::as_str) == Some(project)
                        }) && canvas.is_none_or(|canvas| {
                            task.get("canvasId").and_then(Value::as_str) == Some(canvas)
                        })
                    })
                    .collect::<Vec<_>>();
                let total = filtered.len();
                let items = filtered
                    .into_iter()
                    .skip(offset)
                    .take(limit)
                    .collect::<Vec<_>>();
                text_result(
                    json!({"total": total, "offset": offset, "limit": limit, "items": items}),
                )
            }
            "task.get" => {
                let Some(id) = args.get("id").and_then(Value::as_str) else {
                    return Ok(error_result("缺少 id"));
                };
                let wait = match task_wait(&args, 0) {
                    Ok(wait) => wait,
                    Err(message) => return Ok(error_result(message)),
                };
                let include_images = match args.get("includeImages") {
                    Some(value) => match value.as_bool() {
                        Some(include_images) => include_images,
                        None => return Ok(error_result("includeImages 必须是布尔值")),
                    },
                    None => false,
                };
                match self.wait_for_task(id, wait).await {
                    Ok(Some(task)) => task_result(&self.storage, &task, task.clone(), include_images),
                    Ok(None) => error_result("任务不存在"),
                    Err(message) => error_result(message),
                }
            }
            "image.get" => {
                let Some(id) = args.get("id").and_then(Value::as_str) else {
                    return Ok(error_result("缺少 id"));
                };
                match self.storage.get_file(crate::storage::Kind::Image, id) {
                    Ok(Some((meta, bytes))) => {
                        let FileMeta {
                            mime,
                            width,
                            height,
                            ..
                        } = meta;
                        CallToolResult::success(vec![
                            ContentBlock::image(BASE64.encode(bytes), mime.clone()),
                            ContentBlock::json(
                                json!({"id": id, "mime": mime, "width": width, "height": height}),
                            )
                            .unwrap(),
                        ])
                        .into()
                    }
                    _ => error_result("图片不存在"),
                }
            }
            "settings.get" => {
                let Some(settings) = self.settings_value() else {
                    return Ok(error_result("没有设置数据"));
                };
                let profiles = settings
                    .get("profiles")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let safe_profiles = profiles.into_iter().map(|profile| {
                    json!({
                        "id": profile.get("id"),
                        "name": profile.get("name"),
                        "provider": profile.get("provider"),
                        "model": profile.get("model"),
                        "baseUrlHost": host_only(profile.get("baseUrl").and_then(Value::as_str).unwrap_or("")),
                        "apiMode": profile.get("apiMode"),
                    })
                }).collect::<Vec<_>>();
                text_result(json!({
                    "activeProfileId": settings.get("activeProfileId"),
                    "profiles": safe_profiles,
                    "enterSubmit": settings.get("enterSubmit"),
                    "batchPromptEnabled": settings.get("batchPromptEnabled"),
                }))
            }
            "skill.list" => {
                let (offset, limit) = match page(&args) {
                    Ok(value) => value,
                    Err(code) => return Ok(structured_error_result(code, "分页参数无效")),
                };
                let kind = args.get("kind").and_then(Value::as_str);
                if kind.is_some_and(|value| value != "prompt" && value != "capability") {
                    return Ok(structured_error_result(
                        "invalid_argument",
                        "kind 只允许 prompt 或 capability",
                    ));
                }
                match skill_items(&self.storage) {
                    Ok(items) => {
                        let filtered = items
                            .into_iter()
                            .filter(|item| {
                                kind.is_none_or(|kind| {
                                    item.get("kind").and_then(Value::as_str) == Some(kind)
                                })
                            })
                            .collect::<Vec<_>>();
                        let total = filtered.len();
                        let page_items = filtered
                            .into_iter()
                            .skip(offset)
                            .take(limit)
                            .collect::<Vec<_>>();
                        text_result(
                            json!({"total": total, "offset": offset, "limit": limit, "items": page_items}),
                        )
                    }
                    Err(code) => structured_error_result(code, "技能数据不可用"),
                }
            }
            "workflow.list" => {
                let (offset, limit) = match page(&args) {
                    Ok(value) => value,
                    Err(code) => return Ok(structured_error_result(code, "分页参数无效")),
                };
                let workspace_project_id = args.get("workspaceProjectId").and_then(Value::as_str);
                match workflow_items(&self.storage) {
                    Ok(items) => {
                        let filtered = items
                            .into_iter()
                            .filter(|item| {
                                workspace_project_id.is_none_or(|id| {
                                    item.get("workspaceProjectId").and_then(Value::as_str)
                                        == Some(id)
                                })
                            })
                            .collect::<Vec<_>>();
                        let total = filtered.len();
                        let page_items = filtered.into_iter().skip(offset).take(limit).map(|item| {
                            let results = item.get("results").and_then(Value::as_array).cloned().unwrap_or_default();
                            json!({
                                "id": item.get("id"),
                                "name": item.get("name").and_then(Value::as_str).map(safe_text).unwrap_or_else(|| "未命名工作流".to_string()),
                                "presetId": item.get("presetId").and_then(Value::as_str).map(safe_text).unwrap_or_default(),
                                "workspaceProjectId": item.get("workspaceProjectId").and_then(Value::as_str).map(safe_text),
                                "resultCount": results.len(),
                                "hasMissingImages": results.iter().any(|result| {
                                    result.get("missingImageIds").and_then(Value::as_array).is_some_and(|ids| !ids.is_empty())
                                }),
                                "updatedAt": item.get("updatedAt"),
                            })
                        }).collect::<Vec<_>>();
                        text_result(
                            json!({"total": total, "offset": offset, "limit": limit, "items": page_items}),
                        )
                    }
                    Err(code) => structured_error_result(code, "工作流数据不可用"),
                }
            }
            "workflow.get" => {
                let Some(id) = args.get("id").and_then(Value::as_str) else {
                    return Ok(structured_error_result("invalid_argument", "缺少 id"));
                };
                match workflow_items(&self.storage) {
                    Ok(items) => match items
                        .into_iter()
                        .find(|item| item.get("id").and_then(Value::as_str) == Some(id))
                    {
                        Some(item) => {
                            let results = item.get("results").and_then(Value::as_array).cloned().unwrap_or_default()
                                .into_iter()
                                .map(|result| json!({
                                    "imageId": result.get("imageId"),
                                    "inputImageId": result.get("inputImageId"),
                                    "createdAt": result.get("createdAt"),
                                    "missingImageIds": result.get("missingImageIds").cloned().unwrap_or_else(|| json!([])),
                                    "record": safe_workflow_record(result.get("record").unwrap_or(&Value::Null)),
                                }))
                                .collect::<Vec<_>>();
                            text_result(json!({
                                "id": item.get("id"),
                                "name": item.get("name").and_then(Value::as_str).map(safe_text).unwrap_or_else(|| "未命名工作流".to_string()),
                                "presetId": item.get("presetId").and_then(Value::as_str).map(safe_text).unwrap_or_default(),
                                "workspaceProjectId": item.get("workspaceProjectId").and_then(Value::as_str).map(safe_text),
                                "values": safe_workflow_values(item.get("values").unwrap_or(&Value::Null)),
                                "results": results,
                            }))
                        }
                        None => structured_error_result("not_found", "工作流不存在"),
                    },
                    Err(code) => structured_error_result(code, "工作流数据不可用"),
                }
            }
            "diagnostics.get" => {
                let info = self.storage.info();
                let storage_ok = info.is_ok();
                let tasks = json_documents(&self.storage, TASKS)
                    .map(|items| items.len())
                    .unwrap_or(0);
                let conversations = json_documents(&self.storage, CONVERSATIONS)
                    .map(|items| items.len())
                    .unwrap_or(0);
                let workflows = workflow_items(&self.storage)
                    .map(|items| items.len())
                    .unwrap_or(0);
                let skills = skill_items(&self.storage).unwrap_or_default();
                let prompt_skills = skills
                    .iter()
                    .filter(|item| item.get("kind").and_then(Value::as_str) == Some("prompt"))
                    .count();
                let capability_skills = skills
                    .iter()
                    .filter(|item| item.get("kind").and_then(Value::as_str) == Some("capability"))
                    .count();
                let recent_errors = self
                    .shared
                    .audit
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|entry| !entry.ok)
                    .take(10)
                    .map(|entry| {
                        json!({
                            "code": "tool_error",
                            "at": entry.at,
                        "summary": safe_text(&format!("{} 调用失败", entry.tool)),
                        })
                    })
                    .collect::<Vec<_>>();
                text_result(json!({
                    "appVersion": env!("CARGO_PKG_VERSION"),
                    "platform": std::env::consts::OS,
                    "databaseOk": storage_ok,
                    "storageOk": storage_ok,
                    "engineStatus": "unknown",
                    "counts": {
                        "tasks": tasks,
                        "images": info.as_ref().map(|value| value.image_count).unwrap_or(0),
                        "agentConversations": conversations,
                        "savedWorkflows": workflows,
                        "promptSkills": prompt_skills,
                        "capabilitySkills": capability_skills,
                    },
                    "recentErrors": recent_errors,
                }))
            }
            "backup.verify" => {
                let kv = match self.storage.kv_get_all() {
                    Ok(value) => value,
                    Err(_) => return Ok(structured_error_result("unavailable", "数据存储不可用")),
                };
                let settings = kv
                    .get("gpt-image-playground")
                    .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
                let tasks = json_documents(&self.storage, TASKS);
                let conversations = json_documents(&self.storage, CONVERSATIONS);
                let workflows = workflow_items(&self.storage);
                let skills = skill_items(&self.storage);
                let favorites = settings
                    .as_ref()
                    .and_then(|root| root.pointer("/state/favoriteCollections"))
                    .and_then(Value::as_array)
                    .map(Vec::len)
                    .unwrap_or(0);
                let categories = vec![
                    json!({"name":"tasks","exists":tasks.is_ok(),"count":tasks.as_ref().map(Vec::len).unwrap_or(0),"errorCode":tasks.err()}),
                    json!({"name":"agentConversations","exists":conversations.is_ok(),"count":conversations.as_ref().map(Vec::len).unwrap_or(0),"errorCode":conversations.err()}),
                    json!({"name":"favoriteCollections","exists":settings.is_some(),"count":favorites,"errorCode":if settings.is_some(){Value::Null}else{json!("unavailable")}}),
                    json!({"name":"promptSkills","exists":kv.contains_key("siluna-prompt-skills-v1"),"count":skills.as_ref().map(|items| items.iter().filter(|item| item.get("kind").and_then(Value::as_str)==Some("prompt")).count()).unwrap_or(0),"errorCode":skills.as_ref().err()}),
                    json!({"name":"capabilitySkills","exists":kv.contains_key("siluna-capability-skills-v1"),"count":skills.as_ref().map(|items| items.iter().filter(|item| item.get("kind").and_then(Value::as_str)==Some("capability")).count()).unwrap_or(0),"errorCode":skills.as_ref().err()}),
                    json!({"name":"savedWorkflows","exists":workflows.is_ok(),"count":workflows.as_ref().map(Vec::len).unwrap_or(0),"errorCode":workflows.as_ref().err()}),
                    json!({"name":"images","exists":self.storage.info().is_ok(),"count":self.storage.info().map(|value| value.image_count).unwrap_or(0),"errorCode":Value::Null}),
                ];
                let ok = categories
                    .iter()
                    .all(|category| category.get("exists").and_then(Value::as_bool) == Some(true));
                text_result(json!({"ok": ok, "manifestVersion": 5, "categories": categories}))
            }
            "task.create" => self.create_task(&args).await,
            "image.attach" | "canvas.create" | "skill.optimize" | "workflow.presets"
            | "workflow.create" => match self.write_request(&name, &args).await {
                Ok(value) => text_result(value),
                Err(err) => error_result(&err),
            },
            _ => return Ok(error_result("未知工具")),
        };
        let ok = match &result {
            CallToolResponse::Complete(result) => result.is_error != Some(true),
            _ => false,
        };
        self.shared
            .push_audit(&name, at, started, ok, if ok { "ok" } else { "error" });
        Ok(result)
    }
}

fn token_matches(expected: &str, provided: &str) -> bool {
    let a = expected.as_bytes();
    let b = provided.as_bytes();
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn local_host(value: &str) -> bool {
    let host = value
        .rsplit_once(':')
        .map(|(host, _)| host)
        .unwrap_or(value);
    host == "127.0.0.1" || host == "localhost" || host == "[::1]"
}

fn guard_error(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"error": {"code": code}}))).into_response()
}

async fn guard(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    if !shared.take_rate_slot() {
        return guard_error(StatusCode::TOO_MANY_REQUESTS, "rate_limited");
    }
    let headers: &HeaderMap = request.headers();
    if !headers
        .get("host")
        .and_then(|value| value.to_str().ok())
        .is_some_and(local_host)
    {
        return guard_error(StatusCode::FORBIDDEN, "forbidden");
    }
    if let Some(origin) = headers.get("origin").and_then(|value| value.to_str().ok()) {
        let origin_host = origin
            .split_once("://")
            .map(|(_, rest)| rest)
            .unwrap_or(origin);
        if !local_host(origin_host) {
            return guard_error(StatusCode::FORBIDDEN, "forbidden");
        }
    }
    let provided = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    let token = shared.token.lock().unwrap().clone();
    if !provided.is_some_and(|provided| token_matches(&token, provided)) {
        return guard_error(StatusCode::UNAUTHORIZED, "unauthorized");
    }
    next.run(request).await
}

fn new_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|err| format!("生成 token 失败：{err}"))?;
    Ok(BASE64.encode(bytes))
}

fn read_config(storage: &Storage) -> McpConfig {
    storage
        .meta_get(CONFIG_KEY)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn read_token(storage: &Storage) -> Result<String, String> {
    let Some(encrypted) = storage.meta_get(TOKEN_KEY).map_err(|err| err.to_string())? else {
        return Ok(String::new());
    };
    crate::secret::secret_decrypt(encrypted)
}

fn save_token(storage: &Storage, token: &str) -> Result<(), String> {
    let encrypted = crate::secret::secret_encrypt(token.to_string())?;
    storage
        .meta_set(TOKEN_KEY, &encrypted)
        .map_err(|err| err.to_string())
}

fn save_config(storage: &Storage, config: &McpConfig) -> Result<(), String> {
    let raw = serde_json::to_string(config).map_err(|err| err.to_string())?;
    storage
        .meta_set(CONFIG_KEY, &raw)
        .map_err(|err| err.to_string())
}

fn ensure_token(storage: &Storage) -> Result<String, String> {
    let existing = read_token(storage)?;
    if !existing.is_empty() {
        return Ok(existing);
    }
    let token = new_token()?;
    save_token(storage, &token)?;
    Ok(token)
}

pub fn init(app: AppHandle, storage: Option<Arc<Storage>>) -> McpRuntimeState {
    let (config, token) = match storage.as_ref() {
        Some(storage) => (
            read_config(storage),
            read_token(storage).unwrap_or_default(),
        ),
        None => (McpConfig::default(), String::new()),
    };
    let shared = Arc::new(Shared {
        token: Mutex::new(token),
        write_enabled: AtomicBool::new(config.write_enabled),
        frontend_ready: AtomicBool::new(false),
        audit: Mutex::new(VecDeque::new()),
        pending: Mutex::new(HashMap::new()),
        rate: Mutex::new(VecDeque::new()),
        app: Some(app),
    });
    McpRuntimeState {
        shared,
        running: AsyncMutex::new(RunningServer {
            shutdown: None,
            task: None,
            port: None,
            error: None,
        }),
        config: Mutex::new(config),
        storage,
    }
}

fn build_router(storage: Arc<Storage>, shared: Arc<Shared>) -> Router {
    let factory = {
        let storage = storage.clone();
        let shared = shared.clone();
        move || {
            Ok(McpServer {
                storage: storage.clone(),
                shared: shared.clone(),
            })
        }
    };
    let service = StreamableHttpService::new(
        factory,
        Arc::new(LocalSessionManager::default()),
        StreamableHttpServerConfig::default(),
    );
    Router::new()
        .route_service("/mcp", service)
        .route("/", any(|| async { (StatusCode::NOT_FOUND, "not found") }))
        .layer(middleware::from_fn_with_state(shared, guard))
}

async fn stop_running(running: &mut RunningServer) {
    if let Some(shutdown) = running.shutdown.take() {
        let _ = shutdown.send(());
    }
    if let Some(mut task) = running.task.take() {
        if tokio::time::timeout(Duration::from_secs(5), &mut task)
            .await
            .is_err()
        {
            task.abort();
            let _ = task.await;
        }
    }
    // task 结束后 listener 已释放，此时才报告停止
    running.port = None;
}

async fn stop(state: &McpRuntimeState) {
    let mut running = state.running.lock().await;
    stop_running(&mut running).await;
}

async fn start(state: &McpRuntimeState, config: &McpConfig) -> Result<u16, String> {
    let Some(storage) = state.storage.clone() else {
        return Err("存储未就绪".to_string());
    };
    let token = state.shared.token.lock().unwrap().clone();
    if token.is_empty() {
        return Err("MCP token 未生成".to_string());
    }
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", config.port))
        .await
        .map_err(|err| format!("端口 {} 不可用：{err}", config.port))?;
    let shared = state.shared.clone();
    let router = build_router(storage, shared);
    let (shutdown_tx, shutdown_rx) = oneshot::channel();
    let task = tauri::async_runtime::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async {
            let _ = shutdown_rx.await;
        });
        if let Err(err) = server.await {
            log::error!("MCP HTTP 服务退出：{err}");
        }
    });
    let mut running = state.running.lock().await;
    running.shutdown = Some(shutdown_tx);
    running.task = Some(task);
    running.port = Some(config.port);
    running.error = None;
    Ok(config.port)
}

pub async fn apply_config(
    app: &AppHandle,
    state: &McpRuntimeState,
    config: McpConfig,
) -> Result<McpStatus, String> {
    let Some(storage) = state.storage.clone() else {
        return Err("存储未就绪".to_string());
    };
    save_config(&storage, &config)?;
    {
        let mut current = state.config.lock().unwrap();
        *current = config.clone();
    }
    state
        .shared
        .write_enabled
        .store(config.write_enabled, Ordering::Relaxed);
    let had_token = !state.shared.token.lock().unwrap().is_empty();
    stop(state).await;
    if !config.enabled && had_token {
        // 停用后旧 token 立即失效；重新启用时使用新 token
        let token = new_token()?;
        save_token(&storage, &token)?;
        *state.shared.token.lock().unwrap() = token;
    }
    let mut error = None;
    if config.enabled {
        let token = state.shared.token.lock().unwrap().clone();
        if token.is_empty() {
            let token = ensure_token(&storage)?;
            *state.shared.token.lock().unwrap() = token;
        }
        if let Err(err) = start(state, &config).await {
            error = Some(err);
        }
    }
    let running = state.running.lock().await.port.is_some();
    if let Some(err) = &error {
        state.running.lock().await.error = Some(err.clone());
        let _ = app.emit("mcp-status-changed", ());
    }
    Ok(McpStatus {
        enabled: config.enabled,
        running,
        port: config.port,
        write_enabled: config.write_enabled,
        local_launch_enabled: config.local_launch_enabled,
        launcher_command: launcher_command(),
        token: state.shared.token.lock().unwrap().clone(),
        error,
    })
}

fn status_of(state: &McpRuntimeState) -> McpStatus {
    let config = state.config.lock().unwrap().clone();
    let port = state
        .running
        .try_lock()
        .ok()
        .and_then(|running| running.port);
    McpStatus {
        enabled: config.enabled,
        running: port.is_some(),
        port: config.port,
        write_enabled: config.write_enabled,
        local_launch_enabled: config.local_launch_enabled,
        launcher_command: launcher_command(),
        token: state.shared.token.lock().unwrap().clone(),
        error: state
            .running
            .try_lock()
            .ok()
            .and_then(|running| running.error.clone()),
    }
}

#[tauri::command]
pub async fn mcp_status(state: tauri::State<'_, McpRuntimeState>) -> Result<McpStatus, String> {
    Ok(status_of(&state))
}

#[tauri::command]
pub async fn mcp_configure(
    app: AppHandle,
    state: tauri::State<'_, McpRuntimeState>,
    enabled: bool,
    port: u16,
    write_enabled: bool,
    local_launch_enabled: bool,
) -> Result<McpStatus, String> {
    apply_config(
        &app,
        &state,
        McpConfig {
            enabled,
            port,
            write_enabled,
            local_launch_enabled: enabled
                && local_launch_enabled
                && launcher_command().is_some(),
        },
    )
    .await
}

fn launcher_command() -> Option<String> {
    #[cfg(any(windows, target_os = "macos"))]
    {
        return launcher::installed_launcher().map(|path| path.to_string_lossy().into_owned());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    None
}

#[tauri::command]
pub fn mcp_write_ready(state: tauri::State<'_, McpRuntimeState>) {
    state.shared.frontend_ready.store(true, Ordering::Release);
}

#[tauri::command]
pub async fn mcp_rotate_token(
    app: AppHandle,
    state: tauri::State<'_, McpRuntimeState>,
) -> Result<McpStatus, String> {
    let Some(storage) = state.storage.clone() else {
        return Err("存储未就绪".to_string());
    };
    let token = new_token()?;
    save_token(&storage, &token)?;
    *state.shared.token.lock().unwrap() = token;
    let config = state.config.lock().unwrap().clone();
    apply_config(&app, &state, config).await
}

#[tauri::command]
pub async fn mcp_recent_calls(
    state: tauri::State<'_, McpRuntimeState>,
) -> Result<Vec<McpAuditEntry>, String> {
    Ok(state.shared.audit.lock().unwrap().iter().cloned().collect())
}

#[tauri::command]
pub async fn mcp_write_response(
    state: tauri::State<'_, McpRuntimeState>,
    id: String,
    approved: bool,
    result: Option<Value>,
    error: Option<String>,
) -> Result<(), String> {
    let Some(pending) = state.shared.pending.lock().unwrap().remove(&id) else {
        return Err("写入请求已失效".to_string());
    };
    let _ = pending.sender.send(WriteDecision {
        approved,
        result,
        error,
    });
    Ok(())
}

/// 启动并应用保存的配置；未开启时不监听端口
pub fn start_saved(app: AppHandle, state: &McpRuntimeState) {
    let config = state.config.lock().unwrap().clone();
    if !config.enabled {
        return;
    }
    if let Err(err) = tauri::async_runtime::block_on(apply_config(&app, state, config)) {
        log::error!("启动 MCP 失败：{err}");
    }
}

/// --mcp-stdio 入口：不开 GUI，只提供只读 MCP stdio，不迁移、不写 meta/tmp
pub fn run_stdio() -> std::process::ExitCode {
    let root = match crate::data_dir::current_for_read() {
        Ok(root) => root,
        Err(err) => {
            eprintln!("无法定位数据目录：{err}");
            return std::process::ExitCode::FAILURE;
        }
    };
    let storage = match crate::storage::Storage::open_read_only(&root) {
        Ok(storage) => Arc::new(storage),
        Err(err) => {
            eprintln!("无法以只读方式打开数据库：{err}");
            return std::process::ExitCode::FAILURE;
        }
    };
    tauri::async_runtime::block_on(async move {
        let shared = Arc::new(Shared {
            token: Mutex::new(String::new()),
            write_enabled: AtomicBool::new(false),
            frontend_ready: AtomicBool::new(false),
            audit: Mutex::new(VecDeque::new()),
            pending: Mutex::new(HashMap::new()),
            rate: Mutex::new(VecDeque::new()),
            app: None,
        });
        let server = McpServer { storage, shared };
        match server.serve(stdio()).await {
            Ok(service) => {
                let _ = service.waiting().await;
                std::process::ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("MCP stdio 启动失败：{err}");
                std::process::ExitCode::FAILURE
            }
        }
    })
}

pub fn storage_state_storage(state: &StorageState) -> Option<Arc<Storage>> {
    state.0.as_ref().ok().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_comparison_rejects_wrong_and_length_mismatch() {
        let token = new_token().unwrap();
        assert!(token_matches(&token, &token));
        assert!(!token_matches(&token, "wrong"));
        assert!(!token_matches(&token, &format!("{token}x")));
    }

    #[test]
    fn host_check_only_accepts_loopback() {
        assert!(local_host("127.0.0.1:7331"));
        assert!(local_host("localhost:7331"));
        assert!(!local_host("192.168.1.2:7331"));
        assert!(!local_host("evil.example.com:7331"));
    }

    #[test]
    fn sanitized_task_has_no_error_detail_or_paths() {
        let task = json!({
            "id": "t1",
            "prompt": "hi",
            "status": "error",
            "error": r"C:\Users\secret\data.db failed",
            "apiKey": "sk-secret",
            "canvas": { "x": 1 },
        });
        let value = sanitize_task(task).to_string();
        assert!(!value.contains("sk-secret"));
        assert!(!value.contains("data.db"));
        assert!(value.contains("生成失败"));
    }

    #[test]
    fn settings_host_only_strips_path_and_key() {
        assert_eq!(
            host_only("https://api.example.com/v1?key=sk-x"),
            "api.example.com"
        );
        assert_eq!(host_only("http://127.0.0.1:8080/v1"), "127.0.0.1");
        assert_eq!(host_only(""), "");
    }

    #[test]
    fn read_only_tools_are_exposed() {
        let names = tools()
            .into_iter()
            .map(|tool| tool.name.to_string())
            .collect::<Vec<_>>();
        for required in [
            "project.list",
            "canvas.list",
            "task.list",
            "task.get",
            "image.get",
            "settings.get",
            "skill.list",
            "workflow.list",
            "workflow.get",
            "diagnostics.get",
            "backup.verify",
            "canvas.create",
            "skill.optimize",
            "workflow.presets",
            "workflow.create",
        ] {
            assert!(names.iter().any(|name| name == required));
        }
        assert!(names.iter().any(|name| name == "task.create"));
        assert!(names.iter().any(|name| name == "image.attach"));
    }

    #[test]
    fn write_payload_uses_only_explicit_image_ids() {
        let empty = JsonObject::new();
        let payload = write_request_payload("id", "task.create", &empty);
        assert_eq!(payload["imageIds"], json!([]));
        let mut with_images = JsonObject::new();
        with_images.insert("imageIds".into(), json!(["a", "b"]));
        let payload = write_request_payload("id", "task.create", &with_images);
        assert_eq!(payload["imageIds"], json!(["a", "b"]));
    }

    #[test]
    fn task_results_carry_mcp_images_and_report_missing_outputs() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAQ0KG7QAAAAASUVORK5CYII=";
        storage
            .put_file(
                crate::storage::Kind::Image,
                &FileMeta {
                    id: "image-1".into(),
                    mime: "image/png".into(),
                    ..FileMeta::default()
                },
                &BASE64.decode(png).unwrap(),
            )
            .unwrap();
        let task = json!({"id":"task-1","status":"done","outputImages":["image-1","missing"]});
        let CallToolResponse::Complete(result) = task_result(&storage, &task, task.clone(), true)
        else {
            panic!("expected a completed MCP response");
        };
        let rendered = serde_json::to_value(result).unwrap();
        assert_eq!(rendered["content"][1]["type"], "image");
        assert_eq!(rendered["content"][1]["mimeType"], "image/png");
        assert_eq!(rendered["content"][1]["data"], png);
        let metadata: Value =
            serde_json::from_str(rendered["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(metadata["id"], "task-1");
        assert_eq!(metadata["unavailableImageIds"], json!(["missing"]));

        let CallToolResponse::Complete(metadata_only) =
            task_result(&storage, &task, task.clone(), false)
        else {
            panic!("expected a completed metadata-only MCP response");
        };
        assert_eq!(metadata_only.content.len(), 1);
    }

    #[tokio::test]
    async fn waiting_reads_the_same_task_without_recreating_it() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Arc::new(Storage::open(dir.path()).unwrap());
        let server = McpServer {
            storage: Arc::clone(&storage),
            shared: Arc::new(Shared {
                token: Mutex::new(String::new()),
                write_enabled: AtomicBool::new(false),
                frontend_ready: AtomicBool::new(false),
                audit: Mutex::new(VecDeque::new()),
                pending: Mutex::new(HashMap::new()),
                rate: Mutex::new(VecDeque::new()),
                app: None,
            }),
        };
        let put_status = |status: &str| {
            storage
                .doc_put(
                    TASKS,
                    &crate::storage::Doc {
                        id: "task-1".into(),
                        data: json!({"id":"task-1","status":status}).to_string(),
                    },
                )
                .unwrap();
        };
        put_status("running");
        let running = server
            .wait_for_task("task-1", Duration::ZERO)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(running["status"], "running");
        let (finished, ()) = tokio::join!(
            server.wait_for_task("task-1", Duration::from_secs(2)),
            async {
                tokio::time::sleep(Duration::from_millis(10)).await;
                put_status("done");
            }
        );
        assert_eq!(finished.unwrap().unwrap()["status"], "done");
    }

    #[test]
    fn skill_list_uses_canonical_ids_and_filters_legacy_mirrors() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage
            .kv_set(
                "siluna-prompt-skills-v1",
                &json!({
                    "state": {"skills": [{
                        "id": "shared",
                        "title": "C:/Users/me/secret skill.txt",
                        "category": "//server/share/private",
                        "prompt": "body",
                        "tags": ["desc:private description"],
                        "favorite": true,
                        "variables": [{"key":"x","label":"X","defaultValue":"1"}],
                        "createdAt": 1,
                        "updatedAt": 2
                    }]}
                })
                .to_string(),
            )
            .unwrap();
        storage.kv_set("siluna-capability-skills-v1", &json!({
            "state": {"mine": [
                {"id":"shared","name":"/Users/alice/private skill","category":"Bearer secret","basePrompt":"body","source":"mine","updatedAt":3},
                {"id":"prompt:shared","name":"旧镜像","basePrompt":"body","source":"mine","updatedAt":4}
            ]}
        }).to_string()).unwrap();

        let items = skill_items(&storage).unwrap();
        let ids = items
            .iter()
            .filter_map(|item| item.get("id").and_then(Value::as_str))
            .collect::<Vec<_>>();
        assert_eq!(ids, vec!["capability:shared", "prompt:shared"]);
        assert!(items
            .iter()
            .all(|item| item.get("description").and_then(Value::as_str) == Some("")));
        assert!(!items
            .iter()
            .any(|item| item.get("name").and_then(Value::as_str) == Some("旧镜像")));
        let serialized = Value::Array(items).to_string();
        for secret in [
            "C:/Users",
            "//server/share",
            "/Users/alice",
            "Bearer",
            "secret",
        ] {
            assert!(
                !serialized.contains(secret),
                "leaked {secret}: {serialized}"
            );
        }
    }

    #[test]
    fn workflow_read_views_exclude_raw_text_and_paths() {
        let dir = tempfile::tempdir().unwrap();
        let storage = Storage::open(dir.path()).unwrap();
        storage.doc_put(SAVED_WORKFLOWS, &crate::storage::Doc {
            id: "wf-1".to_string(),
            data: json!({
                "id":"wf-1",
                "name":"/home/alice/private workflow with spaces.json",
                "presetId":"//server/share/preset",
                "workspaceProjectId":"C:/Users/me/workspace with spaces",
                "values":{
                    "flow":"upscale",
                    "positivePrompt":"private prompt",
                    "model":r"C:\Users\secret\model.safetensors",
                    "scale":2
                },
                "results":[{
                    "imageId":"img-1",
                    "record":{"id":"rec-1","title":"private title","summary":"private summary","presetId":"/Users/alice/preset","toolId":"/home/alice/tool","resolution":"/var/private/image with spaces.png","duration":"01:00"},
                    "missingImageIds":["img-2"]
                }],
                "updatedAt": 2
            }).to_string(),
        }).unwrap();

        let items = workflow_items(&storage).unwrap();
        let item = items.first().unwrap();
        assert_eq!(
            safe_workflow_values(&item["values"]),
            json!({"flow":"upscale","model":"[redacted]","scale":2})
        );
        let record = safe_workflow_record(&item["results"][0]["record"]);
        assert!(record.get("title").is_none());
        assert!(record.get("summary").is_none());
        assert!(!record.to_string().contains("private"));
        let serialized = json!({
            "name": safe_text(item["name"].as_str().unwrap()),
            "presetId": safe_text(item["presetId"].as_str().unwrap()),
            "workspaceProjectId": safe_text(item["workspaceProjectId"].as_str().unwrap()),
            "record": record,
        })
        .to_string();
        for secret in [
            "/home/alice",
            "//server/share",
            "C:/Users",
            "/Users/alice",
            "/var/private",
        ] {
            assert!(
                !serialized.contains(secret),
                "leaked {secret}: {serialized}"
            );
        }
    }

    #[test]
    fn diagnostics_summary_redacts_paths_and_secrets() {
        let summary = safe_text(r"Bearer secret C:\Users\me\data.db sk-test token=abc");
        assert_eq!(summary, "[redacted]");
    }

    #[test]
    fn safe_text_handles_slash_paths_and_keeps_technical_ids() {
        for value in [
            "C:/Users/alice/private",
            "//server/share/private",
            "/Users/alice/private",
            "/home/alice/private",
            "/private with spaces/file.png",
            "/Volumes/private/file with spaces.png",
        ] {
            assert_eq!(safe_text(value), "[redacted]", "{value}");
        }
        for value in [
            "550e8400-e29b-41d4-a716-446655440000",
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "wf-abc123",
            "wfi-abc123",
            "builtin:space.commercial-photo",
            "qwen-upscale",
        ] {
            assert_eq!(safe_text(value), value);
        }
    }

    #[tokio::test]
    async fn stop_releases_port_and_allows_restart() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = Router::new().route("/", any(|| async { "ok" }));
        let (shutdown_tx, shutdown_rx) = oneshot::channel();
        let task = tauri::async_runtime::spawn(async move {
            let server = axum::serve(listener, router).with_graceful_shutdown(async {
                let _ = shutdown_rx.await;
            });
            let _ = server.await;
        });
        let mut running = RunningServer {
            shutdown: Some(shutdown_tx),
            task: Some(task),
            port: Some(addr.port()),
            error: None,
        };
        stop_running(&mut running).await;
        assert!(running.port.is_none());
        assert!(tokio::net::TcpListener::bind(addr).await.is_ok());
    }

    #[tokio::test]
    async fn http_checks_auth_and_returns_mcp_images() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let dir = tempfile::tempdir().unwrap();
        let storage = Arc::new(Storage::open(dir.path()).unwrap());
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAQ0KG7QAAAAASUVORK5CYII=";
        storage
            .put_file(
                crate::storage::Kind::Image,
                &FileMeta {
                    id: "sample-image".into(),
                    mime: "image/png".into(),
                    ..FileMeta::default()
                },
                &BASE64.decode(png).unwrap(),
            )
            .unwrap();
        storage
            .doc_put(
                TASKS,
                &crate::storage::Doc {
                    id: "sample-task".into(),
                    data: json!({
                        "id": "sample-task",
                        "status": "done",
                        "outputImages": ["sample-image"],
                    })
                    .to_string(),
                },
            )
            .unwrap();
        let shared = Arc::new(Shared {
            token: Mutex::new("test-token".to_string()),
            write_enabled: AtomicBool::new(false),
            frontend_ready: AtomicBool::new(false),
            audit: Mutex::new(VecDeque::new()),
            pending: Mutex::new(HashMap::new()),
            rate: Mutex::new(VecDeque::new()),
            app: None,
        });
        let router = build_router(storage, shared);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        let url = format!("http://{addr}/mcp");
        let body = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}});

        let missing = client.post(&url).json(&body).send().await.unwrap();
        assert_eq!(missing.status(), StatusCode::UNAUTHORIZED);
        let wrong = client
            .post(&url)
            .bearer_auth("wrong")
            .json(&body)
            .send()
            .await
            .unwrap();
        assert_eq!(wrong.status(), StatusCode::UNAUTHORIZED);
        let origin = client
            .post(&url)
            .bearer_auth("test-token")
            .header("origin", "http://evil.example.com")
            .json(&body)
            .send()
            .await
            .unwrap();
        assert_eq!(origin.status(), StatusCode::FORBIDDEN);
        let allowed = client
            .post(&url)
            .bearer_auth("test-token")
            .json(&body)
            .send()
            .await
            .unwrap();
        assert_ne!(allowed.status(), StatusCode::UNAUTHORIZED);
        assert_ne!(allowed.status(), StatusCode::FORBIDDEN);

        // 真实 HTTP initialize + tools/list
        let init_body = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "1.0.0" },
            },
        });
        let init = client
            .post(&url)
            .bearer_auth("test-token")
            .header("accept", "application/json, text/event-stream")
            .json(&init_body)
            .send()
            .await
            .unwrap();
        assert!(init.status().is_success());
        let session = init
            .headers()
            .get("mcp-session-id")
            .and_then(|value| value.to_str().ok())
            .unwrap_or("")
            .to_string();
        let init_text = init.text().await.unwrap();
        assert!(init_text.contains("serverInfo"));
        let list_body = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}});
        let list = client
            .post(&url)
            .bearer_auth("test-token")
            .header("accept", "application/json, text/event-stream")
            .header("mcp-session-id", &session)
            .json(&list_body)
            .send()
            .await
            .unwrap();
        assert!(list.status().is_success());
        let list_text = list.text().await.unwrap();
        assert!(list_text.contains("task.list"));
        assert!(!list_text.contains("sk-"));

        let get = client
            .post(&url)
            .bearer_auth("test-token")
            .header("accept", "application/json, text/event-stream")
            .header("mcp-session-id", &session)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "task.get",
                    "arguments": {"id": "sample-task", "includeImages": true},
                },
            }))
            .send()
            .await
            .unwrap();
        assert!(get.status().is_success());
        let body = get.text().await.unwrap();
        let event = body
            .lines()
            .filter_map(|line| line.strip_prefix("data:"))
            .filter_map(|data| serde_json::from_str::<Value>(data.trim()).ok())
            .find(|event| event["id"] == 3)
            .or_else(|| serde_json::from_str(&body).ok())
            .expect("task.get JSON-RPC response");
        assert_eq!(
            event["result"]["content"][1],
            json!({"type": "image", "mimeType": "image/png", "data": png}),
        );
    }
}
