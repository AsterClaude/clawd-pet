use std::path::PathBuf;

use crate::i18n::texts;
use crate::settings::Shared;

/// 白名单上限：用户不会一次拖几百个；超了说明有人在刷，整体清空重来
const MAX_REMEMBERED: usize = 200;

pub fn remember(shared: &Shared, paths: &[PathBuf]) {
    let mut set = shared.dropped.lock().unwrap();
    if set.len() + paths.len() > MAX_REMEMBERED {
        set.clear();
    }
    for p in paths {
        set.insert(p.clone());
    }
}

pub fn discard(shared: &Shared, paths: &[String]) {
    let mut set = shared.dropped.lock().unwrap();
    for p in paths {
        set.remove(&PathBuf::from(p));
    }
}

/// 这批路径里哪些是文件夹（只回答“刚拖来的”路径；符号链接按链接本身算，不当文件夹）。
/// 仅供前端气泡措辞用，不影响删除行为。
pub fn dropped_kinds(shared: &Shared, paths: &[String]) -> Vec<bool> {
    let set = shared.dropped.lock().unwrap();
    paths
        .iter()
        .map(|p| {
            let pb = PathBuf::from(p);
            set.contains(&pb)
                && std::fs::symlink_metadata(&pb)
                    .map(|m| m.is_dir())
                    .unwrap_or(false)
        })
        .collect()
}

pub fn trash_dropped(shared: &Shared, path: &str) -> Result<(), String> {
    let p = PathBuf::from(path);
    // 先摘掉再删：一个路径只能用一次，失败了也不能重放
    let allowed = shared.dropped.lock().unwrap().remove(&p);
    if !allowed {
        return Err(texts().err_not_dropped.into());
    }
    if std::fs::symlink_metadata(&p).is_err() {
        return Err(texts().err_gone.into());
    }
    // trash::delete 只会移进回收站，失败就是失败，不会退化成永久删除
    trash::delete(&p).map_err(|e| short_reason(&e))
}

/// 把系统错误压成一句气泡放得下的话
fn short_reason(e: &trash::Error) -> String {
    if let trash::Error::Os { code, .. } = e {
        // Windows: 5 拒绝访问，32/33 被其他进程占用
        match *code {
            5 | 13 => return texts().err_denied.into(),
            32 | 33 => return texts().err_busy.into(),
            _ => {}
        }
    }
    let msg = e.to_string().to_lowercase();
    if msg.contains("denied") || msg.contains("permission") {
        texts().err_denied.into()
    } else if msg.contains("being used") || msg.contains("busy") || msg.contains("sharing") {
        texts().err_busy.into()
    } else {
        texts().err_trash.into()
    }
}
