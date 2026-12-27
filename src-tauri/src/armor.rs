//! Changing which armor one of Mangie's outfits replaces, with the user's own
//! copy of Mangie's Modding Armor Replacement Editor.
//!
//! The tool is Mangie's work and comes with their Patreon, so none of it is in
//! this app: no code, no armor list. The app copies the outfit's folders to a
//! scratch folder in the layout the tool expects, starts the tool, and
//! installs what the tool made of them as new entries.

use crate::archive;
use crate::game::GamePaths;
use crate::mods::{InstallMeta, InstalledMod, Store};
use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

/// The tool reads its armor names from this file next to the exe.
const ARMOR_LIST: &str = "armor_list.txt";

/// Armor names from the user's copy of the tool, by code ("032_001").
pub type Names = HashMap<String, String>;

pub fn check_tool(exe: &Path) -> Result<()> {
    if !exe.is_file() || !exe.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        bail!("Pick MMArmorReplacementEditor.exe from Mangie's Armor_Replacement_Editor folder.");
    }
    if !exe.with_file_name(ARMOR_LIST).is_file() {
        bail!("That doesn't look like Mangie's armor tool: there is no {ARMOR_LIST} next to it.");
    }
    Ok(())
}

pub fn read_names(exe: &Path) -> Names {
    let text = fs::read(exe.with_file_name(ARMOR_LIST)).unwrap_or_default();
    String::from_utf8_lossy(&text)
        .lines()
        .filter_map(|l| l.trim().trim_start_matches('\u{feff}').split_once(' '))
        .map(|(code, name)| (code.to_string(), name.trim().to_string()))
        .collect()
}

pub fn label(names: &Names, code: &str) -> String {
    names.get(code).cloned().unwrap_or_else(|| code.to_string())
}

/// "ch03_032_0012.pfb.18" or "mh03_032_0012.mesh.1" -> "032_001". The last
/// digit is the armor piece.
fn code_of(path: &str) -> Option<String> {
    let name = path.rsplit('/').next()?.to_lowercase();
    let rest = name.strip_prefix("ch03_").or_else(|| name.strip_prefix("mh03_"))?;
    let b = rest.as_bytes();
    let digits = |r: std::ops::Range<usize>| b.get(r).is_some_and(|s| s.iter().all(u8::is_ascii_digit));
    (digits(0..3) && b[3] == b'_' && digits(4..8)).then(|| rest[..7].to_string())
}

fn codes<'a>(paths: impl Iterator<Item = &'a str>) -> BTreeSet<String> {
    paths.filter_map(code_of).collect()
}

/// The armor an outfit's main folder replaces: the one its prefabs are for.
fn replaced_by<'a>(paths: impl Iterator<Item = &'a str>) -> Option<String> {
    let mut found = codes(paths.filter(|p| p.to_lowercase().contains("/_prefab/armor/")));
    if found.len() == 1 { found.pop_first() } else { None }
}

fn paths(m: &InstalledMod) -> impl Iterator<Item = &str> {
    m.files.iter().map(|f| f.path.as_str())
}

/// The tool only supports Mangie's own mods.
fn is_mangies(m: &InstalledMod) -> bool {
    [&m.author, &m.category].iter().any(|s| s.to_lowercase().contains("mangie"))
}

fn main_code(m: &InstalledMod) -> Option<String> {
    is_mangies(m).then(|| replaced_by(paths(m))).flatten()
}

/// Mods the tool can change, with the armor each one replaces now.
pub fn changeable(mods: &[InstalledMod], names: &Names) -> BTreeMap<String, String> {
    mods.iter().filter_map(|m| Some((m.id.clone(), label(names, &main_code(m)?)))).collect()
}

/// The outfit's optional folders: other parts of the bundle with models for
/// the same armor. They have to move along with the main folder.
fn parts<'a>(mods: &'a [InstalledMod], main: &InstalledMod, code: &str) -> Vec<&'a InstalledMod> {
    mods.iter()
        .filter(|m| m.id != main.id && !main.bundle.is_empty() && m.bundle.eq_ignore_ascii_case(&main.bundle))
        .filter(|m| is_mangies(m) && main_code(m).is_none() && codes(paths(m)).contains(code))
        .collect()
}

/// "02. VKS - Reversed [Afi (M)]" -> "VKS - Reversed"
fn plain_name(name: &str) -> &str {
    let n = without_armor(name);
    match n.split_once(". ") {
        Some((no, rest)) if !no.is_empty() && no.bytes().all(|b| b.is_ascii_digit()) => rest.trim(),
        _ => n,
    }
}

/// Drop the "[armor]" this app put at the end of a changed copy's name.
fn without_armor(name: &str) -> &str {
    let n = name.trim();
    match n.rfind(" [") {
        Some(i) if n.ends_with(']') => n[..i].trim(),
        _ => n,
    }
}

fn safe_folder(s: &str) -> String {
    let s: String = s.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    s.trim().trim_end_matches('.').to_string()
}

/// Mangie's folder names: "[MM] VKS" and "[MM] VKS - Reversed". The tool finds
/// the optional folders by them.
fn folder_name(main: &InstalledMod, part: Option<&InstalledMod>) -> String {
    let main_name = plain_name(&main.name);
    let outfit = if main.bundle.is_empty() { main_name.strip_suffix(" - Main File").unwrap_or(main_name) } else { main.bundle.trim() };
    let base = safe_folder(outfit);
    let Some(p) = part else { return format!("[MM] {base}") };
    let name = plain_name(&p.name);
    let option = name.strip_prefix(outfit).and_then(|r| r.trim_start().strip_prefix('-')).unwrap_or(name);
    format!("[MM] {base} - {}", safe_folder(option))
}

fn modinfo(m: &InstalledMod, screenshot: Option<&str>) -> String {
    let line = |s: &str| s.replace("\r\n", "\n").replace('\n', "\\n");
    let mut out = format!(
        "name={}\nversion={}\ndescription={}\nauthor={}\ncategory={}\n",
        line(without_armor(&m.name)),
        line(&m.version),
        line(&m.summary),
        line(&m.author),
        line(&m.category)
    );
    if !m.bundle.is_empty() {
        out += &format!("NameAsBundle={}\n", line(&m.bundle));
    }
    if let Some(s) = screenshot {
        out += &format!("screenshot={s}\n");
    }
    out
}

/// One outfit handed to the tool.
#[derive(Clone, Debug)]
pub struct Session {
    dir: PathBuf,
    code: String,
    /// Folder in `dir` and the mod it was copied from; the main folder first.
    folders: Vec<(String, String)>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    /// The main folder, to pick in the tool.
    pub folder: String,
    pub armor: String,
    /// Names of the optional parts that are changed along with it.
    pub parts: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub from: String,
    pub to: String,
    pub installed: Vec<InstalledMod>,
    /// Optional parts the tool left on the old armor.
    pub left_behind: Vec<String>,
}

impl Session {
    /// Copy an outfit into the scratch folder. These are real copies, not hard
    /// links: the tool edits files in place, and the library's files are the
    /// same files as the ones in the game folder.
    pub fn prepare(store: &Store, g: &GamePaths, id: &str, names: &Names) -> Result<(Self, Prepared)> {
        let mods = &store.lib.mods;
        let main = mods.iter().find(|m| m.id == id).ok_or_else(|| anyhow!("mod not found"))?;
        let code = main_code(main).ok_or_else(|| anyhow!("Mangie's tool only works on the main file of Mangie's outfits."))?;
        let parts = parts(mods, main, &code);

        let id = uuid::Uuid::new_v4().to_string();
        let dir = g.armor().join(&id[..8]);
        let mut s = Self { dir, code, folders: vec![] };
        let mut taken = HashSet::new();
        for (m, part) in std::iter::once((main, None)).chain(parts.iter().map(|p| (*p, Some(*p)))) {
            let mut name = folder_name(main, part);
            while !taken.insert(name.to_lowercase()) {
                name.push('_');
            }
            if let Err(e) = copy_mod(&g.library().join(&m.id), &s.dir.join(&name), m) {
                s.discard();
                return Err(e);
            }
            s.folders.push((name, m.id.clone()));
        }
        let info = Prepared {
            folder: s.dir.join(&s.folders[0].0).to_string_lossy().to_string(),
            armor: label(names, &s.code),
            parts: parts.iter().map(|m| without_armor(&m.name).to_string()).collect(),
        };
        Ok((s, info))
    }

    /// Install what the tool made of the folders, next to the originals. The
    /// copies take over: what was on is switched off, and its copy goes on.
    /// `None` if the tool hasn't changed anything (yet).
    pub fn finish(&self, store: &mut Store, g: &GamePaths, names: &Names) -> Result<Option<Changed>> {
        let scan = archive::scan(&self.dir)?;
        let option = |folder: &str| scan.options.iter().find(|o| o.label == folder);
        let dests = |o: &archive::ModOption| o.files.iter().map(|f| f.dest.clone()).collect::<Vec<_>>();

        let main = option(&self.folders[0].0).map(dests).unwrap_or_default();
        let to = replaced_by(main.iter().map(String::as_str)).ok_or_else(|| anyhow!("Mangie's tool didn't finish changing this outfit. Your original is untouched; try again."))?;
        if to == self.code {
            return Ok(None);
        }
        let (from_name, to_name) = (label(names, &self.code), label(names, &to));

        let mut copies: Vec<(String, InstalledMod)> = vec![];
        let mut left_behind = vec![];
        let mut at = 0;
        for (i, (folder, id)) in self.folders.iter().enumerate() {
            // Uninstalled while the tool was open: nothing to go next to.
            let Some(idx) = store.lib.mods.iter().position(|m| m.id == *id) else { continue };
            let orig = store.lib.mods[idx].clone();
            at = at.max(idx + 1);
            let opt = option(folder).filter(|o| i == 0 || !codes(o.files.iter().map(|f| f.dest.as_str())).contains(&self.code));
            let Some(opt) = opt else {
                left_behind.push(without_armor(&orig.name).to_string());
                continue;
            };
            let meta = InstallMeta { name: orig.name.clone(), author: orig.author.clone(), thumbnail_url: orig.thumbnail_url.clone(), ..Default::default() };
            let added = store.add_option(g, &self.dir, opt, &meta, false, false);
            let mut m = match added {
                Ok(m) => m,
                Err(e) => {
                    for (_, c) in &copies {
                        fs::remove_dir_all(g.library().join(&c.id)).ok();
                    }
                    return Err(e);
                }
            };
            m.name = format!("{} [{to_name}]", without_armor(&m.name));
            if i == 0 {
                m.summary = format!("Replaces {to_name} instead of {from_name}. Changed with Mangie's armor tool.");
            }
            m.enabled = orig.enabled;
            // No Nexus link: updating the original must not overwrite this.
            m.source = None;
            m.changed_from = Some(orig.origin().to_string());
            copies.push((orig.id, m));
        }
        if copies.is_empty() {
            bail!("The outfit was uninstalled while Mangie's tool was open.");
        }
        // The old parts belong to the old main file, so they go off with it.
        for (_, id) in &self.folders {
            if let Some(m) = store.lib.mods.iter_mut().find(|m| m.id == *id) {
                m.enabled = false;
                store.mark_in_profile(id, false);
            }
        }
        for (i, (_, m)) in copies.iter().enumerate() {
            store.lib.mods.insert(at + i, m.clone());
            store.mark_in_profile(&m.id, m.enabled);
        }
        store.save()?;
        self.discard();
        Ok(Some(Changed { from: from_name, to: to_name, installed: copies.into_iter().map(|(_, m)| m).collect(), left_behind }))
    }

    pub fn discard(&self) {
        fs::remove_dir_all(&self.dir).ok();
    }
}

fn copy_mod(from: &Path, to: &Path, m: &InstalledMod) -> Result<()> {
    let copy = |rel: &str, dest: PathBuf| -> Result<()> {
        if let Some(p) = dest.parent() {
            fs::create_dir_all(p)?;
        }
        fs::copy(from.join(rel), dest).with_context(|| format!("copying {rel}"))?;
        Ok(())
    };
    for f in &m.files {
        copy(&f.path, to.join(&f.path))?;
    }
    let shot = m.preview.as_ref().map(|p| p.trim_start_matches('_').to_string());
    let shot = shot.filter(|s| copy(m.preview.as_deref().unwrap_or_default(), to.join(s)).is_ok());
    fs::write(to.join("modinfo.ini"), modinfo(m, shot.as_deref()))?;
    Ok(())
}

/// Start the tool the way a double-click does (it reads its files from its
/// own folder) and wait until it is closed.
pub fn run_tool(exe: &Path) -> Result<()> {
    check_tool(exe)?;
    let mut child = std::process::Command::new(exe).current_dir(exe.parent().unwrap_or(Path::new("."))).spawn().context("Couldn't start Mangie's armor tool")?;
    child.wait()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mods::{stage, tests::*};

    const PREFAB: &str = "natives/STM/GameDesign/Equip/_Prefab/Armor/Female";
    const MODEL: &str = "natives/STM/Art/Model/Character";

    /// An outfit laid out like Mangie's: a main folder, an optional part, a
    /// part for something else, and a texture pak.
    fn outfit() -> (PathBuf, GamePaths, Store) {
        let (root, g) = fake_game();
        let z = root.join("o.zip");
        let info = |n: &str| format!("name={n}\nauthor=MangieW\ncategory=Mangie's Modding\nNameAsBundle=Suit\nscreenshot=preview.png\ndescription=Suit replaces One (F).");
        make_zip(
            &z,
            &[
                ("[MM] Suit/modinfo.ini", &info("01. Suit - Main File ")),
                ("[MM] Suit/preview.png", "img"),
                (&format!("[MM] Suit/{PREFAB}/041/001/Body/ch03_041_0012.pfb.18"), "prefab"),
                (&format!("[MM] Suit/{MODEL}/mh03/041/001/2/mh03_041_0012.mesh.1"), "mesh"),
                ("[MM] Suit - Reversed/modinfo.ini", &info("02. Suit - Reversed")),
                (&format!("[MM] Suit - Reversed/{MODEL}/mh03/041/001/2/mh03_041_0012.mesh.1"), "other mesh"),
                ("[MM] Suit - NPCs/modinfo.ini", &info("03. Suit - NPCs")),
                (&format!("[MM] Suit - NPCs/{MODEL}/ch04/000/ch04_000_0000.mesh.1"), "npc"),
                ("[MM] Suit - Textures.pak", "pak"),
            ],
        );
        let mut s = Store::load(root.join("library.json"));
        let st = stage(&g, &z).unwrap();
        let all: Vec<usize> = (0..st.scan.options.len()).collect();
        s.finalize(&g, &st.staging_id, &all, InstallMeta { name: "Suit".into(), ..Default::default() }, true).unwrap();
        (root, g, s)
    }

    fn id(s: &Store, name: &str) -> String {
        s.lib.mods.iter().find(|m| m.name == name).unwrap_or_else(|| panic!("{name}")).id.clone()
    }

    fn names() -> Names {
        [("041_001", "One (F)"), ("081_000", "Two (M)")].map(|(a, b)| (a.to_string(), b.to_string())).into()
    }

    /// Stands in for the tool: moves a folder's files over to 081_000.
    fn change(folder: &Path) {
        let files: Vec<PathBuf> = walkdir::WalkDir::new(folder).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect();
        for f in files {
            let rel = f.strip_prefix(folder).unwrap().to_string_lossy().replace('\\', "/");
            let to = folder.join(rel.replace("/041/001/", "/081/000/").replace("_041_001", "_081_000"));
            if to != f {
                fs::create_dir_all(to.parent().unwrap()).unwrap();
                fs::rename(f, to).unwrap();
            }
        }
    }

    #[test]
    fn reads_codes_and_names() {
        assert_eq!(code_of("a/ch03_032_5012.pfb.18").as_deref(), Some("032_501"));
        assert_eq!(code_of("a/mh03_081_0003_HairAdjustList.user.3").as_deref(), Some("081_000"));
        assert_eq!(code_of("a/ch04_000_0000.mesh.1"), None);
        assert_eq!(code_of("a/ch03_é.mesh"), None);
        assert_eq!(plain_name("02. VKS - Reversed [Afi (M)]"), "VKS - Reversed");
        assert_eq!(plain_name("[MM] VKS"), "[MM] VKS");
    }

    #[test]
    fn changes_an_outfit_and_its_parts() {
        let (root, g, mut s) = outfit();
        let main = id(&s, "01. Suit - Main File");
        let part = id(&s, "02. Suit - Reversed");
        assert_eq!(changeable(&s.lib.mods, &names()), [(main.clone(), "One (F)".to_string())].into());

        let (sess, info) = Session::prepare(&s, &g, &main, &names()).unwrap();
        assert!(info.folder.ends_with("[MM] Suit"), "{}", info.folder);
        assert_eq!(info.parts, ["02. Suit - Reversed"]);
        let folders: Vec<&str> = sess.folders.iter().map(|f| f.0.as_str()).collect();
        assert_eq!(folders, ["[MM] Suit", "[MM] Suit - Reversed"]);
        assert!(sess.dir.join("[MM] Suit/preview.png").is_file());

        // Editing in place must not reach the library (or the game folder).
        let mesh = format!("{MODEL}/mh03/041/001/2/mh03_041_0012.mesh.1");
        fs::write(sess.dir.join("[MM] Suit").join(&mesh), "edited").unwrap();
        assert_eq!(fs::read_to_string(g.library().join(&main).join(&mesh)).unwrap(), "mesh");

        // Nothing changed yet: the folders stay for another go.
        assert!(sess.finish(&mut s, &g, &names()).unwrap().is_none());
        change(&sess.dir.join("[MM] Suit"));
        change(&sess.dir.join("[MM] Suit - Reversed"));
        let r = sess.finish(&mut s, &g, &names()).unwrap().unwrap();
        assert_eq!((r.from.as_str(), r.to.as_str()), ("One (F)", "Two (M)"));
        assert!(r.left_behind.is_empty());
        assert!(!sess.dir.exists());

        let list: Vec<(&str, bool)> = s.lib.mods.iter().map(|m| (m.name.as_str(), m.enabled)).collect();
        let pos = |n: &str| list.iter().position(|(x, _)| *x == n).unwrap();
        assert!(!s.lib.mods.iter().find(|m| m.id == main).unwrap().enabled);
        assert!(!s.lib.mods.iter().find(|m| m.id == part).unwrap().enabled);
        let (a, b) = (pos("01. Suit - Main File [Two (M)]"), pos("02. Suit - Reversed [Two (M)]"));
        assert!(a < b && list[a].1 && list[b].1 && list[pos("[MM] Suit - Textures")].1);
        assert!(s.lib.mods[a].preview.is_some());
        assert_eq!(s.lib.mods[a].bundle, "Suit");
        let on = &s.lib.profiles[0].enabled;
        assert!(on.contains(&s.lib.mods[a].id) && !on.contains(&main));

        // Deploys under the new armor only, with the optional part on top.
        s.apply(&g).unwrap();
        let new = root.join(MODEL).join("mh03/081/000/2/mh03_081_0002.mesh.1");
        assert_eq!(fs::read_to_string(new).unwrap(), "other mesh");
        assert!(!root.join(&mesh).exists());

        // Switching the whole bundle off and on again keeps the changed copy.
        let everything: Vec<String> = s.lib.mods.iter().map(|m| m.id.clone()).collect();
        for on in [false, true] {
            s.set_enabled(&everything, on).unwrap();
        }
        let off: Vec<&String> = s.lib.mods.iter().filter(|m| !m.enabled).map(|m| &m.id).collect();
        assert_eq!(off, [&main, &part]);

        // A changed outfit can be changed again, with its own changed parts.
        let again = s.lib.mods[a].clone();
        let (sess, info) = Session::prepare(&s, &g, &again.id, &names()).unwrap();
        assert_eq!((info.armor.as_str(), info.parts.len()), ("Two (M)", 1));
        assert!(sess.folders[1].0 == "[MM] Suit - Reversed", "{:?}", sess.folders);
        sess.discard();
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn reports_parts_the_tool_missed() {
        let (root, g, mut s) = outfit();
        let main = id(&s, "01. Suit - Main File");
        let (sess, _) = Session::prepare(&s, &g, &main, &names()).unwrap();
        change(&sess.dir.join("[MM] Suit"));
        let r = sess.finish(&mut s, &g, &names()).unwrap().unwrap();
        assert_eq!(r.left_behind, ["02. Suit - Reversed"]);
        assert_eq!(r.installed.len(), 1);
        fs::remove_dir_all(root.parent().unwrap()).ok();
    }

    #[test]
    fn checks_the_tool() {
        let dir = std::env::temp_dir().join(format!("wmm-tool-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("Tool.exe");
        fs::write(&exe, "x").unwrap();
        assert!(check_tool(&exe).is_err());
        fs::write(dir.join(ARMOR_LIST), "\u{feff}041_001 One (F)\r\n047_000 Solo\r\n\r\n").unwrap();
        check_tool(&exe).unwrap();
        let n = read_names(&exe);
        assert_eq!((label(&n, "041_001").as_str(), label(&n, "047_000").as_str(), label(&n, "999_000").as_str()), ("One (F)", "Solo", "999_000"));
        fs::remove_dir_all(&dir).ok();
    }
}
