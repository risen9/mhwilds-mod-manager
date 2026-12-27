//! Locating the Monster Hunter Wilds install and inspecting its mod-related
//! state: REFramework, its config, the Steam build, leftovers from other
//! mod managers.

use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const STEAM_APP_ID: &str = "2246340";
pub const GAME_FOLDER: &str = "MonsterHunterWilds";
pub const GAME_EXE: &str = "MonsterHunterWilds.exe";
pub const REF_CONFIG: &str = "re2_fw_config.txt";
/// REFramework setting that loads `.pak` files from the `pak_mods` folder.
pub const KEY_PAK_DIR: &str = "IntegrityCheckBypass_LoadPakDirectory";
/// REFramework setting that loads loose files from `natives`.
pub const KEY_LOOSE: &str = "LooseFileLoader_Enabled";

/// Well-known paths inside a Monster Hunter Wilds install.
#[derive(Clone)]
pub struct GamePaths {
    pub root: PathBuf,
}

impl GamePaths {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }
    pub fn pak_mods(&self) -> PathBuf {
        self.root.join("pak_mods")
    }
    pub fn natives(&self) -> PathBuf {
        self.root.join("natives")
    }
    pub fn reframework(&self) -> PathBuf {
        self.root.join("reframework")
    }
    pub fn ref_dll(&self) -> PathBuf {
        self.root.join("dinput8.dll")
    }
    pub fn ref_config(&self) -> PathBuf {
        self.root.join(REF_CONFIG)
    }
    fn app_dir(&self) -> PathBuf {
        self.root.join("_WildsModManager")
    }
    /// Every installed mod's files, one folder per mod. On the game's drive so
    /// deploying is a hard link instead of a copy.
    pub fn library(&self) -> PathBuf {
        self.app_dir().join("library")
    }
    pub fn staging(&self) -> PathBuf {
        self.app_dir().join("staging")
    }
    /// Copies of outfits handed to Mangie's armor tool.
    pub fn armor(&self) -> PathBuf {
        self.app_dir().join("armor")
    }
    /// Files that were in the game folder before a mod replaced them.
    pub fn backup(&self) -> PathBuf {
        self.app_dir().join("backup")
    }
    pub fn steamapps(&self) -> Option<PathBuf> {
        let p = self.root.parent()?.parent()?;
        (p.file_name()?.to_string_lossy().eq_ignore_ascii_case("steamapps")).then(|| p.to_path_buf())
    }
    /// Steam's record of the installed build.
    pub fn app_manifest(&self) -> Option<PathBuf> {
        Some(self.steamapps()?.join(format!("appmanifest_{STEAM_APP_ID}.acf")))
    }
    pub fn is_valid(&self) -> bool {
        self.root.join(GAME_EXE).is_file()
            || fs::read_dir(&self.root)
                .map(|rd| rd.filter_map(|e| e.ok()).any(|e| e.file_name().to_string_lossy().to_lowercase().starts_with("re_chunk_000")))
                .unwrap_or(false)
            || (self.root.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(GAME_FOLDER)) && self.root.is_dir())
    }
}

/// Read `key=value` lines from REFramework's config.
pub fn read_ref_config(g: &GamePaths) -> BTreeMap<String, String> {
    fs::read_to_string(g.ref_config())
        .map(|t| t.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect())
        .unwrap_or_default()
}

/// Set keys in REFramework's config, keeping every other line as it is.
/// Returns true if the file changed.
pub fn set_ref_config(g: &GamePaths, keys: &[(&str, &str)]) -> std::io::Result<bool> {
    let text = fs::read_to_string(g.ref_config()).unwrap_or_default();
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    let mut changed = false;
    for (k, v) in keys {
        let want = format!("{k}={v}");
        match lines.iter().position(|l| l.split_once('=').is_some_and(|(lk, _)| lk.trim() == *k)) {
            Some(i) if lines[i] == want => {}
            Some(i) => {
                lines[i] = want;
                changed = true;
            }
            None => {
                lines.push(want);
                changed = true;
            }
        }
    }
    if changed {
        fs::write(g.ref_config(), lines.join("\n") + "\n")?;
    }
    Ok(changed)
}

/// The Steam build id of the installed game, if Steam says.
pub fn build_id(g: &GamePaths) -> Option<String> {
    let text = fs::read_to_string(g.app_manifest()?).ok()?;
    vdf_value(&text, "buildid")
}

fn vdf_value(text: &str, key: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let parts: Vec<&str> = line.split('"').collect();
        (parts.len() >= 4 && parts[1].eq_ignore_ascii_case(key)).then(|| parts[3].to_string())
    })
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RefStatus {
    pub installed: bool,
    /// Modified time of dinput8.dll (ms since epoch).
    pub dll_date: Option<i64>,
    pub config_found: bool,
    pub loose_files: bool,
    pub pak_folder: bool,
    pub scripts: usize,
    pub plugins: usize,
    /// Files REFramework reported as missing or broken on the last run.
    pub faulty_files: Vec<String>,
    /// When REFramework wrote that list (ms since epoch).
    pub faulty_at: Option<i64>,
    /// The list predates the installed REFramework, so it says nothing about
    /// the current setup. It's rewritten the next time the game runs.
    pub faulty_stale: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub game_path: Option<String>,
    pub valid: bool,
    pub build_id: Option<String>,
    pub reframework: RefStatus,
    pub reshade: bool,
    /// Fluffy Mod Manager has files installed in the game folder.
    pub fluffy_detected: bool,
    pub running: bool,
}

fn count_files(dir: &Path, ext: &str) -> usize {
    fs::read_dir(dir)
        .map(|rd| rd.filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().to_lowercase().ends_with(ext)).count())
        .unwrap_or(0)
}

pub fn ref_status(g: &GamePaths) -> RefStatus {
    let cfg = read_ref_config(g);
    let on = |k: &str| cfg.get(k).is_some_and(|v| v.eq_ignore_ascii_case("true"));
    let faulty_path = g.root.join("reframework_faulty_files.txt");
    let mtime_ms = |p: &Path| fs::metadata(p).ok().and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Utc>::from(t).timestamp_millis());
    let faulty_at = mtime_ms(&faulty_path);
    let dll_date = mtime_ms(&g.ref_dll());
    let faulty_stale = matches!((faulty_at, dll_date), (Some(f), Some(d)) if f < d);
    let faulty_files = fs::read_to_string(&faulty_path)
        .map(|t| {
            t.lines()
                .filter_map(|l| {
                    // "error" 1 "Missing file" "Art/Model/....mesh"
                    let q: Vec<&str> = l.split('"').filter(|s| !s.trim().is_empty()).collect();
                    q.last().filter(|p| q.len() >= 3 && !p.trim().eq_ignore_ascii_case("nil")).map(|p| format!("{} ({})", p.trim(), q.get(2).unwrap_or(&"").trim().to_lowercase()))
                })
                .collect()
        })
        .unwrap_or_default();
    RefStatus {
        installed: g.ref_dll().is_file(),
        dll_date,
        config_found: g.ref_config().is_file(),
        loose_files: on(KEY_LOOSE),
        pak_folder: on(KEY_PAK_DIR),
        scripts: count_files(&g.reframework().join("autorun"), ".lua"),
        plugins: count_files(&g.reframework().join("plugins"), ".dll"),
        faulty_files,
        faulty_at,
        faulty_stale,
    }
}

pub fn status(game_path: Option<&str>) -> GameStatus {
    let Some(gp) = game_path else { return GameStatus::default() };
    let g = GamePaths::new(gp);
    GameStatus {
        game_path: Some(gp.to_string()),
        valid: g.is_valid(),
        build_id: build_id(&g),
        reframework: ref_status(&g),
        reshade: g.root.join("dxgi.dll").is_file() || g.root.join("ReShade.ini").is_file(),
        fluffy_detected: g.root.join("ModdedByFluffyModManager.txt").is_file(),
        running: is_running(),
    }
}

/// Is the game running? Deploying while it runs fails on locked files.
pub fn is_running() -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(out) = std::process::Command::new("tasklist")
            .args(["/FI", &format!("IMAGENAME eq {GAME_EXE}"), "/NH", "/FO", "CSV"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            return String::from_utf8_lossy(&out.stdout).to_lowercase().contains(&GAME_EXE.to_lowercase());
        }
    }
    false
}

/// Try to find the game through Steam's library folders, then by scanning drives.
pub fn detect() -> Option<String> {
    for lib in steam_libraries() {
        let candidate = lib.join("steamapps").join("common").join(GAME_FOLDER);
        if candidate.join(GAME_EXE).is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    #[cfg(windows)]
    for letter in b'C'..=b'Z' {
        let drive = format!("{}:\\", letter as char);
        for sub in [
            "SteamLibrary\\steamapps\\common",
            "Steam\\steamapps\\common",
            "Program Files (x86)\\Steam\\steamapps\\common",
            "Program Files\\Steam\\steamapps\\common",
            "Games\\SteamLibrary\\steamapps\\common",
        ] {
            let candidate = Path::new(&drive).join(sub).join(GAME_FOLDER);
            if candidate.join(GAME_EXE).is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn steam_libraries() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = vec![];
    #[cfg(windows)]
    {
        use winreg::RegKey;
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        if let Ok(k) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam")
            && let Ok(p) = k.get_value::<String, _>("SteamPath")
        {
            roots.push(PathBuf::from(p.replace('/', "\\")));
        }
        if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\WOW6432Node\\Valve\\Steam")
            && let Ok(p) = k.get_value::<String, _>("InstallPath")
        {
            roots.push(PathBuf::from(p));
        }
    }
    #[cfg(not(windows))]
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(Path::new(&home).join(".steam/steam"));
        roots.push(Path::new(&home).join(".local/share/Steam"));
    }

    let mut libs = roots.clone();
    for root in &roots {
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(text) = fs::read_to_string(&vdf) {
            libs.extend(parse_library_paths(&text));
        }
    }
    libs.dedup();
    libs
}

/// Pull every `"path"  "..."` value out of libraryfolders.vdf.
fn parse_library_paths(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('"').collect();
            if parts.len() >= 4 && parts[1].eq_ignore_ascii_case("path") { Some(PathBuf::from(parts[3].replace("\\\\", "\\"))) } else { None }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vdf() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"F:\\\\SteamLibrary\"\n\t}\n}";
        assert_eq!(parse_library_paths(vdf), vec![PathBuf::from("C:\\Program Files (x86)\\Steam"), PathBuf::from("F:\\SteamLibrary")]);
        let acf = "\"AppState\"\n{\n\t\"appid\"\t\t\"2246340\"\n\t\"buildid\"\t\t\"20581234\"\n}";
        assert_eq!(vdf_value(acf, "buildid").as_deref(), Some("20581234"));
    }

    #[test]
    fn ref_config_roundtrip() {
        let root = std::env::temp_dir().join(format!("wmm-ref-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let g = GamePaths::new(&root);
        fs::write(g.ref_config(), "LooseFileLoader_Enabled=false\nZeta=1\n").unwrap();
        assert!(set_ref_config(&g, &[(KEY_LOOSE, "true"), (KEY_PAK_DIR, "true")]).unwrap());
        assert!(!set_ref_config(&g, &[(KEY_LOOSE, "true")]).unwrap());
        let s = ref_status(&g);
        assert!(s.loose_files && s.pak_folder && s.config_found && !s.installed);
        assert!(fs::read_to_string(g.ref_config()).unwrap().contains("Zeta=1"));
        fs::write(root.join("reframework_faulty_files.txt"), "\"error\" 1 \"Missing file\" \"Art/a.mesh\"\n").unwrap();
        assert_eq!(ref_status(&g).faulty_files, vec!["Art/a.mesh (missing file)".to_string()]);
        fs::remove_dir_all(root).ok();
    }
}
