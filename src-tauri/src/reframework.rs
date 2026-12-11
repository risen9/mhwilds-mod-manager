//! Installing and updating REFramework, which Wilds mods need: it loads
//! loose files, the `pak_mods` folder, and Lua scripts.

use crate::archive::{ModOption, OptionFile};
use crate::game::GamePaths;
use crate::mods::{InstallMeta, InstalledMod, ModSource, Store};
use anyhow::{Result, anyhow, bail};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use walkdir::WalkDir;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub channel: String,
    pub tag: String,
    pub published_at: String,
    pub url: String,
}

/// Latest build. Nightly builds follow game updates within hours; the stable
/// release is older and may not work with the current game version.
pub async fn latest(channel: &str) -> Result<Release> {
    let (repo, asset) = match channel {
        "stable" => ("praydog/REFramework", "MHWILDS.zip"),
        _ => ("praydog/REFramework-nightly", "REFramework.zip"),
    };
    let v: Value = reqwest::Client::builder()
        .user_agent(concat!("WildsModManager/", env!("CARGO_PKG_VERSION")))
        .build()?
        .get(format!("https://api.github.com/repos/{repo}/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let url = v["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|x| x["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(asset))))
        .and_then(|x| x["browser_download_url"].as_str())
        .ok_or_else(|| anyhow!("No {asset} in the latest {repo} release"))?;
    Ok(Release {
        channel: if channel == "stable" { "stable".into() } else { "nightly".into() },
        tag: v["tag_name"].as_str().unwrap_or("").to_string(),
        published_at: v["published_at"].as_str().unwrap_or("").to_string(),
        url: url.to_string(),
    })
}

/// Short version label: "nightly-01470-dc8a6f…" -> "nightly 1470".
pub fn short_tag(tag: &str) -> String {
    let mut parts = tag.split('-');
    match (parts.next(), parts.next()) {
        (Some("nightly"), Some(n)) => format!("nightly {}", n.trim_start_matches('0')),
        _ => tag.to_string(),
    }
}

/// Find the dinput8.dll for Wilds in an extracted release: a folder named
/// for the game if there is one, else the one nearest the top.
pub fn find_dll(dir: &Path) -> Option<String> {
    let mut found: Vec<String> = WalkDir::new(dir)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file() && e.file_name().to_string_lossy().eq_ignore_ascii_case("dinput8.dll"))
        .map(|e| e.path().strip_prefix(dir).unwrap_or(e.path()).to_string_lossy().replace('\\', "/"))
        .collect();
    found.sort_by_key(|p| (!p.to_lowercase().contains("mhwilds"), p.matches('/').count()));
    found.into_iter().next()
}

/// Turn an extracted release into the managed "REFramework" mod: only
/// dinput8.dll is installed (the README says the rest is for VR). Replaces
/// any earlier REFramework mod and goes first in the load order.
pub fn install_extracted(store: &mut Store, g: &GamePaths, dir: &Path, rel: &Release) -> Result<InstalledMod> {
    let Some(dll) = find_dll(dir) else { bail!("The REFramework download has no dinput8.dll in it.") };
    let opt = ModOption {
        label: "REFramework".into(),
        info: None,
        preview: None,
        files: vec![OptionFile { src: dll, dest: "dinput8.dll".into(), pak: false }],
        size: 0,
    };
    let meta = InstallMeta {
        name: "REFramework".into(),
        author: "praydog".into(),
        version: short_tag(&rel.tag),
        summary: format!("Mod framework that loads loose files, pak_mods and scripts. {} build from GitHub.", rel.channel),
        thumbnail_url: None,
        category: "REFramework".into(),
        source: Some(ModSource { provider: "github".into(), mod_id: 0, file_id: 0, file_name: rel.tag.clone(), file_version: rel.channel.clone() }),
    };
    let mut m = store.add_option(g, dir, &opt, &meta, false, true)?;
    m.enabled = true;
    // Old copies: the managed one, or a dinput8-only mod such as Fluffy's "RE Framework".
    let old: Vec<String> = store
        .lib
        .mods
        .iter()
        .filter(|x| x.reframework || (x.files.len() == 1 && x.files[0].path.eq_ignore_ascii_case("dinput8.dll")))
        .map(|x| x.id.clone())
        .collect();
    for id in old {
        store.uninstall(g, &id)?;
    }
    store.lib.mods.insert(0, m.clone());
    store.set_enabled(std::slice::from_ref(&m.id), true)?;
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mods::tests::fake_game;
    use std::fs;

    #[test]
    fn installs_and_replaces() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        let dir = root.join("rel");
        fs::create_dir_all(dir.join("MHWILDS")).unwrap();
        fs::write(dir.join("dinput8.dll"), "other").unwrap();
        fs::write(dir.join("MHWILDS/dinput8.dll"), "wilds").unwrap();
        assert_eq!(find_dll(&dir).as_deref(), Some("MHWILDS/dinput8.dll"));
        let rel = Release { channel: "nightly".into(), tag: "nightly-01470-abc".into(), published_at: String::new(), url: String::new() };
        let m = install_extracted(&mut s, &g, &dir, &rel).unwrap();
        assert_eq!(m.version, "nightly 1470");
        install_extracted(&mut s, &g, &dir, &rel).unwrap();
        assert_eq!(s.lib.mods.len(), 1);
        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.ref_dll()).unwrap(), "wilds");
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }
}
