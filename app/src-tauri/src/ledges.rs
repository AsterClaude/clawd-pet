// 台面：在屏幕上找“够长的横向反差边”（窗口上沿、任务栏、网页里的横线……），让 Clawd 能站上去。
//
// 这是“色块检测”，不是截屏：前端只给一条很窄的带（脚附近，物理像素），这里用 GDI 把那一条
// 横向缩成 BLOCK 像素一个色块（竖向保持原样，否则脚会悬空或陷进去），再在这张小图上逐行找
// 上下两行颜色差得多、且连续够长的一段，返回这些段的位置。
// 缩出来的小图只在这次调用的内存里用一下，不存盘、不发到任何地方，函数返回前就释放。
//
// Clawd 自己的窗口也会被扫进来（透明窗口照样会被 GDI 拷到），所以前端会传一个 mask：
// 它脚下那一小块算“看不见”，既不算边也不打断一段边，免得把自己的腿当成台阶。
use serde::Serialize;

/// 一段台面（物理像素，屏幕坐标）：y 是台面第一行，x0..x1 左闭右开。
/// open0 / open1：这一头挨着看不见的区域（mask）或扫描区边界，真正的端点可能更远。
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Ledge {
    pub y: i32,
    pub x0: i32,
    pub x1: i32,
    pub open0: bool,
    pub open1: bool,
    /// 朝向判定认为这是某个块的下沿：只有“落下时选落点”要跳过它；已经站着的台面不看这个标记
    /// （落下扫描和站着扫描的区域不同，主色可能不同，让朝向去决定“台面还在不在”会来回振荡）
    pub bottom: bool,
}

/// 区域内的矩形（像素坐标，相对扫描区左上角）
#[derive(Clone, Copy, Debug)]
pub struct Mask {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

/// 上下两行任一颜色通道差到这么多才算一条边。深色界面里输入框的边框、标题栏分隔线只差 20 多，
/// 再高就扫不到；放低以后靠下面的均匀、上方留空、朝向三条规则把文字和块的下沿挡住。
pub const THRESH: i32 = 20;
/// 一段边中间允许断开的像素数（抗锯齿、虚线）
const GAP: usize = 3;
/// 看得见的部分里，至少七成像素得是边
const FILL_NUM: usize = 7;
const FILL_DEN: usize = 10;
/// 一次最多扫这么大，防止前端传错把整块大屏拷来拷去
pub const MAX_SIDE: i32 = 4096;
/// 横向每多少物理像素缩成一个色块。台面是长横条，横向粗一点不影响；竖向不缩，脚才踩得准
pub const BLOCK: i32 = 4;
/// 表面均匀：边这一行里，和中位数颜色相差不超过这么多的列才算“同一块表面”
const UNI_TOL: i32 = 24;
/// 这样的列至少占 3/4，才算台面。文字的边一格墨一格空，色块化之后明暗不一，靠这条排除
const UNI_NUM: usize = 3;
const UNI_DEN: usize = 4;
/// 上方留空：边上面第 2、3 行（第 1 行常是抗锯齿的过渡行，不看）也得均匀，那是 Clawd 站着的空间；
/// 紧挨在文字下面的空白行因此不算
const FREE_ROWS: [usize; 2] = [2, 3];
/// 朝向：往上找“和台面表面同色”的行（差不超过这么多、且 3/4 的列都近）。上面有厚度 ≥ clear 的同色区域，
/// 说明这条边是一个块的下沿（块坐在这片底色上），站不了；隔着薄线再见到同色（两条线中间隔开）不算
const ORI_TOL: i32 = 12;
/// 朝向规则只在台面表面色接近区域的主色（背景）时才拒绝：块坐在背景上，下沿的下方才是背景；
/// 而“同色块 / 隔一段别的颜色 / 又一个同色块”（气泡、列表行、重复的卡片）里，第二块的上沿
/// 看起来和“背景上的块的下沿”一模一样，只有背景色能区分
const BG_TOL: i32 = 16;
/// 被上面 clear 行内的候选盖住至少一半（1/2）长度，就算同一个块，压掉
const COVER_NUM: usize = 1;
const COVER_DEN: usize = 2;

#[derive(Clone, Copy, PartialEq)]
enum Px {
    Edge,
    Flat,
    Unknown,
}

struct Run {
    start: usize,
    last: usize,
    edges: usize,
    unknown: usize,
    unk_at_last: usize,
    gap: usize,
    unk_after_last: bool,
    open0: bool,
}

/// 在 BGRA（自上而下、每行 w*4 字节）的像素里找台面，坐标相对区域左上角。
/// 规则（块的上沿能站，下沿不能；文字永远不能）：
/// 1. 候选：边要够长够密；
/// 2. 表面均匀：边这一行的颜色和中位数相近的列占 3/4（排除文字）；
/// 3. 上方留空：边上面第 2、3 行也均匀（排除紧贴在文字下面的空白行）；
/// 4. 朝向：往上若有厚度 ≥ clear 的同色底，且这个颜色就是区域的主色（背景），这条边是块的下沿：照样返回，
///    但标 bottom（前端选落点时跳过，站着的不看它）。
///    表面色不是背景的（重复的同色块的第二块）保留。块比上下文还高时看不到顶，它的下沿会被当成台面，这是接受的；
/// 5. 合块：紧挨着的边（上面 clear 行内、重叠过半）算同一个块，只有最上面那条能站，隔开的各算各的。
///    所有候选（含不合格的）都会压它下面紧挨着的边，所以一行字的下沿也不会冒出来。
///
/// 前 top 行只是上下文（给 3、4 条看上方用），不输出。clear 至少按 2 算：一条边会在相邻两行各触发一次。
pub fn find_ledges(px: &[u8], w: usize, h: usize, min_len: usize, clear: usize, top: usize, mask: Option<Mask>) -> Vec<Ledge> {
    let clear = clear.max(2) as i32;
    // (候选, 是不是台面, 是不是被压的)
    let mut out: Vec<(Ledge, bool, bool)> = Vec::new();
    if w == 0 || h < 3 || px.len() < w * h * 4 {
        return Vec::new();
    }
    let min_len = min_len.max(1);
    let at = |x: usize, y: usize| {
        let i = (y * w + x) * 4;
        [px[i] as i32, px[i + 1] as i32, px[i + 2] as i32]
    };
    let diff = |a: [i32; 3], b: [i32; 3]| (a[0] - b[0]).abs().max((a[1] - b[1]).abs()).max((a[2] - b[2]).abs());
    let masked = |x: usize, y: usize| mask.is_some_and(|m| x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
    // 一行里 [s, l] 中非 mask 的像素；全被遮住是空
    let row_cols = |r: usize, s: usize, l: usize| -> Vec<[i32; 3]> { (s..=l).filter(|&x| !masked(x, r)).map(|x| at(x, r)).collect() };
    let median = |cols: &[[i32; 3]]| -> [i32; 3] {
        let med = |c: usize| {
            let mut v: Vec<i32> = cols.iter().map(|p| p[c]).collect();
            v.sort_unstable();
            v[v.len() / 2]
        };
        [med(0), med(1), med(2)]
    };
    let uniform_cols = |cols: &[[i32; 3]]| {
        let m = median(cols);
        cols.iter().filter(|&&p| diff(p, m) <= UNI_TOL).count() * UNI_DEN >= cols.len() * UNI_NUM
    };
    // 区域主色：4 位量化的直方图取众数，再取该桶的平均色（跳过 mask，隔行隔列抽样）。懒算，只有走到朝向判定才算。
    // ctx 行让区域大半在桌宠上方，所以站着和落下两次扫描的主色基本一致
    let bg_cell: std::cell::OnceCell<Option<[i32; 3]>> = std::cell::OnceCell::new();
    let background = || -> Option<[i32; 3]> {
        *bg_cell.get_or_init(|| {
            let mut bins = vec![(0usize, [0i64; 3]); 4096];
            for y in (0..h).step_by(2) {
                for x in (0..w).step_by(2) {
                    if masked(x, y) {
                        continue;
                    }
                    let p = at(x, y);
                    let b = &mut bins[((p[0] >> 4) << 8 | (p[1] >> 4) << 4 | (p[2] >> 4)) as usize];
                    b.0 += 1;
                    for (sum, v) in b.1.iter_mut().zip(p) {
                        *sum += v as i64;
                    }
                }
            }
            bins.iter().max_by_key(|b| b.0).filter(|b| b.0 > 0).map(|b| [(b.1[0] / b.0 as i64) as i32, (b.1[1] / b.0 as i64) as i32, (b.1[2] / b.0 as i64) as i32])
        })
    };
    let classify = |x: usize, y: usize| {
        if masked(x, y) || masked(x, y - 1) || masked(x, y - 2) {
            return Px::Unknown;
        }
        let p = at(x, y);
        // 和上一行、上两行都比：软一点的边（阴影、抗锯齿）摊在两行上也能抓到
        if diff(p, at(x, y - 1)).max(diff(p, at(x, y - 2))) >= THRESH { Px::Edge } else { Px::Flat }
    };

    for y in 2..h {
        let mut run: Option<Run> = None;
        let mut last_unknown: Option<usize> = None;
        let close = |r: Run, at_end: bool, out: &mut Vec<(Ledge, bool, bool)>| {
            let len = r.last - r.start + 1;
            let known = len - r.unk_at_last;
            if len < min_len || known * 2 < min_len || r.edges * FILL_DEN < known * FILL_NUM {
                return;
            }
            let mut l = Ledge {
                y: y as i32,
                x0: r.start as i32,
                x1: r.last as i32 + 1,
                open0: r.open0,
                open1: r.unk_after_last || (at_end && w - 1 - r.last <= GAP),
                bottom: false,
            };
            // 上面 clear 行内已有候选盖住它一半以上：同一个块的下沿，不要。被压的也记下来，但只挡紧下方 2 行
            // （一条边会在相邻两行触发），不再用完整的 clear 窗口去压别人，否则会连环误压隔开的真边
            let len_px = (l.x1 - l.x0).max(1);
            let covered = out.iter().rev().take_while(|(k, _, _)| k.y >= l.y - clear).any(|(k, _, sup)| {
                if *sup && k.y < l.y - 2 {
                    return false;
                }
                let ov = k.x1.min(l.x1) - k.x0.max(l.x0);
                ov > 0 && (ov as usize) * COVER_DEN >= (len_px as usize) * COVER_NUM
            });
            if covered {
                out.push((l, false, true));
                return;
            }
            let cols = row_cols(y, r.start, r.last);
            let mut ok = !cols.is_empty() && uniform_cols(&cols);
            // 上方留空：看不到的行（区域顶上）、被 mask 全遮住的行不否决
            if ok {
                ok = FREE_ROWS.iter().all(|&d| {
                    if d > y {
                        return true;
                    }
                    let above = row_cols(y - d, r.start, r.last);
                    above.is_empty() || uniform_cols(&above)
                });
            }
            // 朝向：往上数连续“和表面同色”的行，够 clear 行厚就是某个块的下沿
            if ok {
                let cb = median(&cols);
                let step = ((r.last - r.start + 1) / 64).max(1);
                let mut thick = 0;
                for ry in (0..y).rev() {
                    let (mut n, mut near) = (0usize, 0usize);
                    let mut x = r.start;
                    while x <= r.last {
                        if !masked(x, ry) {
                            n += 1;
                            if diff(at(x, ry), cb) <= ORI_TOL {
                                near += 1;
                            }
                        }
                        x += step;
                    }
                    if n > 0 && near * UNI_DEN >= n * UNI_NUM {
                        thick += 1;
                        if thick >= clear as usize {
                            l.bottom = background().is_some_and(|bg| diff(cb, bg) <= BG_TOL);
                            break;
                        }
                    } else {
                        thick = 0;
                    }
                }
            }
            out.push((l, ok, false));
        };
        for x in 0..=w {
            if x == w {
                if let Some(r) = run.take() {
                    close(r, true, &mut out);
                }
                break;
            }
            match classify(x, y) {
                Px::Unknown => {
                    last_unknown = Some(x);
                    if let Some(r) = run.as_mut() {
                        r.unknown += 1;
                        r.unk_after_last = true;
                    }
                }
                Px::Edge => match run.as_mut() {
                    Some(r) => {
                        r.edges += 1;
                        r.last = x;
                        r.unk_at_last = r.unknown;
                        r.gap = 0;
                        r.unk_after_last = false;
                    }
                    None => {
                        let open0 = x == 0 || last_unknown.is_some_and(|u| x - u <= GAP + 1);
                        run = Some(Run { start: x, last: x, edges: 1, unknown: 0, unk_at_last: 0, gap: 0, unk_after_last: false, open0 });
                    }
                },
                Px::Flat => {
                    if let Some(r) = run.as_mut() {
                        r.gap += 1;
                        if r.gap > GAP {
                            let r = run.take().unwrap();
                            close(r, false, &mut out);
                        }
                    }
                }
            }
        }
    }
    out.into_iter().filter(|(l, ok, _)| *ok && l.y >= top as i32).map(|(l, _, _)| l).collect()
}

/// 扫屏幕上的一块（物理像素）。mask 是屏幕坐标的 [x, y, w, h]，会裁到区域里。
/// 只返回 y 以下的台面；上方 ctx 行（物理像素）一起读进来，只用来判断朝向和上方留空，让落下扫描
/// 和站着扫描看到同样的上下文（否则落下扫描从脚底附近开始，看不见方框的顶，会落到方框下面）。
// 参数是前端传来的一组扁平坐标，原样对应命令参数，不另包结构体
#[allow(clippy::too_many_arguments)]
pub fn scan(x: i32, y: i32, w: i32, h: i32, min_len: i32, clear: i32, ctx: i32, mask: Option<[i32; 4]>) -> Result<Vec<Ledge>, String> {
    if w <= 0 || h <= 0 || w > MAX_SIDE || h > MAX_SIDE {
        return Err(format!("扫描区域不合法：{w}x{h}"));
    }
    let ctx = ctx.clamp(0, MAX_SIDE - h);
    let (cy, ch) = (y - ctx, h + ctx);
    let local = mask.and_then(|[mx, my, mw, mh]| {
        let (x0, y0) = ((mx - x).max(0), (my - cy).max(0));
        let (x1, y1) = ((mx + mw - x).min(w), (my + mh - cy).min(ch));
        (x1 > x0 && y1 > y0).then(|| Mask { x: x0 as usize, y: y0 as usize, w: (x1 - x0) as usize, h: (y1 - y0) as usize })
    });
    let bw = (w + BLOCK - 1) / BLOCK;
    let (min_len, clear) = (min_len.max(1) as usize, clear.clamp(0, h) as usize);
    let found = capture(x, cy, w, ch, bw, |px| find_ledges_blocky(px, w as usize, bw as usize, ch as usize, min_len, clear, ctx as usize, local))?;
    Ok(found.into_iter().map(|l| Ledge { y: l.y + cy, x0: l.x0 + x, x1: l.x1 + x, ..l }).collect())
}

/// 在横向缩成色块的小图（宽 bw）上找台面，结果换回原宽度 w 的像素坐标（相对区域左上角）。
/// min_len 向上取整、mask 向外取整（宁可多遮一点，也不把腿当台阶）；clear 是竖向，缩放不影响，原样用。
#[allow(clippy::too_many_arguments)]
fn find_ledges_blocky(px: &[u8], w: usize, bw: usize, h: usize, min_len: usize, clear: usize, top: usize, mask: Option<Mask>) -> Vec<Ledge> {
    let b = BLOCK as usize;
    let small_mask = mask.map(|m| {
        let x0 = m.x / b;
        let x1 = (m.x + m.w).div_ceil(b).min(bw);
        Mask { x: x0, y: m.y, w: x1.saturating_sub(x0), h: m.h }
    });
    find_ledges(px, bw, h, min_len.div_ceil(b), clear, top, small_mask)
        .into_iter()
        .map(|l| Ledge { x0: l.x0 * BLOCK, x1: (l.x1 * BLOCK).min(w as i32), ..l })
        .collect()
}

/// 把屏幕上的 w×h 一块横向缩成 bw 宽（竖向 h 不变）拷进内存交给 f（BGRA，自上而下，每行 bw*4 字节）。
/// 拷完立刻释放，像素不出这个函数。
#[cfg(windows)]
fn capture<T>(x: i32, y: i32, w: i32, h: i32, bw: i32, f: impl FnOnce(&[u8]) -> T) -> Result<T, String> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, ReleaseDC, SelectObject, SetStretchBltMode,
        StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
    };
    // 三样 GDI 资源都用 Drop 释放：f 里万一 panic（展开时）也不会泄漏。声明顺序的反序就是释放顺序：
    // 先把位图选出并删掉，再删内存 DC，最后还屏幕 DC
    struct ScreenDc(HDC);
    impl Drop for ScreenDc {
        fn drop(&mut self) {
            unsafe { ReleaseDC(None, self.0) };
        }
    }
    struct MemDc(HDC);
    impl Drop for MemDc {
        fn drop(&mut self) {
            let _ = unsafe { DeleteDC(self.0) };
        }
    }
    struct Dib {
        dc: HDC,
        old: HGDIOBJ,
        bmp: HBITMAP,
    }
    impl Drop for Dib {
        fn drop(&mut self) {
            unsafe {
                SelectObject(self.dc, self.old);
                let _ = DeleteObject(HGDIOBJ(self.bmp.0));
            }
        }
    }
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return Err("GetDC 失败".into());
        }
        let screen = ScreenDc(screen);
        let mem = CreateCompatibleDC(Some(screen.0));
        if mem.is_invalid() {
            return Err("CreateCompatibleDC 失败".to_string());
        }
        let mem = MemDc(mem);
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: bw,
                biHeight: -h, // 负数：自上而下
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let bmp = CreateDIBSection(Some(mem.0), &bmi, DIB_RGB_COLORS, &mut bits, None, 0).map_err(|e| format!("CreateDIBSection：{e}"))?;
        let old = SelectObject(mem.0, HGDIOBJ(bmp.0));
        let _dib = Dib { dc: mem.0, old, bmp };
        // HALFTONE：缩小时按区域取平均，窄线不会被抽样漏掉（默认的 COLORONCOLOR 是直接丢像素）
        SetStretchBltMode(mem.0, HALFTONE);
        let ok = StretchBlt(mem.0, 0, 0, bw, h, Some(screen.0), x, y, w, h, SRCCOPY).as_bool();
        let _ = GdiFlush();
        if !ok {
            Err("StretchBlt 失败".to_string())
        } else if bits.is_null() {
            Err("DIB 没有像素".to_string())
        } else {
            Ok(f(std::slice::from_raw_parts(bits as *const u8, bw as usize * h as usize * 4)))
        }
    }
}

/// 其他系统暂不支持：没有台面，Clawd 照旧只站在屏幕底边
#[cfg(not(windows))]
fn capture<T>(_x: i32, _y: i32, _w: i32, _h: i32, _bw: i32, _f: impl FnOnce(&[u8]) -> T) -> Result<T, String> {
    Err("这个系统还不支持台面".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn img(w: usize, h: usize, f: impl Fn(usize, usize) -> u8) -> Vec<u8> {
        let mut v = vec![0u8; w * h * 4];
        for y in 0..h {
            for x in 0..w {
                let c = f(x, y);
                let i = (y * w + x) * 4;
                v[i..i + 3].copy_from_slice(&[c, c, c]);
            }
        }
        v
    }

    #[test]
    fn flat_screen_has_no_ledges() {
        assert!(find_ledges(&img(200, 50, |_, _| 128), 200, 50, 50, 4, 0, None).is_empty());
    }

    #[test]
    fn window_top_edge_is_one_ledge() {
        // 上半深、下半浅，左右顶到扫描区边上：一段，两头都是 open（被区域裁掉的）
        let l = find_ledges(&img(300, 40, |_, y| if y < 20 { 30 } else { 220 }), 300, 40, 100, 4, 0, None);
        assert_eq!(l, vec![Ledge { y: 20, x0: 0, x1: 300, open0: true, open1: true, bottom: false }]);
    }

    // 画一条 x 50..250 的黑线/黑条（白底）：rows 里是它占的行
    fn bars(rows: &[(usize, usize)]) -> Vec<u8> {
        img(300, 60, |x, y| if (50..250).contains(&x) && rows.iter().any(|&(a, b)| (a..b).contains(&y)) { 0 } else { 255 })
    }
    fn ys(l: Vec<Ledge>) -> Vec<i32> {
        l.iter().filter(|k| !k.bottom).map(|k| k.y).collect()
    }

    #[test]
    fn thin_line_alone_counts() {
        let l = find_ledges(&bars(&[(25, 26)]), 300, 60, 100, 4, 0, None);
        assert_eq!(l, vec![Ledge { y: 25, x0: 50, x1: 250, open0: false, open1: false, bottom: false }]);
    }

    #[test]
    fn tight_lines_are_one_block_spaced_lines_are_two() {
        // 间隔 2 行（26、27 是空的）：算同一个块，只有上面那条能站
        assert_eq!(ys(find_ledges(&bars(&[(25, 26), (28, 29)]), 300, 60, 100, 4, 0, None)), vec![25]);
        // 间隔远超 clear：各站各的
        assert_eq!(ys(find_ledges(&bars(&[(25, 26), (40, 41)]), 300, 60, 100, 4, 0, None)), vec![25, 40]);
    }

    #[test]
    fn suppressed_edge_does_not_chain_to_suppress_far_lines() {
        // clear=12：3 行条（25..28）的下沿 y=28 被顶边压掉；y=39 的细线离下沿 11 行（< clear）但离顶边 14 行（> clear），要能站
        assert_eq!(ys(find_ledges(&bars(&[(25, 28), (39, 40)]), 300, 60, 100, 12, 0, None)), vec![25, 39]);
    }

    #[test]
    fn bar_has_only_its_top_standable() {
        // 块的上沿能站，下沿不能：不管块多厚，只要上下文里看得到它的顶
        assert_eq!(ys(find_ledges(&bars(&[(25, 28)]), 300, 60, 100, 4, 0, None)), vec![25]);
        assert_eq!(ys(find_ledges(&bars(&[(25, 35)]), 300, 60, 100, 4, 0, None)), vec![25]);
        // 块比上下文还高（顶在区域外，top 之上也没有）：看不到顶，下沿会被当成台面——已知并接受
        let tall = img(300, 60, |x, y| if (50..250).contains(&x) && y < 35 { 0 } else { 255 });
        assert_eq!(ys(find_ledges(&tall, 300, 60, 100, 4, 0, None)), vec![35]);
    }

    #[test]
    fn box_top_counts_bottom_does_not() {
        // 深底（25）上带边框的输入框：边框 64、内部 48。上沿（对比只有 39）算，下沿（框外的底色）不算
        let (top, bot) = (40, 90);
        let boxed = img(300, 120, |x, y| {
            if !(50..250).contains(&x) || y < top || y > bot { 25 } else if y == top || y == bot { 64 } else { 48 }
        });
        assert_eq!(ys(find_ledges(&boxed, 300, 120, 100, 4, 0, None)), vec![40]);
        // 下沿照样返回，只是标了 bottom
        assert!(find_ledges(&boxed, 300, 120, 100, 4, 0, None).iter().any(|l| l.y == 91 && l.bottom));
        // 块的顶在上下文里（top=30 行是上下文，不输出）：结果一样；顶在区域外则下沿冒出来（已知）
        assert_eq!(ys(find_ledges(&boxed, 300, 120, 100, 4, 30, None)), vec![40]);
        // 没有外框的色块（气泡）：上沿算，下沿不算
        let bubble = img(300, 120, |x, y| if (50..250).contains(&x) && (40..80).contains(&y) { 60 } else { 25 });
        assert_eq!(ys(find_ledges(&bubble, 300, 120, 100, 4, 0, None)), vec![40]);
    }

    #[test]
    fn repeated_same_colour_blocks_keep_their_tops() {
        // 卡片 60（40 行）/ 底 25（20 行）/ 卡片 60：第二块的上沿也算；两块的下沿（下面是背景）都不算
        let cards = img(300, 170, |x, y| if (50..250).contains(&x) && ((40..80).contains(&y) || (100..140).contains(&y)) { 60 } else { 25 });
        assert_eq!(ys(find_ledges(&cards, 300, 170, 100, 4, 0, None)), vec![40, 100]);
    }

    #[test]
    fn divider_line_counts_once_even_with_low_contrast() {
        // 标题栏分隔线：25 → 53（差 28），线下面还是 25。线算，线的下沿不算
        let divider = img(300, 60, |_, y| if y == 30 { 53 } else { 25 });
        assert_eq!(ys(find_ledges(&divider, 300, 60, 100, 4, 0, None)), vec![30]);
    }

    #[test]
    fn blank_row_right_under_text_is_not_a_ledge() {
        // 字的笔画（每 8 像素宽 3 像素）往下接一行“字底”（更密），再下面是纯底色：
        // 那行纯底色单看均匀，但它上面是笔画，没有站立的空间
        let text = img(300, 60, |x, y| if (20..30).contains(&y) && x % 8 < 3 || y == 30 && x % 4 < 3 { 0 } else { 255 });
        assert!(find_ledges(&text, 300, 60, 100, 4, 0, None).is_empty());
    }

    // 真实屏幕数据（2560x1528 的 4:1 色块图，BGRA 化后喂给 find_ledges_blocky）：
    // 环境变量 CLAWD_LEDGE_SMALL_RGB 指向一个 raw 文件：8 字节头（宽、高，u32 小端）+ RGB 像素。
    // 没设就跳过；cargo test -- --ignored 才会跑。
    #[test]
    #[ignore]
    fn real_screen_composer_and_divider() {
        let Ok(path) = std::env::var("CLAWD_LEDGE_SMALL_RGB") else { return };
        let raw = std::fs::read(path).unwrap();
        let (bw, h) = (u32::from_le_bytes(raw[0..4].try_into().unwrap()) as usize, u32::from_le_bytes(raw[4..8].try_into().unwrap()) as usize);
        let mut bgra = Vec::with_capacity(bw * h * 4);
        for p in raw[8..].chunks_exact(3) {
            bgra.extend_from_slice(&[p[2], p[1], p[0], 255]);
        }
        let found = find_ledges_blocky(&bgra, bw * 4, bw, h, 144, 18, 0, None);
        let at = |y: i32| found.iter().any(|l| !l.bottom && (l.y - y).abs() <= 1);
        assert!(found.iter().any(|l| (l.y - 1403).abs() <= 1 && l.x0 <= 520 && l.x1 >= 1900), "输入框上沿 {found:?}");
        assert!(at(66), "标题栏分隔线 {found:?}");
        assert!(!at(1469), "输入框下沿不能落脚 {found:?}");
        assert!(found.iter().any(|l| (l.y - 1469).abs() <= 1 && l.bottom), "输入框下沿应标 bottom {found:?}");
        assert!(!at(1081), "字下面的空白行不该算 {found:?}");
    }

    #[test]
    fn text_like_pattern_is_not_a_ledge() {
        // 几行参差的笔画（棋盘格）：每一行的边都不均匀，一条都不算；它的下沿也被压掉
        let text = img(300, 60, |x, y| if (20..28).contains(&y) && (x + y) % 2 == 0 { 0 } else { 255 });
        assert!(find_ledges(&text, 300, 60, 100, 4, 0, None).is_empty());
    }

    #[test]
    fn window_title_bar_under_busy_background_counts() {
        // 上方是轻微起伏的壁纸（行间差 < THRESH，不成边），下方是均匀的标题栏色
        let pic = img(300, 60, |x, y| if y < 25 { (100 + (x * 7 + y * 13) % 20) as u8 } else { 220 });
        let l = find_ledges(&pic, 300, 60, 100, 4, 0, None);
        assert_eq!(l, vec![Ledge { y: 25, x0: 0, x1: 300, open0: true, open1: true, bottom: false }]);
    }

    #[test]
    fn short_or_dotted_lines_are_not_ledges() {
        let short = find_ledges(&img(300, 40, |x, y| if y >= 20 && (10..60).contains(&x) { 0 } else { 255 }), 300, 40, 100, 4, 0, None);
        assert!(short.is_empty());
        // 像一行字：每 10 像素只有 4 像素有边，断口超过 GAP
        let text = find_ledges(&img(300, 40, |x, y| if y >= 20 && x % 10 < 4 { 0 } else { 255 }), 300, 40, 100, 4, 0, None);
        assert!(text.is_empty());
    }

    #[test]
    fn mask_bridges_and_marks_open_ends() {
        // 边从 40 到 260；mask 盖住 100..150 的上方几行（Clawd 的腿）：仍是一整段，两头是真端点
        let pic = img(300, 40, |x, y| if y >= 20 && (40..260).contains(&x) { 0 } else { 255 });
        let m = Mask { x: 100, y: 0, w: 50, h: 20 };
        assert_eq!(find_ledges(&pic, 300, 40, 100, 4, 0, Some(m)), vec![Ledge { y: 20, x0: 40, x1: 260, open0: false, open1: false, bottom: false }]);
        // 左端藏在 mask 底下：起点报在 mask 右边，open0 表示可能更长
        let m = Mask { x: 20, y: 0, w: 50, h: 20 };
        assert_eq!(find_ledges(&pic, 300, 40, 100, 4, 0, Some(m)), vec![Ledge { y: 20, x0: 70, x1: 260, open0: true, open1: false, bottom: false }]);
    }

    #[test]
    fn blocky_scan_maps_back_to_full_width() {
        // 横向缩 4 倍后的小图（宽 75）：边在小图 10..60，换回原图是 40..240，y 不变
        let small = img(75, 40, |x, y| if y >= 20 && (10..60).contains(&x) { 0 } else { 255 });
        let l = find_ledges_blocky(&small, 300, 75, 40, 100, 4, 0, None);
        assert_eq!(l, vec![Ledge { y: 20, x0: 40, x1: 240, open0: false, open1: false, bottom: false }]);
        // 最右一块不满 4 像素（原图宽 299）：x1 不超过原宽
        let edge = img(75, 40, |_, y| if y < 20 { 30 } else { 220 });
        assert_eq!(find_ledges_blocky(&edge, 299, 75, 40, 100, 4, 0, None)[0].x1, 299);
    }

    #[test]
    fn blocky_mask_rounds_outwards() {
        // 原图 mask 覆盖 x=102..148：向外取整成块 25..37（100..148），仍能桥接
        let small = img(75, 40, |x, y| if y >= 20 && (10..60).contains(&x) { 0 } else { 255 });
        let m = Mask { x: 102, y: 0, w: 46, h: 20 };
        let l = find_ledges_blocky(&small, 300, 75, 40, 100, 4, 0, Some(m));
        assert_eq!(l, vec![Ledge { y: 20, x0: 40, x1: 240, open0: false, open1: false, bottom: false }]);
    }

    #[test]
    fn narrow_ledge_behind_wide_mask_needs_half_min_len() {
        // 小图宽 40（原图 160）：台面 8 块（32 像素），mask 盖住中间 5 块（20 像素）：可见 3 块。
        // 完整 min_len（32 像素）要求可见部分 ≥ 一半，扫不到；用一半（16 像素）能扫到
        let small = img(40, 40, |x, y| if y >= 20 && (10..18).contains(&x) { 0 } else { 255 });
        let m = Mask { x: 48, y: 0, w: 20, h: 20 }; // 原图 x 48..68 → 小图 12..17
        assert!(find_ledges_blocky(&small, 160, 40, 40, 32, 4, 0, Some(m)).is_empty());
        let l = find_ledges_blocky(&small, 160, 40, 40, 16, 4, 0, Some(m));
        assert_eq!(l.len(), 1);
        assert_eq!((l[0].x0, l[0].x1), (40, 72));
    }

    #[test]
    fn mostly_masked_run_is_rejected() {
        // 看得见的边太少（只有 mask 两侧各一点）不算：免得自己的腿 + 一点杂边凑出台面
        let pic = img(300, 40, |x, y| if y >= 20 && ((90..100).contains(&x) || (200..210).contains(&x)) { 0 } else { 255 });
        let m = Mask { x: 100, y: 0, w: 100, h: 20 };
        assert!(find_ledges(&pic, 300, 40, 100, 4, 0, Some(m)).is_empty());
    }
}
