mod ai;
mod backup;
mod desktop;
mod git;
mod openargs;
mod vault;
mod watch;
mod webdav;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::window::Color;
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use openargs::paths_from_args;
use vault::{DocEntry, SaveError, SaveResult, TrashEntry, VaultInfo};

/// 每次调用都确保仓库就绪：目录存在 + git init + 本地身份兜底
pub(crate) fn prepare(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = vault::dir_of(app)?;
    git::ensure(&dir)?;
    Ok(dir)
}

/// 全局唤起：再按一次就藏起来；从隐藏状态唤起时顺便让前端开「快速捕获」
fn toggle_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(false) {
            let _ = win.hide();
        } else {
            let _ = win.show();
            let _ = win.set_focus();
            let _ = app.emit("quill:quick-capture", ());
        }
    }
}


/* ------------------------- 文件关联 / 单实例 ------------------------- */

/// 系统交给我们、还没被前端取走的文件路径。
///
/// 双击 .md / .txt / .epub 时，系统把路径放在命令行参数里（macOS 走 Opened 事件）。
/// 冷启动时前端还没挂好，事件会丢，所以先存在这里，由前端挂好后主动来取。
#[derive(Default)]
struct PendingOpen(Mutex<Vec<String>>);

/// 把路径交给前端：先入队，再通知。前端收到通知后调 take_pending_open 取走。
fn queue_open(app: &tauri::AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    if let Ok(mut q) = app.state::<PendingOpen>().0.lock() {
        q.extend(paths);
    }
    let _ = app.emit("quill:open-files", ());
}

/// 前端挂好之后来取（冷启动参数 / 二次启动转发 / macOS Opened），取走即清空
#[tauri::command]
fn take_pending_open(state: tauri::State<'_, PendingOpen>) -> Vec<String> {
    state
        .0
        .lock()
        .map(|mut q| std::mem::take(&mut *q))
        .unwrap_or_default()
}

/* ------------------------------ 备份与恢复 ------------------------------ */

#[tauri::command]
fn backup_status(app: tauri::AppHandle) -> backup::BackupStatus {
    backup::status(&app)
}

#[tauri::command]
fn backup_save_prefs(
    app: tauri::AppHandle,
    prefs: backup::BackupPrefs,
) -> Result<backup::BackupStatus, String> {
    backup::save_prefs_cmd(&app, prefs)
}

/// 手动备份一次（设置页那个按钮）。失败会把原因留在设置里，不是只弹个 toast。
#[tauri::command]
async fn backup_now(app: tauri::AppHandle) -> Result<backup::BackupInfo, String> {
    tauri::async_runtime::spawn_blocking(move || backup::run_once(&app, ""))
        .await
        .map_err(|e| format!("备份任务失败: {e}"))?
}

#[tauri::command]
fn backup_list(app: tauri::AppHandle) -> Vec<backup::BackupInfo> {
    let prefs = backup::load_prefs(&app);
    backup::list(&backup::dir_of(&app, &prefs))
}

/// 一份备份里有哪些文档（恢复单篇时给下拉用）
#[tauri::command]
async fn backup_docs(app: tauri::AppHandle, name: String) -> Result<Vec<String>, String> {
    let prefs = backup::load_prefs(&app);
    let path = backup::dir_of(&app, &prefs).join(name);
    tauri::async_runtime::spawn_blocking(move || backup::docs_in(&path))
        .await
        .map_err(|e| format!("读取备份失败: {e}"))?
}

/// 恢复整库：会先自动打一份当前快照，再把旧仓库改名留住（不删）
#[tauri::command]
async fn backup_restore_all(
    app: tauri::AppHandle,
    name: String,
) -> Result<backup::RestoreReport, String> {
    let prefs = backup::load_prefs(&app);
    let dir = backup::dir_of(&app, &prefs);
    let vault = vault::dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = dir.join(name);
        if !path.exists() {
            return Err("备份文件不存在".to_string());
        }
        backup::restore_all(&vault, &path, &dir)
    })
    .await
    .map_err(|e| format!("恢复任务失败: {e}"))?
}

/// 恢复单篇：覆盖前把现有那篇存成 .md.bak
#[tauri::command]
async fn backup_restore_doc(
    app: tauri::AppHandle,
    name: String,
    file: String,
) -> Result<(), String> {
    let prefs = backup::load_prefs(&app);
    let dir = backup::dir_of(&app, &prefs);
    let vault = vault::dir_of(&app)?;
    tauri::async_runtime::spawn_blocking(move || backup::restore_doc(&vault, &dir.join(name), &file))
        .await
        .map_err(|e| format!("恢复任务失败: {e}"))?
}

/// 在资源管理器里打开备份目录
#[tauri::command]
fn backup_reveal(app: tauri::AppHandle) -> Result<(), String> {
    let prefs = backup::load_prefs(&app);
    let dir = backup::dir_of(&app, &prefs);
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建备份目录失败: {e}"))?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .arg(dir.as_os_str())
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| format!("打开目录失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Ok(())
    }
}

#[tauri::command(async)]
fn vault_info(app: tauri::AppHandle) -> Result<VaultInfo, String> {
    let dir = prepare(&app)?;
    Ok(vault::info(&dir))
}

#[tauri::command(async)]
fn list_docs(app: tauri::AppHandle) -> Result<Vec<DocEntry>, String> {
    let dir = prepare(&app)?;
    vault::list(&dir)
}

#[tauri::command(async)]
fn read_doc(app: tauri::AppHandle, file: String) -> Result<String, String> {
    let dir = prepare(&app)?;
    vault::read(&dir, &file)
}

/*
 * 超大文档（几百万字）专用：前端**不要**把整篇原文搬过去切章 ——
 * IPC 会把返回值 JSON 化，21MB 转义之后更大。这里流式扫一遍只回章节索引，
 * 正文按 read_doc_slice 一段一段取，一次最多几十 KB。
 * 两个都是阻塞活（要真读文件），扔到阻塞线程池，别占主线程。
 */
#[tauri::command]
async fn doc_outline(app: tauri::AppHandle, file: String) -> Result<vault::DocOutline, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || vault::outline(&dir, &file))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_doc_slice(
    app: tauri::AppHandle,
    file: String,
    from: u64,
    to: u64,
) -> Result<String, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || vault::read_slice(&dir, &file, from, to))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_doc_slice(
    app: tauri::AppHandle,
    file: String,
    from: u64,
    to: u64,
    text: String,
    expect_digest: u32,
) -> Result<u64, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        vault::write_slice(&dir, &file, from, to, &text, expect_digest)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn create_doc(app: tauri::AppHandle, title: String) -> Result<DocEntry, String> {
    let dir = prepare(&app)?;
    vault::create(&dir, &title)
}

#[tauri::command]
async fn save_doc(
    app: tauri::AppHandle,
    file: String,
    title: String,
    content: String,
    // 打开/上次保存时磁盘内容的摘要。带回来就校验，对不上返回 `conflict`。
    base_digest: Option<u32>,
) -> Result<SaveResult, SaveError> {
    let dir = prepare(&app).map_err(SaveError::io)?;
    // 写盘 + git 提交都是阻塞活，必须扔到阻塞线程池去。
    //
    // 同步命令会被 Tauri 放在主线程上执行：git 一慢（提交要起 git.exe、写对象、
    // 有时还要等索引锁）整个 WebView 就僵住，正在组词的中文输入随即被系统提交 ——
    // 用户看到的就是「一保存，字自己上屏、光标跳走了」。
    tauri::async_runtime::spawn_blocking(move || {
        vault::save(&dir, &file, &title, &content, base_digest)
    })
    .await
    .map_err(|e| SaveError::io(format!("保存任务失败: {e}")))?
}

/// 磁盘上这一篇此刻的摘要 —— 打开文档、窗口重新聚焦时各查一次。
#[tauri::command]
async fn doc_stamp(app: tauri::AppHandle, file: String) -> Result<vault::DocStamp, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || vault::stamp(&dir, &file))
        .await
        .map_err(|e| e.to_string())?
}

/// 外部改名之后按摘要找回那一篇（只比对大小相同的文件）。
#[tauri::command]
async fn find_doc_by_digest(
    app: tauri::AppHandle,
    digest: u32,
    size: u64,
) -> Result<Option<String>, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || vault::find_by_digest(&dir, digest, size))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn delete_doc(app: tauri::AppHandle, file: String) -> Result<Option<String>, String> {
    let dir = prepare(&app)?;
    vault::delete(&dir, &file)
}

#[tauri::command(async)]
fn star_doc(app: tauri::AppHandle, file: String, starred: bool) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::star(&dir, &file, starred)
}

#[tauri::command(async)]
fn set_tags(app: tauri::AppHandle, file: String, tags: Vec<String>) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::set_tags(&dir, &file, tags)
}

#[tauri::command(async)]
fn all_tags(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let dir = prepare(&app)?;
    Ok(vault::all_tags(&dir))
}

/// 批注存在 .quill-meta.json 里（不进 .md 正文），但一样跟着 git 走
#[tauri::command(async)]
fn doc_comments(app: tauri::AppHandle, file: String) -> Result<Vec<vault::Comment>, String> {
    let dir = prepare(&app)?;
    Ok(vault::comments_of(&dir, &file))
}

#[tauri::command(async)]
fn set_doc_comments(
    app: tauri::AppHandle,
    file: String,
    comments: Vec<vault::Comment>,
) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::set_comments(&dir, &file, comments)
}

/// 平行稿：同一篇文档的另一个写法，存在 .quill-meta.json 里，跟着 git 走
#[tauri::command(async)]
fn doc_drafts(app: tauri::AppHandle, file: String) -> Result<Vec<vault::Draft>, String> {
    let dir = prepare(&app)?;
    Ok(vault::drafts_of(&dir, &file))
}

#[tauri::command(async)]
fn set_doc_drafts(
    app: tauri::AppHandle,
    file: String,
    drafts: Vec<vault::Draft>,
) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::set_drafts(&dir, &file, drafts)
}

/// 设定卡：人物 / 地点 / 物品，整个文档库共用，存在 .quill-meta.json 里
#[tauri::command(async)]
fn vault_cards(app: tauri::AppHandle) -> Result<Vec<vault::Card>, String> {
    let dir = prepare(&app)?;
    Ok(vault::cards_of(&dir))
}

#[tauri::command(async)]
fn set_vault_cards(app: tauri::AppHandle, cards: Vec<vault::Card>) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::set_cards(&dir, cards)
}

#[tauri::command(async)]
fn list_trash(app: tauri::AppHandle) -> Result<Vec<TrashEntry>, String> {
    let dir = prepare(&app)?;
    vault::list_trash(&dir)
}

#[tauri::command(async)]
fn restore_trash(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let dir = prepare(&app)?;
    vault::restore_trash(&dir, &name)
}

#[tauri::command(async)]
fn purge_trash(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    let dir = prepare(&app)?;
    vault::purge_trash(&dir, &name)
}

#[tauri::command(async)]
fn empty_trash(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let dir = prepare(&app)?;
    vault::empty_trash(&dir)
}

#[tauri::command(async)]
fn record_writing(app: tauri::AppHandle, date: String, chars: u64) -> Result<(), String> {
    let dir = prepare(&app)?;
    vault::record_writing(&dir, &date, chars)
}

#[tauri::command(async)]
fn writing_stats(app: tauri::AppHandle) -> Result<HashMap<String, u64>, String> {
    let dir = prepare(&app)?;
    Ok(vault::get_stats(&dir))
}

#[tauri::command(async)]
fn git_history(app: tauri::AppHandle, limit: Option<usize>) -> Result<Vec<git::CommitInfo>, String> {
    let dir = prepare(&app)?;
    git::log(&dir, limit.unwrap_or(80))
}

/// 只含这一篇的提交历史（新→旧）。每条的 files[0] 是那次提交时的文件名。
#[tauri::command]
async fn git_file_history(
    app: tauri::AppHandle,
    file: String,
    limit: Option<usize>,
) -> Result<Vec<git::CommitInfo>, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || git::log_file(&dir, &file, limit.unwrap_or(300)))
        .await
        .map_err(|e| e.to_string())?
}

/// 批量取多个版本的内容（写作回放一次要几十个）。取不到的（那时没有这个文件）给 None。
#[tauri::command]
async fn git_files_at(
    app: tauri::AppHandle,
    items: Vec<(String, String)>,
) -> Result<Vec<Option<String>>, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        items
            .iter()
            .map(|(hash, file)| git::show_at(&dir, hash, file).ok())
            .collect()
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn git_file_at(app: tauri::AppHandle, hash: String, file: String) -> Result<String, String> {
    let dir = prepare(&app)?;
    git::show_at(&dir, &hash, &file)
}

#[tauri::command(async)]
fn git_restore(app: tauri::AppHandle, hash: String, file: String) -> Result<Option<String>, String> {
    let dir = prepare(&app)?;
    git::restore(&dir, &hash, &file)
}

#[derive(serde::Serialize)]
struct RemoteInfo {
    url: Option<String>,
    ahead: Option<usize>,
    has_token: bool,
    ssl_ca: Option<String>,
}

#[tauri::command(async)]
fn git_remote_info(app: tauri::AppHandle) -> Result<RemoteInfo, String> {
    let dir = prepare(&app)?;
    Ok(RemoteInfo {
        url: git::remote_url(&dir),
        ahead: git::ahead_count(&dir),
        has_token: git::get_config(&dir, "credential.helper").is_some(),
        ssl_ca: git::get_config(&dir, "http.sslCAInfo"),
    })
}

/// 保存远程备份设置：地址、可选的自签 CA（代理环境）、可选的 token
#[tauri::command(async)]
fn save_git_settings(
    app: tauri::AppHandle,
    url: String,
    ca: Option<String>,
    token: Option<String>,
) -> Result<(), String> {
    let dir = prepare(&app)?;
    git::set_remote(&dir, &url)?;

    match ca.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(path) => {
            git::set_config(&dir, "http.sslBackend", "openssl")?;
            git::set_config(&dir, "http.sslCAInfo", &path.replace('\\', "/"))?;
        }
        None => {
            git::unset_config(&dir, "http.sslBackend");
            git::unset_config(&dir, "http.sslCAInfo");
        }
    }

    if let Some(t) = token {
        git::save_token(&dir, &t)?;
    }
    Ok(())
}

/// 手动备份：先提交当前改动，再推上去
#[tauri::command(async)]
fn git_push_now(app: tauri::AppHandle) -> Result<String, String> {
    let dir = prepare(&app)?;
    let _ = git::commit_all(&dir, "备份快照");
    git::push(&dir)
}

/// 把选中的图片/视频写进仓库的 assets/ 目录，返回可写进 Markdown 的相对路径
#[tauri::command(async)]
fn save_asset(app: tauri::AppHandle, name: String, data: String) -> Result<String, String> {
    let dir = prepare(&app)?;
    vault::save_asset(&dir, &name, &data)
}

/// 同一个目标，但走文件路径：拖拽进来的图片/视频用这条，省掉 base64 那一趟
#[tauri::command(async)]
fn import_asset_file(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let dir = prepare(&app)?;
    vault::import_asset(&dir, std::path::Path::new(&path))
}

/* ============================ 导入 ============================ */

#[derive(serde::Deserialize)]
struct ImportItem {
    title: String,
    content: String,
}

/// 批量导入一批 Markdown。前端用 input[webkitdirectory] 把整个文件夹读出来，
/// 这里一次性落盘 + 只提交一次，避免几十篇文档触发几十次 commit。
#[tauri::command(async)]
fn import_docs(app: tauri::AppHandle, items: Vec<ImportItem>) -> Result<usize, String> {
    let dir = prepare(&app)?;
    let pairs = items
        .into_iter()
        .map(|i| (i.title, i.content))
        .collect::<Vec<_>>();
    vault::import_many(&dir, pairs)
}

/* ============================ 多窗口：便签 / 磁贴 ============================ */

/// 窗口底色（和前端 --bg 一致），这样窗口一出现就是暗的，
/// 不会先闪一块刺眼的白板
const WINDOW_BG: Color = Color(15, 14, 13, 255);

/// 子窗口就绪登记表：前端挂载完成后调 `window_ready` 报到
#[derive(Default)]
struct ReadyWindows(Mutex<HashSet<String>>);

/// 前端报到：这个窗口已经活过来了
#[tauri::command]
fn window_ready(window: tauri::WebviewWindow, state: tauri::State<'_, ReadyWindows>) {
    if let Ok(mut set) = state.0.lock() {
        set.insert(window.label().to_string());
    }
}

/// 兜底看门狗：子窗口建出来 10 秒还没报到，说明前端没跑起来
/// （以前就吃过亏——白窗 + 无边框 = 关不掉），直接自己关掉
fn arm_watchdog(app: tauri::AppHandle, label: String) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(10));
        let ready = app
            .state::<ReadyWindows>()
            .0
            .lock()
            .map(|set| set.contains(&label))
            .unwrap_or(true);
        if !ready {
            log::warn!("子窗口 {label} 10 秒内没就绪，自动关闭以免留下白窗");
            if let Some(w) = app.get_webview_window(&label) {
                let _ = w.destroy();
            }
        }
    });
}

/// 子窗口的 label 只允许 ASCII 安全字符：文档名逐字节转十六进制
fn sticky_label(doc: &str) -> String {
    let mut s = String::from("sticky-");
    for b in doc.as_bytes() {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// 子窗口和主窗口加载同一个入口，路由交给窗口 label 判断。
///
/// 以前这里是自己拼 dev/prod 两套 URL（`WebviewUrl::External`），
/// 结果子窗口导航不到页面、停在 about:blank：白屏、没有按钮、关不掉。
/// 现在不再碰 URL，Tauri 怎么解析主窗口就怎么解析子窗口。
fn child_url() -> WebviewUrl {
    WebviewUrl::App("index.html".into())
}

/// 唤起或收起便签窗口（快捷键与托盘菜单共用）。
///
/// 为什么拆成两个函数：`#[tauri::command]` 会给 pub 的命令再导出一个同名宏，
/// 和 `pub(crate)` 撞车（error[E0255]），所以内部实现和命令入口分开。
///
/// 注意：**必须是 async**。Tauri 文档明写「Windows 上在同步 command 里用
/// WebviewWindowBuilder 会死锁」——窗口建出来了但 webview 起不来，
/// 表现就是一块白板/黑板，没有按钮也关不掉。
pub(crate) async fn toggle_quicknote_at(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("quicknote") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            let _ = w.show();
            let _ = w.set_focus();
        }
        return Ok(());
    }
    open_quicknote(app).await
}

#[tauri::command]
async fn toggle_quicknote(app: tauri::AppHandle) -> Result<(), String> {
    toggle_quicknote_at(app).await
}

/// 建一个无边框、置顶的小窗口专门用来记便签
#[tauri::command]
async fn open_quicknote(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("quicknote") {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, "quicknote", child_url())
        .title("快捷便签")
        .inner_size(400.0, 470.0)
        .min_inner_size(300.0, 240.0)
        .decorations(false)
        .always_on_top(true)
        .resizable(true)
        .background_color(WINDOW_BG)
        .center()
        .build()
        .map_err(|e| format!("创建便签窗口失败: {e}"))?;
    log::info!("便签窗口已创建");
    arm_watchdog(app.clone(), "quicknote".into());
    Ok(())
}

/// 把某篇文档钉成桌面磁贴（置顶小窗，方便随时查阅与复制）
#[tauri::command]
async fn open_sticky(app: tauri::AppHandle, doc: String, title: String) -> Result<(), String> {
    let label = sticky_label(&doc);
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(&app, &label, child_url())
        .title(&title)
        .inner_size(320.0, 400.0)
        .min_inner_size(200.0, 150.0)
        .decorations(false)
        .always_on_top(true)
        .resizable(true)
        .background_color(WINDOW_BG)
        .build()
        .map_err(|e| format!("创建磁贴窗口失败: {e}"))?;
    log::info!("磁贴窗口已创建 {label}（{doc}）");
    arm_watchdog(app.clone(), label);
    Ok(())
}

/// 多窗口：登记「哪个窗口此刻正开着哪一篇」（主窗口 + 完整编辑窗口）。
/// 用来在「新窗口打开」时认出这篇已经在别的窗口里了，直接把那个窗口叫到前面，
/// 而不是再开一个、让同一篇被两个编辑器同时写。
#[derive(Default)]
struct DocWindows(Mutex<HashMap<String, String>>);

/// 前端报告：本窗口当前打开的是哪一篇（None = 没有）
#[tauri::command]
fn report_window_doc(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, DocWindows>,
    doc: Option<String>,
) {
    if let Ok(mut m) = state.0.lock() {
        match doc {
            Some(d) => {
                m.insert(window.label().to_string(), d);
            }
            None => {
                m.remove(window.label());
            }
        }
    }
}

/// 完整编辑窗口的 label：`doc-<文档名十六进制>-<毫秒时间戳十六进制>`。
/// 时间戳保证同一篇先后开两次也不会撞 label；两段都只含 [0-9a-f]，不会带 `-`。
fn doc_label(doc: &str) -> String {
    let mut s = String::from("doc-");
    for b in doc.as_bytes() {
        s.push_str(&format!("{b:02x}"));
    }
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    s.push_str(&format!("-{ms:x}"));
    s
}

/// 在新窗口里打开一篇文档（完整编辑器，不是置顶小窗）。
///
/// 这篇已经是别的窗口的当前文档 → 只把那个窗口叫到前面，返回 "focused"；
/// 否则新建窗口，返回 "opened"。`x` / `y` 是新窗口左上角的逻辑坐标（拖出标签时用），
/// 不给就居中。
///
/// 同样**必须是 async**（Windows 上同步命令里建窗口会死锁，见 toggle_quicknote_at）。
#[tauri::command]
async fn open_doc_window(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, DocWindows>,
    doc: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<String, String> {
    let me = window.label().to_string();
    let existing = state.0.lock().ok().and_then(|m| {
        m.iter()
            .find(|(label, d)| **label != me && **d == doc)
            .map(|(label, _)| label.clone())
    });
    if let Some(label) = existing {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
            return Ok("focused".into());
        }
        // 登记表里有、窗口已经没了：清掉，当作没开过
        if let Ok(mut m) = state.0.lock() {
            m.remove(&label);
        }
    }

    let label = doc_label(&doc);
    let mut builder = WebviewWindowBuilder::new(&app, &label, child_url())
        .title("Quill")
        .inner_size(1100.0, 780.0)
        .min_inner_size(920.0, 620.0)
        .decorations(false)
        .shadow(true)
        .resizable(true)
        .background_color(WINDOW_BG);
    builder = match (x, y) {
        (Some(x), Some(y)) => builder.position(x, y),
        _ => builder.center(),
    };
    builder
        .build()
        .map_err(|e| format!("创建文档窗口失败: {e}"))?;
    if let Ok(mut m) = state.0.lock() {
        m.insert(label.clone(), doc.clone());
    }
    log::info!("文档窗口已创建 {label}（{doc}）");
    arm_watchdog(app.clone(), label);
    Ok("opened".into())
}

/// 小窗口自己关自己
#[tauri::command]
async fn close_self(window: tauri::WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| format!("关闭窗口失败: {e}"))
}

/// 这篇文档是不是已经钉在桌面上了
#[tauri::command]
fn is_sticky(app: tauri::AppHandle, doc: String) -> bool {
    app.get_webview_window(&sticky_label(&doc)).is_some()
}

/// 在资源管理器里打开仓库目录 —— 「文档都是纯 md 文件」这件事要能被亲眼验证
/// 跨文档全文搜索：在仓库所有 .md 里找一句话。
///
/// **必须是 async**：要在主线程上读几百个文件、逐个扫，同步命令会把 WebView
/// 卡住（save_doc 就栽在这上面过 —— 表现是打字时字自己上屏、光标跳走）。
#[tauri::command]
async fn search_vault(
    app: tauri::AppHandle,
    query: String,
    limit: Option<usize>,
) -> Result<vault::SearchOut, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || vault::search(&dir, &query, limit.unwrap_or(200)))
        .await
        .map_err(|e| format!("搜索任务失败: {e}"))?
}

/// 全库问答的检索入口：给一句话，回若干「章节片段 + 出处」。
#[tauri::command]
async fn ai_context(
    app: tauri::AppHandle,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<vault::ContextChunk>, String> {
    let dir = prepare(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        // 8000 字符的材料预算：够三五段上下文，又不至于把请求撑爆
        vault::context(&dir, &query, limit.unwrap_or(8), 8000)
    })
    .await
    .map_err(|e| format!("检索任务失败: {e}"))?
}

/// 读一个外部文件的原始字节（base64）。
///
/// 给「拖 .txt 进来」用：文件里可能是 GBK，得先认编码才知道怎么解 ——
/// 那是前端 TextDecoder 的强项（原生带 gbk / big5），这里只负责把字节端过去。
#[tauri::command(async)]
fn read_file_b64(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("读取失败: {e}"))?;
    Ok(vault::encode_base64(&bytes))
}

#[tauri::command]
fn reveal_vault(app: tauri::AppHandle) -> Result<(), String> {
    let dir = prepare(&app)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .arg(dir.as_os_str())
            .creation_flags(0x0800_0000)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
    }
    let _ = dir;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // 单实例必须第一个注册。再次双击文件 / 再开一次 Quill 时，
        // 新进程会把参数转给这里然后自己退出，我们负责把主窗口叫出来并打开那个文件
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            desktop::show_main(app);
            queue_open(app, paths_from_args(&argv, Some(std::path::Path::new(&cwd))));
        }))
        .manage(ReadyWindows::default())
        .manage(DocWindows::default())
        .manage(PendingOpen::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    // Ctrl+Space = 便签；Ctrl+Shift+Space = 主窗口
                    let quick = Shortcut::new(Some(Modifiers::CONTROL), Code::Space);
                    if shortcut == &quick {
                        // 建窗口必须走 async，别在事件回调里同步调（Windows 会死锁）
                        let handle = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(err) = toggle_quicknote(handle).await {
                                log::warn!("便签窗口唤起失败: {err}");
                            }
                        });
                    } else {
                        toggle_window(app);
                    }
                })
                .build(),
        )
        // 开机自启：交给插件写注册表，自己碰注册表容易写出半残的启动项
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        // 自动更新：更新包必须带 minisign 签名，验不过就直接拒绝装
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        // 记住主窗口的大小、位置、是否最大化。便签 / 磁贴窗口自己定位，不记。
        // 刻意不记「可见」：上次是收在托盘退出的，下次启动不能也藏着，不然像是没启动
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .with_filter(|label| label == "main")
                .build(),
        )
        .setup(|app| {
            if cfg!(debug_assertions) && std::env::var_os("QUILL_NO_LOG").is_none() {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // 双击文件启动：参数里的路径先存着，前端挂好后来取
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().ok();
            if let Ok(mut q) = app.state::<PendingOpen>().0.lock() {
                q.extend(paths_from_args(&args, cwd.as_deref()));
            }
            // 启动即初始化仓库，省得第一次保存时才发现问题
            match prepare(app.handle()) {
                // 监听文档库：外部改动实时通知前端（失败只是退回「聚焦时检查」，不影响使用）
                Ok(dir) => match watch::start(app.handle().clone(), dir) {
                    Ok(w) => {
                        app.manage(w);
                    }
                    Err(err) => log::warn!("文档库监听启动失败，退回聚焦时检查: {err}"),
                },
                Err(err) => log::warn!("vault 初始化失败: {err}"),
            }
            // 桌面行为偏好：托盘与「关闭到托盘」发生在前端之外，Rust 侧得自己存一份
            let prefs = desktop::load(app.handle());
            app.manage(desktop::DesktopState(Mutex::new(prefs)));
            if let Err(err) = desktop::build_tray(app.handle()) {
                log::warn!("托盘创建失败: {err}");
            }
            desktop::spawn_auto_sync(app.handle().clone());
            // 自动备份：每分钟看一眼到点没有（关掉应用就不跑，下次打开补齐）
            backup::spawn_auto(app.handle().clone());
            // 主窗口：Ctrl + Shift + Space
            let toggle = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::Space);
            if let Err(err) = app.global_shortcut().register(toggle) {
                log::warn!("主窗口快捷键注册失败（可能被别的程序占了）: {err}");
            }
            // 快捷便签：Ctrl + Space
            let quick = Shortcut::new(Some(Modifiers::CONTROL), Code::Space);
            if let Err(err) = app.global_shortcut().register(quick) {
                log::warn!("便签快捷键 Ctrl+Space 注册失败（可能被输入法占了）: {err}");
            }
            Ok(())
        })
        // 点 × 默认收进托盘：主进程活着，Ctrl+Space 的快速便签才一直可用
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if window.label() == "main" && desktop::current(window.app_handle()).close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                    log::info!("主窗口已收进托盘（便签快捷键仍然可用）");
                } else if window.label().starts_with("doc-") {
                    // 完整编辑窗口：自动保存有 ~1.4 秒的防抖，直接关会吞掉最后几个字。
                    // 先拦住，让前端把没落盘的存完，再由前端调 close_self 真正关掉。
                    api.prevent_close();
                    let _ = window
                        .app_handle()
                        .emit_to(window.label(), "quill:close-requested", ());
                }
            }
            tauri::WindowEvent::Destroyed => {
                if let Some(state) = window.app_handle().try_state::<DocWindows>() {
                    if let Ok(mut m) = state.0.lock() {
                        m.remove(window.label());
                    }
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            vault_info,
            list_docs,
            read_doc,
            doc_outline,
            read_doc_slice,
            write_doc_slice,
            create_doc,
            save_doc,
            doc_stamp,
            find_doc_by_digest,
            delete_doc,
            star_doc,
            set_tags,
            all_tags,
            doc_comments,
            set_doc_comments,
            doc_drafts,
            set_doc_drafts,
            vault_cards,
            set_vault_cards,
            list_trash,
            restore_trash,
            purge_trash,
            empty_trash,
            record_writing,
            writing_stats,
            git_history,
            git_file_at,
            git_file_history,
            git_files_at,
            git_restore,
            reveal_vault,
            search_vault,
            read_file_b64,
            take_pending_open,
            git_remote_info,
            save_git_settings,
            git_push_now,
            save_asset,
            import_asset_file,
            import_docs,
            desktop::desktop_prefs,
            desktop::save_desktop_prefs,
            desktop::autostart_enabled,
            desktop::set_autostart,
            toggle_quicknote,
            open_quicknote,
            open_sticky,
            open_doc_window,
            report_window_doc,
            close_self,
            is_sticky,
            window_ready,
            ai_context,
            backup_status,
            backup_save_prefs,
            backup_now,
            backup_list,
            backup_docs,
            backup_restore_all,
            backup_restore_doc,
            backup_reveal,
            webdav::webdav_request,
            webdav::list_assets,
            webdav::webdav_put_asset,
            webdav::webdav_get_asset,
            ai::ai_status,
            ai::ai_save,
            ai::ai_stream,
            ai::ai_models
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        // 用户关窗口引起的退出请求（code 为 None）：只要还有别的窗口开着，就别退出。
        // 主窗口关掉后文档窗口 / 便签 / 磁贴还应当继续存在；
        // 程序自己调的 app.exit(0)（托盘「退出」）带 code，不受影响。
        if let tauri::RunEvent::ExitRequested { code, api, .. } = &event {
            if code.is_none() {
                let others = app_handle
                    .webview_windows()
                    .keys()
                    .filter(|label| *label != "main")
                    .count();
                if others > 0 {
                    api.prevent_exit();
                }
            }
        }
        // 退出前补一次同步（内部有 6 秒超时，绝不会把退出卡住）
        if let tauri::RunEvent::ExitRequested { .. } = event {
            desktop::sync_on_exit(app_handle);
        }
        // macOS：双击文件 / 拖到 Dock 图标走这里，不走命令行参数
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = &event {
            let paths = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .filter(|p| p.is_file() && openargs::is_openable(p))
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            desktop::show_main(app_handle);
            queue_open(app_handle, paths);
        }
    });
}
