//! 「用 Quill 打开」的命令行参数解析。
//!
//! 单独成模块、不依赖 tauri：这样不用拉起整套窗口栈也能直接跑单元测试。

use std::path::{Path, PathBuf};

/// 能当文档打开的扩展名，和前端 isImportable 保持一致
pub fn is_openable(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            matches!(
                e.to_ascii_lowercase().as_str(),
                "md" | "markdown" | "txt" | "text" | "epub"
            )
        })
        .unwrap_or(false)
}

/// 从命令行参数里挑出真实存在、能打开的文件（相对路径按 cwd 展开）。
/// 第 0 个参数是程序自己，`-` 开头的当作选项跳过。
pub fn paths_from_args(args: &[String], cwd: Option<&Path>) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter_map(|a| {
            let p = PathBuf::from(a);
            let p = match (p.is_relative(), cwd) {
                (true, Some(base)) => base.join(p),
                _ => p,
            };
            (p.is_file() && is_openable(&p)).then(|| p.to_string_lossy().into_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("quill-openargs-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        d.join(name)
    }

    #[test]
    fn 扩展名不分大小写() {
        for n in ["a.md", "a.MD", "a.markdown", "a.txt", "a.TXT", "a.epub", "a.EPUB"] {
            assert!(is_openable(Path::new(n)), "{n}");
        }
        for n in ["a.exe", "a.png", "a", "a.md.bak", ".md"] {
            assert!(!is_openable(Path::new(n)), "{n}");
        }
    }

    #[test]
    fn 只收真实存在的可打开文件() {
        let ok = tmp("ok.md");
        let bad = tmp("bad.png");
        std::fs::write(&ok, "x").unwrap();
        std::fs::write(&bad, "x").unwrap();
        let args = vec![
            "quill.exe".to_string(),
            "--flag".to_string(),
            ok.to_string_lossy().into_owned(),
            bad.to_string_lossy().into_owned(),
            tmp("missing.txt").to_string_lossy().into_owned(),
        ];
        assert_eq!(paths_from_args(&args, None), vec![ok.to_string_lossy().into_owned()]);
    }

    #[test]
    fn 第0个参数是程序自己_不当文件() {
        let me = tmp("self.md");
        std::fs::write(&me, "x").unwrap();
        let args = vec![me.to_string_lossy().into_owned()];
        assert!(paths_from_args(&args, None).is_empty());
    }

    #[test]
    fn 相对路径按cwd展开() {
        let f = tmp("rel.txt");
        std::fs::write(&f, "x").unwrap();
        let args = vec!["quill.exe".to_string(), "rel.txt".to_string()];
        let got = paths_from_args(&args, f.parent());
        assert_eq!(got, vec![f.to_string_lossy().into_owned()]);
        // 没给 cwd 时相对路径按进程当前目录找，这里找不到，应为空
        assert!(paths_from_args(&args, None).is_empty());
    }
}
