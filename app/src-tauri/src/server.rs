// 本机事件服务：协议见 docs/PROTOCOL.md。
// 只收不回，所有字符串都当不可信输入：截断、去控制字符、只挑认识的字段转给前端。
use std::io::Read;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use rand::Rng;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::settings::{config_dir, Shared};

const MAX_BODY: usize = 4096;
/// 同时处理的请求上限：慢客户端只会占自己的线程，但也别让它无限开
const MAX_INFLIGHT: usize = 16;

fn endpoint_file() -> Option<std::path::PathBuf> {
    config_dir().map(|d| d.join("endpoint.json"))
}

/// 只删自己写的那份：别的实例（或崩溃后重启的新实例）写的不动
pub fn remove_endpoint() {
    if let Some(f) = endpoint_file() {
        let mine = std::fs::read_to_string(&f)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .map(|v| v["pid"].as_u64() == Some(std::process::id() as u64))
            .unwrap_or(false);
        if mine {
            let _ = std::fs::remove_file(f);
        }
    }
}

fn make_token() -> String {
    let mut rng = rand::thread_rng();
    (0..32).map(|_| std::char::from_digit(rng.gen_range(0..16), 16).unwrap()).collect()
}

pub fn start(app: AppHandle, shared: Arc<Shared>) {
    let server = match Server::http("127.0.0.1:0") {
        Ok(s) => s,
        Err(e) => {
            eprintln!("事件服务启动失败：{e}");
            return;
        }
    };
    let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
    let token = make_token();

    if let Some(dir) = config_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let body = json!({ "v": 1, "port": port, "token": token, "pid": std::process::id() });
        // 先写临时文件再改名，插件读到的永远是完整 JSON；
        // 个别环境（配置目录被重定向等）改名会失败（实测 os error 17），那就直接写
        let dst = dir.join("endpoint.json");
        let tmp = dir.join("endpoint.json.tmp");
        let ok = std::fs::write(&tmp, body.to_string()).and_then(|_| std::fs::rename(&tmp, &dst)).is_ok();
        if !ok {
            let _ = std::fs::remove_file(&tmp);
            if let Err(e) = std::fs::write(&dst, body.to_string()) {
                eprintln!("写 endpoint.json 失败：{e}");
            }
        }
    }

    let inflight = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        for req in server.incoming_requests() {
            if inflight.load(Ordering::SeqCst) >= MAX_INFLIGHT {
                let _ = req.respond(Response::empty(503));
                continue;
            }
            inflight.fetch_add(1, Ordering::SeqCst);
            let (app, shared, token, inflight) =
                (app.clone(), shared.clone(), token.clone(), inflight.clone());
            std::thread::spawn(move || {
                handle(req, &app, &shared, &token);
                inflight.fetch_sub(1, Ordering::SeqCst);
            });
        }
    });
}

fn handle(mut req: Request, app: &AppHandle, shared: &Shared, token: &str) {
    let url = req.url().split('?').next().unwrap_or("").to_string();
    match (req.method(), url.as_str()) {
        (Method::Get, "/health") => {
            let _ = req.respond(Response::from_string("ok"));
        }
        (Method::Post, "/event") => {
            let code = post_event(&mut req, app, shared, token);
            let _ = req.respond(Response::empty(code));
        }
        _ => {
            let _ = req.respond(Response::empty(404));
        }
    }
}

fn post_event(req: &mut Request, app: &AppHandle, shared: &Shared, token: &str) -> u16 {
    let auth_ok = req
        .headers()
        .iter()
        .find(|h: &&Header| h.field.equiv("Authorization"))
        .map(|h| ct_eq(h.value.as_str().as_bytes(), format!("Bearer {token}").as_bytes()))
        .unwrap_or(false);
    if !auth_ok {
        return 401;
    }
    // 读到 MAX_BODY+1 字节：多出一个就说明超限。超限时把剩下的（最多 1MB）读掉再回 400，
    // 否则客户端还在发送时我们就关连接，它会收到 ECONNRESET 而不是 400
    let mut buf = Vec::new();
    let reader = req.as_reader();
    let mut limited = reader.take(MAX_BODY as u64 + 1);
    if limited.read_to_end(&mut buf).is_err() {
        return 400;
    }
    if buf.len() > MAX_BODY {
        let _ = std::io::copy(&mut req.as_reader().take(1 << 20), &mut std::io::sink());
        return 400;
    }
    let Ok(v) = serde_json::from_slice::<Value>(&buf) else { return 400 };
    if v["v"].as_i64() != Some(1) || !v["kind"].is_string() {
        return 400;
    }
    // 安静模式：照常回 204（对插件来说成功），只是不转给前端
    if shared.settings.lock().unwrap().quiet {
        return 204;
    }
    if let Some(clean) = sanitize(&v) {
        let _ = app.emit("pet-event", clean);
    }
    204
}

/// 常数时间比较，防止通过响应时间猜 token
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn clean_str(v: &Value, max_chars: usize) -> Option<String> {
    let s = v.as_str()?;
    let t: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(max_chars)
        .collect();
    let t = t.trim().to_string();
    if t.is_empty() { None } else { Some(t) }
}

/// 只留认识的字段并截断；未知 kind 直接丢弃
fn sanitize(v: &Value) -> Option<Value> {
    let kind = clean_str(&v["kind"], 16)?;
    let mut o = Map::new();
    o.insert("kind".into(), Value::String(kind.clone()));
    let mut put = |key: &str, max: usize| {
        if let Some(s) = clean_str(&v[key], max) {
            o.insert(key.into(), Value::String(s));
        }
    };
    match kind.as_str() {
        "tool" => {
            put("action", 16);
            put("target", 80);
            put("tool", 40);
            put("session", 16);
        }
        "fail" => {
            put("tool", 40);
            put("session", 16);
        }
        "notify" => {
            put("type", 24);
            put("session", 16);
        }
        "say" => put("text", 80),
        "emote" => put("move", 24),
        _ => return None,
    }
    Some(Value::Object(o))
}

