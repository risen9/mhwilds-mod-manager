mod archive;
mod armor;
mod fluffy;
mod game;
mod mods;
mod nexus;
mod recycle;
mod reframework;

use futures_util::StreamExt;
use game::{GamePaths, GameStatus};
use mods::{ApplyReport, InstallMeta, InstalledMod, Library, ModSource, Staged, Store};
use nexus::{NexusUser, NxmLink};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub game_path: Option<String>,
    #[serde(default)]
    pub nexus_api_key: String,
    #[serde(default)]
    pub nexus_user: Option<NexusUser>,
    #[serde(default)]
    pub show_adult: bool,
    /// Blur adult thumbnails in the browser (only matters when show_adult is on).
    #[serde(default = "yes")]
    pub blur_adult: bool,
    /// Turn mods on right after installing them.
    #[serde(default = "yes")]
    pub auto_enable: bool,
    /// Apply changes to the game folder right away instead of waiting for Apply.
    #[serde(default)]
    pub auto_apply: bool,
    /// Move an archive to the Recycle Bin once its mod is in the library.
    #[serde(default = "yes")]
    pub recycle_archives: bool,
    /// REFramework build to install: "nightly" or "stable".
    #[serde(default = "nightly")]
    pub ref_channel: String,
    /// The user's own copy of Mangie's Armor Replacement Editor.
    #[serde(default)]
    pub armor_tool_path: Option<String>,
}
fn yes() -> bool {
    true
}
fn nightly() -> String {
    "nightly".into()
}
impl Default for Settings {
    fn default() -> Self {
        serde_json::from_str("{}").expect("defaults")
    }
}

struct AppState {
    data_dir: PathBuf,
    settings: Mutex<Settings>,
    store: Mutex<Store>,
    pending_nxm: Mutex<Vec<String>>,
    /// nxm links seen recently. Windows reports one click twice (through
    /// single-instance and through deep-link), so repeats are dropped.
    recent_nxm: Mutex<Vec<(String, std::time::Instant)>>,
    /// The outfit that's open in Mangie's armor tool.
    armor: Mutex<Option<armor::Session>>,
    /// The user's own archives that are being installed, by staging id.
    sources: Mutex<HashMap<String, recycle::Source>>,
}

impl AppState {
    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }
    fn save_settings(&self, s: &Settings) -> CmdResult<()> {
        std::fs::create_dir_all(&self.data_dir).map_err(err)?;
        std::fs::write(self.settings_path(), serde_json::to_vec_pretty(s).map_err(err)?).map_err(err)
    }
    fn game(&self) -> CmdResult<GamePaths> {
        let gp = self.settings.lock().unwrap().game_path.clone().ok_or("Set your Monster Hunter Wilds folder in Settings first.")?;
        let g = GamePaths::new(gp);
        if !g.is_valid() {
            return Err("The Monster Hunter Wilds folder in Settings doesn't look right (no MonsterHunterWilds.exe).".into());
        }
        Ok(g)
    }
    fn api_key(&self) -> String {
        self.settings.lock().unwrap().nexus_api_key.clone()
    }
    fn armor_tool(&self) -> Option<PathBuf> {
        self.settings.lock().unwrap().armor_tool_path.clone().map(PathBuf::from)
    }
    fn armor_names(&self) -> armor::Names {
        self.armor_tool().map(|p| armor::read_names(&p)).unwrap_or_default()
    }
    fn auto_apply(&self) -> bool {
        self.settings.lock().unwrap().auto_apply
    }
}

// ---------------- settings & game ----------------

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn update_settings(state: State<AppState>, settings: Settings) -> CmdResult<Settings> {
    let mut s = state.settings.lock().unwrap();
    // The user record is only ever set by validate_api_key.
    let user = if settings.nexus_api_key == s.nexus_api_key { s.nexus_user.clone() } else { None };
    *s = Settings { nexus_user: user, ..settings };
    state.save_settings(&s)?;
    Ok(s.clone())
}

#[tauri::command]
fn detect_game(state: State<AppState>) -> Option<String> {
    let found = game::detect();
    if let Some(p) = &found {
        let mut s = state.settings.lock().unwrap();
        if s.game_path.is_none() {
            s.game_path = Some(p.clone());
            state.save_settings(&s).ok();
        }
    }
    found
}

#[tauri::command]
fn game_status(state: State<AppState>) -> GameStatus {
    let gp = state.settings.lock().unwrap().game_path.clone();
    game::status(gp.as_deref())
}

#[tauri::command]
fn open_path(app: AppHandle, state: State<AppState>, which: String) -> CmdResult<()> {
    let g = state.game()?;
    let p = match which.as_str() {
        "game" => g.root.clone(),
        "natives" => g.natives(),
        "pak_mods" => g.pak_mods(),
        "reframework" => g.reframework(),
        "library" => g.library(),
        _ => return Err("unknown folder".into()),
    };
    std::fs::create_dir_all(&p).map_err(err)?;
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(err)
}

#[tauri::command]
async fn launch_game(app: AppHandle, vanilla: bool) -> CmdResult<ApplyReport> {
    let g = app.state::<AppState>().game()?;
    let app2 = app.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        let mut st = state.store.lock().unwrap();
        if vanilla { st.vanilla(&g) } else { st.modded(&g) }
    })
    .await
    .map_err(err)?
    .map_err(err)?;
    app.opener().open_url(format!("steam://rungameid/{}", game::STEAM_APP_ID), None::<&str>).map_err(err)?;
    Ok(report)
}

/// Take every mod out of the game folder, then have Steam check its files.
#[tauri::command]
fn verify_game(app: AppHandle, state: State<AppState>) -> CmdResult<ApplyReport> {
    let g = state.game()?;
    let report = state.store.lock().unwrap().vanilla(&g).map_err(err)?;
    app.opener().open_url(format!("steam://validate/{}", game::STEAM_APP_ID), None::<&str>).map_err(err)?;
    Ok(report)
}

/// The game updated since the last apply; the user has seen the warning.
#[tauri::command]
fn acknowledge_update(state: State<AppState>) -> CmdResult<()> {
    let g = state.game()?;
    let mut st = state.store.lock().unwrap();
    st.lib.last_build_id = game::build_id(&g);
    st.save().map_err(err)
}

// ---------------- library ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryView {
    library: Library,
    library_dir: Option<String>,
    pending: mods::Pending,
    conflicts: Vec<mods::Conflict>,
    unmanaged: Vec<String>,
    /// Mods Mangie's armor tool can change: id -> armor it replaces now.
    armor: std::collections::BTreeMap<String, String>,
    /// The game's Steam build changed since mods were last applied.
    game_updated: bool,
}

#[tauri::command]
fn get_library(state: State<AppState>) -> LibraryView {
    let mut st = state.store.lock().unwrap();
    let g = state.game().ok();
    if let Some(g) = &g {
        st.tidy(g).ok();
    }
    let build = g.as_ref().and_then(game::build_id);
    LibraryView {
        library: st.lib.clone(),
        library_dir: g.as_ref().map(|g| g.library().to_string_lossy().to_string()),
        pending: st.pending(),
        conflicts: st.conflicts(),
        armor: armor::changeable(&st.lib.mods, &state.armor_names()),
        unmanaged: g.as_ref().map(|g| st.unmanaged(g)).unwrap_or_default(),
        game_updated: matches!((&st.lib.last_build_id, &build), (Some(a), Some(b)) if a != b) && !st.lib.deployed.is_empty(),
    }
}

/// Run a library edit, then apply right away if the user wants that.
fn edit(state: &AppState, f: impl FnOnce(&mut Store, &GamePaths) -> anyhow::Result<()>) -> CmdResult<Option<ApplyReport>> {
    let g = state.game()?;
    let mut st = state.store.lock().unwrap();
    f(&mut st, &g).map_err(err)?;
    if state.auto_apply() && st.pending() != mods::Pending::default() {
        return st.apply(&g).map(Some).map_err(err);
    }
    Ok(None)
}

#[tauri::command]
fn set_mods_enabled(state: State<AppState>, ids: Vec<String>, enabled: bool) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, _| st.set_enabled(&ids, enabled))
}

#[tauri::command]
fn disable_all(state: State<AppState>) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, _| st.disable_all())
}

#[tauri::command]
fn undo_disable_all(state: State<AppState>) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, _| st.undo_disable_all())
}

#[tauri::command]
fn reorder_mods(state: State<AppState>, ids: Vec<String>) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, _| st.reorder(&ids))
}

#[tauri::command]
fn rename_mod(state: State<AppState>, id: String, name: String, bundle: Option<String>) -> CmdResult<()> {
    state.store.lock().unwrap().rename(&id, &name, bundle.as_deref()).map_err(err)
}

#[tauri::command]
fn uninstall_mods(state: State<AppState>, ids: Vec<String>) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, g| {
        for id in &ids {
            st.uninstall(g, id)?;
        }
        Ok(())
    })
}

#[tauri::command]
async fn apply_changes(app: AppHandle) -> CmdResult<ApplyReport> {
    let g = app.state::<AppState>().game()?;
    tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().store.lock().unwrap().modded(&g)).await.map_err(err)?.map_err(err)
}

#[tauri::command]
fn open_mod_folder(app: AppHandle, state: State<AppState>, id: String) -> CmdResult<()> {
    let g = state.game()?;
    let dir = state.store.lock().unwrap().mod_dir(&g, &id).map_err(err)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(err)
}

fn dir_size(p: &Path) -> u64 {
    walkdir::WalkDir::new(p).into_iter().filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()
}

/// Delete leftover downloads and unpacked archives. Returns bytes freed.
#[tauri::command]
fn clear_download_cache(state: State<AppState>) -> u64 {
    let mut dirs = vec![state.data_dir.join("downloads")];
    if let Ok(g) = state.game() {
        dirs.push(g.staging());
    }
    let mut freed = 0;
    for d in dirs {
        freed += dir_size(&d);
        std::fs::remove_dir_all(&d).ok();
    }
    freed
}

#[tauri::command]
fn apply_profile(state: State<AppState>, id: String) -> CmdResult<Option<ApplyReport>> {
    edit(&state, |st, _| st.apply_profile(&id))
}

#[tauri::command]
fn create_profile(state: State<AppState>, name: String, copy_current: bool) -> CmdResult<mods::Profile> {
    state.store.lock().unwrap().create_profile(&name, copy_current).map_err(err)
}

#[tauri::command]
fn rename_profile(state: State<AppState>, id: String, name: String) -> CmdResult<()> {
    state.store.lock().unwrap().rename_profile(&id, &name).map_err(err)
}

#[tauri::command]
fn delete_profile(state: State<AppState>, id: String) -> CmdResult<()> {
    state.store.lock().unwrap().delete_profile(&id).map_err(err)
}

// ---------------- Fluffy import ----------------

#[tauri::command]
fn fluffy_preview(path: String) -> CmdResult<fluffy::ImportPreview> {
    fluffy::preview(Path::new(&path)).map_err(err)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ImportProgress {
    done: usize,
    total: usize,
    current: String,
}

#[tauri::command]
async fn fluffy_import(app: AppHandle, path: String) -> CmdResult<fluffy::ImportReport> {
    let state = app.state::<AppState>();
    let g = state.game()?;
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        let mut st = state.store.lock().unwrap();
        let report = fluffy::import(&mut st, &g, Path::new(&path), &|done, total, current| {
            app2.emit("import-progress", ImportProgress { done, total, current: current.to_string() }).ok();
        })?;
        st.apply(&g)?;
        anyhow::Ok(report)
    })
    .await
    .map_err(err)?
    .map_err(err);
    app.emit("library-changed", ()).ok();
    res
}

// ---------------- Mangie's armor tool ----------------

/// Remember where the user's copy of the tool is; `None` forgets it.
#[tauri::command]
fn set_armor_tool(state: State<AppState>, path: Option<String>) -> CmdResult<()> {
    if let Some(p) = &path {
        armor::check_tool(Path::new(p)).map_err(err)?;
    }
    let mut s = state.settings.lock().unwrap();
    s.armor_tool_path = path;
    state.save_settings(&s)
}

/// Copy an outfit to where the tool can change it.
#[tauri::command]
async fn armor_prepare(app: AppHandle, id: String) -> CmdResult<armor::Prepared> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let g = state.game()?;
        let tool = state.armor_tool().ok_or("Set up Mangie's armor tool in Settings first.")?;
        armor::check_tool(&tool).map_err(err)?;
        armor_cancel(app.state());
        let names = state.armor_names();
        let (session, info) = armor::Session::prepare(&state.store.lock().unwrap(), &g, &id, &names).map_err(err)?;
        *state.armor.lock().unwrap() = Some(session);
        Ok(info)
    })
    .await
    .map_err(err)?
}

/// Open the tool. Returns when the user closes it.
#[tauri::command]
async fn armor_run(app: AppHandle) -> CmdResult<()> {
    let tool = app.state::<AppState>().armor_tool().ok_or("Set up Mangie's armor tool in Settings first.")?;
    tauri::async_runtime::spawn_blocking(move || armor::run_tool(&tool)).await.map_err(err)?.map_err(|e| format!("{e:#}"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ArmorReport {
    changed: armor::Changed,
    /// The copy is installed, but couldn't be put into the game folder.
    apply_error: Option<String>,
}

/// Install what the tool changed. `None` if it hasn't changed anything.
#[tauri::command]
async fn armor_finish(app: AppHandle) -> CmdResult<Option<ArmorReport>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut session = state.armor.lock().unwrap();
        let Some(s) = session.as_ref() else { return Ok(None) };
        let names = state.armor_names();
        let mut out = None;
        let applied = edit(&state, |st, g| {
            out = s.finish(st, g, &names)?;
            Ok(())
        });
        let Some(changed) = out else { return applied.map(|_| None) };
        *session = None;
        Ok(Some(ArmorReport { changed, apply_error: applied.err() }))
    })
    .await
    .map_err(err)?
}

#[tauri::command]
fn armor_cancel(state: State<AppState>) {
    if let Some(s) = state.armor.lock().unwrap().take() {
        s.discard();
    }
}

// ---------------- REFramework ----------------

#[tauri::command]
async fn ref_latest(channel: String) -> CmdResult<reframework::Release> {
    reframework::latest(&channel).await.map_err(err)
}

#[tauri::command]
async fn install_reframework(app: AppHandle, channel: String) -> CmdResult<InstalledMod> {
    let state = app.state::<AppState>();
    let g = state.game()?;
    let rel = reframework::latest(&channel).await.map_err(err)?;
    let dir = g.staging().join(format!("ref-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).map_err(err)?;
    let zip = dir.join("release.zip");
    let bytes = http().get(&rel.url).send().await.and_then(|r| r.error_for_status()).map_err(err)?.bytes().await.map_err(err)?;
    std::fs::write(&zip, &bytes).map_err(err)?;
    let out = dir.join("out");
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        archive::extract_recursive(&zip, &out)?;
        let state = app2.state::<AppState>();
        let mut st = state.store.lock().unwrap();
        let m = reframework::install_extracted(&mut st, &g, &out, &rel)?;
        if state.auto_apply() {
            st.apply(&g)?;
        }
        anyhow::Ok(m)
    })
    .await
    .map_err(err)?
    .map_err(err);
    std::fs::remove_dir_all(&dir).ok();
    app.emit("library-changed", ()).ok();
    res
}

#[tauri::command]
fn fix_ref_settings(state: State<AppState>) -> CmdResult<bool> {
    let g = state.game()?;
    game::set_ref_config(&g, &[(game::KEY_LOOSE, "true"), (game::KEY_PAK_DIR, "true")]).map_err(err)
}

// ---------------- installing ----------------

/// Install from a local archive, .pak or folder the user picked.
#[tauri::command]
async fn stage_local(state: State<'_, AppState>, path: String) -> CmdResult<Staged> {
    let g = state.game()?;
    let p = PathBuf::from(path);
    let source = recycle::Source::of(&p);
    let staged = tauri::async_runtime::spawn_blocking(move || mods::stage(&g, &p)).await.map_err(err)?.map_err(err)?;
    if let Some(s) = source {
        state.sources.lock().unwrap().insert(staged.staging_id.clone(), s);
    }
    Ok(staged)
}

/// The mod from this archive is in the library, so the archive can go to the
/// Recycle Bin. Returns its name if it was moved, `None` if there's nothing
/// to move or the user turned this off.
#[tauri::command]
async fn recycle_archive(state: State<'_, AppState>, staging_id: String) -> CmdResult<Option<String>> {
    let source = state.sources.lock().unwrap().remove(&staging_id);
    let Some(s) = source.filter(|_| state.settings.lock().unwrap().recycle_archives) else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || match s.recycle() {
        Ok(moved) => Ok(moved.then(|| s.file_name())),
        Err(e) => Err(format!("{} is still where it was: {e}.", s.file_name())),
    })
    .await
    .map_err(err)?
}

#[tauri::command]
fn finalize_install(state: State<AppState>, staging_id: String, choices: Vec<usize>, meta: InstallMeta) -> CmdResult<Vec<InstalledMod>> {
    let enable = state.settings.lock().unwrap().auto_enable;
    let mut added = vec![];
    edit(&state, |st, g| {
        added = st.finalize(g, &staging_id, &choices, meta, enable)?;
        Ok(())
    })?;
    Ok(added)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BatchReport {
    results: Vec<mods::BatchResult>,
    apply_error: Option<String>,
}

/// Install the options picked across several downloaded files of a mod.
#[tauri::command]
fn finalize_batch(state: State<AppState>, items: Vec<mods::BatchItem>) -> CmdResult<BatchReport> {
    let enable = state.settings.lock().unwrap().auto_enable;
    let mut out = vec![];
    let applied = edit(&state, |st, g| {
        out = st.finalize_batch(g, items, enable);
        Ok(())
    });
    match applied {
        // The mods are in the library even if they couldn't go into the game yet.
        Err(e) if !out.is_empty() => Ok(BatchReport { results: out, apply_error: Some(e) }),
        Err(e) => Err(e),
        Ok(_) => Ok(BatchReport { results: out, apply_error: None }),
    }
}

#[tauri::command]
fn cancel_install(state: State<AppState>, staging_id: String) -> CmdResult<()> {
    state.sources.lock().unwrap().remove(&staging_id);
    let g = state.game()?;
    state.store.lock().unwrap().discard_staging(&g, &staging_id);
    Ok(())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DownloadEvent {
    id: String,
    provider: String,
    mod_id: i64,
    file_id: i64,
    name: String,
    /// The mod file being downloaded (a component or variant of the mod).
    file_name: String,
    thumbnail_url: Option<String>,
    /// queued | downloading | extracting | choose | installed | error
    status: String,
    received: u64,
    total: u64,
    error: Option<String>,
    staged: Option<Staged>,
    meta: Option<InstallMeta>,
    /// One of several files of a mod: wait at `choose` until the user has
    /// picked what to install from all of them.
    hold: bool,
}

impl DownloadEvent {
    fn new(provider: &str, mod_id: i64, file_id: i64, name: String, thumb: Option<String>) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            provider: provider.into(),
            mod_id,
            file_id,
            name,
            file_name: String::new(),
            thumbnail_url: thumb,
            status: "queued".into(),
            received: 0,
            total: 0,
            error: None,
            staged: None,
            meta: None,
            hold: false,
        }
    }
}

fn report_error(app: &AppHandle, ev: &mut DownloadEvent, e: anyhow::Error) {
    ev.status = "error".into();
    ev.error = Some(e.to_string());
    app.emit("download", &*ev).ok();
}

fn http() -> reqwest::Client {
    reqwest::Client::builder().user_agent(concat!("WildsModManager/", env!("CARGO_PKG_VERSION"))).build().expect("http client")
}

/// Download a Nexus file (Premium: API key alone; free: nxm:// key+expires)
/// and install it. Progress goes out as `download` events.
#[tauri::command]
async fn install_from_nexus(app: AppHandle, link: NxmLink, hold: Option<bool>) -> CmdResult<()> {
    let mut ev = DownloadEvent::new("nexus", link.mod_id, link.file_id, format!("Nexus mod {}", link.mod_id), None);
    ev.hold = hold.unwrap_or(false);
    app.emit("download", &ev).ok();
    let res: anyhow::Result<()> = async {
        if !link.game.is_empty() && link.game != nexus::GAME_DOMAIN {
            anyhow::bail!("That link is for {}, not Monster Hunter Wilds.", link.game);
        }
        let key = app.state::<AppState>().api_key();
        let meta = nexus::mod_meta(link.mod_id, link.file_id).await.unwrap_or_default();
        if !meta.name.is_empty() {
            ev.name = meta.name.clone();
        }
        ev.thumbnail_url = meta.thumbnail_url.clone();
        ev.file_name = meta.file_name.clone();
        app.emit("download", &ev).ok();
        let url = nexus::download_url(&key, link.mod_id, link.file_id, link.key.as_deref(), link.expires).await?;
        let install_meta = InstallMeta {
            name: meta.name,
            author: meta.author,
            version: if meta.file_version.is_empty() { meta.version } else { meta.file_version.clone() },
            summary: meta.summary,
            thumbnail_url: meta.thumbnail_url,
            category: meta.category,
            source: Some(ModSource { provider: "nexus".into(), mod_id: link.mod_id, file_id: link.file_id, file_name: meta.file_name, file_version: meta.file_version }),
        };
        download_and_install(&app, &mut ev, &url, install_meta).await
    }
    .await;
    if let Err(e) = res {
        report_error(&app, &mut ev, e);
    }
    Ok(())
}

async fn download_and_install(app: &AppHandle, ev: &mut DownloadEvent, url: &str, meta: InstallMeta) -> anyhow::Result<()> {
    let state = app.state::<AppState>();
    let g = state.game().map_err(anyhow::Error::msg)?;

    let res = http().get(url).send().await?.error_for_status()?;
    // Prefer the server's file name (it carries the real extension), else the URL's.
    let from_header = res
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split("filename=").nth(1))
        .map(|f| f.trim_matches(|c| c == '"' || c == ';' || c == ' ').to_string());
    let from_url = res.url().path_segments().and_then(|mut s| s.next_back().map(urlencoding_decode));
    let file_name = from_header
        .or(from_url)
        .filter(|s| !s.is_empty() && !s.contains(['/', '\\']) && s.contains('.'))
        .or_else(|| meta.source.as_ref().map(|s| s.file_name.clone()).filter(|n| n.contains('.')))
        .unwrap_or_else(|| format!("{}-{}.zip", ev.mod_id, ev.file_id));
    let dl_dir = state.data_dir.join("downloads").join(&ev.id);
    tokio::fs::create_dir_all(&dl_dir).await?;
    let dest = dl_dir.join(&file_name);

    ev.total = res.content_length().unwrap_or(0);
    ev.status = "downloading".into();
    app.emit("download", &*ev).ok();
    let mut out = tokio::fs::File::create(&dest).await?;
    let mut stream = res.bytes_stream();
    let mut last = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        out.write_all(&chunk).await?;
        ev.received += chunk.len() as u64;
        if last.elapsed().as_millis() > 200 {
            app.emit("download", &*ev).ok();
            last = std::time::Instant::now();
        }
    }
    out.flush().await?;
    drop(out);

    ev.status = "extracting".into();
    app.emit("download", &*ev).ok();
    let g2 = g.clone();
    let dest2 = dest.clone();
    let staged = tauri::async_runtime::spawn_blocking(move || mods::stage(&g2, &dest2)).await??;
    std::fs::remove_dir_all(&dl_dir).ok();

    if staged.scan.options.len() == 1 && !ev.hold {
        let enable = state.settings.lock().unwrap().auto_enable;
        edit(&state, |st, g| st.finalize(g, &staged.staging_id, &[0], meta, enable).map(|_| ())).map_err(anyhow::Error::msg)?;
        ev.status = "installed".into();
    } else {
        ev.status = "choose".into();
        ev.staged = Some(staged);
        ev.meta = Some(meta);
    }
    app.emit("download", &*ev).ok();
    app.emit("library-changed", ()).ok();
    Ok(())
}

fn urlencoding_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={s}").as_bytes()).next().map(|(_, v)| v.to_string()).unwrap_or_else(|| s.to_string())
}

// ---------------- nexus ----------------

#[tauri::command]
async fn nexus_graphql(state: State<'_, AppState>, query: String, variables: Value) -> CmdResult<Value> {
    let key = state.api_key();
    nexus::graphql(&query, variables, Some(&key)).await.map_err(err)
}

#[tauri::command]
async fn validate_api_key(state: State<'_, AppState>, key: String) -> CmdResult<NexusUser> {
    let user = nexus::validate_key(key.trim()).await.map_err(err)?;
    let mut s = state.settings.lock().unwrap();
    s.nexus_api_key = key.trim().to_string();
    s.nexus_user = Some(user.clone());
    state.save_settings(&s)?;
    Ok(user)
}

/// nxm:// links received before the UI was ready (cold start) or while it was.
#[tauri::command]
fn take_pending_links(state: State<AppState>) -> Vec<NxmLink> {
    let links: Vec<String> = state.pending_nxm.lock().unwrap().drain(..).collect();
    links.iter().filter_map(|l| nexus::parse_nxm(l).ok()).collect()
}

#[tauri::command]
fn register_nxm_handler(app: AppHandle) -> CmdResult<()> {
    app.deep_link().register("nxm").map_err(err)
}

#[tauri::command]
fn is_nxm_handler(app: AppHandle) -> bool {
    app.deep_link().is_registered("nxm").unwrap_or(false)
}

fn queue_links(app: &AppHandle, urls: Vec<String>) {
    let nxm: Vec<String> = urls.into_iter().filter(|u| u.starts_with("nxm://")).collect();
    if nxm.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    let nxm: Vec<String> = {
        let mut recent = state.recent_nxm.lock().unwrap();
        recent.retain(|(_, t)| t.elapsed().as_secs() < 60);
        nxm.into_iter()
            .filter(|u| {
                if recent.iter().any(|(r, _)| r == u) {
                    return false;
                }
                recent.push((u.clone(), std::time::Instant::now()));
                true
            })
            .collect()
    };
    if nxm.is_empty() {
        return;
    }
    state.pending_nxm.lock().unwrap().extend(nxm);
    app.emit("nxm-pending", ()).ok();
    if let Some(w) = app.get_webview_window("main") {
        w.unminimize().ok();
        w.set_focus().ok();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second launch (e.g. Windows opening an nxm:// link) forwards here.
            queue_links(app, argv.into_iter().skip(1).collect());
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let settings: Settings = std::fs::read_to_string(data_dir.join("settings.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
            let store = Store::load(data_dir.join("library.json"));
            // Files waiting for a choice don't survive a restart, so what's
            // left in the staging folder is no use to anyone.
            if let Some(g) = settings.game_path.as_ref().map(GamePaths::new).filter(|g| g.is_valid()) {
                std::fs::remove_dir_all(g.staging()).ok();
                std::fs::remove_dir_all(g.armor()).ok();
            }
            app.manage(AppState { data_dir, settings: Mutex::new(settings), store: Mutex::new(store), pending_nxm: Mutex::new(vec![]), recent_nxm: Mutex::new(vec![]), armor: Mutex::new(None), sources: Mutex::new(HashMap::new()) });

            if let Ok(Some(urls)) = app.deep_link().get_current() {
                queue_links(app.handle(), urls.into_iter().map(|u| u.to_string()).collect());
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                queue_links(&handle, event.urls().into_iter().map(|u| u.to_string()).collect());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            detect_game,
            game_status,
            open_path,
            launch_game,
            verify_game,
            acknowledge_update,
            get_library,
            set_mods_enabled,
            disable_all,
            undo_disable_all,
            reorder_mods,
            rename_mod,
            uninstall_mods,
            apply_changes,
            open_mod_folder,
            clear_download_cache,
            apply_profile,
            create_profile,
            rename_profile,
            delete_profile,
            fluffy_preview,
            fluffy_import,
            set_armor_tool,
            armor_prepare,
            armor_run,
            armor_finish,
            armor_cancel,
            ref_latest,
            install_reframework,
            fix_ref_settings,
            stage_local,
            recycle_archive,
            finalize_install,
            finalize_batch,
            cancel_install,
            install_from_nexus,
            nexus_graphql,
            validate_api_key,
            take_pending_links,
            register_nxm_handler,
            is_nxm_handler,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Wilds Mod Manager");
}
