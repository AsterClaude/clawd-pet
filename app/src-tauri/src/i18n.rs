// 给用户看的文字（托盘菜单、删除失败的气泡）的中英两套。
// 规则和前端 logic.js 的 STRINGS 一样：系统语言 zh 开头用中文，其他一律英文。
// 日志（eprintln）不走这里，仍然只用中文。
pub struct Texts {
    pub size_title: &'static str,
    pub size_small: &'static str,
    pub size_medium: &'static str,
    pub size_large: &'static str,
    pub quiet: &'static str,
    pub ledges: &'static str,
    pub climb: &'static str,
    pub details: &'static str,
    pub quit: &'static str,
    pub err_not_dropped: &'static str,
    pub err_gone: &'static str,
    pub err_denied: &'static str,
    pub err_busy: &'static str,
    pub err_trash: &'static str,
}

const ZH: Texts = Texts {
    size_title: "大小",
    size_small: "小",
    size_medium: "中",
    size_large: "大",
    quiet: "安静模式",
    ledges: "站到横条上",
    climb: "自己跳上跳下",
    details: "显示工作内容",
    quit: "退出",
    err_not_dropped: "这个文件不是你刚拖来的",
    err_gone: "文件已经不在了",
    err_denied: "没有权限",
    err_busy: "文件被占用",
    err_trash: "移不进回收站",
};

// 英文的错误文字会被气泡截到 16 个字符（pet.js 里的 slice(0, 16)），所以都写得短
const EN: Texts = Texts {
    size_title: "Size",
    size_small: "Small",
    size_medium: "Medium",
    size_large: "Large",
    quiet: "Quiet mode",
    ledges: "Perch on ledges",
    climb: "Jump up and down",
    details: "Show work details",
    quit: "Quit",
    err_not_dropped: "Not dropped here",
    err_gone: "Already gone",
    err_denied: "No permission",
    err_busy: "File in use",
    err_trash: "Can't trash it",
};

fn is_zh() -> bool {
    sys_locale::get_locale()
        .map(|l| l.to_ascii_lowercase().starts_with("zh"))
        .unwrap_or(false)
}

pub fn texts() -> &'static Texts {
    if is_zh() { &ZH } else { &EN }
}
