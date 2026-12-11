// Windows 上的文件拖放：交给 WebView2 自己接，再把路径要过来。
//
// 为什么不用 Tauri 自带的拖放事件：WebView2 显示内容的子窗口属于它的浏览器进程，
// 而 OLE 拖放只认光标下那个窗口自己注册的目标，不会往上找到我们进程里父窗口的目标。
// wry/tao 只能在本进程的窗口上注册，于是文件拖上来只有一个禁止标记，什么事件也没有。
//
// 这里的做法：Tauri 的拖放处理关掉（lib.rs 建窗处），WebView2 自己接住拖放；
// 网页在 drop 时用 chrome.webview.postMessageWithAdditionalObjects 把 File 对象交过来，
// 这里从 ICoreWebView2File 读出真实路径，记进白名单，再发 files-dropped 给前端。
// 网页造不出指向任意路径的 File 对象（WebView2 只放行磁盘上真有的、用户给的文件），
// 所以“只删用户亲手拖进来的东西”这条边界不变。
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{Emitter, WebviewWindow};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs,
    ICoreWebView2WebMessageReceivedEventArgs2,
};
use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
use windows_core::{Interface, PWSTR};

use crate::settings::Shared;
use crate::trashing;

/// 网页发来的消息正文，与 pet.js 里的一致。
/// 必须是字符串：wry 先注册的处理器只读字符串消息，读对象会报错，而 WebView2 会因此不再调用后面的处理器
/// （实测对象消息到不了这里）。代价是 Tauri 的 postMessage IPC 也会收到它、解析失败，在开发者控制台打一行 JSON error，用户看不到。
const MARK: &str = "clawd-drop";
/// 一次最多收这么多个路径；前端自己的上限更小（MAX_FILES），这里只防异常输入
const MAX_PATHS: u32 = 100;

pub fn attach(win: &WebviewWindow, shared: Arc<Shared>) -> tauri::Result<()> {
    let target = win.clone();
    win.with_webview(move |pw| unsafe {
        let Ok(core) = pw.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            // 总是返回 Ok：返回错误会挡住排在后面的处理器
            let Some(args) = args else { return Ok(()) };
            let paths = dropped_paths(&args).unwrap_or_default();
            if !paths.is_empty() {
                trashing::remember(&shared, &paths);
                let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                let _ = target.emit_to(target.label(), "files-dropped", list);
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    })
}

/// 只处理我们自己页面发来的拖放消息；其余消息（包括 Tauri 自己的 IPC）一律不管。
unsafe fn dropped_paths(args: &ICoreWebView2WebMessageReceivedEventArgs) -> windows_core::Result<Vec<PathBuf>> {
    let mut src = PWSTR::null();
    args.Source(&mut src)?;
    let src = take_pwstr(src);
    if !(src.starts_with("http://tauri.localhost/") || src.starts_with("https://tauri.localhost/")) {
        return Ok(Vec::new());
    }
    let mut msg = PWSTR::null();
    if args.TryGetWebMessageAsString(&mut msg).is_err() || take_pwstr(msg) != MARK {
        return Ok(Vec::new());
    }

    let objs = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>()?.AdditionalObjects()?;
    let mut n = 0u32;
    objs.Count(&mut n)?;
    let mut out = Vec::new();
    for i in 0..n.min(MAX_PATHS) {
        let Ok(file) = objs.GetValueAtIndex(i).and_then(|o| o.cast::<ICoreWebView2File>()) else { continue };
        let mut p = PWSTR::null();
        if file.Path(&mut p).is_ok() {
            let s = take_pwstr(p);
            if !s.is_empty() {
                out.push(PathBuf::from(s));
            }
        }
    }
    Ok(out)
}
