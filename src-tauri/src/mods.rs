//! The mod library and the deploy engine.
//!
//! Every installed mod keeps its own copy of its files in
//! `<game>/_WildsModManager/library/<mod id>/`. Turning mods on and off and
//! reordering them only changes the library record. "Apply" then makes the
//! game folder match it:
//!
//! - loose files (`natives/...`, `reframework/...`, `dinput8.dll`) are hard
//!   linked to the same path in the game folder;
//! - `.pak` files are linked into REFramework's `pak_mods` folder as
//!   `x0000-<name>.pak`, numbered in load order;
//! - when two mods ship the same file, the one later in the load order wins;
//! - every file written is recorded in a manifest, so turning a mod off
//!   removes exactly its files, and anything that was there before a mod
//!   replaced it is backed up and put back.

use crate::archive::{self, ModOption, ScanResult};
use crate::game::{self, GamePaths};
use anyhow::{Context, Result, anyhow, bail};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModSource {
    /// Always "nexus" for now.
    #[serde(default = "default_provider")]
    pub provider: String,
    pub mod_id: i64,
    /// 0 when only the mod is known (e.g. imported from Fluffy).
    pub file_id: i64,
    pub file_name: String,
    pub file_version: String,
}

fn default_provider() -> String {
    "nexus".into()
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModFile {
    /// Path inside the mod's library folder; for game files also the path
    /// relative to the game folder. `/`-separated.
    pub path: String,
    /// A pak file: deployed into `pak_mods` under a numbered name.
    #[serde(default)]
    pub pak: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMod {
    pub id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub thumbnail_url: Option<String>,
    /// Preview image inside the mod's library folder.
    #[serde(default)]
    pub preview: Option<String>,
    pub category: String,
    /// Mods with the same bundle show as one entry with variants.
    #[serde(default)]
    pub bundle: String,
    pub source: Option<ModSource>,
    pub files: Vec<ModFile>,
    pub enabled: bool,
    pub size: u64,
    pub installed_at: DateTime<Utc>,
    /// Set for the REFramework install the app manages itself.
    #[serde(default)]
    pub reframework: bool,
    /// A copy made with Mangie's armor tool: the mod it was first made from.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub changed_from: Option<String>,
}

impl InstalledMod {
    /// Shared by an outfit part and all its copies for other armor.
    pub fn origin(&self) -> &str {
        self.changed_from.as_deref().unwrap_or(&self.id)
    }

    /// What the mod puts in the game: two mods with the same key are copies.
    pub fn content_key(&self) -> String {
        content_key(self.files.iter().map(|f| (f.path.as_str(), f.pak)), self.size)
    }
}

pub fn content_key<'a>(files: impl Iterator<Item = (&'a str, bool)>, size: u64) -> String {
    let set: std::collections::BTreeSet<String> = files.map(|(p, pak)| if pak { format!("pak:{}", p.to_lowercase()) } else { p.to_lowercase() }).collect();
    format!("{size}|{}", set.into_iter().collect::<Vec<_>>().join("|"))
}

/// Variants of one option, like "Body Gloss Option (Oily)" and "(Wet)" in
/// the same bundle: only one of them should be on. Returns the shared part.
pub fn exclusive_key(m: &InstalledMod) -> Option<String> {
    let name = m.name.trim();
    if m.bundle.is_empty() || !name.ends_with(')') {
        return None;
    }
    let base = name[..name.rfind('(')?].trim();
    (!base.is_empty()).then(|| format!("{}|{}", m.bundle.to_lowercase(), base.to_lowercase()))
}

/// Bump when `Store::tidy` learns a new one-time fix.
pub const TIDY_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub enabled: Vec<String>,
}

/// What the last "Disable all" switched off, so it can be undone.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DisabledAll {
    pub profile: String,
    pub ids: Vec<String>,
}

/// One file the app put in the game folder.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Deployed {
    /// Path relative to the game folder, as written.
    pub dest: String,
    pub mod_id: String,
    /// The library file it came from (relative to the mod's folder).
    pub src: String,
    pub size: u64,
    pub mtime: i64,
    /// What was there before, moved into the backup folder.
    pub backup: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    /// In load order: later mods win.
    pub mods: Vec<InstalledMod>,
    pub profiles: Vec<Profile>,
    pub active_profile: String,
    /// True after "Launch vanilla" removed every mod; "Launch modded" restores.
    #[serde(default)]
    pub vanilla_mode: bool,
    /// Keyed by lowercase dest.
    #[serde(default)]
    pub deployed: BTreeMap<String, Deployed>,
    /// Steam build id at the last apply, to notice game updates.
    #[serde(default)]
    pub last_build_id: Option<String>,
    #[serde(default)]
    pub last_applied: Option<DateTime<Utc>>,
    /// One-time library fixes already run (see `Store::tidy`).
    #[serde(default)]
    pub tidied: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled_all: Option<DisabledAll>,
}

impl Default for Library {
    fn default() -> Self {
        Self {
            mods: vec![],
            profiles: vec![Profile { id: "default".into(), name: "Default".into(), enabled: vec![] }],
            active_profile: "default".into(),
            vanilla_mode: false,
            deployed: BTreeMap::new(),
            last_build_id: None,
            last_applied: None,
            tidied: TIDY_VERSION,
            disabled_all: None,
        }
    }
}

/// Metadata supplied by the caller when finishing an install.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstallMeta {
    pub name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub thumbnail_url: Option<String>,
    pub category: String,
    pub source: Option<ModSource>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Staged {
    pub staging_id: String,
    /// Where the unpacked files are, so the picker can show preview images.
    pub dir: String,
    pub scan: ScanResult,
}

/// The options picked from one downloaded file. Several files of a mod are
/// installed together, after one round of picking.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BatchItem {
    pub staging_id: String,
    /// Empty: nothing picked from this file, so it is thrown away.
    pub choices: Vec<usize>,
    pub meta: InstallMeta,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BatchResult {
    pub staging_id: String,
    pub installed: Vec<InstalledMod>,
    pub error: Option<String>,
}

/// A game file that more than one enabled mod ships.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub file: String,
    /// Mod ids in load order; the last one wins.
    pub mods: Vec<String>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub add: usize,
    pub remove: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ApplyReport {
    pub added: usize,
    pub removed: usize,
    pub backed_up: usize,
    /// REFramework settings switched on so the mods load.
    pub ref_settings: Vec<String>,
}

/// Where EMV Engine (and pose tools built on it) look for poses.
const POSES_DIR: &str = "reframework/data/EMV_Engine/Poses";

/// A pose pack that ships bare .json files, without the folder they belong in.
/// The library keeps them as shipped; they get their folder when deployed.
fn is_bare_poses(files: &[ModFile]) -> bool {
    !files.is_empty() && files.iter().all(|f| !f.pak && !f.path.contains('/') && f.path.to_lowercase().ends_with(".json"))
}

struct Want {
    mod_id: String,
    src: String,
    dest: String,
}

pub struct Store {
    path: PathBuf,
    pub lib: Library,
}

impl Store {
    pub fn load(path: PathBuf) -> Self {
        let lib = fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Self { path, lib }
    }

    pub fn save(&self) -> Result<()> {
        if let Some(p) = self.path.parent() {
            fs::create_dir_all(p)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self.lib)?)?;
        fs::rename(tmp, &self.path)?;
        Ok(())
    }

    fn find(&self, id: &str) -> Result<usize> {
        self.lib.mods.iter().position(|m| m.id == id).ok_or_else(|| anyhow!("mod not found"))
    }

    // ---------- install ----------

    pub fn discard_staging(&self, g: &GamePaths, staging_id: &str) {
        if is_simple_id(staging_id) {
            fs::remove_dir_all(g.staging().join(staging_id)).ok();
        }
    }

    /// Install the chosen options of a staged archive. Each option becomes
    /// its own mod; several options from one download share a bundle.
    pub fn finalize(&mut self, g: &GamePaths, staging_id: &str, choices: &[usize], meta: InstallMeta, enable: bool) -> Result<Vec<InstalledMod>> {
        self.finalize_with(g, staging_id, choices, meta, enable, false, &[])
    }

    /// Install what was picked from several files of one mod. A file that
    /// fails keeps its staging folder so it can be tried again; the others
    /// still go in.
    pub fn finalize_batch(&mut self, g: &GamePaths, items: Vec<BatchItem>, enable: bool) -> Vec<BatchResult> {
        let together = items.iter().map(|i| i.choices.len()).sum::<usize>() > 1;
        let mut added: Vec<String> = vec![];
        let mut out = vec![];
        for i in items {
            if i.choices.is_empty() {
                self.discard_staging(g, &i.staging_id);
                continue;
            }
            let res = self.finalize_with(g, &i.staging_id, &i.choices, i.meta, enable, together, &added);
            let (installed, error) = match res {
                Ok(m) => (m, None),
                Err(e) => (vec![], Some(format!("{e:#}"))),
            };
            added.extend(installed.iter().map(|m| m.id.clone()));
            out.push(BatchResult { staging_id: i.staging_id, installed, error });
        }
        out
    }

    /// `together`: this is one of several parts installed at once, so it is
    /// named after its file and grouped under the mod. `keep`: mods that must
    /// not count as an old copy, because they were picked in the same go.
    #[allow(clippy::too_many_arguments)]
    fn finalize_with(&mut self, g: &GamePaths, staging_id: &str, choices: &[usize], meta: InstallMeta, enable: bool, together: bool, keep: &[String]) -> Result<Vec<InstalledMod>> {
        if !is_simple_id(staging_id) {
            bail!("bad staging id");
        }
        let dir = g.staging().join(staging_id);
        let scan = archive::scan(&dir)?;
        let chosen: Vec<&ModOption> = choices.iter().filter_map(|i| scan.options.get(*i)).collect();
        if chosen.is_empty() {
            bail!("Pick at least one option to install.");
        }

        // Updating a file from the same mod page replaces the old copy in place.
        let mut insert_at = None;
        if let Some(src) = &meta.source
            && src.mod_id > 0
        {
            let dests: HashSet<String> = chosen.iter().flat_map(|o| o.files.iter().map(|f| f.dest.to_lowercase())).collect();
            let replaced: Vec<String> = self
                .lib
                .mods
                .iter()
                .filter(|m| {
                    !keep.contains(&m.id)
                        && m.source.as_ref().is_some_and(|s| s.provider == src.provider && s.mod_id == src.mod_id)
                        && (m.source.as_ref().is_some_and(|s| s.file_id == src.file_id) || m.files.iter().any(|f| dests.contains(&f.path.to_lowercase())))
                })
                .map(|m| m.id.clone())
                .collect();
            for old in replaced {
                insert_at = Some(insert_at.unwrap_or(usize::MAX).min(self.find(&old)?));
                self.uninstall(g, &old)?;
            }
        }

        let multi = chosen.len() > 1 || together;
        // A file with one option goes by the file's name on the mod page.
        let file_name = meta.source.as_ref().map(|s| s.file_name.trim().to_string()).filter(|n| together && scan.options.len() == 1 && !n.is_empty());
        let mut added = vec![];
        for opt in chosen {
            let mut m = self.add_option(g, &dir, opt, &meta, multi, false)?;
            m.enabled = enable;
            if let Some(n) = file_name.as_ref().filter(|_| opt.info.as_ref().is_none_or(|i| i.name.trim().is_empty())) {
                m.name = n.clone();
            }
            if m.name.is_empty() {
                m.name = meta.name.clone();
            }
            added.push(m);
        }
        fs::remove_dir_all(&dir).ok();
        let at = insert_at.unwrap_or(self.lib.mods.len()).min(self.lib.mods.len());
        for (i, m) in added.iter().enumerate() {
            self.lib.mods.insert(at + i, m.clone());
            if enable {
                self.mark_in_profile(&m.id, true);
            }
        }
        self.save()?;
        Ok(added)
    }

    /// Copy (hard link where possible) one option's files into the library.
    /// Returns the new mod; the caller adds it to the list.
    pub fn add_option(&self, g: &GamePaths, base: &Path, opt: &ModOption, meta: &InstallMeta, multi: bool, reframework: bool) -> Result<InstalledMod> {
        let id = uuid::Uuid::new_v4().to_string();
        let lib_dir = g.library().join(&id);
        fs::create_dir_all(&lib_dir)?;
        let mut files = vec![];
        let mut seen = HashSet::new();
        let mut size = 0;
        for f in &opt.files {
            let path = clean_rel(&f.dest).ok_or_else(|| anyhow!("unsafe path in mod: {}", f.dest))?;
            if !seen.insert(path.to_lowercase()) {
                continue;
            }
            let src = base.join(&f.src);
            size += fs::metadata(&src).map(|m| m.len()).unwrap_or(0);
            link_or_copy(&src, &lib_dir.join(&path)).with_context(|| format!("copying {}", f.src))?;
            files.push(ModFile { path, pak: f.pak });
        }
        let preview = opt.preview.as_ref().and_then(|p| {
            let ext = Path::new(p).extension()?.to_string_lossy().to_lowercase();
            let name = format!("_preview.{ext}");
            link_or_copy(&base.join(p), &lib_dir.join(&name)).ok().map(|_| name)
        });
        let info = opt.info.clone().unwrap_or_default();
        let name = if !info.name.trim().is_empty() || multi || meta.name.is_empty() { opt.display_name() } else { meta.name.clone() };
        let bundle = if !info.bundle.is_empty() {
            info.bundle.clone()
        } else if multi {
            meta.name.clone()
        } else {
            String::new()
        };
        Ok(InstalledMod {
            id,
            name,
            author: if info.author.is_empty() { meta.author.clone() } else { info.author.clone() },
            version: if info.version.is_empty() { meta.version.clone() } else { info.version.clone() },
            summary: if info.description.is_empty() { meta.summary.clone() } else { info.description.clone() },
            thumbnail_url: meta.thumbnail_url.clone(),
            preview,
            category: if info.category.is_empty() { meta.category.clone() } else { info.category.clone() },
            bundle,
            source: meta.source.clone(),
            files,
            enabled: false,
            size,
            installed_at: Utc::now(),
            reframework,
            changed_from: None,
        })
    }

    pub fn mark_in_profile(&mut self, id: &str, enable: bool) {
        let active = self.lib.active_profile.clone();
        if let Some(p) = self.lib.profiles.iter_mut().find(|p| p.id == active) {
            p.enabled.retain(|x| x != id);
            if enable {
                p.enabled.push(id.to_string());
            }
        }
    }

    // ---------- library edits (take effect on apply) ----------

    pub fn set_enabled(&mut self, ids: &[String], enable: bool) -> Result<()> {
        let mut picked: HashSet<String> = HashSet::new();
        // Turning on a whole bundle: of a part and its copies for other
        // armor, keep the one that's on, else the newest.
        let skip: HashSet<String> = if enable && ids.len() > 1 {
            let mut best: HashMap<&str, &InstalledMod> = HashMap::new();
            let mods: Vec<&InstalledMod> = self.lib.mods.iter().filter(|m| ids.contains(&m.id)).collect();
            for m in &mods {
                let b = best.entry(m.origin()).or_insert(m);
                if (m.enabled, m.installed_at) > (b.enabled, b.installed_at) {
                    *b = m;
                }
            }
            mods.iter().filter(|m| !m.enabled && best[m.origin()].id != m.id).map(|m| m.id.clone()).collect()
        } else {
            HashSet::new()
        };
        for id in ids.iter().filter(|id| !skip.contains(*id)) {
            let i = self.find(id)?;
            let excl = exclusive_key(&self.lib.mods[i]);
            if enable && let Some(k) = &excl {
                // Turning on a whole bundle picks the first of each set of variants.
                if !picked.insert(k.clone()) {
                    continue;
                }
                let others: Vec<String> = self.lib.mods.iter().filter(|m| m.id != *id && m.enabled && exclusive_key(m).as_ref() == Some(k)).map(|m| m.id.clone()).collect();
                if ids.len() > 1 && !others.is_empty() {
                    // One is already on: keep that choice.
                    continue;
                }
                for o in others {
                    let j = self.find(&o)?;
                    self.lib.mods[j].enabled = false;
                    self.mark_in_profile(&o, false);
                }
            }
            self.lib.mods[i].enabled = enable;
            self.mark_in_profile(id, enable);
        }
        self.lib.vanilla_mode = false;
        self.save()
    }

    /// Turn every mod off and remember which were on.
    pub fn disable_all(&mut self) -> Result<()> {
        let ids: Vec<String> = self.lib.mods.iter().filter(|m| m.enabled).map(|m| m.id.clone()).collect();
        if ids.is_empty() {
            return Ok(());
        }
        self.lib.disabled_all = Some(DisabledAll { profile: self.lib.active_profile.clone(), ids: ids.clone() });
        self.set_enabled(&ids, false)
    }

    /// Turn exactly those mods on again. Unlike `set_enabled` on many mods,
    /// this never skips variants: whatever was on comes back. Mods turned on
    /// since then stay on, unless they are another variant of one coming back.
    pub fn undo_disable_all(&mut self) -> Result<()> {
        let active = &self.lib.active_profile;
        let Some(was) = self.lib.disabled_all.take_if(|d| d.profile == *active) else {
            bail!("There is nothing to undo in this profile.");
        };
        let ids: HashSet<String> = was.ids.into_iter().collect();
        let keys: HashSet<String> = self.lib.mods.iter().filter(|m| ids.contains(&m.id)).filter_map(exclusive_key).collect();
        let mut changes = vec![];
        for m in &mut self.lib.mods {
            let on = ids.contains(&m.id) || (m.enabled && !exclusive_key(m).is_some_and(|k| keys.contains(&k)));
            if on != m.enabled {
                m.enabled = on;
                changes.push((m.id.clone(), on));
            }
        }
        for (id, on) in changes {
            self.mark_in_profile(&id, on);
        }
        self.lib.vanilla_mode = false;
        self.save()
    }

    /// Set the load order. `ids` may list only some mods; they move into the
    /// slots those mods held, in the given order.
    pub fn reorder(&mut self, ids: &[String]) -> Result<()> {
        let set: HashSet<&String> = ids.iter().collect();
        let mut slots: Vec<usize> = self.lib.mods.iter().enumerate().filter(|(_, m)| set.contains(&m.id)).map(|(i, _)| i).collect();
        if slots.len() != ids.len() {
            bail!("unknown mod in the new order");
        }
        slots.sort();
        let by_id: HashMap<String, InstalledMod> = self.lib.mods.iter().filter(|m| set.contains(&m.id)).map(|m| (m.id.clone(), m.clone())).collect();
        for (slot, id) in slots.into_iter().zip(ids) {
            self.lib.mods[slot] = by_id[id].clone();
        }
        self.save()
    }

    pub fn rename(&mut self, id: &str, name: &str, bundle: Option<&str>) -> Result<()> {
        let i = self.find(id)?;
        if !name.trim().is_empty() {
            self.lib.mods[i].name = name.trim().to_string();
        }
        if let Some(b) = bundle {
            self.lib.mods[i].bundle = b.trim().to_string();
        }
        self.save()
    }

    pub fn uninstall(&mut self, g: &GamePaths, id: &str) -> Result<()> {
        let idx = self.find(id)?;
        self.lib.mods.remove(idx);
        for p in &mut self.lib.profiles {
            p.enabled.retain(|x| x != id);
        }
        // Deployed copies are hard links, so the game keeps working until the
        // next apply removes them.
        fs::remove_dir_all(g.library().join(id)).ok();
        self.save()
    }

    // ---------- clean-up ----------

    /// Fix up libraries from older versions. Safe to run on every load:
    /// - mods installed twice (an earlier Fluffy import could add everything
    ///   again) are merged into one;
    /// - once: loose paks that share a name ("[MM] Essential Files - ...")
    ///   are grouped into one bundle.
    ///
    /// Returns how many duplicates were removed.
    pub fn tidy(&mut self, g: &GamePaths) -> Result<usize> {
        let mut changed = false;
        let removed = self.merge_duplicates(g);
        changed |= removed > 0;
        if self.lib.tidied < 1 {
            group_loose_paks(&mut self.lib.mods);
        }
        if self.lib.tidied < TIDY_VERSION {
            self.lib.tidied = TIDY_VERSION;
            changed = true;
        }
        if changed {
            self.save()?;
        }
        Ok(removed)
    }

    fn merge_duplicates(&mut self, g: &GamePaths) -> usize {
        let mut groups: BTreeMap<String, Vec<usize>> = BTreeMap::new();
        for (i, m) in self.lib.mods.iter().enumerate() {
            if !m.files.is_empty() {
                groups.entry(m.content_key()).or_default().push(i);
            }
        }
        let mut drop: HashMap<String, String> = HashMap::new(); // dropped id -> kept id
        for idx in groups.into_values().filter(|v| v.len() > 1) {
            // Keep the one that's on (then the managed REFramework, then one with a Nexus link).
            let keep = *idx
                .iter()
                .max_by_key(|&&i| {
                    let m = &self.lib.mods[i];
                    (m.enabled, m.reframework, m.source.is_some(), m.preview.is_some(), std::cmp::Reverse(i))
                })
                .unwrap();
            for &i in &idx {
                if i == keep {
                    continue;
                }
                let d = self.lib.mods[i].clone();
                let k = &mut self.lib.mods[keep];
                if k.source.is_none() {
                    k.source = d.source.clone();
                }
                if k.bundle.is_empty() {
                    k.bundle = d.bundle.clone();
                }
                // Installing it again counts as recent.
                k.installed_at = k.installed_at.max(d.installed_at);
                drop.insert(d.id.clone(), k.id.clone());
            }
        }
        if drop.is_empty() {
            return 0;
        }
        self.lib.mods.retain(|m| !drop.contains_key(&m.id));
        for p in &mut self.lib.profiles {
            let mut seen = HashSet::new();
            p.enabled = p.enabled.iter().map(|id| drop.get(id).cloned().unwrap_or_else(|| id.clone())).filter(|id| seen.insert(id.clone())).collect();
        }
        if let Some(d) = &mut self.lib.disabled_all {
            for id in &mut d.ids {
                if let Some(k) = drop.get(id) {
                    *id = k.clone();
                }
            }
        }
        // The kept copy has the same files, so what's in the game folder now
        // simply belongs to it.
        for d in self.lib.deployed.values_mut() {
            if let Some(k) = drop.get(&d.mod_id) {
                d.mod_id = k.clone();
            }
        }
        for id in drop.keys() {
            if is_simple_id(id) {
                fs::remove_dir_all(g.library().join(id)).ok();
            }
        }
        drop.len()
    }

    // ---------- profiles ----------

    pub fn apply_profile(&mut self, profile_id: &str) -> Result<()> {
        let p = self.lib.profiles.iter().find(|p| p.id == profile_id).ok_or_else(|| anyhow!("profile not found"))?;
        let want: HashSet<String> = p.enabled.iter().cloned().collect();
        for m in &mut self.lib.mods {
            m.enabled = want.contains(&m.id);
        }
        self.lib.active_profile = profile_id.to_string();
        self.lib.vanilla_mode = false;
        self.save()
    }

    pub fn create_profile(&mut self, name: &str, copy_current: bool) -> Result<Profile> {
        let enabled = if copy_current { self.lib.mods.iter().filter(|m| m.enabled).map(|m| m.id.clone()).collect() } else { vec![] };
        let p = Profile { id: uuid::Uuid::new_v4().to_string(), name: name.trim().to_string(), enabled };
        self.lib.profiles.push(p.clone());
        self.save()?;
        Ok(p)
    }

    pub fn rename_profile(&mut self, id: &str, name: &str) -> Result<()> {
        let p = self.lib.profiles.iter_mut().find(|p| p.id == id).ok_or_else(|| anyhow!("profile not found"))?;
        p.name = name.trim().to_string();
        self.save()
    }

    pub fn delete_profile(&mut self, id: &str) -> Result<()> {
        if self.lib.profiles.len() <= 1 {
            bail!("You need at least one profile.");
        }
        if self.lib.active_profile == id {
            bail!("Switch to another profile before deleting this one.");
        }
        self.lib.profiles.retain(|p| p.id != id);
        self.save()
    }

    // ---------- deploy ----------

    /// What the game folder should hold, keyed by lowercase dest; later mods
    /// overwrite earlier ones. Also returns every file's providers.
    fn wanted(&self) -> (BTreeMap<String, Want>, BTreeMap<String, Vec<String>>) {
        let mut want: BTreeMap<String, Want> = BTreeMap::new();
        let mut providers: BTreeMap<String, Vec<String>> = BTreeMap::new();
        if self.lib.vanilla_mode {
            return (want, providers);
        }
        let mut pak_no = 0;
        for m in self.lib.mods.iter().filter(|m| m.enabled) {
            let poses = is_bare_poses(&m.files);
            for f in &m.files {
                let dest = if poses {
                    format!("{POSES_DIR}/{}", f.path)
                } else if f.pak {
                    let name = f.path.rsplit('/').next().unwrap_or(&f.path);
                    let d = format!("pak_mods/x{pak_no:04}-{name}");
                    pak_no += 1;
                    d
                } else {
                    f.path.clone()
                };
                let key = dest.to_lowercase();
                if !f.pak {
                    providers.entry(key.clone()).or_default().push(m.id.clone());
                }
                want.insert(key, Want { mod_id: m.id.clone(), src: f.path.clone(), dest });
            }
        }
        (want, providers)
    }

    fn same(d: &Deployed, w: &Want) -> bool {
        d.mod_id == w.mod_id && d.src == w.src && d.dest == w.dest
    }

    pub fn pending(&self) -> Pending {
        let (want, _) = self.wanted();
        let remove = self.lib.deployed.iter().filter(|(k, d)| !want.get(*k).is_some_and(|w| Self::same(d, w))).count();
        let add = want.iter().filter(|(k, w)| !self.lib.deployed.get(*k).is_some_and(|d| Self::same(d, w))).count();
        Pending { add, remove }
    }

    pub fn conflicts(&self) -> Vec<Conflict> {
        let (_, providers) = self.wanted();
        providers.into_iter().filter(|(_, v)| v.len() > 1).map(|(file, mods)| Conflict { file, mods }).collect()
    }

    /// Make the game folder match the library.
    pub fn apply(&mut self, g: &GamePaths) -> Result<ApplyReport> {
        if game::is_running() {
            bail!("Close Monster Hunter Wilds first. Its files are locked while it runs.");
        }
        let (want, _) = self.wanted();
        let mut report = ApplyReport::default();
        let res = self.apply_inner(g, &want, &mut report);
        // Save whatever got done, even after an error.
        self.lib.last_build_id = game::build_id(g).or(self.lib.last_build_id.take());
        self.lib.last_applied = Some(Utc::now());
        self.save()?;
        res?;

        // Make sure REFramework loads what we just deployed.
        if g.ref_dll().is_file() || g.ref_config().is_file() {
            let has_pak = want.values().any(|w| w.dest.starts_with("pak_mods/"));
            let has_loose = want.values().any(|w| w.dest.to_lowercase().starts_with("natives/"));
            let before = game::read_ref_config(g);
            let mut keys = vec![];
            if has_pak {
                keys.push((game::KEY_PAK_DIR, "true"));
            }
            if has_loose {
                keys.push((game::KEY_LOOSE, "true"));
            }
            if !keys.is_empty() && game::set_ref_config(g, &keys).unwrap_or(false) {
                report.ref_settings = keys.iter().filter(|(k, _)| before.get(*k).is_none_or(|v| v != "true")).map(|(k, _)| k.to_string()).collect();
            }
        }
        Ok(report)
    }

    fn apply_inner(&mut self, g: &GamePaths, want: &BTreeMap<String, Want>, report: &mut ApplyReport) -> Result<()> {
        // 1. Take away what shouldn't be there (or comes from a different place now).
        let stale: Vec<String> = self.lib.deployed.iter().filter(|(k, d)| !want.get(*k).is_some_and(|w| Self::same(d, w))).map(|(k, _)| k.clone()).collect();
        let mut dirs = HashSet::new();
        for key in stale {
            let d = self.lib.deployed[&key].clone();
            let dest = g.root.join(&d.dest);
            if let Ok(meta) = fs::symlink_metadata(&dest) {
                // A file a mod rewrote while the game ran (e.g. a script's
                // settings) goes back into the library so nothing is lost.
                let src = g.library().join(&d.mod_id).join(&d.src);
                if src.parent().is_some_and(|p| p.is_dir()) && (meta.len() != d.size || mtime(&meta) != d.mtime) {
                    fs::remove_file(&src).ok();
                    move_file(&dest, &src).with_context(|| format!("saving {}", d.dest))?;
                } else {
                    fs::remove_file(&dest).with_context(|| format!("removing {}", d.dest))?;
                }
            }
            if let Some(b) = &d.backup {
                let from = g.backup().join(b);
                if from.exists() && !dest.exists() {
                    move_file(&from, &dest)?;
                }
            }
            if let Some(p) = dest.parent() {
                dirs.insert(p.to_path_buf());
            }
            self.lib.deployed.remove(&key);
            report.removed += 1;
        }
        prune_empty_dirs(g, dirs);

        // 2. Put in what's missing.
        for (key, w) in want {
            if self.lib.deployed.get(key).is_some_and(|d| Self::same(d, w)) {
                continue;
            }
            let src = g.library().join(&w.mod_id).join(&w.src);
            if !src.is_file() {
                bail!("A file of one of your mods is missing from its library folder: {}. Reinstall that mod.", w.src);
            }
            let dest = g.root.join(&w.dest);
            let mut backup = None;
            if fs::symlink_metadata(&dest).is_ok() {
                // Not ours: keep it and put it back when this file goes away.
                let b = w.dest.clone();
                let to = g.backup().join(&b);
                fs::remove_file(&to).ok();
                move_file(&dest, &to).with_context(|| format!("backing up {}", w.dest))?;
                backup = Some(b);
                report.backed_up += 1;
            }
            link_or_copy(&src, &dest).with_context(|| format!("installing {}", w.dest))?;
            let meta = fs::metadata(&dest)?;
            self.lib.deployed.insert(key.clone(), Deployed { dest: w.dest.clone(), mod_id: w.mod_id.clone(), src: w.src.clone(), size: meta.len(), mtime: mtime(&meta), backup });
            report.added += 1;
        }
        Ok(())
    }

    /// Remove every deployed file, for a vanilla launch. Keeps the profile.
    pub fn vanilla(&mut self, g: &GamePaths) -> Result<ApplyReport> {
        self.lib.vanilla_mode = true;
        self.apply(g)
    }

    pub fn modded(&mut self, g: &GamePaths) -> Result<ApplyReport> {
        self.lib.vanilla_mode = false;
        self.apply(g)
    }

    /// Files in the mod folders of the game that this app didn't put there.
    pub fn unmanaged(&self, g: &GamePaths) -> Vec<String> {
        let mut out = vec![];
        for dir in [g.natives(), g.pak_mods()] {
            for e in walkdir::WalkDir::new(&dir).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
                let rel = e.path().strip_prefix(&g.root).unwrap_or(e.path()).to_string_lossy().replace('\\', "/");
                if !self.lib.deployed.contains_key(&rel.to_lowercase()) {
                    out.push(rel);
                }
            }
        }
        out.sort();
        out
    }

    /// Folder that holds a mod's files.
    pub fn mod_dir(&self, g: &GamePaths, id: &str) -> Result<PathBuf> {
        self.find(id)?;
        Ok(g.library().join(id))
    }
}

/// Extract an archive (or copy a bare .pak) into a fresh staging folder and
/// list the installable options.
pub fn stage(g: &GamePaths, archive_path: &Path) -> Result<Staged> {
    let staging_id = uuid::Uuid::new_v4().to_string();
    let dir = g.staging().join(&staging_id);
    if archive::is_archive(archive_path) {
        archive::extract_recursive(archive_path, &dir)?;
    } else if archive_path.is_dir() {
        copy_tree(archive_path, &dir.join(archive_path.file_name().unwrap_or_default()))?;
    } else {
        fs::create_dir_all(&dir)?;
        fs::copy(archive_path, dir.join(archive_path.file_name().ok_or_else(|| anyhow!("bad path"))?))?;
    }
    let scan = archive::scan(&dir)?;
    if scan.options.is_empty() {
        fs::remove_dir_all(&dir).ok();
        bail!("Nothing to install was found: no natives or reframework folder, no .pak files and no modinfo.ini.");
    }
    Ok(Staged { staging_id, dir: dir.to_string_lossy().to_string(), scan })
}

pub fn copy_tree(from: &Path, to: &Path) -> Result<()> {
    for e in walkdir::WalkDir::new(from).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
        let rel = e.path().strip_prefix(from)?;
        link_or_copy(e.path(), &to.join(rel))?;
    }
    Ok(())
}

fn mtime(m: &fs::Metadata) -> i64 {
    m.modified().ok().map(|t| DateTime::<Utc>::from(t).timestamp_millis()).unwrap_or(0)
}

/// Delete folders that deploying emptied, up to (not including) the game's
/// top-level mod folders.
fn prune_empty_dirs(g: &GamePaths, dirs: HashSet<PathBuf>) {
    let stops = [g.root.clone(), g.natives(), g.pak_mods(), g.reframework(), g.reframework().join("autorun"), g.reframework().join("plugins"), g.reframework().join("data")];
    let mut dirs: Vec<PathBuf> = dirs.into_iter().collect();
    dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
    for d in dirs {
        let mut cur = Some(d.as_path());
        while let Some(c) = cur {
            if stops.iter().any(|s| s == c) || !c.starts_with(&g.root) || fs::remove_dir(c).is_err() {
                break;
            }
            cur = c.parent();
        }
    }
}

/// Normalise a relative path from an archive. Rejects anything that could
/// escape the game folder.
pub fn clean_rel(p: &str) -> Option<String> {
    let parts: Vec<&str> = p.split(['/', '\\']).filter(|s| !s.is_empty() && *s != ".").collect();
    if parts.is_empty() || parts.iter().any(|s| *s == ".." || s.contains(':')) {
        return None;
    }
    Some(parts.join("/"))
}

pub fn is_simple_id(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Hard link (same drive, instant, no extra space), else copy.
pub fn link_or_copy(from: &Path, to: &Path) -> Result<()> {
    if let Some(p) = to.parent() {
        fs::create_dir_all(p)?;
    }
    if fs::hard_link(from, to).is_err() {
        fs::copy(from, to).with_context(|| format!("copying to {}", to.display()))?;
    }
    Ok(())
}

/// Rename, falling back to copy+delete across drives.
pub fn move_file(from: &Path, to: &Path) -> Result<()> {
    if let Some(p) = to.parent() {
        fs::create_dir_all(p)?;
    }
    if fs::rename(from, to).is_err() {
        fs::copy(from, to)?;
        fs::remove_file(from)?;
    }
    Ok(())
}

/// Loose paks that aren't part of a bundle but share a name prefix
/// ("[MM] Essential Files - Body Gloss Option (Oily)", "... - Body Pubic
/// Option") belong together.
pub fn group_loose_paks(mods: &mut [InstalledMod]) {
    let prefix = |m: &InstalledMod| -> Option<String> {
        if !m.bundle.is_empty() || m.reframework || m.files.is_empty() || !m.files.iter().all(|f| f.pak) {
            return None;
        }
        let (p, _) = m.name.split_once(" - ")?;
        let p = p.trim();
        (!p.is_empty()).then(|| p.to_string())
    };
    let mut count: HashMap<String, usize> = HashMap::new();
    for m in mods.iter() {
        if let Some(p) = prefix(m) {
            *count.entry(p.to_lowercase()).or_default() += 1;
        }
    }
    for m in mods.iter_mut() {
        if let Some(p) = prefix(m)
            && count.get(&p.to_lowercase()).is_some_and(|&n| n > 1)
        {
            m.bundle = archive::bundle_name(&p);
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    pub fn fake_game() -> (PathBuf, GamePaths) {
        let root = std::env::temp_dir().join(format!("wmm-game-{}", uuid::Uuid::new_v4())).join("MonsterHunterWilds");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("MonsterHunterWilds.exe"), b"exe").unwrap();
        (root.clone(), GamePaths::new(&root))
    }

    pub fn make_zip(path: &Path, files: &[(&str, &str)]) {
        let mut z = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for (n, body) in files {
            z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(body.as_bytes()).unwrap();
        }
        z.finish().unwrap();
    }

    fn install(s: &mut Store, g: &GamePaths, root: &Path, name: &str, files: &[(&str, &str)], choices: &[usize]) -> Vec<InstalledMod> {
        let z = root.join(format!("{name}.zip"));
        make_zip(&z, files);
        let st = stage(g, &z).unwrap();
        s.finalize(g, &st.staging_id, choices, InstallMeta { name: name.into(), ..Default::default() }, true).unwrap()
    }

    #[test]
    fn deploy_order_backup_and_undeploy() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        // Something not ours already sits where a mod wants to write.
        fs::create_dir_all(g.natives().join("STM")).unwrap();
        fs::write(g.natives().join("STM/shared.tex"), "original").unwrap();
        fs::write(g.ref_dll(), "ref").unwrap();

        let a = install(&mut s, &g, &root, "A", &[("natives/STM/shared.tex", "from A"), ("natives/STM/a.mesh", "a"), ("A.pak", "pak a")], &[0]);
        // A game-folder layout with a pak beside it is one mod.
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].files.iter().filter(|f| f.pak).count(), 1);
        let b = install(&mut s, &g, &root, "B", &[("natives/STM/shared.tex", "from B"), ("B.pak", "pak b")], &[0]);
        assert_eq!(s.pending(), Pending { add: 4, remove: 0 });
        assert_eq!(s.conflicts().len(), 1);

        let r = s.apply(&g).unwrap();
        assert_eq!((r.added, r.backed_up), (4, 1));
        assert_eq!(r.ref_settings.len(), 2);
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "from B");
        assert_eq!(fs::read_to_string(g.pak_mods().join("x0000-A.pak")).unwrap(), "pak a");
        assert_eq!(fs::read_to_string(g.pak_mods().join("x0001-B.pak")).unwrap(), "pak b");
        assert_eq!(s.pending(), Pending::default());

        // Reorder: A after B, so A wins and its pak sorts last.
        let ids: Vec<String> = s.lib.mods.iter().map(|m| m.id.clone()).collect();
        s.reorder(&[ids[1].clone(), ids[0].clone()]).unwrap();
        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "from A");
        assert_eq!(fs::read_to_string(g.pak_mods().join("x0001-A.pak")).unwrap(), "pak a");
        assert!(!g.pak_mods().join("x0001-B.pak").exists() && g.pak_mods().join("x0000-B.pak").exists());

        // Disable everything: game folder goes back to how it was.
        let all: Vec<String> = s.lib.mods.iter().map(|m| m.id.clone()).collect();
        s.set_enabled(&all, false).unwrap();
        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "original");
        assert!(!g.natives().join("STM/a.mesh").exists());
        assert!(fs::read_dir(g.pak_mods()).unwrap().next().is_none());
        assert!(s.lib.deployed.is_empty());

        // Vanilla / modded round trip and uninstall.
        s.set_enabled(&[b[0].id.clone()], true).unwrap();
        s.apply(&g).unwrap();
        s.vanilla(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "original");
        s.modded(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "from B");
        s.uninstall(&g, &b[0].id).unwrap();
        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/shared.tex")).unwrap(), "original");
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn user_edits_to_deployed_files_are_kept() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        let m = install(&mut s, &g, &root, "Script", &[("reframework/autorun/x.lua", "code"), ("reframework/data/x.json", "{}")], &[0]);
        s.apply(&g).unwrap();
        // A script rewrites its settings file (replacing the hard link).
        let p = g.reframework().join("data/x.json");
        fs::remove_file(&p).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&p, "{\"saved\":1}").unwrap();
        s.set_enabled(&[m[0].id.clone()], false).unwrap();
        s.apply(&g).unwrap();
        assert!(!p.exists());
        assert_eq!(fs::read_to_string(g.library().join(&m[0].id).join("reframework/data/x.json")).unwrap(), "{\"saved\":1}");
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn updates_replace_in_place_and_profiles() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        install(&mut s, &g, &root, "First", &[("First.pak", "1")], &[0]);
        let src = |file_id| Some(ModSource { provider: "nexus".into(), mod_id: 7, file_id, ..Default::default() });
        let z = root.join("v1.zip");
        make_zip(&z, &[("natives/STM/x.tex", "v1")]);
        let st = stage(&g, &z).unwrap();
        s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Mod".into(), source: src(1), ..Default::default() }, true).unwrap();
        install(&mut s, &g, &root, "Last", &[("Last.pak", "1")], &[0]);
        let z = root.join("v2.zip");
        make_zip(&z, &[("natives/STM/x.tex", "v2")]);
        let st = stage(&g, &z).unwrap();
        s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Mod v2".into(), source: src(2), ..Default::default() }, true).unwrap();
        let names: Vec<&str> = s.lib.mods.iter().map(|m| m.name.as_str()).collect();
        assert_eq!(names, vec!["First", "Mod v2", "Last"]);

        let p = s.create_profile("Empty", false).unwrap();
        s.apply_profile(&p.id).unwrap();
        assert!(s.lib.mods.iter().all(|m| !m.enabled));
        s.apply_profile("default").unwrap();
        assert_eq!(s.lib.mods.iter().filter(|m| m.enabled).count(), 3);
        let s2 = Store::load(root.join("library.json"));
        assert_eq!(s2.lib.mods.len(), 3);
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn installs_parts_of_several_files_together() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        let part = |file_id: i64, file_name: &str, files: &[(&str, &str)], choices: &[usize]| {
            let z = root.join(format!("{file_id}.zip"));
            make_zip(&z, files);
            BatchItem {
                staging_id: stage(&g, &z).unwrap().staging_id,
                choices: choices.to_vec(),
                meta: InstallMeta {
                    name: "Armor".into(),
                    source: Some(ModSource { provider: "nexus".into(), mod_id: 7, file_id, file_name: file_name.into(), ..Default::default() }),
                    ..Default::default()
                },
            }
        };
        // Red and Blue ship the same game file; picking both must keep both.
        let batch = vec![
            part(1, "Red", &[("natives/STM/x.tex", "red")], &[0]),
            part(2, "Blue", &[("natives/STM/x.tex", "blue")], &[0]),
            part(3, "Extras", &[("Hat/natives/STM/h.tex", "h"), ("Cape/natives/STM/c.tex", "c")], &[1]),
            part(4, "Unwanted", &[("natives/STM/u.tex", "u")], &[]),
            BatchItem { staging_id: uuid::Uuid::new_v4().to_string(), choices: vec![0], meta: InstallMeta::default() },
        ];
        let res = s.finalize_batch(&g, batch, true);
        assert_eq!(res.iter().map(|r| r.error.is_some()).collect::<Vec<_>>(), vec![false, false, false, true]);
        let got: Vec<(&str, &str)> = s.lib.mods.iter().map(|m| (m.name.as_str(), m.bundle.as_str())).collect();
        assert_eq!(got, vec![("Red", "Armor"), ("Blue", "Armor"), ("Hat", "Armor")]);
        assert_eq!(fs::read_dir(g.staging()).unwrap().count(), 0);

        // Installing one of the files again still replaces its old copy.
        let again = vec![part(2, "Blue", &[("natives/STM/y.tex", "blue2")], &[0])];
        assert!(s.finalize_batch(&g, again, true)[0].error.is_none());
        assert_eq!(s.lib.mods.len(), 3);
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn disable_all_can_be_undone() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        let names = ["Gloss (Oily)", "Gloss (Wet)", "Hat", "Cape"];
        let ids: Vec<String> = names.iter().map(|n| install(&mut s, &g, &root, n, &[(&format!("{n}.pak"), n)], &[0])[0].id.clone()).collect();
        for m in &mut s.lib.mods[..2] {
            m.bundle = "Body".into();
        }
        // Both variants were on, and Cape was off on purpose.
        s.set_enabled(&ids[3..], false).unwrap();
        s.apply(&g).unwrap();
        let on = |s: &Store| s.lib.mods.iter().map(|m| m.enabled).collect::<Vec<_>>();
        assert!(s.undo_disable_all().is_err());

        s.disable_all().unwrap();
        assert_eq!(on(&s), [false; 4]);
        // Survives a restart, and nothing is left to apply afterwards.
        let mut s = Store::load(root.join("library.json"));
        s.undo_disable_all().unwrap();
        assert_eq!(on(&s), [true, true, true, false]);
        assert_eq!(s.lib.profiles[0].enabled.len(), 3);
        assert_eq!(s.pending(), Pending::default());
        assert!(s.undo_disable_all().is_err());

        // A mod turned on in between stays on.
        s.disable_all().unwrap();
        s.set_enabled(&ids[3..], true).unwrap();
        s.undo_disable_all().unwrap();
        assert_eq!(on(&s), [true; 4]);

        // Another profile has nothing to undo, and doesn't lose this one's.
        s.disable_all().unwrap();
        let p = s.create_profile("Other", false).unwrap();
        s.apply_profile(&p.id).unwrap();
        assert!(s.undo_disable_all().is_err());
        s.apply_profile("default").unwrap();
        s.undo_disable_all().unwrap();
        assert_eq!(on(&s), [true; 4]);
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn bare_poses_go_where_pose_tools_read_them() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        let m = install(&mut s, &g, &root, "Pack", &[("Sit.json", "{}"), ("Stand.JSON", "{}")], &[0]);
        // Up to v0.1.6 they were put at the top of the game folder.
        let src = g.library().join(&m[0].id).join("Sit.json");
        let old = root.join("Sit.json");
        link_or_copy(&src, &old).unwrap();
        let meta = fs::metadata(&old).unwrap();
        s.lib.deployed.insert("sit.json".into(), Deployed { dest: "Sit.json".into(), mod_id: m[0].id.clone(), src: "Sit.json".into(), size: meta.len(), mtime: mtime(&meta), backup: None });
        // A mod with other files keeps its own layout.
        install(&mut s, &g, &root, "Tool", &[("reframework/autorun/t.lua", "x"), ("t.json", "{}")], &[0]);
        s.apply(&g).unwrap();
        let poses = g.reframework().join("data/EMV_Engine/Poses");
        assert!(!old.exists(), "the misplaced copy is moved");
        assert!(poses.join("Sit.json").is_file() && poses.join("Stand.JSON").is_file());
        assert!(!poses.join("t.json").exists() && root.join("t.json").is_file());
        assert_eq!(s.pending(), Pending::default());
        s.set_enabled(&[m[0].id.clone()], false).unwrap();
        s.apply(&g).unwrap();
        assert!(!poses.join("Sit.json").exists() && src.is_file());
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn rejects_escaping_paths() {
        assert_eq!(clean_rel("natives\\STM\\a.tex").as_deref(), Some("natives/STM/a.tex"));
        assert!(clean_rel("../evil.dll").is_none());
        assert!(clean_rel("C:/Windows/x").is_none());
    }

    #[test]
    fn tidy_merges_duplicates_and_groups_paks() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));
        s.lib.tidied = 0;
        let files = [("[MM] Ashara/modinfo.ini", "name=01. Ashara\nNameAsBundle=Ashara"), ("[MM] Ashara/natives/STM/a.mesh", "m"), ("[MM] Ashara - Textures.pak", "t")];
        install(&mut s, &g, &root, "a1", &files, &[0, 1]);
        install(&mut s, &g, &root, "a2", &files, &[0, 1]);
        let ess = [("[MM] Essential Files - Body Gloss Option (Oily).pak", "o"), ("[MM] Essential Files - Body Gloss Option (Wet).pak", "w"), ("[MM] Essential Files - Body Pubic Option.pak", "p")];
        for (n, body) in ess {
            install(&mut s, &g, &root, n.trim_end_matches(".pak"), &[(n, body)], &[0]);
        }
        // Older versions installed loose paks without a bundle.
        for m in s.lib.mods.iter_mut().filter(|m| m.name.contains("Essential")) {
            m.bundle.clear();
        }
        s.apply(&g).unwrap();
        assert_eq!(s.lib.mods.len(), 7);
        let latest = s.lib.mods.iter().filter(|m| m.name == "01. Ashara").map(|m| m.installed_at).max().unwrap();
        assert_eq!(s.conflicts().len(), 1, "the copies clash with each other");

        assert_eq!(s.tidy(&g).unwrap(), 2);
        assert_eq!(s.lib.mods.iter().find(|m| m.name == "01. Ashara").unwrap().installed_at, latest);
        assert_eq!(s.lib.mods.len(), 5);
        assert!(s.conflicts().is_empty());
        let ess: Vec<&str> = s.lib.mods.iter().filter(|m| m.name.contains("Essential")).map(|m| m.bundle.as_str()).collect();
        assert_eq!(ess, vec!["Essential Files"; 3]);
        assert_eq!(s.lib.profiles[0].enabled.len(), 5);
        assert!(s.lib.deployed.values().all(|d| s.lib.mods.iter().any(|m| m.id == d.mod_id)));
        s.apply(&g).unwrap();
        assert_eq!(fs::read_dir(g.pak_mods()).unwrap().count(), 4);
        assert_eq!(s.tidy(&g).unwrap(), 0);

        // Oily and Wet are variants of one option: only one stays on.
        let id = |n: &str| s.lib.mods.iter().find(|m| m.name.ends_with(n)).unwrap().id.clone();
        let (oily, wet, pubic) = (id("(Oily)"), id("(Wet)"), id("Pubic Option"));
        s.set_enabled(std::slice::from_ref(&wet), true).unwrap();
        let on = |s: &Store, x: &str| s.lib.mods.iter().find(|m| m.id == x).unwrap().enabled;
        assert!(on(&s, &wet) && !on(&s, &oily) && on(&s, &pubic));
        s.set_enabled(&[oily.clone(), wet.clone(), pubic.clone()], false).unwrap();
        s.set_enabled(&[oily.clone(), wet.clone(), pubic.clone()], true).unwrap();
        assert!(on(&s, &oily) && !on(&s, &wet) && on(&s, &pubic));
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

}
