// Clawd 桌宠的 Rust 端：窗口外壳、托盘、本机事件服务、受限的“移进回收站”命令。
// 前端（ui/）负责所有动画和交互，这里只做前端做不了、或必须由可信端把关的事。
mod i18n;
mod ledges;
mod server;
mod settings;
mod trashing;
#[cfg(windows)]
mod webdrop;

use std::sync::Arc;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{DragDropEvent, Emitter, Manager, RunEvent, WindowEvent};

use settings::{Settings, Shared};

#[tauri::command]
fn get_settings(shared: tauri::State<'_, Arc<Shared>>) -> Settings {
    shared.settings.lock().unwrap().clone()
}

/// 前端拒绝了某批拖入的文件（超过 20 个、或正忙）时，把它们从白名单里撤掉。
#[tauri::command]
fn discard_dropped(paths: Vec<String>, shared: tauri::State<'_, Arc<Shared>>) {
    trashing::discard(&shared, &paths);
}

/// 拖进来的路径里哪些是文件夹，顺序与入参一致；用于气泡里标出“文件夹”。
#[tauri::command]
fn dropped_kinds(paths: Vec<String>, shared: tauri::State<'_, Arc<Shared>>) -> Vec<bool> {
    trashing::dropped_kinds(&shared, &paths)
}

/// 唯一的删除入口：只接受“用户刚拖进窗口”的路径，且只用回收站，绝不永久删除。
/// async：trash 会阻塞（Windows 上要走 Shell），同步命令会卡住主线程。
#[tauri::command]
async fn trash_dropped(
    path: String,
    shared: tauri::State<'_, Arc<Shared>>,
) -> Result<(), String> {
    trashing::trash_dropped(&shared, &path)
}

/// 扫一条屏幕上的台面（物理像素，见 ledges.rs）。async：GDI 拷屏会阻塞，不能占主线程。
/// 区域大小、坐标全由前端给；这里只读不写，结果只有几条线段。
#[tauri::command]
#[allow(clippy::too_many_arguments)] // 对应前端 invoke 的扁平参数
async fn scan_ledges(
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    min_len: i32,
    clear: i32,
    ctx: i32,
    mask: Option<[i32; 4]>,
) -> Result<Vec<ledges::Ledge>, String> {
    ledges::scan(x, y, w, h, min_len, clear, ctx, mask)
}

// 菜单文字在 i18n.rs，这里只放菜单项 id 和对应的像素倍数
const SIZES: [(&str, u8); 3] = [("size-2", 2), ("size-3", 3), ("size-4", 4)];

pub fn run() {
    let shared = Arc::new(Shared::new(Settings::load()));
    let shared_for_events = shared.clone();
    let shared_for_setup = shared.clone();

    let app = tauri::Builder::default()
        // 再开一次只把已有的提到前面
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_always_on_top(true);
                let _ = w.set_focus();
            }
        }))
        .manage(shared)
        .invoke_handler(tauri::generate_handler![get_settings, discard_dropped, dropped_kinds, trash_dropped, scan_ledges])
        .on_window_event(move |_window, event| {
            // 白名单在可信端自己记（Windows 走 webdrop.rs，这里是其他系统）：前端传来的路径必须出现在这里才会被删
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                trashing::remember(&shared_for_events, paths);
            }
        })
        .setup(move |app| {
            let shared = shared_for_setup.clone();
            // 窗口在代码里建（配置里 create:false）：Windows 上要关掉 Tauri 的拖放处理，
            // 改由 WebView2 自己接文件（原因见 webdrop.rs）；其他系统照旧用 Tauri 的拖放事件。
            let cfg = app.config().app.windows.iter().find(|w| w.label == "main").cloned().expect("缺少 main 窗口配置");
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &cfg)?;
            #[cfg(windows)]
            let builder = builder.disable_drag_drop_handler();
            let _win = builder.build()?;
            #[cfg(windows)]
            webdrop::attach(&_win, shared.clone())?;
            build_tray(app.handle(), &shared)?;
            server::start(app.handle().clone(), shared.clone());

            // 前端正常会自己 show；万一脚本出错，3 秒后兜底显示，免得用户以为没启动
            if let Some(w) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let _ = w.show();
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("创建应用失败");

    app.run(|_app, event| {
        // 托盘退出、系统关机等正常路径都会走到 Exit
        if let RunEvent::Exit = event {
            server::remove_endpoint();
        }
    });
}

fn build_tray(app: &tauri::AppHandle, shared: &Arc<Shared>) -> tauri::Result<()> {
    let cur = shared.settings.lock().unwrap().clone();
    let tx = i18n::texts();
    let labels = [tx.size_small, tx.size_medium, tx.size_large];

    let mut size_items = Vec::new();
    for (&(id, k), text) in SIZES.iter().zip(labels) {
        size_items.push(CheckMenuItem::with_id(app, id, text, true, cur.scale == k, None::<&str>)?);
    }
    let quiet = CheckMenuItem::with_id(app, "quiet", tx.quiet, true, cur.quiet, None::<&str>)?;
    let ledges = CheckMenuItem::with_id(app, "ledges", tx.ledges, true, cur.ledges, None::<&str>)?;
    let climb = CheckMenuItem::with_id(app, "climb", tx.climb, cur.ledges, cur.climb, None::<&str>)?;
    let details = CheckMenuItem::with_id(app, "details", tx.details, true, cur.details, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", tx.quit, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let title = MenuItem::with_id(app, "title", tx.size_title, false, None::<&str>)?;

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&title];
    for it in &size_items {
        items.push(it);
    }
    items.push(&sep);
    items.push(&quiet);
    items.push(&ledges);
    items.push(&climb);
    items.push(&details);
    items.push(&sep2);
    items.push(&quit);
    let menu = Menu::with_items(app, &items)?;

    let shared = shared.clone();
    let quiet_c = quiet.clone();
    let ledges_c = ledges.clone();
    let climb_c = climb.clone();
    let details_c = details.clone();
    let mut builder = TrayIconBuilder::new()
        .tooltip("Clawd Pet")
        .menu(&menu)
        .on_menu_event(move |app, ev| {
            let id = ev.id().as_ref();
            if id == "quit" {
                // exit 会触发 RunEvent::Exit，endpoint.json 在那里删
                app.exit(0);
            } else if id == "quiet" {
                let on = quiet_c.is_checked().unwrap_or(false);
                let snap = {
                    let mut s = shared.settings.lock().unwrap();
                    s.quiet = on;
                    s.clone()
                };
                snap.save();
                let _ = app.emit("settings-changed", snap);
            } else if id == "ledges" {
                let on = ledges_c.is_checked().unwrap_or(true);
                let snap = {
                    let mut s = shared.settings.lock().unwrap();
                    s.ledges = on;
                    s.clone()
                };
                let _ = climb_c.set_enabled(on);   // 自己跳依赖台面：台面关了就灰掉
                snap.save();
                let _ = app.emit("settings-changed", snap);
            } else if id == "details" {
                let on = details_c.is_checked().unwrap_or(true);
                let snap = {
                    let mut s = shared.settings.lock().unwrap();
                    s.details = on;
                    s.clone()
                };
                snap.save();
                let _ = app.emit("settings-changed", snap);
            } else if id == "climb" {
                let on = climb_c.is_checked().unwrap_or(true);
                let snap = {
                    let mut s = shared.settings.lock().unwrap();
                    s.climb = on;
                    s.clone()
                };
                snap.save();
                let _ = app.emit("settings-changed", snap);
            } else if let Some((_, k)) = SIZES.iter().find(|(sid, _)| *sid == id) {
                // CheckMenuItem 点一下会自己翻转，单选要手动对齐
                for ((sid, sk), item) in SIZES.iter().zip(size_items.iter()) {
                    let _ = item.set_checked(sid == &id && sk == k);
                }
                let snap = {
                    let mut s = shared.settings.lock().unwrap();
                    s.scale = *k;
                    s.clone()
                };
                snap.save();
                let _ = app.emit("settings-changed", snap);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
