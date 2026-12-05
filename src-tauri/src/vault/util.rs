//! 仓库内通用的小工具：时间、文件名、提交。

use std::io::Write;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use crate::git;

/** 自动保存提交合并窗口（秒）：同一篇文档一分钟内的连续保存，折成一个提交 */
pub(super) const SAVE_COALESCE_SECS: i64 = 60;

/** 专门给「保存」用的提交：短时间内同一篇的连续保存并进同一个提交（见 `git::commit_all_coalescing`） */
pub(super) fn commit_save(dir: &Path, message: &str) -> Option<String> {
    if !git::has_repo(dir) {
        return None;
    }
    git::commit_all_coalescing(dir, message, SAVE_COALESCE_SECS)
        .ok()
        .flatten()
}

/// FNV-1a 32 —— 手写的，只为「这一版还是不是我看到的那一版」这一个判断。
///
/// 不是密码学哈希。它防的是**内容错位**（文件在别处被改过，按老坐标写回去
/// 就抹掉了别人的改动），不是防恶意构造。
pub(super) fn fnv1a32(bytes: &[u8]) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for b in bytes {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    h
}

/// 正文写入的串行锁。
///
/// 两件事靠它：一是「读摘要 → 判断冲突 → 写盘」必须是一个整体（中间插进一次
/// 整篇保存，校验就失效了）；二是整篇保存和「按章写回」不能同时写同一个文件。
pub(super) static SAVE_LOCK: Mutex<()> = Mutex::new(());

pub(super) fn ms(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(super) fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub(super) fn count_chars(s: &str) -> u64 {
    s.chars().filter(|c| !c.is_whitespace()).count() as u64
}

/// 防路径穿越：只允许仓库根下的普通文件名
pub(super) fn safe_name(file: &str) -> Result<String, String> {
    if file.is_empty()
        || file.contains("..")
        || file.contains('/')
        || file.contains('\\')
        || file.starts_with('.')
    {
        return Err(format!("非法文件名: {file}"));
    }
    Ok(file.to_string())
}

/// 标题 → 文件名（Windows 非法字符替换 + 长度收敛）
pub fn title_to_file(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| match c {
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if (c as u32) < 0x20 => ' ',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let short: String = trimmed.chars().take(60).collect();
    if short.is_empty() {
        "未命名.md".to_string()
    } else {
        format!("{short}.md")
    }
}

pub(super) fn unique_file(dir: &Path, base: &str) -> String {
    if !dir.join(base).exists() {
        return base.to_string();
    }
    let stem = base.trim_end_matches(".md");
    let mut n = 2;
    loop {
        let candidate = format!("{stem} {n}.md");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
        n += 1;
    }
}

/// 对外暴露一个「提交一次」的入口：备份恢复这类从仓库外面改动文件的路径要用
pub fn commit_now(dir: &Path, message: &str) -> Option<String> {
    commit(dir, message)
}

pub(super) fn commit(dir: &Path, message: &str) -> Option<String> {
    if !git::has_repo(dir) {
        return None;
    }
    // 提交失败不该让保存本身失败：文件已经安全落盘了，
    // 下次保存会把它一起带进历史。
    git::commit_all(dir, message).ok().flatten()
}

/// 原子写：先写同目录临时文件并落盘，再 rename 覆盖目标。
///
/// `fs::write` 是「截断 + 写」，写到一半崩溃 / 断电 / 磁盘满，原文件就只剩半截甚至清空；
/// rename 在同一分区上是原子的，要么看到旧版，要么看到完整的新版。
/// 临时文件名以 `.` 开头且不以 `.md` 结尾，文件监听和文档列表都会忽略它。
///
/// Windows 上目标被杀软 / 同步盘短暂占用时 rename 可能失败，此时退回直接写入，
/// 宁可退回旧行为也不要让保存失败。
pub(crate) fn atomic_write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".into());
    let tmp = path.with_file_name(format!(".{name}.quill-tmp"));
    let written = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()
    })();
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    if std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return std::fs::write(path, bytes);
    }
    Ok(())
}

#[cfg(test)]
mod atomic_tests {
    use super::*;

    #[test]
    fn atomic_write_replaces_content_and_leaves_no_temp() {
        let dir = std::env::temp_dir().join(format!("quill-atomic-{}", now_secs()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("a.md");
        atomic_write(&f, "第一版".as_bytes()).unwrap();
        atomic_write(&f, "第二版，更长一些".as_bytes()).unwrap();
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "第二版，更长一些");
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".quill-tmp"))
            .collect();
        assert!(leftovers.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
