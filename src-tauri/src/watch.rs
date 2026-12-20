//! 文档库监听：别的编辑器 / git / 同步工具改了文件，Quill 立刻知道。
//!
//! 以前只在窗口重新聚焦时对一眼磁盘；两个窗口并排摆着、Quill 一直没拿到焦点时，
//! 外面改了什么它是看不见的。这里补上实时那一半，聚焦检查仍然保留当兜底。
//!
//! 只负责「告诉前端哪些文件变了」，不做任何判断 ——
//! 是不是自己刚存的、要不要载入新版本、要不要弹冲突框，都由前端已有的摘要比对决定。

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// 一阵连续写入（保存、git 切分支、同步）静默这么久才通知一次
const QUIET: Duration = Duration::from_millis(300);
/// 单批最多攒这么多事件，免得一直不静默就一直不通知
const MAX_BATCH: usize = 2000;

/// 把 watcher 放进 tauri 的状态里留着：一旦被 drop，监听就停了
#[allow(dead_code)]
pub struct VaultWatcher(Mutex<RecommendedWatcher>);

/// 只关心文档本身和元数据（星标 / 标签 / 批注），别的（临时文件、锁文件）一律忽略。
/// 返回相对仓库根的文件名，去重并排序。
pub fn changed_names(root: &Path, paths: &[PathBuf]) -> Vec<String> {
    let mut out: Vec<String> = paths
        .iter()
        .filter_map(|p| {
            let rel = p.strip_prefix(root).ok()?;
            if rel.components().any(|c| c.as_os_str() == ".git") {
                return None;
            }
            let name = rel.to_str()?.replace('\\', "/");
            let file = rel.file_name()?.to_str()?;
            (file.ends_with(".md") || file == ".quill-meta.json").then_some(name)
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

/// 监听 `dir`，每攒够一阵静默就把变化的文件名交给 `on_batch`（在后台线程里调用）。
/// 单独拎出来是为了不依赖 tauri 也能测。
pub fn watch_dir<F>(dir: PathBuf, on_batch: F) -> notify::Result<RecommendedWatcher>
where
    F: Fn(Vec<String>) + Send + 'static,
{
    let (tx, rx) = mpsc::channel::<PathBuf>();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            // 只是被读了一下不算变化
            if !matches!(ev.kind, EventKind::Access(_)) {
                for p in ev.paths {
                    let _ = tx.send(p);
                }
            }
        }
    })?;
    // 仓库是平铺的，不递归：.git 里每次提交的上百个事件就根本不会进来
    watcher.watch(&dir, RecursiveMode::NonRecursive)?;

    std::thread::spawn(move || {
        // watcher 被 drop 后 tx 随之销毁，recv 返回 Err，线程自然退出
        while let Ok(first) = rx.recv() {
            let mut batch = vec![first];
            while batch.len() < MAX_BATCH {
                match rx.recv_timeout(QUIET) {
                    Ok(p) => batch.push(p),
                    Err(_) => break,
                }
            }
            let names = changed_names(&dir, &batch);
            if !names.is_empty() {
                on_batch(names);
            }
        }
    });
    Ok(watcher)
}

pub fn start(app: AppHandle, dir: PathBuf) -> notify::Result<VaultWatcher> {
    let watcher = watch_dir(dir, move |names| {
        // 主窗口 + 所有完整编辑窗口都要知道（便签 / 磁贴不处理这个事件，不发）
        for (label, _) in app.webview_windows() {
            if label == "main" || label.starts_with("doc-") {
                let _ = app.emit_to(label.as_str(), "quill:vault-changed", names.clone());
            }
        }
    })?;
    Ok(VaultWatcher(Mutex::new(watcher)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> PathBuf {
        PathBuf::from(s)
    }

    #[test]
    fn 只收文档和元数据() {
        let root = p("/v");
        let got = changed_names(
            &root,
            &[
                p("/v/a.md"),
                p("/v/.quill-meta.json"),
                p("/v/.quill-meta.json.tmp"),
                p("/v/notes.txt"),
                p("/v/b.md"),
            ],
        );
        assert_eq!(got, vec![".quill-meta.json", "a.md", "b.md"]);
    }

    #[test]
    fn git_目录和仓库外的路径一律忽略() {
        let root = p("/v");
        let got = changed_names(&root, &[p("/v/.git/COMMIT_EDITMSG.md"), p("/other/a.md")]);
        assert!(got.is_empty());
    }

    #[test]
    fn 去重且排序() {
        let root = p("/v");
        let got = changed_names(&root, &[p("/v/b.md"), p("/v/a.md"), p("/v/b.md")]);
        assert_eq!(got, vec!["a.md", "b.md"]);
    }

    #[test]
    fn 真实监听_外部写文件会通知_git_目录里的不会() {
        let dir = std::env::temp_dir().join(format!("quill-watch-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        let (tx, rx) = mpsc::channel();
        let _w = watch_dir(dir.clone(), move |names| {
            let _ = tx.send(names);
        })
        .unwrap();

        // 先做 git 目录里的写入，再写文档：只应该收到文档
        std::fs::write(dir.join(".git").join("x.md"), "g").unwrap();
        std::fs::write(dir.join("a.md"), "hello").unwrap();
        let mut seen: Vec<String> = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            if let Ok(names) = rx.recv_timeout(Duration::from_millis(500)) {
                seen.extend(names);
                if seen.iter().any(|n| n == "a.md") {
                    break;
                }
            }
        }
        seen.sort();
        seen.dedup();
        assert_eq!(seen, vec!["a.md"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
