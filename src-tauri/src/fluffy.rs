//! Moving over from Fluffy Mod Manager.
//!
//! Fluffy keeps its mods in `<fluffy>/Games/MonsterHunterWilds/Mods` (folders
//! with a modinfo.ini, bare .pak files and archives) and records what it put
//! in the game in `installed.ini`: one section per installed entry, in install
//! order, with a `file=` line per file. Importing copies (hard links) every
//! mod into our library, works out which ones Fluffy had enabled and in what
//! order, removes the files Fluffy deployed for those, and leaves Fluffy's own
//! folder untouched.

use crate::archive::{self, ModOption};
use crate::game::GamePaths;
use crate::mods::{InstallMeta, InstalledMod, ModSource, Store};
use anyhow::{Result, bail};
use serde::Serialize;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const GAME_DIR: &str = "MonsterHunterWilds";

#[derive(Debug, Clone, Default)]
pub struct Section {
    pub name: String,
    /// Paths as Fluffy wrote them (relative to the game folder).
    pub raw_files: Vec<String>,
    /// Normalised for matching: lowercase, `/`, pak_mods entries as `pak:<name>`.
    pub keys: BTreeSet<String>,
}

pub struct Installed {
    pub game_path: Option<String>,
    pub sections: Vec<Section>,
}

pub fn parse_installed(text: &str) -> Installed {
    let mut game_path = None;
    let mut sections: Vec<Section> = vec![];
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') && line.ends_with(']') {
            sections.push(Section { name: line[1..line.len() - 1].to_string(), ..Default::default() });
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        match (k.trim(), sections.last_mut()) {
            ("GameInstallPath", None) => game_path = Some(v.trim().to_string()),
            ("file", Some(s)) => {
                let v = v.trim().to_string();
                if let Some(key) = file_key(&v) {
                    s.keys.insert(key);
                }
                s.raw_files.push(v);
            }
            _ => {}
        }
    }
    Installed { game_path, sections }
}

/// Normalise a deployed path for matching. Fluffy's `.bak` copies are skipped.
fn file_key(p: &str) -> Option<String> {
    let p = p.replace('\\', "/").to_lowercase();
    if p.ends_with(".bak") || p.rsplit('.').next().is_some_and(|e| e.starts_with("bak")) {
        return None;
    }
    if let Some(name) = p.strip_prefix("pak_mods/") {
        // x0012-[MM] Forte - Alma.pak -> pak:[mm] forte - alma.pak
        let name = match name.split_once('-') {
            Some((n, rest)) if n.len() == 5 && n.starts_with('x') && n[1..].chars().all(|c| c.is_ascii_digit()) => rest,
            _ => name,
        };
        return Some(format!("pak:{name}"));
    }
    Some(p)
}

fn option_keys(o: &ModOption) -> BTreeSet<String> {
    o.files.iter().map(|f| if f.pak { format!("pak:{}", f.dest.to_lowercase()) } else { f.dest.to_lowercase() }).collect()
}

fn jaccard(a: &BTreeSet<String>, b: &BTreeSet<String>) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count() as f64;
    inter / (a.len() + b.len()) as f64 * 2.0
}

/// Strip Nexus download suffixes from an archive name and pull out the mod id.
/// "Bayonetta pose-3544-1-0-1763326731" -> ("Bayonetta pose", 3544, "1.0")
/// "Ver.R Basic Textures 105 1.15 2026-08-04T11-01Z xYHmifPsk" -> ("Ver.R Basic Textures", 105, "1.15")
pub fn clean_archive_name(stem: &str) -> (String, i64, String) {
    let parts: Vec<&str> = stem.split('-').collect();
    if parts.len() >= 3 && parts.last().is_some_and(|t| t.len() == 10 && t.chars().all(|c| c.is_ascii_digit())) {
        // name-modid-ver...-timestamp; the name itself may contain dashes.
        for i in 1..parts.len() - 2 {
            let digits = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
            if digits(parts[i]) && parts[i + 1..parts.len() - 1].iter().all(|v| !v.is_empty() && v.len() <= 8 && !v.contains(' ')) {
                let id: i64 = parts[i].parse().unwrap_or(0);
                let name = parts[..i].join("-").trim().to_string();
                let ver = parts[i + 1..parts.len() - 1].join(".");
                if !name.is_empty() {
                    return (name, id, ver);
                }
            }
        }
    }
    let words: Vec<&str> = stem.split(' ').collect();
    if words.len() >= 5 {
        let n = words.len();
        let date = words[n - 2];
        if date.len() >= 16 && date.contains('T') && date.ends_with('Z')
            && let Ok(id) = words[n - 4].parse::<i64>()
        {
            return (words[..n - 4].join(" ").trim().to_string(), id, words[n - 3].to_string());
        }
    }
    (stem.trim().to_string(), 0, String::new())
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub mods_dir: String,
    pub entries: usize,
    pub archives: usize,
    pub installed_sections: usize,
    pub game_path: Option<String>,
}

pub fn mods_dir(fluffy_root: &Path) -> PathBuf {
    fluffy_root.join("Games").join(GAME_DIR).join("Mods")
}

pub fn installed_ini(fluffy_root: &Path) -> PathBuf {
    fluffy_root.join("Games").join(GAME_DIR).join("installed.ini")
}

/// Accept the Fluffy folder itself or any folder inside it.
pub fn find_root(picked: &Path) -> Option<PathBuf> {
    let mut cur = Some(picked);
    while let Some(c) = cur {
        if mods_dir(c).is_dir() {
            return Some(c.to_path_buf());
        }
        cur = c.parent();
    }
    None
}

pub fn preview(picked: &Path) -> Result<ImportPreview> {
    let Some(root) = find_root(picked) else {
        bail!("That folder doesn't have Games\\{GAME_DIR}\\Mods in it. Pick the folder that holds modmanager.exe.");
    };
    let dir = mods_dir(&root);
    let names: Vec<PathBuf> = fs::read_dir(&dir)?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
    let installed = fs::read_to_string(installed_ini(&root)).map(|t| parse_installed(&t)).ok();
    Ok(ImportPreview {
        mods_dir: dir.to_string_lossy().to_string(),
        entries: names.len(),
        archives: names.iter().filter(|p| archive::is_archive(p)).count(),
        installed_sections: installed.as_ref().map(|i| i.sections.len()).unwrap_or(0),
        game_path: installed.and_then(|i| i.game_path),
    })
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub imported: usize,
    pub enabled: usize,
    /// Fluffy entries that were installed but matched nothing in its Mods folder.
    pub unmatched: Vec<String>,
    /// Archives that couldn't be read.
    pub failed: Vec<String>,
    pub removed_files: usize,
    /// Mods that were already in the library (or in Fluffy's folder twice).
    pub skipped: usize,
    /// Fluffy deployed into a different game folder (the game moved). Its
    /// files there were left alone.
    pub other_game_path: Option<String>,
}

/// Size as `Store::add_option` counts it (each destination once).
fn dedup_size(c: &Candidate) -> u64 {
    let mut seen = HashSet::new();
    c.opt.files.iter().filter(|f| seen.insert(f.dest.to_lowercase())).map(|f| fs::metadata(c.base.join(&f.src)).map(|m| m.len()).unwrap_or(0)).sum()
}

struct Candidate {
    base: PathBuf,
    opt: ModOption,
    meta: InstallMeta,
    multi: bool,
    keys: BTreeSet<String>,
    section: Option<usize>,
}

/// Import everything from Fluffy. `progress` gets (done, total, current name).
pub fn import(store: &mut Store, g: &GamePaths, picked: &Path, progress: &dyn Fn(usize, usize, &str)) -> Result<ImportReport> {
    let Some(root) = find_root(picked) else { bail!("Fluffy's Mods folder wasn't found there.") };
    let dir = mods_dir(&root);
    let installed = fs::read_to_string(installed_ini(&root)).map(|t| parse_installed(&t)).unwrap_or(Installed { game_path: None, sections: vec![] });
    // Fluffy may point at an old copy of the game (moved to another drive or
    // reinstalled). The mods still import; its files over there stay put.
    let same_game = |p: &str| {
        let norm = |s: &str| s.trim().trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase();
        norm(p) == norm(&g.root.to_string_lossy())
    };
    let other_game_path = installed.game_path.clone().filter(|p| !p.trim().is_empty() && !same_game(p));

    let mut report = ImportReport { other_game_path: other_game_path.clone(), ..Default::default() };
    let mut candidates: Vec<Candidate> = vec![];
    let staging = g.staging().join(format!("fluffy-{}", uuid::Uuid::new_v4()));

    // Folders and bare paks: scan the Mods folder in place.
    let entries: Vec<PathBuf> = {
        let mut v: Vec<PathBuf> = fs::read_dir(&dir)?.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        v.sort();
        v
    };
    let total = entries.iter().filter(|p| archive::is_archive(p)).count() + 1;
    progress(0, total, "Mods folder");
    let plain = archive::scan(&dir)?;
    for opt in plain.options {
        // Options inside sub-folders of tools (e.g. an editor .exe folder) have no game files; scan already drops them.
        candidates.push(Candidate { base: dir.clone(), keys: option_keys(&opt), meta: InstallMeta { summary: "Imported from Fluffy Mod Manager".into(), ..Default::default() }, multi: false, opt, section: None });
    }

    // Archives: extract each and scan.
    for (done, a) in (1..).zip(entries.iter().filter(|p| archive::is_archive(p))) {
        let stem = a.file_stem().unwrap_or_default().to_string_lossy().to_string();
        progress(done, total, &stem);
        let out = staging.join(uuid::Uuid::new_v4().to_string());
        let scan = archive::extract_recursive(a, &out).and_then(|_| archive::scan(&out));
        let scan = match scan {
            Ok(s) if !s.options.is_empty() => s,
            Ok(_) => {
                report.failed.push(format!("{stem} (nothing installable inside)"));
                continue;
            }
            Err(e) => {
                report.failed.push(format!("{stem} ({e})"));
                continue;
            }
        };
        let (name, mod_id, version) = clean_archive_name(&stem);
        let source = (mod_id > 0).then(|| ModSource { provider: "nexus".into(), mod_id, file_id: 0, file_name: stem.clone(), file_version: version.clone() });
        let multi = scan.options.len() > 1;
        for opt in scan.options {
            let meta = InstallMeta { name: name.clone(), version: version.clone(), summary: "Imported from Fluffy Mod Manager".into(), source: source.clone(), ..Default::default() };
            candidates.push(Candidate { base: out.clone(), keys: option_keys(&opt), meta, multi, opt, section: None });
        }
    }

    // Match Fluffy's installed sections to candidates: best overlap first.
    let mut pairs: Vec<(f64, usize, usize)> = vec![];
    for (si, s) in installed.sections.iter().enumerate() {
        for (ci, c) in candidates.iter().enumerate() {
            let score = jaccard(&s.keys, &c.keys);
            if score >= 0.6 {
                pairs.push((score, si, ci));
            }
        }
    }
    pairs.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut used_s = HashSet::new();
    for (_, si, ci) in pairs {
        if candidates[ci].section.is_none() && used_s.insert(si) {
            candidates[ci].section = Some(si);
        }
    }
    for (si, s) in installed.sections.iter().enumerate() {
        if !used_s.contains(&si) && !s.keys.is_empty() {
            report.unmatched.push(s.name.clone());
        }
    }

    // The same mod can be in Fluffy's folder twice (an archive and the
    // folder it was unpacked to) and may already be in our library from an
    // earlier import: add each one only once.
    let content = |c: &Candidate| crate::mods::content_key(c.opt.files.iter().map(|f| (f.dest.as_str(), f.pak)), dedup_size(c));
    let have: HashSet<String> = store.lib.mods.iter().map(|m| m.content_key()).collect();
    let mut by_key: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut keep = vec![true; candidates.len()];
    for i in 0..candidates.len() {
        let k = content(&candidates[i]);
        if have.contains(&k) {
            keep[i] = false;
            report.skipped += 1;
            continue;
        }
        match by_key.get(&k).copied() {
            None => {
                by_key.insert(k, i);
            }
            Some(j) => {
                // Keep the one Fluffy had installed; take the Nexus link from either.
                let (win, lose) = if candidates[j].section.is_none() && candidates[i].section.is_some() { (i, j) } else { (j, i) };
                if candidates[win].meta.source.is_none() {
                    candidates[win].meta.source = candidates[lose].meta.source.clone();
                }
                keep[lose] = false;
                report.skipped += 1;
                by_key.insert(k, win);
            }
        }
    }
    let mut candidates: Vec<Candidate> = candidates.into_iter().zip(keep).filter(|(_, k)| *k).map(|(c, _)| c).collect();

    // Enabled ones first, in Fluffy's install order (later wins there too).
    candidates.sort_by_key(|c| c.section.unwrap_or(usize::MAX));
    let mut new_mods: Vec<InstalledMod> = vec![];
    for c in &candidates {
        let mut m = store.add_option(g, &c.base, &c.opt, &c.meta, c.multi, false)?;
        m.enabled = c.section.is_some();
        if m.files.iter().any(|f| f.path.eq_ignore_ascii_case("dinput8.dll")) {
            m.category = "REFramework".into();
        }
        new_mods.push(m);
    }
    fs::remove_dir_all(&staging).ok();

    // Take over from Fluffy: remove the files it deployed for the entries we
    // now manage, so ours replace them cleanly.
    for (si, s) in installed.sections.iter().enumerate() {
        if !used_s.contains(&si) || other_game_path.is_some() {
            continue;
        }
        for f in &s.raw_files {
            let Some(rel) = crate::mods::clean_rel(f) else { continue };
            let p = g.root.join(&rel);
            if p.is_file() && fs::remove_file(&p).is_ok() {
                report.removed_files += 1;
            }
        }
    }
    if other_game_path.is_none() {
        if report.unmatched.is_empty() {
            fs::remove_file(g.root.join("ModdedByFluffyModManager.txt")).ok();
        }
        // Fluffy would otherwise think its mods are still installed.
        let ini = installed_ini(&root);
        if ini.exists() {
            fs::rename(&ini, ini.with_extension("ini.imported-by-wilds-mod-manager")).ok();
        }
    }

    report.imported = new_mods.len();
    report.enabled = new_mods.iter().filter(|m| m.enabled).count();
    let enabled_ids: Vec<String> = new_mods.iter().filter(|m| m.enabled).map(|m| m.id.clone()).collect();
    store.lib.mods.extend(new_mods);
    let active = store.lib.active_profile.clone();
    if let Some(p) = store.lib.profiles.iter_mut().find(|p| p.id == active) {
        p.enabled.extend(enabled_ids);
    }
    store.lib.vanilla_mode = false;
    store.save()?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mods::tests::{fake_game, make_zip};

    #[test]
    fn names_from_downloads() {
        assert_eq!(clean_archive_name("Bayonetta pose-3544-1-0-1763326731"), ("Bayonetta pose".into(), 3544, "1.0".into()));
        assert_eq!(clean_archive_name("DollCore - Besties Pose Pack 1-4198-2-1774712169"), ("DollCore - Besties Pose Pack 1".into(), 4198, "2".into()));
        assert_eq!(clean_archive_name("Ver.R Basic Textures (must install) 105 1.15 2026-08-04T11-01Z xYHmifPsk"), ("Ver.R Basic Textures (must install)".into(), 105, "1.15".into()));
        assert_eq!(clean_archive_name("RE Framework"), ("RE Framework".into(), 0, String::new()));
    }

    #[test]
    fn parses_installed_ini() {
        let i = parse_installed("GameInstallPath=E:\\Games\\MonsterHunterWilds\n[[MM] Akuma]\nModName=Akuma\nfile=natives\\STM\\a.mesh\nfile=natives\\STM\\a.mesh.bak\n[[MM] Akuma - Textures]\nfile=pak_mods\\x0000-[MM] Akuma - Textures.pak\n");
        assert_eq!(i.game_path.as_deref(), Some("E:\\Games\\MonsterHunterWilds"));
        assert_eq!(i.sections.len(), 2);
        assert_eq!(i.sections[0].keys.iter().collect::<Vec<_>>(), vec!["natives/stm/a.mesh"]);
        assert_eq!(i.sections[0].raw_files.len(), 2);
        assert!(i.sections[1].keys.contains("pak:[mm] akuma - textures.pak"));
    }

    #[test]
    fn imports_a_fluffy_setup() {
        let (root, g) = fake_game();
        let fluffy = root.parent().unwrap().join("Fluffy Mod Manager");
        let mods = mods_dir(&fluffy);
        fs::create_dir_all(mods.join("[MM] Akuma/natives/STM")).unwrap();
        fs::write(mods.join("[MM] Akuma/modinfo.ini"), "name=01. Akuma\nNameAsBundle=Akuma\n").unwrap();
        fs::write(mods.join("[MM] Akuma/natives/STM/a.mesh"), "mesh").unwrap();
        fs::write(mods.join("[MM] Akuma - Textures.pak"), "pak").unwrap();
        fs::write(mods.join("Unused.pak"), "pak").unwrap();
        make_zip(&mods.join("Cool pose-3544-1-0-1763326731.zip"), &[("reframework/data/EMV_Engine/Poses/p.json", "{}")]);
        // What Fluffy deployed: pak first, then the folder, then the pose.
        fs::create_dir_all(g.natives().join("STM")).unwrap();
        fs::write(g.natives().join("STM/a.mesh"), "mesh").unwrap();
        fs::write(g.natives().join("STM/a.mesh.bak"), "old").unwrap();
        fs::create_dir_all(g.pak_mods()).unwrap();
        fs::write(g.pak_mods().join("x0000-[MM] Akuma - Textures.pak"), "pak").unwrap();
        fs::create_dir_all(g.reframework().join("data/EMV_Engine/Poses")).unwrap();
        fs::write(g.reframework().join("data/EMV_Engine/Poses/p.json"), "{}").unwrap();
        fs::write(g.root.join("ModdedByFluffyModManager.txt"), "x").unwrap();
        fs::write(
            installed_ini(&fluffy),
            format!(
                "GameInstallService=Steam\nGameInstallPath={}\n[[MM] Akuma - Textures]\nfile=pak_mods\\x0000-[MM] Akuma - Textures.pak\n[[MM] Akuma]\nfile=natives\\STM\\a.mesh\nfile=natives\\STM\\a.mesh.bak\n[Cool pose]\nfile=reframework\\data\\EMV_Engine\\Poses\\p.json\n",
                g.root.display()
            ),
        )
        .unwrap();

        let mut s = Store::load(root.join("library.json"));
        let p = preview(&mods).unwrap();
        assert_eq!((p.entries, p.archives, p.installed_sections), (4, 1, 3));
        let r = import(&mut s, &g, &fluffy, &|_, _, _| {}).unwrap();
        assert_eq!((r.imported, r.enabled, r.removed_files), (4, 3, 4));
        assert!(r.unmatched.is_empty() && r.failed.is_empty());
        let names: Vec<(&str, bool, &str)> = s.lib.mods.iter().map(|m| (m.name.as_str(), m.enabled, m.bundle.as_str())).collect();
        assert_eq!(names, vec![("[MM] Akuma - Textures", true, "Akuma"), ("01. Akuma", true, "Akuma"), ("Cool pose", true, ""), ("Unused", false, "")]);
        assert_eq!(s.lib.mods[2].source.as_ref().unwrap().mod_id, 3544);
        assert!(!g.root.join("ModdedByFluffyModManager.txt").exists());
        assert!(!installed_ini(&fluffy).exists());
        assert!(mods.join("[MM] Akuma/natives/STM/a.mesh").exists(), "Fluffy's own folder is left alone");

        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/a.mesh")).unwrap(), "mesh");
        assert!(g.pak_mods().join("x0000-[MM] Akuma - Textures.pak").exists());
        assert!(g.reframework().join("data/EMV_Engine/Poses/p.json").exists());
        assert!(!g.natives().join("STM/a.mesh.bak").exists());
        assert!(s.unmanaged(&g).is_empty());
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn imports_when_the_game_moved() {
        let (root, g) = fake_game();
        let fluffy = root.parent().unwrap().join("Fluffy Mod Manager");
        let mods = mods_dir(&fluffy);
        fs::create_dir_all(mods.join("[MM] Akuma/natives/STM")).unwrap();
        fs::write(mods.join("[MM] Akuma/natives/STM/a.mesh"), "mesh").unwrap();
        fs::write(mods.join("Unused.pak"), "pak").unwrap();
        let ini = "GameInstallPath=E:\\SteamLibrary\\steamapps\\common\\MonsterHunterWilds\n[[MM] Akuma]\nfile=natives\\STM\\a.mesh\n";
        fs::write(installed_ini(&fluffy), ini).unwrap();

        let mut s = Store::load(root.join("library.json"));
        let r = import(&mut s, &g, &fluffy, &|_, _, _| {}).unwrap();
        assert_eq!((r.imported, r.enabled, r.removed_files), (2, 1, 0));
        assert_eq!(r.other_game_path.as_deref(), Some("E:\\SteamLibrary\\steamapps\\common\\MonsterHunterWilds"));
        assert!(installed_ini(&fluffy).exists(), "Fluffy still manages the old folder");
        s.apply(&g).unwrap();
        assert_eq!(fs::read_to_string(g.natives().join("STM/a.mesh")).unwrap(), "mesh");
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn importing_twice_adds_nothing_new() {
        let (root, g) = fake_game();
        let fluffy = root.parent().unwrap().join("Fluffy Mod Manager");
        let mods = mods_dir(&fluffy);
        fs::create_dir_all(mods.join("[MM] Akuma/natives/STM")).unwrap();
        fs::write(mods.join("[MM] Akuma/natives/STM/a.mesh"), "mesh").unwrap();
        // The archive Fluffy unpacked into that folder is still there too.
        make_zip(&mods.join("Akuma-100-1-0-1763326731.zip"), &[("[MM] Akuma/natives/STM/a.mesh", "mesh")]);
        fs::write(mods.join("[MM] Essential Files - Gloss (Oily).pak"), "o").unwrap();
        fs::write(mods.join("[MM] Essential Files - Gloss (Wet).pak"), "w").unwrap();
        fs::write(installed_ini(&fluffy), "GameInstallPath=E:\\Old\\MonsterHunterWilds\n[[MM] Akuma]\nfile=natives\\STM\\a.mesh\n").unwrap();

        let mut s = Store::load(root.join("library.json"));
        let r = import(&mut s, &g, &fluffy, &|_, _, _| {}).unwrap();
        assert_eq!((r.imported, r.enabled, r.skipped), (3, 1, 1));
        let akuma = s.lib.mods.iter().find(|m| m.name.contains("Akuma")).unwrap();
        assert!(akuma.enabled);
        assert_eq!(akuma.source.as_ref().unwrap().mod_id, 100, "keeps the Nexus link from the archive");
        let ess: Vec<&str> = s.lib.mods.iter().filter(|m| m.name.contains("Gloss")).map(|m| m.bundle.as_str()).collect();
        assert_eq!(ess, vec!["Essential Files", "Essential Files"]);

        let r = import(&mut s, &g, &fluffy, &|_, _, _| {}).unwrap();
        assert_eq!((r.imported, r.skipped), (0, 4));
        assert_eq!(s.lib.mods.len(), 3);
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

}
