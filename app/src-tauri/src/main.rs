// 任何构建都不弹控制台窗口：桌宠是常驻小窗，用户关掉那个黑框就会把桌宠一起杀掉
#![windows_subsystem = "windows"]

fn main() {
    clawd_pet_lib::run()
}
