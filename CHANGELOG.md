# Patch notes

Every release needs a `## vX.Y.Z` section here before its version is bumped in
`package.json`. CI refuses to build a new version without one. That section
becomes the GitHub release notes.
Write for players, not developers: what changed for them, in plain words.

## v0.1.7

### New
- **Sort by recently installed.** My Mods has a sort menu next to the filter box. Pick "Recently installed" and the newest mods come first, with how long ago you added each one. An outfit moves to the top when any of its parts is added or updated. The app remembers your pick, and the load order doesn't change.
- **No more leftover archives.** When you install a .zip, .7z or .rar from your PC, the app moves it to the Recycle Bin once the mod is in your library. If the install fails or you cancel, the archive stays where it was. It's never deleted for good without Windows asking you first. You can turn this off in Settings, under Game.

### Fixed
- Pose packs that come as plain .json files now go into EMV Engine's Poses folder, so their poses show up in the game. Before, they landed in the main game folder, where nothing reads them. Packs you already have move over the next time you press Apply or launch the game with mods.

## v0.1.6

### New
- **Undo Disable all.** After you use Disable all, a button next to it turns exactly the same mods back on. It's still there after you restart the app.

### Fixed
- **Cancel really cancels now.** Disable all, Uninstall, deleting a profile, and "Remove mods and verify game files" went ahead even if you pressed Cancel.
- Dragging mods to reorder them in the Load order list works now. Before, only the arrows did.

## v0.1.5

### New
- **Change which armor Mangie's outfits replace.** Pick "Change armor…" in the menu of one of Mangie's outfits in My Mods. The app opens your own copy of Mangie's Armor Replacement Editor, hands it a copy of the outfit and its optional parts, and adds the result to My Mods when you're done. Your original stays installed, just switched off.
- The tool is Mangie's and isn't included in the app. You need your own copy from Mangie's Patreon, and you choose it once, in Settings or the first time you use it.

### Fixed
- The menu of the last mods in My Mods is no longer cut off.

## v0.1.4

### New
- **Download first, choose later.** The download button now gets every current file of a mod without asking. Once they're all in, one window lets you tick the components you want across all of them, and only those are installed. Old versions can still be downloaded one at a time from the mod's page.
- **See what you're picking.** That window shows each component's preview image in the list, and a large version of the one you point at or tick. Components without their own image show the mod's Nexus picture instead, when there is one.
- **Not ready to decide?** Close the window and the download waits in Downloads until you press "Choose what to install" or close the app.
- **Free Nexus accounts:** the page for each file opens one after another. Click "Slow download" on one and the next opens by itself.
- **More components get a preview.** Images named after a component (like `Red.png` next to `Red.pak`) are now recognized, here and in My Mods for anything you install from now on.

### Fixed
- Installing two variants from separate files of the same mod no longer removes the first one.
- Leftover unpacked downloads are cleaned up when the app starts.
