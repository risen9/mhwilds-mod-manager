//! Extracting mod archives and finding the installable options inside them.
//!
//! Monster Hunter Wilds mods come in three shapes, often mixed in one archive:
//! - folders laid out like the game folder (`natives/STM/...`, `reframework/...`,
//!   `dinput8.dll`), usually with a Fluffy Mod Manager `modinfo.ini`;
//! - `.pak` files, which go into REFramework's `pak_mods` folder;
//! - archives inside archives, one per option.

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

const ARCHIVE_EXTS: &[&str] = &["zip", "7z", "rar"];
/// Files at the top of a mod folder that are documentation, not game files.
const DOC_EXTS: &[&str] = &["txt", "md", "pdf", "png", "jpg", "jpeg", "webp", "gif", "bmp", "url", "html", "htm", "rtf", "docx"];
/// Image types the app can show as a preview.
const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif", "bmp"];
/// Top-level folders that hold game files.
const GAME_DIRS: &[&str] = &["natives", "reframework"];

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn is_archive(p: &Path) -> bool {
    ARCHIVE_EXTS.contains(&ext_of(p).as_str())
}

pub fn is_pak(p: &Path) -> bool {
    ext_of(p) == "pak"
}

pub fn is_image(p: &Path) -> bool {
    IMAGE_EXTS.contains(&ext_of(p).as_str())
}

/// Extract `archive` into `dest`, then extract any archives nested inside it
/// (many mods ship a zip of zips, one per option).
pub fn extract_recursive(archive: &Path, dest: &Path) -> Result<()> {
    extract_one(archive, dest)?;
    for _ in 0..3 {
        let nested: Vec<PathBuf> = WalkDir::new(dest)
            .into_iter()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_file() && is_archive(e.path()))
            .map(|e| e.into_path())
            .collect();
        if nested.is_empty() {
            break;
        }
        for n in nested {
            let stem = n.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let target = n.parent().unwrap_or(dest).join(stem);
            extract_one(&n, &target)?;
            fs::remove_file(&n).ok();
        }
    }
    Ok(())
}

fn extract_one(archive: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    match ext_of(archive).as_str() {
        "zip" => {
            let f = fs::File::open(archive)?;
            let mut z = zip::ZipArchive::new(f).context("not a valid zip file")?;
            for i in 0..z.len() {
                let mut entry = z.by_index(i)?;
                let Some(rel) = entry.enclosed_name() else { continue };
                let out = dest.join(rel);
                if entry.is_dir() {
                    fs::create_dir_all(&out)?;
                } else {
                    if let Some(p) = out.parent() {
                        fs::create_dir_all(p)?;
                    }
                    let mut w = fs::File::create(&out)?;
                    std::io::copy(&mut entry, &mut w)?;
                }
            }
        }
        "7z" => {
            sevenz_rust2::decompress_file(archive, dest).map_err(|e| anyhow!("7z extraction failed: {e}"))?;
            ensure_contained(dest)?;
        }
        "rar" => {
            let mut a = unrar::Archive::new(archive).open_for_processing().map_err(|e| anyhow!("rar open failed: {e}"))?;
            while let Some(header) = a.read_header().map_err(|e| anyhow!("rar read failed: {e}"))? {
                let rel = header.entry().filename.clone();
                if !is_safe_relative(&rel) {
                    a = header.skip().map_err(|e| anyhow!("{e}"))?;
                    continue;
                }
                a = if header.entry().is_file() {
                    // extract_with_base keeps RAR5 file references working.
                    header.extract_with_base(dest).map_err(|e| anyhow!("rar extract failed: {e}"))?
                } else {
                    header.skip().map_err(|e| anyhow!("{e}"))?
                };
            }
            ensure_contained(dest)?;
        }
        other => bail!("unsupported archive type: .{other}"),
    }
    Ok(())
}

fn is_safe_relative(p: &Path) -> bool {
    !p.is_absolute() && p.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

/// Defence in depth for extractors we don't control: nothing may escape `dest`.
fn ensure_contained(dest: &Path) -> Result<()> {
    let root = dest.canonicalize()?;
    for e in WalkDir::new(dest).into_iter().filter_map(|e| e.ok()) {
        if !e.path().canonicalize()?.starts_with(&root) {
            bail!("archive tried to write outside its folder");
        }
    }
    Ok(())
}

/// A Fluffy Mod Manager `modinfo.ini`.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    pub name: String,
    pub author: String,
    pub version: String,
    pub description: String,
    pub category: String,
    pub screenshot: String,
    pub homepage: String,
    pub bundle: String,
    pub addon_for: String,
}

pub fn parse_modinfo(text: &str) -> ModInfo {
    let mut m = ModInfo::default();
    for line in text.lines() {
        let line = line.trim().trim_start_matches('\u{feff}');
        let Some((k, v)) = line.split_once('=') else { continue };
        let v = v.trim().to_string();
        match k.trim().to_lowercase().as_str() {
            "name" => m.name = v,
            "author" => m.author = v,
            "version" => m.version = v,
            "description" => m.description = v.replace("\\n", "\n"),
            "category" => m.category = v.trim_start_matches('!').trim().to_string(),
            "screenshot" => m.screenshot = v,
            "homepage" => m.homepage = v,
            "nameasbundle" => m.bundle = v,
            "addonfor" => m.addon_for = v,
            _ => {}
        }
    }
    m
}

/// One file of an option: where it is now and where it goes.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OptionFile {
    /// Path relative to the scanned folder, `/`-separated.
    pub src: String,
    /// For game files, the path relative to the game folder. For pak files,
    /// just the file name (the pak_mods name is decided at deploy time).
    pub dest: String,
    pub pak: bool,
}

/// One installable choice found in an archive or folder.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ModOption {
    /// Folder (or pak file) inside the archive, "" for the root.
    pub label: String,
    pub info: Option<ModInfo>,
    /// Preview image, relative to the scanned folder.
    pub preview: Option<String>,
    pub files: Vec<OptionFile>,
    pub size: u64,
}

impl ModOption {
    pub fn display_name(&self) -> String {
        match &self.info {
            Some(i) if !i.name.trim().is_empty() => i.name.trim().to_string(),
            _ => {
                let l = self.label.rsplit('/').next().unwrap_or(&self.label);
                let lower = l.to_lowercase();
                [".pak", ".json"].iter().find(|e| lower.ends_with(*e)).map_or(l, |e| &l[..l.len() - e.len()]).to_string()
            }
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub options: Vec<ModOption>,
    /// Files that weren't recognised as part of any option.
    pub ignored: Vec<String>,
}

fn rel_str(base: &Path, p: &Path) -> String {
    p.strip_prefix(base).unwrap_or(p).to_string_lossy().replace('\\', "/")
}

fn is_doc(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower == "modinfo.ini" || DOC_EXTS.iter().any(|e| lower.ends_with(&format!(".{e}")))
}

/// Find the installable options in `base`.
pub fn scan(base: &Path) -> Result<ScanResult> {
    let all: Vec<(String, PathBuf, u64)> = WalkDir::new(base)
        .sort_by_file_name()
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .map(|e| (rel_str(base, e.path()), e.path().to_path_buf(), e.metadata().map(|m| m.len()).unwrap_or(0)))
        .collect();

    // Option roots: folders with a modinfo.ini, then folders that look like
    // the game folder (contain natives/ or reframework/ or dinput8.dll).
    let mut roots: Vec<String> = vec![];
    for (rel, _, _) in &all {
        let (dir, name) = split(rel);
        if name.eq_ignore_ascii_case("modinfo.ini") && !roots.contains(&dir.to_string()) {
            roots.push(dir.to_string());
        }
    }
    for (rel, _, _) in &all {
        let parts: Vec<&str> = rel.split('/').collect();
        let anchor = parts
            .iter()
            .position(|p| GAME_DIRS.iter().any(|g| p.eq_ignore_ascii_case(g)))
            .filter(|&i| i < parts.len() - 1)
            .map(|i| parts[..i].join("/"))
            .or_else(|| (parts.last().is_some_and(|n| n.eq_ignore_ascii_case("dinput8.dll"))).then(|| parts[..parts.len() - 1].join("/")));
        if let Some(a) = anchor
            && !roots.iter().any(|r| r == &a || is_under(&a, r))
        {
            roots.push(a);
        }
    }
    // Deeper roots win: a file belongs to the closest root above it.
    roots.sort_by_key(|r| std::cmp::Reverse(if r.is_empty() { 0 } else { r.matches('/').count() + 1 }));

    let mut by_root: BTreeMap<String, ModOption> = BTreeMap::new();
    let mut loose_paks: Vec<ModOption> = vec![];
    let mut loose_json: BTreeMap<String, ModOption> = BTreeMap::new();
    let mut ignored = vec![];
    for (rel, path, size) in &all {
        let root = roots.iter().find(|r| is_under(rel, r)).cloned();
        let Some(root) = root else {
            if is_pak(path) && !rel.to_lowercase().contains("natives/") {
                loose_paks.push(ModOption {
                    label: rel.clone(),
                    info: None,
                    preview: None,
                    files: vec![OptionFile { src: rel.clone(), dest: split(rel).1.to_string(), pak: true }],
                    size: *size,
                });
            } else if rel.to_lowercase().ends_with(".json") {
                // Pose packs ship bare .json files that go in the game folder
                // (that's where Fluffy puts them and where pose tools read
                // them). Each folder of them is one option.
                let (dir, name) = split(rel);
                let opt = loose_json.entry(dir.to_string()).or_insert_with(|| ModOption { label: dir.to_string(), info: None, preview: None, files: vec![], size: 0 });
                opt.files.push(OptionFile { src: rel.clone(), dest: name.to_string(), pak: false });
                opt.size += size;
            } else if !is_doc(rel) && !is_archive(path) {
                ignored.push(rel.clone());
            }
            continue;
        };
        let inner = if root.is_empty() { rel.as_str() } else { &rel[root.len() + 1..] };
        let opt = by_root.entry(root.clone()).or_insert_with(|| ModOption { label: root.clone(), info: None, preview: None, files: vec![], size: 0 });
        let top_level = !inner.contains('/');
        if top_level && inner.eq_ignore_ascii_case("modinfo.ini") {
            opt.info = Some(parse_modinfo(&String::from_utf8_lossy(&fs::read(path)?)));
            continue;
        }
        if top_level && is_doc(inner) {
            if is_image(path) && opt.preview.is_none() {
                opt.preview = Some(rel.clone());
            }
            continue;
        }
        let pak = top_level && is_pak(path);
        opt.files.push(OptionFile { src: rel.clone(), dest: inner.to_string(), pak });
        opt.size += size;
    }
    // A screenshot named in modinfo.ini beats whichever image came first.
    for (root, opt) in by_root.iter_mut() {
        if let Some(shot) = opt.info.as_ref().map(|i| i.screenshot.clone()).filter(|s| !s.is_empty()) {
            let rel = if root.is_empty() { shot.replace('\\', "/") } else { format!("{root}/{}", shot.replace('\\', "/")) };
            if base.join(&rel).is_file() {
                opt.preview = Some(rel);
            }
        }
    }

    let mut options: Vec<ModOption> = by_root.into_values().filter(|o| !o.files.is_empty()).collect();
    // A pak named "<Mod> - Textures.pak" next to the "<Mod>" folder joins that
    // folder's bundle (MangieW and other authors ship mods this way).
    let bundles: HashMap<String, (String, Option<String>)> = options
        .iter()
        .map(|o| {
            let folder = o.label.rsplit('/').next().unwrap_or(&o.label).to_lowercase();
            let b = o.info.as_ref().map(|i| i.bundle.clone()).filter(|b| !b.is_empty()).unwrap_or_else(|| o.display_name());
            (folder, (b, o.info.as_ref().map(|i| i.category.clone())))
        })
        .collect();
    for p in &mut loose_paks {
        let stem = p.display_name();
        if let Some((prefix, _)) = stem.split_once(" - ")
            && let Some((bundle, category)) = bundles.get(&prefix.trim().to_lowercase())
        {
            p.info = Some(ModInfo { name: stem.clone(), bundle: bundle.clone(), category: category.clone().unwrap_or_default(), ..Default::default() });
        }
    }
    // Paks that share a name prefix but have no folder ("[MM] Essential
    // Files - Body Gloss Option (Oily).pak", "... - Body Pubic Option.pak")
    // are options of one mod.
    let prefix_of = |p: &ModOption| p.info.is_none().then(|| p.display_name()).and_then(|n| n.split_once(" - ").map(|(a, _)| a.trim().to_string())).filter(|a| !a.is_empty());
    let mut counts: HashMap<String, usize> = HashMap::new();
    for p in &loose_paks {
        if let Some(a) = prefix_of(p) {
            *counts.entry(a.to_lowercase()).or_default() += 1;
        }
    }
    for p in &mut loose_paks {
        if let Some(a) = prefix_of(p)
            && counts.get(&a.to_lowercase()).is_some_and(|&n| n > 1)
        {
            p.info = Some(ModInfo { name: p.display_name(), bundle: bundle_name(&a), ..Default::default() });
        }
    }
    options.extend(loose_paks);
    for (dir, mut opt) in loose_json {
        // A preview image next to the poses, if there is one.
        opt.preview = all
            .iter()
            .find(|(rel, _, _)| {
                split(rel).0 == dir && is_image(Path::new(rel))
            })
            .map(|(rel, _, _)| rel.clone());
        if dir.is_empty() {
            // Loose at the top: name it after the first pose.
            opt.label = opt.files[0].dest.clone();
        }
        opt.info = Some(ModInfo { category: "Poses".into(), ..Default::default() });
        options.push(opt);
    }
    find_previews(&mut options, &all.iter().map(|(rel, _, _)| rel.as_str()).collect::<Vec<_>>());
    Ok(ScanResult { options, ignored })
}

/// Fill in previews for options that don't carry their own image: one named
/// after the option next to it ("Red.pak" or "Red/" with "Red.png"), else the
/// image in a pak's folder when that pak is the only option there.
fn find_previews(options: &mut [ModOption], files: &[&str]) {
    let images: Vec<&str> = files.iter().copied().filter(|f| is_image(Path::new(f))).collect();
    let is_loose_pak = |o: &ModOption| is_pak(Path::new(&o.label)) && o.files.len() == 1 && o.files[0].src == o.label;
    let mut per_dir: HashMap<String, usize> = HashMap::new();
    for o in options.iter() {
        let dir = if is_loose_pak(o) { split(&o.label).0 } else { &o.label };
        *per_dir.entry(dir.to_string()).or_default() += 1;
    }
    for o in options.iter_mut().filter(|o| o.preview.is_none() && !o.label.is_empty()) {
        let pak = is_loose_pak(o);
        let own = if pak { &o.label[..o.label.len() - ".pak".len()] } else { &o.label }.to_lowercase();
        let named = images.iter().find(|i| i.rfind('.').is_some_and(|d| i[..d].to_lowercase() == own));
        let dir = split(&o.label).0;
        let beside = || images.iter().find(|i| split(i).0 == dir).filter(|_| pak && per_dir.get(dir) == Some(&1));
        o.preview = named.or_else(beside).map(|i| i.to_string());
    }
}

/// "[MM] Essential Files" -> "Essential Files": drop an author tag in front.
pub fn bundle_name(prefix: &str) -> String {
    let p = prefix.trim();
    if p.starts_with('[')
        && let Some(i) = p.find(']')
        && !p[i + 1..].trim().is_empty()
    {
        return p[i + 1..].trim().to_string();
    }
    p.to_string()
}

fn split(rel: &str) -> (&str, &str) {
    match rel.rfind('/') {
        Some(i) => (&rel[..i], &rel[i + 1..]),
        None => ("", rel),
    }
}

/// True if `rel` is `root` or inside it ("" is the root of everything).
fn is_under(rel: &str, root: &str) -> bool {
    root.is_empty() || rel == root || (rel.len() > root.len() && rel.starts_with(root) && rel.as_bytes()[root.len()] == b'/')
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(base: &Path, rel: &str, body: &str) {
        let p = base.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, body).unwrap();
    }

    #[test]
    fn modinfo_parsing() {
        let m = parse_modinfo("\u{feff}name=01. Afterglow - Main File \nauthor=MangieW\ncategory=!Armor > Female\nNameAsBundle=Afterglow\nscreenshot=preview.png\n");
        assert_eq!(m.name, "01. Afterglow - Main File");
        assert_eq!(m.bundle, "Afterglow");
        assert_eq!(m.category, "Armor > Female");
        assert_eq!(m.screenshot, "preview.png");
    }

    #[test]
    fn scans_fluffy_layout() {
        let tmp = std::env::temp_dir().join(format!("wmm-scan-{}", uuid::Uuid::new_v4()));
        write(&tmp, "[MM] Akuma/modinfo.ini", "name=01. Akuma\nNameAsBundle=Akuma\nscreenshot=preview.png\ncategory=Mangie");
        write(&tmp, "[MM] Akuma/preview.png", "img");
        write(&tmp, "[MM] Akuma/natives/STM/Art/a.mesh.241111606", "m");
        write(&tmp, "[MM] Akuma - Textures.pak", "p");
        write(&tmp, "Other.pak", "p");
        write(&tmp, "REF/dinput8.dll", "d");
        write(&tmp, "REF/readme.txt", "r");
        write(&tmp, "Poses/reframework/data/EMV_Engine/Poses/x.json", "{}");
        write(&tmp, "notes.txt", "n");
        write(&tmp, "stray.bin", "?");
        let s = scan(&tmp).unwrap();
        let names: Vec<String> = s.options.iter().map(|o| o.display_name()).collect();
        assert_eq!(names, vec!["Poses", "REF", "01. Akuma", "Other", "[MM] Akuma - Textures"]);
        let akuma = &s.options[2];
        assert_eq!(akuma.files.len(), 1);
        assert_eq!(akuma.files[0].dest, "natives/STM/Art/a.mesh.241111606");
        assert_eq!(akuma.preview.as_deref(), Some("[MM] Akuma/preview.png"));
        let tex = &s.options[4];
        assert!(tex.files[0].pak);
        assert_eq!(tex.info.as_ref().unwrap().bundle, "Akuma");
        assert_eq!(s.options[1].files.iter().map(|f| f.dest.as_str()).collect::<Vec<_>>(), vec!["dinput8.dll"]);
        assert_eq!(s.options[0].files[0].dest, "reframework/data/EMV_Engine/Poses/x.json");
        assert_eq!(s.ignored, vec!["stray.bin".to_string()]);
        fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn zip_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("wmm-zip-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let zpath = tmp.join("m.zip");
        {
            let mut z = zip::ZipWriter::new(fs::File::create(&zpath).unwrap());
            for name in ["Red/natives/STM/a.tex", "Blue/natives/STM/a.tex", "Blue/modinfo.ini"] {
                z.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
                z.write_all(b"name=Blue one").unwrap();
            }
            z.finish().unwrap();
        }
        let out = tmp.join("out");
        extract_recursive(&zpath, &out).unwrap();
        let s = scan(&out).unwrap();
        assert_eq!(s.options.len(), 2);
        assert_eq!(s.options[0].display_name(), "Blue one");
        assert_eq!(s.options[1].label, "Red");
        fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn finds_previews_beside_options() {
        let tmp = std::env::temp_dir().join(format!("wmm-prev-{}", uuid::Uuid::new_v4()));
        // Images named after each option.
        write(&tmp, "a/Red.pak", "p");
        write(&tmp, "a/red.PNG", "i");
        write(&tmp, "a/Blue.pak", "p");
        write(&tmp, "a/Hat/natives/STM/a.tex", "t");
        write(&tmp, "a/Hat.jpg", "i");
        // One pak per folder, each with its own image; a shared folder is ambiguous.
        write(&tmp, "b/One/x.pak", "p");
        write(&tmp, "b/One/shot.webp", "i");
        write(&tmp, "b/Two/y.pak", "p");
        write(&tmp, "b/Two/z.pak", "p");
        write(&tmp, "b/Two/shot.png", "i");
        let previews = |d: &str| -> HashMap<String, Option<String>> { scan(&tmp.join(d)).unwrap().options.into_iter().map(|o| (o.label, o.preview)).collect() };
        let a = previews("a");
        assert_eq!(a["Red.pak"].as_deref(), Some("red.PNG"));
        assert_eq!(a["Blue.pak"], None);
        assert_eq!(a["Hat"].as_deref(), Some("Hat.jpg"));
        let b = previews("b");
        assert_eq!(b["One/x.pak"].as_deref(), Some("One/shot.webp"));
        assert_eq!(b["Two/y.pak"], None);
        assert_eq!(b["Two/z.pak"], None);
        fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn scans_pose_packs() {
        let tmp = std::env::temp_dir().join(format!("wmm-pose-{}", uuid::Uuid::new_v4()));
        // Bare poses at the top, plus a pack with two variants in folders.
        write(&tmp, "a/Sit Pose Pack.json", "{}");
        write(&tmp, "a/readme.txt", "r");
        write(&tmp, "b/Dance/Dance 1.json", "{}");
        write(&tmp, "b/Dance/Dance 2.json", "{}");
        write(&tmp, "b/Dance/preview.jpg", "i");
        write(&tmp, "b/Spread/Spread.json", "{}");
        let a = scan(&tmp.join("a")).unwrap();
        assert_eq!(a.options.len(), 1);
        assert_eq!(a.options[0].display_name(), "Sit Pose Pack");
        assert_eq!(a.options[0].files[0].dest, "Sit Pose Pack.json");
        assert!(a.ignored.is_empty());
        let b = scan(&tmp.join("b")).unwrap();
        let got: Vec<(String, Vec<&str>)> = b.options.iter().map(|o| (o.display_name(), o.files.iter().map(|f| f.dest.as_str()).collect())).collect();
        assert_eq!(got, vec![("Dance".to_string(), vec!["Dance 1.json", "Dance 2.json"]), ("Spread".to_string(), vec!["Spread.json"])]);
        assert_eq!(b.options[0].preview.as_deref(), Some("Dance/preview.jpg"));
        fs::remove_dir_all(&tmp).ok();
    }
}
