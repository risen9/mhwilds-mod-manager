//! Moving a mod's archive to the Recycle Bin once the mod is in the library.
//!
//! Windows deletes a file for good when it can't be recycled (a network drive,
//! a USB stick, a bin that's switched off). That must never happen here, so the
//! delete is called off in that case and the file stays where it is.

use crate::archive;
use anyhow::{Result, bail};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// An archive the user is installing from, as it was when it was unpacked.
#[derive(Clone, Debug)]
pub struct Source {
    path: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

impl Source {
    /// `None` for anything that should stay put: folders, bare paks, and split
    /// archives, where taking one part away would break the rest.
    pub fn of(path: &Path) -> Option<Self> {
        let m = fs::metadata(path).ok().filter(|m| m.is_file())?;
        (archive::is_archive(path) && !is_split(path)).then(|| Self { path: path.to_path_buf(), size: m.len(), modified: m.modified().ok() })
    }

    pub fn file_name(&self) -> String {
        self.path.file_name().unwrap_or_default().to_string_lossy().to_string()
    }

    /// Still the file that was unpacked, not a newer one saved over it.
    fn unchanged(&self) -> bool {
        fs::metadata(&self.path).is_ok_and(|m| m.len() == self.size && m.modified().ok() == self.modified)
    }

    /// Returns false if the file is gone or was replaced in the meantime.
    pub fn recycle(&self) -> Result<bool> {
        if !self.unchanged() {
            return Ok(false);
        }
        let path = self.path.clone();
        // COM wants a thread of its own.
        std::thread::spawn(move || to_bin(&path)).join().unwrap_or_else(|_| bail!("Windows couldn't move it"))?;
        if self.path.exists() {
            bail!("Windows left it where it was");
        }
        Ok(true)
    }
}

/// "Mod.part1.rar", or "Mod.rar" next to "Mod.r00".
fn is_split(p: &Path) -> bool {
    let stem = p.file_stem().unwrap_or_default().to_string_lossy().to_lowercase();
    let part = stem.rsplit_once(".part").is_some_and(|(_, n)| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    part || p.with_extension("r00").exists() || p.with_extension("z01").exists()
}

#[cfg(windows)]
fn to_bin(path: &Path) -> Result<()> {
    use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx, CoUninitialize};
    use windows::Win32::UI::Shell::*;
    use windows::core::HSTRING;

    let run = || -> windows::core::Result<bool> {
        unsafe {
            let op: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
            // No dialogs, except Windows' own question before it would delete a
            // file for good (one that's too big for the bin).
            op.SetOperationFlags(FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_NOERRORUI | FOF_WANTNUKEWARNING | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None)?;
            let sink: IFileOperationProgressSink = sink::OnlyRecycle.into();
            op.DeleteItem(&item, &sink)?;
            op.PerformOperations()?;
            Ok(op.GetAnyOperationsAborted()?.as_bool())
        }
    };
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()? };
    let res = run();
    unsafe { CoUninitialize() };
    match res {
        Ok(false) => Ok(()),
        Ok(true) => bail!("the Recycle Bin can't take it"),
        Err(e) if e.code() == windows::Win32::Foundation::E_ABORT => bail!("the Recycle Bin can't take it"),
        Err(e) => bail!("{}", e.message()),
    }
}

#[cfg(not(windows))]
fn to_bin(_: &Path) -> Result<()> {
    bail!("there is no Recycle Bin on this system")
}

#[cfg(windows)]
mod sink {
    use windows::Win32::Foundation::E_ABORT;
    use windows::Win32::UI::Shell::{IFileOperationProgressSink, IFileOperationProgressSink_Impl, IShellItem, TSF_DELETE_RECYCLE_IF_POSSIBLE};
    use windows::core::{HRESULT, PCWSTR, Ref, Result, implement};

    /// Calls the delete off when the file wouldn't go to the Recycle Bin.
    #[implement(IFileOperationProgressSink)]
    pub struct OnlyRecycle;

    impl IFileOperationProgressSink_Impl for OnlyRecycle_Impl {
        fn PreDeleteItem(&self, flags: u32, _: Ref<IShellItem>) -> Result<()> {
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 { Err(E_ABORT.into()) } else { Ok(()) }
        }
        fn StartOperations(&self) -> Result<()> {
            Ok(())
        }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> {
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn PreMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn PreCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn PostDeleteItem(&self, _: u32, _: Ref<IShellItem>, _: HRESULT, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<IShellItem>) -> Result<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> Result<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> Result<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> Result<()> {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("wmm-bin-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn only_whole_archives_are_recycled() {
        let d = tmp();
        for n in ["a.zip", "b.RAR", "c.7z", "d.pak", "e.part1.rar", "f.rar", "f.r00", "g.party.rar"] {
            fs::write(d.join(n), "x").unwrap();
        }
        let ok = |n: &str| Source::of(&d.join(n)).is_some();
        assert!(ok("a.zip") && ok("b.RAR") && ok("c.7z") && ok("g.party.rar"));
        assert!(!ok("d.pak"), "a bare pak isn't an archive");
        assert!(!ok("e.part1.rar") && !ok("f.rar"), "split archives stay together");
        assert!(!ok("missing.zip") && Source::of(&d).is_none());
        fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn a_file_saved_over_the_archive_is_kept() {
        let d = tmp();
        let p = d.join("mod.zip");
        fs::write(&p, "old").unwrap();
        let s = Source::of(&p).unwrap();
        fs::write(&p, "a newer download").unwrap();
        assert!(!s.recycle().unwrap());
        assert!(p.exists());
        fs::remove_file(&p).unwrap();
        assert!(!s.recycle().unwrap(), "already gone is fine");
        fs::remove_dir_all(&d).ok();
    }

    /// The file really is in the Recycle Bin afterwards, not deleted.
    #[cfg(windows)]
    #[test]
    fn archive_lands_in_the_recycle_bin() {
        let d = tmp();
        let p = d.join("Ashara outfit (1).rar");
        let body = uuid::Uuid::new_v4().to_string();
        fs::write(&p, &body).unwrap();
        assert!(Source::of(&p).unwrap().recycle().unwrap());
        assert!(!p.exists());
        let drive = d.components().next().unwrap().as_os_str().to_string_lossy().to_string();
        let found = walkdir::WalkDir::new(format!("{drive}\\$Recycle.Bin"))
            .into_iter()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_file())
            .find(|e| fs::read_to_string(e.path()).is_ok_and(|t| t == body));
        fs::remove_file(found.expect("not in the Recycle Bin").path()).ok();
        fs::remove_dir_all(&d).ok();
    }
}
