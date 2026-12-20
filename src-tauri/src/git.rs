//! 文档仓库的 git 集成。
//!
//! 刻意走系统 git CLI 而不是 libgit2/git2-rs：
//! 1. 行为与主人手敲 `git log` 完全一致，排查时所见即所得；
//! 2. 不用为 libgit2 拉一套 C 构建链，Tauri 首次编译能省好几分钟。

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 本地提交的全局锁。
///
/// 多窗口之后两个窗口可能同时保存，各自起一个 `git add / commit`，
/// 会撞 `.git/index.lock`（后到的那个报错、那次提交丢了）。提交类操作排队走。
/// 只锁本地提交，不锁 push —— push 要走网络，不能让它把保存堵住。
static COMMIT_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// 跑一条 git 命令，返回 stdout（失败时返回带 stderr 的错误）
fn run(dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .arg("-c")
        .arg("core.quotepath=false")
        .args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法启动 git（装了吗？）: {e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let stdout = String::from_utf8_lossy(&out.stdout);
        return Err(format!(
            "git {} 失败: {}{}",
            args.join(" "),
            stderr.trim(),
            stdout.trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// 系统里有没有可用的 git 可执行文件。启动后只探测一次。
///
/// 没装 git 的机器上，所有走 `git` 的操作都会失败 —— 以前 `prepare()` 会因此
/// 把整个应用拦在门外（连打开文档都不行）。现在没有 git 就当成「没有版本管理」，
/// 写作、保存、阅读照常，只是历史 / 远程同步 / 备份里的 git 部分不可用。
static AVAILABLE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

pub fn available() -> bool {
    *AVAILABLE.get_or_init(|| {
        let mut cmd = Command::new("git");
        cmd.arg("--version");
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        matches!(cmd.output(), Ok(o) if o.status.success())
    })
}

/// 目录里是否是（可用的）git 仓库。
///
/// 没有 git 可执行文件时一律算「不是」：留着 `.git` 目录也没用，
/// 每次保存都去起一个必然失败的进程只会拖慢保存、刷错误。
pub fn has_repo(dir: &Path) -> bool {
    available() && dir.join(".git").exists()
}

/// 已经确认过「是仓库、身份配好了」的目录。
///
/// `ensure` 每个 Tauri 命令都会调一次（经 `prepare`），而它里面要起 3 个 git 进程
/// （读 user.name、读 user.email、写 core.quotepath）。这些配置写进仓库后就不会变，
/// 所以每个目录只在第一次真正检查，之后只看一眼 `.git` 还在不在。
static ENSURED: std::sync::Mutex<Vec<std::path::PathBuf>> = std::sync::Mutex::new(Vec::new());

/// 确保目录是个可提交的 git 仓库（含最低限度的本地身份配置）。
pub fn ensure(dir: &Path) -> Result<(), String> {
    // 目录本身总得在：没有 git 只是不建仓库，不是连文档目录都不建
    std::fs::create_dir_all(dir).map_err(|e| format!("创建仓库目录失败: {e}"))?;
    // 没有 git：不建仓库、不报错 —— 应用照常启动，只是版本历史不可用
    if !available() {
        return Ok(());
    }
    let already = ENSURED
        .lock()
        .map(|g| g.iter().any(|p| p == dir))
        .unwrap_or(false);
    if already && has_repo(dir) {
        return Ok(());
    }
    ensure_slow(dir)?;
    if let Ok(mut g) = ENSURED.lock() {
        if !g.iter().any(|p| p == dir) {
            g.push(dir.to_path_buf());
        }
    }
    Ok(())
}

fn ensure_slow(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("创建仓库目录失败: {e}"))?;

    if !has_repo(dir) {
        run(dir, &["init", "-q", "-b", "main"])?;
    }
    // 用户没配全局 git 身份时 commit 会直接失败，这里补一套仓库级身份兜底
    if run(dir, &["config", "--get", "user.name"]).is_err() {
        run(dir, &["config", "user.name", "Quill"])?;
    }
    if run(dir, &["config", "--get", "user.email"]).is_err() {
        run(dir, &["config", "user.email", "quill@localhost"])?;
    }
    let _ = run(dir, &["config", "core.quotepath", "false"]);
    Ok(())
}

/// 全部暂存并提交；没有改动时返回 None。
pub fn commit_all(dir: &Path, message: &str) -> Result<Option<String>, String> {
    let _guard = COMMIT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    run(dir, &["add", "-A", "--", "."])?;
    let status = run(dir, &["status", "--porcelain"])?;
    if status.trim().is_empty() {
        return Ok(None);
    }
    run(dir, &["commit", "-q", "-m", message])?;
    let head = run(dir, &["rev-parse", "HEAD"])?;
    Ok(Some(head.trim().to_string()))
}

/// 「保存」用的提交：和 `commit_all` 一样，但会把**短时间内连续的同一篇保存**并进上一个提交。
///
/// 自动保存在停手 ~1.4 秒后触发，认真写一小时能产出几百个提交，历史列表和仓库体积都会膨胀，
/// `git add -A` 的开销也跟着提交数涨。这里按「这一分钟写的算一次」折叠：
/// 上一个提交必须同时满足才会被 amend ——
///   1. 提交说明和这次完全一样（即同一篇文档的自动保存，不会吞掉别的操作）；
///   2. 它的**作者时间**距现在不超过 `window_secs`。amend 不会改作者时间，所以窗口是从这一簇
///      保存的第一次开始算的，不会因为一直在写而无限续命、最后整个下午只剩一个提交；
///   3. 还没推到远端 —— 已推送的提交改写会导致下次 push 被拒。
/// 任何一步判断不了都退回普通新提交，宁可多一个提交也不改写历史。
pub fn commit_all_coalescing(
    dir: &Path,
    message: &str,
    window_secs: i64,
) -> Result<Option<String>, String> {
    let _guard = COMMIT_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    run(dir, &["add", "-A", "--", "."])?;
    let status = run(dir, &["status", "--porcelain"])?;
    if status.trim().is_empty() {
        return Ok(None);
    }
    if can_amend(dir, message, window_secs)
        && run(dir, &["commit", "-q", "--amend", "-m", message]).is_ok()
    {
        let head = run(dir, &["rev-parse", "HEAD"])?;
        return Ok(Some(head.trim().to_string()));
    }
    run(dir, &["commit", "-q", "-m", message])?;
    let head = run(dir, &["rev-parse", "HEAD"])?;
    Ok(Some(head.trim().to_string()))
}

fn can_amend(dir: &Path, message: &str, window_secs: i64) -> bool {
    // %at = 作者时间（amend 不会改它），%s = 标题
    let Ok(out) = run(dir, &["log", "-1", "--pretty=format:%at%x1f%s"]) else {
        return false; // 还没有任何提交
    };
    let mut parts = out.trim_end().splitn(2, '\u{1f}');
    let (Some(at), Some(subject)) = (parts.next(), parts.next()) else {
        return false;
    };
    let Ok(at) = at.trim().parse::<i64>() else {
        return false;
    };
    if subject != message {
        return false;
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    // now < at：系统时钟被往回拨过，别猜
    if now < at || now - at > window_secs {
        return false;
    }
    match ahead_count(dir) {
        // 有上游：HEAD 还没推上去才能改
        Some(n) => n > 0,
        // 没有上游：只有在根本没配远端时才安全
        None => run(dir, &["remote"])
            .map(|r| r.trim().is_empty())
            .unwrap_or(false),
    }
}

#[derive(serde::Serialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short: String,
    pub message: String,
    pub time: i64,
    pub files: Vec<String>,
}

const SEP: char = '\u{1f}';

/// 解析 `git log --pretty=format:%H<SEP>%h<SEP>%ct<SEP>%s --name-only` 的输出
fn parse_log(out: &str) -> Vec<CommitInfo> {
    let mut list: Vec<CommitInfo> = Vec::new();
    for line in out.lines() {
        if line.contains(SEP) {
            let parts: Vec<&str> = line.split(SEP).collect();
            if parts.len() >= 4 {
                list.push(CommitInfo {
                    hash: parts[0].to_string(),
                    short: parts[1].to_string(),
                    time: parts[2].parse().unwrap_or(0),
                    message: parts[3].to_string(),
                    files: Vec::new(),
                });
                continue;
            }
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(last) = list.last_mut() {
            last.files.push(trimmed.to_string());
        }
    }
    list
}

/// 最近若干次提交（含每次改动的文件清单）。
pub fn log(dir: &Path, limit: usize) -> Result<Vec<CommitInfo>, String> {
    if !has_repo(dir) {
        return Ok(vec![]);
    }
    let n = format!("-{limit}");
    let pretty = format!("--pretty=format:%H{SEP}%h{SEP}%ct{SEP}%s");
    let out = match run(dir, &["log", &n, &pretty, "--name-only"]) {
        Ok(s) => s,
        // 仓库刚 init、还没有任何提交时 git log 会失败，视为空历史
        Err(_) => return Ok(vec![]),
    };
    Ok(parse_log(&out))
}

/// **只含这一篇**的提交历史（新→旧），改名也跟得上（--follow）。
///
/// 每条的 `files[0]` 是这一篇**在那次提交时的路径**：改过标题的文档文件名会变，
/// 取旧版本内容要用当时的名字，不能一直用现在的。
pub fn log_file(dir: &Path, file: &str, limit: usize) -> Result<Vec<CommitInfo>, String> {
    if !has_repo(dir) {
        return Ok(vec![]);
    }
    let n = format!("-{limit}");
    let pretty = format!("--pretty=format:%H{SEP}%h{SEP}%ct{SEP}%s");
    let out = match run(dir, &["log", &n, &pretty, "--name-only", "--follow", "--", file]) {
        Ok(s) => s,
        Err(_) => return Ok(vec![]),
    };
    Ok(parse_log(&out))
}

/// 取某次提交里某文件的内容（用于对比与预览）。
pub fn show_at(dir: &Path, hash: &str, file: &str) -> Result<String, String> {
    run(dir, &["show", &format!("{hash}:{file}")])
}

/// 把某文件恢复到指定版本，并记一笔「回滚」提交。
pub fn restore(dir: &Path, hash: &str, file: &str) -> Result<Option<String>, String> {
    let spec = format!("{hash}:{file}");
    if run(dir, &["cat-file", "-e", &spec]).is_err() {
        // 该提交里根本没这个文件 —— 说明那时它还不存在，回滚等于把它删掉
        let path = dir.join(file);
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("删除失败: {e}"))?;
        }
    } else {
        run(dir, &["checkout", hash, "--", file])?;
    }
    let short = &hash[..hash.len().min(7)];
    commit_all(dir, &format!("回滚 {file} 到 {short}"))
}

/* ============================ 远程备份 ============================ */

pub fn remote_url(dir: &Path) -> Option<String> {
    run(dir, &["remote", "get-url", "origin"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn set_remote(dir: &Path, url: &str) -> Result<(), String> {
    let url = url.trim();
    if url.is_empty() {
        let _ = run(dir, &["remote", "remove", "origin"]);
        return Ok(());
    }
    if remote_url(dir).is_some() {
        run(dir, &["remote", "set-url", "origin", url])?;
    } else {
        run(dir, &["remote", "add", "origin", url])?;
    }
    Ok(())
}

/// 写仓库级 git 配置（TLS / 凭据），只落在 .git/config 里，不进版本库
pub fn set_config(dir: &Path, key: &str, value: &str) -> Result<(), String> {
    run(dir, &["config", "--local", key, value])?;
    Ok(())
}

pub fn get_config(dir: &Path, key: &str) -> Option<String> {
    run(dir, &["config", "--local", "--get", key])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn unset_config(dir: &Path, key: &str) {
    let _ = run(dir, &["config", "--local", "--unset", key]);
}

/// 有多少提交还没推上去（没有上游时返回 None）
pub fn ahead_count(dir: &Path) -> Option<usize> {
    let out = run(dir, &["rev-list", "--count", "@{u}..HEAD"]).ok()?;
    out.trim().parse::<usize>().ok()
}

const LEGACY_GITHUB_CREDENTIAL_FILE: &str = ".git/quill-credentials";
const GITHUB_CREDENTIAL_USER: &str = "x-access-token";

/// 探测已安装的 Git Credential Manager 版本；它把凭据交给系统凭据库保存。
fn credential_manager(dir: &Path) -> Option<&'static str> {
    for helper in ["credential-manager", "credential-manager-core"] {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(dir).arg(helper).arg("--version");
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        if cmd.output().map(|out| out.status.success()).unwrap_or(false) {
            return Some(helper);
        }
    }
    None
}

/// Force the platform's secure GCM store rather than honoring a plaintext-store
/// override from user-level Git configuration.
fn use_secure_credential_store(cmd: &mut Command) {
    #[cfg(windows)]
    cmd.env("GCM_CREDENTIAL_STORE", "wincredman");
    #[cfg(target_os = "macos")]
    cmd.env("GCM_CREDENTIAL_STORE", "keychain");
    #[cfg(target_os = "linux")]
    cmd.env("GCM_CREDENTIAL_STORE", "secretservice");
}

/// 通过 Git Credential Manager 的标准凭据协议安全地存取 GitHub Token。
/// Token 只通过 stdin 传入，不进入命令行参数、Git 配置或应用日志。
fn credential_manager_action(
    dir: &Path,
    helper: &str,
    action: &str,
    token: Option<&str>,
) -> Result<(), String> {
    let mut input = format!(
        "protocol=https\nhost=github.com\nusername={GITHUB_CREDENTIAL_USER}\n"
    );
    if let Some(token) = token {
        input.push_str("password=");
        input.push_str(token);
        input.push('\n');
    }
    input.push('\n');

    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .arg(helper)
        .arg(action)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    use_secure_credential_store(&mut cmd);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|_| "无法启动 Git Credential Manager；请安装或更新它".to_string())?;
    let write_result = child
        .stdin
        .take()
        .ok_or_else(|| "无法连接 Git Credential Manager".to_string())?
        .write_all(input.as_bytes());
    if write_result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("无法向系统凭据库传递 GitHub Token".into());
    }
    let status = child.wait().map_err(|_| "读取凭据库结果失败".to_string())?;
    if !status.success() {
        return Err("Git Credential Manager 未能完成凭据操作".into());
    }
    Ok(())
}

fn legacy_github_token(contents: &str) -> Option<&str> {
    contents
        .lines()
        .next()?
        .trim()
        .strip_prefix("https://x-access-token:")?
        .strip_suffix("@github.com")
}

fn credential_helper_config(helper_command: &str) -> Option<&'static str> {
    match helper_command {
        "credential-manager" => Some("manager"),
        "credential-manager-core" => Some("manager-core"),
        _ => None,
    }
}

fn configure_credential_helper(dir: &Path, helper_command: &str) -> Result<(), String> {
    let helper_config = credential_helper_config(helper_command)
        .ok_or_else(|| "不支持的 Git Credential Manager 版本".to_string())?;
    let _ = run(dir, &["config", "--local", "--unset-all", "credential.helper"]);
    set_config(dir, "credential.helper", helper_config)
}

/// 把旧版本写在仓库里的凭据迁移到 Git Credential Manager。
fn migrate_legacy_github_token(dir: &Path) -> Result<(), String> {
    let file = dir.join(LEGACY_GITHUB_CREDENTIAL_FILE);
    if !file.exists() {
        return Ok(());
    }
    let contents = std::fs::read_to_string(&file)
        .map_err(|_| "无法读取旧版 GitHub 凭据；请重新填写 Token".to_string())?;
    let token = legacy_github_token(&contents)
        .ok_or_else(|| "旧版 GitHub 凭据格式无法识别；请重新填写 Token".to_string())?;
    save_token(dir, token)
}

/// 将 Token 存入系统凭据库，并配置 Git 使用 Git Credential Manager。
pub fn save_token(dir: &Path, token: &str) -> Result<(), String> {
    let token = token.trim();
    let file = dir.join(LEGACY_GITHUB_CREDENTIAL_FILE);
    if token.is_empty() {
        let current_helper = get_config(dir, "credential.helper").unwrap_or_default();
        if let Some(helper) = credential_manager(dir) {
            credential_manager_action(dir, helper, "erase", None)?;
        } else if current_helper == "manager" || current_helper == "manager-core" {
            return Err("找不到 Git Credential Manager，无法从系统凭据库删除 Token".into());
        }
        if file.exists() {
            std::fs::remove_file(&file).map_err(|_| "无法删除旧版本地凭据文件".to_string())?;
        }
        let _ = run(dir, &["config", "--local", "--unset-all", "credential.helper"]);
        return Ok(());
    }
    if token.chars().any(char::is_control) {
        return Err("GitHub Token 含有无效控制字符".into());
    }
    let helper = credential_manager(dir).ok_or_else(|| {
        "未检测到 Git Credential Manager。请先安装它，再保存 Token".to_string()
    })?;
    credential_manager_action(dir, helper, "store", Some(token))?;
    configure_credential_helper(dir, helper)?;
    if file.exists() {
        std::fs::remove_file(&file).map_err(|_| "无法删除旧版本地凭据文件".to_string())?;
    }
    Ok(())
}

/// 推送到 origin。成功时返回 git 的输出（进度信息在 stderr 里）。
pub fn push(dir: &Path) -> Result<String, String> {
    if remote_url(dir).is_none() {
        return Err("还没配置远程仓库".into());
    }
    // 旧版本凭据只在明确的同步动作中迁移；若系统凭据库不可用则中止，
    // 不会继续使用仓库中的明文 Token。
    migrate_legacy_github_token(dir)?;
    let mut cmd = Command::new("git");
    // 无人值守：凭据缺失/需要交互时直接失败返回，绝不挂在提示上等输入 ——
    // 后台定时同步和「退出前补一次」都在这条路径上，卡住就等于卡住退出。
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .arg("-C")
        .arg(dir)
        .arg("-c")
        .arg("core.quotepath=false")
        .args(["push", "-u", "origin", "HEAD"]);
    use_secure_credential_store(&mut cmd);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法启动 git（装了吗？）: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    if !out.status.success() {
        // 把 git 的原话完整带回去，方便用户自己排查（网络/证书/认证）
        return Err(format!("{}{}", stderr.trim(), stdout.trim()));
    }
    let merged = format!("{}{}", stderr, stdout);
    Ok(merged.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command as Cmd;

    #[test]
    fn gcm_command_maps_to_git_helper_config() {
        assert_eq!(credential_helper_config("credential-manager"), Some("manager"));
        assert_eq!(
            credential_helper_config("credential-manager-core"),
            Some("manager-core")
        );
        assert_eq!(credential_helper_config("other"), None);
    }

    #[test]
    fn legacy_github_token_parser_accepts_only_the_expected_format() {
        let expected_format = concat!(
            "https://x-access-token:",
            "test-placeholder",
            "@github.com\n"
        );
        assert_eq!(legacy_github_token(expected_format), Some("test-placeholder"));
        assert_eq!(
            legacy_github_token("https://user:password@example.com\n"),
            None
        );
    }

    fn git(dir: &Path, args: &[&str]) {
        let st = Cmd::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"])
            .args(args)
            .status()
            .expect("需要装 git 才能跑这个测试");
        assert!(st.success(), "git {args:?}");
    }

    #[test]
    fn 单篇历史_只含这一篇_且改名后仍能跟上() {
        let dir = std::env::temp_dir().join(format!("quill-git-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        git(&dir, &["init", "-q"]);

        // 1) 新建 a.md；2) 另一篇 other.md（不该出现在 a 的历史里）；3) a.md 改一笔；4) 改名为 b.md
        std::fs::write(dir.join("a.md"), "第一版内容，足够长以便 git 识别改名\n第二行\n第三行\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "新建 a"]);
        std::fs::write(dir.join("other.md"), "别的文档\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "新建 other"]);
        std::fs::write(dir.join("a.md"), "第一版内容，足够长以便 git 识别改名\n第二行\n第三行\n第四行\n").unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "改 a"]);
        std::fs::rename(dir.join("a.md"), dir.join("b.md")).unwrap();
        git(&dir, &["add", "-A"]);
        git(&dir, &["commit", "-q", "-m", "改名为 b"]);

        let h = log_file(&dir, "b.md", 50).unwrap();
        let msgs: Vec<&str> = h.iter().map(|c| c.message.as_str()).collect();
        assert_eq!(msgs, vec!["改名为 b", "改 a", "新建 a"], "不含 other，且跨改名");
        // 每条的 files[0] 是「那次提交时」的路径：旧版本要用旧名字才取得到
        let names: Vec<&str> = h.iter().map(|c| c.files[0].as_str()).collect();
        assert_eq!(names, vec!["b.md", "a.md", "a.md"]);
        assert!(show_at(&dir, &h[2].hash, &h[2].files[0]).unwrap().contains("第一版"));

        // 整库历史不受影响
        assert_eq!(log(&dir, 50).unwrap().len(), 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn 保存提交_一分钟内同一篇合并_换篇或超窗口或已推送则不合并() {
        let base = std::env::temp_dir().join(format!("quill-git-coalesce-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let dir = base.join("work");
        let remote = base.join("remote.git");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(&remote).unwrap();
        git(&remote, &["init", "-q", "--bare"]);
        git(&dir, &["init", "-q"]);
        git(&dir, &["config", "user.name", "t"]);
        git(&dir, &["config", "user.email", "t@t"]);
        git(&dir, &["config", "commit.gpgsign", "false"]);
        let count = |d: &Path| log(d, 50).unwrap().len();
        let save = |text: &str, msg: &str, window: i64| {
            std::fs::write(dir.join("a.md"), text).unwrap();
            commit_all_coalescing(&dir, msg, window).unwrap().unwrap()
        };

        // 没有远端：同一篇、窗口内 -> 合并成一个提交
        save("v1", "更新《A》", 60);
        save("v2", "更新《A》", 60);
        assert_eq!(count(&dir), 1);
        assert_eq!(show_at(&dir, "HEAD", "a.md").unwrap().trim(), "v2");
        // 换一篇（说明不同）-> 新提交
        save("v3", "更新《B》", 60);
        assert_eq!(count(&dir), 2);
        // 超出窗口 -> 新提交
        save("v4", "更新《B》", -1);
        assert_eq!(count(&dir), 3);

        // 有远端：推送之前的提交可以改写，推送之后的不能
        git(&dir, &["remote", "add", "origin", remote.to_str().unwrap()]);
        git(&dir, &["push", "-q", "-u", "origin", "HEAD"]);
        save("v5", "更新《B》", 60);
        assert_eq!(count(&dir), 4, "HEAD 已在远端，必须另起提交");
        save("v6", "更新《B》", 60);
        assert_eq!(count(&dir), 4, "新提交还没推送，可以合并");
        // 没有改动 -> None
        assert!(commit_all_coalescing(&dir, "更新《B》", 60).unwrap().is_none());

        let _ = std::fs::remove_dir_all(&base);
    }
}
