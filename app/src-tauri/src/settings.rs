use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// 配置目录：协议里 endpoint.json 也放这里
pub fn config_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("clawd-pet"))
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Settings {
    /// 像素倍数 2/3/4
    pub scale: u8,
    /// 安静模式：忽略所有 AI 事件
    pub quiet: bool,
    /// 台面：允许站到屏幕上的横条（窗口上沿等）上。会定时读取脚附近一小条屏幕的色块，不存不发
    pub ledges: bool,
    /// 自己跳上跳下（依赖 ledges）
    pub climb: bool,
    /// 显示工作内容：AI 事件带来的文件名、命令等小标签。共享屏幕时可关
    pub details: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { scale: 3, quiet: false, ledges: true, climb: true, details: true }
    }
}

impl Settings {
    pub fn load() -> Self {
        let mut s: Settings = config_dir()
            .and_then(|d| std::fs::read_to_string(d.join("settings.json")).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        // 手改坏了的值不信
        if !(2..=4).contains(&s.scale) {
            s.scale = 3;
        }
        s
    }

    pub fn save(&self) {
        if let Some(dir) = config_dir() {
            let _ = std::fs::create_dir_all(&dir);
            if let Ok(t) = serde_json::to_string_pretty(self) {
                let _ = std::fs::write(dir.join("settings.json"), t);
            }
        }
    }
}

/// 各线程共享的状态：设置、以及“用户刚拖进来的路径”白名单
pub struct Shared {
    pub settings: Mutex<Settings>,
    pub dropped: Mutex<HashSet<PathBuf>>,
}

impl Shared {
    pub fn new(s: Settings) -> Self {
        Shared { settings: Mutex::new(s), dropped: Mutex::new(HashSet::new()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_settings_file_without_details_defaults_to_on() {
        let s: Settings = serde_json::from_str(r#"{"scale":2,"quiet":true}"#).unwrap();
        assert!(s.details && s.climb && s.ledges);
        assert_eq!(s.scale, 2);
        let off: Settings = serde_json::from_str(r#"{"details":false}"#).unwrap();
        assert!(!off.details);
    }
}
