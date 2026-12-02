//! 元数据（`.quill-meta.json`）：星标、标签、批注、平行稿。
//!
//! 几类东西共用一个文件，所以所有写入口都走 `edit_meta` 这一把锁。

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::util::{commit, safe_name};

/// 星标、标签等少量元数据，也跟着 git 走
const META_FILE: &str = ".quill-meta.json";

/// 一条批注。
///
/// 批注是「人对某段文字的评价」，属于元数据而不是正文，所以**绝不写进 .md**——
/// 它存在 .quill-meta.json 里，照样跟着 git 走、能推远程、换机器还在。
/// quote 存选中的原文片段：正文改过之后靠它在文档里重新定位。
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub id: String,
    pub quote: String,
    pub note: String,
    pub created: i64,
    #[serde(default)]
    pub resolved: bool,
    /// 荧光笔颜色（yellow / green / blue / pink / purple）。老批注没有这个字段，
    /// 读出来是 None、写回去也不出现，所以不影响已有的 .quill-meta.json。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// 批注标签（伏笔 / 金句…，见前端 annotTags.ts）。
    /// 以前这里漏了这个字段：前端传来的 tags 在反序列化时被悄悄丢掉，
    /// 桌面版里批注打的标签一重开就没了（只有浏览器模式存得住）。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

/// 一份平行稿：同一篇文档的另一个写法（Markdown 全文快照）。
///
/// 和批注一样属于元数据，不进正文 .md、不出现在文档库里，但跟着 git 走。
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub id: String,
    pub name: String,
    pub created: i64,
    pub md: String,
}

/// 一张设定卡：人物 / 地点 / 物品等的名字、别称和一句话设定。
///
/// 整个文档库共用一份（长篇小说会分成很多篇，设定不属于某一篇），
/// 和批注、平行稿一样存在 .quill-meta.json 里，跟着 git 走。
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub name: String,
    /// 类别：人物 / 地点 / 物品 / 其他（前端自定，这里不限制）
    #[serde(default)]
    pub kind: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    /// 容易写错的写法：体检会把它们当成「错写=正写」来提醒
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub wrongs: Vec<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub created: i64,
}

#[derive(Serialize, Deserialize, Default, Clone)]
pub struct VaultMeta {
    #[serde(default)]
    pub starred: Vec<String>,
    #[serde(default)]
    pub tags: HashMap<String, Vec<String>>,
    /// 文件名 → 该文档的批注
    #[serde(default)]
    pub comments: HashMap<String, Vec<Comment>>,
    /// 文件名 → 该文档的平行稿
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub drafts: HashMap<String, Vec<Draft>>,
    /// 设定卡（整个文档库共用）
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cards: Vec<Card>,
}

pub fn read_meta(dir: &Path) -> VaultMeta {
    std::fs::read_to_string(dir.join(META_FILE))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(super) fn write_meta(dir: &Path, meta: &VaultMeta) -> Result<(), String> {
    let text = serde_json::to_string_pretty(meta).map_err(|e| e.to_string())?;
    let path = dir.join(META_FILE);
    // 先写临时文件再改名：`fs::write` 是「截断 + 写」，写到一半被打断就只剩半个 JSON。
    // 临时文件留在同一目录（同盘才能 rename），写完之后立刻改走，窗口极短。
    let tmp = dir.join(".quill-meta.json.tmp");
    std::fs::write(&tmp, text).map_err(|e| format!("写元数据失败: {e}"))?;
    std::fs::rename(&tmp, &path).map_err(|e| format!("落盘元数据失败: {e}"))
}

/*
 * `.quill-meta.json` 里同时住着星标、标签、批注三类东西，而每个写入口都是
 * 「整体读出来 → 改一个字段 → 整体写回去」。两件事同时发生（一边打标签、
 * 一边写批注）就会互相覆盖：A 读完还没写，B 也读了一份旧的，B 先写、A 后写，
 * B 的改动就没了 —— 标签「打着打着就掉」就是这么来的。
 *
 * 所以所有写入口都必须在同一把锁里做完整的读-改-写，别再各写各的。
 */
static META_LOCK: Mutex<()> = Mutex::new(());

/// 在锁保护下改一次元数据。**所有**写入口都走这里。
fn edit_meta<T>(dir: &Path, f: impl FnOnce(&mut VaultMeta) -> T) -> Result<T, String> {
    // 前一个持锁者 panic 过也要能继续用，所以不吃 poison
    let _guard = META_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut meta = read_meta(dir);
    let out = f(&mut meta);
    write_meta(dir, &meta)?;
    Ok(out)
}

pub fn star(dir: &Path, file: &str, starred: bool) -> Result<(), String> {
    let name = safe_name(file)?;
    edit_meta(dir, |meta| {
        meta.starred.retain(|f| f != &name);
        if starred {
            meta.starred.push(name.clone());
        }
    })?;
    let verb = if starred { "收藏" } else { "取消收藏" };
    commit(dir, &format!("{verb}《{}》", name.trim_end_matches(".md")));
    Ok(())
}

pub fn set_tags(dir: &Path, file: &str, tags: Vec<String>) -> Result<(), String> {
    let name = safe_name(file)?;
    edit_meta(dir, |meta| {
        let cleaned: Vec<String> = tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        if cleaned.is_empty() {
            meta.tags.remove(&name);
        } else {
            meta.tags.insert(name.clone(), cleaned);
        }
    })?;
    commit(dir, &format!("标签《{}》", name.trim_end_matches(".md")));
    Ok(())
}

/// 某篇文档的全部批注
pub fn comments_of(dir: &Path, file: &str) -> Vec<Comment> {
    let name = match safe_name(file) {
        Ok(n) => n,
        Err(_) => return Vec::new(),
    };
    read_meta(dir)
        .comments
        .get(&name)
        .cloned()
        .unwrap_or_default()
}

/// 整体覆盖某篇文档的批注（批注量小，不值得做增量接口）
pub fn set_comments(dir: &Path, file: &str, list: Vec<Comment>) -> Result<(), String> {
    let name = safe_name(file)?;
    edit_meta(dir, |meta| {
        if list.is_empty() {
            meta.comments.remove(&name);
        } else {
            meta.comments.insert(name.clone(), list);
        }
    })?;
    let _ = commit(dir, &format!("批注《{}》", name.trim_end_matches(".md")));
    Ok(())
}

/// 某篇文档的全部平行稿
pub fn drafts_of(dir: &Path, file: &str) -> Vec<Draft> {
    let name = match safe_name(file) {
        Ok(n) => n,
        Err(_) => return Vec::new(),
    };
    read_meta(dir).drafts.get(&name).cloned().unwrap_or_default()
}

/// 整体覆盖某篇文档的平行稿
pub fn set_drafts(dir: &Path, file: &str, list: Vec<Draft>) -> Result<(), String> {
    let name = safe_name(file)?;
    edit_meta(dir, |meta| {
        if list.is_empty() {
            meta.drafts.remove(&name);
        } else {
            meta.drafts.insert(name.clone(), list);
        }
    })?;
    let _ = commit(dir, &format!("平行稿《{}》", name.trim_end_matches(".md")));
    Ok(())
}

/// 全部设定卡
pub fn cards_of(dir: &Path) -> Vec<Card> {
    read_meta(dir).cards
}

/// 整体覆盖设定卡
pub fn set_cards(dir: &Path, cards: Vec<Card>) -> Result<(), String> {
    edit_meta(dir, |meta| meta.cards = cards)?;
    let _ = commit(dir, "设定卡");
    Ok(())
}

pub fn all_tags(dir: &Path) -> Vec<String> {
    let meta = read_meta(dir);
    let mut out: Vec<String> = Vec::new();
    for tags in meta.tags.values() {
        for t in tags {
            if !out.contains(t) {
                out.push(t.clone());
            }
        }
    }
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("quill-meta-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn draft(id: &str, md: &str) -> Draft {
        Draft { id: id.into(), name: format!("稿{id}"), created: 1, md: md.into() }
    }

    #[test]
    fn drafts_round_trip_and_clear() {
        let d = tmp("drafts");
        assert!(drafts_of(&d, "a.md").is_empty());
        set_drafts(&d, "a.md", vec![draft("1", "# A\n\n正文"), draft("2", "另一版")]).unwrap();
        let got = drafts_of(&d, "a.md");
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].md, "# A\n\n正文");
        assert!(drafts_of(&d, "b.md").is_empty());
        set_drafts(&d, "a.md", vec![]).unwrap();
        assert!(drafts_of(&d, "a.md").is_empty());
        // 清空后元数据里不留空的 drafts 字段
        let text = std::fs::read_to_string(d.join(META_FILE)).unwrap();
        assert!(!text.contains("drafts"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn comment_tags_survive_a_round_trip() {
        let d = tmp("ctags");
        let c = Comment {
            id: "c1".into(),
            quote: "原文".into(),
            note: "".into(),
            created: 1,
            resolved: true,
            color: None,
            tags: vec!["伏笔".into(), "金句".into()],
        };
        set_comments(&d, "a.md", vec![c]).unwrap();
        let got = comments_of(&d, "a.md");
        assert_eq!(got[0].tags, vec!["伏笔".to_string(), "金句".to_string()]);
        assert!(got[0].resolved);
        // 没标签的老批注：文件里不写 tags 字段，也能读回来
        let c2 = Comment { id: "c2".into(), quote: "q".into(), note: "n".into(), created: 2, resolved: false, color: None, tags: vec![] };
        set_comments(&d, "b.md", vec![c2]).unwrap();
        let json = serde_json::to_string(&comments_of(&d, "b.md")).unwrap();
        assert!(!json.contains("tags"));
        assert!(comments_of(&d, "b.md")[0].tags.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn cards_round_trip_and_stay_out_of_other_fields() {
        let d = tmp("cards");
        assert!(cards_of(&d).is_empty());
        let c = Card {
            id: "k1".into(),
            name: "张三丰".into(),
            kind: "人物".into(),
            aliases: vec!["张真人".into()],
            wrongs: vec!["张三峰".into()],
            note: "武当创始人".into(),
            created: 1,
        };
        set_cards(&d, vec![c]).unwrap();
        let got = cards_of(&d);
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].aliases, vec!["张真人".to_string()]);
        assert_eq!(got[0].wrongs, vec!["张三峰".to_string()]);
        // 旧文件（没有 cards 字段）照样能读
        std::fs::write(d.join(META_FILE), "{\"starred\":[]}").unwrap();
        assert!(cards_of(&d).is_empty());
        set_cards(&d, vec![]).unwrap();
        let text = std::fs::read_to_string(d.join(META_FILE)).unwrap();
        assert!(!text.contains("cards"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn old_meta_without_drafts_still_loads() {
        let d = tmp("old");
        std::fs::write(d.join(META_FILE), "{\"starred\":[\"a.md\"]}").unwrap();
        let m = read_meta(&d);
        assert_eq!(m.starred, vec!["a.md".to_string()]);
        assert!(m.drafts.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn drafts_do_not_disturb_comments_or_tags() {
        let d = tmp("mix");
        set_tags(&d, "a.md", vec!["草稿".into()]).unwrap();
        set_drafts(&d, "a.md", vec![draft("1", "x")]).unwrap();
        let m = read_meta(&d);
        assert_eq!(m.tags.get("a.md").unwrap(), &vec!["草稿".to_string()]);
        assert_eq!(m.drafts.get("a.md").unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }
}
